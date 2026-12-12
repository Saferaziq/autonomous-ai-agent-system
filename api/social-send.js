import crypto from 'node:crypto';
import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from './_security.js';
import { decryptSecret } from './connectors.js';

function send(res, status, body) { return res.status(status).json(body); }
function parseBody(req) { return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); }
function safe(value, max = 5000) { return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0,max); }
function hashPayload(value) { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function headers(sbAnon, bearer, extra = {}) { return { apikey:sbAnon, Authorization:'Bearer '+bearer, 'Content-Type':'application/json', ...extra }; }
async function rows(url, sbAnon, bearer) {
  const r = await fetch(url,{headers:headers(sbAnon,bearer)});
  const d = await r.json().catch(()=>[]);
  if (!r.ok) throw new Error(d?.message || 'Gagal membaca data UJANG.');
  return Array.isArray(d) ? d : [];
}
async function vaultSecret({sbUrl,sbAnon,bearer,ownerId,key}) {
  const found = await rows(`${sbUrl}/rest/v1/ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.${encodeURIComponent(ownerId)}&secret_key=eq.${encodeURIComponent(key)}&limit=1`,sbAnon,bearer);
  if (found.length !== 1) throw new Error('Credential belum tersimpan di Server Vault: '+key);
  const value = decryptSecret(found[0]);
  if (!value) throw new Error('Credential tidak dapat didekripsi. Periksa UJANG_VAULT_KEY.');
  return value;
}
async function consumeApproval({sbUrl,sbAnon,bearer,ownerId,approvalId,payloadHash}) {
  const found = await rows(`${sbUrl}/rest/v1/ujang_approvals?id=eq.${encodeURIComponent(approvalId)}&owner_id=eq.${encodeURIComponent(ownerId)}&status=eq.APPROVED&action_type=eq.SOCIAL_SEND&select=id,payload_hash,expires_at&limit=1`,sbAnon,bearer);
  if (found.length !== 1) return false;
  const row = found[0], a = String(row.payload_hash || ''), b = String(payloadHash || '');
  if (a.length !== 64 || b.length !== 64 || !crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b))) return false;
  const expires = Date.parse(row.expires_at || '');
  if (!expires || Date.now() > expires) return false;
  const result = await fetch(`${sbUrl}/rest/v1/ujang_approvals?id=eq.${encodeURIComponent(approvalId)}&owner_id=eq.${encodeURIComponent(ownerId)}&status=eq.APPROVED&action_type=eq.SOCIAL_SEND&payload_hash=eq.${encodeURIComponent(payloadHash)}`,{
    method:'PATCH',headers:headers(sbAnon,bearer,{Prefer:'return=representation'}),
    body:JSON.stringify({action_type:'CONSUMED'})
  });
  const updated = await result.json().catch(()=>[]);
  return result.ok && Array.isArray(updated) && updated.length === 1;
}
async function getTarget({sbUrl,sbAnon,bearer,ownerId,provider,conversationId}) {
  const conversation = await rows(`${sbUrl}/rest/v1/ujang_social_conversations?select=id,social_account_id,provider,external_conversation_id,contact_name,metadata&owner_id=eq.${encodeURIComponent(ownerId)}&provider=eq.${encodeURIComponent(provider)}&id=eq.${encodeURIComponent(conversationId)}&limit=1`,sbAnon,bearer);
  if (conversation.length !== 1) throw new Error('Percakapan tidak ditemukan untuk Owner ini.');
  const account = await rows(`${sbUrl}/rest/v1/ujang_social_accounts?select=id,provider,external_account_id,connection_status&owner_id=eq.${encodeURIComponent(ownerId)}&id=eq.${encodeURIComponent(conversation[0].social_account_id)}&limit=1`,sbAnon,bearer);
  if (account.length !== 1 || account[0].connection_status !== 'CONNECTED') throw new Error('Akun sosial media belum terverifikasi CONNECTED.');
  return { conversation:conversation[0], account:account[0] };
}
async function createApproval({sbUrl,sbAnon,bearer,ownerId,provider,conversationId,content}) {
  const payload = { provider, conversation_id:conversationId, content };
  const payloadHash = hashPayload(payload);
  const expiresAt = new Date(Date.now()+15*60*1000).toISOString();
  const r = await fetch(`${sbUrl}/rest/v1/ujang_approvals`,{
    method:'POST',headers:headers(sbAnon,bearer,{Prefer:'return=representation'}),
    body:JSON.stringify({
      owner_id:ownerId,requester:'UJANG_SOCIAL_INBOX',
      action_summary:`Send ${provider} reply to conversation ${conversationId}: ${content.slice(0,220)}`,
      risk_level:'HIGH',status:'WAITING APPROVAL',action_type:'SOCIAL_SEND',
      payload_hash:payloadHash,expires_at:expiresAt
    })
  });
  const data=await r.json().catch(()=>[]);
  if (!r.ok || !Array.isArray(data) || !data[0]?.id) throw new Error(data?.message || 'Gagal membuat approval untuk balasan.');
  return {approval_id:data[0].id,payload_hash:payloadHash,expires_at:expiresAt};
}

export default async function handler(req,res) {
  const cors=applyStrictCors(req,res,'POST, OPTIONS');
  if(!cors.ok) return send(res,403,{ok:false,status:'CORS_FORBIDDEN'});
  if(req.method==='OPTIONS') return res.status(200).end();
  if(req.method!=='POST') return send(res,405,{ok:false,status:'METHOD_NOT_ALLOWED'});
  const auth=await verifyOwnerSession(req);
  if(!auth.ok) return send(res,auth.status,{ok:false,status:auth.code,reason:auth.reason});
  const {user,bearer,sbUrl,sbAnon}=auth;
  const stop=await checkRuntimeStops({sbUrl,sbAnon,bearer,ownerId:user.id});
  if(!stop.ok) return send(res,stop.status,{ok:false,status:stop.code,reason:stop.reason});
  let body={};
  try{body=parseBody(req);}catch{return send(res,400,{ok:false,status:'BAD_REQUEST'});}
  const action=safe(body.action,40), provider=safe(body.provider,40).toUpperCase();
  const conversationId=safe(body.conversation_id,80), content=safe(body.content,4096);
  if(!['WHATSAPP','TELEGRAM'].includes(provider)) return send(res,501,{ok:false,status:'NOT_IMPLEMENTED',reason:'Outbound messaging saat ini hanya tersedia untuk WhatsApp dan Telegram.'});
  if(!conversationId || !content) return send(res,400,{ok:false,status:'INVALID_MESSAGE',reason:'conversation_id dan isi balasan wajib diisi.'});
  if(provider==='WHATSAPP' && content.length>4096) return send(res,400,{ok:false,status:'MESSAGE_TOO_LONG'});
  try{
    const target=await getTarget({sbUrl,sbAnon,bearer,ownerId:user.id,provider,conversationId});
    if(action==='request_approval'){
      const approval=await createApproval({sbUrl,sbAnon,bearer,ownerId:user.id,provider,conversationId,content});
      return send(res,201,{ok:true,status:'WAITING_APPROVAL',provider,...approval});
    }
    if(action!=='send_approved') return send(res,400,{ok:false,status:'UNKNOWN_ACTION'});
    if(provider==='WHATSAPP'){
      const latest=await rows(`${sbUrl}/rest/v1/ujang_social_messages?select=direction,provider_timestamp,created_at&owner_id=eq.${encodeURIComponent(user.id)}&conversation_id=eq.${encodeURIComponent(conversationId)}&order=created_at.desc&limit=50`,sbAnon,bearer);
      const inbound=latest.find(m=>m.direction==='INBOUND');
      const inboundAt=Date.parse(inbound?.provider_timestamp || inbound?.created_at || '');
      if(!inboundAt || Date.now()-inboundAt>24*60*60*1000) return send(res,403,{ok:false,status:'WHATSAPP_TEMPLATE_REQUIRED',reason:'Jendela layanan 24 jam telah berakhir. Balasan bebas diblokir; template resmi belum diaktifkan.'});
    }
    const approvalId=safe(body.approval_id,120);
    const payloadHash=hashPayload({provider,conversation_id:conversationId,content});
    const consumed=await consumeApproval({sbUrl,sbAnon,bearer,ownerId:user.id,approvalId,payloadHash});
    if(!consumed) return send(res,403,{ok:false,status:'APPROVAL_REQUIRED',reason:'Approval Owner tidak ada, kedaluwarsa, payload berbeda, atau sudah dipakai.'});

    const idempotencyKey='social-send:'+provider+':'+approvalId;
    const queued=await fetch(`${sbUrl}/rest/v1/ujang_social_messages?on_conflict=owner_id,idempotency_key`,{
      method:'POST',headers:headers(sbAnon,bearer,{Prefer:'resolution=ignore-duplicates,return=representation'}),
      body:JSON.stringify({
        owner_id:user.id,conversation_id:conversationId,social_account_id:target.account.id,provider,
        idempotency_key:idempotencyKey,direction:'OUTBOUND',actor_type:'OWNER',actor_id:user.id,
        content,delivery_status:'QUEUED',correlation_id:approvalId
      })
    });
    const queuedRows=await queued.json().catch(()=>[]);
    if(!queued.ok) return send(res,503,{ok:false,status:'QUEUE_FAILED',reason:queuedRows?.message || 'Gagal mencatat balasan sebelum pengiriman.'});
    if(!Array.isArray(queuedRows)||!queuedRows.length) return send(res,409,{ok:false,status:'DUPLICATE_SEND',reason:'Approval ini sudah pernah diproses.'});

    try{
      let providerMessageId='';
      if(provider==='WHATSAPP'){
        const accessToken=await vaultSecret({sbUrl,sbAnon,bearer,ownerId:user.id,key:'SOCIAL_WHATSAPP_ACCESS_TOKEN'});
        const version=String(process.env.META_GRAPH_API_VERSION||'v21.0').replace(/[^v0-9.]/g,'');
        const url=`https://graph.facebook.com/${version}/${encodeURIComponent(target.account.external_account_id)}/messages`;
        const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},body:JSON.stringify({
          messaging_product:'whatsapp',to:target.conversation.external_conversation_id,type:'text',text:{body:content}
        })});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.messages?.[0]?.id) throw new Error(data.error?.message||'WhatsApp provider rejected message.');
        providerMessageId=String(data.messages[0].id);
      } else {
        const botToken=await vaultSecret({sbUrl,sbAnon,bearer,ownerId:user.id,key:'SOCIAL_TELEGRAM_BOT_TOKEN'});
        const response=await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({chat_id:target.conversation.external_conversation_id,text:content})
        });
        const data=await response.json().catch(()=>({}));
        if(!response.ok||data.ok!==true||!data.result?.message_id) throw new Error(data.description||'Telegram provider rejected message.');
        providerMessageId=String(data.result.message_id);
      }
      const recorded = await fetch(`${sbUrl}/rest/v1/ujang_social_messages?owner_id=eq.${encodeURIComponent(user.id)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}`,{
        method:'PATCH',headers:headers(sbAnon,bearer,{Prefer:'return=minimal'}),
        body:JSON.stringify({external_message_id:providerMessageId,delivery_status:'SENT',updated_at:new Date().toISOString()})
      });
      if (!recorded.ok) return send(res,502,{ok:false,status:'SENT_BUT_NOT_RECORDED',provider,provider_message_id:providerMessageId,reason:'Provider mengirim pesan, tetapi status database belum tersinkron. Jangan kirim ulang; lakukan rekonsiliasi.'});
      await fetch(`${sbUrl}/rest/v1/ujang_social_conversations?id=eq.${encodeURIComponent(conversationId)}&owner_id=eq.${encodeURIComponent(user.id)}`,{
        method:'PATCH',headers:headers(sbAnon,bearer,{Prefer:'return=minimal'}),
        body:JSON.stringify({last_message_at:new Date().toISOString(),updated_at:new Date().toISOString()})
      });
      return send(res,200,{ok:true,status:'SENT',provider,provider_message_id:providerMessageId});
    }catch(error){
      await fetch(`${sbUrl}/rest/v1/ujang_social_messages?owner_id=eq.${encodeURIComponent(user.id)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}`,{
        method:'PATCH',headers:headers(sbAnon,bearer,{Prefer:'return=minimal'}),
        body:JSON.stringify({delivery_status:'FAILED',error_summary:String(error.message||'Provider error').slice(0,240),updated_at:new Date().toISOString()})
      }).catch(()=>{});
      return send(res,502,{ok:false,status:'PROVIDER_SEND_FAILED',reason:String(error.message||'Provider send failed').slice(0,240)});
    }
  }catch(error){
    return send(res,503,{ok:false,status:'FAILED',reason:safe(error.message||'Social send error',300)});
  }
}
