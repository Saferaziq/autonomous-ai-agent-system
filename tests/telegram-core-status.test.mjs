import test from 'node:test';
import assert from 'node:assert/strict';
import inbox from '../api/social-inbox.js';
import { classifyRisk } from '../api/policy-gate.js';

test('Telegram status is read-only, Owner scoped, and discloses no message bodies', async (t) => {
  const id='fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
  const email='dinamis.id.shop@gmail.com';
  process.env.SUPABASE_URL='https://fixture.example';
  process.env.SUPABASE_ANON_KEY='fixture';
  process.env.UJANG_OWNER_USER_ID=id;
  process.env.UJANG_OWNER_EMAIL=email;
  const requested=[];
  t.mock.method(globalThis,'fetch',async (url)=>{
    const u=new URL(url);
    if(u.pathname==='/auth/v1/user') return Response.json({id,email});
    assert.equal(u.searchParams.get('owner_id'),'eq.'+id);
    requested.push(u.pathname);
    const isReply=u.pathname.endsWith('ujang_telegram_replies');
    assert.equal(u.searchParams.get('select'),isReply?'created_at,status':'created_at,bot_id,update_id,private_chat_id');
    return Response.json([{created_at:'2026-12-13T10:00:00Z',status:'SENT',text:'private'}]);
  });
  const response={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;}};
  await inbox({method:'GET',headers:{authorization:'Bearer fixture'},query:{action:'telegram_inbox_status',owner_id:'fake'}},response);
  assert.equal(response.code,200);
  assert.equal(requested.length,2);
  assert.equal(response.body.latest_dashboard_reply_status,'SENT');
  assert.equal(JSON.stringify(response.body).includes('private'),false);
  assert.deepEqual(classifyRisk('telegram_inbox_status'),{risk:'LOW',requireApproval:false});
});
