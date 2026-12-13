import test from 'node:test';
import assert from 'node:assert/strict';
import gate, { classifyRisk } from '../api/policy-gate.js';
import { telegramReplyArgs, telegramReplyHash } from '../lib/ujang/telegram-reply.js';

test('Telegram send requires a one-use Owner approval bound to the exact args', async (t) => {
  const owner = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
  process.env.SUPABASE_URL='https://lhqinxxgwsrduzdcxpox.supabase.co';
  process.env.SUPABASE_ANON_KEY='fixture';
  process.env.UJANG_OWNER_USER_ID=owner;
  process.env.UJANG_OWNER_EMAIL='fixture@example.test';
  const args=telegramReplyArgs({bot_id:'123456789',update_id:'42',reply:'Draf produk'});
  let consumes=0;
  t.mock.method(globalThis,'fetch',async (url,init={})=>{
    if (url.includes('/auth/v1/user')) return Response.json({id:owner,email:'fixture@example.test'});
    if (url.includes('ujang_settings')) return Response.json([{emergency_stopped:false}]);
    if (url.includes('ujang_connector_runtime_controls')) return Response.json([{master_stop:false}]);
    if (url.includes('ujang_approvals') && init.method==='PATCH') {
      consumes++;
      assert.equal(new URL(url).searchParams.get('payload_hash'),'eq.'+telegramReplyHash(args));
      return Response.json([]);
    }
    if (url.includes('ujang_approvals')) return Response.json([{status:'APPROVED',owner_id:owner,
      action_type:'telegram_send_reply',payload_hash:telegramReplyHash(args),expires_at:new Date(Date.now()+60000).toISOString()}]);
    assert.fail('Unexpected request: '+new URL(url).hostname);
  });
  const run = async (payload) => {
    const res={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;}};
    await gate({method:'POST',headers:{authorization:'Bearer fixture'},body:{action:'telegram_send_reply',...payload}},res);
    return res.body.status;
  };
  assert.equal(classifyRisk('telegram_send_reply').requireApproval,true);
  assert.equal(await run({args}),'WAITING_APPROVAL');
  assert.equal(await run({args:{...args,reply:'Perubahan'},approval_id:'fixture'}),'PAYLOAD_MISMATCH');
  assert.equal(consumes,0);
  assert.equal(await run({args,approval_id:'fixture'}),'APPROVAL_REPLAY');
  assert.equal(consumes,1);
});
