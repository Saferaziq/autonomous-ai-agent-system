import { searchPublicSources } from './search-sources.js';
import { readPublicPage } from './browse-route.js';
import { collectSegment, safeUrl, verifySegmentPages } from './market-research.js';
import { scanDailyKasirProspects,rankDailyKasirProspects,scanBogorRetailDirectory } from './daily-kasir-prospects.js';
import { collectDailyAnalytics,readTikTokAnalytics } from './daily-analytics.js';

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const clean=v=>String(v??'').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,' ').toLowerCase().trim();
const validName=v=>typeof v==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} .,'’&()-]{1,89}$/u.test(v)&&!/\b(?:asnet|addr|adi[ ._-]+sanggoro|sk-|ghp_|sb_secret_|eyJ)\b/i.test(v);
const external=/(?:^|\.)(?:google\.[\w.]+|facebook\.com|instagram\.com|tiktok\.com|tripadvisor\.[\w.]+|youtube\.com|linkedin\.com|wikipedia\.org|gofood\.co\.id|grab\.com|yellowpages\.[\w.]+)$/i;
const hostOf=url=>new URL(url).hostname.replace(/^www\./i,'');
const verifiedLink=value=>{const url=safeUrl(value);return url&&url.length<=260&&!external.test(hostOf(url))&&!hostOf(url).startsWith('news.')?url:null;};
const paused=/\b(?:permanently closed|temporarily closed|tutup permanen|tutup sementara|tidak lagi beroperasi)\b/i;
const targetTypes=new Set(['Organization','LocalBusiness','ProfessionalService','HomeAndConstructionBusiness','Electrician','Plumber','Store','ClothingStore','GroceryStore','Supermarket','DepartmentStore','FoodEstablishment','Restaurant','CafeOrCoffeeShop']);
export function extractCompanySignals(html) {
  const result=[];let remaining=80;
  function walk(node,depth){
    if(!node||typeof node!=='object'||depth>5||remaining--<=0)return;
    if(Array.isArray(node)){node.slice(0,20).forEach(x=>walk(x,depth+1));return;}
    const types=[node['@type']].flat().filter(x=>targetTypes.has(x));
    const loc=node.address?.addressLocality;
    if(types.length&&validName(node.name)&&typeof loc==='string'&&/^(?:(?:kota|kabupaten) )?bogor$/i.test(loc.trim())&&typeof node.url==='string'&&!paused.test(String(node.description||'')+' '+String(node.businessStatus||''))){
      result.push({name:node.name,types,url:node.url,locality:loc.trim(),description:typeof node.description==='string'?node.description.slice(0,250):''});
    }
    if(node['@graph'])walk(node['@graph'],depth+1);
  }
  for(const hit of String(html).matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){
    if(remaining<=0)break;if(hit[1].length>30000)continue;
    try{walk(JSON.parse(hit[1]),0);}catch{}
  }
  return result.slice(0,8);
}
const groups=[
  {segment:'Perusahaan jasa dengan tim lapangan',q:'perusahaan jasa instalasi teknisi layanan lapangan Bogor situs resmi',match:/\b(?:teknisi|instalasi|layanan lapangan|layanan di lokasi|home service|field service)\b/i,type:types=>types.some(t=>!['Store','ClothingStore','GroceryStore','Supermarket','DepartmentStore','Restaurant','CafeOrCoffeeShop','FoodEstablishment'].includes(t))},
  {segment:'Usaha retail multi cabang',q:'retail toko cabang Bogor website resmi lokasi outlet',match:/\b(?:cabang|outlet|gerai|lokasi toko)\b/i,type:types=>types.some(t=>['Store','ClothingStore','GroceryStore','Supermarket','DepartmentStore'].includes(t))},
  {segment:'Jaringan kafe dan restoran',q:'jaringan restoran kafe cabang Bogor website resmi outlet',match:/\b(?:cabang|outlet|gerai|locations|lokasi)\b/i,type:types=>types.some(t=>['Restaurant','CafeOrCoffeeShop','FoodEstablishment'].includes(t))}
];
export async function scanHrdProspects(segments,{search=searchPublicSources,read=readPublicPage,now=()=>new Date(),limit=10}={}){
  const active=groups.filter(g=>segments.includes(g.segment));
  const reports=await Promise.all(active.map(async group=>{
    try{
      const r=await search(group.q,{preferWeb:true});
      const urls=new Map();
      for(const item of r?.results||[]){
        const url=item.link_kind==='direct'&&item.source_kind==='website'?verifiedLink(item.url):null;
        if(url&&!urls.has(hostOf(url)))urls.set(hostOf(url),url);
        if(urls.size>=7)break;
      }
      const pages=await Promise.all([...urls.values()].map(async url=>{
        try{
          const page=await read(url,{signal:AbortSignal.timeout(3500),inspectStructuredData:extractCompanySignals});
          if(!page?.ok||!verifiedLink(page.url)||hostOf(verifiedLink(page.url))!==hostOf(url)||paused.test(String(page.text||'')))return [];
          return (Array.isArray(page.structuredSignals)?page.structuredSignals:[]).filter(signal=>{
            const own=verifiedLink(signal.url);
            return own&&hostOf(own)===hostOf(url)&&clean(page.title+' '+page.text).includes(clean(signal.name))&&group.type(signal.types)&&group.match.test(page.text+' '+signal.description);
          }).map(s=>({name:s.name,locality:s.locality,segment:group.segment,source_url:verifiedLink(page.url),source_kind:'BUSINESS_SITE',
            checked_at:now().toISOString(),status:'CANDIDATE_NEEDS_VALIDATION',score:65,
            reasons:['Nama, lokasi Bogor dan petunjuk jenis usaha ditemukan di situs yang sama.'],
            unknowns:['Jumlah karyawan','Kebutuhan HRD','Jumlah cabang aktual','Minat beli','Kontak resmi belum diverifikasi'],
            next_action:'Konfirmasi proses SDM, jumlah staf dan lokasi operasional melalui kanal bisnis resmi.'}));
        }catch{return []}
      }));
      return {available:urls.size>0||r?.diagnostics?.some(x=>x.outcome==='HTTP_OK'),rows:pages.flat()};
    }catch{return {available:false,rows:[]}}
  }));
  const seen=new Set(),candidates=reports.flatMap(x=>x.rows).filter(x=>{const k=clean(x.name);if(!k||seen.has(k))return false;seen.add(k);return true;}).slice(0,limit);
  return {status:candidates.length?'FOUND':reports.some(x=>x.available)?'NO_VERIFIED_CANDIDATES':'SOURCE_UNAVAILABLE',candidates};
}
export function municipalHrdCandidates(rows, segments, limit, seen=new Set()){
  // A public listing establishes a business profile, not a branch network, workforce or demand.
  const ordered=[...rows].sort((a,b)=>Number(b.segment==='Retail')-Number(a.segment==='Retail'));
  const candidates=[];
  for(const row of ordered){
    if(row.source_kind!=='MUNICIPAL_DIRECTORY'||!validName(row.name)||!verifiedLink(row.source_url))continue;
    const key=clean(row.name);if(seen.has(key))continue;
    const group=row.segment==='Retail'?'Usaha retail multi cabang':['Restoran','Kedai kopi dan kafe'].includes(row.segment)?'Jaringan kafe dan restoran':null;
    if(!group||!segments.includes(group))continue;
    seen.add(key);
    candidates.push({...row,segment:group+' (hipotesis)',score:25,status:'CANDIDATE_NEEDS_VALIDATION',
      reasons:['Direktori Pemkot mengonfirmasi nama dan kategori usaha di Bogor. Jumlah cabang dan tenaga kerja belum terverifikasi.'],
      unknowns:['Status buka aktual','Jumlah cabang','Jumlah karyawan','Proses SDM','Kontak resmi belum diverifikasi','Minat beli'],
      next_action:'Validasi skala tim dan proses administrasi SDM sebelum penawaran.'});
    if(candidates.length>=limit)break;
  }
  return candidates;
}
const dayJakarta=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
async function dbFetch(auth,table,query,body,fetcher=fetch){
  const r=await fetcher(new URL('/rest/v1/'+table+(query?'?'+query:''),auth.sbUrl),{method:body?'POST':'GET',
    headers:{apikey:auth.sbAnon,Authorization:'Bearer '+auth.bearer,'Content-Type':'application/json'},
    redirect:'error',signal:AbortSignal.timeout(6000),...(body?{body:JSON.stringify(body)}:{})});
  if(!r.ok)throw Error('DB_UNAVAILABLE');return r.json();
}
async function vault(auth,fetcher){
  try{
    const q=new URLSearchParams({select:'encrypted_value,iv_hex,auth_tag_hex',owner_id:'eq.'+auth.user.id,secret_key:'eq.NXA_SOCIAL_TIKTOK',limit:'2'});
    const rows=await dbFetch(auth,'ujang_secrets_vault',q,null,fetcher);
    return {status:'ANALYTICS_READY',tiktok:Array.isArray(rows)&&rows.length===1?rows[0]:null};
  }catch{return {status:'ANALYTICS_READY',tiktok:null}}
}
export async function ownerTikTokSummary(auth,{env=process.env,fetcher=fetch,day=dayJakarta()}={}){
  const access=await vault(auth,fetcher);
  const report=await readTikTokAnalytics(day,access,{env,fetcher});
  const okay=['VERIFIED','NO_DATA'].includes(report.current.status);
  return [okay?200:502,{ok:okay,status:report.current.status,window_days:7,as_of_day:day,...report}];
}
async function getProfiles(auth,fetcher){
  const query=new URLSearchParams({select:'product_id,public_name,region,segments',owner_id:'eq.'+auth.user.id,enabled:'eq.true',limit:'20'});
  const rows=await dbFetch(auth,'ujang_marketing_profiles',query,null,fetcher);
  if(!Array.isArray(rows))throw Error('PROFILE_INVALID');
  const valid=rows.filter(x=>UUID.test(x.product_id)&&['NexaFlow Kasir','NexaFlow Karyawan & HRD'].includes(x.public_name)&&['indonesia','bogor','kota bogor','kabupaten bogor'].includes(clean(x.region))&&Array.isArray(x.segments)&&x.segments.length===3&&x.segments.every(s=>typeof s==='string'&&s.length>=2&&s.length<=90));
  const ids=valid.map(x=>x.product_id);
  if(!ids.length)return [];
  const pq=new URLSearchParams({select:'id',owner_id:'eq.'+auth.user.id,id:'in.('+ids.join(',')+')',status:'eq.ACTIVE',is_product_offer:'eq.true'});
  const active=await dbFetch(auth,'ujang_projects',pq,null,fetcher);
  if(!Array.isArray(active))throw Error('PROFILE_INVALID');
  return valid.filter(x=>active.some(a=>a.id===x.product_id));
}
export async function runMarketIntelligence(args,auth,{env=process.env,fetcher=fetch,search=searchPublicSources,read=readPublicPage,now=()=>new Date(),day=dayJakarta(),traffic,stops=async()=>true}={}){
  const keys=Object.keys(args);
  if(keys.some(k=>!['product','region','limit','save'].includes(k))||
    !['all','NexaFlow Kasir','NexaFlow Karyawan & HRD'].includes(args.product)||
    args.region!=='Bogor'||!Number.isInteger(args.limit)||args.limit<1||args.limit>10||typeof args.save!=='boolean')return [400,{ok:false,status:'INVALID_ARGUMENTS'}];
  let profiles;try{profiles=(await getProfiles(auth,fetcher)).filter(x=>args.product==='all'||x.public_name===args.product);}
  catch{return [502,{ok:false,status:'PROFILE_UNAVAILABLE'}]}
  if(!profiles.length)return [409,{ok:false,status:'NEEDS_APPROVED_PROFILE'}];
  if(!await stops())return [423,{ok:false,status:'STOP_OR_UNKNOWN'}];
  const analytics=vault(auth,fetcher).then(access=>collectDailyAnalytics({day,public_seeds:[]},access,{env,fetcher,...(traffic?{traffic}:{})})).catch(()=>({status:'UNAVAILABLE'}));
  // Share one bounded evidence crawl across products, never copy a CRM status across products.
  const municipalFood=scanDailyKasirProspects({search,read,now,expanded:true}).catch(()=>({status:'SOURCE_UNAVAILABLE',candidates:[]}));
  const municipalRetail=profiles.some(p=>p.public_name==='NexaFlow Karyawan & HRD')?scanBogorRetailDirectory(read,now):Promise.resolve([]);
  const reports=await Promise.all(profiles.map(async profile=>{
    const isKasir=profile.public_name==='NexaFlow Kasir';
    const [segments,scan]=await Promise.all([
      Promise.all(profile.segments.map(async s=>verifySegmentPages(await collectSegment(s,'Bogor',search,now().toISOString()),'Bogor',read))),
      isKasir?municipalFood:scanHrdProspects(profile.segments,{search,read,now,limit:args.limit})
    ]);
    const sorted=segments.sort((a,b)=>b.evidence_score-a.evidence_score);
    const best=sorted.find(s=>s.evidence_status==='HYPOTHESIS_WITH_SOURCES');
    const ranked=isKasir?rankDailyKasirProspects(scan,best?.segment,args.limit):scan;
    const seen=new Set(ranked.candidates.map(c=>clean(c.name)));
    if(!isKasir&&ranked.candidates.length<args.limit){
      const [food,retail]=await Promise.all([municipalFood,municipalRetail]);
      const exploratory=municipalHrdCandidates([...retail,...food.candidates],profile.segments,args.limit-ranked.candidates.length,seen);
      ranked.candidates.push(...exploratory);
    }
    if(ranked.candidates.length)ranked.status='FOUND';
    return {product_id:profile.product_id,product:profile.public_name,region:'Bogor',target:best?.segment??null,
      target_status:best?'HYPOTHESIS_WITH_SOURCES':'INSUFFICIENT_EVIDENCE',requested:args.limit,scan_status:ranked.status,
      segments:sorted.map(s=>({segment:s.segment,status:s.evidence_status,source_count:s.sources.length,page_count:s.pages.length,sources:s.sources.slice(0,2).map(e=>({url:e.url,title:e.title,published_at:e.published_at,evidence_kind:e.evidence_kind}))})),candidates:ranked.candidates.map(row=>({...row,
        unknowns:[...new Set([...row.unknowns,'Kontak resmi belum diverifikasi'])]}))};
  }).map((job,i)=>job.catch(()=>({product_id:profiles[i].product_id,product:profiles[i].public_name,region:'Bogor',target:null,target_status:'INSUFFICIENT_EVIDENCE',requested:args.limit,scan_status:'SOURCE_UNAVAILABLE',segments:[],candidates:[]}))));
  const metrics=await analytics;
  const candidates=reports.flatMap(r=>r.candidates.map(c=>({product_id:r.product_id,name:c.name,locality:c.locality,segment:c.segment,source_url:c.source_url,source_kind:c.source_kind,score:c.score,checked_at:c.checked_at})));
  let storage={status:'NOT_REQUESTED',saved:0,existing:0};
  if(args.save){
    if(!await stops())return [423,{ok:false,status:'STOP_OR_UNKNOWN',reports,analytics:metrics,storage:{status:'BLOCKED'}}];
    if(!candidates.length)storage={status:'NO_CANDIDATES',saved:0,existing:0};
    else try{
      const result=await dbFetch(auth,'rpc/nxa_save_crm_candidates',null,{p_candidates:candidates},fetcher);
      if(result?.status!=='SAVED'||!Number.isInteger(result.saved)||!Number.isInteger(result.existing)||result.saved+result.existing!==candidates.length)throw Error('WRITE_UNCONFIRMED');
      storage=result;
    }catch{storage={status:'WRITE_UNCONFIRMED',saved:0,existing:0}}
  }
  return [200,{ok:true,status:candidates.length?'RESULTS_FOUND':reports.every(r=>r.scan_status==='SOURCE_UNAVAILABLE')?'SOURCE_UNAVAILABLE':'NO_VERIFIED_CANDIDATES',scope:'APPROVED_PUBLIC_PROFILES_BOGOR_ONLY',
    reports,analytics:metrics,storage,qualified_leads_verified:0,outreach_sent:0}];
}

export async function readCrmProspects(auth,{fetcher=fetch}={}){
  try {
    const q=new URLSearchParams({select:'client_id,product_id,source_url,source_kind,locality,segment,score,status,checked_at',
      owner_id:'eq.'+auth.user.id,order:'created_at.desc',limit:'20'});
    const rows=await dbFetch(auth,'ujang_crm_prospect_evidence',q,null,fetcher);
    if(!Array.isArray(rows)||rows.length>20||rows.some(r=>!UUID.test(r.client_id)||!UUID.test(r.product_id)))throw Error('INVALID_ROWS');
    if(!rows.length)return [200,{ok:true,status:'NO_DATA',candidates:[]}];
    const ids=[...new Set(rows.map(r=>r.client_id))];
    const clients=await dbFetch(auth,'ujang_clients',new URLSearchParams({select:'id,name,company_name,stage',owner_id:'eq.'+auth.user.id,id:'in.('+ids.join(',')+')'}),null,fetcher);
    const profiles=await getProfiles(auth,fetcher);
    if(!Array.isArray(clients))throw Error('INVALID_ROWS');
    const candidates=rows.filter(r=>profiles.some(p=>p.product_id===r.product_id)&&clients.some(c=>c.id===r.client_id)).map(r=>{
      const c=clients.find(x=>x.id===r.client_id),p=profiles.find(x=>x.product_id===r.product_id);
      return {name:c.company_name||c.name,product:p.public_name,stage:c.stage,source_url:r.source_url,source_kind:r.source_kind,locality:r.locality,segment:r.segment,score:r.score,status:r.status,checked_at:r.checked_at};
    });
    return [200,{ok:true,status:candidates.length?'VERIFIED':'NO_DATA',candidates}];
  }catch{return [502,{ok:false,status:'CRM_READ_UNCONFIRMED'}]}
}
