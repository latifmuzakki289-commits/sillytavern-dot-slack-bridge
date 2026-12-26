import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBridge} from '../bridge.js';
import {SlackTransport, payloadFor} from '../transport.js';
import {getConfig,MODEL} from '../config.js';
const cfg={port:0,mode:'test',localToken:'local-test-token-012345678901234567890',slackToken:'xoxp-not-real-test-token',channel:'C00000001',owner:'U00000001',bot:'U00000002',workspace:'T00000001',runId:'test-12345678',waitMs:10000,pollMs:1};
const messages=[{role:'system',content:'PRIVATE CHARACTER CARD MUST NOT LEAK'},{role:'assistant',content:'SECRET CHAT HISTORY'},{role:'user',content:'DOT BRIDGE TEST'}];
const payload={model:MODEL,messages,stream:true};
const response=d=>new Response(JSON.stringify({ok:true,...d}),{headers:{'Content-Type':'application/json'}});
function fakeSlack({privateChannel=false, rejectPost=false, badIdentity=false, mismatchReply=false, extraMember=false, separator="\n"}={}){
  let writes=0,packet='',reads=0;
  const fetchImpl=async(url,opts)=>{
    assert.equal(url.hostname,'slack.com');assert.equal(opts.headers.Authorization,'Bearer '+cfg.slackToken);
    switch(url.pathname){
      case '/api/auth.test':return response({team_id:cfg.workspace,user_id:badIdentity?'U99999999':cfg.owner});
      case '/api/conversations.info':return response({channel:{id:cfg.channel,is_member:true,is_private:privateChannel}});
      case '/api/conversations.members':return response({members:[cfg.owner,cfg.bot,...(extraMember?['U00000003']:[])],response_metadata:{next_cursor:''}});
      case '/api/chat.postMessage':
        writes++; if(rejectPost)throw Error('network uncertain');
        const data=JSON.parse(opts.body);assert.equal(data.channel,cfg.channel);assert.equal(data.mrkdwn,false);packet=data.text;
        return response({channel:cfg.channel,ts:'123.456',message:{user:cfg.owner}});
      case '/api/conversations.replies':
        reads++;
        return response({messages:[
          {ts:'123.456',user:cfg.owner,text:packet},
          {ts:'124.001',thread_ts:'123.456',user:cfg.owner,text:'DOT-BRIDGE-RESULT '+cfg.runId+'\nnot a Dot result'},
          {ts:'124.002',thread_ts:mismatchReply?'other':'123.456',user:cfg.bot,text:'DOT-BRIDGE-RESULT '+cfg.runId+separator+'A clockwork bird sings. '+cfg.runId+' gleams.'}
        ]});
      default:throw Error('unexpected route');
    }
  };
  return {fetchImpl,get writes(){return writes;},get packet(){return packet;},get reads(){return reads;}};
}
test('configuration refuses missing credentials and wrong token types',()=>{
  assert.throws(()=>getConfig({}),/secret/);
  assert.throws(()=>getConfig({DOT_BRIDGE_TOKEN:cfg.localToken,DOT_SLACK_USER_TOKEN:'xoxb-fake'}),/user OAuth/);
});
test('test mode discards private context and refuses different last user text',()=>{
  const p=payloadFor(cfg,payload);assert.equal(p.messages.length,1);
  assert.ok(!JSON.stringify(p).includes('SECRET'));assert.ok(!JSON.stringify(p).includes('PRIVATE'));
  assert.throws(()=>payloadFor(cfg,{...payload,messages:[{role:'user',content:'normal roleplay'}]}),/No chat content/);
});
test('HTTP verifies token and model, one turn only, authentic Slack reply and SSE',async()=>{
  const mock=fakeSlack(), transport=new SlackTransport(cfg,{fetchImpl:mock.fetchImpl});
  const b=createBridge(cfg,{transport});await b.start();
  const base='http://127.0.0.1:'+b.server.address().port;
  const headers={Authorization:'Bearer '+cfg.localToken,'Content-Type':'application/json'};
  try{
    assert.equal((await fetch(base+'/v1/models')).status,401);
    const models=await (await fetch(base+'/v1/models',{headers})).json();assert.equal(models.data[0].id,MODEL);
    const post=q=>fetch(base+'/v1/chat/completions',{method:'POST',headers,body:JSON.stringify(q)});
    assert.equal((await post({...payload,model:'other'})).status,400);
    assert.equal(mock.writes,0);
    const r=await post(payload),s=await r.text();
    assert.equal(r.status,200,s);assert.ok(s.includes('A clockwork bird sings.'));
    assert.ok(s.includes('data: [DONE]'));assert.ok(s.includes('"finish_reason":"stop"'));assert.ok(!s.includes('not a Dot result'));
    assert.ok(!mock.packet.includes('PRIVATE')); assert.equal(mock.writes,1);
    assert.equal((await post(payload)).status,409);assert.equal(mock.writes,1);
  }finally{await b.close();}
});
test('public private-mode refuses before Slack write',async()=>{
  const mock=fakeSlack(); const c={...cfg,mode:'private'};
  await assert.rejects(new SlackTransport(c,{fetchImpl:mock.fetchImpl}).complete(payload),/refuses public/);
  assert.equal(mock.writes,0);
});
test('extra channel member or wrong identity refuses before Slack write',async()=>{
  for(const opts of [{extraMember:true},{badIdentity:true}]){
    const mock=fakeSlack(opts);await assert.rejects(new SlackTransport(cfg,{fetchImpl:mock.fetchImpl}).complete(payload),/verified owner|only owner/);
    assert.equal(mock.writes,0);
  }
});
test('write failure is never retried',async()=>{
  const mock=fakeSlack({rejectPost:true});await assert.rejects(new SlackTransport(cfg,{fetchImpl:mock.fetchImpl}).complete(payload),/not retried/);
  assert.equal(mock.writes,1);
});
test('private mode preserves bounded role messages on verified private channel',async()=>{
  const mock=fakeSlack({privateChannel:true}),c={...cfg,mode:'private'};
  const result=await new SlackTransport(c,{fetchImpl:mock.fetchImpl}).complete(payload);
  assert.ok(result.text.includes(cfg.runId));assert.ok(mock.packet.includes('PRIVATE CHARACTER CARD'));assert.equal(mock.writes,1);
});
test('wrong thread is ignored and timeout never resends',async()=>{
  let now=0;const mock=fakeSlack({mismatchReply:true}),c={...cfg,waitMs:10,pollMs:5};
  await assert.rejects(new SlackTransport(c,{fetchImpl:mock.fetchImpl,now:()=>now,sleepImpl:async ms=>{now+=ms;}}).complete(payload),/timeout/);
  assert.equal(mock.writes,1);assert.ok(mock.reads>=1);
});

test('Slack header normalization accepts newline or spaces, only from the matched bot and thread',async()=>{
  for(const separator of ['\n',' ','  ','\n\n']){
    const mock=fakeSlack({separator});
    const r=await new SlackTransport(cfg,{fetchImpl:mock.fetchImpl}).complete(payload);
    assert.equal(r.text,'A clockwork bird sings. '+cfg.runId+' gleams.');
  }
});