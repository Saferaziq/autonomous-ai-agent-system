import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { authenticate, adminFetch } from './auth.js';

const ORIGIN = 'https://autonomous-ai-agent-system.vercel.app';
const SUPABASE = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const CHANNELS = new Set(['direct','website','instagram','tiktok','telegram','email']);
const NEXT = new Map([['REQUESTED','QUALIFIED'],['QUALIFIED','DEMO'],['DEMO','SOLD']]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const CAPTURE_CODES = new Map([['ACCEPTED',202],['RATE_LIMITED',429],['PAUSED',503],['INVALID',400]]);
const reply = (res,http,status) => res.status(http).json({ok:http<300,status});

export function createKasirDemoRoute({ env=process.env, request=fetch, auth=authenticate, ownerDb=adminFetch }={}) {
  return async function kasirDemoRoute(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    if (req.method !== 'POST') {
      res.setHeader('Allow','POST');
      return reply(res,405,'METHOD_NOT_ALLOWED');
    }
    const headers = req.headers || {};
    if (headers.origin !== ORIGIN || headers['sec-fetch-site'] === 'cross-site')
      return reply(res,403,'ORIGIN_REJECTED');
    if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type'] || '') || Number(headers['content-length']) > 2048)
      return reply(res,400,'INVALID');
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        typeof body.visit_id !== 'string' || !UUID.test(body.visit_id))
      return reply(res,400,'INVALID');
    const visit = body.visit_id.toLowerCase();

    if (body.action === 'advance') {
      const next = NEXT.get(body.stage);
      if (!next) return reply(res,400,'INVALID');
      const session = await auth(req,{signal:AbortSignal.timeout(6500)});
      if (!session.ok) return reply(res,session.status || 403,'OWNER_OR_STOP');
      const params = new URLSearchParams({owner_id:'eq.'+session.user.id, visit_id:'eq.'+visit, stage:'eq.'+body.stage, select:'visit_id,stage'});
      try {
        const rows = await ownerDb(session.config,'ujang_kasir_demo_pilot?'+params,{
          method:'PATCH',body:{stage:next},prefer:'return=representation',signal:AbortSignal.timeout(5000)
        });
        return rows?.length === 1 && rows[0]?.visit_id === visit && rows[0]?.stage === next
          ? reply(res,200,'SAVED') : reply(res,409,'STAGE_CHANGED');
      } catch { return reply(res,503,'UNAVAILABLE'); }
    }

    if (!['click','request'].includes(body.action) || !CHANNELS.has(body.channel)) return reply(res,400,'INVALID');
    let email = null;
    let business = null;
    if (body.action === 'request') {
      if (body.consent !== true || typeof body.email !== 'string' || body.email.length > 254 ||
          typeof body.business !== 'string' || body.business.length > 100 ||
          /[\u0000-\u001f\u007f]/.test(body.email + body.business))
        return reply(res,400,'INVALID');
      email = body.email.trim().toLowerCase();
      business = body.business.trim();
      if (!EMAIL.test(email) || business.length < 2) return reply(res,400,'INVALID');
    }

    const secret = env.CRON_SECRET || '';
    const sbUrl = (env.SUPABASE_URL || '').replace(/\/$/,'');
    const anon = env.SUPABASE_ANON_KEY;
    const ip = headers['x-vercel-forwarded-for'];
    if (!/^[0-9a-f]{64}$/.test(secret) || sbUrl !== SUPABASE || !anon || typeof ip !== 'string' || !isIP(ip))
      return reply(res,503,'UNAVAILABLE');
    const day = new Date().toISOString().slice(0,10);
    const key = createHmac('sha256',secret).update('kasir-demo:'+day+':'+ip).digest('hex');
    try {
      const answer = await request(sbUrl+'/rest/v1/rpc/nxa_kasir_demo_capture',{
        method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000),
        headers:{apikey:anon,Authorization:'Bearer '+anon,'Content-Type':'application/json'},
        body:JSON.stringify({p_secret:secret,p_visit:visit,p_channel:body.channel,p_rate_key:key,p_email:email,p_business:business})
      });
      const result = await answer.json();
      const http = answer.ok && CAPTURE_CODES.get(result);
      return http ? reply(res,http,result) : reply(res,503,'UNAVAILABLE');
    } catch { return reply(res,503,'UNAVAILABLE'); }
  };
}

export default createKasirDemoRoute();
