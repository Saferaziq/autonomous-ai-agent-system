import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/worker.mjs';
test('timer consumes only due UJANG jobs, rechecks stop and retries without exposing credentials',async t=>{
 const env={UJANG_FLOW_CRON_ENABLED:'true',SUPABASE_PROJECT_REF:'lhqinxxgwsrduzdcxpox',
  SUPABASE_URL:'https://lhqinxxgwsrduzdcxpox.supabase.co',UJANG_OWNER_USER_ID:'fa2c2a90-46b7-4633-bd89-6571aa6f9e37',
  SUPABASE_SERVICE_ROLE_KEY:'fixture',GEMINI_API_KEY:'fixture'};
 let active=true,stop=false,fail=false,steps=[],requests=[],provider=0;
 t.mock.method(globalThis,'fetch',async(url,o)=>{
   const u=new URL(url);requests.push(u.pathname);
   if(u.hostname==='generativelanguage.googleapis.com'){
     provider++;
     return fail?Response.json({},{status:503}):Response.json({candidates:[{content:{parts:[{text:'Verified fixture text output.'}]}}]});
   }
   if(u.origin!==env.SUPABASE_URL)throw Error('unknown host');
   if(u.pathname.endsWith('/ujang_settings'))return Response.json([{monthly_budget_usd:5,emergency_stopped:stop}]);
   if(u.pathname.endsWith('/ujang_connector_runtime_controls'))return Response.json([{master_stop:false}]);
   if(u.pathname.endsWith('/ujang_agents'))return Response.json([]);
   if(u.pathname.endsWith('/rpc/ujang_flow')){
     const {p_op}=JSON.parse(o.body);steps.push(p_op);
     if(p_op==='claim')return Response.json({id:'fixture',lease:'lease',role:'writer',text:'draft'});
     if(p_op==='check')return Response.json(active);
     return Response.json('COMPLETED');
   }
   throw Error('out of scope');
 });
 async function tick(config=env){let task;await worker.scheduled({},config,{waitUntil:p=>task=p});await task;}
 await tick({...env,SUPABASE_URL:'https://invalid.example'});
 await tick({...env,UJANG_FLOW_CRON_ENABLED:'false'});
 assert.equal(requests.length,0);
 stop=true;await tick();assert.equal(steps.length,0);
 stop=false;active=false;await tick();assert.deepEqual(steps,['claim','check']);assert.equal(provider,0);
 active=true;steps=[];await tick();assert.deepEqual(steps,['claim','check','finish']);
 fail=true;steps=[];await tick();assert.deepEqual(steps,['claim','check','retry']);
 assert.equal(provider,2);assert.ok(requests.every(p=>!p.startsWith('/rest/')||/^\/rest\/v1\/(rpc\/)?ujang_(flow|settings|agents|connector_runtime_controls)$/.test(p)));
});
