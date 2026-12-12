import crypto from 'node:crypto';
import { decryptSecret } from './connectors.js';

const ALLOWED_PROJECT_REF='lhqinxxgwsrduzdcxpox';
function reply(res,status,body){return res.status(status).json(body);}
function targetAllowed(){
  const ref=String(process.env.SUPABASE_PROJECT_REF||'').trim(),raw=String(process.env.SUPABASE_URL||'').trim();
  try{const u=new URL(raw);return ref===ALLOWED_PROJECT_REF&&u.protocol==='https:'&&u.hostname===ALLOWED_PROJECT_REF+'.supabase.co'&&!u.port&&(u.pathname==='/'||u.pathname==='');}catch{return false;}
}
function safeEqual(a,b){
  const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));
  return x.length>0&&x.length===y.length&&crypto.timingSafeEqual(x,y);
}
async function vaultSecret(sbUrl,key,ownerId,secretKey){
 const url=`${sbUrl}/rest/v1/ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.${encodeURIComponent(ownerId)}&secret_key=eq.${encodeURIComponent(secretKey)}&limit=1`;
 const response=await fetch(url,{headers:{apikey:key,Authorization:'Bearer '+key}});
 const rows=await response.json().catch(()=>[]);
 if(!response.ok||!Array.isArray(rows)||rows.length!==1)return '';
 return decryptSecret(rows[0]);
}
function headers(key,extra={}){return {apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',...extra};}
async function rest(url,key,options={}){
  const r=await fetch(url,{...options,headers:headers(key,options.headers||{})});
  const data=await r.json().catch(()=>[]);
  if(!r.ok)throw new Error(data?.message||'UJANG database request failed');
  return Array.isArray(data)?data:data;
}
export default async function handler(req,res){
  if(req.method!=='POST')return reply(res,405,{ok:false,status:'METHOD_NOT_ALLOWED'});
  if(!targetAllowed())return reply(res,503,{ok:false,status:'DATABASE_TARGET_NOT_ALLOWED'});
  const serviceKey=String(process.env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
  const ownerId=String(process.env.UJANG_OWNER_USER_ID||'').trim();
  const sbUrl=String(process.env.SUPABASE_URL||'').trim();
  if(!serviceKey||!ownerId)return reply(res,503,{ok:false,status:'MISSING_CONFIG'});
  const expected=String(process.env.TELEGRAM_WEBHOOK_SECRET||await vaultSecret(sbUrl,serviceKey,ownerId,'SOCIAL_TELEGRAM_WEBHOOK_SECRET')).trim();
  const provided=String(req.headers?.['x-telegram-bot-api-secret-token']||'').trim();
  if(!expected||!safeEqual(expected,provided))return reply(res,401,{ok:false,status:'INVALID_WEBHOOK_SECRET'});
  let body={};
  try{body=typeof req.body==='string'?JSON.parse(req.body):req.body||{};}catch{return reply(res,400,{ok:false,status:'BAD_REQUEST'});}
  const message=body.message||body.edited_message||body.channel_post;
  if(!message?.chat?.id||!message?.message_id)return reply(res,200,{ok:true,status:'IGNORED_NO_MESSAGE'});
  let botId=String(process.env.TELEGRAM_BOT_ID||'').trim();
  if(!botId){
    const botRows=await rest(`${sbUrl}/rest/v1/ujang_social_accounts?select=external_account_id&owner_id=eq.${encodeURIComponent(ownerId)}&provider=eq.TELEGRAM&connection_status=eq.CONNECTED&limit=1`,serviceKey);
    botId=String(botRows[0]?.external_account_id||'');
  }
  if(!botId)return reply(res,503,{ok:false,status:'MISSING_TELEGRAM_BOT_ID'});
  const chatId=String(message.chat.id),from=message.from||{};
  const contactName=[from.first_name,from.last_name].filter(Boolean).join(' ')||from.username||chatId;
  const text=String(message.text||message.caption||'[Non-text Telegram message]').slice(0,12000);
  const eventId=String(body.update_id??message.message_id);
  const messageId=String(message.message_id);
  const idempotencyKey='telegram:'+botId+':'+eventId;
  try{
    const accountQuery=`${sbUrl}/rest/v1/ujang_social_accounts?select=id&owner_id=eq.${encodeURIComponent(ownerId)}&provider=eq.TELEGRAM&external_account_id=eq.${encodeURIComponent(botId)}&limit=1`;
    let accounts=await rest(accountQuery,serviceKey),account=accounts[0];
    if(!account){
      const created=await rest(`${sbUrl}/rest/v1/ujang_social_accounts`,serviceKey,{
        method:'POST',headers:{Prefer:'return=representation'},
        body:JSON.stringify({owner_id:ownerId,provider:'TELEGRAM',external_account_id:botId,account_name:'Telegram Bot '+botId,connection_status:'NEEDS_AUTH',webhook_status:'VERIFIED',metadata:{source:'telegram_secret_header'}})
      });
      account=created[0];
    }
    if(!account?.id)throw new Error('Telegram account record unavailable');
    const duplicate=await rest(`${sbUrl}/rest/v1/ujang_social_messages?select=id&owner_id=eq.${encodeURIComponent(ownerId)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&limit=1`,serviceKey);
    if(duplicate.length)return reply(res,200,{ok:true,status:'DUPLICATE_IGNORED'});
    const convQuery=`${sbUrl}/rest/v1/ujang_social_conversations?select=id,unread_count&owner_id=eq.${encodeURIComponent(ownerId)}&provider=eq.TELEGRAM&social_account_id=eq.${encodeURIComponent(account.id)}&external_conversation_id=eq.${encodeURIComponent(chatId)}&limit=1`;
    const existing=await rest(convQuery,serviceKey);
    const now=new Date().toISOString();
    let conversation;
    if(existing.length){
      const updated=await rest(`${sbUrl}/rest/v1/ujang_social_conversations?id=eq.${encodeURIComponent(existing[0].id)}&owner_id=eq.${encodeURIComponent(ownerId)}`,serviceKey,{
        method:'PATCH',headers:{Prefer:'return=representation'},
        body:JSON.stringify({contact_name:contactName,contact_external_id:String(from.id||chatId),last_message_at:now,unread_count:Number(existing[0].unread_count||0)+1,updated_at:now})
      });
      conversation=updated[0]||existing[0];
    }else{
      const created=await rest(`${sbUrl}/rest/v1/ujang_social_conversations`,serviceKey,{
        method:'POST',headers:{Prefer:'return=representation'},
        body:JSON.stringify({owner_id:ownerId,social_account_id:account.id,provider:'TELEGRAM',external_conversation_id:chatId,contact_external_id:String(from.id||chatId),contact_name:contactName,status:'OPEN',unread_count:1,last_message_at:now})
      });
      conversation=created[0];
    }
    if(!conversation?.id)throw new Error('Telegram conversation record unavailable');
    await rest(`${sbUrl}/rest/v1/ujang_social_messages?on_conflict=owner_id,idempotency_key`,serviceKey,{
      method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},
      body:JSON.stringify({
        owner_id:ownerId,conversation_id:conversation.id,social_account_id:account.id,provider:'TELEGRAM',
        external_message_id:messageId,idempotency_key:idempotencyKey,direction:'INBOUND',
        actor_type:'CONTACT',actor_id:String(from.id||chatId),content:text,delivery_status:'RECEIVED',
        provider_event_id:eventId,provider_timestamp:message.date?new Date(Number(message.date)*1000).toISOString():now,
        correlation_id:'telegram:'+eventId
      })
    });
    return reply(res,200,{ok:true,status:'SAVED',provider:'TELEGRAM'});
  }catch(error){return reply(res,503,{ok:false,status:'PROCESSING_FAILED',reason:String(error.message||'Telegram webhook failed').slice(0,240)});}
}
