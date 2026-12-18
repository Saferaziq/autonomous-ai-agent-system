import { randomBytes, timingSafeEqual } from 'node:crypto';
import { authenticate, adminFetch } from './auth.js';
import { encryptSecret, decryptSecret } from '../../api/connectors.js';
import { handleWebhook, messagingAction } from './instagram-messaging.js';
import { instagramMarket } from './instagram-market.js';

const site = 'https://autonomous-ai-agent-system.vercel.app';
const redirect = site + '/api/instagram/callback';
const cookie = '__Host-nxa_ig';
const equal = (a,b) => typeof a==='string' && typeof b==='string' && !!a &&
  Buffer.byteLength(a)===Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
function bind(res,state,age){
  res.setHeader('Set-Cookie',cookie+'='+state+'; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age='+age);
}
export default async function instagram(req,res){
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  const fail=(n,error)=>res.status(n).json({ok:false,error});
  const route=req.query.ig_route;
  const verify=process.env.INSTAGRAM_VERIFY_TOKEN;
  const secret=process.env.META_APP_SECRET;
  const q=new URL(req.url,site).searchParams;
  const one=k=>q.getAll(k).length===1?q.get(k):null;
  if(route==='webhook'){
    if(req.method==='POST') return handleWebhook(req,res);
    if(req.method!=='GET') return fail(405,'GET_REQUIRED');
    if(!verify) return fail(503,'VERIFY_TOKEN_MISSING');
    if(one('hub.mode')!=='subscribe'||!/^\d{1,64}$/.test(one('hub.challenge')||'')) return fail(400,'INVALID_CHALLENGE');
    if(!equal(verify,one('hub.verify_token'))) return fail(403,'FORBIDDEN');
    res.setHeader('Content-Type','text/plain; charset=utf-8');
    return res.status(200).end(one('hub.challenge'));
  }
  const bound=(req.headers.cookie||'').split(/;\s*/).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
  if(route==='callback'){
    if(req.method!=='GET'||!equal(bound,one('state'))) return fail(400,'INVALID_STATE');
    const nonce=randomBytes(16).toString('hex');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; script-src 'nonce-"+nonce+"'");
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.status(200).end(`<!doctype html><html lang="id"><meta charset="utf-8"><title>Instagram NXA</title><body>Kembali ke dashboard NXA untuk melihat hasil login.<script nonce="${nonce}">
      const q=new URLSearchParams(location.search);
      history.replaceState(null,'',location.pathname);
      if(window.opener){window.opener.postMessage({type:'nxa-ig',state:q.get('state'),code:q.get('code')},'${site}');window.close()}
    </script></body></html>`);
  }
  if(route!=='setup'||req.method!=='POST'||req.headers.origin!==site) return fail(403,'FORBIDDEN');
  try{
    const auth=await authenticate(req);
    if(!auth.ok) return fail(auth.status||403,'OWNER_REQUIRED');
    const {action,code,state}=req.body||{};
    if(action==='verify') return verify?res.status(200).json({token:verify}):fail(503,'NOT_CONFIGURED');
    if(action==='test'){
      const result=(status,extra={})=>res.status(200).json({ok:status==='VERIFIED',status,...extra});
      const rows=await adminFetch(auth.config,
        'ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.'+
        encodeURIComponent(auth.user.id)+'&secret_key=eq.NXA_SOCIAL_INSTAGRAM&limit=1');
      if(!Array.isArray(rows)||!rows.length) return result('TOKEN_MISSING');
      const token=decryptSecret(rows[0]);
      if(typeof token!=='string'||!/^[!-~]{8,4096}$/.test(token)) return result('VAULT_UNAVAILABLE');
      const accountId='17841418442364963';
      const response=await fetch('https://graph.facebook.com/v27.0/'+accountId+'?fields=id,username',{
        method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},
        redirect:'error',signal:AbortSignal.timeout(10000)
      }).catch(()=>null);
      if(!response) return result('META_UNREACHABLE');
      const data=await response.json().catch(()=>null);
      if(!response.ok||data?.error){
        const errorCode=Number.isInteger(data?.error?.code)?data.error.code:null;
        return result(errorCode===190?'TOKEN_INVALID':'META_DENIED',{http_status:response.status,meta_code:errorCode});
      }
      if(data?.id!==accountId||typeof data?.username!=='string'||
          data.username.toLowerCase()!=='nxaautonomous') return result('ACCOUNT_MISMATCH');
      return result('VERIFIED',{scope:'INSTAGRAM_PROFILE_ONLY',account:{id:accountId,username:data.username},checked_at:new Date().toISOString()});
    }
    if(action==='research') return res.status(200).json(await instagramMarket(auth,req.body||{}));
    if(['inbox','thread','reply','webhook_status'].includes(action)){
      if(process.env.UJANG_OWNER_USER_ID && process.env.UJANG_OWNER_USER_ID!=='fa2c2a90-46b7-4633-bd89-6571aa6f9e37') return fail(403,'OWNER_CONFIGURATION_MISMATCH');
      return res.status(200).json(await messagingAction(auth,req.body||{}));
    }
    if(!secret) return res.status(200).json({error:'META_APP_SECRET_MISSING'});
    const client_id='1130457776698598';
    if(action==='start'){
      const state=randomBytes(32).toString('hex');
      bind(res,state,600);
      const params=new URLSearchParams({client_id,config_id:'1822288568825575',display:'popup',override_default_response_type:'true',redirect_uri:redirect,response_type:'code',state,prompt:'login'});
      return res.status(200).json({state,url:'https://www.facebook.com/dialog/oauth?'+params});
    }
    if(action!=='exchange'||!equal(bound,state)||typeof code!=='string'||!code||code.length>4096) return fail(400,'INVALID_LOGIN');
    bind(res,'',0);
    const response=await fetch('https://graph.facebook.com/v25.0/oauth/access_token',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      body:new URLSearchParams({client_id,client_secret:secret,redirect_uri:redirect,code})
    });
    if(!response.ok) return fail(502,'META_EXCHANGE_FAILED');
    const {access_token}=await response.json();
    if(typeof access_token!=='string'||!/^[!-~]{8,4096}$/.test(access_token)) return fail(502,'INVALID_TOKEN');
    await adminFetch(auth.config,'ujang_secrets_vault?on_conflict=owner_id,secret_key',{
      method:'POST',prefer:'resolution=merge-duplicates,return=minimal',
      body:{owner_id:auth.user.id,secret_key:'NXA_SOCIAL_INSTAGRAM',category:'SOCIAL',label:'Instagram',
        ...encryptSecret(access_token),masked_hint:'••••••',updated_at:new Date().toISOString()}
    });
    return res.status(200).json({ok:true});
  }catch{return fail(503,'INSTAGRAM_SETUP_FAILED')}
}
