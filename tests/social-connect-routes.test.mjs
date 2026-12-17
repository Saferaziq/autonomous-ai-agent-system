import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../ujang.html',import.meta.url),'utf8');
const dashboard=html.slice(html.indexOf('    const SOCIAL_PROVIDER_CONFIGS'),html.indexOf('    function renderSettings'));
function render(provider,token,events=[]) {
  const controls=new Map();
  const calls=[];
  const document={
    querySelectorAll:()=>[],
    getElementById(id){
      if (!controls.has(id)) controls.set(id,{classList:{remove(){}},addEventListener(){},querySelectorAll:()=>[]});
      return controls.get(id);
    }
  };
  const main={};
  const context={main,document,URLSearchParams,state:{socialSelectedProvider:provider,googleToken:token,
    supabase:{auth:{getSession:async()=>({data:{session:{access_token:'fixture'}}})}}},
    fetch:async(url,init)=>{
      calls.push([url,init.body && JSON.parse(init.body).action]);
      return Response.json({ok:true,rows:url.includes("action=events")?events:[],secrets:[],connectors:[]});
    },
    connectGoogleWorkspace:workspace=>calls.push(['workspace',workspace])
  };
  vm.runInNewContext(dashboard+';renderConnectorsPage(main)',context);
  return {main,calls,controls};
}
test('Gmail card leads to existing consent control without signing in on render',async()=>{
  const {main,calls,controls}=render('GMAIL','fixture');
  assert.match(main.innerHTML,/href="#btnConnWs"/);
  assert.match(main.innerHTML,/id="btnConnWs"/);
  assert.doesNotMatch(main.innerHTML,/id="socialProviderForm"|GMAIL_REFRESH_TOKEN/);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,[['/api/connectors','vault_list'],['/api/connectors','list'],['/api/social-inbox?action=conversations',undefined]]);
  controls.get('btnConnWs').onclick();
  assert.deepEqual(calls.at(-1),['workspace',true]);
});
test('diagnostic only tests GitHub and reports unverified Gmail access',async()=>{
  for(const token of ['', 'fixture']){
    const {controls,calls}=render('LINKEDIN',token);
    await controls.get('btnConnTestAll').onclick();
    assert.match(controls.get('ccDiagOut').textContent,token?/akses Gmail belum diuji/:/Token belum tersedia/);
    assert.doesNotMatch(controls.get('ccDiagOut').textContent,/TERHUBUNG/);
    assert.deepEqual(calls.filter(([,action])=>action==='test_connection'),[['/api/connectors','test_connection']]);
    assert.ok(calls.every(([url])=>url.startsWith('/api/')));
  }
});

test('WhatsApp displays stored delivery evidence separately from conversations and account auth',async()=>{
  for(const events of [[],[{provider:'WHATSAPP',event_type:'WHATSAPP_DELIVERY_STATUS',processing_status:'PROCESSED',received_at:'2026-12-13'}]]){
    const {calls,controls}=render('WHATSAPP','fixture',events);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls.map(([url,action])=>action||url),['vault_list','list',
      '/api/social-inbox?action=conversations&provider=WHATSAPP','/api/social-inbox?action=events&provider=WHATSAPP&limit=1']);
    assert.match(controls.get('socialInboxDetail').textContent,events.length?/Pembaruan status pengiriman · PROCESSED · 2026-12-13/:/Belum ada event webhook/);
    assert.doesNotMatch(controls.get('socialInboxDetail').textContent,/CONNECTED/);
  }
});
test('Telegram selection reads archived bot history without starting account actions',async()=>{
  const {main,calls}=render('TELEGRAM','fixture');
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(main.innerHTML,/arsip bot lama/);
  assert.deepEqual(calls.map(([url,action])=>action||url),['vault_list','list',
    '/api/social-inbox?action=telegram_messages','/api/social-inbox?action=telegram_replies']);
});

test('WhatsApp rejects webhook evidence attributed to another provider',async()=>{
  const {controls}=render('WHATSAPP','fixture',[{provider:'OTHER',event_type:'WHATSAPP_MESSAGE',
    processing_status:'PROCESSED',received_at:'2026-12-13'}]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(controls.get('socialInboxList').textContent,/belum terverifikasi/);
  assert.doesNotMatch(controls.get('socialInboxDetail').textContent,/PROCESSED/);
});
