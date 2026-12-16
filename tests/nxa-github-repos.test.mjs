import test from 'node:test';
import assert from 'node:assert/strict';
import {readNxaRepos} from '../lib/ujang/nxa-github-repos.mjs';

test('no requests when session or configured token is missing', async()=>{
  const fetcher=()=>assert.fail('unexpected network');
  assert.equal((await readNxaRepos({ownerVerified:false,token:'fixture',fetcher})).body.status,'OWNER_REQUIRED');
  assert.equal((await readNxaRepos({ownerVerified:true,fetcher})).body.status,'MISSING_CONFIG');
});
test('only GET on both pinned repos; never takes arbitrary URL, repo or branch', async()=>{
  const seen=[];
  const fetcher=async (url,o)=>{
    assert.equal(o.method,'GET'); assert.equal(o.redirect,'error');
    seen.push(url);
    return {ok:true,json:async()=>({full_name:url.split('/repos/')[1],private:true,default_branch:'main'})};
  };
  const r=await readNxaRepos({ownerVerified:true,token:'fixture',fetcher,repo:'Other/private',command:'git push'});
  assert.deepEqual(seen,[
    'https://api.github.com/repos/Saferaziq/autonomous-ai-agent-system',
    'https://api.github.com/repos/Saferaziq/ujang-cron-worker'
  ]);
  assert.equal(r.body.status,'VERIFIED');
  assert.equal(r.body.count,2);
  assert.doesNotMatch(JSON.stringify(r),/fixture|Other/);
});
test('one inaccessible private repo does not hide verified result or imply permission', async()=>{
  const fetcher=async (url)=>url.endsWith('/ujang-cron-worker')?{ok:false,status:404}:
    {ok:true,json:async()=>({full_name:'Saferaziq/autonomous-ai-agent-system',private:false,default_branch:'main'})};
  const r=await readNxaRepos({ownerVerified:true,token:'fixture',fetcher});
  assert.equal(r.http,200);
  assert.equal(r.body.status,'PARTIAL');
  assert.equal(r.body.count,1);
  assert.deepEqual(r.body.unavailable,[{full_name:'Saferaziq/ujang-cron-worker',status:'REPO_NOT_VISIBLE'}]);
});
test('credential rejection does not emit response headers or raw errors; substituted repos are rejected',async()=>{
  const denied=await readNxaRepos({ownerVerified:true,token:'secret-placeholder',fetcher:async()=>({ok:false,status:401})});
  assert.equal(denied.http,502);
  assert(denied.body.unavailable.every(e=>e.status==='CREDENTIAL_REJECTED'));
  assert.doesNotMatch(JSON.stringify(denied),/secret-placeholder/);
  const wrong=await readNxaRepos({ownerVerified:true,token:'fixture',fetcher:async()=>({
    ok:true,json:async()=>({full_name:'Other/repo',private:true,default_branch:'main'})
  })});
  assert.equal(wrong.body.count,0);
  assert(wrong.body.unavailable.every(e=>e.status==='UPSTREAM_UNCONFIRMED'));
});

test('API enforces session and blocks mutations, while owner GET returns scoped partial results', async()=>{
  const {default:handler}=await import('../api/github.js');
  const oldFetch=globalThis.fetch;
  const env={
    SUPABASE_URL:'https://nxa-fixture.invalid', SUPABASE_ANON_KEY:'fixture-anon',
    UJANG_OWNER_USER_ID:'fixture-owner', UJANG_OWNER_EMAIL:'owner@fixture.invalid',
    GITHUB_TOKEN:'fixture-github'
  };
  const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);
  const requests=[];
  globalThis.fetch=async (url,opts)=>{
    requests.push([url,opts?.method??'GET']);
    if(url==='https://nxa-fixture.invalid/auth/v1/user')return {ok:true,json:async()=>({id:'fixture-owner',email:'owner@fixture.invalid'})};
    if(url==='https://api.github.com/repos/Saferaziq/autonomous-ai-agent-system')
      return {ok:true,json:async()=>({full_name:'Saferaziq/autonomous-ai-agent-system',private:false,default_branch:'main'})};
    if(url==='https://api.github.com/repos/Saferaziq/ujang-cron-worker')return {ok:false,status:404};
    assert.fail('unexpected network route');
  };
  async function call(query,authorization) {
    let status,body;
    const response={setHeader(){},status(s){status=s;return this;},json(j){body=j;return this;}};
    await handler({method:'GET',headers:{origin:'https://autonomous-ai-agent-system.vercel.app',authorization},query},response);
    return {status,body};
  }
  try {
    assert.equal((await call({action:'list_repos'})).status,401);
    assert.equal(requests.length,0);
    assert.equal((await call({action:'create_repo'},'Bearer fixture-session')).status,403);
    assert.equal(requests.length,1);
    const result=await call({action:'list_repos'},'Bearer fixture-session');
    assert.equal(result.status,200);
    assert.equal(result.body.status,'PARTIAL');
    assert.equal(result.body.count,1);
    assert.equal(requests.filter(([url])=>url.startsWith('https://api.github.com/')).length,2);
    assert(requests.every(([,method])=>method==='GET'));
  } finally {
    globalThis.fetch=oldFetch;
    for (const [k,v] of Object.entries(old)) {
      if (v===undefined) delete process.env[k]; else process.env[k]=v;
    }
  }
});
