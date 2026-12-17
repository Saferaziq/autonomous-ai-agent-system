import test from 'node:test';
import assert from 'node:assert/strict';
import {drainFlows,safeDraft} from '../lib/ujang/flow-worker.js';

test('worker continues without DOM, retries, relays only text and checks agent stop',async()=>{
 const c={sbUrl:'https://fixture.invalid',sbAnon:'anon',bearer:'fixture'};
 let stopped=false,queue=['one','two'],input='first',attempts=0,now=0,due=1000;
 const events=[];
 global.fetch=async(url,opts)=>{
  const json=Response.json;
  if(url.includes('rpc/ujang_flow')){
   const {p_op,p_data}=JSON.parse(opts.body);
   if(p_op==='claim')return json(!queue.length||due>now?null:{id:'run',agent:queue[0],role:'writer',text:input,lease:'test'});
   events.push(p_op);
   if(p_op==='retry'){due=now+15000;return json('RETRY');}
   input=p_data.text;queue.shift();return json(queue.length?'QUEUED':'COMPLETED');
  }
  if(url.includes('ujang_flow_runs'))return json(queue.length?[{id:'run',due:new Date(due).toISOString(),status:'QUEUED'}]:[]);
  if(url.includes('ujang_settings'))return json([{emergency_stopped:false}]);
  if(url.includes('ujang_connector_runtime_controls'))return json([{master_stop:false}]);
  if(url.includes('ujang_agents'))return json([{id:queue[0],status:stopped?'STANDBY':'ACTIVE'}]);
  throw Error('unexpected endpoint');
 };
 const run=()=>drainFlows(c,'owner',async text=>{
   if(!attempts++)throw Error('transient');
   return {text:text+' '+queue[0],provider:'fixture',model:'fixture'};
 },{now:()=>now,sleep:async ms=>{now+=ms}});
 assert.equal(await run(),1);assert.equal(input,'first one two');assert.equal(now,16000);
 assert.deepEqual(events,['retry','finish','finish']);
 queue=['three'];stopped=true;
 await assert.rejects(run(),/WORKER_STOPPED/);
 assert.equal(attempts,3);
 for(const msg of ['','{"tool":"external"}','Bearer secret','password=test','x'.repeat(6001)])assert.equal(safeDraft(msg),false);
});
