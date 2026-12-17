import {verifyOwnerSession,getSupabaseEnv,DEFAULT_OWNER_UUID} from './security.js';
const UNITS=['ujang-dev-terminal.service','ujang-dev-terminal.timer','nxa-autodev-pilot.service','nxa-autodev-pilot.timer'];
const STATES=new Set(['active','inactive','failed','activating','deactivating','reloading','maintenance','refreshing','unavailable']);
const OWNER_ORIGIN='https://autonomous-ai-agent-system.vercel.app';
const epoch=v=>Number.isSafeInteger(v)&&v>0&&v<=9999999999;
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function validStatusReport(report){
  if(!exact(report,['sampled_at','units'])||!epoch(report.sampled_at)||!exact(report.units,UNITS))return false;
  return UNITS.every(name=>{
    const u=report.units[name];
    if(!exact(u,['state','last_at','exit_code'])||!STATES.has(u.state))return false;
    if(u.last_at!==null&&(!epoch(u.last_at)||u.last_at>report.sampled_at+1))return false;
    if(u.state==='unavailable'&&u.last_at!==null)return false;
    return u.exit_code===null||(!name.endsWith('.timer')&&u.last_at!==null&&
      Number.isInteger(u.exit_code)&&u.exit_code>=0&&u.exit_code<=255);
  });
}
export async function handleServiceStatus({method,origin,authorization,body,query},
 {enabled,ownerId,ownerAuth,read,publish}){
  const response=(http,status)=>({http,data:{status}});
  if(!enabled)return response(503,'NOT_CONFIGURED');
  if(Object.keys(query||{}).some(k=>k!=='workspace'))return response(400,'INVALID_QUERY');
  if(method==='GET'){
    if(origin&&origin!==OWNER_ORIGIN)return response(403,'ORIGIN_FORBIDDEN');
    const a=await ownerAuth();
    if(!a?.ok||a.id!==ownerId)return response(403,'OWNER_REQUIRED');
    const x=await read(a);
    if(x?.status==='OWNER_REQUIRED')return response(403,'OWNER_REQUIRED');
    if(x?.status==='NO_REPORT')return response(200,'NO_REPORT');
    const report={sampled_at:x?.sampled_at,units:x?.units};
    if(!['FRESH','STALE'].includes(x?.status)||!validStatusReport(report))return response(503,'DATA_UNAVAILABLE');
    return {http:200,data:{status:x.status,...report}};
  }
  if(method==='POST'){
    if(origin)return response(403,'COLLECTOR_ONLY');
    const token=String(authorization||'').match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(!token)return response(401,'UNAUTHORIZED');
    if(!validStatusReport(body))return response(400,'INVALID_REPORT');
    const result=await publish(token,body);
    const code={SAVED:200,UNAUTHORIZED:401,INVALID_REPORT:400,INVALID_TIME:400,STALE_SAMPLE:409,RATE_LIMIT:429};
    return Object.hasOwn(code,result?.status)?response(code[result.status],result.status):response(503,'DATA_UNAVAILABLE');
  }
  return response(405,'METHOD_NOT_ALLOWED');
}
async function rpc(name,body,bearer){
  const e=getSupabaseEnv();
  if(!e.ok)throw Error('NOT_CONFIGURED');
  const r=await fetch(new URL('/rest/v1/rpc/'+name,e.sbUrl),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{apikey:e.sbAnon,Authorization:'Bearer '+(bearer||e.sbAnon),'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  if(!r.ok)throw Error('RPC_UNAVAILABLE');
  return r.json();
}
export default async function serviceStatusRoute(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Allow','GET, POST');
  res.setHeader('X-Content-Type-Options','nosniff');
  try{
    const r=await handleServiceStatus({
      method:req.method,origin:req.headers?.origin,authorization:req.headers?.authorization,
      body:req.body,query:req.query
    },{
      enabled:process.env.UJANG_SERVICE_STATUS_ENABLED==='true',
      ownerId:process.env.UJANG_OWNER_USER_ID||DEFAULT_OWNER_UUID,
      ownerAuth:async()=>{const a=await verifyOwnerSession(req);return {ok:a.ok,id:a.user?.id,bearer:a.bearer};},
      read:a=>rpc('nxa_service_status_read',{},a.bearer),
      publish:(token,report)=>rpc('nxa_service_status_publish',{p_token:token,p_payload:report})
    });
    return res.status(r.http).json(r.data);
  }catch{return res.status(503).json({status:'DATA_UNAVAILABLE'});}
}
