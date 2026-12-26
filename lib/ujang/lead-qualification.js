import { readCrmProspects, extractCompanySignals } from './chat-market-intelligence.js';
import { extractProspectSignals } from './daily-kasir-prospects.js';
import { readPublicPage } from './browse-route.js';

const products=['NexaFlow Kasir','NexaFlow Karyawan & HRD'];
const normalize=v=>String(v??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const closed=/\b(?:permanently closed|temporarily closed|tutup permanen|tutup sementara|tidak lagi beroperasi)\b/i;
const directory=/^https:\/\/perkawis\.kotabogor\.go\.id\/tempat\/[a-z0-9-]+-\d+$/;
function validSource(row){
  try {
    const u=new URL(row.source_url);
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.href===row.source_url&&u.href.length<=260&&
      (row.source_kind==='MUNICIPAL_DIRECTORY'?directory.test(u.href):row.source_kind==='BUSINESS_SITE');
  }catch{return false}
}
function inspect(html){
  const heading=html.match(/<h1\b[^>]*>([^<]{2,150})<\/h1>/i)?.[1]?.replace(/&amp;/gi,'&').replace(/&(?:#0*39|apos);/gi,"'")||'';
  return {heading,company:extractCompanySignals(html),food:extractProspectSignals(html)};
}
function validationQuestions(product){
  return product===products[0]?
    ['Bagaimana pesanan dan transaksi dicatat saat ramai?','Apakah ada kendala antrean, stok atau komunikasi dapur?','Siapa yang menentukan sistem kasir dan apakah bersedia mengikuti demo?']:
    ['Berapa jumlah staf, lokasi dan pola kerja?','Apakah absensi, jadwal atau administrasi SDM mengalami kendala?','Siapa pengambil keputusan dan apakah bersedia mengikuti demo?'];
}
export async function qualifyCandidate(row,{read=readPublicPage,now=()=>new Date()}={}){
  const base={name:row.name,product:row.product,segment:row.segment,stage:row.stage,source_url:row.source_url,
    profile_score:Number.isInteger(row.score)?Math.max(0,Math.min(100,row.score)):0,
    source_status:'SOURCE_UNCONFIRMED',priority_score:0,qualification:'NEEDS_VALIDATION',
    current_operation:'UNKNOWN',need:'UNKNOWN',buying_intent:'UNKNOWN',contact:'UNVERIFIED',
    outreach:'NOT_AUTHORIZED',checked_at:now().toISOString(),questions:validationQuestions(row.product)};
  if(!validSource(row))return {...base,source_status:'SOURCE_REJECTED'};
  try{
    const page=await read(row.source_url,{signal:AbortSignal.timeout(3500),inspectStructuredData:inspect});
    if(!page?.ok)return {...base,source_status:'SOURCE_UNAVAILABLE'};
    if(page.url!==row.source_url)return {...base,source_status:'SOURCE_CHANGED'};
    if(closed.test(page.text||''))return {...base,source_status:'POSSIBLE_CLOSURE',qualification:'HOLD'};
    const s=page.structuredSignals;
    const name=normalize(row.name);
    if(!name)return base;
    if(row.source_kind==='MUNICIPAL_DIRECTORY'){
      if(normalize(s?.heading)!==name)return {...base,source_status:'IDENTITY_NOT_CONFIRMED'};
      return {...base,source_status:'DIRECTORY_IDENTITY_RECHECKED',priority_score:Math.min(base.profile_score,35)};
    }
    const signals=row.product===products[0]?s?.food:s?.company;
    const match=Array.isArray(signals)&&signals.some(x=>{
      try{return normalize(x.name)===name&&/bogor/i.test(x.locality)&&new URL(x.url).hostname===new URL(page.url).hostname}catch{return false}
    });
    if(!match||!normalize(page.title+' '+page.text).includes(name))return {...base,source_status:'IDENTITY_NOT_CONFIRMED'};
    return {...base,source_status:'BUSINESS_SITE_IDENTITY_RECHECKED',priority_score:Math.min(base.profile_score,65)};
  }catch{return {...base,source_status:'SOURCE_UNAVAILABLE'}}
}
export async function runLeadQualification(args,auth,{getCandidates=readCrmProspects,read=readPublicPage,now=()=>new Date(),stops=async()=>false}={}){
  if(!args||Object.keys(args).some(k=>k!=='product')||!['all',...products].includes(args.product??'all'))return [400,{ok:false,status:'INVALID_ARGUMENTS'}];
  if(!await stops())return [423,{ok:false,status:'LOCKED'}];
  const [code,data]=await getCandidates(auth);
  if(code!==200||!data?.ok||!Array.isArray(data.candidates)||data.candidates.length>20)return [502,{ok:false,status:'CRM_READ_UNCONFIRMED'}];
  const rows=data.candidates.filter(x=>products.includes(x.product)&&(args.product===undefined||args.product==='all'||x.product===args.product));
  const candidates=[];
  // Bounded network concurrency and a fresh STOP check before every batch.
  for(let i=0;i<rows.length;i+=5){
    if(!await stops())return [423,{ok:false,status:'LOCKED'}];
    candidates.push(...await Promise.all(rows.slice(i,i+5).map(row=>qualifyCandidate(row,{read,now}))));
  }
  if(!await stops())return [423,{ok:false,status:'LOCKED'}];
  candidates.sort((a,b)=>b.priority_score-a.priority_score||a.name.localeCompare(b.name,'id'));
  const verified=candidates.filter(x=>x.source_status.endsWith('_RECHECKED')).length;
  return [200,{ok:true,status:!candidates.length?'NO_DATA':verified?'REVIEW_REQUIRED':'SOURCE_UNCONFIRMED',
    reviewed:candidates.length,identity_rechecked:verified,qualified:0,contact_verified:0,outreach_sent:0,
    candidates,storage:'READ_ONLY',next_action:'Validasi kebutuhan dan minat melalui percakapan berizin; jangan kirim pesan atau ubah tahap CRM otomatis.'}];
}
