import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import gate,{classifyRisk} from '../api/policy-gate.js';
import search from '../api/search.js';
import github from '../api/github.js';
import platform from '../api/platform-adapters.js';

Object.assign(process.env,{SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture',UJANG_OWNER_USER_ID:'owner',UJANG_OWNER_EMAIL:'owner@example.invalid',GOOGLE_CSE_API_KEY:'',GOOGLE_CSE_CX:''});
let stop=false,master=false,providers=0,approvalRequests=0,githubWrites=0;
global.fetch=async (url,init={})=>{
 if(url.includes('/auth/v1/user'))return Response.json({id:'owner',email:'owner@example.invalid'});
 if(url.includes('/ujang_settings'))return Response.json([{emergency_stopped:stop}]);
 if(url.includes('/ujang_connector_runtime_controls'))return Response.json([{master_stop:master}]);
 if(url.includes('/ujang_agents'))return Response.json([]);
 if(url.includes('/rest/v1/ujang_approvals')){
  approvalRequests++;
  return Response.json(init.method==='POST'?[{id:'draft-approval-fixture'}]:[]);
 }
 if(url.includes('/rest/v1/'))return Response.json({});
 providers++;
 if(url.startsWith('https://api.github.com/') && ['POST','PUT','PATCH','DELETE'].includes(init.method)) githubWrites++;
 if(url==='https://api.github.com/user')return Response.json({login:'fixture'});
 if(url.includes('news.google.com'))return new Response(['javascript:alert(1)','https://example.org/a','https://example.org/a#b'].map(x=>'<item><title>Ujang demo</title><link>'+x+'</link></item>').join(''));
 return new Response('',{status:503});
};
async function run(handler,body={},token=true){
 const res={setHeader(){},status(n){this.code=n;return this},json(data){return data}};
 return handler({headers:token?{authorization:'Bearer fixture'}:{},method:'POST',body},res);
}
test('Owner tools protect system files and keep only draft approval requests',async()=>{
 const previous=process.env.GITHUB_TOKEN;
 process.env.GITHUB_TOKEN='fixture-github-token';
 const before=approvalRequests, previousProviderCount=providers;
 const args={repo:process.env.UJANG_GITHUB_REPO||'Saferaziq/autonomous-ai-agent-system',branch:'ujang/drafts',content:'# Plan',message:'Draft'};
 try {
  for(const action of ['create_repo','upsert_file'])assert.equal((await run(github,{action,approved:true})).status,'GITHUB_EXPLORER_READ_ONLY');
  assert.equal((await run(github,{action:'status'})).status,'VERIFIED');
  for(const path of ['ujang.html','public/ujang.html','api/ai.js','cloudflare/worker.mjs','supabase/migrations/next.sql','.github/workflows/release.yml','.env','docs/ujang-drafts/README.js']){
   assert.equal((await run(platform,{action:'request_approval',requested_action:'github_write_file',args:{...args,path}})).status,'PROTECTED_REPO_TARGET');
   assert.equal((await run(platform,{action:'github_write_file',...args,path,approval_id:'old-approval'})).status,'PROTECTED_REPO_TARGET');
  }
  assert.equal(approvalRequests,before);
  const draft={...args,path:'docs/ujang-drafts/market/plan.md'};
  assert.equal((await run(platform,{action:'request_approval',requested_action:'github_write_file',args:draft})).status,'WAITING APPROVAL');
  assert.equal((await run(platform,{action:'github_write_file',...draft})).status,'WAITING_APPROVAL_OR_PAYLOAD_MISMATCH');
  assert.equal(githubWrites,0);
 } finally {
  if(previous===undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN=previous;
  providers=previousProviderCount;
 }
});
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
 const read={select:()=>read,eq:()=>read,single:async()=>({data:skill})};
 ctx.state.supabase.from=()=>read;
 assert.equal(skill.status,'DRAFT');
 assert.equal(ctx.evaluateTextSkill(skill).score,100);
 await assert.rejects(ctx.skillCommand([null,'gunakan','kapital\nhello'],'x'));
 skill.status='ACTIVE';skill.quality_score=100;skill.evidence='TEXT_V1:fixture';
 await assert.rejects(ctx.skillCommand([null,'gunakan','kapital\nhello'],'x'));
 skill.evidence=await ctx.skillEvidence(skill,ctx.evaluateTextSkill(skill));
 assert.equal(await ctx.approvedTextSkill({...skill,version:'2.0'}),false);
 assert.equal(await ctx.approvedTextSkill({...skill,owner_id:'other'}),false);
 const changed={...skill,test_cases:[{input:'a',expected:'A'},{input:'z',expected:'Z'}]};
 assert.equal(await ctx.approvedTextSkill(changed),false);
 const examples=[{input:'(0812) 3456-7890',expected:'6281234567890'},{input:'0813-2200-7788',expected:'6281322007788'},{input:'0812 444 7777',expected:'628124447777'}];
 const method=ctx.learnTextRecipe(examples);
 assert.equal(method,'digits|phoneID');
 assert.equal(ctx.transformText(method,examples[2].input),examples[2].expected);
 examples[2].expected='wrong';
 assert.equal(ctx.learnTextRecipe(examples),method);
 assert.equal(ctx.evaluateTextSkill({...skill,dependencies:{recipe:method},test_cases:examples}).score,66);
 assert.equal(ctx.transformText('upper|constructor','x'),null);
 assert.equal(ctx.transformText('upper|upper|upper|upper','x'),null);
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
test('Owner preflight checks operation, role, execution ID and STOP without granting writes',async()=>{
 const body={action:'owner_core_preflight',execution_id:'EX-1234-ABCD',args:{resource:'memory',operation:'record'}};
 const check=await run(gate,body);
 assert.equal(check.scope,'SESSION_AND_STOP_ONLY');
 assert.equal(check.execution_id,body.execution_id);
 for(const change of [{agent_role:'OWNER'},{division:'MASTER'},{execution_id:''},{args:{resource:'skill',operation:'write'}},{args:{...body.args,extra:true}}])assert.equal((await run(gate,{...body,...change})).allowed,false);
 assert.equal((await run(gate,{action:'save_memory'})).status,'WAITING_APPROVAL');
 master=true;
 try {assert.equal((await run(gate,body)).allowed,false)} finally {master=false}
});
test('reject ambiguous or nested tool envelopes and mask credentials',()=>{
 const parser=src.slice(src.indexOf('function parseAgentToolResponse('),src.indexOf('function getUjangTtsVoices('));
 const mask=src.slice(src.indexOf('function redactConversationSecrets('),src.indexOf('async function executeAgentTool('));
 const c=vm.createContext({});vm.runInContext(mask+parser,c);
 for(const payload of ['{"tool_calls":[{}]}','{"tool":"web_search","args":{},"extra":true}','{"data":{"tool":"web_search"}}','{"function_call":{"name":"x"}}']){
  assert.equal(c.parseAgentToolResponse(payload).kind,'invalid_tool');
  assert(!c.safeAssistantChatText(payload).includes('{'));
 }
 assert.equal(c.parseAgentToolResponse('{"tool":"web_search","args":{"query":"qa"}}').kind,'tool');
 assert.equal(c.safeAssistantChatText('Selamat pagi'),'Selamat pagi');
 assert(!c.safeAssistantChatText('sb_secret_01234567890123456').includes('012345'));
});
test('Owner memory success requires matching scoped readback in the same session',async()=>{
 const row={id:'row',owner_id:'owner',content:'test',category:'QA',is_expired:false};
 let receipt={data:'row'};
 const query={select:()=>query,is:()=>query,eq:()=>query,single:async()=>({data:row})};
 const state={user:{id:'owner'},schemaReady:true,memory:[],supabase:{rpc:async()=>receipt,from:()=>query}};
 const c=vm.createContext({state,redactConversationSecrets:x=>x,checkCoreSession:async()=>{}});
 vm.runInContext(src.slice(src.indexOf('async function writeOwnerMemory('),src.indexOf('async function initSupabase(')),c);
 assert(await c.saveUniqueMemory('QA','test'));
 for (const prop of ['tenant_id','company_id','is_expired','owner_id','content','category']){
  const before=row[prop];row[prop]='invalid';assert.equal(await c.saveUniqueMemory('QA','test'),false);row[prop]=before;
 }
 receipt={error:true};assert.equal(await c.saveUniqueMemory('QA','test'),false);
 state.supabase.rpc=async()=>{state.user.id='changed';return {data:'row'}};
 assert.equal(await c.saveUniqueMemory('QA','test'),false);
});
test('search rejects credential-shaped queries before external requests',async()=>{
 const before=providers;
 for(const q of ['','api_key=test','client_secret:fixture','github_pat_0123456789012345','a'.repeat(501)]){
   assert.equal((await run(search,{q})).status,'INVALID_QUERY');
 }
 assert.equal(providers,before);
});
test('fallback keeps source attribution when a news feed is down',async()=>{
 const original=global.fetch;
 global.fetch=async url=>{
   if(url.includes('www.bing.com/search'))return new Response('<item><title>Indonesia</title><link>https://example.org/id</link><pubDate>Thu, 01 Jan 2026 00:00:00 GMT</pubDate></item>');
   if(url.includes('news.google.com'))throw Error('offline');
   return original(url);
 };
 try{
  const r=await run(search,{q:'Indonesia'});
  assert.equal(r.count,1);
  assert.equal(r.results[0].published_at,'2026-01-01T00:00:00.000Z');
  assert.equal(r.results[0].category,'web');
  assert(r.diagnostics.some(x=>x.provider==='google_news_rss' && x.outcome==='ERROR'));
 }finally{global.fetch=original}
});
