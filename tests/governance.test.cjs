const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createGovernanceFeed,projectStop,wibPeriod} = require('../lib/ujang/governance-feed.cjs');
const owner = 'a0a0a0a0-0000-4000-8000-000000000001';
const db = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const verified = {ok:true,user:{id:owner},sbUrl:db,sbAnon:'test-anon',bearer:'test-owner'};
const instant = '2026-12-16T17:00:00.000Z';
const log = {event_type:'MASTER_STOP',created_at:instant,detail:JSON.stringify({
  schema:'nxa-stop-v1',phase:'STARTUP',run_id:'49821197216',reason:'must not be exposed',
  blocked_before_next_action:true,blocked_before_first_claim:true,gemini_calls_after_block:0})};
function res(){
  return {headers:{},code:0,setHeader(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},
    json(x){this.body=x;return this;},end(){return this;}};
}
function fixture({usage='*/9',flags={},audit=[log],session=verified}={}){
  const calls=[];
  const fn=createGovernanceFeed({verify:async()=>session,now:()=>Date.parse(instant),request:async(u,o)=>{
    calls.push([u,o]);
    if(u.pathname.endsWith('/ujang_provider_usage'))return new Response(null,{headers:{'content-range':usage}});
    if(u.pathname.endsWith('/ujang_connector_runtime_controls'))return Response.json(flags.master??[{master_stop:false,changed_at:instant}]);
    if(u.pathname.endsWith('/ujang_settings'))return Response.json(flags.emergency??[{emergency_stopped:true,updated_at:instant}]);
    return Response.json(audit);
  }});
  return {calls,run:async(method='GET',headers={})=>{const r=res();await fn({method,headers},r);return r;}};
}
test('WIB day switches exactly at midnight',()=>{
  assert.equal(wibPeriod(Date.parse(instant)-1).reset_at,instant);
  assert.equal(wibPeriod(Date.parse(instant)).start,instant);
});
test('rejects POST, foreign origin, unauthenticated owner before any database request',async()=>{
  const f=fixture({session:{ok:false}});
  assert.equal((await f.run('POST')).code,405);
  assert.equal((await f.run('GET',{origin:'https://other.example'})).code,403);
  assert.equal((await f.run()).code,401);
  assert.equal(f.calls.length,0);
});
test('uses only selected database, owner filter, GET and HEAD, returns exact aggregate and sanitized stop events',async()=>{
  const f=fixture(), r=await f.run();
  assert.equal(r.code,200);
  assert.equal(r.headers['Cache-Control'],'private, no-store');
  assert.deepEqual(r.body.data.quota,{reserved:9,remaining:31,reset_at:'2026-12-17T17:00:00.000Z'});
  assert.equal(r.body.data.master.active,false);assert.equal(r.body.data.emergency.active,true);
  assert.equal(r.body.data.stop_audit[0].before_first_claim,true);
  assert.ok(!JSON.stringify(r.body).includes('must not be exposed'));
  assert.equal(f.calls.length,4);
  for(const [url,opt] of f.calls) {
    assert.equal(url.origin,db);assert.equal(url.searchParams.get('owner_id'),'eq.'+owner);
    assert.equal(opt.headers.Authorization,'Bearer test-owner');assert.ok(['GET','HEAD'].includes(opt.method));
  }
  const [u,options]=f.calls[0];
  assert.equal(options.method,'HEAD');
  assert.equal(options.headers.Prefer,'count=exact');
  assert.equal(u.searchParams.get('provider'),'eq.nxa_gemini_free_slot');
  assert.deepEqual(u.searchParams.getAll('created_at'),['gte.'+instant,'lt.2026-12-17T17:00:00.000Z']);
});
test('unknown, truly empty, and exhausted are each distinct',async()=>{
  let r=await fixture({usage:'*/*',flags:{master:[]},audit:[]}).run();
  assert.equal(r.body.status,'PARTIAL');assert.equal(r.body.data.quota,null);
  assert.equal(r.body.data.master,null);assert.deepEqual(r.body.data.stop_audit,[]);
  r=await fixture({usage:'*/0'}).run();assert.equal(r.body.data.quota.remaining,40);
  r=await fixture({usage:'0-0/40'}).run();assert.equal(r.body.data.quota.remaining,0);
});
test('rejects wrong DB and avoids misleading empty audit for malformed records',async()=>{
  assert.equal((await fixture({session:{...verified,sbUrl:'https://other.example'}}).run()).code,503);
  assert.equal((await fixture({audit:[{...log,detail:'{}'}]}).run()).body.data.stop_audit,null);
  assert.equal(projectStop({...log,event_type:'OTHER'}),null);
  const d=JSON.parse(log.detail);d.phase='EXECUTION_GUARD';
  assert.equal(projectStop({...log,event_type:'EMERGENCY_STOP',detail:JSON.stringify(d)}).before_first_claim,false);
});
test('preview stays aligned with root and keeps canonical chat and opportunity routing',()=>{
  const h=fs.readFileSync('nxa-autonomous.html','utf8');
  assert.equal(h,fs.readFileSync('public/nxa-autonomous.html','utf8'));
  const routes=fs.readFileSync('nxa-core-3.js','utf8');
  assert.equal(routes,fs.readFileSync('public/nxa-core-3.js','utf8'));
  assert.match(h,/src="\/nxa-core-3\.js"/);
  const start=routes.indexOf('function nxaLandingRoute(');
  const end=routes.indexOf('function ne(',start);
  assert.ok(start>=0&&end>start);
  const resolve=require('node:vm').runInNewContext(routes.slice(start,end)+'\nnxaLandingRoute');
  for(const path of ['/','/ujang.html']) {
    assert.equal(resolve('',false,false,{pathname:path,search:'',hash:''}),'overview');
    assert.equal(resolve('opportunities',true,false,{pathname:path,search:'',hash:'#opportunities'}),'opportunities');
    assert.equal(resolve('chat',true,false,{pathname:path,search:'',hash:'#chat'}),'chat');
  }
  assert.equal(resolve('',false,false,{pathname:'/ujang.html',search:'?code=fixture',hash:''}),'chat');
  assert.equal(resolve('',false,true,{pathname:'/ujang.html',search:'?code=fixture',hash:''}),'integrations');
  assert.match(fs.readFileSync('nxa-core-2.js','utf8'),/Peluang untuk dipush/);
  assert.match(fs.readFileSync('nxa-core-1.js','utf8'),/Riwayat penghentian worker/);
  const { rewrites }=JSON.parse(fs.readFileSync('vercel.json','utf8'));
  assert.ok(rewrites.findIndex(x=>x.has?.[0]?.value==='governance') < rewrites.findIndex(x=>x.source==='/api/nxa-autonomous-feed'&&!x.has));
  assert.equal(rewrites.find(x=>x.source==='/ujang.html').destination,'/nxa-autonomous.html');
});
