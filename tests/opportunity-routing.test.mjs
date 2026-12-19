import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {readdirSync, readFileSync} from 'node:fs';
const file=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('special view routes first; normal feed and browser behavior stay on their old handlers',()=>{
 const r=JSON.parse(file('vercel.json')).rewrites.filter(r=>r.source==='/api/nxa-autonomous-feed');
 assert.ok(r.length>=2);
 assert.deepEqual(r[0].has,[{type:'query',key:'view',value:'opportunities'}]);
 assert.equal(r[0].destination,'/api/browse?nxa_view=opportunity-drafts&view=opportunities');
 assert.equal(r[r.length-1].destination,'/api/agent-runtime?ujang_route=nxa-autonomous-feed');
 assert.match(file('api/browse.js'),/return browse\(req,res\)/);
});
test('Vercel Hobby 12-function limit and lib/ujang/security.js imports stay valid',async()=>{
 const apiFns=readdirSync(new URL('../api',import.meta.url)).filter(f=>f.endsWith('.js')&&!f.startsWith('_'));
 assert.ok(apiFns.length<=12,`Expected <= 12 Vercel Hobby functions in api/, found ${apiFns.length}: ${apiFns.join(', ')}`);
 const route=await import('../lib/ujang/opportunity-feed-route.js');
 const browse=await import('../api/browse.js');
 assert.equal(typeof route.default,'function');
 assert.equal(typeof browse.default,'function');
});
test('NXA dashboard and inline chat runtime align with NXA capabilities and preserve guardrails',()=>{
 const html=file('nxa-autonomous.html');
 assert.equal(html,file('public/nxa-autonomous.html'));
 assert.doesNotMatch(html,/window\.(alert|confirm)\(/);
 for(const asset of ['/nxa-dash-a.css','/nxa-dash-b.css','/nxa-dash-boot.js','/nxa-ops-1.js','/nxa-ops-2.js','/nxa-ops-3.js','/nxa-core-1.js','/nxa-core-2.js','/nxa-core-3.js']){
  assert.ok(html.includes(asset),`Expected link/script ${asset} in nxa-autonomous.html`);
 }

 const boot=file('nxa-dash-boot.js');
 assert.equal(boot,file('public/nxa-dash-boot.js'));
 assert.match(boot,/Riwayat penyesuaian skor/);
 assert.match(boot,/showModal\(\)/);
 assert.match(boot,/aria-labelledby/);
 assert.match(boot,/trigger\.isConnected\)\s*trigger\.focus|trigger\?\.isConnected\)\s*trigger\.focus/);
 assert.doesNotMatch(boot,/window\.(alert|confirm)\(/);

 for(const f of ['nxa-dash-a.css','nxa-dash-b.css','nxa-ops-1.js','nxa-ops-2.js','nxa-ops-3.js','nxa-core-1.js','nxa-core-2.js','nxa-core-3.js']){
  const body=file(f);
  assert.equal(body,file('public/'+f),`Expected ${f} to match public/${f}`);
  assert.doesNotMatch(body,/window\.(alert|confirm)\(/);
 }

 const ops1=file('nxa-ops-1.js');
 assert.match(ops1,/NXA_TABLES/);
 assert.match(ops1,/openCreateAgentDialog/);
 assert.match(ops1,/openCreateSkillDialog/);
 assert.match(ops1,/openCreateDevGoalDialog/);
 assert.match(ops1,/nxa_dev_goals/);
 assert.match(ops1,/ujang_workflows/);

 assert.match(file('nxa-core-3.js'),/__bootNxaChat/);

 const r2=file('nxa-chat-inline-r2.js');
 assert.equal(r2,file('public/nxa-chat-inline-r2.js'));
 assert.match(r2,/\/nxa-chat-inline-r4\.js/);
 assert.match(r2,/"create_agent"/);
 assert.match(r2,/"create_skill"/);
 assert.match(r2,/"queue_dev_goal"/);
 assert.match(r2,/checkCoreSession\(gateOwner,pref\[0\],pref\[1\]\)/);
 for(const blocked of ['kas_entries','hrd_settings','employees','payslips','leave_requests','technician_assets','transfer_ownership','modify_owner_identity']){
  assert.ok(r2.includes(blocked),`Expected blocked identifier ${blocked} in nxa-chat-inline-r2.js`);
 }
});



test('public page reader returns bounded evidence and rejects a redirect to a private address', async () => {
 const {readPublicPage}=await import('../lib/ujang/browse-route.js');
 const hosts=[];
 const resolveHost=async host=>[{address:host==='private.example.com'?'10.0.0.1':'93.184.216.34'}];
 const request=async (url,address)=>{
  hosts.push(url.hostname);
  assert.equal(address,'93.184.216.34');
  if(url.pathname==='/redirect')return Object.assign(Readable.from([]),{
   statusCode:302,headers:{location:'https://private.example.com/'}
  });
  return Object.assign(Readable.from([Buffer.from('<title>Public page</title><script>hidden()</script><p>Evidence</p>')]),{
   statusCode:200,headers:{'content-type':'text/html'}
  });
 };
 const result=await readPublicPage('https://example.com/',{resolveHost,request});
 assert.equal(result.status,'VERIFIED');
 assert.equal(result.title,'Public page');
 assert.match(result.text,/Evidence/);
 assert.doesNotMatch(result.text,/hidden/);
 await assert.rejects(readPublicPage('https://example.com/redirect',{resolveHost,request}),/URL_BLOCKED/);
 await assert.rejects(readPublicPage('https://nexaflow-kas.vercel.app/',{resolveHost,request}),/URL_BLOCKED/);
 assert.deepEqual(hosts,['example.com','example.com']);
});

test('ISP fallback labels reviewed official references separately from live results', async () => {
 const { searchPublicSources } = await import('../lib/ujang/search-sources.js');
 const originalFetch = globalThis.fetch;
 globalThis.fetch = async () => new Response('', {status:503});
 try {
  const result = await searchPublicSources('layanan pelanggan dan tiket gangguan untuk ISP kecil Indonesia');
  assert.equal(result.status,'RESULTS_FOUND');
  assert.equal(result.results.length,2);
  assert.ok(result.results.every(item => item.category==='reviewed_official_reference' &&
   item.source_kind==='reference' && /belum terverifikasi/.test(item.snippet)));
  assert.equal((await searchPublicSources('kerajinan tanah liat')).status,'EMPTY');
 } finally { globalThis.fetch=originalFetch; }
});

test('chat allows one bounded retry for transient AI inference and never retries workflow inference', async () => {
 const vm = await import('node:vm');
 const source = file('nxa-chat-inline-r4.js');
 const begin = source.indexOf('async function requestNxaAi(');
 const end = source.indexOf('function rejectModelToolReceipt(', begin);
 assert.ok(begin >= 0 && end > begin);
 const retry = vm.runInNewContext(source.slice(begin, end) + '\nrequestNxaAi', { AbortSignal });
 const unavailable = {ok:false,status:502,json:async()=>({
   ok:false,retryable:true,failure_code:'PROVIDER_UNAVAILABLE',fallback_unconfigured:true
 })};
 let count=0;
 const progress=[];
 const options={
   request: async()=>++count < 2 ? unavailable : {ok:true,status:200,json:async()=>({ok:true,text:'ready'})},
   pause: async()=>{},
   progress: attempt=>progress.push(attempt)
 };
 assert.equal((await retry({},'test-token',options)).text,'ready');
 assert.deepEqual(progress,[1]);
 count=0;
 await assert.rejects(retry({},'test-token',{...options,request:async()=>{count++;return unavailable;}}),
   error=>error.code==='PROVIDER_UNAVAILABLE' && /1 percobaan ulang/.test(error.message));
 assert.equal(count,2);
 count=0;
 await assert.rejects(retry({},'test-token',{...options,workflow:true,request:async()=>{count++;return unavailable;}}),
   error=>error.retryable===true && /HTTP 502/.test(error.message));
 assert.equal(count,1);
 count=0;
 await assert.rejects(retry({},'test-token',{...options,request:async()=>{count++;return {ok:false,status:403,json:async()=>({status:'BLOCKED'})};}}),
   error=>error.code==='CHAT_BLOCKED');
 assert.equal(count,1);
 count=0;
 let allowed=true;
 await assert.rejects(retry({},'test-token',{...options,current:()=>allowed,pause:async()=>{allowed=false;},
   request:async()=>{count++;return unavailable;}}), error=>error.code==='CHAT_BLOCKED');
 assert.equal(count,1);
});
