export default async function handler(req, res) {
  const verifyToken = (process.env.WA_VERIFY_TOKEN || '').trim();

  // Meta Webhook Verification (GET)
  if (req.method === 'GET') {
    const mode = req.query?.['hub.mode'];
    const token = req.query?.['hub.verify_token'];
    const challenge = req.query?.['hub.challenge'];
    if (!verifyToken) {
      return res.status(503).json({ ok: false, status: 'MISSING_CONFIG', reason: 'WA_VERIFY_TOKEN belum diisi di Vercel.' });
    }
    if (mode === 'subscribe' && token === verifyToken) {
      return res.status(200).send(String(challenge || ''));
    }
    return res.status(403).json({ ok: false, status: 'FORBIDDEN' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });
  }

  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch {
    return res.status(400).json({ ok: false, status: 'BAD_REQUEST' });
  }

  const entry = body?.entry?.[0]?.changes?.[0]?.value;
  const msg = entry?.messages?.[0];
  if (!msg) {
    return res.status(200).json({ ok: true, status: 'IGNORED_NO_MESSAGE' });
  }

  const fromNumber = String(msg.from || '').slice(0, 30);
  const contactName = String(entry?.contacts?.[0]?.profile?.name || fromNumber || 'WhatsApp Lead').slice(0, 100);
  const textBody = String(msg?.text?.body || '[Non-text message]').slice(0, 500);

  // Record inbound lead to ujang_clients if server credentials configured; never auto-reply without explicit approval flag
  const sbUrl = String(process.env.SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const ownerUuid = (process.env.UJANG_OWNER_USER_ID || '').trim();

  let savedToCrm = false;
  if (serviceKey && ownerUuid) {
    try {
      const r = await fetch(`${sbUrl}/rest/v1/ujang_clients`, {
        method: 'POST',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner_id: ownerUuid,
          name: contactName,
          whatsapp: fromNumber,
          stage: 'LEAD'
        })
      });
      savedToCrm = r.ok;
    } catch {}
  }

  return res.status(200).json({
    ok: true,
    status: 'QUEUED_FOR_APPROVAL',
    from: fromNumber,
    contactName,
    preview: textBody,
    savedToCrm,
    autoReplySent: false // Outbound messages strictly require Owner approval policy
  });
}
