const PROD='https://autonomous-ai-agent-system.vercel.app';
const DB='https://lhqinxxgwsrduzdcxpox.supabase.co';
const ISOLATED=/(?:^|[^a-z0-9])(?:kas(?:ir)?|pos|hrd|asnet|addr|reimbursement|payslips?|employees|leave[\s._-]+requests|technician[\s._-]+assets|(?:pt[\s._-]+)?adi[\s._-]+sanggoro)(?=$|[^a-z0-9])/i;
const decisionId=/^[A-Za-z0-9_-]{8,80}$/;
const secretLike=/(?:https?:\/\/|(?:^|\W)(?:AIza|sk-|ghp_|gho_|github_pat_|sb_secret_|eyJ)[A-Za-z0-9_-]{12,}|(?:api[_ -]?key|password|token|secret)\s*[:=])/i;
const publicNote=v=>typeof v==='string'&&!secretLike.test(v)?cleanText(v,240):null;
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
    if(item.kind==='buyer_problem'&&/(^|\.)github\.com$/i.test(new URL(url).hostname))return null;
    if(!refs.some(r=>r.url===url))refs.push({url,kind:item.kind});
  }
  const buyerDomains=new Set(refs.filter(x=>x.kind==='buyer_problem').map(x=>new URL(x.url).hostname));
  if((buyerDomains.size<2)!==(v.label==='Perlu validasi'))return null;
  return {...textFields,id:d.id,status:'DRAFT',score:{value:v.value,max:100,label:v.label,ranking_reason,dimensions:fixed},evidence_sources:refs};
}
const reviewReasons={
  VALIDATED:['BUYER_SIGNAL_CONFIRMED','SERVICE_FIT_CONFIRMED','PILOT_FEASIBLE'],
  REJECTED:['NO_DEMAND','OUT_OF_SCOPE','TEST_INFEASIBLE'],
  NEEDS_MORE_EVIDENCE:['TECHNICAL_ONLY','NO_URGENCY_SIGNAL','BUYER_SIGNAL_UNVERIFIED']
};
const validScore=n=>Number.isInteger(n)&&n>=0&&n<=100;
function projectFeedback(row,item,owner,task){
  const s=row?.state;
  if(row?.owner_id!==owner||row.task_id!==task||row.draft_id!==item.id||
     s?.draft_id!==item.id||s.rule_version!==1||s.revision!==row.revision||
     !Number.isInteger(row.revision)||row.revision<1||row.revision>100||
     !Array.isArray(s.history)||s.history.length!==row.revision)throw Error('feedback scope or version');
  const history=[];
  const decisionIds=new Set();
  let prev=item.score.value;
  const prevDimensions=Object.fromEntries(dimensions.map(k=>[k,item.score.dimensions[k].points]));
  for(const h of s.history){
    const reasonCodes=Object.hasOwn(reviewReasons,h?.decision)?reviewReasons[h.decision]:[];
    const rationale=cleanText(h?.ranking_reason,700);
    if(!reasonCodes.includes(h?.reason_code)||!rationale||h.revision!==history.length+1||
       h.from_score!==prev||!validScore(h.to_score)||typeof h.decision_id!=='string'||!decisionId.test(h.decision_id)||
       decisionIds.has(h.decision_id))throw Error('feedback history');
    decisionIds.add(h.decision_id);
    const delta={},next={};
    for(const k of dimensions){
      const d=h.delta_from_previous?.[k],base=h.deltas_from_baseline?.[k];
      if(!Number.isInteger(d)||d<-8||d>8||!Number.isInteger(base)||base<-5||base>3)throw Error('feedback delta');
      const n=prevDimensions[k]+d;
      if(n<0||n>25||n!==item.score.dimensions[k].points+base)throw Error('feedback drift');
      next[k]=n;delta[k]=d;
    }
    const total=Object.values(next).reduce((a,b)=>a+b,0);
    if(h.to_score!==(item.score.label==='Perlu validasi'?Math.min(40,total):total))throw Error('feedback score');
    Object.assign(prevDimensions,next);prev=h.to_score;
    history.push({revision:h.revision,status:h.decision,reason_code:h.reason_code,
      decision_id:ISOLATED.test(h.decision_id)||secretLike.test(h.decision_id)?null:h.decision_id,
      note:publicNote(h.note),before:h.from_score,after:h.to_score,delta,ranking_reason:rationale});
  }
  const latest=history.at(-1), score=s.score;
  const expectedLabel=item.score.label==='Perlu validasi'||latest.status==='NEEDS_MORE_EVIDENCE'
    ?'Perlu validasi':item.score.label;
  if(score?.value!==latest.after||score?.max!==100||score?.label!==expectedLabel||
     cleanText(score.ranking_reason,700)!==latest.ranking_reason)throw Error('feedback projection');
  const projected={};
  for(const k of dimensions){
    const cell=score.dimensions?.[k],reason=cleanText(cell?.reason,700);
    if(cell?.points!==prevDimensions[k]||!reason)throw Error('feedback projection dimensions');
    projected[k]={points:cell.points,reason};
  }
  return {...item,score:{value:score.value,max:100,label:expectedLabel,dimensions:projected,
      ranking_reason:latest.ranking_reason},owner_review:{...latest,history}};
}

function publicReview(item) {
  const r=item.owner_review??{status:'UNREVIEWED',reason_code:null,note:null,before:null,after:null,delta:null,history:[]};
  const scoreHistory=r.history.map(h=>({
    revision:h.revision,review_status:h.status,decision_id:h.decision_id,reason_code:h.reason_code,note:h.note,
    score_before:h.before,score_after:h.after,score_delta:h.after-h.before,dimension_deltas:h.delta,ranking_reason:h.ranking_reason
  }));
  return {...item,owner_review:r,review_status:r.status,decision_id:r.decision_id??null,
    reason_code:r.reason_code,note:r.note,score_before:r.before,score_after:r.after,
    score_delta:r.before===null?null:r.after-r.before,dimension_deltas:r.delta,
    requires_validation:item.score.label==='Perlu validasi',score_history:scoreHistory};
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
      const scoped=new Map();
      for(const row of data){
        const item=projectOpportunity(row,owner);
        if(item)scoped.set(row.task_id,item);
      }
      const items=[];
      if(scoped.size){
        const reviewUrl=new URL('/rest/v1/nxa_opportunity_feedback_current',DB);
        reviewUrl.search=new URLSearchParams({select:'owner_id,task_id,draft_id,revision,state',
          owner_id:'eq.'+owner,task_id:'in.('+[...scoped.keys()].join(',')+')',limit:'101'});
        const feedbackResponse=await request(reviewUrl,{method:'GET',headers:{apikey:s.sbAnon,Authorization:'Bearer '+s.bearer},
          redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6500)});
        if(!feedbackResponse.ok)throw Error('feedback database status');
        const rows=await feedbackResponse.json();
        if(!Array.isArray(rows)||rows.length>100)throw Error('feedback database shape');
        const reviews=new Map();
        for(const row of rows){
          const item=scoped.get(row?.task_id);
          if(row?.owner_id!==owner||!item)throw Error('feedback scope');
          if(row.draft_id!==item.id)continue;
          if(reviews.has(row.task_id))throw Error('feedback duplicate state');
          reviews.set(row.task_id,projectFeedback(row,item,owner,row.task_id));
        }
        for(const [key,item] of scoped) items.push(publicReview(reviews.get(key)||item));
      }
      items.sort((a,b)=>b.score.value-a.score.value||(a.id<b.id?-1:a.id>b.id?1:0));
      return res.status(200).json({ok:true,data:{opportunities:{status:'OK',items:items.slice(0,30),omitted:data.length-items.length}}});
    }catch{return res.status(503).json({ok:false,reason:'OPPORTUNITY_DATA_UNAVAILABLE'});}
  };
}

module.exports = { projectOpportunity, projectFeedback, publicReview, createOpportunityFeed };
