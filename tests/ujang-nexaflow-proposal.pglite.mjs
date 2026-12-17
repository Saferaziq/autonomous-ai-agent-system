import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import test from 'node:test';
import worker from '../cloudflare/worker.mjs';
// Same isolated PostgreSQL fixture as the repository's rollback checks.
const scenarios = {
  success: ['COMPLETED', 'TEXT_OK', 'TEXT_OK', 200],
  http: ['RETRY', 'PROVIDER_ERROR', 'HTTP_ERROR', 429],
  network: ['RETRY', 'PROVIDER_ERROR', 'NETWORK_ERROR', null],
  json: ['RETRY', 'PROVIDER_ERROR', 'INVALID_JSON', 200],
  empty: ['RETRY', 'PROVIDER_ERROR', 'EMPTY_TEXT', 200],
  short: ['FAILED', 'QA_FAILED', 'TEXT_OK', 200]
};
const args=process.argv.slice(2);
const live=args[0]==='--live';
const scenario=live?'success':args[0]?.replace(/^--fixture=/,'')||'success';
if(args.length>1 || (args.length && !live && (!args[0].startsWith('--fixture=') || !Object.hasOwn(scenarios,scenario)))) throw Error('Pilih --fixture=<skenario> atau --live');
const testKey=live?process.env.UJANG_TEST_GEMINI_API_KEY?.trim():'';
if(live && !testKey) throw Error('UJANG_TEST_GEMINI_API_KEY diperlukan');
const liveFetch=globalThis.fetch.bind(globalThis);
const {PGlite}=createRequire(import.meta.url)('@electric-sql/pglite');

test('cron produces and completes exactly one bounded NexaFlow proposal',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  const owner='fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
  const other='00000000-0000-4000-8000-000000000009';
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$;
    create publication supabase_realtime;
    create table ujang_agents(id uuid primary key default gen_random_uuid(), owner_id uuid, role text,
      name text, status text, entity_type text, agent_code text, permissions_scope text);
    create table ujang_skills(id uuid primary key default gen_random_uuid(),owner_id uuid, skill_code text,
      status text, version text, risk_level text, permission_scope text);
    create table ujang_settings(owner_id uuid, emergency_stopped boolean);
    create table ujang_connector_runtime_controls(owner_id uuid, master_stop boolean);
    insert into ujang_settings values('${owner}',false);
    insert into ujang_connector_runtime_controls values('${owner}',false);
    insert into ujang_agents(owner_id,role,name,status,entity_type,agent_code,permissions_scope)
      values('${other}','Sales','Sales','ACTIVE','AGENT','AG-SPC-006','SPECIALIZED');
    insert into ujang_skills(owner_id,skill_code,status,version,risk_level,permission_scope)
      values('${owner}','SK-SAL-006','ACTIVE','1.0','LOW','LOCAL_TEXT_ONLY');
  `);
  for(const file of ['20261212231000_ujang_workflow_queue','20261212234000_ujang_flow_branches',
    '20261213000500_ujang_flow_scheduler','20261213110000_ujang_nexaflow_proposal']){
    await db.exec(await readFile(new URL('../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
  }
  const seed='select ujang_seed_nexaflow_proposal() as ok';
  await db.exec('set role authenticated');
  await assert.rejects(db.query(seed),/permission denied/);
  await db.exec('set role service_role');
  await assert.rejects(db.query("select ujang_seed_nexaflow_proposal('{ \"project\":\"Kas\", \"effect\":\"payment\" }'::jsonb)"),/does not exist/);
  assert.equal((await db.query(seed)).rows[0].ok,false);
  await db.exec(`reset role; update ujang_agents set owner_id='${owner}';
    update ujang_skills set permission_scope='PAYMENT'; set role service_role`);
  assert.equal((await db.query(seed)).rows[0].ok,false);
  await db.exec("reset role; update ujang_skills set permission_scope='LOCAL_TEXT_ONLY'; update ujang_settings set emergency_stopped=true; set role service_role");
  await assert.rejects(db.query(seed),/STOP_OR_UNKNOWN/);
  await db.exec("reset role; update ujang_settings set emergency_stopped=false; set role service_role");
  await db.exec('begin');
  assert.equal((await db.query(seed)).rows[0].ok,true);
  const job=(await db.query("select ujang_flow('claim') as job")).rows[0].job;
  await db.exec("reset role; update ujang_skills set permission_scope='PAYMENT'; set role service_role");
  assert.equal((await db.query("select ujang_flow('check',$1) as ok",[JSON.stringify(job)])).rows[0].ok,false);
  await assert.rejects(db.query("select ujang_flow_queue_v1('claim')"),/permission denied/);
  await db.exec('rollback');
  const ref='lhqinxxgwsrduzdcxpox';
  const env={UJANG_FLOW_CRON_ENABLED:'true',SUPABASE_PROJECT_REF:ref,SUPABASE_URL:'https://'+ref+'.supabase.co',
    UJANG_OWNER_USER_ID:owner,SUPABASE_SERVICE_ROLE_KEY:'fixture',GEMINI_API_KEY:'fixture'};
  let generations=0;
  let outbound=0, provider='NOT_CALLED', http=null;
  const model='gemini-2.5-flash';
  let output='Proposal NexaFlow untuk [pelanggan]. Kebutuhan: [kebutuhan]. Hasil: [hasil]. Harga: [harga]. Mohon konfirmasi ruang lingkup.';
  const report=(stage,status='UNKNOWN')=>console.log('UJANG_GEMINI_QA '+JSON.stringify({mode:live?'live':'fixture',scenario,stage,status,provider,http,model,calls:generations,outbound}));
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const u=new URL(url);
    if(u.hostname==='generativelanguage.googleapis.com'){
      const body=JSON.parse(init.body);
      assert.match(body.contents[0].parts[0].text,/templat proposal NexaFlow/);
      assert.equal(body.tools,undefined);
      assert.equal(u.origin,'https://generativelanguage.googleapis.com');
      assert.equal(u.pathname,`/v1beta/models/${model}:generateContent`);
      assert.equal(init.method,'POST');
      if (++generations !== 1) throw Error('UNEXPECTED_SECOND_GENERATION');
      let response;
      try {
        if(live) {
          outbound++;
          response=await liveFetch(u.origin+u.pathname,{
            method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
            headers:{'Content-Type':'application/json','x-goog-api-key':testKey},body:init.body
          });
        } else {
          if(scenario==='network') throw Error('FIXTURE_NETWORK');
          if(scenario==='http') response=Response.json({}, {status:429});
          else if(scenario==='json') response=new Response('{', {status:200});
          else if(scenario==='empty') response=Response.json({candidates:[]});
          else response=Response.json({candidates:[{content:{parts:[{text:scenario==='short'?'Proposal ini terlalu singkat.':output}]}}]});
        }
      } catch(err) {
        provider=err?.name==='TimeoutError'?'TIMEOUT':'NETWORK_ERROR';
        throw Error('GEMINI_TRANSPORT_FAILED');
      }
      http=response.status;
      if(!response.ok) { provider='HTTP_ERROR'; return Response.json({}, {status:http}); }
      let data;
      try { data=await response.json(); } catch { provider='INVALID_JSON'; throw Error('GEMINI_INVALID_JSON'); }
      const parts=data?.candidates?.[0]?.content?.parts;
      output=Array.isArray(parts)?parts.map(p=>typeof p?.text==='string'?p.text:'').join('\n').trim():'';
      provider=output.length>=20?'TEXT_OK':'EMPTY_TEXT';
      return Response.json(data);
    }
    assert.equal(u.origin,env.SUPABASE_URL);
    switch(u.pathname){
      case '/rest/v1/ujang_settings':return Response.json([{emergency_stopped:false,monthly_budget_usd:5}]);
      case '/rest/v1/ujang_connector_runtime_controls':return Response.json([{master_stop:false}]);
      case '/rest/v1/ujang_agents':return Response.json([{spent_usd:0}]);
      case '/rest/v1/rpc/ujang_seed_nexaflow_proposal':
        assert.deepEqual(JSON.parse(init.body),{});
        return Response.json((await db.query(seed)).rows[0].ok);
      case '/rest/v1/rpc/ujang_flow':{
        const {p_op,p_data}=JSON.parse(init.body);
        return Response.json((await db.query('select ujang_flow($1,$2) as result',[p_op,JSON.stringify(p_data)])).rows[0].result);
      }
      default:throw Error('Unexpected request '+u.pathname);
    }
  });
  for(let i=0;i<2;i++){
    let pending;
    await worker.scheduled({},env,{waitUntil:p=>pending=p});
    await pending;
    if(i===0){
      await db.exec('reset role');
      const {rows:first}=await db.query('select status,events from ujang_flow_runs');
      report('FIRST_TICK',first[0]?.status);
      assert.equal(first.length,1);
      assert.equal(first[0].status,scenarios[scenario][0]);
      if(scenario!=='success'){
        assert.equal(first[0].events.at(-1).status,scenarios[scenario][1]);
        assert.equal(provider,scenarios[scenario][2]);
        assert.equal(http,scenarios[scenario][3]);
        assert.equal(generations,1);
        assert.equal(outbound,0);
        return;
      }
      await db.exec('set role service_role');
    }
  }
  await db.exec('reset role');
  const {rows}=await db.query('select status,events from ujang_flow_runs');
  assert.equal(rows.length,1);
  assert.equal(rows[0].status,'COMPLETED');
  assert.deepEqual(rows[0].events.map(e=>e.status),['QUEUED','RUNNING','TEXT_OK']);
  assert.equal(rows[0].events[0].source,'scheduler');
  assert.equal(rows[0].events.at(-1).result===output,true,'Draf tersimpan harus sama dengan hasil provider');
  assert.equal(generations,1);
  assert.equal(outbound,live?1:0);
  report('DEDUPLICATION',rows[0].status);
});
