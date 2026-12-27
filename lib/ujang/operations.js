import { createGa4Jwt } from './ga4-auth.js';
import { ownerTikTokSummary,runMarketIntelligence,readCrmProspects } from './chat-market-intelligence.js';
import { readMonthlyFinance } from './monthly-finance.js';
import { runLeadQualification } from './lead-qualification.js';
import { marketOperation } from './market-research.js';
import { findIspCandidates } from './search-sources.js';
import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from './security.js';
const sensitive = /(?:bearer\s+\S+|\b(?:sk-|ghp_|gho_|sb_secret_|github_pat_|AIza|eyJ)[\w.-]{12,}|\d{7,12}:[\w-]{30,}|(?:password|token|secret|api[_ -]?key)\s*[:=])/i;
function safeDraft(value){
  return typeof value==='string' && value.trim().length>0 && value.length<=6000 &&
    !sensitive.test(value) && !/["'](?:tool|tool_calls?|function_call)["']\s*:/i.test(value);
}

const TOOLS = Object.freeze([
  { id: 'market_research', label: 'Riset tiga segmen dan penyimpanan sumber', mode: 'DRAFT_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'campaign_outcome', label: 'Catat hasil kampanye yang dilaporkan Owner', mode: 'OWNER_REPORTED', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'campaign_analytics', label: 'Analitik hasil kampanye', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'web_search', label: 'Riset publik', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'isp_outreach_draft', label: 'Draf pendekatan ISP berbasis bukti', mode: 'DRAFT_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'lead_pipeline_summary', label: 'Ringkasan tahap prospek NexaFlow', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'marketing_brief', label: 'Draf kampanye internal', mode: 'DRAFT_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'make_content_status', label: 'Status antrean konten Make', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: true },
  { id: 'make_content_enqueue', label: 'Antrekan draf konten untuk Make', mode: 'DRAFT_ONLY', route: 'CHAT_OWNER', needsSetup: true },
  { id: 'ujang_task_summary', label: 'Ringkasan status tugas NexaFlow', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'ujang_flow_status', label: 'Bukti run Flow UJANG', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'product_catalog_summary', label: 'Katalog produk penawaran NXA tersinkron', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'tiktok_ads_summary', label: 'TikTok Ads laporan berbayar 7 hari', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: true },
  { id: 'monthly_finance_report', label: 'Laporan keuangan bulanan per perusahaan NXA', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'lead_qualification', label: 'Pemeriksaan ulang sumber dan prioritas kandidat CRM', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'crm_prospect_evidence', label: 'Bukti kandidat prospek tersimpan', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'market_intelligence_scan', label: 'Riset prospek Bogor dari profil pemasaran publik dan simpan bila Owner meminta', mode: 'OWNER_SCOPED', route: 'CHAT_OWNER', needsSetup: false },
  { id: 'ga4_traffic_summary', label: 'Google Analytics 4', mode: 'READ_ONLY', route: 'CHAT_OWNER', needsSetup: true },
  { id: 'gmail', label: 'Gmail', mode: 'READ_METADATA', route: 'EXISTING_CONSENT', needsSetup: true },
  { id: 'whatsapp_business', label: 'WhatsApp Business', mode: 'INBOUND_ONLY', route: 'EXISTING_WEBHOOK', needsSetup: true },
  { id: 'telegram_account', label: 'Telegram', mode: 'ACCOUNT_STATUS', route: 'EXISTING_ACCOUNT_CHECK', needsSetup: true },
  { id: 'ubuntu_vps_health', label: 'VPS Ubuntu', mode: 'READ_ONLY', route: 'SEPARATE_OPERATOR_CLI', needsSetup: true },
  ...[['instagram','Instagram Professional'],['facebook','Facebook Pages'],['linkedin','LinkedIn'],['tiktok','TikTok']].map(([id,label])=>
    ({id,label,mode:'NOT_IMPLEMENTED',route:'NO_OFFICIAL_ADAPTER',needsSetup:true}))
]);
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ANALYTICS_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const GA4_PROPERTY = () => String(process.env.UJANG_GA4_PROPERTY_ID || '').trim();
const configured = () => /^\d{1,15}$/.test(GA4_PROPERTY()) && Boolean(process.env.UJANG_GA4_SERVICE_ACCOUNT_EMAIL && process.env.UJANG_GA4_PRIVATE_KEY);
const send = (res, code, data) => res.status(code).json(data);
const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');

export async function ga4Report(days, campaign = '', offset = 0) {
  if (!Number.isInteger(days) || days < 1 || days > 90 || !Number.isInteger(offset) || offset < 0 || offset > 90) return [400,{ok:false,status:'INVALID_ARGUMENTS'}];
  if (!configured()) return [503, { ok:false, status:'NEEDS_CONFIG' }];
  const now = Math.floor(Date.now() / 1000);
  let jwt;
  try {
    jwt=createGa4Jwt({
      serviceAccountEmail:process.env.UJANG_GA4_SERVICE_ACCOUNT_EMAIL,
      privateKey:process.env.UJANG_GA4_PRIVATE_KEY,
      audience:TOKEN_URL,scope:ANALYTICS_SCOPE,now
    });
  } catch {
    return [503,{ok:false,status:'GOOGLE_PRIVATE_KEY_INVALID'}];
  }
  let tokenResponse;
  try {
    tokenResponse=await fetch(TOKEN_URL,{
      method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},redirect:'error',signal:AbortSignal.timeout(10000),
      body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:jwt})
    });
  } catch {
    return [502,{ok:false,status:'GOOGLE_AUTH_UNREACHABLE'}];
  }
  if (!tokenResponse.ok) return [502,{ok:false,status:'GOOGLE_AUTH_FAILED',http_status:tokenResponse.status}];
  const token=await tokenResponse.json().catch(()=>null);
  if (typeof token?.access_token!=='string' || !token.access_token) return [502,{ok:false,status:'GOOGLE_INVALID_TOKEN_RESPONSE'}];
  let response;
  try {
    response=await fetch('https://analyticsdata.googleapis.com/v1beta/properties/'+GA4_PROPERTY()+':runReport',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token.access_token},
      redirect:'error',signal:AbortSignal.timeout(10000),
      body:JSON.stringify({dateRanges:[{startDate:(days+offset)+'daysAgo',endDate:offset?(offset+1)+'daysAgo':'yesterday'}],
        metrics:[{name:'sessions'},{name:'activeUsers'}],
        ...(campaign ? {dimensionFilter:{filter:{fieldName:'sessionCampaignName',
          stringFilter:{matchType:'EXACT',value:campaign,caseSensitive:true}}}} : {}),
        limit:1})
    });
  } catch {
    return [502,{ok:false,status:'GOOGLE_REPORT_UNREACHABLE'}];
  }
  if(!response.ok)return [502,{ok:false,status:'GOOGLE_REPORT_FAILED',http_status:response.status}];
  const report=await response.json().catch(()=>null);
  const invalid = () => [502,{ok:false,status:'GOOGLE_INVALID_REPORT'}];
  const noData = () => [200,{ok:true,status:'NO_DATA',days}];
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(report)) return invalid();

  const { kind, metadata, rowCount, rows, metricHeaders } = report;
  const expectedHeaders = Array.isArray(metricHeaders) && metricHeaders.length===2 &&
    metricHeaders[0]?.name==='sessions' && metricHeaders[1]?.name==='activeUsers';
  const emptyRows = rows===undefined || (Array.isArray(rows) && rows.length===0);
  const emptyCount = rowCount===undefined || rowCount===0;
  const omittedHeaders = metricHeaders===undefined || (Array.isArray(metricHeaders) && metricHeaders.length===0);
  // GA4 can return only kind and metadata for a successful report without data.
  if (emptyRows && emptyCount &&
      (expectedHeaders || (kind==='analyticsData#runReport' && isObject(metadata) && omittedHeaders))) return noData();

  if (!expectedHeaders || rowCount===0 || !Array.isArray(rows) || rows.length===0) return invalid();
  const metrics=rows[0]?.metricValues;
  if (!Array.isArray(metrics) || metrics.length!==2) return invalid();
  const values=metrics.map(metric=>metric?.value);
  if (!values.every(value=>typeof value==='string' && /^\d{1,15}$/.test(value))) return invalid();
  return [200,{ok:true,status:'VERIFIED',days,sessions:Number(values[0]),active_users:Number(values[1]),http_status:response.status}];
}

const PIPELINE_STAGES = Object.freeze({
  candidate:['LEAD','NEW','PROSPECT'],
  contacted:['CONTACTED'],
  qualified:['QUALIFIED'],
  proposal:['PROPOSAL','PROPOSAL_SENT'],
  pilot:['PILOT'],
  won:['WON'],
  lost:['LOST']
});
export async function readLeadPipeline({sbUrl,sbAnon,bearer,user},fetcher=fetch) {
  const counts={};
  const buckets=[['total',[]],...Object.entries(PIPELINE_STAGES)];
  try {
    const pairs=await Promise.all(buckets.map(async ([key,stages])=>{
      const query=new URLSearchParams({select:'id',owner_id:'eq.'+user.id});
      if(stages.length)query.set('stage','in.('+stages.join(',')+')');
      const r=await fetcher(sbUrl+'/rest/v1/ujang_clients?'+query,{
        method:'HEAD',headers:{apikey:sbAnon,Authorization:'Bearer '+bearer,Prefer:'count=exact',Range:'0-0'},
        redirect:'error',signal:AbortSignal.timeout(6500)
      });
      const raw=r.headers.get('content-range')?.match(/(?:^|\/)(\d+)$/)?.[1];
      if(!(r.ok||(r.status===416&&raw==='0'))||raw===undefined||!Number.isSafeInteger(Number(raw)))throw Error('COUNT_UNVERIFIED');
      return [key,Number(raw)];
    }));
    Object.assign(counts,Object.fromEntries(pairs));
    const recognized=Object.keys(PIPELINE_STAGES).reduce((n,k)=>n+counts[k],0);
    if(recognized>counts.total)return {ok:false,status:'PIPELINE_COUNT_UNVERIFIED'};
    counts.unclassified=counts.total-recognized;
    return {ok:true,status:'VERIFIED',scope:'OWNER_STAGE_COUNTS_ONLY',counts,as_of:new Date().toISOString()};
  }catch{return {ok:false,status:'PIPELINE_COUNT_UNVERIFIED'};}
}
const leadName=s=>String(s??'').toLowerCase().replace(/^pt[.\s]+/,'').replace(/[^\p{L}\d]+/gu,' ').trim();
export async function draftIspOutreach(args,{find=findIspCandidates}={}) {
  const keys=Object.keys(args);
  if(keys.some(k=>!['region','company'].includes(k))||keys.some(k=>typeof args[k]!=='string'||args[k].length>100)||sensitive.test(JSON.stringify(args)))
    return [400,{ok:false,status:'INVALID_ARGUMENTS'}];
  const region=String(args.region||'').trim(),name=String(args.company||'').trim();
  if((region&&(!/^[\p{L}\s-]{1,60}$/u.test(region)))||(name&&!/^[\p{L}\p{N} .&-]{2,100}$/u.test(name)))
    return [400,{ok:false,status:'INVALID_ARGUMENTS'}];
  // Use the existing verified directory and reviewed first-party support sources.
  // Do not browse URLs from the user, fetch arbitrary hosts, or contact a candidate.
  try {
    const found=await find(/^indonesia$/i.test(region)?'':region,{lookup:async()=>({results:[]})});
    if(!found?.ok)return [502,{ok:false,status:'DIRECTORY_UNAVAILABLE'}];
    const list=Array.isArray(found.candidates)?found.candidates:[];
    const candidate=name?list.find(x=>[x.company,x.brand].some(v=>leadName(v)===leadName(name))):
      list.find(x=>x.evidence?.label&&x.evidence?.question);
    const e=candidate?.evidence;
    if(!e||!['official_page','reviewed_official_reference'].includes(e.kind)||!safeDraft(e.label)||!safeDraft(e.question)||
       !/^https:\/\//i.test(e.url)||!safeDraft(candidate.company))
      return [200,{ok:true,status:'INSUFFICIENT_EVIDENCE',candidates_checked:list.length,contacted:0,crm_written:false}];
    const commercialName=candidate.brand&&candidate.brand!=='-'&&safeDraft(candidate.brand)?candidate.brand:candidate.company;
    return [200,{ok:true,status:'DRAFT_ONLY',company:candidate.company,source:{url:e.url,kind:e.kind,reviewed_on:e.reviewed_on||null},
      observed:e.label,question:e.question,
      text:'Halo tim '+commercialName+', saya dari NexaFlow. '+e.label+' '+e.question+' Kalau penggabungan laporan masih menyita waktu, kami bisa bantu uji dengan tiket anonim tanpa mengganti alur dukungan yang sudah berjalan.',
      next_step:'Validasi kebutuhan dengan penanggung jawab helpdesk. Jika relevan, ukur waktu triase dan salah pengelompokan dalam pilot 7 hari.',
      buying_intent_confirmed:false,contacted:0,crm_written:false}];
  }catch{return [502,{ok:false,status:'OUTREACH_DRAFT_UNAVAILABLE'}];}
}

async function marketDb({sbUrl,sbAnon,bearer}, table, options) {
  if (!['ujang_projects','ujang_market_research_runs','ujang_campaign_outcomes','ujang_marketing_profiles'].includes(table)) {
    throw Error('MARKET_TABLE_FORBIDDEN');
  }
  const response = await fetch(new URL('/rest/v1/'+table+'?'+options.query,sbUrl),{
    method: options.method || 'GET',
    headers:{apikey:sbAnon,Authorization:'Bearer '+bearer,'Content-Type':'application/json',
      ...(options.prefer ? {Prefer:options.prefer} : {})},
    redirect:'error',signal:AbortSignal.timeout(5000),
    ...(options.body ? {body:JSON.stringify(options.body)} : {})
  });
  if(!response.ok)throw Error('MARKET_DATABASE_UNAVAILABLE');
  const data=await response.json();
  if(!Array.isArray(data))throw Error('MARKET_DATABASE_INVALID');
  return data;
}

export default async function handler(req,res) {
  const cors=applyStrictCors(req,res,'POST, OPTIONS');
  if(!cors.ok)return send(res,403,{ok:false,status:'CORS_FORBIDDEN'});
  if(req.method==='OPTIONS')return res.status(200).end();
  if(req.method!=='POST')return send(res,405,{ok:false,status:'METHOD_NOT_ALLOWED'});
  const auth=await verifyOwnerSession(req);
  if(!auth.ok)return send(res,auth.status,{ok:false,status:auth.code});
  const {sbUrl,sbAnon,bearer,user}=auth;
  const stops=await checkRuntimeStops({sbUrl,sbAnon,bearer,ownerId:user.id});
  if(!stops.ok)return send(res,stops.status,{ok:false,status:stops.code});
  let body;
  try { body=typeof req.body==='string'?JSON.parse(req.body):req.body; }
  catch { return send(res,400,{ok:false,status:'BAD_REQUEST'}); }
  if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).some(k=>!['action','args','chat_mode'].includes(k))) return send(res,400,{ok:false,status:'BAD_REQUEST'});
  if (body.chat_mode !== undefined && !['ASK','AUTO','EXEC'].includes(body.chat_mode)) {
    return send(res,400,{ok:false,status:'INVALID_CHAT_MODE'});
  }
  if (body.chat_mode==='ASK' && ['market_research','campaign_outcome','make_content_enqueue'].includes(body.action)) {
    return send(res,403,{ok:false,status:'ASK_READ_ONLY',reason:'Gunakan AUTO atau EXEC untuk menyimpan riset atau mencatat hasil kampanye.'});
  }
  const args=body.args===undefined?{}:body.args;
  if(!args||Array.isArray(args)||typeof args!=='object')return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
  const keys=Object.keys(args);
  if (['make_content_enqueue','make_content_status'].includes(body.action)) {
    res.setHeader('Cache-Control','no-store');
    const enqueue = body.action === 'make_content_enqueue';
    if (enqueue ? keys.length !== 2 || typeof args.product !== 'string' ||
      args.product.trim().length < 2 || args.product.length > 140 ||
      !['instagram','facebook','tiktok','telegram','linkedin'].includes(args.channel) : keys.length > 0) {
      return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
    }
    try {
      const response = await fetch(new URL('/rest/v1/rpc/nxa_make_content_owner',sbUrl),{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{apikey:sbAnon,Authorization:'Bearer '+bearer,'Content-Type':'application/json'},
        body:JSON.stringify({p_action:enqueue?'enqueue':'status',
          p_product:enqueue?args.product.trim():null,p_channel:enqueue?args.channel:null})
      });
      if (!response.ok) throw Error('MAKE_QUEUE_UNAVAILABLE');
      const result=await response.json();
      const accepted=['QUEUED','ALREADY_QUEUED','CLAIMED','PREPARED','CANCELLED','EMPTY'].includes(result?.status);
      return send(res,accepted?200:result?.status==='LOCKED'?423:409,{...result,ok:accepted});
    } catch {
      return send(res,503,{ok:false,status:'MAKE_QUEUE_UNAVAILABLE'});
    }
  }
  if (['market_research','campaign_outcome','campaign_analytics'].includes(body.action) ||
      (body.action === 'marketing_brief' && Object.hasOwn(args,'research_id'))) {
    res.setHeader('Cache-Control','no-store');
    const [code,data] = await marketOperation(body.action,args,auth,{db:marketDb,traffic:ga4Report});
    return send(res,code,data);
  }
  if(body.action==='monthly_finance_report') {
    res.setHeader('Cache-Control','no-store');
    const [code,data]=await readMonthlyFinance(args,auth,{stops:async()=>Boolean((await checkRuntimeStops({sbUrl,sbAnon,bearer,ownerId:user.id})).ok)});
    return send(res,code,data);
  }
  if(body.action==='lead_qualification') {
    res.setHeader('Cache-Control','no-store');
    const [code,data]=await runLeadQualification(args,auth,{stops:async()=>Boolean((await checkRuntimeStops({sbUrl,sbAnon,bearer,ownerId:user.id})).ok)});
    return send(res,code,data);
  }
  if(body.action==='crm_prospect_evidence') {
    if(keys.length)return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
    res.setHeader('Cache-Control','no-store');
    const [code,data]=await readCrmProspects(auth);return send(res,code,data);
  }
  if(body.action==='tiktok_ads_summary') {
    if(keys.length)return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
    res.setHeader('Cache-Control','no-store');
    const [code,data]=await ownerTikTokSummary(auth);return send(res,code,data);
  }
  if(body.action==='market_intelligence_scan') {
    if(args.save===true&&!['AUTO','EXEC'].includes(body.chat_mode))return send(res,403,{ok:false,status:'ASK_READ_ONLY'});
    res.setHeader('Cache-Control','no-store');
    const [code,data]=await runMarketIntelligence(args,auth,{stops:async()=>Boolean((await checkRuntimeStops({sbUrl,sbAnon,bearer,ownerId:user.id})).ok)});
    return send(res,code,data);
  }
  switch(body.action){
  case 'operations_registry':
    if(keys.length)return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
    return send(res,200,{ok:true,status:'REGISTRY_ONLY',tools:TOOLS.map(t=>({...t, live_connection_verified:false,
      readiness:t.mode==='NOT_IMPLEMENTED'?'NEEDS_OFFICIAL_ADAPTER':t.id==='ubuntu_vps_health'?'DIRECT_LOGS_OPERATOR_ONLY':t.id==='ga4_traffic_summary'?(configured()?'CONFIGURED_NOT_TESTED':'NEEDS_CONFIG'):t.needsSetup?'NEEDS_ACCOUNT_VERIFICATION':'AVAILABLE_IN_CODE'}))});
  case 'isp_outreach_draft': {
    const [code,result]=await draftIspOutreach(args);
    return send(res,code,result);
  }
  case 'lead_pipeline_summary': {
    if(keys.length)return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
    const result=await readLeadPipeline(auth);
    return send(res,result.ok?200:502,result);
  }
  case 'marketing_brief':
    return send(res,409,{ok:false,status:'RESEARCH_REQUIRED',reason:'Buat riset pasar terlebih dahulu, lalu gunakan ID riset yang tersimpan untuk menyusun draf kampanye.'});
  case 'ujang_task_summary': {
    if(keys.length)return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
    const buckets={};
    try {
      for (const [label,filter] of [['total',''],['completed','&status=eq.COMPLETED'],['in_progress','&status=eq.IN%20PROGRESS']]) {
        const response=await fetch(sbUrl+'/rest/v1/ujang_tasks?select=id&owner_id=eq.'+encodeURIComponent(user.id)+filter,{
          method:'HEAD',headers:{apikey:sbAnon,Authorization:'Bearer '+bearer,Prefer:'count=exact',Range:'0-0'},
          redirect:'error',signal:AbortSignal.timeout(8000)
        });
        const count=response.headers?.get('content-range')?.match(/\/(\d+)$/)?.[1];
        if (!(response.ok || (response.status===416 && count==='0')) || count===undefined) return send(res,502,{ok:false,status:'TASK_COUNT_UNVERIFIED'});
        buckets[label]=Number(count);
      }
    } catch { return send(res,502,{ok:false,status:'TASK_COUNT_UNVERIFIED'}); }
    return send(res,200,{ok:true,status:'VERIFIED',counts:buckets});
  }
  case 'ujang_flow_status': {
    if(keys.length)return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
    try {
      const query=new URLSearchParams({
        select:'id,created_at,status,source:events->0->>source',
        owner_id:'eq.'+user.id,automation_key:'eq.nexaflow-proposal-v1',limit:'2'
      });
      const response=await fetch(sbUrl+'/rest/v1/ujang_flow_runs?'+query,{
        method:'GET',headers:{apikey:sbAnon,Authorization:'Bearer '+bearer},
        redirect:'error',signal:AbortSignal.timeout(8000)
      });
      if(!response.ok)return send(res,502,{ok:false,status:'FLOW_STATUS_UNVERIFIED'});
      const rows=await response.json();
      const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const allowed=['QUEUED','RUNNING','RETRY','COMPLETED','FAILED','CANCELLED'];
      if(!Array.isArray(rows)||rows.length>2||rows.some(r=>!r||!uuid.test(r.id)||typeof r.created_at!=='string'||!Number.isFinite(Date.parse(r.created_at))||!allowed.includes(r.status)))return send(res,502,{ok:false,status:'FLOW_STATUS_UNVERIFIED'});
      let heartbeat=null;
      try {
        const hbQuery=new URLSearchParams({select:'status,last_heartbeat',owner_id:'eq.'+user.id,
          id:'eq.6baaa8ad-8b54-4615-b21a-ef7ad189e40a',worker_name:'eq.ujang-ubuntu-flow',limit:'1'});
        const hbRes=await fetch(sbUrl+'/rest/v1/ujang_worker_heartbeats?'+hbQuery,{
          method:'GET',headers:{apikey:sbAnon,Authorization:'Bearer '+bearer},
          redirect:'error',signal:AbortSignal.timeout(5000)
        });
        if(hbRes.ok){
          const data=await hbRes.json(),h=Array.isArray(data)&&data.length===1?data[0]:null;
          const at=typeof h?.last_heartbeat==='string'?Date.parse(h.last_heartbeat):NaN;
          const age=Date.now()-at;
          if(Number.isFinite(at)&&age>=-30000&&['IDLE','LOCKDOWN','ERROR'].includes(h?.status))
            heartbeat={at:new Date(at).toISOString(),status:h.status,fresh:age<=12*60000};
        }
      } catch { /* Run evidence is independent of the host heartbeat. */ }
      return send(res,200,{ok:true,status:rows.length?'VERIFIED':'NO_DATA',scope:'UJANG_OWNER_FLOW_METADATA',vps_logs_verified:false,
        heartbeat,runs:rows.map(r=>({id:r.id,created_at:new Date(r.created_at).toISOString(),status:r.status,source:r.source==='scheduler'?'scheduler':'unknown'}))});
    } catch { return send(res,502,{ok:false,status:'FLOW_STATUS_UNVERIFIED'}); }
  }
  case 'product_catalog_summary': {
    if(keys.length)return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
    try {
      const query=new URLSearchParams({
        select:'id,title,product_name,product_tagline,description,product_flow,product_advantages,target_audience,pricing_summary,selling_price_idr,cta_link,status,synced_to_agents_at',
        owner_id:'eq.'+user.id,is_product_offer:'eq.true',status:'neq.ARCHIVED',order:'created_at.desc',limit:'20'
      });
      const response=await fetch(sbUrl+'/rest/v1/ujang_projects?'+query,{
        method:'GET',headers:{apikey:sbAnon,Authorization:'Bearer '+bearer},
        redirect:'error',signal:AbortSignal.timeout(8000)
      });
      if(!response.ok)return send(res,502,{ok:false,status:'PRODUCT_CATALOG_UNVERIFIED'});
      const rows=await response.json();
      const products=(Array.isArray(rows)?rows:[]).map(p=>({
        id:p.id,
        name:p.product_name||p.title,
        tagline:p.product_tagline||'',
        description:p.description||'',
        flow:p.product_flow||'',
        advantages:p.product_advantages||'',
        target_audience:p.target_audience||'',
        pricing_summary:p.pricing_summary||'',
        selling_price_idr:Number(p.selling_price_idr||0),
        cta_link:p.cta_link||'',
        status:p.status||'ACTIVE',
        synced_at:p.synced_to_agents_at||null
      }));
      return send(res,200,{ok:true,status:'VERIFIED',count:products.length,products});
    } catch { return send(res,502,{ok:false,status:'PRODUCT_CATALOG_UNVERIFIED'}); }
  }
  case 'ga4_traffic_summary': {
    if(keys.some(k=>k!=='days') || (args.days!==undefined && ![7,14,30].includes(args.days)))return send(res,400,{ok:false,status:'INVALID_ARGUMENTS'});
    const [code,data]=await ga4Report(args.days??7);
    console.info('GA4_TRAFFIC_SUMMARY',data.status,Number.isInteger(data.http_status)?data.http_status:null);
    return send(res,code,data);
  }
  default: return send(res,403,{ok:false,status:'UNSUPPORTED_ACTION'});
  }
}
