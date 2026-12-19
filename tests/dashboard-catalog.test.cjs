const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createCatalog,project}=require('../lib/ujang/dashboard-catalog.cjs');
const owner='a0a0a0a0-0000-4000-8000-000000000001';
function response(){return{code:0,setHeader(){},status(n){this.code=n;return this;},json(x){this.body=x;return this;},end(){return this;}};}
function setup({valid=true}={}){
 const calls=[];
 const handler=createCatalog({verify:async()=>({ok:valid,user:{id:owner},sbUrl:'https://lhqinxxgwsrduzdcxpox.supabase.co',sbAnon:'test',bearer:'test'}),
  request:async(url,options)=>{
   calls.push([url,options]);
   const map={
    ujang_agents:[{agent_code:'LAB-1',name:'Riset NXA',status:'ACTIVE',description:'private'}],
    nxa_skill_readiness:[
     {skill_code:'SK-22',name:'Analisis klinik',status:'DRAFT',version:'1.0.0',qa_status:'ISOLATED_PASSED'},
     {skill_code:'SK-23',name:'Analisis pasar',status:'ACTIVE',version:'1.0.1',qa_status:'UNKNOWN'}
    ],
    ujang_connectors:[{slug:'github',name:'GitHub',status:'VERIFIED'},{slug:'telegram',name:'Telegram',status:'VERIFIED'}],
    ujang_social_accounts:[{provider:'instagram',status:'ACTIVE',display_name:'should not be included'},{provider:'asnet',status:'ACTIVE'}]
   };
   return Response.json(map[url.pathname.split('/').pop()]);
  }});
 return {calls,run:async(view,method='GET')=>{const r=response();await handler({query:{view},method},r);return r;}};
}
test('directory reads only owner rows, constrained columns and GET',async()=>{
 const f=setup(), r=await f.run('catalog');
 assert.equal(r.code,200);
 assert.equal(r.body.data.agents[0].label,'Riset NXA');
 assert.equal(r.body.data.skills[0].code,'SK-22');
 assert.equal(r.body.data.skills[0].qa_status,'ISOLATED_PASSED');
 assert.equal(r.body.data.skills[1].qa_status,'UNVERIFIED');
 assert.equal(f.calls.length,2);
 for(const [url,opt] of f.calls){
  assert.equal(url.searchParams.get('owner_id'),'eq.'+owner);
  assert.equal(opt.method,'GET');
  assert.doesNotMatch(url.searchParams.get('select'),/description|secret|token/);
 }
});
test('connections omit unsupported or isolated providers and private display names',async()=>{
 const f=setup(), r=await f.run('connections');assert.equal(r.body.data.connectors.length,1);
 assert.equal(r.body.data.social.length,1);
 assert.equal(r.body.data.social[0].code,'instagram');
 assert.doesNotMatch(JSON.stringify(r.body),/should not be included|telegram|asnet/i);
 assert.deepEqual(project('skill_code',[{skill_code:'SK-1',name:'audit HRD'}]),[]);
});
test('unknown query, write and unauthenticated access do not query the DB',async()=>{
 const f=setup({valid:false});
 assert.equal((await f.run('catalog','POST')).code,405);
 assert.equal((await f.run('wrong')).code,404);
 assert.equal((await f.run('catalog')).code,401);
 assert.equal(f.calls.length,0);
});
test('UI preserves legacy Chat route and uses explicit masked credential entry, existing safe read routes',()=>{
 const html=fs.readFileSync('nxa-autonomous.html','utf8');
 assert.equal(html,fs.readFileSync('public/nxa-autonomous.html','utf8'));
 const assets=Object.fromEntries(['nxa-core-1.js','nxa-core-2.js'].map(path=>{
  const source=fs.readFileSync(path,'utf8');
  assert.match(html,new RegExp('src="/'+path.replaceAll('.','\\.')+'"'));
  assert.equal(source,fs.readFileSync('public/'+path,'utf8'));
  return [path,source];
 }));
 const [services,vault]=Object.values(assets);
 assert.match(vault,/u\("input"\),\{type:"password"/);
 assert.match(vault,/k\|\|a!==h\(\)\|\|!w/);
 assert.match(services,/\/api\/agent-runtime\?workspace=service-status/);
 assert.match(services,/action:"operations_registry"/);
 assert.match(vault,/Input dinonaktifkan di preview/);
 assert.match(html,/googleLoginBtn/);
 assert.doesNotMatch(html+vault,/localStorage\.setItem\([^;]*(?:GEMINI_API_KEY|secret_key)/);
});
