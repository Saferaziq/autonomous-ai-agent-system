import test from 'node:test';
import assert from 'node:assert/strict';
import { handleTelegramAccount } from '../lib/ujang/telegram-account.js';

test('owner verifies Telegram account without storing the login code', async () => {
  let record=null;
  let closed=0;
  const state={load:async()=>record,save:async value=>{record=value;},remove:async()=>{record=null;},
    newClient:()=>({connect:async()=>{}, destroy:async()=>{closed++;},session:{save:()=> 'fixture-session'},
      sendCode:async()=>({phoneCodeHash:'fixture-challenge'}), getMe:async()=>({id:77,username:'nexaflow'}),
      invoke:async req=>{
        if (req.className==='auth.LogOut') return {};
        assert.equal(req.phoneCode,'24680');
        return {user:{id:77,username:'nexaflow'}};
      }})};
  const call = (action,body={}) => handleTelegramAccount({action,body,...state});
  assert.equal((await call('begin',{api_id:0})).http,400);
  assert.equal((await call('begin',{api_id:'123',api_hash:'a'.repeat(32),phone:'+628123456789'})).body.status,'CODE_REQUIRED');
  assert.equal((await call('status')).body.status,'CODE_REQUIRED');
  assert.equal((await call('complete',{code:'24680'})).body.status,'CONNECTED');
  assert.equal(record.phase,'ACTIVE');
  assert.equal(Object.hasOwn(record,'phone'),false);
  assert.equal(JSON.stringify(record).includes('24680'),false);
  assert.equal((await call('status')).body.username,'nexaflow');
  assert.equal((await call('disconnect')).body.status,'DISCONNECTED');
  assert.equal(record,null);
  assert.equal(closed,4);
});
