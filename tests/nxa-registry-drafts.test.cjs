const test=require('node:test'), assert=require('node:assert/strict');
const {stageRegistryDraft}=require('../lib/ujang/nxa-registry-drafts.cjs');
const ownerId='203cc645-cdb6-46e7-9fc6-b28758203c33';
function fx(over={}) {
 const calls=[],audit=[];
 return {calls,audit,opts:{session:{verified:true,ownerId},stop:{allowed:true},
 approval:{action:'STAGE_REGISTRY_DRAFT',ownerId,confirmed:true},
 kind:'agent',payload:{name:'Monitor backup',role:'SECURITY_QA'},
 insert:async args=>{calls.push(args);return {ok:true,row:{...args.row,id:'fixture-id'}};},
 recordAudit:async args=>{audit.push(args);return {ok:true};},...over}};
}
test('writes inactive agent only with fixed scope and confirmed audit',async()=>{
 const x=fx(),r=await stageRegistryDraft(x.opts);
 assert.equal(r.body.registry_status,'DISABLED');
 assert.equal(x.calls[0].table,'ujang_agents');assert.equal(x.calls[0].row.permissions_scope,'NONE');
 assert.equal(x.calls[0].row.owner_id,ownerId);assert.equal(x.calls[0].onConflict,'ignore');assert.equal(x.audit.length,1);
});
test('skill is DRAFT and no worker task is written',async()=>{
 const x=fx({kind:'skill',payload:{name:'Verifikasi backup',category:'SECURITY_QA'}});
 assert.equal((await stageRegistryDraft(x.opts)).body.registry_status,'DRAFT');
 assert.deepEqual(x.calls.map(c=>c.table),['ujang_skills']);
});
test('unverified owner, STOP, and missing or mismatching approval prevent any writes',async()=>{
 for(const over of [{session:null},{stop:null},{approval:null},{approval:{action:'STAGE_REGISTRY_DRAFT',ownerId:'other',confirmed:true}}]) {
  const x=fx(over),r=await stageRegistryDraft(x.opts);assert.equal(r.body.ok,false);assert.equal(x.calls.length,0);
 }
});
test('no user-supplied status, command, repo, role escalation, provider, or permissions',async()=>{
 for(const [k,v] of [['status','ACTIVE'],['checks',['echo forbidden']],['repo','other'],['model_name','unapproved'],['permissions_scope','ADMIN'],['role','ADMIN']]) {
  const x=fx({payload:{name:'Monitor backup',role:'SECURITY_QA',[k]:v}});
  assert.equal((await stageRegistryDraft(x.opts)).body.ok,false);assert.equal(x.calls.length,0);
 }
 const x=fx({kind:'goal'});assert.equal((await stageRegistryDraft(x.opts)).body.ok,false);assert.equal(x.calls.length,0);
});
test('secret-like and restricted domain labels never go to storage',async()=>{
 for(const name of ['HRD tracker','Kasir recovery','ADDR integration','ghp_example','ASNET service','api key: example']) {
   const x=fx({payload:{name,role:'SECURITY_QA'}});
   assert.equal((await stageRegistryDraft(x.opts)).body.ok,false);assert.equal(x.calls.length,0);
 }
});
test('same proposal uses same code; no overwrite, no false audit success',async()=>{
 const x=fx({recordAudit:async()=>({ok:false})});
 assert.equal((await stageRegistryDraft(x.opts)).http,207);
 await stageRegistryDraft(x.opts);
 assert.equal(x.calls[0].row.agent_code,x.calls[1].row.agent_code);
 const duplicate=fx({insert:async()=>({duplicate:true})});
 assert.equal((await stageRegistryDraft(duplicate.opts)).http,409);
});
