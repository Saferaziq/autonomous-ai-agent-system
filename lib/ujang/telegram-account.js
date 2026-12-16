import { TelegramClient, Api } from 'teleproto';
import { StringSession } from 'teleproto/sessions';
import { computeCheck } from 'teleproto/Password.js';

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

function safeError(error) {
  const code = String(error?.errorMessage || '');
  if (/^FLOOD_WAIT(?:_\d+)?$/.test(code)) return {http:429,status:'TELEGRAM_RATE_LIMIT'};
  if (['PHONE_CODE_INVALID','PHONE_CODE_EMPTY','PASSWORD_HASH_INVALID'].includes(code))
    return {http:400,status:code};
  if (['PHONE_CODE_EXPIRED','AUTH_KEY_UNREGISTERED','SESSION_REVOKED','SESSION_EXPIRED'].includes(code))
    return {http:409,status:'TELEGRAM_SESSION_EXPIRED'};
  if (['USER_NOT_PARTICIPANT','CHANNEL_PRIVATE'].includes(code))
    return {http:403,status:'TELEGRAM_GROUP_NOT_AVAILABLE'};
  if (['USERNAME_INVALID','USERNAME_NOT_OCCUPIED'].includes(code))
    return {http:404,status:'TELEGRAM_GROUP_NOT_FOUND'};
  return {http:502,status:'TELEGRAM_ACCOUNT_REQUEST_FAILED'};
}

function makeClient(record) {
  const client = new TelegramClient(new StringSession(record.session || ''),record.apiId,record.apiHash,{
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

  const client = newClient(record);
  try {
    await client.connect();
    if (action === 'begin') {
      const sent = await client.sendCode(record,record.phone);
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
    const {http,status} = safeError(error);
    return result(http,status);
  } finally {
    await client.destroy().catch(()=>{});
  }
}
