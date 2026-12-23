import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { encryptSecret } from '../api/connectors.js';
import { handleWebhook } from '../lib/ujang/instagram-messaging.js';
import { buildInstagramProductReply, inferInstagramIntent, instagramReplyContext, parseInstagramReplyPlan } from '../lib/ujang/instagram-product-replies.js';

const account='17841418442364963';
const peer='100002001';
const projectUrl='https://lhqinxxgwsrduzdcxpox.supabase.co';
const products=[
  {name:'NexaFlow Kasir',price:'Rp500.000 per bulan atau Rp5.000.000 per tahun.',cta:'https://nexaflowkasir.it.com/'},
  {name:'NexaFlow Karyawan & HRD',price:'',cta:'https://hrd.example.com/'}
];

test('product replies interpret natural language and never promise a date',()=>{
  assert.equal(inferInstagramIntent('Kalau paket yang tahunan berapaan ya?'),'PRICE');
  assert.equal(inferInstagramIntent('Halo kak, aku pengin coba demonya dong'),'DEMO');
  assert.equal(inferInstagramIntent('Besok sore bisa demo, Kak?'),'SCHEDULE');
  const context=instagramReplyContext({text:'Besok sore bisa?',history:['Aku tertarik NexaFlow Kasir'],catalog:products});
  const reply=buildInstagramProductReply({text:'Besok sore bisa?',channel:'dm',context});
  assert.match(reply,/NexaFlow Kasir.+jadwalnya perlu dikonfirmasi/);
  assert.match(reply,/https:\/\/nexaflowkasir\.it\.com\//);
  assert.doesNotMatch(reply,/jadwal tersedia|besok sore|reservasi sudah/);
});

test('ambiguous catalog matches are clarified and model text cannot replace official facts',()=>{
  const ambiguous=instagramReplyContext({text:'Mau demo',caption:'NexaFlow Kasir dan NexaFlow Karyawan & HRD',catalog:products});
  assert.equal(ambiguous.product,null);
  assert.match(buildInstagramProductReply({text:'Mau demo',channel:'comment',context:ambiguous}),/Sebutkan produknya/);
  const unsafePlan=parseInstagramReplyPlan('{"intent":"PRICE","opening":"Diskon 90% di https://malicious.example"}');
  assert.deepEqual(unsafePlan,{intent:'PRICE',opening:''});
  assert.deepEqual(parseInstagramReplyPlan('```json\n{"intent":"DEMO","opening":"Baik, Kak."}\n```'),{intent:'DEMO',opening:'Baik, Kak.'});
  const context=instagramReplyContext({text:'NexaFlow Kasir berapa?',catalog:products});
  const reply=buildInstagramProductReply({text:'NexaFlow Kasir berapa?',channel:'dm',context,plan:unsafePlan});
  assert.match(reply,/Rp500\.000 per bulan atau Rp5\.000\.000 per tahun/);
  assert.doesNotMatch(reply,/malicious|diskon/i);
  const unsafeLink=instagramReplyContext({text:'Mau demo NexaFlow Kasir',catalog:[{...products[0],cta:'https://example.com/?token=private'}]});
  assert.doesNotMatch(buildInstagramProductReply({text:'Mau demo NexaFlow Kasir',channel:'dm',context:unsafeLink}),/private/);
});

test('safe public comments always receive a natural response and a soft sales direction',()=>{
  const catalog={product:null,names:products.map(product=>product.name)};
  const cases=[
    ['Halo min','GREETING',/Senang Anda mampir.+Bisnisnya bergerak di bidang apa/],
    ['Keren banget','PRAISE',/Terima kasih.+Mau lihat produk atau demo/],
    ['Semangat terus','GENERAL',/Terima kasih sudah ikut berkomentar.+konsultasi singkat/],
    ['Makasih kak','CLOSING',/Sama-sama.+siap membantu/],
    ['Kok mahal?','CRITICISM',/Terima kasih atas masukannya/],
    ['Saya gagal login','SUPPORT',/kirim detailnya melalui DM tanpa data sensitif/]
  ];
  for(const [message,intent,pattern] of cases){
    assert.equal(inferInstagramIntent(message),intent);
    assert.match(buildInstagramProductReply({text:message,channel:'comment',context:catalog}),pattern);
  }
});

function fixture(t){
  const env={
    SUPABASE_URL:projectUrl,SUPABASE_ANON_KEY:'fixture-anon',
    INSTAGRAM_INGEST_KEY:'fixture-ingest',META_APP_SECRET:'fixture-signing',
    UJANG_VAULT_KEY:'fixture-only-vault-key-for-automated-tests',GEMINI_API_KEY:'fixture-model'
  };
  const saved=new Map(Object.keys(env).map(key=>[key,process.env[key]]));
  const ownerBefore=process.env.UJANG_OWNER_USER_ID;
  delete process.env.UJANG_OWNER_USER_ID;
  Object.assign(process.env,env);
  t.after(()=>{
    if(ownerBefore===undefined)delete process.env.UJANG_OWNER_USER_ID;else process.env.UJANG_OWNER_USER_ID=ownerBefore;
    for(const [key,value] of saved)if(value===undefined)delete process.env[key];else process.env[key]=value;
  });
  const credential=encryptSecret('fixture-instagram-token');
  const sent=[],claims=[],models=[],receipts=[],claimed=new Set();
  let stopped=false,modelIntent='FOLLOW_UP',graphError=null,claimStatus='';
  t.mock.method(globalThis,'fetch',async(input,opts={})=>{
    const url=new URL(input);
    const body=opts.body?JSON.parse(opts.body):null;
    if(url.origin===projectUrl){
      if(url.pathname.includes('/rpc/')){
        if(body.p_events)return Response.json(stopped?{ok:false,status:'STOPPED'}:
          {ok:true,inserted:body.p_events.length,duplicates:0});
        if(body.p_status){
          receipts.push(body);
          return Response.json({ok:true,status:'REPLY_'+body.p_status});
        }
        const event=body.p_event;
        assert.ok(url.pathname.endsWith('/nxa_claim_instagram_product_reply'));
        assert.equal(opts.headers.Authorization,'Bearer fixture-anon');
        if(claimStatus)return Response.json({ok:false,status:claimStatus});
        claims.push(body);
        const id=event.mid||event.payload.comment_id;
        if(claimed.has(id))return Response.json({ok:true,inserted:0,duplicates:1});
        claimed.add(id);
        return Response.json({ok:true,inserted:1,duplicates:0,credential,products,
          history:body.p_channel==='dm'?['Saya ingin tahu NexaFlow Kasir']:[]});
      }
    }
    if(url.hostname==='generativelanguage.googleapis.com'){
      models.push(JSON.parse(body.contents[0].parts[0].text));
      return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({intent:modelIntent,opening:'Baik, Kak.'})}]}}]});
    }
    if(url.hostname==='graph.facebook.com'){
      if(opts.method==='GET')return Response.json(url.searchParams.has('fields')&&url.searchParams.get('fields')==='caption'
        ?{caption:'Lihat demo NexaFlow Kasir untuk restoran.'}:{text:'Saya mau demo NexaFlow Kasir'});
      if(graphError)return Response.json({error:{code:graphError.code,message:'fixture failure'}},{status:graphError.status});
      sent.push({url,body});
      return Response.json({id:'fixture-comment',message_id:'fixture-dm'});
    }
    throw Error('Unexpected fixture network request');
  });

  async function webhook(entry){
    const raw=Buffer.from(JSON.stringify({object:'instagram',entry:[{id:account,time:Date.now(),...entry}]}));
    const signature=createHmac('sha256',env.META_APP_SECRET).update(raw).digest('hex');
    const req=Readable.from([raw]);
    req.headers={'x-hub-signature-256':'sha256='+signature};
    const res={status(code){this.code=code;return this;},json(body){this.body=body;}};
    await handleWebhook(req,res);
    return res;
  }
  return {webhook,sent,claims,models,receipts,claimed,
    setStopped(value){stopped=value;},setModelIntent(value){modelIntent=value;},
    setGraphError(value){graphError=value;},setClaimStatus(value){claimStatus=value;}};
}

const comment=(id,text,extra={})=>({field:'comments',value:{
  id,text,from:{id:peer,username:'fixture_customer'},media:{id:'110001'},...extra
}});
const dm=(mid,text,extra={})=>({sender:{id:peer},recipient:{id:account},timestamp:Date.now()-1000,message:{mid,text,...extra}});

test('signed follow-up comment replies in its own thread and duplicate or self events have no outbound send',async t=>{
  const f=fixture(t);
  const followup=comment('120003','Kalau untuk versi tahunan berapa ya?',{parent_id:'120001'});
  assert.equal((await f.webhook({changes:[followup]})).code,200);
  assert.equal((await f.webhook({changes:[followup]})).body.duplicates,1);
  assert.equal((await f.webhook({changes:[comment('120099','Harga NexaFlow Kasir?',{
    from:{id:'100003002'},self_ig_scoped_id:'100003002'
  })]})).code,200);
  assert.equal(f.sent.length,1);
  assert.match(f.sent[0].url.pathname,/\/120001\/replies$/);
  assert.match(f.sent[0].body.message,/NexaFlow Kasir.+Rp5\.000\.000 per tahun/);
  assert.ok(f.claims.every(claim=>claim.p_channel==='comment'&&claim.p_event.payload.comment_id==='120003'));
});

test('new DMs keep the approved product context, redact contact data, and ignore echoes and opt-outs',async t=>{
  const f=fixture(t);
  await f.webhook({messaging:[dm('first','Mau coba demo NexaFlow Kasir')]});
  const second=dm('second','Besok bisa? email saya orang@example.com');
  await f.webhook({messaging:[second]});
  await f.webhook({messaging:[second,dm('echo','Mau demo',{is_echo:true}),dm('stop','Jangan hubungi saya lagi')]});
  assert.equal(f.sent.length,2);
  assert.deepEqual(f.sent[1].body.recipient,{id:peer});
  assert.match(f.sent[1].body.message.text,/NexaFlow Kasir.+jadwalnya perlu dikonfirmasi/);
  assert.doesNotMatch(JSON.stringify(f.models),/orang@example\.com/);
  assert.ok(f.claims.every(claim=>claim.p_channel==='dm'&&claim.p_event.peer===peer&&claim.p_event.account_id===account));
});

test('a model can interpret a follow-up without a keyword and STOP holds the external send',async t=>{
  const f=fixture(t);
  f.setModelIntent('DEMO');
  await f.webhook({messaging:[dm('contextual','Pilihan tadi menarik juga')]});
  assert.equal(f.sent.length,1);
  assert.match(f.sent[0].body.message.text,/Mau lihat alur NexaFlow Kasir/);
  await f.webhook({changes:[comment('130003','Pilihan tadi menarik juga',{parent_id:'120001'})]});
  assert.equal(f.sent.length,2);
  assert.match(f.sent[1].body.message,/Mau lihat alur NexaFlow Kasir/);
  f.setStopped(true);
  await f.webhook({messaging:[dm('stopped','Saya mau demo')]});
  assert.equal(f.sent.length,2);
});

test('unrelated safe comments are answered while opt-outs and obvious spam stay silent',async t=>{
  const f=fixture(t);
  f.setModelIntent('GENERAL');
  await f.webhook({changes:[comment('180001','Semangat terus min')]});
  await f.webhook({changes:[comment('180002','Halo min')]});
  await f.webhook({changes:[comment('180003','Jangan balas saya lagi')]});
  await f.webhook({changes:[comment('180004','Kunjungi https://spam.example sekarang')]});
  assert.equal(f.sent.length,2);
  assert.match(f.sent[0].body.message,/Terima kasih sudah (?:ikut berkomentar|berkomentar).+konsultasi singkat/);
  assert.match(f.sent[1].body.message,/Senang Anda mampir.+Bisnisnya bergerak di bidang apa/);
});

test('provider failures are persisted and keep the webhook retryable',async t=>{
  const f=fixture(t);
  f.setGraphError({status:429,code:4});
  const response=await f.webhook({changes:[comment('190001','Berapa harga NexaFlow Kasir?')]});
  assert.equal(response.code,503);
  assert.equal(response.body.error,'REPLY_RETRY_PENDING');
  assert.equal(f.receipts.length,1);
  assert.equal(f.receipts[0].p_status,'FAILED_RETRYABLE');
  assert.equal(f.receipts[0].p_error_code,'RATE_LIMITED');
});

test('a pending retry remains retryable without sending a duplicate',async t=>{
  const f=fixture(t);
  f.setClaimStatus('RETRY_LATER');
  const response=await f.webhook({changes:[comment('190002','Mau demo NexaFlow Kasir')]});
  assert.equal(response.code,503);
  assert.equal(response.body.error,'REPLY_RETRY_PENDING');
  assert.equal(f.sent.length,0);
  assert.equal(f.receipts.length,0);
});

