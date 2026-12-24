import { searchPublicSources } from './search-sources.js';
import { readPublicPage } from './browse-route.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEXT = /^[\p{L}\p{N} .,&()/-]+$/u;
const ISOLATED = /(?:^|[^a-z0-9])(?:kas(?:ir)?|pos|hrd|asnet|addr|adi[ ._-]+sanggoro|reimbursement|payslips?|employees)(?=$|[^a-z0-9])/i;
const SECRET = /\b(?:bearer\s+\S+|(?:sk-|ghp_|sb_secret_|github_pat_|AIza|eyJ)[\w.-]{12,})/i;
const CHANNELS = ['linkedin', 'instagram', 'website', 'email', 'direct_b2b'];
const error = (http, status, reason) => [http, { ok: false, status, reason }];
const invalid = () => error(400, 'INVALID_ARGUMENTS', 'Format permintaan riset atau kampanye tidak valid.');
const own = (args, keys) => Object.keys(args).length === keys.length && keys.every(key => Object.hasOwn(args, key));
const compact = (value, limit) => String(value || '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
const label = (value, maximum) => typeof value === 'string' && value.trim().length >= 2 &&
  value.trim().length <= maximum && TEXT.test(value.trim()) && !ISOLATED.test(value) && !SECRET.test(value);
const normalize = value => compact(value, 150).toLocaleLowerCase('id-ID');
const productLabel = value => typeof value === 'string' && value.trim().length >= 2 &&
  value.trim().length <= 120 && TEXT.test(value.trim()) && !SECRET.test(value);
const sameSegments = (a,b) => Array.isArray(a) && Array.isArray(b) && a.length === 3 && b.length === 3 &&
  JSON.stringify(a.map(normalize).sort()) === JSON.stringify(b.map(normalize).sort());
const rate = (n, d) => d ? Math.round(n / d * 1000) / 10 : null;
const campaignKey = id => 'nxa_' + id.replaceAll('-', '').toLowerCase();

export function safeUrl(input, keepQuery = false) {
  try {
    const url = new URL(input);
    const host = url.hostname;
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !host.includes('.') ||
      /^[\d.]+$/.test(host) || /\.(?:local|internal|localhost|test|invalid)$/i.test(host) || SECRET.test(url.href)) return null;
    if ([...url.searchParams.keys()].some(key => /^(?:token|key|api_key|apikey|password|signature|sig|access_token|refresh_token|x-amz-.+|x-goog-.+)$/i.test(key))) return null;
    if (!keepQuery) url.search = '';
    url.hash = '';
    return url.href;
  } catch { return null; }
}

function fromSearch(response, type, segment, checkedAt) {
  const evidence = [];
  for (const item of response?.results || []) {
    const url = safeUrl(item.url);
    const title = compact(item.title, 180);
    const excerpt = compact(item.snippet, 260);
    if (!url || !title || !excerpt || SECRET.test(title + ' ' + excerpt)) continue;
    const host = new URL(url).hostname.replace(/^www\./, '');
    const published = Date.parse(item.published_at || '');
    evidence.push({
      title, excerpt, url, host, type,
      published_at: Number.isFinite(published) ? new Date(published).toISOString() : null,
      collected_at: checkedAt,
      evidence_kind: 'SEARCH_SNIPPET',
      direct: item.link_kind === 'direct',
      segment_relevance: segment.toLowerCase().split(/[\s,&()/-]+/).filter(token => token.length >= 3)
        .some(token => (title + ' ' + excerpt).toLowerCase().includes(token))
    });
  }
  return evidence;
}

export async function collectSegment(segment, region, search, checkedAt) {
  const queries = [
    ['DEMAND_CONTEXT', segment + ' ' + region + ' tantangan kebutuhan statistik usaha'],
    ['COMPETITOR_OFFER', segment + ' ' + region + ' solusi layanan harga penyedia']
  ];
  const results = await Promise.allSettled(queries.map(([, query]) => search(query)));
  const sources = [];
  const urls = new Set();
  const titles = new Set();
  const query_status = [];
  results.forEach((entry, i) => {
    const [kind, query] = queries[i];
    const report = entry.status === 'fulfilled' ? entry.value : null;
    const found = fromSearch(report, kind, segment, checkedAt);
    query_status.push({
      query, type: kind,
      status: found.length ? 'RESULTS_FOUND' : report?.diagnostics?.some(row => row.outcome === 'HTTP_OK') ? 'EMPTY' : 'SOURCE_UNAVAILABLE',
      provider_errors: (report?.diagnostics || []).filter(row => ['ERROR','HTTP_ERROR'].includes(row.outcome)).length
    });
    for (const item of found) {
      const title = normalize(item.title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (urls.has(item.url) || titles.has(title)) continue;
      titles.add(title);
      urls.add(item.url);
      sources.push(item);
    }
  });
  sources.sort((a,b) => Number(b.direct && b.segment_relevance) - Number(a.direct && a.segment_relevance));
  const retained = sources.slice(0, 8);
  const relevant = retained.filter(source => source.direct && source.segment_relevance);
  const domains = new Set(relevant.map(source => source.host)).size;
  const coverage = new Set(relevant.map(source => source.type)).size;
  return {
    segment, sources: retained, query_status, independent_hosts: domains,
    evidence_status: domains >= 2 && coverage === 2 ? 'HYPOTHESIS_WITH_SOURCES' : 'INSUFFICIENT_EVIDENCE',
    evidence_score: Math.min(domains, 5) * 10 + coverage * 5,
    urgency: 'UNVERIFIED', reachability: 'UNVERIFIED'
  };
}

// Snippets discover sources; only successfully read, relevant publisher pages count as evidence.
export async function verifySegmentPages(segment, region, read = readPublicPage) {
  const stop = new Set(['dan','dengan','usaha','bisnis','perusahaan','multi','independen','jaringan','tim']);
  const tokens = segment.segment.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(w=>w.length>=3&&!stop.has(w)) || [];
  const regionWords = region.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(w=>w.length>=3&&!['kota','kabupaten'].includes(w)) || [];
  const topics = {
    DEMAND_CONTEXT:/\b(?:kebutuhan|tantangan|kendala|masalah|pertumbuhan|statistik|jumlah|efisiensi|pengelolaan|operasional|permintaan)\b/i,
    COMPETITOR_OFFER:/\b(?:harga|biaya|tarif|paket|solusi|layanan|software|aplikasi|sistem|penyedia)\b/i
  };
  const sources = [...segment.sources].sort((a,b)=>Number(b.direct&&b.segment_relevance)-Number(a.direct&&a.segment_relevance));
  // Balance the two research intents, then try additional links if a page fails.
  const picks=[];
  for(const type of Object.keys(topics))picks.push(...sources.filter(x=>x.type===type).slice(0,2));
  const pages=(await Promise.all(picks.map(async candidate=>{
    try{
      const page=await read(candidate.url,{signal:AbortSignal.timeout(4200),preferArticle:true});
      const url=page?.ok?safeUrl(page.url):null;
      if(!url||new URL(url).hostname==='news.google.com'||!page.text)return null;
      // Only permit a different publisher for an actual aggregator redirect.
      const host=new URL(url).hostname.replace(/^www\./,'');
      if(candidate.direct&&host!==candidate.host)return null;
      const content=compact(page.text,4000);
      if(!regionWords.some(w=>content.toLowerCase().includes(w)))return null;
      const words=content.toLowerCase();
      const offsets=tokens.flatMap(w=>{const i=words.indexOf(w);return i<0?[]:[i];});
      for(const offset of offsets){
        const excerpt=content.slice(Math.max(0,offset-110),offset+220).trim();
        if(!topics[candidate.type]?.test(excerpt)||SECRET.test(excerpt))continue;
        return {...candidate,url,host,title:compact(page.title||candidate.title,180),
          excerpt,evidence_kind:'PAGE_READ',direct:true,segment_relevance:true};
      }
    }catch{}
    return null;
  }))).filter(Boolean);
  const unique=[...new Map(pages.map(p=>[p.url+'|'+p.type,p])).values()];
  const domains=new Set(unique.map(p=>p.host)).size, coverage=new Set(unique.map(p=>p.type)).size;
  return {...segment, sources:[...unique,...sources.filter(s=>!unique.some(p=>p.url===s.url))].slice(0,8),
    pages:unique,page:unique[0]||null,independent_hosts:domains,
    evidence_status:domains>=2&&coverage===2?'HYPOTHESIS_WITH_SOURCES':'INSUFFICIENT_EVIDENCE',
    evidence_score:Math.min(domains,5)*10+coverage*5};
}

export function createCampaign(run) {
  const report = run.report;
  const best = report.segments.find(row => row.evidence_status === 'HYPOTHESIS_WITH_SOURCES');
  const key = campaignKey(run.id);
  const destination = safeUrl(report.product.cta, true);
  const links = destination ? CHANNELS.map(source => {
    const url = new URL(destination);
    url.searchParams.set('utm_source', source);
    url.searchParams.set('utm_medium', source === 'direct_b2b' ? 'outreach' : source === 'email' ? 'email' : source === 'website' ? 'referral' : 'social');
    url.searchParams.set('utm_campaign', key);
    return { channel: source, url: url.href };
  }) : [];
  return {
    status: best ? 'DRAFT_ONLY' : 'VALIDATION_DRAFT',
    research_id: run.id, campaign_key: key, product: report.product.name,
    region: run.region, target: best?.segment ?? null,
    message: best ? 'Uji apakah kebutuhan ' + best.segment + ' di ' + run.region +
      ' cocok dengan penawaran ' + report.product.name + '. Tanyakan proses saat ini sebelum menawarkan demo.'
      : 'Validasi kebutuhan ketiga segmen dengan percakapan yang diizinkan. Tunda pemilihan target kampanye sampai ada bukti tambahan.',
    decision_maker: 'Konfirmasi pemilik proses dan pemberi persetujuan pembelian saat validasi.',
    channel: best ? 'direct_b2b' : null,
    cta: destination ? 'Minta demo' : 'Tetapkan halaman atau kontak resmi untuk permintaan demo.',
    experiment: { duration_days: 14, measures: ['qualified','demos','sales'], starting_budget_idr: 0 },
    pricing: report.product.pricing, margin_status: report.product.margin_status, links,
    sources: best ? best.sources.slice(0, 4) : [],
    owner_approval_required: true, published: false
  };
}

export async function marketOperation(action, args, auth, {
  search = searchPublicSources,
  db,
  traffic = async () => [503, {status:'NEEDS_CONFIG'}]
} = {}) {
  const owner = auth.user.id;
  const get = (table, query) => db(auth, table, { query: new URLSearchParams({owner_id:'eq.'+owner, ...query}) });
  const research = async id => (await get('ujang_market_research_runs', { select:'id,product_id,region,report', id:'eq.'+id, limit:'1' }))[0];

  try {
    if (action === 'market_research') {
      const custom = own(args, ['product','region','segments','request_id']);
      if ((!custom && !own(args,['product','request_id'])) || !UUID.test(args.request_id || '') ||
        !productLabel(args.product) || (custom && (!label(args.region,80) ||
          !Array.isArray(args.segments) || args.segments.length !== 3 ||
          !args.segments.every(value => label(value,90)) || new Set(args.segments.map(normalize)).size !== 3))) return invalid();

      const profiles = await get('ujang_marketing_profiles', {select:'product_id,public_name,region,segments,public_pricing,public_cta',enabled:'eq.true',limit:'100'});
      const approved = profiles.filter(p => UUID.test(args.product)
        ? p.product_id === args.product.toLowerCase() : normalize(p.public_name) === normalize(args.product));
      if (approved.length > 1) return error(409,'CATALOG_PRODUCT_REQUIRED','Gunakan ID salah satu profil pemasaran yang disetujui.');

      let product, productData, region, targets;
      if (approved.length === 1) {
        const p = approved[0];
        [product] = await get('ujang_projects',{select:'id',id:'eq.'+p.product_id,is_product_offer:'eq.true',status:'eq.ACTIVE',limit:'1'});
        if (!product) return error(409,'CATALOG_PRODUCT_REQUIRED','Profil pemasaran tidak lagi memiliki entri katalog aktif.');
        if (custom && (normalize(args.region)!==normalize(p.region) || !sameSegments(args.segments,p.segments))) {
          return error(409,'APPROVED_TARGET_REQUIRED','Target izin pemasaran: '+p.region+' · '+p.segments.join(', ')+'. Gunakan Riset pasar NXA: '+p.public_name);
        }
        region=p.region; targets=p.segments;
        productData={name:p.public_name,pricing:p.public_pricing,cta:safeUrl(p.public_cta,true),margin_status:'UNVERIFIED',public_only:true};
      } else {
        if (ISOLATED.test(args.product)) return error(409,'PUBLIC_PROFILE_REQUIRED','Produk ini memerlukan profil pemasaran publik yang disetujui Owner.');
        if (!custom) return error(400,'TARGET_REQUIRED','Isi wilayah dan tiga segmen target untuk penawaran ini.');
        const query={select:'id,title,product_name,pricing_summary,selling_price_idr,cta_link,profit_check_passed',
          is_product_offer:'eq.true',status:'eq.ACTIVE',limit:'100'};
        if (UUID.test(args.product)) query.id='eq.'+args.product;
        const matches=(await get('ujang_projects',query)).filter(p=>!ISOLATED.test([p.title,p.product_name].join(' ')) &&
          (UUID.test(args.product)?p.id===args.product.toLowerCase():[p.product_name,p.title].some(name=>normalize(name)===normalize(args.product))));
        if (matches.length!==1) return error(409,'CATALOG_PRODUCT_REQUIRED','Pilih satu penawaran aktif yang diizinkan di katalog NXA.');
        [product]=matches;region=args.region.trim();targets=args.segments.map(value=>value.trim());
        productData={name:compact(product.product_name||product.title,140),pricing:compact(product.pricing_summary,260)||null,
          selling_price_idr:Number(product.selling_price_idr)||null,cta:safeUrl(product.cta_link,true),
          margin_status:product.profit_check_passed===true?'CATALOG_PROFIT_CHECK_PASSED':'UNVERIFIED'};
      }

      const request=await get('ujang_market_research_runs',{select:'id,product_id,region,report',request_id:'eq.'+args.request_id,limit:'1'});
      if (request[0]) {
        const prior=request[0];
        if(prior.product_id!==product.id || normalize(prior.region)!==normalize(region) ||
          !sameSegments(prior.report.segments.map(row=>row.segment),targets))
          return error(409,'REQUEST_CONFLICT','ID permintaan sudah dipakai untuk target riset yang berbeda.');
        return [200,{ok:true,status:prior.report.status,research_id:prior.id,report:prior.report}];
      }
      const collected=new Date().toISOString();
      const segments=await Promise.all(targets.map(value=>collectSegment(value,region,search,collected)));
      segments.sort((a,b) => b.evidence_score - a.evidence_score);
      const report = {
        status: segments.some(row => row.evidence_status === 'HYPOTHESIS_WITH_SOURCES') ? 'RESEARCH_SAVED' : 'INSUFFICIENT_EVIDENCE',
        product:productData,
        region, collected_at:collected, segments,
        methodology:'Urutan menunjukkan cakupan bukti dari cuplikan hasil pencarian. Permintaan, urgensi, kecocokan produk, dan kanal masih perlu validasi.'
      };
      let row;
      try {
        [row] = await db(auth,'ujang_market_research_runs',{
          method:'POST', query:new URLSearchParams({on_conflict:'owner_id,request_id'}),
          prefer:'resolution=ignore-duplicates,return=representation',
          body:{owner_id:owner,product_id:product.id,request_id:args.request_id,region,report}
        });
      } catch { return error(502,'RESEARCH_NOT_SAVED','Penyimpanan bukti riset belum terverifikasi.'); }
      if (!row) [row] = await get('ujang_market_research_runs', {select:'id,region,report', request_id:'eq.'+args.request_id, limit:'1'});
      if (!row?.id) return error(502,'RESEARCH_NOT_SAVED','ID riset belum terverifikasi.');
      return [200,{ok:true,status:row.report.status,research_id:row.id,report:row.report}];
    }

    if (!['marketing_brief','campaign_outcome','campaign_analytics'].includes(action) || !UUID.test(args.research_id || '')) return invalid();
    const recording = action === 'campaign_outcome';
    if (recording ? !own(args,['research_id','channel','qualified','demos','sales']) : !own(args,['research_id'])) return invalid();
    if (recording && (!CHANNELS.includes(args.channel) ||
      !['qualified','demos','sales'].every(k => Number.isSafeInteger(args[k]) && args[k] >= 0 && args[k] <= 1000000) ||
      args.sales > args.demos || args.demos > args.qualified)) return invalid();
    const run = await research(args.research_id);
    if (!run) return error(404,'RESEARCH_NOT_FOUND','ID riset tidak ditemukan untuk akun ini.');
    if (run.report.product.public_only) {
      const active=await get('ujang_marketing_profiles',{select:'product_id,region,segments',product_id:'eq.'+run.product_id,enabled:'eq.true',limit:'1'});
      if(!active[0] || normalize(active[0].region)!==normalize(run.region) ||
        !sameSegments(active[0].segments,run.report.segments.map(row=>row.segment)))
        return error(409,'PUBLIC_PROFILE_REQUIRED','Profil pemasaran publik untuk riset ini sudah berubah atau tidak aktif.');
    }
    if (action === 'marketing_brief') {
      const draft = createCampaign(run);
      return [200,{ok:true,...draft}];
    }
    if (recording) {
      const { channel,qualified,demos,sales } = args;
      const records = await db(auth,'ujang_campaign_outcomes',{
        method:'POST', query:new URLSearchParams({on_conflict:'owner_id,research_id,channel'}),
        prefer:'resolution=merge-duplicates,return=representation',
        body:{owner_id:owner,research_id:run.id,channel,qualified,demos,sales,updated_at:new Date().toISOString()}
      });
      if (records.length !== 1 || records[0].research_id !== run.id || records[0].channel !== channel)
        return error(502,'OUTCOME_UNCONFIRMED','Pencatatan hasil kampanye belum terverifikasi.');
      return [200,{ok:true,status:'OWNER_REPORTED',research_id:run.id,channel,qualified,demos,sales}];
    }
    if (action !== 'campaign_analytics') return invalid();
    const [rows, [,ga4]] = await Promise.all([
      get('ujang_campaign_outcomes',{select:'channel,qualified,demos,sales,updated_at',research_id:'eq.'+run.id,order:'channel.asc'}),
      traffic(30,campaignKey(run.id))
    ]);
    return [200,{ok:true,status:rows.length?'OWNER_REPORTED':'NOT_MEASURED',research_id:run.id,campaign_key:campaignKey(run.id),
      ga4,channels:rows.map(row => ({...row,lead_to_demo_pct:rate(row.demos,row.qualified),demo_to_sale_pct:rate(row.sales,row.demos)}))}];
  } catch { return error(502,'MARKET_RESEARCH_UNAVAILABLE','Data riset atau hasil kampanye belum bisa dikonfirmasi.'); }
}
