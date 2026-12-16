import assert from 'node:assert/strict';
import {test} from 'node:test';
import { buildLabRequest,makeQueueLabRoute } from '../lib/ujang/nxa-lab-queue.js';
const ownerId='12466f8d-3988-4dc8-9fdd-13beae897a47';
const body={action:'queue_lab_research',topic:'crm-umkm'};
const origin='https://autonomous-ai-agent-system.vercel.app';
const auth={ok:true,bearer:'user-jwt',sbAnon:'anon',sbUrl:'https://lhqinxxgwsrduzdcxpox.supabase.co',user:{id:ownerId}};
const now=()=>new Date('2026-12-16T02:50:00Z');
async function call(route,extra={},session=auth,payload=body){
  let status,data;
  const res={setHeader(){},status(n){status=n;return this;},json(x){data=x;}};
  await route({method:'POST',headers:{origin,'content-type':'application/json'},...extra},res,session,payload);
  return {status,data};
}
test('fixed low-risk request is stable and rejects injected privileges, destinations or file content',()=>{
  const row=buildLabRequest(ownerId,body,now());
  assert.deepEqual(row,buildLabRequest(ownerId,body,now()));
  assert.equal(row.risk_level,'LOW');
  for(const fields of [{approved:true},{autonomous_mode:true},{repo:'nxa-main'},{branch:'main'},{files:{}},{owner_id:'other'}])
    assert.throws(()=>buildLabRequest(ownerId,{...body,...fields},now()),/OUT_OF_SCOPE/);
  assert.throws(()=>buildLabRequest(ownerId,{...body,topic:'asnet'},now()),/OUT_OF_SCOPE/);
});
test('only same-origin owner session under STOP authority can touch the queue',async()=>{
  const route=makeQueueLabRoute({now,stop:async()=>({ok:false,status:403,code:'LOCKDOWN'}),fetcher:()=>assert.fail('no writes')});
  assert.equal((await call(route)).data.status,'LOCKDOWN');
  assert.equal((await call(route,{headers:{origin:'https://nexaflow-kas.vercel.app','content-type':'application/json'}})).status,403);
  assert.equal((await call(route,{method:'GET'})).status,405);
  assert.equal((await call(route,{}, {ok:false})).status,503);
});
test('confirmed insert is QUEUED, not a GitHub write or a successful build',async()=>{
  const route=makeQueueLabRoute({now,stop:async()=>({ok:true}),fetcher:async(url,opt)=>{
    assert.equal(new URL(url).pathname,'/rest/v1/ujang_tasks');
    assert.equal(opt.method,'POST');assert.equal(opt.headers.Authorization,'Bearer user-jwt');
    const row=JSON.parse(opt.body);assert.equal(row.owner_id,ownerId);assert.deepEqual(row.result,{nxa_action:{type:'research',topic:'crm-umkm'}});
    return Response.json([{id:row.id,status:row.status}]);
  }});
  const result=await call(route);assert.equal(result.status,202);assert.equal(result.data.status,'QUEUED');
  assert.equal('commit_sha' in result.data,false);
});
test('duplicates return existing status instead of claiming to have queued again',async()=>{
  let calls=0;
  const row=buildLabRequest(ownerId,body,now());
  const route=makeQueueLabRoute({now,stop:async()=>({ok:true}),fetcher:async(url,opt)=>{
    if(++calls===1)return Response.json([]);
    assert.equal(opt.method,'GET');assert.equal(new URL(url).searchParams.get('owner_id'),'eq.'+ownerId);
    return Response.json([{...row,status:'FAILED'}]);
  }});
  const result=await call(route);assert.equal(result.data.status,'ALREADY_EXISTS');assert.equal(result.data.taskStatus,'FAILED');
});
test('unconfirmed or malformed database writes never report success',async()=>{
  const route=makeQueueLabRoute({now,stop:async()=>({ok:true}),fetcher:async()=>new Response('unexpected')});
  assert.deepEqual(await call(route),{status:503,data:{ok:false,status:'NXA_QUEUE_UNCONFIRMED'}});
});
