import { searchPublicSources, findIspCandidates } from '../lib/ujang/search-sources.js';
import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from '../lib/ujang/security.js';

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN', reason: 'Origin tidak diizinkan.' });
  if (req.method === 'OPTIONS') return res.status(200).end();

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });

  if (!['GET','POST'].includes(req.method)) return res.status(405).json({ok:false,status:'METHOD_NOT_ALLOWED'});
  const guard = await checkRuntimeStops({...auth,ownerId:auth.user.id});
  if (!guard.ok) return res.status(guard.status).json({ok:false,status:guard.code,reason:guard.reason});
  const q = String(req.query?.q || req.body?.q || '').trim();
  if (!q || q.length > 500 || /(?:sb_secret_|github_pat_|gh[pousr]_|sk-)[\w-]{12,}|(?:access[_ -]?token|client[_ -]?secret)\s*[:=]|eyJ[\w-]+\.[\w-]+\.[\w-]+/i.test(q) || /bearer\s|api[_ -]?key\s*[:=]|password\s*[:=]|\d{7,12}:[\w-]{30,}/i.test(q)) return res.status(400).json({ok:false,status:'INVALID_QUERY'});
  if (req.query?.mode === 'isp_candidates') {
    const region=q==='Indonesia'?'':q;
    if(region.length>80||!/^[-\p{L}\s]*$/u.test(region))return res.status(400).json({ok:false,status:'INVALID_REGION'});
    return res.status(200).json(await findIspCandidates(region));
  }
  return res.status(200).json(await searchPublicSources(q));
}
