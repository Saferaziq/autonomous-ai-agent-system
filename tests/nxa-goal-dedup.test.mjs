import test from 'node:test';
import assert from 'node:assert/strict';
import { queueDevGoal } from '../lib/ujang/agent-runtime-actions.js';
const ownerId='11111111-1111-4111-8111-111111111111';
const payload={goal:'Sinkronisasi metadata produk', checks:['node-test']};
const base={ownerId,payload};
const ok=(data)=>({ok:true,data});
test('existing failed goal is not posted again',async()=>{
  let calls=0;
  const r=await queueDevGoal({...base,ownerRest:async (x)=>{
    calls++; assert.equal(x.method,'GET');
    assert.equal(new URLSearchParams(x.query).get('owner_id'),'eq.'+ownerId);
    return ok([{id:'legacy-id',goal:payload.goal,status:'FAILED'}]);
  },writeAuditLog:assert.fail});
  assert.equal(r.statusCode,409);
  assert.equal(r.body.status,'DUPLICATE_GOAL');
  assert.equal(r.body.existing_goal_status,'FAILED');
  assert.equal(calls,1);
});
test('two concurrent requests share DB primary key; only winner writes audit',async()=>{
  let enters=0,unblock;
  const gate=new Promise(r=>{unblock=r});
  const rows=new Map(); let audits=0;
  const ownerRest=async x=>{
    if (x.method==='GET'){ if(++enters===2)unblock();await gate;return ok([]) }
    assert.equal(x.query,'on_conflict=id');
    assert.match(x.prefer,/resolution=ignore-duplicates/);
    assert.match(x.body.id,/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    if(rows.has(x.body.id))return ok([]);
    rows.set(x.body.id,x.body);return ok([x.body]);
  };
  const writeAuditLog=async()=>{audits++;return ok([])};
  const m=await Promise.all([queueDevGoal({...base,ownerRest,writeAuditLog}),queueDevGoal({...base,ownerRest,writeAuditLog})]);
  assert.deepEqual(m.map(x=>x.statusCode).sort(),[200,409]);
  assert.equal(rows.size,1);assert.equal(audits,1);
});
test('unavailable duplicate lookup fails closed',async()=>{
  const r=await queueDevGoal({...base,ownerRest:async x=>{assert.equal(x.method,'GET');return {ok:false}},writeAuditLog:assert.fail});
  assert.equal(r.statusCode,503);
});
test('isolation block still prevents any DB call',async()=>{
  const r=await queueDevGoal({...base,payload:{goal:'sinkronisasi HRD'},ownerRest:assert.fail,writeAuditLog:assert.fail});
  assert.equal(r.statusCode,403);
});
test('same goal under distinct owners receives distinct IDs', async()=>{
  const ids=[];
  for (const currentOwner of [ownerId,'22222222-2222-4222-8222-222222222222']){
    await queueDevGoal({...base, ownerId:currentOwner,ownerRest:async x=>{
      if(x.method==='GET')return ok([]);
      ids.push(x.body.id); return ok([x.body]);
    },writeAuditLog:async()=>ok([])});
  }
  assert.notEqual(ids[0],ids[1]);
});
