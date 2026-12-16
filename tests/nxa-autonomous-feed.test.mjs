import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {createFeedHandler} from '../api/nxa-autonomous-feed.js';
const auth = {ok:true,user:{id:'test-owner'},bearer:'test-user-jwt',sbAnon:'test-anon',sbUrl:'https://lhqinxxgwsrduzdcxpox.supabase.co'};
const cors = () => ({ok:true});
const clock = Date.parse('2026-12-16T02:00:00Z');
async function request(handler,req={}) {
  const headers={}; let status, body;
  const res={setHeader(k,v){headers[k]=v;},status(v){status=v;return this;},json(v){body=v;},end(){}};
  await handler({method:'GET',headers:{},query:{},...req},res);
  return {headers,status,body};
}
test('signed-out/non-owner and foreign origin cannot read sections', async () => {
  for (const status of [401,403]) {
    const r=await request(createFeedHandler({verify:async()=>({ok:false,status,code:'DENIED'}),cors,fetcher:()=>assert.fail('fetch')}));
    assert.equal(r.status,status);
  }
  const r=await request(createFeedHandler({verify:()=>assert.fail('verify'),cors}),{headers:{origin:'https://nexaflow-kas.vercel.app'}});
  assert.equal(r.status,403);
});
test('rejects write requests and an unexpected Supabase project', async () => {
  assert.equal((await request(createFeedHandler({verify:()=>assert.fail('verify'),cors}),{method:'POST'})).status,405);
  assert.equal((await request(createFeedHandler({verify:async()=>({...auth,sbUrl:'https://example.org'}),cors,fetcher:()=>assert.fail('fetch')}))).status,503);
});
test('only fixed owner-scoped tables queried; no raw details, unsafe URLs or out-of-scope rows', async () => {
  const visited=[];
  const handler=createFeedHandler({verify:async()=>auth,cors,now:()=>clock,fetcher:async(raw,opt)=>{
    const u=new URL(raw); const table=u.pathname.split('/').at(-1);visited.push(table);
    assert.equal(u.searchParams.get('owner_id'),'eq.test-owner');
    assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');
    assert.equal(opt.headers.Authorization,'Bearer test-user-jwt');
    if(table==='ujang_worker_heartbeats') {
      assert.equal(u.searchParams.get('worker_name'),'eq.github-cron-worker');
      return Response.json([{owner_id:'test-owner',status:'IDLE',last_heartbeat:'2026-12-15T23:00:00Z'}]);
    }
    if(table==='nxa_managed_repos') return Response.json([
      {owner_id:'test-owner',repo_name:'nxa-scheduling',github_url:'javascript:bad'},
      {owner_id:'test-owner',repo_name:'nxa-asnet'},
      {owner_id:'other',repo_name:'nxa-foreign'}
    ]);
    if(table==='ujang_audit_logs') {
      assert.equal(u.searchParams.get('select').includes('detail'),false);
      return Response.json([{owner_id:'test-owner',event_type:'NXA_AUTONOMOUS_EXECUTION',status:'EXECUTED',detail:'PRIVATE'}]);
    }
    if(table==='ujang_tasks') return Response.json([{owner_id:'test-owner',status:'PARTIALLY COMPLETED',attempts:'2',execution_state:'TESTED_AWAITING_GITHUB'}]);
    return Response.json([]);
  }});
  const r=await request(handler,{query:{limit:'99',table:'kas_entries'}});
  assert.equal(r.status,200); assert.equal(r.body.limit,30);assert.equal(r.headers['Cache-Control'],'private, no-store');
  assert.deepEqual(visited.sort(),['nxa_managed_repos','nxa_repo_commits','nxa_research_notes','ujang_audit_logs','ujang_tasks','ujang_worker_heartbeats']);
  assert.equal(r.body.data.repos.items.length,1);
  assert.equal(r.body.data.repos.items[0].url,'https://github.com/Saferaziq/nxa-scheduling');
  assert.equal(r.body.data.worker.freshness,'STALE');
  assert.equal(r.body.data.builds.items[0].attempts,2);
  assert.doesNotMatch(JSON.stringify(r.body),/test-owner|PRIVATE|javascript|nxa-asnet|nxa-foreign/);
});
test('permission and malformed upstream failures never look like an empty verified list', async () => {
  const bad = () => new Response('private error',{status:403});
  const mixed = x => x.includes('/nxa_repo_commits?') ? new Response('private error') : Response.json([]);
  const h=fn=>createFeedHandler({verify:async()=>auth,cors,fetcher:fn});
  const partial=await request(h(mixed));assert.equal(partial.body.status,'PARTIAL');assert.equal(partial.body.data.commits.status,'UNAVAILABLE');
  assert.equal((await request(h(bad))).status,503);
  assert.doesNotMatch(JSON.stringify(partial.body),/private error/);
});
test('standalone pages match and signed-out UI does not fetch or look up any other credentials', async () => {
  const root=await readFile(new URL('../nxa-autonomous.html',import.meta.url),'utf8');
  assert.equal(root,await readFile(new URL('../public/nxa-autonomous.html',import.meta.url),'utf8'));
  const script=root.match(/<script>([\s\S]+)<\/script>/)[1];
  const elements=new Map();
  const node=()=>({classList:{toggle() {},contains(){return false;}},setAttribute(){},replaceChildren(){}});
  vm.runInNewContext(script,{
    Intl,Date,URL,document:{body:node(),getElementById(id){if(!elements.has(id))elements.set(id,node());return elements.get(id);}},
    localStorage:{getItem(key){assert.match(key,/^(sb-lhqinxxgwsrduzdcxpox-auth-token|nxa-autonomous-theme)$/);return null;},setItem(){assert.fail('storage write');}},
    fetch(){assert.fail('signed-out fetch');},addEventListener(){},setInterval(){},matchMedia(){return {matches:false};}
  });
  assert.match(elements.get('message').textContent,/Sesi belum aktif/);
  assert.doesNotMatch(root,/tokenInput|innerHTML|nxa_owner_bearer_token/);
});
