import { createHmac, timingSafeEqual } from 'node:crypto';
import { adminFetch } from './auth.js';
import { decryptSecret } from '../../api/connectors.js';

const ACCOUNT_ID='17841418442364963';
const USERNAME='nxaautonomous';
const OWNER_ID='fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
const API='https://graph.facebook.com/v27.0';
const textId=x=>typeof x==='string'&&/^[A-Za-z0-9_:.=+/-]{1,512}$/.test(x);
const peerId=x=>typeof x==='string'&&/^\d{1,32}$/.test(x)&&x!==ACCOUNT_ID;
const result=(status,extra={})=>({ok:['INBOX_VERIFIED','THREAD_VERIFIED','SENT','WEBHOOK_STATUS'].includes(status),status,...extra});
const safeText=(x,n=4000)=>typeof x==='string'?x.slice(0,n):'';
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?new Date(x).toISOString():null;

export function verifySignature(raw,header,secret) {
  if(!secret||!Buffer.isBuffer(raw)||typeof header!=='string'||!/^sha256=[a-f0-9]{64}$/i.test(header))return false;
  const expected=createHmac('sha256',secret).update(raw).digest();
  return timingSafeEqual(expected,Buffer.from(header.slice(7),'hex'));
}
export function parseEvents(payload){
  if(payload?.object!=='instagram'||!Array.isArray(payload.entry))return [];
  const events=[];
  for(const entry of payload.entry){
    if(String(entry?.id)!==ACCOUNT_ID||!Array.isArray(entry?.messaging))continue;
    for(const ev of entry.messaging){
      const sender=ev?.sender?.id,recipient=ev?.recipient?.id,msg=ev?.message;
      if(!textId(msg?.mid)||msg?.is_deleted||msg?.is_unsupported)continue;
      const outbound=sender===ACCOUNT_ID&&peerId(recipient);
      const inbound=recipient===ACCOUNT_ID&&peerId(sender)&&!msg?.is_echo;
      if(!inbound&&!outbound)continue;
      const timestamp=String(ev.timestamp);
      if(!/^\d{13}$/.test(timestamp)||Number(timestamp)>Date.now()+300000)continue;
      events.push({account_id:ACCOUNT_ID,peer:outbound?recipient:sender,mid:msg.mid,direction:outbound?'OUTBOUND':'INBOUND',timestamp,text:safeText(msg.text),attachment:Array.isArray(msg.attachments)&&msg.attachments.length>0});
      if(events.length>50)throw Error('EVENT_LIMIT');
    }
  }
  return events;
}
async function ingest(events){
  const url=String(process.env.SUPABASE_URL||'').replace(/\/+$/,'');
  const anon=process.env.SUPABASE_ANON_KEY,key=process.env.INSTAGRAM_INGEST_KEY;
  if(url!=='https://lhqinxxgwsrduzdcxpox.supabase.co'||!anon||!key)return {ok:false,status:'INGEST_NOT_CONFIGURED'};
  try{
    const r=await fetch(url+'/rest/v1/rpc/ujang_ingest_instagram',{
      method:'POST',headers:{apikey:anon,Authorization:'Bearer '+anon,'Content-Type':'application/json'},
      body:JSON.stringify({p_key:key,p_events:events}),redirect:'error',signal:AbortSignal.timeout(8000)
    });
    if(!r.ok)return {ok:false,status:'INGEST_FAILED'};
    const data=await r.json();
    return data?.ok===true?{ok:true,inserted:data.inserted,duplicates:data.duplicates}:{ok:false,status:data?.status==='STOPPED'?'STOPPED':'INGEST_REJECTED'};
  }catch{return {ok:false,status:'INGEST_UNAVAILABLE'}}
}
export async function handleWebhook(req,res){
  const fail=(n,error)=>res.status(n).json({ok:false,error});
  const secret=process.env.META_APP_SECRET;
  if(!secret||!process.env.INSTAGRAM_INGEST_KEY)return fail(503,'WEBHOOK_NOT_CONFIGURED');
  const signature=req.headers['x-hub-signature-256'];
  if(typeof signature!=='string'||!/^sha256=[a-f0-9]{64}$/i.test(signature))return fail(403,'INVALID_SIGNATURE');
  let raw;
  try{
    const chunks=[];let size=0;
    if(!req[Symbol.asyncIterator])return fail(400,'RAW_BODY_REQUIRED');
    for await(const chunk of req){const buf=Buffer.from(chunk);size+=buf.length;if(size>256*1024)return fail(413,'PAYLOAD_TOO_LARGE');chunks.push(buf)}
    raw=Buffer.concat(chunks);
  }catch{return fail(400,'RAW_BODY_REQUIRED')}
  if(!verifySignature(raw,signature,secret))return fail(403,'INVALID_SIGNATURE');
  let events;
  try{events=parseEvents(JSON.parse(raw.toString('utf8')))}catch{return fail(400,'INVALID_PAYLOAD')}
  // Other verified Meta notification types are not used by this message-only integration.
  if(!events.length)return res.status(200).json({ok:true,status:'IGNORED_NO_MESSAGE'});
  const saved=await ingest(events);
  if(!saved.ok)return fail(503,saved.status);
  return res.status(200).json({ok:true,status:'PROCESSED',inserted:saved.inserted,duplicates:saved.duplicates});
}
async function loadToken(auth){
  const rows=await adminFetch(auth.config,'ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.'+encodeURIComponent(auth.user.id)+'&secret_key=eq.NXA_SOCIAL_INSTAGRAM&limit=1');
  if(!Array.isArray(rows)||!rows.length)return {error:'TOKEN_MISSING'};
  const token=decryptSecret(rows[0]);
  return typeof token==='string'&&/^[!-~]{8,4096}$/.test(token)?{token}:{error:'VAULT_UNAVAILABLE'};
}
async function graph(token,path,params={},body){
  // path is generated only from a pinned account or Meta-returned and validated conversation IDs.
  const url=API+'/'+path+(Object.keys(params).length?'?'+new URLSearchParams(params):'');
  // No provider credentials in URLs, outputs, or request logs.
  const r=await fetch(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(10000)}).catch(()=>null);
  if(!r)return {error:'META_UNREACHABLE'};
  const data=await r.json().catch(()=>null);
  if(!r.ok||!data||data.error){
    const code=Number.isInteger(data?.error?.code)?data.error.code:null;
    return {error:code===190?'TOKEN_INVALID':r.status===429||[4,17,32,613].includes(code)?'RATE_LIMITED':'META_DENIED',http_status:r.status,meta_code:code};
  }
  return {data};
}
const failed=x=>result(x.error||'META_DENIED',{http_status:x.http_status??null,meta_code:x.meta_code??null});
function contactOf(item){
  const participants=item?.participants?.data;
  if(!Array.isArray(participants)||participants.length!==2)return null;
  const own=participants.find(p=>p?.id===ACCOUNT_ID||String(p?.username||'').toLowerCase()===USERNAME);
  if(!own)return null;
  const contact=participants.find(p=>p!==own&&peerId(p?.id));
  if(!contact)return null;
  return {id:contact.id,name:safeText(contact.username||contact.name,120)||'Kontak Instagram'};
}
async function listConversations(token){
  const r=await graph(token,ACCOUNT_ID+'/conversations',{platform:'instagram',fields:'id,updated_time,participants',limit:'50'});
  if(r.error)return r;
  if(!Array.isArray(r.data?.data))return {error:'INVALID_RESPONSE'};
  return {data:r.data.data.filter(x=>textId(x?.id)).map(x=>({id:x.id,contact:contactOf(x),updated_at:time(x.updated_time)})),more:!!r.data.paging?.next};
}
async function thread(token,id){
  if(!textId(id))return {error:'INVALID_THREAD'};
  // Resolve the selected conversation against the authorized account before reading or replying.
  const list=await listConversations(token);
  if(list.error)return list;
  const item=list.data.find(x=>x.id===id);
  if(!item)return {error:'THREAD_NOT_FOUND'};
  const r=await graph(token,encodeURIComponent(id)+'/messages',{fields:'id,created_time,from,to,message',limit:'20'});
  if(r.error)return r;
  if(!Array.isArray(r.data?.data))return {error:'INVALID_RESPONSE'};
  const messages=r.data.data.filter(x=>textId(x?.id)).map(x=>({id:x.id,
    sender:safeText(x?.from?.username||x?.from?.name,120),
    direction:x?.from?.id===ACCOUNT_ID||String(x?.from?.username||'').toLowerCase()===USERNAME?'OUTBOUND':item.contact&&x?.from?.id===item.contact.id?'INBOUND':'UNKNOWN',
    body:safeText(x.message),created_at:time(x.created_time)}));
  const latest=messages.filter(x=>x.direction==='INBOUND'&&x.created_at).map(x=>Date.parse(x.created_at)).sort((a,b)=>b-a)[0];
  const canReply=!!item.contact&&Number.isFinite(latest)&&latest<=Date.now()&&Date.now()-latest<24*60*60*1000;
  return {data:{...item,messages,can_reply:canReply}};
}
export async function messagingAction(auth,body){
  if(auth.user.id!==OWNER_ID)return result('OWNER_REQUIRED');
  const action=body?.action;
  if(action==='webhook_status'){
    const rows=await adminFetch(auth.config,'ujang_social_accounts?select=last_webhook_at&owner_id=eq.'+encodeURIComponent(auth.user.id)+'&provider=eq.INSTAGRAM&external_account_id=eq.'+ACCOUNT_ID+'&limit=1');
    const configured=!!process.env.META_APP_SECRET;
    const check=process.env.INSTAGRAM_INGEST_KEY?await ingest([]):{ok:false,status:'INGEST_NOT_CONFIGURED'};
    return result('WEBHOOK_STATUS',{signature_configured:configured,storage_ready:!!check.ok,last_webhook_at:rows?.[0]?.last_webhook_at??null,storage_status:check.ok?'READY':check.status});
  }
  const credential=await loadToken(auth);
  if(credential.error)return result(credential.error);
  const token=credential.token;
  if(action==='inbox'){
    const list=await listConversations(token);
    if(list.error)return failed(list);
    return result('INBOX_VERIFIED',{threads:list.data,more:list.more,account:USERNAME});
  }
  if(action==='thread'||action==='reply'){
    if(action==='reply'&&(body.confirmed!==true||typeof body.text!=='string'||!body.text.trim()||body.text.length>1000))return result('CONFIRMATION_REQUIRED');
    const current=await thread(token,body.conversation_id);
    if(current.error)return failed(current);
    if(action==='thread')return result('THREAD_VERIFIED',{thread:current.data});
    if(!current.data.can_reply)return result('REPLY_WINDOW_CLOSED');
    const response=await graph(token,ACCOUNT_ID+'/messages',{},{
      recipient:{id:current.data.contact.id},messaging_type:'RESPONSE',message:{text:body.text.trim()}
    });
    if(response.error)return response.error==='META_UNREACHABLE'?result('SEND_STATUS_UNKNOWN'):failed(response);
    const mid=response.data?.message_id;
    if(!textId(mid))return result('SEND_STATUS_UNKNOWN');
    return result('SENT',{message_id:mid,recipient:current.data.contact.name});
  }
  return result('UNKNOWN_ACTION');
}
