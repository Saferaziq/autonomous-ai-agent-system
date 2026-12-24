import { createHash, createDecipheriv } from 'node:crypto';
import { ga4Report } from './operations.js';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validCount=n=>Number.isSafeInteger(n)&&n>=0;
const statusOnly=(status)=>({status});
function gaSummary(result) {
  const [http,value]=Array.isArray(result)?result:[0,null];
  if(http===200&&value?.ok&&value.status==='NO_DATA')return statusOnly('NO_DATA');
  if(http===200&&value?.ok&&value.status==='VERIFIED'&&validCount(value.sessions)&&validCount(value.active_users))
    return {status:'VERIFIED',sessions:value.sessions,active_users:value.active_users};
  return statusOnly('UNAVAILABLE');
}
async function safeGa(traffic,campaign,offset) {
  try{return gaSummary(await traffic(7,campaign,offset));}catch{return statusOnly('UNAVAILABLE');}
}
function unlock(row,key) {
  if(typeof key!=='string'||Buffer.byteLength(key.trim(),'utf8')<32||!row||
    !/^[a-f0-9]{24}$/i.test(row.iv_hex||'')||!/^[a-f0-9]{32}$/i.test(row.auth_tag_hex||'')||
    typeof row.encrypted_value!=='string'||row.encrypted_value.length>6000)throw Error('VAULT_INVALID');
  const cipher=createDecipheriv('aes-256-gcm',createHash('sha256').update(key.trim(),'utf8').digest(),Buffer.from(row.iv_hex,'hex'));
  cipher.setAuthTag(Buffer.from(row.auth_tag_hex,'hex'));
  const token=Buffer.concat([cipher.update(Buffer.from(row.encrypted_value,'base64')),cipher.final()]).toString('utf8');
  if(!/^[!-~]{8,4096}$/.test(token))throw Error('VAULT_INVALID');
  return token;
}
function dateAt(day,offset) {
  const date=new Date(day+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()-offset);
  return date.toISOString().slice(0,10);
}
function countMetric(value) {
  if(typeof value!=='string'&&typeof value!=='number')throw Error('BAD_METRIC');
  if(!/^\d{1,15}$/.test(String(value))||!validCount(Number(value)))throw Error('BAD_METRIC');
  return Number(value);
}
export async function tiktokPeriod({day,offset=0,advertiserId,token,fetcher=fetch}) {
  if(!/^[1-9][0-9]{0,24}$/.test(advertiserId||''))return statusOnly('NEEDS_CONFIG');
  try {
    const query=new URLSearchParams({advertiser_id:advertiserId,service_type:'AUCTION',report_type:'BASIC',
      data_level:'AUCTION_AD',dimensions:JSON.stringify(['ad_id_v2']),
      metrics:JSON.stringify(['impressions','clicks','spend']),
      start_date:dateAt(day,7+offset),end_date:dateAt(day,1+offset),page:'1',page_size:'100'});
    const r=await fetcher('https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/?'+query,
      {headers:{'Access-Token':token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
    const body=await r.json();
    if(!r.ok||body?.code!==0||!Array.isArray(body?.data?.list))return statusOnly('UNAVAILABLE');
    const {list,page_info:page}=body.data;
    const pages=page?.total_page, total=page?.total_number;
    if(!Number.isInteger(pages)||pages<0||!Number.isInteger(total)||total<0||total!==list.length||pages>1||list.length>100)
      return statusOnly('COVERAGE_UNCONFIRMED');
    if(!list.length)return statusOnly('NO_DATA');
    const ids=new Set();
    let impressions=0,clicks=0,spend=0;
    for(const row of list) {
      const id=row?.dimensions?.ad_id_v2;
      if(typeof id!=='string'||!id||ids.has(id))throw Error('BAD_ROW');
      ids.add(id);
      impressions+=countMetric(row.metrics?.impressions);clicks+=countMetric(row.metrics?.clicks);
      const raw=String(row.metrics?.spend??'');
      if(!/^\d{1,12}(?:\.\d{1,6})?$/.test(raw))throw Error('BAD_METRIC');
      spend+=Number(raw);
    }
    if(!validCount(impressions)||!validCount(clicks)||!Number.isFinite(spend))throw Error('BAD_TOTAL');
    return {status:'VERIFIED',impressions,clicks,spend:Math.round(spend*1e6)/1e6,
      ctr_pct:impressions?Math.round(clicks/impressions*10000)/100:null,ad_rows:list.length};
  }catch{return statusOnly('UNAVAILABLE');}
}
export async function readTikTokAnalytics(day,access,{env=process.env,fetcher=fetch}={}) {
    const id=env.UJANG_TIKTOK_ADVERTISER_ID;
    if(!id)return {current:statusOnly('NEEDS_CONFIG'),previous:statusOnly('NEEDS_CONFIG')};
    let token;
    try{token=unlock(access.tiktok,env.UJANG_VAULT_KEY);}catch{return {current:statusOnly('VAULT_UNAVAILABLE'),previous:statusOnly('VAULT_UNAVAILABLE')};}
    const [current,previous]=await Promise.all([0,7].map(offset=>tiktokPeriod({day,offset,advertiserId:id,token,fetcher})));
    return {scope:'ADVERTISER_AUCTION_ADS_ONLY',current,previous};
}

export async function collectDailyAnalytics(claim,access,{env=process.env,traffic=ga4Report,fetcher=fetch}={}) {
  if(access?.status!=='ANALYTICS_READY')return {status:'UNAVAILABLE'};
  const seeds=Array.isArray(claim.public_seeds)?claim.public_seeds.slice(0,2):claim.seed?[claim.seed]:[];
  const campaignJobs=seeds.filter(s=>!s.needs_seed&&UUID.test(s.id||'')).map(async s=>({
    research_id:s.id,product_id:s.product_id,
    scope:'EXACT_UTM_CAMPAIGN',current:await safeGa(traffic,'nxa_'+s.id.replaceAll('-','').toLowerCase(),0)
  }));
  const [current,previous,ads,campaigns]=await Promise.all([safeGa(traffic,'',0),safeGa(traffic,'',7),readTikTokAnalytics(claim.day,access,{env,fetcher}),Promise.all(campaignJobs)]);
  return {status:'CHECKED',window_days:7,as_of_day:claim.day,
    ga4:{scope:'PROPERTY_AGGREGATE',current,previous,campaigns},tiktok:ads,
    market_rule:'USE_PUBLIC_DEMAND_EVIDENCE_FOR_SEGMENT_AND_PROSPECT_RANKING; AGGREGATE_ADS_AND_TRAFFIC_DO_NOT_IDENTIFY_BUYERS'};
}
const gaText=r=>r?.status==='VERIFIED'?r.sessions+' sesi, '+r.active_users+' pengguna aktif':r?.status||'UNAVAILABLE';
const adText=r=>r?.status==='VERIFIED'?r.impressions+' impresi, '+r.clicks+' klik, CTR '+(r.ctr_pct===null?'tidak terukur':r.ctr_pct+'%'):r?.status||'UNAVAILABLE';
function trend(current,previous,metric,floor) {
  if(current?.status!=='VERIFIED'||previous?.status!=='VERIFIED'||current[metric]<floor||previous[metric]<floor)return {status:'INSUFFICIENT_SAMPLE'};
  const change=Math.round((current[metric]-previous[metric])/previous[metric]*1000)/10;
  return {status:'MEASURED',change_pct:change,direction:change>0?'UP':change<0?'DOWN':'FLAT'};
}
export function attachDailyAnalytics(data,metrics) {
  const lines=['Intelijen pemasaran · 7 hari selesai vs 7 hari sebelumnya'];
  const actions=[];
  const comparisons={};
  if(metrics.status!=='CHECKED'){
    lines.push('GA4 dan TikTok: sumber belum dapat diperiksa; riset publik tetap terpisah.');
    actions.push('Periksa akses sumber sebelum menarik kesimpulan performa.');
  }else{
    const g=metrics.ga4,t=metrics.tiktok;
    comparisons.ga4_sessions=trend(g.current,g.previous,'sessions',30);
    comparisons.tiktok_impressions=trend(t.current,t.previous,'impressions',100);
    for(const [name,x] of Object.entries(comparisons))if(x.status==='MEASURED')lines.push(name+' · perubahan '+x.change_pct+'% (bukan tren pasar).');
    lines.push('GA4 (seluruh properti): '+gaText(g.current)+' | sebelumnya: '+gaText(g.previous));
    lines.push('TikTok Ads (iklan berbayar, bukan tren organik): '+adText(t.current)+' | sebelumnya: '+adText(t.previous));
    for(const c of g.campaigns)lines.push('Kampanye '+c.research_id+': '+gaText(c.current));
    if(g.current.status!=='VERIFIED'||g.current.sessions<30||g.previous.status!=='VERIFIED'||g.previous.sessions<30)
      actions.push('Sampel GA4 belum cukup untuk menyimpulkan arah pasar. Kumpulkan trafik dan gunakan link UTM yang sesuai.');
    else actions.push('Bandingkan perubahan sesi dan pengguna sebagai performa trafik, bukan bukti permintaan pasar atau minat beli.');
    if(t.current.status!=='VERIFIED'||t.previous.status!=='VERIFIED'||t.current.impressions<100||t.previous.impressions<100)
      actions.push('Bukti TikTok Ads masih terbatas; jangan menaikkan anggaran berdasarkan laporan ini.');
    else actions.push('Bandingkan klik dan CTR untuk menguji materi iklan; jangan mengasumsikan atribusi penjualan.');
    if(g.campaigns.some(c=>c.current.status==='VERIFIED'&&c.current.sessions>=30))
      actions.push('Kampanye dengan trafik terukur menjadi prioritas evaluasi konversi; validasi prospek dan penjualan secara terpisah.');
  }
  actions.push('Pilih segmen dan urutkan calon pelanggan dari bukti kebutuhan publik dan kecocokan produk. Validasi minat beli sebelum outreach.');
  lines.push('Tindak lanjut: '+actions.join(' '));
  const section=lines.join('\n');
  return {report:{...data.report,marketing_intelligence:{...metrics,comparisons,recommended_actions:actions}},
    message:section+'\n\n'+data.message.slice(0,9000-section.length-2)};
}
