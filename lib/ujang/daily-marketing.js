import { timingSafeEqual } from 'node:crypto';
import { collectDailyAnalytics, attachDailyAnalytics } from './daily-analytics.js';
import { collectSegment, createCampaign } from './market-research.js';
import { searchPublicSources } from './search-sources.js';
import { readPublicPage } from './browse-route.js';
import { scanDailyKasirProspects, rankDailyKasirProspects, renderDailyKasirProspects } from './daily-kasir-prospects.js';

const compact = (value, limit) => String(value || '').replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim().slice(0,limit);
const label = value => typeof value === 'string' && value.length >= 2 && value.length <= 90 &&
  /^[\p{L}\p{N} .,&()/-]+$/u.test(value) &&
  !/(?:^|[^a-z0-9])(?:kas(?:ir)?|pos|hrd|asnet|addr|adi[ ._-]+sanggoro|reimbursement|payslips?|employees)(?=$|[^a-z0-9])/i.test(value) &&
  !/\b(?:sk-|ghp_|sb_secret_|github_pat_|AIza|eyJ)[\w.-]{12,}/i.test(value);
const expectedChannels = new Set(['linkedin','instagram','website','email','direct_b2b']);

async function verifyPage(segment, read) {
  const candidate = segment.sources.find(item => item.direct && item.segment_relevance &&
    !new URL(item.url).hostname.startsWith('news.google.'));
  if (!candidate) return null;
  try {
    const source = await read(candidate.url,{signal:AbortSignal.timeout(4200)});
    if (!source?.ok || !source.text || source.url !== candidate.url) return null;
    const content = compact(source.text, 4000);
    const token = segment.segment.toLowerCase().split(/[\s,&()/-]+/).find(w=>w.length>=4);
    const offset = token ? content.toLowerCase().indexOf(token) : -1;
    if (offset < 0) return null;
    const excerpt = content.slice(Math.max(0,offset-40),offset+240).trim();
    if (/\b(?:bearer\s+\S+|(?:sk-|ghp_|sb_secret_|github_pat_|AIza|eyJ)[\w.-]{12,})/i.test(excerpt)) return null;
    return { url:candidate.url, title:candidate.title, excerpt, evidence_kind:'PAGE_READ' };
  } catch { return null; }
}

export async function dailyMarketReport(claim,{search=searchPublicSources,read=readPublicPage,now=()=>new Date(),pilot=false}={}) {
  if (Array.isArray(claim.public_seeds) && claim.public_seeds.length) {
    const products = claim.public_seeds.slice(0,2);
    const results = await Promise.allSettled(products.map(seed =>
      dailyMarketReport({day:claim.day,seed,outcomes:seed.outcomes},{search,read,now,
        pilot:seed.product?.name === 'NexaFlow Kasir'})
    ));
    const reports = results.map((value,i) => value.status==='fulfilled'
      ? {seed:products[i],...value.value}
      : {seed:products[i],report:{status:'FAILED'},message:products[i].product.name+' · riset belum terverifikasi.'});
    const status = reports.some(item=>item.report.status==='RESEARCHED') ? 'RESEARCHED'
      : reports.some(item=>item.report.status==='INSUFFICIENT_EVIDENCE') ? 'INSUFFICIENT_EVIDENCE' : 'FAILED';
    const research_seeds = reports.filter(item=>item.seed.needs_seed &&
      ['RESEARCHED','INSUFFICIENT_EVIDENCE'].includes(item.report.status)).map(item=>({
      id:item.seed.id,product_id:item.seed.product_id,
      report:{
        status:item.report.status==='RESEARCHED'?'RESEARCH_SAVED':'INSUFFICIENT_EVIDENCE',
        product:{...item.seed.product,public_only:true},region:item.seed.region,collected_at:now().toISOString(),
        segments:item.report.segments.map(segment=>({...segment,sources:segment.sources.slice(0,4)})),
        methodology:'Riset harian berdasarkan profil pemasaran publik yang disetujui Owner. Permintaan dan penjualan membutuhkan bukti tersendiri.'
      }
    }));
    return {
      report:{status,public_profiles:reports.map(item=>({product_id:item.seed.product_id,status:item.report.status})),research_seeds,
        prospect_reports:reports.filter(item=>item.report.prospects).map(item=>({product_id:item.seed.product_id,...item.report.prospects}))},
      message:reports.map(item=>[item.message.slice(0,2750),
        item.report.prospects ? renderDailyKasirProspects(item.report.prospects) : ''].filter(Boolean).join('\n\n')).join('\n\n').slice(0,8500)
    };
  }
  const headline = 'Laporan pemasaran harian NXA · ' + claim.day;
  if (!claim.seed) {
    const status = claim.eligible_products > 0 ? 'NEEDS_RESEARCH' : 'NEEDS_PRODUCT';
    const message = status === 'NEEDS_PRODUCT'
      ? 'Riset hari ini belum dijalankan karena katalog belum memiliki penawaran aktif yang diizinkan.'
      : 'Mulai satu riset dari Chat NXA dengan produk aktif, wilayah, dan tiga segmen. Riset itu akan dipakai sebagai acuan harian.';
    return {report:{status},message:headline+'\n'+message+'\nPublikasi: belum dijalankan.'};
  }
  const { seed } = claim;
  if (!label(seed.region) || !Array.isArray(seed.segments) || seed.segments.length !== 3 ||
      !seed.segments.every(label) || new Set(seed.segments.map(x=>x.toLowerCase())).size!==3) {
    return {report:{status:'NEEDS_RESEARCH'},message:headline+'\nWilayah atau tiga segmen pada riset acuan perlu diperbarui dari Chat NXA.'};
  }
  const started=now().toISOString();
  const prospectScan=pilot ? scanDailyKasirProspects({search,read,now}).catch(()=>({status:'SOURCE_UNAVAILABLE',candidates:[]})) : null;
  const segments=await Promise.all(seed.segments.map(name=>collectSegment(name,seed.region,search,started)));
  segments.sort((a,b)=>b.evidence_score-a.evidence_score);
  await Promise.all(segments.map(async segment=>{ segment.page=await verifyPage(segment,read); }));
  // Snippet coverage can guide what to read next. A strategy needs relevant page evidence.
  for(const segment of segments) {
    if(!segment.page)segment.evidence_status='INSUFFICIENT_EVIDENCE';
  }
  const product={...seed.product,name:compact(seed.product.name,140),pricing:compact(seed.product.pricing,260)};
  const draft=createCampaign({id:seed.id,region:seed.region,report:{product,segments}});
  const outcomes=(Array.isArray(claim.outcomes)?claim.outcomes:[]).filter(row=>expectedChannels.has(row.channel));
  const status=draft.status==='DRAFT_ONLY'?'RESEARCHED':'INSUFFICIENT_EVIDENCE';
  const rows=[
    headline,product.name+' · '+seed.region,'Acuan riset: '+seed.id,
    ...segments.map(segment=>[
      segment.segment+' · '+segment.sources.length+' cuplikan · '+(segment.page?'1 halaman dibaca':'halaman langsung belum terverifikasi'),
      ...(segment.page ? [segment.page.title+' · '+segment.page.url,segment.page.excerpt] : []),
      ...segment.query_status.filter(q=>q.status==='SOURCE_UNAVAILABLE').map(q=>q.type+' · sumber belum merespons')
    ].join('\n')),
    draft.target?'Segmen pilot untuk diuji: '+draft.target:'Target belum dipilih. Bukti langsung masih kurang.',
    draft.message,'CTA: '+draft.cta,
    outcomes.length?'Hasil kumulatif yang dilaporkan Owner:\n'+outcomes.map(row=>
      row.channel+' · '+row.qualified+' prospek layak · '+row.demos+' demo · '+row.sales+' penjualan').join('\n'):
      'Prospek layak, demo, dan penjualan: belum terukur.',
    'Publikasi: draf menunggu persetujuan Owner.'
  ];
  const prospects=prospectScan ? rankDailyKasirProspects(await prospectScan, draft.target) : null;
  return {report:{status,seed_id:seed.id,segments,draft,outcomes,...(prospects?{prospects}:{})},message:rows.join('\n\n').slice(0,8500)};
}

function equalBearer(value,key) {
  if(typeof value!=='string')return false;
  const actual=Buffer.from(value),expected=Buffer.from('Bearer '+key);
  return actual.length===expected.length && timingSafeEqual(actual,expected);
}

async function rpc(config, action, args={}) {
  const response=await fetch(new URL('/rest/v1/rpc/nxa_daily_marketing_tick',config.url),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{apikey:config.anon,Authorization:'Bearer '+config.anon,'Content-Type':'application/json'},
    body:JSON.stringify({p_secret:config.secret,p_action:action,...args})
  });
  if(!response.ok)throw Error('DAILY_DB_UNAVAILABLE');
  return response.json();
}

export async function dailyMarketingRoute(req,res,{env=process.env,call=rpc,produce=dailyMarketReport,collectAnalytics=collectDailyAnalytics}={}) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET'){
    res.setHeader('Allow','GET');
    return res.status(405).json({status:'METHOD_NOT_ALLOWED'});
  }
  const secret=env.CRON_SECRET;
  if(!secret || !equalBearer(req.headers?.authorization,secret)) return res.status(401).json({status:'UNAUTHORIZED'});
  if(!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return res.status(503).json({status:'NOT_CONFIGURED'});
  const config={secret,url:env.SUPABASE_URL,anon:env.SUPABASE_ANON_KEY};
  try {
    const claim=await call(config,'claim');
    if(['ALREADY_CLAIMED','STOP_OR_UNKNOWN'].includes(claim.status))return res.status(200).json({status:claim.status});
    if(claim.status!=='CLAIMED'||!claim.claim_id)return res.status(503).json({status:'CLAIM_UNCONFIRMED'});
    let data;
    try {
      // Claim-scoped encrypted credential lookup; no credential goes into report or chat.
      const access=await call(config,'analytics',{p_claim_id:claim.claim_id}).catch(()=>({status:'UNAVAILABLE'}));
      if(access?.status==='STOP_OR_UNKNOWN')return res.status(200).json({status:'STOP_OR_UNKNOWN'});
      const [market,metrics]=await Promise.all([produce(claim),collectAnalytics(claim,access,{env}).catch(()=>({status:'UNAVAILABLE'}))]);
      data=attachDailyAnalytics(market,metrics);
    }
    catch { data={report:{status:'FAILED'},message:'Laporan pemasaran harian NXA · '+claim.day+'\nRiset belum berhasil. Periksa koneksi sumber publik.'}; }
    const finish=await call(config,'finish',{p_claim_id:claim.claim_id,p_report:data.report,p_message:data.message});
    if(finish.status==='STOP_OR_UNKNOWN')return res.status(200).json({status:finish.status});
    if(finish.status!=='REPORTED')return res.status(503).json({status:'CHAT_WRITE_UNCONFIRMED'});
    return res.status(200).json({status:'REPORTED',day:finish.day,result:finish.result});
  }catch{return res.status(503).json({status:'DAILY_RUN_UNAVAILABLE'});}
}
