import { applyStrictCors, FORBIDDEN_HRD_KAS_REGEX, verifyOwnerSession } from './security.js';
import { activityEvent, groupActivity, traceColumns } from './execution-activity.js';
import { safeUrl as safeMarketUrl } from './market-research.js';

const PROD_ORIGIN = 'https://autonomous-ai-agent-system.vercel.app';
const PROJECT_HOST = 'lhqinxxgwsrduzdcxpox.supabase.co';
const FORBIDDEN = /(?:^|[^a-z0-9])(?:kas(?:ir)?|pos|hrd|asnet|addr|(?:pt[\s._-]+)?adi[\s._-]+sanggoro|reimbursement|employees|payslips?|leave[\s._-]+requests|technician[\s._-]+assets)(?=$|[^a-z0-9])/i;
const SECTIONS = {
  research: ['nxa_research_notes','owner_id,topic,sources,created_at','created_at',{}],
  marketResearch: ['ujang_market_research_runs','owner_id,region,created_at,product:report->product,status:report->>status,segments:report->segments','created_at',{}],
  dailyMarketResearch: ['nxa_daily_marketing_runs','owner_id,status,started_at,finished_at,run_day,prospects:report->prospect_reports','started_at',{}],
  kasirDemoMetrics: ['ujang_kasir_demo_metrics','owner_id,channel,clicks,requests,qualified,demos,sales','channel',{}],
  kasirDemoLeads: ['ujang_kasir_demo_pilot','owner_id,visit_id,channel,business,contact_email,stage,requested_at','requested_at',{requested_at:'not.is.null'}],
  repos: ['nxa_managed_repos','owner_id,repo_name,default_branch,created_at','created_at',{}],
  commits: ['nxa_repo_commits','owner_id,task_id,repo_name,file_path,commit_sha,created_at','created_at',{}],
  activityTrace: ['ujang_agent_execution_events',traceColumns,'occurred_at',{}],
  audit: ['ujang_audit_logs','owner_id,event_type,status,created_at','created_at',{event_type:'eq.NXA_AUTONOMOUS_EXECUTION'}],
  worker: ['ujang_worker_heartbeats','owner_id,status,active_tasks,last_heartbeat','last_heartbeat',{worker_name:'eq.github-cron-worker'}],
  builds: ['ujang_tasks','owner_id,id,status,qa_status,updated_at,qa_sha:result->independent_qa->>sha,qa_pr:result->independent_qa->>pr,attempts:result->product_build->>attempts,execution_state:result->>execution_state','updated_at',{title:'eq.NXA Autonomous','result->nxa_action->>type':'eq.build_product'}]
};
const truth = v => typeof v === 'string' && !FORBIDDEN.test(v.normalize('NFKC'));
const label = (v, fallback = 'Tidak diketahui') => typeof v === 'string' && /^[A-Z][A-Z_ ]{0,30}$/.test(v) ? v : fallback;
const stamp = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v)) ? v : null;
const lab = v => truth(v) && /^(?:nxa-|nexaflow-lab-)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v) && v.length <= 80;
const validRef = v => truth(v) && /^[a-z0-9_.\/-]{1,120}$/i.test(v) && !v.includes('..');
const taskId = v => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v) ? v.toLowerCase() : null;
const repoURL = name => 'https://github.com/Saferaziq/' + name;
const MARKET_STATUSES = new Set(['RESEARCH_SAVED', 'INSUFFICIENT_EVIDENCE']);
const DAILY_STATUSES = new Set(['RUNNING', 'NEEDS_PRODUCT', 'NEEDS_RESEARCH', 'RESEARCHED', 'INSUFFICIENT_EVIDENCE', 'FAILED']);
const PUBLIC_OFFER_NAMES = new Set(['NexaFlow Kasir', 'NexaFlow Karyawan & HRD']);
const MARKET_SECRET = /\b(?:bearer\s+\S+|(?:sk-|ghp_|sb_secret_|github_pat_|AIza|eyJ)[\w.-]{12,})/i;
const PILOT_CHANNELS = new Set(['direct','website','instagram','tiktok','telegram','email']);
const PILOT_STAGES = new Set(['REQUESTED','QUALIFIED','DEMO','SOLD']);

function marketText(value, limit) {
  if (typeof value !== 'string' || MARKET_SECRET.test(value) || FORBIDDEN_HRD_KAS_REGEX.test(value)) return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit);
}

function marketSource(item, kind) {
  const title = marketText(item?.title, 180);
  const href = typeof item?.url === 'string' && item.url.length <= 2048 && safeMarketUrl(item.url);
  if (!title || !href || item.evidence_kind !== kind) return null;
  const url = new URL(href);
  try {
    if (!truth(url.hostname) || /\.onion\.?$/i.test(url.hostname) ||
        FORBIDDEN_HRD_KAS_REGEX.test(decodeURIComponent(url.pathname))) return null;
  } catch { return null; }
  return { title, url: href, kind };
}

function marketSegment(segment) {
  const name = marketText(segment?.segment, 90);
  if (!name || !truth(name)) return null;
  const page = marketSource(segment.page, 'PAGE_READ');
  const sources = new Map(page ? [[page.url, page]] : []);
  for (const item of Array.isArray(segment.sources) ? segment.sources.slice(0, 8) : []) {
    const snippet = marketSource(item, 'SEARCH_SNIPPET');
    if (snippet && !sources.has(snippet.url)) sources.set(snippet.url, snippet);
  }
  return {
    name,
    status: segment.evidence_status === 'HYPOTHESIS_WITH_SOURCES' && sources.size
      ? 'HYPOTHESIS_WITH_SOURCES' : 'INSUFFICIENT_EVIDENCE',
    sources: [...sources.values()].slice(0, 5)
  };
}

function source(s) {
  const name = s?.repository;
  if (!truth(name) || !/^[a-z0-9][a-z0-9_.-]{0,38}\/[a-z0-9][a-z0-9_.-]{0,99}$/i.test(name)) return null;
  return { name, url: 'https://github.com/' + name };
}
export function normalizeFeedRow(section, row, ownerId) {
  if (!row || row.owner_id !== ownerId) return null;
  switch (section) {
    case 'research': {
      const links = (Array.isArray(row.sources) ? row.sources : []).slice(0, 12).map(source).filter(Boolean);
      return truth(row.topic) && row.topic.length <= 100 && links.length
        ? { topic: row.topic, sources: links.slice(0, 5), at: stamp(row.created_at) } : null;
    }
    case 'marketResearch': {
      const product = marketText(row.product?.name, 140);
      const region = marketText(row.region, 80);
      const publicOffer = row.product?.public_only === true && PUBLIC_OFFER_NAMES.has(product);
      if (!product || (!publicOffer && !truth(product)) || !region || !truth(region) || !MARKET_STATUSES.has(row.status)) return null;
      const segments = (Array.isArray(row.segments) ? row.segments : []).slice(0, 3).map(marketSegment).filter(Boolean);
      return { product, region, status: row.status, at: stamp(row.created_at), segments };
    }
    case 'activityTrace':
      return activityEvent(row,ownerId);
    case 'dailyMarketResearch': {
      if(!DAILY_STATUSES.has(row.status)) return null;
      const report={status:row.status,at:stamp(row.finished_at)||stamp(row.started_at)};
      if(typeof row.run_day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.run_day)) report.day=row.run_day;
      const prospect=Array.isArray(row.prospects)&&row.prospects.find(item=>
        ['FOUND','SOURCE_UNAVAILABLE','NO_VERIFIED_CANDIDATES'].includes(item?.status));
      if(prospect) {
        const candidates=(Array.isArray(prospect.candidates)?prospect.candidates:[]).slice(0,3).flatMap(item=>{
          const name=marketText(item?.name,90);
          const url=typeof item?.source_url==='string'&&item.source_url.length<=260&&safeMarketUrl(item.source_url);
          const score=item?.score;
          if(!name||!truth(name)||!url||!truth(new URL(url).hostname)||!Number.isInteger(score)||score<0||score>100) return [];
          return [{name,url,score,source:item.source_kind==='MUNICIPAL_DIRECTORY'?'Direktori Pemkot Bogor':'Situs usaha',
            hours:item.hours_listed===true,menu:item.menu_listed===true}];
        });
        report.prospects={status:prospect.status==='FOUND'&&!candidates.length?'NO_VERIFIED_CANDIDATES':prospect.status,candidates};
      }
      return report;
    }
    case 'kasirDemoMetrics': {
      const { channel,clicks,requests,qualified,demos,sales } = row;
      return PILOT_CHANNELS.has(channel) && [clicks,requests,qualified,demos,sales].every(n=>Number.isSafeInteger(n)&&n>=0)
        ? { channel,clicks,requests,qualified,demos,sales } : null;
    }
    case 'kasirDemoLeads': {
      const id = taskId(row.visit_id);
      const business = marketText(row.business,100);
      const email = marketText(row.contact_email,254);
      return id && PILOT_CHANNELS.has(row.channel) && PILOT_STAGES.has(row.stage)
        ? { id,business,email,channel:row.channel,stage:row.stage,at:stamp(row.requested_at) } : null;
    }
    case 'repos':
      return lab(row.repo_name) ? { name: row.repo_name, branch: validRef(row.default_branch) ? row.default_branch : null, url: repoURL(row.repo_name), at: stamp(row.created_at) } : null;
    case 'commits':
      return lab(row.repo_name) && typeof row.commit_sha === 'string' && /^[a-f0-9]{40}$/i.test(row.commit_sha) ?
        { task: taskId(row.task_id), name: row.repo_name, file: validRef(row.file_path) ? row.file_path : null, sha: row.commit_sha, url: repoURL(row.repo_name) + '/commit/' + row.commit_sha, at: stamp(row.created_at) } : null;
    case 'audit':
      return row.event_type === 'NXA_AUTONOMOUS_EXECUTION' ? { status: label(row.status), at: stamp(row.created_at) } : null;
    case 'worker':
      return { status: label(row.status), active: Number.isSafeInteger(row.active_tasks) && row.active_tasks >= 0 ? row.active_tasks : null, at: stamp(row.last_heartbeat) };
    case 'builds':
      return { task: taskId(row.id), qaSha: row.qa_sha, qaPr: row.qa_pr, status: label(row.status), qa: label(row.qa_status), stage: label(row.execution_state, null), attempts: /^[0-3]$/.test(String(row.attempts)) ? Number(row.attempts) : null, at: stamp(row.updated_at) };
    default: return null;
  }
}
export function attachVerifiedReview(data) {
  const byTask = new Map();
  for (const row of data.builds?.items || []) {
    if (row.task && row.qa === 'VERIFIED') byTask.set(row.task, row);
  }
  data.commits.items = data.commits.items.map(({task,...commit}) => {
    const qa = byTask.get(task);
    if (!qa || qa.qaSha !== commit.sha || typeof qa.qaPr !== 'string') return commit;
    const prefix = repoURL(commit.name) + '/pull/';
    if (qa.qaPr.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) return commit;
    const number = qa.qaPr.slice(prefix.length);
    if (!/^[1-9][0-9]{0,8}$/.test(number)) return commit;
    return {...commit, qa_status: 'VERIFIED', verified_pr_url: prefix + number, verified_pr_number: Number(number), verified_pr_sha: qa.qaSha};
  });
  data.builds.items = data.builds.items.map(({task,qaSha,qaPr,...build}) => build);
}

export function createFeedHandler({ verify = verifyOwnerSession, cors = applyStrictCors, fetcher = fetch, now = () => Date.now() } = {}) {
  return async function handler(req,res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const origin = req.headers?.origin;
    const preview = process.env.VERCEL_URL;
    if (req.headers?.['sec-fetch-site'] === 'cross-site' || (origin && origin !== PROD_ORIGIN && !(preview && origin === 'https://' + preview))) {
      return res.status(403).json({ok:false,status:'CORS_FORBIDDEN'});
    }
    if (!cors(req, res, 'GET, OPTIONS').ok) return res.status(403).json({ok:false,status:'CORS_FORBIDDEN'});
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'GET') {
      res.setHeader('Allow','GET, OPTIONS');
      return res.status(405).json({ok:false,status:'METHOD_NOT_ALLOWED'});
    }
    const auth = await verify(req);
    if (!auth?.ok) return res.status(auth?.status || 503).json({ok:false,status:auth?.code || 'AUTH_UNAVAILABLE'});
    const {user,bearer,sbUrl,sbAnon} = auth;
    if (!user?.id || !bearer || !sbAnon || sbUrl?.replace(/\/$/,'') !== 'https://' + PROJECT_HOST) {
      return res.status(503).json({ok:false,status:'FEED_CONFIG_MISMATCH'});
    }
    const requested = String(req.query?.limit ?? '');
    const limit = /^\d{1,2}$/.test(requested) ? Math.max(1,Math.min(30,Number(requested))) : 15;
    const entries = Object.entries(SECTIONS).filter(([key]) => key!=='activityTrace' || req.query?.trace==='1');
    const sections = await Promise.all(entries.map(async ([key,[table,select,order,filters]]) => {
      const sectionLimit = key === 'activityTrace' ? 90 : key === 'worker' || key === 'dailyMarketResearch' ? 1 : limit;
      const params = new URLSearchParams({select,owner_id:'eq.' + user.id,order:order + '.desc',limit:String(sectionLimit),...filters});
      try {
        const r = await fetcher('https://' + PROJECT_HOST + '/rest/v1/' + table + '?' + params, {
          method:'GET',redirect:'error',cache:'no-store', signal:AbortSignal.timeout(7000),
          headers:{apikey:sbAnon,Authorization:'Bearer ' + bearer,Accept:'application/json'}
        });
        if (!r.ok) throw Error('READ_FAILED');
        const rows = await r.json();
        if (!Array.isArray(rows)) throw Error('INVALID_RESULT');
        return [key,{status:'OK',items:rows.slice(0,sectionLimit).map(row => normalizeFeedRow(key,row,user.id)).filter(Boolean)}];
      } catch {
        return [key,{status:'UNAVAILABLE',items:[]}];
      }
    }));
    const unavailable = sections.filter(([,v]) => v.status !== 'OK').length;
    const allFailed = unavailable === sections.length;
    const data = Object.fromEntries(sections);
    attachVerifiedReview(data);
    if (data.activityTrace) data.activityTrace.items = groupActivity(data.activityTrace.items);
    const observed = data.worker.items[0]?.at;
    if (data.worker.status === 'OK') {
      const age = observed ? now() - Date.parse(observed) : NaN;
      data.worker.freshness = !Number.isFinite(age) || age < -120000 ? 'UNKNOWN' : age > 45 * 60000 ? 'STALE' : 'RECENT';
    }
    return res.status(allFailed ? 503 : 200).json({
      ok:!allFailed, status:allFailed ? 'UNAVAILABLE' : unavailable ? 'PARTIAL' : 'OK',
      at:new Date(now()).toISOString(), limit, data
    });
  };
}

export default createFeedHandler();
