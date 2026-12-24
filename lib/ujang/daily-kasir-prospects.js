import { safeUrl } from './market-research.js';
import { readPublicPage } from './browse-route.js';

const namePattern = /^[\p{L}\p{N}][\p{L}\p{N} .,'’&()-]{1,89}$/u;
const sensitive = /(?:\b(?:sk-|ghp_|sb_secret_|github_pat_|AIza|eyJ)[\w.-]{12,}|\b(?:kas(?:ir)?|hrd|asnet|addr|adi[\s._-]+sanggoro)\b)/i;
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const paused = /\b(?:permanently closed|temporarily closed|tutup permanen|tutup sementara|tidak (?:lagi|beroperasi))\b/i;
const external = /(?:^|\.)(?:google\.[\w.]+|facebook\.com|instagram\.com|tiktok\.com|tripadvisor\.[\w.]+|youtube\.com|linkedin\.com|wikipedia\.org|gofood\.co\.id|grab\.com)$/i;
const hostOf = url => new URL(url).hostname.replace(/^www\./i,'');
const directory = 'https://perkawis.kotabogor.go.id';
const directoryIndex = directory + '/peta?categories=Cafe';
const typeSegments = {
  CafeOrCoffeeShop: 'Kedai kopi dan kafe',
  Restaurant: 'Restoran'
};

export function extractProspectSignals(html) {
  const results = [];
  let remaining = 60;
  function visit(node, depth) {
    if (depth > 4 || remaining-- <= 0 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.slice(0, 20).forEach(child => visit(child, depth+1));
      return;
    }
    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    const type = ['CafeOrCoffeeShop','Restaurant'].find(t => types.includes(t));
    const { name, url, address } = node;
    if (type && typeof name === 'string' && namePattern.test(name) && !sensitive.test(name) &&
      typeof url === 'string' && typeof address?.addressLocality === 'string' &&
      /^(?:(?:kota|kabupaten)\s+)?bogor$/i.test(address.addressLocality.trim()) &&
      ![node.businessStatus,node.description,...(Array.isArray(node.openingHours)?node.openingHours.slice(0,8):[node.openingHours])]
        .some(text => typeof text === 'string' && paused.test(text))) {
      results.push({
        name, type, url,
        locality: /^kabupaten/i.test(address.addressLocality.trim()) ? 'Kabupaten Bogor'
          : /^kota/i.test(address.addressLocality.trim()) ? 'Kota Bogor' : 'Bogor',
        has_hours: [node.openingHours].flat().slice(0,8).some(x => typeof x === 'string' && /\b\d{2}:\d{2}\b/.test(x))
          || [node.openingHoursSpecification].flat().slice(0,8).some(x => /^\d{2}:\d{2}/.test(x?.opens || '') && /^\d{2}:\d{2}/.test(x?.closes || '')),
        has_menu: typeof node.menu === 'string' && node.menu.trim().length > 0 ||
          typeof node.hasMenu === 'string' && node.hasMenu.trim().length > 0 ||
          Boolean(node.hasMenu && typeof node.hasMenu === 'object' && (node.hasMenu.name || node.hasMenu.url))
      });
    }
    if (node['@graph']) visit(node['@graph'], depth+1);
  }
  for (const match of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    if (remaining<=0) break;
    if (match[1].length>30000) continue;
    try { visit(JSON.parse(match[1]), 0); } catch { /* Ignore malformed structured data. */ }
  }
  return results.slice(0,8);
}

function eligibleLink(raw) {
  const url = safeUrl(raw);
  if (!url || url.length>260 || external.test(hostOf(url)) || hostOf(url).startsWith('news.') || sensitive.test(url)) return null;
  return url;
}

function directoryText(value) {
  return value.replace(/&amp;/gi,'&').replace(/&(?:#0*39|apos);/gi,"'").replace(/\s+/g,' ').trim();
}

export function extractBogorDirectoryCards(html, max = 5, retailOnly = false) {
  const items=[];
  for(const entry of html.matchAll(/<span\b[^>]*>\s*(Cafe|Restoran|Supermarket|Mall|Pusat Perbelanjaan)\s*<\/span>\s*<\/div>\s*<div\b[^>]*>\s*<h2\b[^>]*>([^<]{2,150})<\/h2>\s*<div\b[^>]*>\s*<a\b[^>]*\bhref="(https:\/\/perkawis\.kotabogor\.go\.id\/tempat\/[a-z0-9-]+-\d+)"/gi)) {
    const name=directoryText(entry[2]), source_url=entry[3];
    if (!namePattern.test(name) || sensitive.test(name) || items.some(x=>x.source_url===source_url)) continue;
    const isRetail=/^(?:Supermarket|Mall|Pusat Perbelanjaan)$/i.test(entry[1]);
    if(retailOnly!==isRetail)continue;
    items.push({name,source_url,segment:isRetail?'Retail':entry[1].toLowerCase()==='cafe'?typeSegments.CafeOrCoffeeShop:typeSegments.Restaurant});
    if(items.length>=max) break;
  }
  return items;
}

function extractBogorDetail(html) {
  const heading=html.match(/<h1\b[^>]*>([^<]{2,150})<\/h1>/i);
  return heading ? directoryText(heading[1]) : null;
}

async function scanBogorDirectory(read,now,expanded=false) {
  if(expanded){
    const listings=await Promise.all([directoryIndex,directory+'/peta?categories=Restoran',directory+'/'].map(index=>scanBogorDirectoryPage(read,now,index,12,7000)));
    const available=listings.filter(x=>x!==null);
    return available.length?[...new Map(available.flat().map(x=>[x.source_url,x])).values()]:null;
  }
  return scanBogorDirectoryPage(read,now,directoryIndex,5,3500);
}
export async function scanBogorRetailDirectory(read,now){
  const result=await scanBogorDirectoryPage(read,now,directory+'/peta?categories=Supermarket',6,7000,true);
  return result||[];
}
async function scanBogorDirectoryPage(read,now,index,limit,timeout,retailOnly=false) {
  try {
    const listing=await read(index,{signal:AbortSignal.timeout(timeout),inspectStructuredData:html=>extractBogorDirectoryCards(html,limit,retailOnly)});
    if (!listing?.ok || listing.url!==index || !Array.isArray(listing.structuredSignals)) return null;
    const items=await Promise.all(listing.structuredSignals.slice(0,limit).map(async item=>{
      try {
        const page=await read(item.source_url,{signal:AbortSignal.timeout(timeout),inspectStructuredData:extractBogorDetail});
        if (!page?.ok || page.url!==item.source_url || normalize(page.structuredSignals)!==normalize(item.name) ||
            paused.test(String(page.text||''))) return null;
        return {...item, locality:'Kota Bogor', source_kind:'MUNICIPAL_DIRECTORY',
          checked_at:now().toISOString(), hours_listed:false, menu_listed:false};
      } catch { return null; }
    }));
    return items.filter(Boolean);
  } catch { return null; }
}

export async function scanDailyKasirProspects(options) {
  const {search,read=readPublicPage,now,expanded=false}=options;
  const queries=expanded?['kafe restoran Bogor situs resmi menu jam buka Bogor','kedai kopi Bogor website resmi menu','restoran Bogor website resmi reservasi menu']:['kafe restoran Bogor situs resmi menu jam buka Bogor'];
  const [businessResults,municipal]=await Promise.all([Promise.all(queries.map(query=>scanBusinessSites({search,read,now,query,limit:expanded?8:6}))),scanBogorDirectory(read,now,expanded)]);
  const firstParty={candidates:businessResults.flatMap(x=>x.candidates),status:businessResults.some(x=>x.status!=='SOURCE_UNAVAILABLE')?'NO_VERIFIED_CANDIDATES':'SOURCE_UNAVAILABLE'};
  const candidates=[...firstParty.candidates,...(municipal || [])];
  return {status:candidates.length?'FOUND':municipal===null?firstParty.status:'NO_VERIFIED_CANDIDATES',
    directory_status:municipal===null?'SOURCE_UNAVAILABLE':municipal.length?'FOUND':'NO_VERIFIED_CANDIDATES',candidates};
}

async function scanBusinessSites({search,read,now,query,limit}) {
  let response;
  try {
    response = await search(query,{preferWeb:true});
  } catch { return {status:'SOURCE_UNAVAILABLE',candidates:[]}; }
  const selected = new Map();
  for (const row of response?.results || []) {
    if (row.link_kind !== 'direct' || row.source_kind !== 'website') continue;
    const url = eligibleLink(row.url);
    if (url && !selected.has(hostOf(url))) selected.set(hostOf(url),url);
    if (selected.size >= limit) break;
  }
  if (!selected.size && !response?.diagnostics?.some(d => d.outcome === 'HTTP_OK')) {
    return {status:'SOURCE_UNAVAILABLE',candidates:[]};
  }
  const pages = await Promise.all([...selected.values()].map(async url=>{
    try {
      const page = await read(url,{signal:AbortSignal.timeout(3500),inspectStructuredData:extractProspectSignals});
      const checked = page?.ok ? eligibleLink(page.url) : null;
      if (!checked || hostOf(checked)!==hostOf(url) || paused.test(String(page.text||''))) return [];
      if (!Array.isArray(page.structuredSignals)) return [];
      const seen = new Set();
      return page.structuredSignals.filter(signal=>{
        const ownUrl = eligibleLink(signal.url);
        const key = normalize(signal.name);
        if (!ownUrl || hostOf(ownUrl)!==hostOf(checked) || !key ||
            !normalize(page.title+' '+page.text).includes(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).map(signal=>({
        name:signal.name, locality:signal.locality, segment:typeSegments[signal.type],
        source_url:checked, source_kind:'BUSINESS_SITE', checked_at:now().toISOString(), hours_listed:signal.has_hours,
        menu_listed:signal.has_menu
      }));
    } catch { return []; }
  }));
  return {status:pages.flat().length?'FOUND':'NO_VERIFIED_CANDIDATES',candidates:pages.flat()};
}

export function rankDailyKasirProspects(result, marketSegment, limit=3) {
  if (!result.candidates.length) return result;
  const rows = result.candidates.map(item=>{
    const match = normalize(item.segment)===normalize(marketSegment);
    const related = item.segment==='Restoran' && normalize(marketSegment)==='restoran independen';
    return {
      ...item, status:'CANDIDATE_NEEDS_VALIDATION',
      score:(item.source_kind==='MUNICIPAL_DIRECTORY'?35:50) + (match?20:related?10:0) + 10*Number(item.hours_listed) + 10*Number(item.menu_listed),
      reasons:[item.source_kind==='MUNICIPAL_DIRECTORY'
        ? 'Nama dan kategori tercantum di direktori Pemkot Bogor.'
        : 'Nama, kategori, dan lokasi Bogor ditemukan di situs usaha.',
        ...(match?['Cocok dengan segmen pilot dari riset hari ini.']:
          related?['Kategori restoran relevan dengan riset; status independen belum diketahui.']:[]),
        ...(item.hours_listed?['Situs mencantumkan jam buka.']:[]),
        ...(item.menu_listed?['Situs mencantumkan menu.']:[])],
      unknowns:['Status buka aktual','Status independen atau jaringan','Sistem kasir saat ini','Masalah operasional','Minat beli'],
      next_action:'Validasi status usaha dan alur pesanan dari meja ke kasir, bar, dan dapur.'
    };
  }).sort((a,b)=>b.score-a.score || a.name.localeCompare(b.name,'id') || a.source_url.localeCompare(b.source_url));
  const seen = new Set();
  return {...result,status:'FOUND',candidates:rows.filter(row=>{
    const key = normalize(row.name);
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0,Math.min(10,Math.max(1,limit)))};
}

export function renderDailyKasirProspects(result) {
  const heading = 'Calon pelanggan pilot · Bogor';
  if (result.status==='SOURCE_UNAVAILABLE') return heading+'\nSumber pencarian belum tersedia. Belum ada kandidat yang bisa dinilai.';
  if (!result.candidates.length) return heading+'\nBelum ada kandidat yang nama, jenis usaha, dan lokasinya bisa dikonfirmasi dari sumber publik.'+
    (result.directory_status==='SOURCE_UNAVAILABLE'?' Direktori Pemkot belum bisa dibaca.':'');
  return [heading, ...result.candidates.map((item,i)=>
    (i+1)+'. '+item.name+' · '+item.locality+' · '+item.score+'/100 kecocokan profil'
    +'\n'+item.reasons.join(' ')+'\n'+item.source_url),
    'Belum terbukti masih buka, punya masalah kasir, atau berminat beli. Tindak lanjut: validasi alur pesanan saat ramai. Tidak ada pesan yang dikirim.'
  ].join('\n');
}
