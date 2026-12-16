import queueLabResearch from '../lib/ujang/nxa-lab-queue.js';
import { applyStrictCors, verifyOwnerSession } from './_security.js';

const NXA_REPOS = new Map([
  ['saferaziq/autonomous-ai-agent-system', 'Saferaziq/autonomous-ai-agent-system'],
  ['saferaziq/ujang-cron-worker', 'Saferaziq/ujang-cron-worker']
]);
const API_ROOT = 'https://api.github.com';
const BLOCKED_SEGMENT = /(?:^|[._-])(?:kas|kasir|hrd|asnet|addr|adi[._-]+sanggoro|payroll|secrets?|credentials?)(?:$|[._-])/i;
const ROOT_FILES = new Set(['ujang.html', 'manifest-ujang.json', 'vercel.json', 'wrangler.toml']);
const READ_DIRS = ['api/', 'lib/ujang/', 'worker/', 'cloudflare/', 'tests/'];

function safePath(path) {
  const parts = path.split('/');
  const blocked = parts.some(part => !/^[a-z0-9_-][a-z0-9._-]*$/i.test(part) || BLOCKED_SEGMENT.test(part));
  if (blocked || !(ROOT_FILES.has(path) || READ_DIRS.some(dir => path.startsWith(dir)))) return null;
  if (!/\.(?:js|mjs|json|md|toml|html|sh)$/i.test(path)) return null;
  return parts.map(encodeURIComponent).join('/');
}

async function githubGet(path, token) {
  const response = await fetch(API_ROOT + path, {
    redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    }
  });
  if (!response.ok) throw new Error('GITHUB_HTTP_' + response.status);
  return response.json();
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  let body;
  try {
    body = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) : req.query;
  } catch {
    return res.status(400).json({ ok: false, status: 'BAD_REQUEST' });
  }
  body = body || {};
  const action = String(body.action || 'status').trim();

  if (action === 'queue_lab_research') return queueLabResearch(req, res, auth, body);

  if (['create_repo', 'create_branch', 'upsert_file', 'commit_files', 'create_pr'].includes(action)) {
    return res.status(403).json({ ok: false, status: 'WORKER_REQUIRED',
      reason: 'Jalankan permintaan tulis melalui aksi NXA yang dibatasi di GitHub Actions.' });
  }
  const token = String(process.env.GITHUB_TOKEN || '').trim();

  try {
    if (action === 'search_repos') {
      const query = String(body.query || '').trim();
      if (!query || query.length > 200 || BLOCKED_SEGMENT.test(query.replace(/\s/g, '-'))) {
        return res.status(400).json({ ok: false, status: 'QUERY_OUT_OF_SCOPE' });
      }
      const result = await githubGet('/search/repositories?q=' + encodeURIComponent(query + ' is:public') + '&per_page=8');
      const items = (Array.isArray(result.items) ? result.items : [])
        .filter(item => item.private === false && !item.full_name.split('/').some(part => BLOCKED_SEGMENT.test(part)) &&
          !BLOCKED_SEGMENT.test(String(item.description || '').replace(/\s+/g, '-')))
        .map(item => ({ full_name: item.full_name, description: item.description, stars: item.stargazers_count, html_url: item.html_url }));
      return res.status(200).json({ ok: true, status: 'VERIFIED', count: items.length, items });
    }

    if (!token) return res.status(503).json({ ok: false, status: 'MISSING_CONFIG' });
    if (action === 'status') {
      const account = await githubGet('/user', token);
      if (String(account.login).toLowerCase() !== 'saferaziq') {
        return res.status(403).json({ ok: false, status: 'GITHUB_OWNER_MISMATCH' });
      }
      return res.status(200).json({ ok: true, status: 'VERIFIED', login: account.login, name: account.name || account.login });
    }
    if (action === 'list_repos') {
      const repos = await Promise.all([...NXA_REPOS.values()].map(async name => {
        const repo = await githubGet('/repos/' + name, token);
        return { full_name: name, private: repo.private, html_url: 'https://github.com/' + name,
          default_branch: repo.default_branch, updated_at: repo.updated_at };
      }));
      return res.status(200).json({ ok: true, status: 'VERIFIED', count: repos.length, repos });
    }
    if (action === 'read_file') {
      const repo = NXA_REPOS.get(String(body.repo || '').trim().toLowerCase());
      const path = safePath(String(body.path || '').trim());
      if (!repo || !path) return res.status(403).json({ ok: false, status: 'REPOSITORY_OR_PATH_OUT_OF_SCOPE' });
      const file = await githubGet('/repos/' + repo + '/contents/' + path, token);
      if (file.type !== 'file' || file.encoding !== 'base64' || typeof file.content !== 'string') {
        return res.status(422).json({ ok: false, status: 'CONTENT_UNSUPPORTED' });
      }
      return res.status(200).json({ ok: true, status: 'VERIFIED', path: file.path, sha: file.sha,
        content: Buffer.from(file.content, 'base64').toString('utf8').slice(0, 12000) });
    }
    return res.status(400).json({ ok: false, status: 'UNKNOWN_ACTION' });
  } catch (error) {
    const reason = /^GITHUB_HTTP_[0-9]{3}$/.test(error.message) ? error.message : 'GITHUB_REQUEST_UNAVAILABLE';
    return res.status(502).json({ ok: false, status: 'FAILED', reason });
  }
}
