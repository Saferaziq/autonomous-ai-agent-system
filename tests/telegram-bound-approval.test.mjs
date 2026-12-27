import test from 'node:test';
import assert from 'node:assert/strict';
import gate from '../api/policy-gate.js';

test('Telegram bot send and draft tools are retired even for Owner', async (t) => {
  const id='fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
  process.env.SUPABASE_URL='https://lhqinxxgwsrduzdcxpox.supabase.co';
  process.env.SUPABASE_ANON_KEY='fixture';
  process.env.UJANG_OWNER_USER_ID=id;
  process.env.UJANG_OWNER_EMAIL='owner@example.test';
  t.mock.method(globalThis,'fetch',async url=>{
    assert.match(url,/\/auth\/v1\/user$/);
    return Response.json({id,email:'owner@example.test'});
  });
  for (const action of ['telegram_prepare_reply','telegram_send_reply']) {
    const res={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;}};
    await gate({method:'POST',headers:{authorization:'Bearer fixture'},body:{action,args:{},approval_id:'old'}},res);
    assert.equal(res.code,410);
    assert.equal(res.body.status,'TELEGRAM_BOT_RETIRED');
  }
});
