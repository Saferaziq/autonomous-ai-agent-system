import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync(new URL('../api/social-inbox.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261212100000_ujang_social_inbox_agent_workflow_foundation.sql', import.meta.url), 'utf8');

test('social inbox exposes only allowlisted UJANG operational resources', () => {
  for (const table of [
    'ujang_social_accounts',
    'ujang_social_conversations',
    'ujang_social_messages',
    'ujang_social_events',
    'ujang_agent_execution_events',
    'ujang_workflow_runs',
    'ujang_workflow_node_runs'
  ]) assert.ok(route.includes(table), `missing route mapping: ${table}`);
  assert.doesNotMatch(route, /from\(['"](?:hrd|employees|kasir|orders)['"]\)/i);
});

test('new operational schema is UJANG-only, owner-RLS protected and idempotent', () => {
  for (const table of [
    'ujang_social_accounts',
    'ujang_social_conversations',
    'ujang_social_messages',
    'ujang_social_events',
    'ujang_agent_execution_events',
    'ujang_workflow_definitions',
    'ujang_workflow_runs',
    'ujang_workflow_node_runs'
  ]) {
    assert.match(migration, new RegExp(`create table if not exists public\\.${table}\\b`));
    assert.match(migration, new RegExp(`'${table}'`));
  }
  assert.match(migration, /enable row level security/);
  assert.match(migration, /auth\.uid\(\)\) = owner_id/);
  assert.match(migration, /unique\(owner_id, provider, external_message_id\)/);
  assert.match(migration, /unique\(owner_id, provider, external_event_id\)/);
});

test('WhatsApp evidence reads constrain provider and Owner and reject failed or malformed reads',async t=>{
  const {default:inbox}=await import('../api/social-inbox.js');
  const owner='fa2c2a90-46b7-4633-bd89-6571aa6f9e37',email='owner@example.invalid';
  Object.assign(process.env,{SUPABASE_URL:'https://lhqinxxgwsrduzdcxpox.supabase.co',SUPABASE_ANON_KEY:'fixture',
    UJANG_OWNER_USER_ID:owner,UJANG_OWNER_EMAIL:email});
  let actor=owner,body=[],reads=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://lhqinxxgwsrduzdcxpox.supabase.co');
    assert.equal(init?.method||'GET','GET');
    if(u.pathname==='/auth/v1/user')return Response.json({id:actor,email});
    assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
    assert.equal(u.searchParams.get('provider'),'eq.WHATSAPP');
    assert.equal(init.headers.apikey,'fixture');
    assert.equal(init.headers.Authorization,'Bearer fixture');
    assert.equal(init.redirect,'error');
    reads++;
    return Response.json(body);
  });
  async function call(action,provider='WHATSAPP',method='GET'){
    const res={setHeader(){},status(code){this.code=code;return this},json(data){this.data=data}};
    await inbox({method,headers:{authorization:'Bearer fixture'},query:{action,provider,owner_id:'other'}},res);
    return res;
  }
  for(const action of ['events','conversations','messages'])assert.equal((await call(action)).code,200);
  body={};
  assert.equal((await call('events')).code,503);
  assert.equal((await call('events','bad value')).code,400);
  assert.equal((await call('events','WHATSAPP','POST')).code,405);
  for(const action of ['toString','constructor','__proto__'])assert.equal((await call(action)).code,400);
  actor='other';
  assert.equal((await call('events')).code,403);
  assert.equal(reads,4);
});

test('WhatsApp webhook readiness is owner-only and never reports successful delivery', async t => {
  const {default:inbox}=await import('../api/social-inbox.js');
  const owner='fa2c2a90-46b7-4633-bd89-6571aa6f9e37', email='owner@example.invalid';
  Object.assign(process.env,{SUPABASE_URL:'https://lhqinxxgwsrduzdcxpox.supabase.co',SUPABASE_ANON_KEY:'fixture',
    UJANG_OWNER_USER_ID:owner,UJANG_OWNER_EMAIL:email});
  t.after(()=>delete process.env.SUPABASE_SERVICE_ROLE_KEY);
  let calls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    calls++;
    assert.equal(new URL(url).pathname,'/auth/v1/user');
    return Response.json({id:owner,email});
  });
  async function call(headers){
    const res={headers:{},setHeader(key,value){this.headers[key]=value},status(code){this.code=code;return this},json(data){this.data=data}};
    await inbox({method:'GET',headers,query:{action:'whatsapp_webhook_status'}},res);
    return res;
  }
  assert.equal((await call({})).code,401);
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const auth={authorization:'Bearer fixture'};
  assert.deepEqual((await call(auth)).data,{ok:true,status:'NOT_CONFIGURED'});
  process.env.SUPABASE_SERVICE_ROLE_KEY='fixture-not-a-credential';
  const configured=await call(auth);
  assert.deepEqual(configured.data,{ok:true,status:'UNVERIFIED'});
  assert.equal(configured.headers['Cache-Control'],'no-store');
  assert.equal(calls,2);
});
