import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import handler,{encryptSecret,decryptSecret} from '../api/connectors.js';

const appId='1234567890123456789', advertiserId='9876543210987654321';
const secret='FAKE_APP_SECRET_TEST_ONLY', accessToken='FAKE_ACCESS_TOKEN_TEST_ONLY', code='test-only-auth-code';
const owner='test-owner', callback='https://autonomous-ai-agent-system.vercel.app/api/tiktok/callback';
Object.assign(process.env,{SUPABASE_URL:'https://lhqinxxgwsrduzdcxpox.supabase.co',SUPABASE_ANON_KEY:'test-anon',
  UJANG_OWNER_USER_ID:owner,UJANG_OWNER_EMAIL:'test@example.com',
  UJANG_VAULT_KEY:'test-only-key-not-real-01234567890123456789'});
const key='NXA_SOCIAL_TIKTOK_OAUTH', tokenKey='NXA_SOCIAL_TIKTOK';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status});
function output(){return {headers:{},statusCode:null,data:null,setHeader(k,v){this.headers[k]=v},status(n){this.statusCode=n;return this},json(data){this.data=data;return this},send(data){this.data=data;return this},end(){return this}}}
async function scenario(fn){
  const records=new Map([[tokenKey,{...encryptSecret('original-test-token'),updated_at:'2026-06-01T00:00:00Z'}]]);
  const orig=globalThis.fetch, opts={stopped:false,master:false,owner:true,deny:false,empty:false,failSave:false,stopAfterExchange:false}, calls={exchange:0,vaultWrites:0,report:0};
  globalThis.fetch=async(url,init)=>{
    const u=new URL(url);
    if(u.origin==='https://lhqinxxgwsrduzdcxpox.supabase.co'){
      if(u.pathname==='/auth/v1/user')return json({id:opts.owner?owner:'wrong',email:'test@example.com'});
      if(u.pathname.endsWith('/ujang_settings'))return json([{emergency_stopped:opts.stopped}]);
      if(u.pathname.endsWith('/ujang_connector_runtime_controls'))return json([{master_stop:opts.master}]);
      if(u.pathname.endsWith('/ujang_secrets_vault')){
        const method=init.method||'GET';
        if(method==='GET'){assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);const id=u.searchParams.get('secret_key').slice(3);return json(records.has(id)?[records.get(id)]:[])}
        if(method==='POST'){
          const row=JSON.parse(init.body);
          assert.equal(row.owner_id,owner);assert.ok([key,tokenKey].includes(row.secret_key));
          assert.equal(row.masked_hint,'••••••');assert.ok(!init.body.includes(secret)&&!init.body.includes(accessToken)&&!init.body.includes(code));
          if(opts.failSave&&row.secret_key===tokenKey)return json({},503);
          calls.vaultWrites++;records.set(row.secret_key,row);return json([]);
        }
        if(method==='PATCH'){
          const row=JSON.parse(init.body);
          assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
          assert.equal(u.searchParams.get('secret_key'),'eq.'+key);
          const existing=records.get(key);
          if(u.searchParams.get('updated_at')!=='eq.'+existing.updated_at)return json([]);
          records.set(key,row);return json([{id:'config'}]);
        }
      }
    }
    assert.equal(u.origin,'https://business-api.tiktok.com');
    assert.equal(init.redirect,'error');
    if(u.pathname==='/open_api/v2.0/oauth2/access_token/'){
      calls.exchange++;
      assert.equal(init.method,'POST');
      assert.deepEqual(JSON.parse(init.body),{app_id:appId,secret,auth_code:code,is_long_term:true,return_advertiser_ids:true});
      assert.ok(!url.includes(secret)&&!url.includes(code));
      if(opts.stopAfterExchange)opts.stopped=true;
      if(opts.deny)return json({code:40101,message:secret});
      return json({code:0,data:{access_token:accessToken,advertiser_ids:opts.empty?[]:[advertiserId]}});
    }
    if(u.pathname==='/open_api/v1.3/report/integrated/get/'){
      calls.report++;assert.equal(init.headers['Access-Token'],accessToken);assert.equal(u.searchParams.get('advertiser_id'),advertiserId);
      return json({code:0,data:{list:[]}});
    }
    throw Error('unexpected URL');
  };
  const call=async(body,bearer='owner-session',method='POST')=>{
    const res=output();
    await handler({method,body,query:body,headers:{origin:'http://localhost:3000',...(bearer?{authorization:'Bearer '+bearer}:{})}},res);
    const raw=JSON.stringify(res.data);
    assert.ok(!raw.includes(secret)&&!raw.includes(accessToken)&&!raw.includes(code));
    return res;
  };
  const start=async()=>{const r=await call({action:'tiktok_oauth_start',app_id:appId,app_secret:secret});assert.equal(r.data.status,'TIKTOK_AUTH_STARTED');return r.data};
  const exchange=(state,bearer)=>call({action:'tiktok_oauth_exchange',state,code},bearer);
  try{await fn({records,opts,calls,call,start,exchange})}finally{globalThis.fetch=orig}
}
test('OAuth starts on official consent URL, exchanges once, encrypts token and tests report',async()=>scenario(async({start,exchange,records,calls,call})=>{
  const r=await start(),u=new URL(r.url);
  assert.equal(u.origin,'https://business-api.tiktok.com');assert.equal(u.pathname,'/portal/auth');
  assert.equal(u.searchParams.get('app_id'),appId);assert.equal(u.searchParams.get('redirect_uri'),callback);
  assert.equal(u.searchParams.get('state'),r.state);assert.match(r.state,/^[a-f0-9]{64}$/);
  assert.equal(decryptSecret(records.get(tokenKey)),'original-test-token');
  const returned=await exchange(r.state);
  assert.deepEqual(returned.data,{ok:true,status:'TIKTOK_OAUTH_TOKEN_SAVED',advertiser_ids:[advertiserId]});
  assert.equal(decryptSecret(records.get(tokenKey)),accessToken);
  assert.equal((await exchange(r.state)).data.status,'TIKTOK_AUTH_INVALID');assert.equal(calls.exchange,1);
  const verified=await call({action:'tiktok_connection_test',advertiser_id:advertiserId});
  assert.equal(verified.data.scope,'TIKTOK_AD_INSIGHT_REPORT_ONLY');assert.equal(calls.report,1);
  const again=await call({action:'tiktok_oauth_start'});assert.equal(again.data.status,'TIKTOK_AUTH_STARTED');assert.notEqual(again.data.state,r.state);
}));
test('invalid state, other session, nonowner, missing session, GET and STOP never exchange',async()=>scenario(async({start,exchange,opts,call,calls,records})=>{
  const r=await start();
  assert.equal((await exchange('a'.repeat(64))).data.status,'TIKTOK_AUTH_INVALID');
  assert.equal((await exchange(r.state,'another-session')).data.status,'TIKTOK_AUTH_INVALID');
  assert.equal((await exchange(r.state,'')).data.status,'UNAUTHORIZED');
  assert.equal((await call({action:'tiktok_oauth_exchange',state:r.state,code},'owner-session','GET')).statusCode,405);
  opts.owner=false;assert.equal((await exchange(r.state)).statusCode,403);opts.owner=true;
  opts.master=true;assert.equal((await exchange(r.state)).data.status,'LOCKDOWN');opts.master=false;
  const config=JSON.parse(decryptSecret(records.get(key)));config.expires=Date.now()-1;records.set(key,{...records.get(key),...encryptSecret(JSON.stringify(config))});
  assert.equal((await exchange(r.state)).data.status,'TIKTOK_AUTH_INVALID');assert.equal(calls.exchange,0);
}));
test('TikTok denial, missing authorized advertiser, failed Vault write, and STOP after exchange preserve original token',async()=>{
  for(const opt of ['deny','empty','failSave','stopAfterExchange'])await scenario(async({start,exchange,opts,records,calls})=>{
    const started=await start();opts[opt]=true;const r=await exchange(started.state);
    assert.equal(r.data.ok,false);assert.equal(calls.exchange,1);assert.equal(decryptSecret(records.get(tokenKey)),'original-test-token');
    assert.equal(JSON.parse(decryptSecret(records.get(key))).state,undefined);
  });
});
test('callback is inert, no secrets reflected, requires matching same-tab state and scrubs query',async()=>{
  const res=output(),state='a'.repeat(64);
  const query={tiktok_oauth_callback:'1',auth_code:code,state};
  await handler({method:'GET',query,headers:{}},res);
  assert.equal(res.statusCode,200);assert.match(res.headers['Cache-Control'],/no-store/);assert.equal(res.headers['Referrer-Policy'],'no-referrer');
  assert.match(res.headers['Content-Security-Policy'],/frame-ancestors 'none'/);
  assert.ok(!res.data.includes(code));assert.ok(!res.data.includes(state));
  const script=res.data.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];
  for(const match of [true,false]){
    const store=new Map([['nxa-tiktok-oauth-pending',JSON.stringify({state:match?state:'b'.repeat(64),expires:Date.now()+50000})]]);
    let clean=false,redirect=null;const element={textContent:''};
    const context=vm.createContext({URLSearchParams,Date,
      location:{search:'?auth_code='+code+'&code='+code+'&state='+state,pathname:'/api/tiktok/callback',replace:x=>{redirect=x}},
      history:{replaceState(){clean=true}},
      sessionStorage:{getItem:k=>store.get(k),removeItem:k=>store.delete(k),setItem:(k,v)=>store.set(k,v)},
      document:{getElementById:()=>element}});
    vm.runInContext(script,context);
    assert.ok(clean);
    if(match){assert.equal(redirect,'/nxa-autonomous.html#integrations');assert.equal(JSON.parse(store.get('nxa-tiktok-oauth-return')).code,code);assert.equal(store.has('nxa-tiktok-oauth-pending'),false)}
    else{assert.equal(redirect,null);assert.equal(store.has('nxa-tiktok-oauth-return'),false)}
  }
  const config=JSON.parse(await readFile(new URL('../vercel.json',import.meta.url),'utf8'));
  assert.ok(config.rewrites.some(r=>r.source==='/api/tiktok/callback'&&r.destination==='/api/connectors?tiktok_oauth_callback=1'));
});
test('dashboard consumes callback once, automatically tests sole advertiser and never auto-tests multiple accounts',async()=>{
  const s=await readFile(new URL('../nxa-core-2.js',import.meta.url),'utf8');
  assert.equal(s,await readFile(new URL('../public/nxa-core-2.js',import.meta.url),'utf8'));
  for(const ids of [[advertiserId],[advertiserId,'123456789']]){
    const stash=new Map([['nxa-tiktok-oauth-return',JSON.stringify({code,state:'a'.repeat(64),expires:Date.now()+50000})]]);
    const calls=[];
    const context=vm.createContext({
      w:true,z:()=>({token:'owner-session'}),socialSessionIdentity:()=>owner,AbortSignal,
      sessionStorage:{getItem:k=>stash.get(k),removeItem:k=>stash.delete(k)},I:()=> '20 Des 2026',
      fetch:async(url,opts)=>{const body=JSON.parse(opts.body);calls.push(body);
        if(body.action==='tiktok_oauth_exchange')return json({ok:true,status:'TIKTOK_OAUTH_TOKEN_SAVED',advertiser_ids:ids});
        return json({ok:true,status:'VERIFIED',scope:'TIKTOK_AD_INSIGHT_REPORT_ONLY',advertiser_id:advertiserId,checked_at:'2026-12-20T00:00:00Z'});
      }
    });
    vm.runInContext(s.slice(s.indexOf('const TIKTOK_CALLBACK_URL'),s.indexOf('function openSocialCredentials')),context);
    await context.resumeTikTokOAuth(owner);await context.resumeTikTokOAuth(owner);
    assert.equal(calls.length,ids.length===1?2:1);
    assert.equal(calls[0].action,'tiktok_oauth_exchange');
    if(ids.length===1){assert.equal(calls[1].action,'tiktok_connection_test');assert.equal(calls[1].advertiser_id,advertiserId)}
    assert.equal(stash.size,0);
  }
});
test('simultaneous exchange claims only one state',async()=>scenario(async({start,exchange,calls})=>{
  const started=await start();
  const results=await Promise.all([exchange(started.state),exchange(started.state)]);
  assert.equal(results.filter(r=>r.data.ok).length,1);
  assert.equal(calls.exchange,1);
}));
