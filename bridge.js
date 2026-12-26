import http from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {MODEL} from './config.js';
import {BridgeError, SlackTransport, payloadFor} from './transport.js';
function same(a,b){const A=Buffer.from(a||''),B=Buffer.from(b||'');return A.length===B.length&&timingSafeEqual(A,B);}
const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
const fail=(res,status,message)=>json(res,status,{error:{message,type:'dot_slack_bridge_error'}});
async function readBody(req){
  let bytes=0; const chunks=[];
  for await(const c of req){ bytes+=c.length; if(bytes>350000) throw new BridgeError(413,'HTTP request too large'); chunks.push(c); }
  try {const p=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!p||typeof p!=='object'||Array.isArray(p))throw Error();return p;}
  catch{throw new BridgeError(400,'Invalid JSON body');}
}
export function createBridge(config,{transport=new SlackTransport(config)}={}){
  let state='ready', consumed=false;
  const status=()=>({model:MODEL,mode:config.mode,port:config.port,state,oneTurn:true});
  const server=http.createServer(async(req,res)=>{
    if(!same(req.headers.authorization,'Bearer '+config.localToken)) return fail(res,401,'Local bridge token required');
    if(req.method==='GET'&&req.url==='/v1/models')return json(res,200,{object:'list',data:[{id:MODEL,object:'model',owned_by:'local-dot-slack-bridge'}]});
    if(req.method==='GET'&&req.url==='/status')return json(res,200,status());
    if(req.method!=='POST'||req.url!=='/v1/chat/completions')return fail(res,404,'Unknown endpoint');
    let request;
    try{request=await readBody(req);payloadFor(config,request);}
    catch(e){return fail(res,e.status||400,e.message);}
    if(consumed)return fail(res,409,'This bridge instance permits one valid turn. Use a fresh authorized test ID for another run.');
    consumed=true;state='pending';
    const controller=new AbortController();
    res.once('close',()=>{if(!res.writableEnded)controller.abort();});
    try{
      const reply=await transport.complete(request,controller.signal);
      state='complete';if(res.destroyed)return;
      const id='chatcmpl-dot-'+reply.requestId,created=Math.floor(Date.now()/1000);
      if(request.stream){
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','Connection':'keep-alive'});
        const chunk=(delta,reason=null)=>res.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',created,model:MODEL,choices:[{index:0,delta,finish_reason:reason}]})+'\n\n');
        chunk({role:'assistant'});chunk({content:reply.text});chunk({},'stop');res.end('data: [DONE]\n\n');
      }else json(res,200,{id,object:'chat.completion',created,model:MODEL,choices:[{index:0,message:{role:'assistant',content:reply.text},finish_reason:'stop'}]});
    }catch(e){state='failed';if(!res.destroyed)fail(res,e.status||502,e instanceof BridgeError?e.message:'Bridge failed; no retry');}
  });
  // Only loopback, no CORS or secret access from browser code.
  return {server,status,async start(){await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(config.port,'127.0.0.1',resolve);});},async close(){await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));}};
}
