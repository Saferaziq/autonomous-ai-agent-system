import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createHash,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {runMarketIntelligence,ownerTikTokSummary,extractCompanySignals,readCrmProspects} from '../lib/ujang/chat-market-intelligence.js';
import {extractProspectSignals} from '../lib/ujang/daily-kasir-prospects.js';

const key='fixture-only-long-vault-key-123456789',token='fixture-not-a-real-access-token';
const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',createHash('sha256').update(key).digest(),iv);
const encrypted={encrypted_value:Buffer.concat([cipher.update(token),cipher.final()]).toString('base64'),iv_hex:iv.toString('hex'),auth_tag_hex:cipher.getAuthTag().toString('hex')};
const env={UJANG_VAULT_KEY:key,UJANG_TIKTOK_ADVERTISER_ID:'123456'};
const auth={sbUrl:'https://fixture.example',sbAnon:'fixture',bearer:'fixture',user:{id:'00000000-0000-0000-0000-000000000001'}};
const profiles=[
 {product_id:'00000000-0000-0000-0000-000000000011',public_name:'NexaFlow Kasir',region:'Indonesia',segments:['Kedai kopi dan kafe','Restoran independen','Bisnis F&B multi outlet']},
 {product_id:'00000000-0000-0000-0000-000000000012',public_name:'NexaFlow Karyawan & HRD',region:'Indonesia',segments:['Perusahaan jasa dengan tim lapangan','Usaha retail multi cabang','Jaringan kafe dan restoran']},
 {product_id:'00000000-0000-0000-0000-000000000013',public_name:'Other',region:'Indonesia',segments:['a','b','c']}
];
const now=()=>new Date('2026-12-24T00:00:00Z');
const day='2026-12-24',reply=data=>({ok:true,json:async()=>data});
let saved;
const fetcher=async(url,opts={})=>{
  const u=new URL(url);
  if(u.host==='business-api.tiktok.com'){
    assert.equal(opts.headers['Access-Token'],token);
    return reply({code:0,data:{list:[{dimensions:{ad_id_v2:'fixture'},metrics:{impressions:'100',clicks:'2',spend:'1'}}],page_info:{total_number:1,total_page:1}}});
  }
  assert.equal(u.origin,auth.sbUrl);
  if(u.pathname.endsWith('ujang_marketing_profiles'))return reply(profiles);
  if(u.pathname.endsWith('ujang_projects'))return reply(profiles.map(p=>({id:p.product_id})));
  if(u.pathname.endsWith('ujang_secrets_vault'))return reply([encrypted]);
  if(u.pathname.endsWith('rpc/nxa_save_crm_candidates')){
    saved=JSON.parse(opts.body).p_candidates;return reply({status:'SAVED',saved:saved.length,existing:0});
  }
  assert.fail('unexpected DB endpoint '+u.pathname);
};
const search=async q=>{
  const kind=q.includes('instalasi')?'field':q.includes('retail toko')?'retail':q.includes('jaringan restoran')?'network':q.includes('kedai kopi Bogor')?'coffee':q.includes('restoran Bogor website')?'restaurant':q.includes('kafe restoran Bogor')?'cafe':'market';
  return {results:Array.from({length:8},(_,i)=>({url:'https://'+kind+i+'.example.org/',title:'Nama '+kind+' '+i+' Bogor kafe restoran perusahaan jasa',snippet:'Bogor situs resmi usaha kebutuhan',link_kind:'direct',source_kind:'website'})),diagnostics:[{outcome:'HTTP_OK'}]};
};
const read=async(url,{inspectStructuredData}={})=>{
  if(url.includes('perkawis'))return {ok:false};
  const host=new URL(url).hostname,kind=host.match(/^[a-z]+/)?.[0]||'company';
  const name='Nama '+host.split('.')[0];
  const type=kind==='field'?'ProfessionalService':kind==='retail'?'Store':kind==='network'?'Restaurant':'CafeOrCoffeeShop';
  const markup='<script type="application/ld+json">'+JSON.stringify({'@type':type,name,url,address:{addressLocality:'Bogor'},description:'teknisi cabang outlet'})+'</script>';
  return {ok:true,url,title:name,text:name+' Bogor layanan instalasi teknisi cabang outlet',structuredSignals:inspectStructuredData?inspectStructuredData(markup):[]};
};
const options={env,fetcher,search,read,now,day,traffic:async()=>[200,{ok:true,status:'VERIFIED',sessions:1,active_users:1}]};
test('owner TikTok report never returns vault ciphertext or token',async()=>{
  const [code,report]=await ownerTikTokSummary(auth,{env,fetcher,day});
  assert.equal(code,200);assert.equal(report.current.clicks,2);assert.ok(!JSON.stringify(report).includes(token));assert.ok(!JSON.stringify(report).includes(encrypted.encrypted_value));
});
test('scan two approved profiles, bounded shortlist, exact source provenance, explicit save only',async()=>{
  saved=undefined;
  const args={product:'all',region:'Bogor',limit:10,save:false};
  let [code,r]=await runMarketIntelligence(args,auth,options);
  assert.equal(code,200);assert.equal(r.reports.length,2);assert.equal(r.reports[0].candidates.length,10);assert.equal(r.reports[1].candidates.length,10);
  assert.equal(r.storage.status,'NOT_REQUESTED');assert.equal(saved,undefined);
  [code,r]=await runMarketIntelligence({...args,save:true},auth,options);
  assert.equal(code,200);assert.equal(r.storage.saved,20);assert.equal(saved.length,20);assert.ok(saved.every(x=>x.source_url.startsWith('https://')&&x.score<=100&&!Object.hasOwn(x,'email')));
  assert.equal(r.qualified_leads_verified,0);assert.equal(r.outreach_sent,0);
});
test('stop recheck blocks CRM write after discovery; unsupported product/limit forbidden',async()=>{
  saved=undefined;
  let calls=0;
  let [code,r]=await runMarketIntelligence({product:'all',region:'Bogor',limit:2,save:true},auth,{...options,stops:async()=>++calls===1});
  assert.equal(code,423);assert.equal(r.storage.status,'BLOCKED');assert.equal(saved,undefined);
  assert.equal((await runMarketIntelligence({product:'all',region:'Bogor',limit:99,save:true},auth,options))[0],400);
});
test('natural command catches prior Owner request and blocks implicit CRM storage',async()=>{
  const js=await readFile(new URL('../nxa-chat-inline-r4.js',import.meta.url),'utf8');
  const fn=js.slice(js.indexOf('function nxaPublicChatCommand('),js.indexOf('function formatNxaMarketingDraft('));
  const context=vm.createContext({});vm.runInContext(fn+';this.parse=nxaPublicChatCommand;',context);
  const parse=s=>JSON.parse(JSON.stringify(context.parse(s)));
  assert.deepEqual(parse('Jalankan riset pasar aktual untuk seluruh produk NexaFlow yang disetujui Owner. Temukan minimal 10 calon pelanggan nyata di Bogor. Simpan hasilnya ke CRM.'),{action:'market_intelligence_scan',args:{product:'all',region:'Bogor',limit:10,save:true}});
  assert.equal(parse('Cari 10 prospek NexaFlow Kasir di Bogor, jangan simpan di CRM').args.save,false);
  assert.deepEqual(parse('Cek TikTok Ads'),{action:'tiktok_ads_summary',args:{}});
  assert.equal(parse('Apakah TikTok Ads bisa posting komentar?'),null);
});
test('generic structured data rejects non-Bogor and non-business names',()=>{
  const item={'@type':'Store',name:'Nama Contoh',url:'https://fixture.example/',address:{addressLocality:'Bandung'}};
  const html='<script type="application/ld+json">'+JSON.stringify(item)+'</script>';
  assert.deepEqual(extractCompanySignals(html),[]);assert.deepEqual(extractProspectSignals(html),[]);
});

test('CRM evidence reader scopes both client and source to owner and active profile',async()=>{
 const row={client_id:'00000000-0000-0000-0000-000000000099',product_id:profiles[0].product_id,source_url:'https://example.org/',source_kind:'BUSINESS_SITE',status:'CANDIDATE'};
 const [code,result]=await readCrmProspects(auth,{fetcher:async(url,opts)=>{
  const u=new URL(url);
  if(u.pathname.endsWith('ujang_crm_prospect_evidence')){assert.equal(u.searchParams.get('owner_id'),'eq.'+auth.user.id);return reply([row,{...row,product_id:profiles[2].product_id}]);}
  if(u.pathname.endsWith('ujang_clients')){assert.equal(u.searchParams.get('owner_id'),'eq.'+auth.user.id);return reply([{id:row.client_id,company_name:'Fixture',stage:'PROSPECT'}]);}
  return fetcher(url,opts);
 }});
 assert.equal(code,200);assert.equal(result.status,'VERIFIED');assert.equal(result.candidates.length,1);assert.equal(result.candidates[0].stage,'PROSPECT');
});
