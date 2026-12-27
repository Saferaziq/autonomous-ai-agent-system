import test from 'node:test';
import assert from 'node:assert/strict';
import gate from '../api/policy-gate.js';
import ai from '../api/ai.js';
Object.assign(process.env,{SUPABASE_URL:'https://lhqinxxgwsrduzdcxpox.supabase.co',SUPABASE_ANON_KEY:'fixture',UJANG_OWNER_USER_ID:'owner',UJANG_OWNER_EMAIL:'owner@example.invalid'});
const id='00000000-0000-4000-8000-000000000001';
let active=false,expired=false,stop=false;
global.fetch=async url=>{
 if(url.includes('/auth/v1/user'))return Response.json({id:'owner',email:'owner@example.invalid'});
 if(url.includes('/ujang_settings'))return Response.json([{emergency_stopped:stop}]);
 if(url.includes('/ujang_connector_runtime_controls'))return Response.json([{master_stop:false}]);
 if(url.includes('/ujang_flow_runs'))return Response.json([{step:1,agents:[id],due:new Date(Date.now()+(expired?-10000:10000))}]);
 if(url.includes('/ujang_agents'))return Response.json(active?[{id}]:[]);
 throw Error('unexpected request');
};
const run=(handler,body)=>handler({method:'POST',headers:{authorization:'Bearer fixture'},body},{setHeader(){},status(){return this},json(data){return data}});
test('workflow preflight limited to Owner operations, fails closed on STOP',async()=>{
 const check=operation=>run(gate,{action:'owner_core_preflight',args:{resource:'workflow',operation},execution_id:'EX-QA-001'});
 for(const op of ['draft','enqueue','claim','retry','finish','factory'])assert.equal((await check(op)).allowed,true);
 assert.equal((await check('publish')).allowed,false);
 stop=true;assert.equal((await check('claim')).allowed,false);stop=false;
});
test('AI rejects expired workflow leases and paused agents before inference',async()=>{
 const call=()=>run(ai,{workflow:{id,agent:id,lease:id},messages:[{role:'user',content:'test'}]});
 assert.equal((await call()).status,'AGENT_STOPPED');
 active=true;expired=true;assert.equal((await call()).status,'STALE_LEASE');
});
