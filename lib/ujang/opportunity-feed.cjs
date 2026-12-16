const PROD='https://autonomous-ai-agent-system.vercel.app';
const DB='https://lhqinxxgwsrduzdcxpox.supabase.co';
const ISOLATED=/(?:^|[^a-z0-9])(?:kas(?:ir)?|pos|hrd|asnet|addr|reimbursement|payslips?|employees|leave[\s._-]+requests|technician[\s._-]+assets|(?:pt[\s._-]+)?adi[\s._-]+sanggoro)(?=$|[^a-z0-9])/i;
const dimensions=['evidence','urgency','fit','testability'];
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function cleanText(v,max){
  if(typeof v!=='string')return null;
  const s=v.normalize('NFKC').trim();
  return s&&s.length<=max&&!ISOLATED.test(s)&&!/[\u0000-\u001f]/.test(s)?s:null;
}
function sourceUrl(raw){
  try{
    if(typeof raw!=='string'||raw.length>360)return null;
    const u=new URL(raw);
    const parts=decodeURIComponent(u.hostname+u.pathname);
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&!u.port&&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)&&!/(?:\.local|\.localhost|\.internal|\.test|\.invalid)$/i.test(u.hostname)&&!ISOLATED.test(parts)?u.href:null;
  }catch{return null;}
}
function projectOpportunity(row,owner){
  const d=row?.opportunity_draft;
  if(row?.owner_id!==owner||!uuid.test(row.task_id)||d?.status!=='DRAFT'||d.version!==1||
     d.research_task_id!==row.task_id||!/^[a-f0-9]{64}$/.test(d.id||''))return null;
  const v=d.score;
  if(!Number.isInteger(v?.value)||v.value<0||v.value>100||v.max!==100||!['Perlu validasi','Layak ditinjau'].includes(v.label)||
     (v.label==='Perlu validasi'&&v.value>40))return null;
  const textFields={};
  for(const k of ['topic','problem','target_buyer','next_action','kill_criteria']){
    textFields[k]=cleanText(d[k],300); if(!textFields[k])return null;
  }
  if(textFields.topic!==cleanText(row.topic,300))return null;
  const ranking_reason=cleanText(v.ranking_reason,400); if(!ranking_reason)return null;
  const fixed={};
  for(const key of dimensions){
    const i=v.dimensions?.[key],reason=cleanText(i?.reason,400);
    if(!Number.isInteger(i?.points)||i.points<0||i.points>25||!reason)return null;
    fixed[key]={points:i.points,reason};
  }
  const total=Object.values(fixed).reduce((n,x)=>n+x.points,0);
  if(v.value!==(v.label==='Perlu validasi'?Math.min(total,40):total))return null;
  if(!Array.isArray(row.sources)||!Array.isArray(d.evidence_sources)||d.evidence_sources.length>12)return null;
  const original=new Set(row.sources.slice(0,12).map(x=>sourceUrl(x?.url)).filter(Boolean));
  const refs=[];
  for(const item of d.evidence_sources){
    const url=sourceUrl(item?.url);
    if(!url||!original.has(url)||!['technical_reference','buyer_problem','unclassified_reference'].includes(item?.kind))return null;
    if(!refs.some(r=>r.url===url))refs.push({url,kind:item.kind});
  }
  return {...textFields,id:d.id,status:'DRAFT',score:{value:v.value,max:100,label:v.label,ranking_reason,dimensions:fixed},evidence_sources:refs};
}
function createOpportunityFeed({verify,request=fetch}) {
  return async function(req,res){
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Vary','Origin, Authorization');
    const origin=req.headers?.origin;
    if(origin&&origin!==PROD)return res.status(403).json({ok:false,reason:'ORIGIN_REJECTED'});
    if(origin===PROD)res.setHeader('Access-Control-Allow-Origin',PROD);
    res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Authorization');
    if(req.method==='OPTIONS')return res.status(204).end();
    if(req.method!=='GET'){res.setHeader('Allow','GET, OPTIONS');return res.status(405).json({ok:false,reason:'METHOD_REJECTED'});}
    if(req.query?.view!=='opportunities')return res.status(404).json({ok:false,reason:'VIEW_NOT_FOUND'});
    try{
      const s=await verify(req);
      if(!s?.ok)return res.status(s?.status===403?403:401).json({ok:false,reason:'OWNER_REQUIRED'});
      const owner=s.user?.id;
      if(!uuid.test(owner||'')||new URL(s.sbUrl).origin!==DB||!s.sbAnon||!s.bearer)
        return res.status(503).json({ok:false,reason:'OPPORTUNITY_DATA_UNAVAILABLE'});
      const url=new URL('/rest/v1/nxa_research_notes',DB);
      url.search=new URLSearchParams({select:'task_id,owner_id,topic,sources,opportunity_draft',owner_id:'eq.'+owner,
        opportunity_draft:'not.is.null',order:'opportunity_draft->score->value.desc.nullslast,created_at.desc,task_id.asc',limit:'100'});
      const response=await request(url,{method:'GET',headers:{apikey:s.sbAnon,Authorization:'Bearer '+s.bearer},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6500)});
      if(!response.ok)throw Error('database status');
      const data=await response.json(); if(!Array.isArray(data)||data.length>100)throw Error('database shape');
      const items=data.map(row=>projectOpportunity(row,owner)).filter(Boolean).sort((a,b)=>b.score.value-a.score.value||(a.id<b.id?-1:a.id>b.id?1:0));
      return res.status(200).json({ok:true,data:{opportunities:{status:'OK',items:items.slice(0,30),omitted:data.length-items.length}}});
    }catch{return res.status(503).json({ok:false,reason:'OPPORTUNITY_DATA_UNAVAILABLE'});}
  };
}

module.exports = { projectOpportunity, createOpportunityFeed };
