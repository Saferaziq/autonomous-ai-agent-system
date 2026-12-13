import { createHash, createHmac } from 'node:crypto';

const database = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const webhook = 'https://autonomous-ai-agent-system.dinamis-id-shop.workers.dev/api/telegram-webhook';

export async function registerTelegram({sbUrl, ownerId, ownerHeaders, serviceKey, vaultKey, decrypt, fetcher = fetch}) {
  const status = (http, code) => ({http, body:{ok:http === 200, status:code}});
  if (sbUrl.replace(/\/$/, '') !== database || !serviceKey || !vaultKey)
    return status(503, 'TELEGRAM_CONFIG_REQUIRED');
  const request = (url, options) =>
    fetcher(url, {...options, redirect:'error', signal:AbortSignal.timeout(8000)});
  const ownerFilter = 'owner_id=eq.' + encodeURIComponent(ownerId);
  let phase = 'VAULT_READ';
  try {
    const vault = await request(database + '/rest/v1/ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&' +
      ownerFilter + '&secret_key=eq.TELEGRAM_BOT_TOKEN', {headers:ownerHeaders});
    if (!vault.ok) return status(502, 'TELEGRAM_VAULT_READ_FAILED');
    const [row] = await vault.json();
    if (!row) return status(503, 'TELEGRAM_TOKEN_REQUIRED');
    phase = 'VAULT_DECRYPT';
    const token = decrypt(row);
    if (!/^\d{5,16}:[A-Za-z0-9_-]{25,100}$/.test(token))
      return status(503, 'TELEGRAM_VAULT_DECRYPT_FAILED');

    const telegram = async (method, data) => {
      phase = method.toUpperCase();
      const response = await request('https://api.telegram.org/bot' + token + '/' + method, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data ?? {})
      });
      const payload = await response.json();
      if (!response.ok || payload.ok !== true) throw new Error('Telegram rejected the request');
      return payload.result;
    };
    const account = await telegram('getMe');
    if (account?.is_bot !== true || String(account.id) !== token.split(':')[0])
      return status(502, 'TELEGRAM_BOT_IDENTITY_FAILED');
    const prior = await telegram('getWebhookInfo');
    if (prior.url && prior.url !== webhook) return status(409, 'OTHER_WEBHOOK_ACTIVE');

    const secret = createHmac('sha256', vaultKey)
      .update('ujang:telegram:webhook:v1:' + ownerId + ':' + token).digest('hex');
    phase = 'WEBHOOK_VERIFIER';
    const state = await request(database + '/rest/v1/ujang_telegram_webhook_config?on_conflict=owner_id', {
      method:'POST',
      headers:{apikey:serviceKey, 'Content-Type':'application/json', Prefer:'resolution=merge-duplicates,return=minimal'},
      body:JSON.stringify({owner_id:ownerId, bot_id:String(account.id),
        secret_sha256:createHash('sha256').update(secret).digest('hex')})
    });
    if (!state.ok) return status(502, 'TELEGRAM_WEBHOOK_VERIFIER_FAILED');

    await telegram('setWebhook', {url:webhook, secret_token:secret, allowed_updates:['message']});
    const verified = await telegram('getWebhookInfo');
    return verified.url === webhook ? status(200, 'WEBHOOK_REGISTERED') : status(502, 'VERIFICATION_FAILED');
  } catch {
    return status(502, 'TELEGRAM_' + phase + '_FAILED');
  }
}
