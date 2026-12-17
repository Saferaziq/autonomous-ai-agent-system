import crypto from 'node:crypto';
import { normalizeProviderError } from '../lib/ujang/provider-error.js';
import {
  applyStrictCors,
  verifyOwnerSession,
  checkRuntimeStops
} from '../lib/ujang/security.js';

const OWNER_REPO = String(process.env.UJANG_GITHUB_REPO || 'Saferaziq/autonomous-ai-agent-system').trim();
const BRANCH_PREFIX = 'ujang/';
const DRAFT_PATH_PREFIX = 'docs/ujang-drafts/';
const MAX_FILE_BYTES = 256 * 1024;

function send(res, status, body) {
  return res.status(status).json(body);
}

function parseBody(req) {
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  return req.body || {};
}

function sha256(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function githubHeaders() {
  return {
    Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'UJANG-Platform-Adapter'
  };
}

async function providerJson(url, options = {}, provider = 'External provider') {
  const r = await fetch(url, options);
  const raw = await r.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!r.ok) {
    const message = typeof data === 'string' ? data : data?.message || data?.error?.message || `HTTP ${r.status}`;
    const e = new Error(message);
    e.status = r.status;
    e.providerDiagnostic = normalizeProviderError(provider, r.status, data);
    throw e;
  }
  return data;
}

async function audit(sbUrl, sbAnon, bearer, ownerId, eventType, detail, status) {
  await fetch(`${sbUrl}/rest/v1/ujang_audit_logs`, {
    method: 'POST',
    headers: {
      apikey: sbAnon,
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({
      owner_id: ownerId,
      actor: 'PLATFORM_ADAPTER',
      event_type: eventType,
      detail: String(detail || '').slice(0, 1000),
      status
    })
  }).catch(() => {});
}

async function requestApproval({ sbUrl, sbAnon, bearer, ownerId, action, args }) {
  const payloadHash = sha256({ action, args });
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const r = await fetch(`${sbUrl}/rest/v1/ujang_approvals`, {
    method: 'POST',
    headers: {
      apikey: sbAnon,
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    },
    body: JSON.stringify({
      owner_id: ownerId,
      requester: 'UJANG_PLATFORM_ADAPTER',
      action_summary: `Approve ${action}: ${JSON.stringify(args).slice(0, 700)}`,
      risk_level: 'HIGH',
      status: 'WAITING APPROVAL',
      action_type: 'PLATFORM_WRITE',
      payload_hash: payloadHash,
      expires_at: expiresAt
    })
  });
  const rows = await r.json().catch(() => []);
  if (!r.ok) throw new Error(rows?.message || 'Gagal membuat approval record');
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row?.id) throw new Error('Approval record tidak mengembalikan ID');
  return { approval_id: row.id, payload_hash: payloadHash, expires_at: expiresAt };
}

async function consumeApproval({ sbUrl, sbAnon, bearer, ownerId, approvalId, payloadHash }) {
  if (!approvalId) return false;
  const find = await fetch(
    `${sbUrl}/rest/v1/ujang_approvals?id=eq.${encodeURIComponent(approvalId)}&owner_id=eq.${encodeURIComponent(ownerId)}&status=eq.APPROVED&action_type=eq.PLATFORM_WRITE&select=id,payload_hash,expires_at&limit=1`,
    { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
  );
  const rows = await find.json().catch(() => []);
  if (!find.ok || !Array.isArray(rows) || rows.length !== 1) return false;
  const row = rows[0];
  const expiry = row.expires_at ? Date.parse(row.expires_at) : 0;
  const a = String(row.payload_hash || '');
  const b = String(payloadHash || '');
  if (a.length !== 64 || b.length !== 64 || !crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))) return false;
  if (!expiry || Date.now() > expiry) return false;

  const consume = await fetch(
    `${sbUrl}/rest/v1/ujang_approvals?id=eq.${encodeURIComponent(approvalId)}&owner_id=eq.${encodeURIComponent(ownerId)}&status=eq.APPROVED&action_type=eq.PLATFORM_WRITE&payload_hash=eq.${encodeURIComponent(payloadHash)}`,
    {
      method: 'PATCH',
      headers: {
        apikey: sbAnon,
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      },
      body: JSON.stringify({ action_type: 'CONSUMED' })
    }
  );
  const consumed = await consume.json().catch(() => []);
  return consume.ok && Array.isArray(consumed) && consumed.length === 1;
}

function safeBranch(branch) {
  return typeof branch === 'string' &&
    branch.startsWith(BRANCH_PREFIX) &&
    branch.length <= 120 &&
    !branch.includes('..') &&
    !branch.endsWith('/') &&
    !/[\\s~^:?*\[\\]\\\\]/.test(branch);
}

function safeDraftPath(path) {
  return typeof path === 'string' && path.length <= 200 &&
    /^docs\/ujang-drafts\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.md$/.test(path);
}

function isolatedPlan(args) {
  if (!args || Array.isArray(args) || Object.keys(args).length!==3 ||
      !['chat_smoke','connector_fixture','worker_fixture'].includes(args.suite) ||
      args.environment!=='development_isolated' || typeof args.revision!=='string' || !/^[a-f0-9]{40}$/.test(args.revision)) return null;
  return {environment:args.environment,suite:args.suite,revision:args.revision};
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return send(res, 403, { ok: false, status: 'CORS_FORBIDDEN' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { ok: false, status: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return send(res, auth.status, { ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;

  const stops = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id });
  if (!stops.ok) return send(res, stops.status, { ok: false, status: stops.code, reason: stops.reason });

  let body = {};
  try { body = req.method === 'POST' ? parseBody(req) : (req.query || {}); }
  catch { return send(res, 400, { ok: false, status: 'BAD_REQUEST', reason: 'JSON tidak valid' }); }

  const action = String(body.action || 'status');
  const githubReady = Boolean(process.env.GITHUB_TOKEN);
  const vercelReady = Boolean(process.env.VERCEL_TOKEN);
  const cloudflareReady = Boolean(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID);
  const supabaseAdminReady = Boolean(process.env.SUPABASE_ACCESS_TOKEN && process.env.SUPABASE_PROJECT_REF);

  try {
    if (action === 'status') {
      const [settings, controls] = await Promise.all([
        providerJson(`${sbUrl}/rest/v1/ujang_settings?select=owner_id,emergency_stopped,ai_provider,ai_model,monthly_budget_usd&owner_id=eq.${encodeURIComponent(user.id)}&limit=1`, {
          headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` }
        }),
        providerJson(`${sbUrl}/rest/v1/ujang_connector_runtime_controls?select=owner_id,master_stop,stop_reason&owner_id=eq.${encodeURIComponent(user.id)}&limit=1`, {
          headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` }
        })
      ]);
      return send(res, 200, {
        ok: true,
        status: 'VERIFIED',
        owner_id: user.id,
        safety: { emergency_stop: settings?.[0]?.emergency_stopped, master_stop: controls?.[0]?.master_stop },
        integrations: {
          supabase: { session: 'CONNECTED', management_api: supabaseAdminReady ? 'CONFIGURED' : 'MISSING_CREDENTIALS' },
          github: githubReady ? 'CONFIGURED' : 'MISSING_CREDENTIALS',
          vercel: vercelReady ? 'CONFIGURED' : 'MISSING_CREDENTIALS',
          cloudflare: cloudflareReady ? 'CONFIGURED' : 'MISSING_CREDENTIALS'
        },
        policy: { writes_require_approval: true, github_writes_limited_to: OWNER_REPO, allowed_branch_prefix: BRANCH_PREFIX, allowed_draft_path_prefix: DRAFT_PATH_PREFIX, production_deploy_enabled: false }
      });
    }

    if (action === 'request_approval') {
      if (req.method !== 'POST') return send(res, 405, { ok: false, status: 'METHOD_NOT_ALLOWED' });
      const requestedAction = String(body.requested_action || '');
      let args = body.args && typeof body.args === 'object' ? body.args : {};
      if (!['github_write_file', 'vercel_preview_deploy', 'ujang_isolated_validation'].includes(requestedAction)) {
        return send(res, 403, { ok: false, status: 'ACTION_NOT_APPROVABLE' });
      }
      if (requestedAction === 'github_write_file' &&
          (!safeDraftPath(args.path) || !safeBranch(args.branch) || args.repo !== OWNER_REPO)) {
        return send(res, 403, { ok: false, status: 'PROTECTED_REPO_TARGET' });
      }
      if (requestedAction === 'ujang_isolated_validation') {
        args=isolatedPlan(args);
        if(!args)return send(res,400,{ok:false,status:'INVALID_ISOLATED_TEST_PLAN'});
      }
      const approval = await requestApproval({ sbUrl, sbAnon, bearer, ownerId: user.id, action: requestedAction, args });
      await audit(sbUrl, sbAnon, bearer, user.id, 'PLATFORM_APPROVAL_REQUESTED', requestedAction, 'WAITING APPROVAL');
      return send(res, 201, { ok: true, status: 'WAITING APPROVAL', requested_action: requestedAction, ...approval });
    }

    if (action === 'authorize_isolated_validation') {
      if (req.method!=='POST') return send(res,405,{ok:false,status:'METHOD_NOT_ALLOWED'});
      const args=isolatedPlan(body.args);
      if(!args)return send(res,400,{ok:false,status:'INVALID_ISOLATED_TEST_PLAN'});
      const payloadHash=sha256({action:'ujang_isolated_validation',args});
      const ownerId=user.id;
      if(!await consumeApproval({sbUrl,sbAnon,bearer,ownerId,approvalId:String(body.approval_id||''),payloadHash})){
        return send(res,403,{ok:false,status:'WAITING_APPROVAL_OR_PAYLOAD_MISMATCH'});
      }
      await audit(sbUrl,sbAnon,bearer,ownerId,'ISOLATED_TEST_AUTHORIZED',args.suite+' @ '+args.revision,'AUTHORIZED_NOT_RUN');
      return send(res,200,{ok:true,status:'AUTHORIZED_NOT_RUN',plan:args,execution_started:false,deploy_allowed:false});
    }

    if (action === 'github_list_repos') {
      if (!githubReady) return send(res, 503, { ok: false, status: 'MISSING_CONFIG', missing: ['GITHUB_TOKEN'] });
      const repos = await providerJson('https://api.github.com/user/repos?sort=updated&per_page=50', { headers: githubHeaders() });
      return send(res, 200, { ok: true, status: 'VERIFIED', repositories: repos.map(x => ({ full_name: x.full_name, private: x.private, default_branch: x.default_branch, html_url: x.html_url })) });
    }

    if (action === 'github_read_file') {
      if (!githubReady) return send(res, 503, { ok: false, status: 'MISSING_CONFIG', missing: ['GITHUB_TOKEN'] });
      const repo = String(body.repo || OWNER_REPO);
      const path = String(body.path || '');
      if (repo !== OWNER_REPO || !path || path.startsWith('/') || path.split('/').includes('..')) return send(res, 400, { ok: false, status: 'INVALID_TARGET' });
      const branch = String(body.branch || 'main');
      const data = await providerJson(`https://api.github.com/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`, { headers: githubHeaders() });
      if (data.size > MAX_FILE_BYTES) return send(res, 413, { ok: false, status: 'FILE_TOO_LARGE' });
      return send(res, 200, { ok: true, status: 'VERIFIED', path: data.path, sha: data.sha, content: data.encoding === 'base64' ? Buffer.from(data.content || '', 'base64').toString('utf8') : data.content });
    }

    if (action === 'github_write_file') {
      if (req.method !== 'POST') return send(res, 405, { ok: false, status: 'METHOD_NOT_ALLOWED' });
      if (!githubReady) return send(res, 503, { ok: false, status: 'MISSING_CONFIG', missing: ['GITHUB_TOKEN'] });
      const repo = String(body.repo || OWNER_REPO);
      const path = String(body.path || '');
      const branch = String(body.branch || '');
      const content = String(body.content || '');
      if (repo !== OWNER_REPO || !safeBranch(branch) || !safeDraftPath(path)) {
        return send(res, 403, { ok: false, status: 'PROTECTED_REPO_TARGET' });
      }
      if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
        return send(res, 400, { ok: false, status: 'INVALID_TARGET_OR_CONTENT' });
      }
      const args = { repo, path, branch, content, message: String(body.message || `UJANG update ${path}`) };
      const payloadHash = sha256({ action: 'github_write_file', args });
      const consumed = await consumeApproval({ sbUrl, sbAnon, bearer, ownerId: user.id, approvalId: String(body.approval_id || ''), payloadHash });
      if (!consumed) return send(res, 403, { ok: false, status: 'WAITING_APPROVAL_OR_PAYLOAD_MISMATCH' });

      const apiPath = path.split('/').map(encodeURIComponent).join('/');
      const current = await fetch(`https://api.github.com/repos/${repo}/contents/${apiPath}?ref=${encodeURIComponent(branch)}`, { headers: githubHeaders() });
      let currentSha;
      if (current.ok) currentSha = (await current.json()).sha;
      else if (current.status !== 404) throw new Error(`GITHUB_READ_BEFORE_WRITE_HTTP_${current.status}`);
      const saved = await providerJson(`https://api.github.com/repos/${repo}/contents/${apiPath}`, {
        method: 'PUT',
        headers: { ...githubHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: args.message,
          content: Buffer.from(content, 'utf8').toString('base64'),
          branch,
          ...(currentSha ? { sha: currentSha } : {})
        })
      });
      await audit(sbUrl, sbAnon, bearer, user.id, 'PLATFORM_GITHUB_FILE_WRITE', `${repo}/${path}@${branch} commit=${saved.commit?.sha || 'unknown'}`, 'EXECUTED');
      return send(res, 200, { ok: true, status: 'EXECUTED', repository: repo, path, branch, commit_sha: saved.commit?.sha, content_sha: saved.content?.sha, note: 'File ditulis pada branch ujang/*; belum merge atau deploy.' });
    }

    if (action === 'vercel_list_deployments') {
      const missing = ['VERCEL_TOKEN', 'VERCEL_PROJECT_ID'].filter(k => !process.env[k]);
      if (missing.length) return send(res, 503, { ok: false, status: 'MISSING_CONFIG', missing });
      const project = String(body.project || 'autonomous-ai-agent-system');
      if (project !== 'autonomous-ai-agent-system') return send(res, 403, { ok: false, status: 'PROJECT_NOT_ALLOWED' });
      const data = await providerJson(`https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(process.env.VERCEL_PROJECT_ID || '')}&limit=10&teamId=${encodeURIComponent(process.env.VERCEL_TEAM_ID || '')}`, {
        headers: { Authorization: `Bearer ${process.env.VERCEL_TOKEN}` }
      });
      return send(res, 200, { ok: true, status: 'VERIFIED', deployments: (data.deployments || []).map(d => ({ uid: d.uid, url: d.url, state: d.state, target: d.target, created: d.created, meta: { branch: d.meta?.githubCommitRef, commit: d.meta?.githubCommitSha } })) });
    }

    if (action === 'vercel_preview_deploy') {
      const missing = ['VERCEL_TOKEN', 'VERCEL_PROJECT_ID'].filter(k => !process.env[k]);
      if (missing.length) return send(res, 503, { ok: false, status: 'MISSING_CONFIG', missing });
      const branch = String(body.branch || '');
      const sha = String(body.sha || '');
      if (!safeBranch(branch) || !/^[a-f0-9]{40}$/i.test(sha)) return send(res, 400, { ok: false, status: 'INVALID_GIT_TARGET' });
      const args = { branch, sha };
      const payloadHash = sha256({ action: 'vercel_preview_deploy', args });
      const consumed = await consumeApproval({ sbUrl, sbAnon, bearer, ownerId: user.id, approvalId: String(body.approval_id || ''), payloadHash });
      if (!consumed) return send(res, 403, { ok: false, status: 'WAITING_APPROVAL_OR_PAYLOAD_MISMATCH' });
      const query = process.env.VERCEL_TEAM_ID ? `?teamId=${encodeURIComponent(process.env.VERCEL_TEAM_ID)}` : '';
      const deployment = await providerJson(`https://api.vercel.com/v13/deployments${query}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.VERCEL_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'autonomous-ai-agent-system',
          project: process.env.VERCEL_PROJECT_ID,
          target: 'preview',
          gitSource: { type: 'github', org: 'Saferaziq', repo: 'autonomous-ai-agent-system', ref: branch, sha }
        })
      });
      await audit(sbUrl, sbAnon, bearer, user.id, 'PLATFORM_VERCEL_PREVIEW_DEPLOY', `branch=${branch} sha=${sha} deployment=${deployment.id || deployment.url}`, 'EXECUTED');
      return send(res, 202, { ok: true, status: 'EXECUTED', target: 'preview', deployment_id: deployment.id, url: deployment.url ? `https://${deployment.url}` : undefined, branch, sha, note: 'Preview only; production promotion is disabled.' });
    }

    if (action === 'cloudflare_list_workers') {
      if (!cloudflareReady) return send(res, 503, { ok: false, status: 'MISSING_CONFIG', missing: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'] });
      const accountId = process.env.CLOUDFLARE_ACCOUNT_ID.trim();
      if (!/^[a-f0-9]{32}$/i.test(accountId)) return send(res, 503, {ok:false,status:'INVALID_CLOUDFLARE_ACCOUNT_ID'});
      const data = await providerJson(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/workers`, {
        headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN.trim()}` }
      }, 'Cloudflare');
      if (data?.success !== true || !Array.isArray(data.result)) return send(res, 502,{ok:false,status:'CLOUDFLARE_INVALID_RESPONSE'});
      const workers = data.result.filter(worker => worker.name === 'autonomous-ai-agent-system')
        .map(({id, name, modified_on}) => ({id: name, worker_id: id, modified_on}));
      return send(res, workers.length ? 200 : 404, {ok:workers.length>0,status:workers.length?'VERIFIED':'UJANG_WORKER_NOT_VISIBLE',workers});
    }

    if (action === 'supabase_owner_health') {
      const rows = await providerJson(`${sbUrl}/rest/v1/ujang_settings?select=owner_id,emergency_stopped&owner_id=eq.${encodeURIComponent(user.id)}&limit=1`, {
        headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` }
      });
      return send(res, 200, { ok: true, status: 'VERIFIED', owner_settings_visible: Array.isArray(rows) && rows.length === 1, tables: 'Use Supabase Management API for schema introspection; no schema writes exposed here.' });
    }

    return send(res, 400, { ok: false, status: 'UNKNOWN_ACTION', action });
  } catch (error) {
    await audit(sbUrl, sbAnon, bearer, user.id, 'PLATFORM_ADAPTER_ERROR', `${action}: ${error.message}`, 'FAILED');
    return send(res, error.status || 502, {
      ok: false, status: 'FAILED', action, reason: error.message,
      ...(error.providerDiagnostic ? { provider_diagnostic: error.providerDiagnostic } : {})
    });
  }
}
