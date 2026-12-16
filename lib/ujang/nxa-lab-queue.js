import { createHash } from 'node:crypto';
import { checkRuntimeStops } from '../../api/_security.js';

const HOST='https://lhqinxxgwsrduzdcxpox.supabase.co';
const ORIGIN='https://autonomous-ai-agent-system.vercel.app';
const TOPICS=new Map([
  ['crm-umkm','Riset referensi otomasi CRM untuk UMKM.'],
  ['helpdesk-isp','Riset referensi produk helpdesk ISP.']
]);
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const STATES=new Set(['IN PROGRESS','PARTIALLY COMPLETED','COMPLETED','FAILED','BLOCKED','CANCELLED']);

export function buildLabRequest(ownerId, body, now=new Date()) {
  if(!UUID.test(ownerId ?? '') || !body || typeof body!=='object' || Array.isArray(body) ||
    Object.keys(body).length!==2 || body.action!=='queue_lab_research' || !TOPICS.has(body.topic)) {
    throw Error('NXA_LAB_REQUEST_OUT_OF_SCOPE');
  }
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(now);
  const hash=createHash('sha256').update(ownerId+':nxa-web-lab:'+day+':'+body.topic).digest('hex');
  const id=[hash.slice(0,8),hash.slice(8,12),'4'+hash.slice(13,16),'8'+hash.slice(17,20),hash.slice(20,32)].join('-');
  return {id,owner_id:ownerId,title:'NXA Autonomous',objective:TOPICS.get(body.topic),
    status:'IN PROGRESS',assigned_agent:'UJANG MASTER',risk_level:'LOW',priority:1,idempotency_key:id,
    result:{nxa_action:{type:'research',topic:body.topic}}};
}

export function makeQueueLabRoute({fetcher=fetch,stop=checkRuntimeStops,now=()=>new Date()}={}) {
  return async (req,res,auth,body) => {
    res.setHeader('Cache-Control','private, no-store');
    if(req.method!=='POST') {res.setHeader('Allow','POST');return res.status(405).json({ok:false,status:'METHOD_NOT_ALLOWED'});}
    if(req.headers?.origin!==ORIGIN || req.headers?.['sec-fetch-site']==='cross-site')return res.status(403).json({ok:false,status:'NXA_ORIGIN_REQUIRED'});
    if(!/^application\/json(?:[ \t]*;|$)/i.test(req.headers?.['content-type'] ?? ''))return res.status(415).json({ok:false,status:'JSON_REQUIRED'});
    if(!auth?.ok || auth.sbUrl?.replace(/\/$/,'')!==HOST || !auth.sbAnon || !auth.bearer)return res.status(503).json({ok:false,status:'NXA_QUEUE_CONFIG'});
    let row;
    try {row=buildLabRequest(auth.user?.id,body,now());}catch{return res.status(400).json({ok:false,status:'NXA_LAB_REQUEST_OUT_OF_SCOPE'});}
    try{
      const guard=await stop({sbUrl:HOST,sbAnon:auth.sbAnon,bearer:auth.bearer,ownerId:row.owner_id});
      if(!guard?.ok)return res.status(guard?.status || 503).json({ok:false,status:guard?.code || 'NXA_STOP_UNKNOWN'});
      const endpoint=HOST+'/rest/v1/ujang_tasks';
      const headers={apikey:auth.sbAnon,Authorization:'Bearer '+auth.bearer,Accept:'application/json'};
      function call(url,init){return fetcher(url,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7000)});}
      const insert=await call(endpoint+'?on_conflict=id&select=id,status',{method:'POST',headers:{...headers,'Content-Type':'application/json',Prefer:'resolution=ignore-duplicates,return=representation'},body:JSON.stringify(row)});
      if(!insert.ok)throw Error('WRITE');
      const created=await insert.json();
      if(Array.isArray(created)&&created.length===1&&created[0]?.id===row.id&&created[0]?.status==='IN PROGRESS'){
        return res.status(202).json({ok:true,status:'QUEUED',taskId:row.id});
      }
      if(!Array.isArray(created)||created.length)throw Error('UNEXPECTED');
      const params=new URLSearchParams({select:'id,status,title,risk_level,result',id:'eq.'+row.id,owner_id:'eq.'+row.owner_id,limit:'1'});
      const prior=await call(endpoint+'?'+params,{method:'GET',headers});
      if(!prior.ok)throw Error('READ');
      const data=await prior.json(), item=Array.isArray(data)&&data.length===1?data[0]:null;
      if(item?.id!==row.id || item.title!==row.title || item.risk_level!=='LOW' ||
        item.result?.nxa_action?.type!=='research' || item.result?.nxa_action?.topic!==body.topic || !STATES.has(item.status))throw Error('MISMATCH');
      return res.status(200).json({ok:true,status:'ALREADY_EXISTS',taskId:row.id,taskStatus:item.status});
    }catch{return res.status(503).json({ok:false,status:'NXA_QUEUE_UNCONFIRMED'});}
  };
}
export default makeQueueLabRoute();
