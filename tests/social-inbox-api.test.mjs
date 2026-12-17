import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync(new URL('../api/social-inbox.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261212100000_ujang_social_inbox_agent_workflow_foundation.sql', import.meta.url), 'utf8');

test('social inbox route is owner-authenticated and read-only', () => {
  assert.match(route, /verifyOwnerSession\(req\)/);
  assert.match(route, /req\.method !== 'GET'/);
  assert.match(route, /owner_id: `eq\.\$\{user\.id\}`/);
  assert.doesNotMatch(route, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(route, /method:\s*['"]POST['"]/);
});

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
  Object.assign(process.env,{SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture',
    UJANG_OWNER_USER_ID:owner,UJANG_OWNER_EMAIL:email});
  let actor=owner,body=[],reads=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://fixture.invalid');
    assert.equal(init?.method||'GET','GET');
    if(u.pathname==='/auth/v1/user')return Response.json({id:actor,email});
    assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
    assert.equal(u.searchParams.get('provider'),'eq.WHATSAPP');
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
  actor='other';
  assert.equal((await call('events')).code,403);
  assert.equal(reads,4);
});
