import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from '../lib/ujang/security.js';

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN', reason: 'Origin tidak diizinkan.' });
  if (req.method === 'OPTIONS') return res.status(200).end();

  const ghToken = (process.env.GITHUB_TOKEN || '').trim();
  if (!ghToken) {
    return res.status(200).json({
      ok: false,
      status: 'MISSING_CONFIG',
      reason: 'GITHUB_TOKEN belum diisi di Vercel Environment Variables.'
    });
  }

  // Verify Supabase Owner Session (UUID + Email) & Fail-Closed Master/Emergency STOP
  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const preBody = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})) : (req.query || {});
  if (['create_repo', 'upsert_file'].includes(String(preBody.action || ''))) {
    const stopCheck = await checkRuntimeStops({ sbUrl: auth.sbUrl, sbAnon: auth.sbAnon, bearer: auth.bearer, ownerId: auth.user.id });
    if (!stopCheck.ok) return res.status(stopCheck.status).json({ ok: false, status: stopCheck.code, reason: stopCheck.reason });
  }

  const body = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})) : (req.query || {});
  const action = String(body.action || 'status').trim();

  const ghHeaders = {
    'Authorization': `Bearer ${ghToken}`,
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'UjangCommandCenter/2.0',
    'X-GitHub-Api-Version': '2022-11-28'
  };

  try {
    if (action === 'status') {
      const r = await fetch('https://api.github.com/user', { headers: ghHeaders });
      const d = await r.json();
      if (!r.ok) return res.status(200).json({ ok: false, status: 'FAILED', reason: d.message || `HTTP ${r.status}` });
      return res.status(200).json({ ok: true, status: 'VERIFIED', login: d.login, name: d.name || d.login, public_repos: d.public_repos });
    }

    if (action === 'list_repos') {
      const r = await fetch('https://api.github.com/user/repos?sort=updated&per_page=20', { headers: ghHeaders });
      const d = await r.json();
      if (!r.ok) return res.status(200).json({ ok: false, status: 'FAILED', reason: d.message || `HTTP ${r.status}` });
      const repos = (Array.isArray(d) ? d : []).map(x => ({
        full_name: x.full_name, private: x.private, html_url: x.html_url, default_branch: x.default_branch, updated_at: x.updated_at
      }));
      return res.status(200).json({ ok: true, status: 'VERIFIED', count: repos.length, repos });
    }

    if (action === 'search_repos') {
      const q = String(body.query || '').trim();
      if (!q) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Query pencarian repo kosong.' });
      const r = await fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=8`, { headers: ghHeaders });
      const d = await r.json();
      if (!r.ok) return res.status(200).json({ ok: false, status: 'FAILED', reason: d.message || `HTTP ${r.status}` });
      const items = (d.items || []).map(x => ({
        full_name: x.full_name, description: x.description, stars: x.stargazers_count, html_url: x.html_url
      }));
      return res.status(200).json({ ok: true, status: 'VERIFIED', count: items.length, items });
    }

    if (action === 'read_file') {
      const repo = String(body.repo || '').trim();
      const path = String(body.path || '').trim();
      if (!repo || !path) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Parameter repo dan path wajib diisi.' });
      const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, { headers: ghHeaders });
      const d = await r.json();
      if (!r.ok) return res.status(200).json({ ok: false, status: 'FAILED', reason: d.message || `HTTP ${r.status}` });
      const content = d.content ? Buffer.from(d.content, 'base64').toString('utf8').slice(0, 12000) : '';
      return res.status(200).json({ ok: true, status: 'VERIFIED', path: d.path, sha: d.sha, content });
    }

    if (action === 'create_repo') {
      if (body.approved !== true) {
        return res.status(200).json({ ok: false, status: 'WAITING APPROVAL', reason: 'Pembuatan repo baru wajib persetujuan Owner (approved: true).' });
      }
      const name = String(body.name || '').trim();
      if (!name) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Nama repo wajib diisi.' });
      const r = await fetch('https://api.github.com/user/repos', {
        method: 'POST',
        headers: { ...ghHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          description: String(body.description || 'Created via UJANG Command Center'),
          private: body.private !== false,
          auto_init: true
        })
      });
      const d = await r.json();
      if (!r.ok) return res.status(200).json({ ok: false, status: 'FAILED', reason: d.message || `HTTP ${r.status}` });
      return res.status(200).json({ ok: true, status: 'VERIFIED', full_name: d.full_name, html_url: d.html_url });
    }

    if (action === 'upsert_file') {
      if (body.approved !== true) {
        return res.status(200).json({ ok: false, status: 'WAITING APPROVAL', reason: 'Push/ubah file ke GitHub wajib persetujuan Owner (approved: true).' });
      }
      const repo = String(body.repo || '').trim();
      const path = String(body.path || '').trim();
      const content = String(body.content || '');
      const message = String(body.message || `Update ${path} via UJANG`);
      if (!repo || !path) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Parameter repo dan path wajib diisi.' });

      let sha = undefined;
      try {
        const cur = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, { headers: ghHeaders });
        if (cur.ok) {
          const curJson = await cur.json();
          sha = curJson.sha;
        }
      } catch {}

      const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
        method: 'PUT',
        headers: { ...ghHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          content: Buffer.from(content, 'utf8').toString('base64'),
          ...(sha ? { sha } : {})
        })
      });
      const d = await r.json();
      if (!r.ok) return res.status(200).json({ ok: false, status: 'FAILED', reason: d.message || `HTTP ${r.status}` });
      return res.status(200).json({ ok: true, status: 'VERIFIED', path: d.content?.path, commit: d.commit?.sha });
    }

    return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Action GitHub tidak dikenal: ' + action });
  } catch (e) {
    return res.status(500).json({ ok: false, status: 'FAILED', reason: e.message || 'GitHub API error' });
  }
}
