const PROD = 'https://autonomous-ai-agent-system.vercel.app';
const DB = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const OWNER_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const RUN = /^[0-9]{1,24}$/;
const stopKinds = new Set(['MASTER_STOP','EMERGENCY_STOP']);
const DAY = 86400000;
const WIB = 7 * 3600000;
const dailyLimit = 40;

function wibPeriod(ms) {
  const start = Math.floor((ms + WIB) / DAY) * DAY - WIB;
  return { start: new Date(start).toISOString(), reset_at: new Date(start + DAY).toISOString() };
}

function projectStop(row) {
  if (!stopKinds.has(row?.event_type) || typeof row.created_at !== 'string' ||
      !Number.isFinite(Date.parse(row.created_at)) || typeof row.detail !== 'string' || row.detail.length > 2000) return null;
  let d;
  try { d = JSON.parse(row.detail); } catch { return null; }
  const runId = d?.run_id;
  if (d?.schema !== 'nxa-stop-v1' || typeof runId !== 'string' || !RUN.test(runId) || !['STARTUP','EXECUTION_GUARD'].includes(d.phase) ||
      d.blocked_before_next_action !== true || d.gemini_calls_after_block !== 0) return null;
  return { event: row.event_type, at: row.created_at, run_id: runId, phase: d.phase,
    before_first_claim: d.phase === 'STARTUP' && d.blocked_before_first_claim === true };
}

function createGovernanceFeed({ verify, request = fetch, now = Date.now }) {
  return async (req, res) => {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Vary','Origin, Authorization');
    const origin = req.headers?.origin;
    if (origin && origin !== PROD) return res.status(403).json({ok:false,reason:'ORIGIN_REJECTED'});
    if (origin === PROD) res.setHeader('Access-Control-Allow-Origin',PROD);
    res.setHeader('Allow','GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Authorization');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'GET') return res.status(405).json({ok:false,reason:'METHOD_REJECTED'});
    try {
      const s = await verify(req);
      if (!s?.ok) return res.status(s?.status === 403 ? 403 : 401).json({ok:false,reason:'OWNER_REQUIRED'});
      const owner = s.user?.id;
      if (!OWNER_ID.test(owner || '') || new URL(s.sbUrl).origin !== DB || !s.sbAnon || !s.bearer) throw Error('scope');
      const at = now();
      const day = wibPeriod(at);
      const signal = AbortSignal.timeout(5500);
      async function read(table, params, count = false) {
        const url = new URL('/rest/v1/' + table,DB);
        url.search = new URLSearchParams(params);
        url.searchParams.set('owner_id','eq.' + owner);
        const headers = {apikey:s.sbAnon,Authorization:'Bearer ' + s.bearer};
        if (count) headers.Prefer = 'count=exact';
        const r = await request(url,{method:count?'HEAD':'GET',headers,redirect:'error',cache:'no-store',signal});
        if (!r.ok) throw Error('read');
        if (count) {
          const m = /^(?:\d+-\d+|\*)\/(\d+)$/.exec(r.headers.get('content-range') || '');
          if (!m || !Number.isSafeInteger(Number(m[1]))) throw Error('count');
          return Number(m[1]);
        }
        const rows = await r.json();
        if (!Array.isArray(rows)) throw Error('rows');
        return rows;
      }
      async function flag(table, field, updated) {
        const rows = await read(table,{select:field+','+updated,limit:'2'});
        if (rows.length !== 1 || typeof rows[0][field] !== 'boolean') throw Error('flag');
        const v = rows[0][updated];
        return {active:rows[0][field],updated_at:typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null};
      }
      const parts = await Promise.allSettled([
        read('ujang_provider_usage',[
          ['select','id'],['provider','eq.nxa_gemini_free_slot'],['created_at','gte.'+day.start],['created_at','lt.'+day.reset_at],['limit','1']
        ],true),
        flag('ujang_connector_runtime_controls','master_stop','changed_at'),
        flag('ujang_settings','emergency_stopped','updated_at'),
        read('ujang_audit_logs',{select:'event_type,created_at,detail',actor:'eq.NXA_RUNTIME_SAFETY',status:'eq.RECORDED',
          event_type:'in.(MASTER_STOP,EMERGENCY_STOP)',order:'created_at.desc,id.desc',limit:'12'}).then(r=>{
          const items = r.map(projectStop);
          if (items.some(x=>x===null)) throw Error('audit shape');
          return items;
        })
      ]);
      const value = i => parts[i].status === 'fulfilled' ? parts[i].value : null;
      const reserved = value(0);
      return res.status(200).json({
        ok:true,status:parts.some(p=>p.status==='rejected')?'PARTIAL':'OK',at:new Date(at).toISOString(),
        data:{quota:reserved===null?null:{reserved,remaining:Math.max(0,dailyLimit-reserved),reset_at:day.reset_at},
          master:value(1),emergency:value(2),stop_audit:value(3)}
      });
    } catch {
      return res.status(503).json({ok:false,reason:'GOVERNANCE_DATA_UNAVAILABLE'});
    }
  };
}
module.exports = { createGovernanceFeed, projectStop, wibPeriod };
