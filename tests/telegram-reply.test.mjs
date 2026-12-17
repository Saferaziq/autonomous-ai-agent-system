import test from 'node:test';
import assert from 'node:assert/strict';
import { sendTelegramReply } from '../lib/ujang/telegram-reply.js';

const sbUrl = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const ownerId = 'fixture-owner';
const body = {bot_id:'123456789',update_id:2,reply:'Terima kasih telah menghubungi NexaFlow.',confirmed:true};

test('only sends to the stored chat and avoids repeating a reserved update', async () => {
  let sent = 0, reserve = false, storedStatus;
  const args = {sbUrl,ownerId,body,headers:{},decrypt:()=>'123456789:abcdefghijklmnopqrstuvwxyzABCDE',
    checkStops:async()=>({ok:true}), fetcher:async(url,init)=>{
      if (url.includes('ujang_telegram_events')) return Response.json([{private_chat_id:456}]);
      if (url.includes('ujang_secrets_vault')) return Response.json([{}]);
      if (url.endsWith('/sendMessage')) {
        sent++;
        assert.deepEqual(JSON.parse(init.body),{chat_id:456,text:body.reply});
        return Response.json({ok:true,result:{chat:{id:456},message_id:23}});
      }
      if (init.method === 'PATCH') {
        storedStatus = JSON.parse(init.body);
        return Response.json([storedStatus]);
      }
      if (reserve) return new Response(null,{status:409});
      reserve = true;
      return new Response(null,{status:201});
    }};
  assert.equal((await sendTelegramReply({...args,body:{...body,confirmed:false}})).body.status,'INVALID_REPLY');
  assert.equal((await sendTelegramReply({...args,checkStops:async()=>({ok:false,status:403,code:'LOCKDOWN'})})).body.status,'LOCKDOWN');
  assert.equal(sent,0);
  assert.equal((await sendTelegramReply(args)).body.status,'REPLY_SENT');
  assert.deepEqual(storedStatus,{status:'SENT',telegram_message_id:23});
  assert.equal((await sendTelegramReply(args)).body.status,'REPLY_ALREADY_RECORDED');
  assert.equal(sent,1);
});
