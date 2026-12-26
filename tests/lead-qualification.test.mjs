import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifyCandidate,runLeadQualification } from '../lib/ujang/lead-qualification.js';
const row={name:'Kafe Contoh',product:'NexaFlow Kasir',segment:'Kedai kopi dan kafe',stage:'PROSPECT',source_url:'https://perkawis.kotabogor.go.id/tempat/kafe-contoh-123',source_kind:'MUNICIPAL_DIRECTORY',score:35};
const success=async url=>({ok:true,url,text:'Kafe Contoh',structuredSignals:{heading:'Kafe Contoh'}});
const getCandidates=async()=>[200,{ok:true,candidates:[row]}];
test('directory identity is rechecked, not qualified',async()=>{
 const r=await qualifyCandidate(row,{read:success});
 assert.equal(r.source_status,'DIRECTORY_IDENTITY_RECHECKED');
 assert.equal(r.priority_score,35);
 for(const field of ['need','buying_intent','current_operation'])assert.equal(r[field],'UNKNOWN');
 assert.equal(r.outreach,'NOT_AUTHORIZED');
});
test('unavailable, mismatch, redirect or closure cannot earn priority',async()=>{
 for(const read of [async()=>({ok:false}),async url=>({ok:true,url,text:'Other',structuredSignals:{heading:'Other'}}),async()=>({ok:true,url:'https://elsewhere.example/'}),async url=>({ok:true,url,text:'tutup permanen'})]){
  assert.equal((await qualifyCandidate(row,{read})).priority_score,0);
 }
});
test('malformed directory URL never called',async()=>{
 assert.equal((await qualifyCandidate({...row,source_url:'https://evil.example/tempat/foo-123'},{read:()=>assert.fail()})).source_status,'SOURCE_REJECTED');
});
test('first-party structured identity needs locality and same host',async()=>{
 const business={...row,source_kind:'BUSINESS_SITE',source_url:'https://restaurant.example/',score:75};
 const read=async url=>({ok:true,url,title:'Kafe Contoh',text:'Kafe Contoh',structuredSignals:{food:[{name:row.name,locality:'Bogor',url}]}});
 assert.equal((await qualifyCandidate(business,{read})).priority_score,65);
 const bad=async url=>({ok:true,url,title:row.name,text:row.name,structuredSignals:{food:[{name:row.name,locality:'Bogor',url:'https://other.example/'}]}});
 assert.equal((await qualifyCandidate(business,{read:bad})).priority_score,0);
});
test('STOP fails closed before CRM and after batch',async()=>{
 assert.equal((await runLeadQualification({}, {}, {getCandidates:()=>assert.fail()}))[0],423);
 let n=0;
 assert.equal((await runLeadQualification({}, {}, {getCandidates,read:success,stops:async()=>++n<3}))[0],423);
});
test('product scope; no messages or CRM mutations; no invented qualification',async()=>{
 const hrd={...row,product:'NexaFlow Karyawan & HRD',score:25};
 const [code,data]=await runLeadQualification({product:hrd.product},{},{getCandidates:async()=>[200,{ok:true,candidates:[row,hrd]}],read:success,stops:async()=>true});
 assert.equal(code,200);assert.equal(data.reviewed,1);assert.equal(data.identity_rechecked,1);assert.equal(data.qualified,0);assert.equal(data.outreach_sent,0);assert.equal(data.storage,'READ_ONLY');assert.equal(data.candidates[0].product,hrd.product);
});
test('invalid scope and CRM failure are not verified',async()=>{
 assert.equal((await runLeadQualification({save:true},{},{getCandidates,stops:async()=>true}))[0],400);
 assert.equal((await runLeadQualification({},{},{getCandidates:async()=>[502,{ok:false}],stops:async()=>true}))[0],502);
});
