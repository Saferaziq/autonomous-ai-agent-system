import { TelegramClient, Api } from 'teleproto';
import { StringSession } from 'teleproto/sessions';
import { computeCheck } from 'teleproto/Password.js';
import { NetworkMigrateError, PhoneMigrateError, RPCError } from 'teleproto/errors';

export const accountVaultKey = 'TELEGRAM_USER_ACCOUNT';
const loginLifetime = 10 * 60 * 1000;
const accountProfile = user => user && !user.bot && user.id ? {
  account_id: String(user.id), username: user.username || null
} : null;

export function accountCredentials(body) {
  const apiId = Number(body.api_id);
  const apiHash = String(body.api_hash || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  return Number.isInteger(apiId) && apiId > 0 && apiId <= 2147483647 &&
    /^[a-f0-9]{32}$/.test(apiHash) && /^\+[1-9]\d{6,14}$/.test(phone)
    ? {apiId,apiHash,phone} : null;
}

function safeError(error, phase) {
  const code = String(error?.errorMessage || '');
  if (/^FLOOD_WAIT(?:_\d+)?$/.test(code) || ['PHONE_NUMBER_FLOOD','PHONE_PASSWORD_FLOOD','FLOOD_PREMIUM_WAIT'].includes(code))
    return {http:429,status:'TELEGRAM_RATE_LIMIT'};
  if (['API_ID_INVALID','API_HASH_INVALID','CONNECTION_API_ID_INVALID'].includes(code)) return {http:400,status:'TELEGRAM_APP_CREDENTIALS_INVALID'};
  if (code==='API_ID_PUBLISHED_FLOOD') return {http:403,status:'TELEGRAM_APP_ID_REJECTED'};
  if (code==='PHONE_NUMBER_INVALID') return {http:400,status:'TELEGRAM_PHONE_INVALID'};
  if (code==='PHONE_NUMBER_BANNED') return {http:403,status:'TELEGRAM_PHONE_RESTRICTED'};
  if (code==='UPDATE_APP_TO_LOGIN') return {http:503,status:'TELEGRAM_CLIENT_UPDATE_REQUIRED'};
  if (/^RECAPTCHA_CHECK(?:_|$)/.test(code) || code==='PHONE_NUMBER_APP_SIGNUP_FORBIDDEN')
    return {http:409,status:'TELEGRAM_LOGIN_METHOD_UNSUPPORTED'};
  if (error?.message==='ACCOUNT_SESSION_SAVE_FAILED') return {http:503,status:'TELEGRAM_VAULT_SAVE_FAILED'};
  if (error?.message==='ACCOUNT_SESSION_DELETE_FAILED') return {http:503,status:'TELEGRAM_VAULT_DELETE_FAILED'};
  if (phase==='CONNECT' || ['ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH'].includes(error?.code))
    return {http:502,status:'TELEGRAM_PROVIDER_UNREACHABLE'};
  if (['PHONE_CODE_INVALID','PHONE_CODE_EMPTY','PASSWORD_HASH_INVALID'].includes(code))
    return {http:400,status:code};
  if (['PHONE_CODE_EXPIRED','AUTH_KEY_UNREGISTERED','SESSION_REVOKED','SESSION_EXPIRED'].includes(code))
    return {http:409,status:'TELEGRAM_SESSION_EXPIRED'};
  if (['USER_NOT_PARTICIPANT','CHANNEL_PRIVATE'].includes(code))
    return {http:403,status:'TELEGRAM_GROUP_NOT_AVAILABLE'};
  if (['USERNAME_INVALID','USERNAME_NOT_OCCUPIED'].includes(code))
    return {http:404,status:'TELEGRAM_GROUP_NOT_FOUND'};
  if (phase==='DC_REDIRECT') return {http:502,status:'TELEGRAM_DC_REDIRECT_FAILED'};
  if (error instanceof RPCError && [303,400,401,403,404,406,420,500,503].includes(error.code))
    return {http:502,status:'TELEGRAM_PROVIDER_RPC_'+error.code};
  return {http:502,status:'TELEGRAM_ACCOUNT_REQUEST_FAILED'};
}

function makeClient(record) {
  const session = new StringSession(record.session || '');
  if(record.dcRoute)session.setDC(record.dcRoute.id,record.dcRoute.ipAddress,record.dcRoute.port);
  const client = new TelegramClient(session,record.apiId,record.apiHash,{
    timeout:4,connectionRetries:1,reconnectRetries:0,requestRetries:1,autoReconnect:false,
    floodSleepThreshold:0,catchUp:false,deviceModel:'UJANG • NexaFlow Digital Solution'
  });
  client.setLogLevel('none');
  return client;
}

export async function handleTelegramAccount({action,body,load,save,remove,newClient=makeClient,clock=Date.now}) {
  const result = (http,status,extra={}) => ({http,body:{ok:http<400,status,...extra}});
  const current = await load();
  const pending = current && current.phase !== 'ACTIVE' && current.expiresAt > clock();
  if (action === 'status' && current?.phase !== 'ACTIVE')
    return result(200,pending ? (current.phase === 'PASSWORD' ? 'PASSWORD_REQUIRED' : 'CODE_REQUIRED') : 'DISCONNECTED');
  if (action === 'begin' && (current?.phase === 'ACTIVE' || pending))
    return result(409,'TELEGRAM_SESSION_EXISTS');
  if (action === 'complete' && !pending) return result(409,'TELEGRAM_LOGIN_EXPIRED');
  if (action === 'cancel') {
    if (current?.phase === 'ACTIVE') return result(409,'TELEGRAM_SESSION_EXISTS');
    if (current) await remove();
    return result(200,'DISCONNECTED');
  }
  if (['disconnect','group_status'].includes(action) && current?.phase !== 'ACTIVE')
    return result(409,'TELEGRAM_ACCOUNT_NOT_CONNECTED');
  const record = action === 'begin' ? accountCredentials(body) : current;
  if (!record) return result(400,'INVALID_TELEGRAM_ACCOUNT_CONFIG');
  const username = typeof body.group === 'string' ? body.group.trim().replace(/^@/,'') : '';
  if (action === 'group_status' && !/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username))
    return result(400,'INVALID_GROUP_USERNAME');

  let client;
  let phase='CONNECT';
  try {
    client=newClient(record);
    await client.connect();
    phase='PROVIDER';
    if (action === 'begin') {
      let sent;
      try {
        sent=await client.sendCode(record,record.phone);
      } catch(error) {
        // Only follow a Telegram redirect. Never retry a timeout, credentials error, or rate limit.
        if(!(error instanceof PhoneMigrateError || error instanceof NetworkMigrateError))throw error;
        phase='DC_REDIRECT';
        const id=error.newDc;
        if(!Number.isInteger(id)||id<1||id>5||id===client.session.dcId)
          return result(502,'TELEGRAM_DC_REDIRECT_FAILED');
        const {ipAddress,port}=await client.getDC(id);
        if(!ipAddress||!Number.isInteger(port)||port<1||port>65535)
          return result(502,'TELEGRAM_DC_REDIRECT_FAILED');
        await client.destroy().catch(()=>{});
        client=undefined;
        // Route comes from the official provider's data-center configuration, never from form input.
        client=newClient({...record,dcRoute:{id,ipAddress,port}});
        await client.connect();
        phase='PROVIDER';
        sent=await client.sendCode(record,record.phone);
      }
      if (!sent?.phoneCodeHash || sent.emailRequired)
        return result(409,'TELEGRAM_LOGIN_METHOD_UNSUPPORTED');
      const session = client.session.save();
      if (!session) return result(502,'TELEGRAM_SESSION_UNAVAILABLE');
      await save({...record,session,phase:'CODE',codeHash:sent.phoneCodeHash,expiresAt:clock()+loginLifetime});
      return result(200,'CODE_REQUIRED');
    }
    if (action === 'complete') {
      let user;
      if (record.phase === 'PASSWORD') {
        if (typeof body.password !== 'string' || !body.password || body.password.length > 256)
          return result(400,'INVALID_PASSWORD');
        const params = await client.invoke(new Api.account.GetPassword());
        const proof = await computeCheck(params,body.password);
        const reply = await client.invoke(new Api.auth.CheckPassword({password:proof}));
        user = reply.user;
      } else {
        const code = String(body.code || '').trim();
        if (!/^\d{4,10}$/.test(code)) return result(400,'INVALID_CODE');
        try {
          const reply = await client.invoke(new Api.auth.SignIn({
            phoneNumber:record.phone,phoneCodeHash:record.codeHash,phoneCode:code
          }));
          user = reply.user;
        } catch (error) {
          if (error?.errorMessage !== 'SESSION_PASSWORD_NEEDED') throw error;
          await save({...record,phase:'PASSWORD',session:client.session.save()});
          return result(200,'PASSWORD_REQUIRED');
        }
      }
      const profile = accountProfile(user);
      const session = client.session.save();
      if (!profile || !session) return result(409,'TELEGRAM_USER_AUTH_REQUIRED');
      await save({phase:'ACTIVE',apiId:record.apiId,apiHash:record.apiHash,session,profile});
      return result(200,'CONNECTED',profile);
    }
    if (action === 'disconnect') {
      try {
        await client.invoke(new Api.auth.LogOut());
      } catch (error) {
        if (safeError(error).status !== 'TELEGRAM_SESSION_EXPIRED') throw error;
      }
      await remove();
      return result(200,'DISCONNECTED');
    }
    const profile = accountProfile(await client.getMe());
    if (!profile || profile.account_id !== current.profile?.account_id)
      return result(409,'TELEGRAM_ACCOUNT_NOT_VERIFIED');
    if (action === 'status') return result(200,'CONNECTED',profile);

    const entity = await client.getEntity('@'+username);
    if (!(entity instanceof Api.Channel) || !entity.megagroup)
      return result(404,'TELEGRAM_SUPERGROUP_REQUIRED');
    await client.invoke(new Api.channels.GetParticipant({channel:entity,participant:new Api.InputPeerSelf()}));
    return result(200,'GROUP_MEMBERSHIP_VERIFIED',{group:entity.username || username,title:entity.title});
  } catch (error) {
    const {http,status} = safeError(error,phase);
    return result(http,status,{phase});
  } finally {
    if(client) await client.destroy().catch(()=>{});
  }
}
