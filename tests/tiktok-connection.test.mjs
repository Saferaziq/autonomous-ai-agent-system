import assert from 'node:assert/strict';
import {test} from 'node:test';
import handler, {encryptSecret} from '../api/connectors.js';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const token = 'FAKE_TEST_TIKTOK_TOKEN_DO_NOT_USE';
const advertiser = '1234567890123456789';
const owner = 'test-owner';
Object.assign(process.env, {
  SUPABASE_URL: 'https://lhqinxxgwsrduzdcxpox.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon',
  UJANG_OWNER_USER_ID: owner, UJANG_OWNER_EMAIL: 'test@example.com',
  UJANG_VAULT_KEY: 'test-only-key-not-real-01234567890123456789'
});
const row = encryptSecret(token);
function fakeResponse(data, status=200) {
  return new Response(JSON.stringify(data), {status, headers:{'Content-Type':'application/json'}});
}
async function run({body={action:'tiktok_connection_test',advertiser_id:advertiser}, method='POST', auth=true, wrongOwner=false,
  emergency=false, master=false, stopUnknown=false, vault=[row], upstream={code:0,data:{list:[]}}, http=200,
  accountInfo, vaultDown=false, unreachable=false, badOrigin=false}={}) {
  let providerCalls=0, vaultCalls=0;
  const orig=globalThis.fetch;
  globalThis.fetch=async (url, options) => {
    const u=new URL(url);
    if(u.hostname==='lhqinxxgwsrduzdcxpox.supabase.co') {
      if(u.pathname==='/auth/v1/user') return fakeResponse({id:wrongOwner?'other':owner,email:'test@example.com'});
      if(u.pathname.endsWith('/ujang_settings')) return fakeResponse(stopUnknown?[]:[{emergency_stopped:emergency}]);
      if(u.pathname.endsWith('/ujang_connector_runtime_controls')) return fakeResponse([{master_stop:master}]);
      if(u.pathname.endsWith('/ujang_secrets_vault')) {
        vaultCalls++;
        assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
        assert.equal(u.searchParams.get('secret_key'),'eq.NXA_SOCIAL_TIKTOK');
        assert.equal(options.headers.Authorization,'Bearer owner-session');
        assert.equal(options.method,undefined);
        return fakeResponse(vault,vaultDown?503:200);
      }
    }
    providerCalls++;
    assert.equal(u.origin,'https://business-api.tiktok.com');
    assert.equal(options.headers['Access-Token'],token);
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.ok(!String(url).includes(token));
    if (u.pathname === '/open_api/v1.3/advertiser/info/') {
      assert.equal(upstream.code,40001);
      assert.deepEqual(JSON.parse(u.searchParams.get('advertiser_ids')),[advertiser]);
      assert.deepEqual(JSON.parse(u.searchParams.get('fields')),['advertiser_id']);
      if (!accountInfo) throw Error('account info unavailable');
      return fakeResponse(accountInfo);
    }
    assert.equal(u.pathname,'/open_api/v1.3/report/integrated/get/');
    assert.equal(u.searchParams.get('advertiser_id'),advertiser);
    assert.equal(u.searchParams.get('report_type'),'BASIC');
    assert.equal(u.searchParams.get('data_level'),'AUCTION_AD');
    assert.deepEqual(JSON.parse(u.searchParams.get('metrics')),['spend']);
    if(unreachable) throw new Error('mock network error '+token);
    return fakeResponse(upstream,http);
  };
  const res={headers:{},statusCode:null,data:null,setHeader(k,v){this.headers[k]=v},status(code){this.statusCode=code;return this},json(data){this.data=data;return this},end(){return this}};
  try {
    await handler({method,body,query:body,headers:{origin:badOrigin?'https://unknown.example':'http://localhost:3000',...(auth?{authorization:'Bearer owner-session'}:{})}},res);
    assert.ok(!JSON.stringify(res.data).includes(token));
    return {...res,providerCalls,vaultCalls};
  } finally {globalThis.fetch=orig}
}
test('real API contract, scope, owner-bound vault, empty report success',async()=>{
  const r=await run();
  assert.equal(r.statusCode,200);assert.equal(r.data.ok,true);
  assert.equal(r.data.scope,'TIKTOK_AD_INSIGHT_REPORT_ONLY');
  assert.equal(r.data.advertiser_id,advertiser);
  assert.ok(Number.isFinite(Date.parse(r.data.checked_at)));
  assert.equal(r.headers['Cache-Control'],'no-store');
  assert.equal(r.providerCalls,1);
});
test('HTTP 200 API rejection never verified or raw error exposed',async()=>{
  const r=await run({upstream:{code:40101,message:token,data:{list:[]}}});
  assert.equal(r.data.ok,false);assert.equal(r.data.tiktok_code,40101);
  assert.equal(r.data.status,'TIKTOK_NOT_VERIFIED');
});
test('TikTok 40001 distinguishes confirmed account access from an unconfirmed account grant',async()=>{
  for (const [accountInfo, status] of [
    [{code:0,data:{list:[{advertiser_id:advertiser,private_data:token}]}},'TIKTOK_REPORT_PERMISSION_DENIED'],
    [{code:0,data:{list:[{advertiser_id:'999'}]}},'TIKTOK_ADVERTISER_ACCESS_UNCONFIRMED'],
    [{code:40001,message:token},'TIKTOK_ADVERTISER_ACCESS_UNCONFIRMED'],
    [{code:40105,message:token},'TIKTOK_TOKEN_INVALID'],
    [null,'TIKTOK_NOT_VERIFIED']
  ]) {
    const r=await run({upstream:{code:40001,message:token},accountInfo});
    assert.deepEqual(r.data,{ok:false,status,http_status:200,tiktok_code:40001});
    assert.equal(r.providerCalls,2);
  }
});
test('HTTP rejection and malformed report fail closed',async()=>{
  for(const options of [{http:403},{upstream:{code:0,data:{}}},{upstream:{code:'0',data:{list:[]}}}]){
    assert.equal((await run(options)).data.ok,false);
  }
});
test('bad advertiser ID, missing token and unavailable vault never contact provider',async()=>{
  for(const [options,status] of [
    [{body:{action:'tiktok_connection_test',advertiser_id:'not-an-id'}},'TIKTOK_ADVERTISER_ID_INVALID'],
    [{vault:[]},'TIKTOK_TOKEN_MISSING'],
    [{vault:[{...row,auth_tag_hex:'00'}]},'TIKTOK_VAULT_UNAVAILABLE'],
    [{vaultDown:true},'TIKTOK_VAULT_UNAVAILABLE'],
    [{vault:[row,row]},'TIKTOK_VAULT_UNAVAILABLE']
  ]){
    const r=await run(options);assert.equal(r.data.status,status);assert.equal(r.providerCalls,0);
  }
});
test('owner, CORS, POST-only and STOP guard prevent any TikTok or vault request',async()=>{
  for(const options of [{auth:false},{wrongOwner:true},{emergency:true},{master:true},{stopUnknown:true},{method:'GET'},{badOrigin:true}]){
    const r=await run(options);assert.equal(r.data.ok,false);
    assert.equal(r.vaultCalls,0);assert.equal(r.providerCalls,0);
  }
});
test('network failure returns sanitized status',async()=>{
  const r=await run({unreachable:true});assert.equal(r.data.status,'TIKTOK_UNREACHABLE');
});
test('both UI bundles identical and modal reports only verified matching advertiser',async()=>{
  const s=await readFile(new URL('../nxa-core-2.js',import.meta.url),'utf8');
  assert.equal(s,await readFile(new URL('../public/nxa-core-2.js',import.meta.url),'utf8'));
  const start=s.indexOf('function tiktokTestText('), end=s.indexOf('function openSocialCredentials(',start);
  const ctx=vm.createContext({I:()=> '19 Des 2026'});
  vm.runInContext(s.slice(start,end),ctx);
  const good={ok:true,status:'VERIFIED',scope:'TIKTOK_AD_INSIGHT_REPORT_ONLY',advertiser_id:advertiser,checked_at:'2026-12-19T00:00:00Z'};
  assert.match(ctx.tiktokTestText(good,advertiser),/^Terverifikasi · Consolidated Report/);
  assert.match(ctx.tiktokTestText({ok:false,status:'TIKTOK_REPORT_PERMISSION_DENIED',tiktok_code:40001},advertiser),/Akses akun iklan terverifikasi.*Consolidated Report/);
  assert.match(ctx.tiktokTestText({ok:false,status:'TIKTOK_ADVERTISER_ACCESS_UNCONFIRMED',tiktok_code:40001},advertiser),/belum mengonfirmasi akses token/);
  assert.doesNotMatch(ctx.tiktokTestText({...good,advertiser_id:'7'},advertiser),/^Terverifikasi/);
  assert.doesNotMatch(ctx.tiktokTestText({...good,scope:'DM'},advertiser),/^Terverifikasi/);
  assert.match(s,/Uji koneksi TikTok/);
  assert.match(s,/action:\s*"tiktok_connection_test",\s*advertiser_id:\s*advertiserId/);
});

test('TikTok modal tests stored credentials without re-entering token and clears stale results',async()=>{
  const s=await readFile(new URL('../nxa-core-2.js',import.meta.url),'utf8');
  class Element {
    constructor(tag,text=''){this.tag=tag;this.textContent=text;this.value='';this.children=[];this.events={};this.disabled=false;this.isConnected=true;this.open=false}
    append(...children){this.children.push(...children)}
    setAttribute(){}
    addEventListener(name,callback){this.events[name]=callback}
    focus(){}
    showModal(){this.open=true}
    close(){this.open=false;this.events.close?.()}
    remove(){this.isConnected=false}
    reset(){for(const x of this.walk())if(x.tag==='input')x.value=''}
    *walk(){yield this;for(const child of this.children)yield* child.walk()}
  }
  const root=new Element('body'), calls=[];
  const make=(tag,text)=>new Element(tag,text);
  const info={ownerId:owner,token:'owner-session'};
  const ctx=vm.createContext({
    u:make,c:text=>make('p',text),H:(label,input)=>{const e=make('label',label);e.append(input);return e},
    A:(text,onclick)=>Object.assign(make('button',text),{onclick}),
    document:{body:root},w:true,z:()=>info,socialSessionIdentity:()=>owner,
    socialCredentialFields:{tiktok:[['token','Access token TikTok']]},
    AbortSignal,I:()=> '19 Des 2026',P:{loadRegistry:async()=>{}},
    fetch:async(url,opts)=>{
      const body=JSON.parse(opts.body);
      calls.push({url,session:opts.headers.Authorization,body});
      if(body.action==='social_credentials_save') return fakeResponse({ok:true,status:'SOCIAL_CREDENTIALS_SAVED'});
      return fakeResponse({ok:true,status:'VERIFIED',scope:'TIKTOK_AD_INSIGHT_REPORT_ONLY',advertiser_id:body.advertiser_id,checked_at:'2026-12-19T00:00:00Z'});
    }
  });
  vm.runInContext(s.slice(s.indexOf('const TIKTOK_CALLBACK_URL'),s.indexOf('function ta(e)')) ,ctx);
  ctx.openSocialCredentials(make('button'), 'tiktok','TikTok');
  const dialog=root.children[0], all=[...dialog.walk()];
  const testButton=all.find(x=>x.textContent==='Uji koneksi TikTok');
  const id=all.find(x=>x.placeholder==='ID akun iklan TikTok');
  const password=all.find(x=>x.tag==='label'&&x.textContent==='Access token TikTok').children[0];
  const form=all.find(x=>x.tag==='form');
  const note=all.find(x=>x.textContent==='Belum diuji pada panel ini.');
  const advanced=dialog.children.find(x=>x.tag==='details');
  assert.ok(dialog.children.includes(form),'manual access token form is visible by default');
  assert.ok(advanced && !advanced.open,'OAuth details are collapsed by default');
  assert.ok(dialog.children.indexOf(form)<dialog.children.indexOf(advanced));
  assert.ok([...advanced.walk()].some(x=>x.textContent==='App Secret'));
  assert.ok(![...form.walk()].some(x=>x.textContent==='App Secret'));
  assert.ok(![...advanced.walk()].includes(testButton),'connection test stays outside advanced settings');
  assert.equal(testButton.type,'button');
  await testButton.onclick();assert.equal(calls.length,0);
  id.value=advertiser;
  await testButton.onclick();assert.equal(calls.length,1);
  assert.equal(calls[0].body.action,'tiktok_connection_test');assert.equal(calls[0].body.advertiser_id,advertiser);
  assert.equal(Object.hasOwn(calls[0].body,'token'),false);
  assert.match(note.textContent,/^Terverifikasi/);
  password.value='new-fake-token';password.events.input();
  assert.doesNotMatch(note.textContent,/^Terverifikasi/);
  await testButton.onclick();assert.equal(calls.length,1);
  await form.onsubmit({preventDefault(){}});
  assert.equal(calls[1].body.action,'social_credentials_save');assert.equal(password.value,'');
  assert.match(note.textContent,/Token tersimpan/);
  await testButton.onclick();assert.equal(calls.length,3);
  id.value='987';id.events.input();
  assert.doesNotMatch(note.textContent,/^Terverifikasi/);
});
