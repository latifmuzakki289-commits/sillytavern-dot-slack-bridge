import {randomUUID} from 'node:crypto';
import {MODEL, SYNTHETIC_USER_MESSAGE} from './config.js';

export class BridgeError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const MAX_SLACK_CHARS = 30000;

export function payloadFor(config, request) {
  if (request.model !== MODEL) throw new BridgeError(400, 'Only the exact Dot Astra Ultra bridge model is allowed; no fallback');
  const messages = request.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > 200 ||
      !messages.every(m => m && ['system','user','assistant'].includes(m.role) && typeof m.content === 'string') ||
      messages.at(-1).role !== 'user') throw new BridgeError(400, 'Text-only chat messages ending with user required');
  const id = config.runId;
  if (config.mode === 'test') {
    if (messages.at(-1).content.trim() !== SYNTHETIC_USER_MESSAGE) {
      throw new BridgeError(400, 'Public synthetic test mode: user must type DOT BRIDGE TEST. No chat content was sent to Slack.');
    }
    // Fail closed: never forward system prompt, persona, lorebook or chat history in test mode.
    return {request_id:id,mode:'test',model:MODEL,messages:[{role:'user',content:'Write exactly two short sentences about a clockwork bird at sunrise. Include '+id+'.'}]};
  }
  return {request_id:id,mode:'private',model:MODEL,messages:messages.map(({role,content}) => ({role,content}))};
}

export class SlackTransport {
  constructor(config, {fetchImpl=fetch, sleepImpl=sleep, now=Date.now}={}) {
    this.config=config; this.fetch=fetchImpl; this.sleep=sleepImpl; this.now=now;
  }
  async call(method, params={}, {post=false, signal}={}) {
    const url = new URL('https://slack.com/api/'+method);
    const headers={Authorization:'Bearer '+this.config.slackToken};
    const options={method:post?'POST':'GET',headers,redirect:'error',signal:signal?AbortSignal.any([signal, AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)};
    if (post) { headers['Content-Type']='application/json'; options.body=JSON.stringify(params); }
    else for (const [key,value] of Object.entries(params)) url.searchParams.set(key,String(value));
    let response;
    try { response=await this.fetch(url,options); } catch { throw new BridgeError(502,post?'Slack write outcome uncertain; not retried':'Slack API unreachable'); }
    if (response.status===429) {
      const retry=Math.min(120000,Math.max(1000,Number(response.headers.get('retry-after')||'60')*1000));
      if(post) throw new BridgeError(429,'Slack write was rate limited; not retried');
      const err=new BridgeError(429,'Slack read rate limited'); err.retryMs=Number.isFinite(retry)?retry:60000; throw err;
    }
    if(!response.ok) throw new BridgeError(502,post?'Slack write failed or uncertain; not retried':'Slack API returned an HTTP error');
    let data; try { data=await response.json(); } catch { throw new BridgeError(502,'Malformed Slack response'); }
    if (!data.ok) throw new BridgeError(502,'Slack API refused request: '+String(data.error||'unknown').replace(/[^a-zA-Z0-9_]/g,'').slice(0,80));
    return data;
  }
  async preflight(signal) {
    const c=this.config;
    const auth=await this.call('auth.test',{}, {signal});
    if(auth.user_id!==c.owner || auth.team_id!==c.workspace || auth.bot_id) throw new BridgeError(403,'Slack token identity does not match verified owner/team');
    const info=await this.call('conversations.info',{channel:c.channel,include_num_members:true},{signal});
    const ch=info.channel;
    if(!ch || ch.id!==c.channel || ch.is_archived || ch.is_ext_shared || ch.is_shared || ch.is_org_shared || ch.is_member!==true) throw new BridgeError(403,'Channel not verified as an internal member channel');
    if(c.mode==='private' && ch.is_private!==true) throw new BridgeError(403,'Private mode refuses public channels');
    const members=await this.call('conversations.members',{channel:c.channel,limit:100},{signal});
    const ids=members.members;
    if(!Array.isArray(ids) || ids.length!==2 || !ids.includes(c.owner) || !ids.includes(c.bot) || members.response_metadata?.next_cursor) throw new BridgeError(403,'The channel must contain only owner and verified Dot bot');
  }
  async complete(request, signal) {
    const c=this.config, data=payloadFor(c,request);
    const packet='DOT-BRIDGE-V1 '+data.request_id+'\n'+JSON.stringify(data);
    if(Array.from(packet).length>MAX_SLACK_CHARS) throw new BridgeError(413,'Message exceeds safe Slack transport length; shorten context');
    await this.preflight(signal);
    if(signal?.aborted) throw new BridgeError(499,'Client disconnected before Slack write');
    // No retries for writes, even on uncertainty. No mentions or previews.
    const sent=await this.call('chat.postMessage',{channel:c.channel,text:packet,mrkdwn:false,link_names:false,unfurl_links:false,unfurl_media:false,client_msg_id:randomUUID()},{post:true,signal});
    if(sent.channel!==c.channel || !/^\d+\.\d+$/.test(sent.ts||'') || sent.message?.user!==c.owner) throw new BridgeError(502,'Slack write receipt identity mismatch; not retried');
    const ts=sent.ts, end=this.now()+c.waitMs, header='DOT-BRIDGE-RESULT '+data.request_id;
    while(this.now()<end && !signal?.aborted) {
      let thread;
      try {thread=await this.call('conversations.replies',{channel:c.channel,ts,limit:15},{signal});}
      catch(e) {if(e.status===429){if(this.now()+e.retryMs>=end) break;await this.sleep(e.retryMs);continue;} throw e;}
      // Never accept the user's own message or a third party/bot. Use the exact original thread.
      const matches=(thread.messages||[]).filter(m=>m.ts!==ts && m.thread_ts===ts && m.user===c.bot && typeof m.text==='string' && m.text.startsWith(header) && /^[\r\n\t ]+/.test(m.text.slice(header.length)));
      if(matches.length>1) throw new BridgeError(502,'Multiple matching Dot results; refusing ambiguous response');
      if(matches.length===1){
        const text=matches[0].text.slice(header.length).replace(/^[\r\n\t ]+/,'');
        if(!text.trim()) throw new BridgeError(502,'Empty Dot result');
        if(text.startsWith('DOT-BRIDGE-ERROR ')) throw new BridgeError(502,'Dot reported failure; no model substitution');
        return {text,requestId:data.request_id,parentTs:ts,resultTs:matches[0].ts};
      }
      if(thread.has_more || thread.response_metadata?.next_cursor) throw new BridgeError(502,'Unexpected large thread; refusing ambiguous pagination');
      await this.sleep(c.pollMs);
    }
    throw new BridgeError(504,'No verified Dot reply before timeout. Request will not be resent.');
  }
}
