import {verifyOwnerSession,DEFAULT_OWNER_UUID,getSupabaseEnv} from './security.js';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const filename=/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const blank=(status,code)=>({http:code,data:{status}});
const safeJob=(j)=>j && Object.fromEntries(Object.entries(j).filter(([k])=>['id','status','filename','receipt'].includes(k)));
function parseDownloadCommand(text) {
 const m=/^unduh\s+(https:\/\/\S+)\s+sebagai\s+([A-Za-z0-9][A-Za-z0-9._-]{0,119})[.!]?$/i.exec(String(text??'').trim());
 return m ? validJob(m[1],m[2]) : null;
}
function validJob(raw,name) {
 if(typeof raw!=='string'||raw.length>2048||typeof name!=='string'||!filename.test(name)||/[\x00-\x20\x7f\\]/.test(raw))return null;
 try {
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash)return null;
  return {url:u.href,filename:name};
 }catch{return null;}
}
async function handleDevDownload({body,authorization},{enabled,ownerId,ownerAuth,ownerRpc,workerRpc}) {
 if(!enabled||!uuid.test(ownerId))return blank('NOT_CONFIGURED',503);
 if(!body||Array.isArray(body)||typeof body!=='object')return blank('INVALID_REQUEST',400);
 const action=body.action;
 if(action==='claim'||action==='finish'){
  const got=String(authorization??'').match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!got)return blank('UNAUTHORIZED',401);
  if(action==='finish'&&(!uuid.test(body.id)||!uuid.test(body.lease)||typeof body.receipt!=='object'||body.receipt===null
      ||JSON.stringify(body.receipt).length>900))return blank('INVALID_RECEIPT',400);
  const data=action==='finish'?{id:body.id,lease:body.lease,receipt:body.receipt}:{};
  const job=await workerRpc(got,action,data);
  if(job?.status==='UNAUTHORIZED')return blank('UNAUTHORIZED',401);
  return {http:200,data:{status:job?.status??'IDLE',job:action==='claim'?job:safeJob(job)}};
 }
 if(!['enqueue','status'].includes(action))return blank('INVALID_ACTION',400);
 const auth=await ownerAuth();
 if(auth?.ok!==true||auth.id!==ownerId)return blank('OWNER_REQUIRED',auth?.status===503?503:403);
 if(action==='enqueue'){
  const job=validJob(body.url,body.filename);
  if(!job||!uuid.test(body.request_key))return blank('INVALID_DOWNLOAD',400);
  const r=await ownerRpc(auth,action,{...job,request_key:body.request_key});
  return {http:r.status==='QUEUED'?202:200,data:safeJob(r)};
 }
 if(!uuid.test(body.id))return blank('INVALID_JOB_ID',400);
 return {http:200,data:safeJob(await ownerRpc(auth,action,{id:body.id}))};
}


async function rpc(path,args,access) {
 const env=getSupabaseEnv();
 if(!env.ok)throw new Error('SERVER_NOT_CONFIGURED');
 const endpoint=new URL('/rest/v1/rpc/'+path,env.sbUrl);
 const r=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6500),
   headers:{apikey:env.sbAnon,Authorization:'Bearer '+(access||env.sbAnon),'Content-Type':'application/json'},
   body:JSON.stringify(args)});
 if(!r.ok)throw new Error('QUEUE_UNAVAILABLE');
 return r.json();
}
export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).json({status:'METHOD_NOT_ALLOWED'});
 if(req.headers?.origin && req.headers.origin!=='https://autonomous-ai-agent-system.vercel.app')return res.status(403).json({status:'ORIGIN_FORBIDDEN'});
 res.setHeader('Cache-Control','no-store');
 try {
  const result=await handleDevDownload({body:req.body,authorization:req.headers?.authorization},{
   enabled:process.env.UJANG_DEV_DOWNLOAD_ENABLED==='true',
   ownerId:process.env.UJANG_OWNER_USER_ID||DEFAULT_OWNER_UUID,
   ownerAuth:async()=>{const r=await verifyOwnerSession(req);return {ok:r.ok,id:r.user?.id,status:r.status,bearer:r.bearer}},
   ownerRpc:(auth,op,data)=>rpc('ujang_dev_download_owner',{p_op:op,p_data:data},auth.bearer),
   workerRpc:(token,op,data)=>rpc('ujang_dev_download_worker',{p_token:token,p_op:op,p_data:data})
  });
  return res.status(result.http).json(result.data);
 }catch{return res.status(503).json({status:'QUEUE_UNAVAILABLE'});}
}
