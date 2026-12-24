// A mall operator's public tenant directory provides location/category evidence only.
// Do not infer buying interest, staffing, number of branches or current POS from a listing.
import { readPublicPage } from './browse-route.js';

const source='https://www.lippomalls.com/mall/lippo-plaza-ekalokasari-bogor/tenants';
const safeName=/^[\p{L}\p{N}][\p{L}\p{N} .,'’&()-]{1,89}$/u;
const blocked=/(?:asnet|addr|adi[ ._-]+sanggoro|sb_secret_|ghp_|eyj|\b(?:tutup permanen|temporarily closed|permanently closed)\b)/i;
const category=/^(F&B|Fashion & Accessories|Supermarket|Department Store|Electronics|Health & Beauty|Books, Toys & Hobbies|Sports)(?:,|$)/i;
const retail=/^(?:Fashion & Accessories|Supermarket|Department Store|Electronics|Health & Beauty|Books, Toys & Hobbies|Sports Store)/i;
const decode=v=>v.replace(/&amp;|&#38;/gi,'&').replace(/&(?:apos|#39|#x27);/gi,"'").replace(/&nbsp;|&#160;/gi,' ').replace(/&quot;/gi,'"').replace(/\s+/g,' ').trim();

export function extractLippoTenantCards(html){
  // Retain element boundaries; never read scripts, hidden data or contact values.
  const lines=String(html).replace(/<!--[^]*?-->/g,' ').replace(/<(script|style|head|noscript|template|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
    .replace(/<[^>]+>/g,'\n').split(/\n+/).map(decode).filter(Boolean);
  const rows=[],seen=new Set();
  for(let i=1;i<lines.length-2;i++){
    const cat=lines[i],name=lines[i-1];
    if(!category.test(cat)||!safeName.test(name)||blocked.test(name+' '+cat)||/\b(?:new tenant|see details|tenant directory|kategori)\b/i.test(name))continue;
    if(!/^(?:GF|UG|LG|G|L[1-9]|B[1-9]|[1-9]F|Ground Floor)$/i.test(lines[i+1]))continue;
    if(!/^See Details$/i.test(lines[i+2]))continue;
    const kind=/^F&B/i.test(cat)?'food':retail.test(cat)?'retail':null;
    if(!kind||seen.has(name.toLowerCase()))continue;
    seen.add(name.toLowerCase());rows.push({name,kind,category:cat.slice(0,120)});
    if(rows.length>=100)break;
  }
  return rows;
}

export async function scanBogorMallDirectory({read=readPublicPage,now=()=>new Date()}={}){
  try{
    const page=await read(source,{signal:AbortSignal.timeout(10000),maxBytes:768*1024,inspectStructuredData:extractLippoTenantCards});
    if(!page?.ok||page.url!==source||!Array.isArray(page.structuredSignals))return [];
    return page.structuredSignals.slice(0,100).filter(x=>safeName.test(x.name)&&!blocked.test(x.name)&&['food','retail'].includes(x.kind)).map(x=>({...x,source_url:source,locality:'Kota Bogor',source_kind:'BUSINESS_SITE',checked_at:now().toISOString()}));
  }catch{return [];}
}
export function mallCandidates(rows,product,segments,limit=10){
  const ordered=product==="NexaFlow Karyawan & HRD"?[...rows].sort((a,b)=>Number(b.kind==="retail")-Number(a.kind==="retail")):rows;
  return ordered.flatMap(item=>{
    const isKasir=product==='NexaFlow Kasir';
    if(isKasir&&item.kind!=='food')return [];
    const segment=isKasir?(/\b(?:coffee|kopi|cafe)\b/i.test(item.category)?'Kedai kopi dan kafe':'Bisnis F&B multi outlet'):item.kind==='food'?'Jaringan kafe dan restoran':'Usaha retail multi cabang';
    if(!segments.includes(segment))return [];
    return [{...item,segment:segment+' (hipotesis)',status:'CANDIDATE_NEEDS_VALIDATION',score:35,
      reasons:['Nama dan kategori tenant tercantum di situs resmi pengelola Lippo Plaza Ekalokasari Bogor. Segmen adalah hipotesis, bukan konfirmasi jumlah cabang.'],
      unknowns:['Status buka aktual','Jumlah cabang aktual','Jumlah staf','Kebutuhan produk','Kontak resmi belum diverifikasi','Minat beli'],
      next_action:'Konfirmasi status usaha, cabang, kontak bisnis dan proses operasional sebelum menawarkan demo.'}];
  }).slice(0,limit);
}
