import {verifyOwnerSession,getSupabaseEnv,DEFAULT_OWNER_UUID} from './security.js';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const goodScript=s=>typeof s==='string'&&s.trim().length>0&&Buffer.byteLength(s,'utf8')<=16000&&!s.includes('\0');
const ownerActs=new Set(['enqueue','status','qa_enqueue']);
export function jsSyntaxScript(source){
  if(typeof source!=='string'||!source.trim()||Buffer.byteLength(source,'utf8')>8000||source.includes(String.fromCharCode(0)))return null;
  const inert=Buffer.from(source,'utf8').toString('base64');
  return [
    'set -eu',
    "printf '%s' '"+inert+"' | /usr/bin/base64 -d > /work/ujang-qa.mjs",
    "if /tools/node --check /work/ujang-qa.mjs >/dev/null 2>&1; then echo NXA_JS_SYNTAX_OK; else echo NXA_JS_SYNTAX_FAILED; exit 1; fi"
  ].join('\n');
}
const workerActs=new Set(['claim','alive','finish']);
export async function terminalAction({body,authorization},{enabled,ownerAuth,ownerRpc,workerRpc,ownerId}){
  const ret=(http,status)=>({http,data:{status}});
  if(!enabled)return ret(503,'NOT_CONFIGURED');
  if(!body||typeof body!=='object'||Array.isArray(body))return ret(400,'INVALID_REQUEST');
  const action=body.action;
  if(ownerActs.has(action)){
    const auth=await ownerAuth();
    if(auth?.ok!==true||auth.id!==ownerId)return ret(403,'OWNER_REQUIRED');
    if(typeof body.id!=='string'||!uuid.test(body.id))return ret(400,'INVALID_ID');
    if(action==='enqueue'&&!goodScript(body.script))return ret(400,'INVALID_SCRIPT');
    const script=action==='qa_enqueue'?jsSyntaxScript(body.source):body.script;
    if(action==='qa_enqueue'&&(!script||Object.keys(body).some(k=>!['action','id','source'].includes(k))))return ret(400,'INVALID_QA_SOURCE');
    const op=action==='qa_enqueue'?'enqueue':action;
    const r=await ownerRpc(auth,op,op==='enqueue'?{id:body.id,script}:{id:body.id});
    return {http:r.status==='QUEUED'?202:200,data:{id:r.id,status:r.status,receipt:r.receipt}};
  }
  if(!workerActs.has(action))return ret(400,'INVALID_ACTION');
  const token=String(authorization??'').match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!token)return ret(401,'UNAUTHORIZED');
  if(action!=='claim'&&(!uuid.test(body.lease??'')||!uuid.test(body.id??'')))return ret(400,'INVALID_ID');
  if(action==='finish'&&(!body.receipt||typeof body.receipt!=='object'||JSON.stringify(body.receipt).length>12000))return ret(400,'INVALID_RECEIPT');
  const p=action==='claim'?{}:action==='alive'?{id:body.id,lease:body.lease}:{id:body.id,lease:body.lease,receipt:body.receipt};
  const r=await workerRpc(token,action,p);
  if(r?.status==='UNAUTHORIZED')return ret(401,'UNAUTHORIZED');
  return {http:200,data:{status:r?.status||'IDLE',job:action==='claim'?r:undefined}};
}

async function rpc(name,args,bearer){
 const env=getSupabaseEnv();
 if(!env.ok)throw Error('NOT_CONFIGURED');
 const r=await fetch(new URL('/rest/v1/rpc/'+name,env.sbUrl),{method:'POST',redirect:'error',
  signal:AbortSignal.timeout(5500),
  headers:{Authorization:'Bearer '+(bearer||env.sbAnon),apikey:env.sbAnon,'Content-Type':'application/json'},
  body:JSON.stringify(args)});
 if(!r.ok)throw Error('QUEUE_UNAVAILABLE');
 return r.json();
}
export default async function terminalRoute(req,res){
 if(req.method!=='POST')return res.status(405).json({status:'METHOD_NOT_ALLOWED'});
 if(req.headers?.origin&&req.headers.origin!=='https://autonomous-ai-agent-system.vercel.app')return res.status(403).json({status:'ORIGIN_FORBIDDEN'});
 res.setHeader('Cache-Control','no-store');
 try {
  const r=await terminalAction({body:req.body,authorization:req.headers?.authorization},{
   enabled:process.env.UJANG_DEV_TERMINAL_ENABLED==='true',
   ownerId:process.env.UJANG_OWNER_USER_ID||DEFAULT_OWNER_UUID,
   ownerAuth:async()=>{const a=await verifyOwnerSession(req);return {ok:a.ok,id:a.user?.id,bearer:a.bearer}},
   ownerRpc:(a,op,p)=>rpc('ujang_dev_terminal_owner',{p_op:op,p},a.bearer),
   workerRpc:(t,op,p)=>rpc('ujang_dev_terminal_worker',{p_token:t,p_op:op,p})
  });
  return res.status(r.http).json(r.data);
 }catch{return res.status(503).json({status:'QUEUE_UNAVAILABLE'});}
}
