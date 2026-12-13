import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { telegram } from '../cloudflare/telegram.mjs';
import { registerTelegram } from '../lib/ujang/telegram-registration.js';

const owner = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
const database = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const webhook = 'https://autonomous-ai-agent-system.dinamis-id-shop.workers.dev/api/telegram-webhook';
const secret = 'a'.repeat(64);
const digest = value => createHash('sha256').update(value).digest('hex');
const env = {SUPABASE_URL:database, SUPABASE_SERVICE_ROLE_KEY:'fixture-key', UJANG_OWNER_USER_ID:owner};

function inbound(supplied = secret) {
  return new Request(webhook, {method:'POST', headers:{'X-Telegram-Bot-Api-Secret-Token':supplied},
    body:JSON.stringify({update_id:12,message:{text:'/start'}})});
}

test('Vercel registers Telegram with a digest in the database and verifies the URL', async () => {
  const token = '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijk';
  let saved;
  let telegramSecret;
  let observed = '';
  const out = await registerTelegram({sbUrl:database, ownerId:owner, ownerHeaders:{Authorization:'Bearer fixture'},
    vaultKey:Buffer.alloc(32, 3), decrypt:() => token,
    fetcher:async (url, init) => {
      if (url.includes('ujang_secrets_vault')) {
        assert.equal(init.headers.Authorization, 'Bearer fixture');
        return Response.json([{}]);
      }
      if (url.includes('ujang_telegram_webhook_config')) {
        assert.equal(init.headers.Authorization, 'Bearer fixture');
        saved = JSON.parse(init.body);
        return new Response(null, {status:201});
      }
      assert.equal(new URL(url).origin, 'https://api.telegram.org');
      if (url.endsWith('/getMe')) return Response.json({ok:true,result:{id:123456789,is_bot:true}});
      if (url.endsWith('/getWebhookInfo')) return Response.json({ok:true,result:{url:observed}});
      const body = JSON.parse(init.body);
      assert.ok(saved, 'verifier must exist before webhook receives messages');
      telegramSecret = body.secret_token;
      observed = body.url;
      return Response.json({ok:true,result:true});
    }});
  assert.deepEqual(out, {http:200,body:{ok:true,status:'WEBHOOK_REGISTERED'}});
  assert.equal(observed, webhook);
  assert.equal(saved.secret_sha256, digest(telegramSecret));
  assert.equal(saved.bot_id, '123456789');
  assert.equal(JSON.stringify(saved).includes(telegramSecret), false);
});

test('Cloudflare only stores authenticated updates when both STOP gates are clear', async () => {
  let masterStop = false;
  let writes = 0;
  const fetcher = async (url, init) => {
    assert.equal(init.headers.apikey, 'fixture-key');
    assert.equal(init.headers.Authorization, undefined);
    if (url.includes('ujang_telegram_webhook_config'))
      return Response.json([{bot_id:'123456789', secret_sha256:digest(secret)}]);
    if (url.includes('ujang_settings')) return Response.json([{emergency_stopped:false}]);
    if (url.includes('ujang_connector_runtime_controls')) return Response.json([{master_stop:masterStop}]);
    assert.ok(url.includes('ujang_telegram_events'));
    const target = new URL(url);
    if (!target.pathname.endsWith('/')) {
      assert.equal(init.redirect, 'manual');
      return new Response(null, {status:308, headers:{Location:target.pathname + '/' + target.search}});
    }
    assert.equal(init.redirect, 'error');
    assert.equal(init.method, 'POST');
    assert.equal(target.searchParams.get('on_conflict'), 'owner_id,bot_id,update_id');
    assert.equal(JSON.parse(init.body).text, '/start');
    writes++;
    return Response.json([{update_id:12}]);
  };
  assert.equal((await telegram(inbound('b'.repeat(64)),env,fetcher)).status,401);
  assert.equal((await (await telegram(inbound(),env,fetcher)).json()).status,'STORED');
  masterStop = true;
  assert.equal((await telegram(inbound(),env,fetcher)).status,503);
  assert.equal(writes,1);
});

test('Cloudflare requests one welcome reply for a newly stored private /start', async () => {
  let stored = false;
  const fetcher = async (url) => {
    if (url.includes('ujang_telegram_webhook_config'))
      return Response.json([{bot_id:'123456789',secret_sha256:digest(secret)}]);
    if (url.includes('ujang_settings')) return Response.json([{emergency_stopped:false}]);
    if (url.includes('ujang_connector_runtime_controls')) return Response.json([{master_stop:false}]);
    assert.ok(url.includes('ujang_telegram_events'));
    const rows = stored ? [] : [{update_id:42}];
    stored = true;
    return Response.json(rows);
  };
  const request = (type) => new Request(webhook, {
    method:'POST',
    headers:{'X-Telegram-Bot-Api-Secret-Token':secret},
    body:JSON.stringify({update_id:42,message:{text:'/start',chat:{type,id:12345}}})
  });
  const first = await (await telegram(request('private'),env,fetcher)).json();
  assert.equal(first.method,'sendMessage');
  assert.equal(first.chat_id,12345);
  assert.equal((await (await telegram(request('private'),env,fetcher)).json()).status,'DUPLICATE');
  stored = false;
  assert.equal((await (await telegram(request('group'),env,fetcher)).json()).status,'STORED');
});
