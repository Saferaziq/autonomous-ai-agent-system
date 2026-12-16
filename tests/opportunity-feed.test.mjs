import test from 'node:test';
import assert from 'node:assert/strict';
import feedCore from '../lib/ujang/opportunity-feed.cjs';
const {projectOpportunity,createOpportunityFeed}=feedCore;
const owner='fa2c2a90-46b7-4633-bd89-6571aa6f9e37', task='6169f73c-a8e4-4de5-8b30-fb1b3ba7c7ba';
const url='https://github.com/alextselegidis/easyappointments';
function row(points=38,id='1',taskId=task){
 const dimensions={evidence:{points:6,reason:'Referensi teknis'},urgency:{points:0,reason:'Belum ada metrik'},
 fit:{points:20,reason:'Cocok'},testability:{points:points-26,reason:'Uji internal'}};
 return {owner_id:owner,task_id:taskId,topic:'Klinik umum',sources:[{url}],opportunity_draft:{
 id:id.repeat(64),version:1,status:'DRAFT',research_task_id:taskId,topic:'Klinik umum',problem:'Hipotesis proses manual',target_buyer:'Pengelola klinik',
 next_action:'Tinjau internal',kill_criteria:'Tidak ada manfaat',evidence_sources:[{url,kind:'technical_reference'}],
 score:{value:points,max:100,label:'Perlu validasi',ranking_reason:'Bukti belum kuat',dimensions}
 }};
}
const response=()=>({headers:{},code:0,body:null,setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(p){this.body=p;return this;},end(){return this;}});
const session={user:{id:owner},ok:true,sbUrl:'https://lhqinxxgwsrduzdcxpox.supabase.co',sbAnon:'publishable-test',bearer:'owner-test'};
test('rejects other owner, isolated domain text and suspicious URL',()=>{
 const a=row();a.owner_id=task;assert.equal(projectOpportunity(a,owner),null);
 for(const name of ['Kas','HRD','PT Adi Sanggoro','ASNET','ADDR','POS']){
  const a=row();a.opportunity_draft.target_buyer=name;assert.equal(projectOpportunity(a,owner),null);
 }
 const a2=row();a2.sources=[{url:'https://github.com/example/%68rd'}];a2.opportunity_draft.evidence_sources=[{url:'https://github.com/example/%68rd',kind:'technical_reference'}];assert.equal(projectOpportunity(a2,owner),null);
});
test('requires original source, valid draft and non-inflated score',()=>{
 const a=row();a.opportunity_draft.evidence_sources[0].url='https://github.com/example/other';assert.equal(projectOpportunity(a,owner),null);
 const b=row();b.opportunity_draft.status='APPROVED';assert.equal(projectOpportunity(b,owner),null);
 const c=row();c.opportunity_draft.score.value=100;assert.equal(projectOpportunity(c,owner),null);
 assert.ok(projectOpportunity(row(),owner));
});
test('method, origin, and owner gates deny before any query',async()=>{
 let calls=0;const route=createOpportunityFeed({verify:async()=>({ok:false,status:403}),request:async()=>++calls});
 for(const [req,code] of [
  [{method:'POST'},405],[{method:'GET',query:{view:'opportunities'}},403],
  [{method:'OPTIONS',headers:{origin:'https://nexaflow-kas.vercel.app'}},403],[{method:'OPTIONS'},204]
 ]){const res=response();await route(req,res);assert.equal(res.code,code);}
 assert.equal(calls,0);
});
test('scoped GET, canonical score sort; malformed rows omitted; no service token',async()=>{
 const handler=createOpportunityFeed({verify:async()=>session, request:async (u,req)=>{
  assert.ok(['/rest/v1/nxa_research_notes','/rest/v1/nxa_opportunity_feedback_current'].includes(u.pathname),`unexpected path: ${u.pathname}`);
  assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
  assert.equal(req.method,'GET'); assert.equal(req.headers.apikey,'publishable-test');assert.equal(req.headers.Authorization,'Bearer owner-test');
  if(u.pathname==='/rest/v1/nxa_opportunity_feedback_current') return Response.json([]);
  const bad=row();bad.opportunity_draft.problem='HRD';
  return Response.json([
   row(30,'2','6169f73c-a8e4-4de5-8b30-fb1b3ba7c7bb'),
   bad,
   row(38,'3','6169f73c-a8e4-4de5-8b30-fb1b3ba7c7bc')
  ]);
 }});
 const res=response();await handler({method:'GET',query:{view:'opportunities'}},res);
 const out=res.body.data.opportunities;assert.deepEqual(out.items.map(r=>r.score.value),[38,30]);assert.equal(out.omitted,1);
 assert.equal(res.headers['Cache-Control'],'private, no-store');assert.doesNotMatch(JSON.stringify(out),/fa2c2a90|owner-test|HRD/);
});
test('empty is a truthful empty list; malformed response is not empty success',async()=>{
 for(const [body,code] of [[[],200],[{},503]]){
  const res=response();
  await createOpportunityFeed({verify:async()=>session,request:async()=>Response.json(body)})({method:'GET',query:{view:'opportunities'}},res);
  assert.equal(res.code,code);
  if(code===200)assert.deepEqual(res.body.data.opportunities.items,[]);
 }
});
