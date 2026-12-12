import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import gate,{classifyRisk} from '../api/policy-gate.js';
import search from '../api/search.js';

Object.assign(process.env,{SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture',UJANG_OWNER_USER_ID:'owner',UJANG_OWNER_EMAIL:'owner@example.invalid',GOOGLE_CSE_API_KEY:'',GOOGLE_CSE_CX:''});
let stop=false,master=false,providers=0;
global.fetch=async url=>{
 if(url.includes('/auth/v1/user'))return Response.json({id:'owner',email:'owner@example.invalid'});
 if(url.includes('/ujang_settings'))return Response.json([{emergency_stopped:stop}]);
 if(url.includes('/ujang_connector_runtime_controls'))return Response.json([{master_stop:master}]);
 if(url.includes('/ujang_agents'))return Response.json([]);
 if(url.includes('/rest/v1/'))return Response.json({});
 providers++;
 if(url.includes('news.google.com'))return new Response(['javascript:alert(1)','https://example.org/a','https://example.org/a#b'].map(x=>'<item><title>Ujang demo</title><link>'+x+'</link></item>').join(''));
 return new Response('',{status:503});
};
async function run(handler,body={},token=true){
 const res={setHeader(){},status(n){this.code=n;return this},json(data){return data}};
 return handler({headers:token?{authorization:'Bearer fixture'}:{},method:'POST',body},res);
}
test('gate decisions and stop controls',async()=>{
 assert.equal((await run(gate,{},false)).status,'UNAUTHORIZED');
 for(const action of ['save_memory','update_task','drive_create','manage_skill','transfer_ownership','unknown'])assert.equal(classifyRisk(action).requireApproval,true);
 for(const body of [{action:'unknown'},{action:'supabase_query',args:{table:'outside'}},{action:'web_search',division:'???'},{action:'web_search',agent_id:'missing'},{action:'update_task'},{action:'transfer_ownership'},{action:'supabase_admin',args:{action:'write'}}])assert.equal((await run(gate,body)).allowed,false);
 for(const action of ['gmail_read','gmail_list','drive_read','drive_search','web_search','connector_status'])assert.equal((await run(gate,{action})).allowed,true);
 assert.equal((await run(gate,{action:'supabase_query',args:{table:'ujang_tasks'}})).allowed,true);
 for([stop,master] of [[true,false],[false,true],[null,false]]){
  assert.equal((await run(gate,{action:'web_search'})).allowed,false);
  assert.equal((await run(search,{q:'ujang'})).ok,false);
 }
 stop=false;master=false;assert.equal(providers,0);
});
test('search strips unsafe links, duplicates and empty responses',async()=>{
 assert.equal((await run(search,{q:'password=fixture'})).status,'INVALID_QUERY');
 const result=await run(search,{q:'ujang'});
 assert.deepEqual(result.results.map(x=>x.url),['https://example.org/a']);
 assert.equal((await run(search,{q:'nonmatching'})).ok,false);
});
const src=readFileSync(new URL('../ujang.html',import.meta.url),'utf8');
test('declarative skill lifecycle in isolated context',async()=>{
 const ctx=vm.createContext({crypto,TextEncoder,state:{user:{id:'x'},skills:[],supabase:{from:()=>({insert:row=>({select:()=>({single:async()=>({data:{...row,id:'1'}})})})})}}},{codeGeneration:{strings:false,wasm:false}});
 const start=src.indexOf('const textRecipes ='),end=src.indexOf('async function checkCoreSession',start);
 assert(start>0&&end>start);
 vm.runInContext(src.slice(start,end),ctx,{timeout:300});
 const cmd=[null,'pelajari','kapital\nabc => ABC\ndEf => DEF'];
 await ctx.skillCommand(cmd,'x');
 const skill=ctx.state.skills[0];
 assert.equal(skill.status,'DRAFT');
 assert.equal(ctx.evaluateTextSkill(skill).score,100);
 await assert.rejects(ctx.skillCommand([null,'gunakan','kapital\nhello'],'x'));
 skill.status='ACTIVE';skill.evidence='TEXT_V1:fixture';
 assert.equal(await ctx.skillCommand([null,'gunakan','kapital\nhello'],'x'),'HELLO');
 skill.test_cases[1].expected='invalid';
 assert.equal(ctx.evaluateTextSkill(skill).score,50);
 await assert.rejects(ctx.skillCommand([null,'gunakan','kapital\nhello'],'x'));
 skill.dependencies.recipe='eval';
 assert.equal(ctx.evaluateTextSkill(skill),null);
});
test('preview allows only its own Vercel origin on the approved branch',async()=>{
 const {applyStrictCors}=await import('../lib/ujang/security.js');
 const host='autonomous-ai-agent-system-fixture.vercel.app';
 Object.assign(process.env,{VERCEL_ENV:'preview',VERCEL_URL:host,VERCEL_GIT_COMMIT_REF:'feat/ujang-approved-dashboard-integration'});
 const allowed=origin=>applyStrictCors({headers:{origin}},{setHeader(){}}).ok;
 assert(allowed('https://'+host));
 assert(!allowed('https://other.vercel.app'));
 process.env.VERCEL_ENV='production';
 assert(!allowed('https://'+host));
});
