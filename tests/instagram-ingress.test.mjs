import test from "node:test";
import assert from "node:assert/strict";
import {persistInstagramEvents} from "../cloudflare/instagram-ingress.mjs";

const env={UJANG_OWNER_USER_ID:"00000000-0000-4000-8000-000000000001",SUPABASE_SERVICE_ROLE_KEY:"test-only"};
const event=(overrides={})=>({entry:[{id:"12345",messaging:[{sender:{id:"67890"},recipient:{id:"12345"},message:{mid:"m1",text:"Halo"}}]}],...overrides});
function mockDb() {
  const writes=[];
  async function db(_env,table,query,options) {
    if(table==="ujang_social_accounts") return [{id:"00000000-0000-4000-8000-000000000002"}];
    if(table==="ujang_social_events" && options?.method==="POST") {writes.push({query,options});return null;}
    throw Error("unexpected database call");
  }
  return {db,writes};
}
test("persists inbound Instagram event with idempotent conflict key",async()=>{
  const {db,writes}=mockDb();
  assert.equal(await persistInstagramEvents(env,event(),db),1);
  assert.equal(writes.length,1);
  assert.match(writes[0].query,/on_conflict=owner_id,provider,external_event_id/);
  assert.equal(writes[0].options.body.sanitized_payload.text,"Halo");
});
test("ignores echo and non-message events",async()=>{
  const {db,writes}=mockDb();
  const e=event();e.entry[0].messaging=[{message:{mid:"m2",is_echo:true}},{read:{watermark:1}}];
  assert.equal(await persistInstagramEvents(env,e,db),0);
  assert.equal(writes.length,0);
});
test("rejects recipient mismatch",async()=>{
  const {db}=mockDb();const e=event();e.entry[0].messaging[0].recipient.id="999";
  await assert.rejects(persistInstagramEvents(env,e,db),/RECIPIENT_MISMATCH/);
});
test("rejects unknown registered account",async()=>{
  await assert.rejects(persistInstagramEvents(env,event(),async()=>[]),/ACCOUNT_NOT_REGISTERED/);
});
test("propagates storage failures for Meta retry",async()=>{
  const {db}=mockDb();
  await assert.rejects(persistInstagramEvents(env,event(),async(...args)=>{
    if(args[1]==="ujang_social_events") throw Error("database offline");
    return db(...args);
  }),/database offline/);
});
test("rejects missing service role configuration",async()=>{
  const {db}=mockDb();
  await assert.rejects(persistInstagramEvents({...env,SUPABASE_SERVICE_ROLE_KEY:""},event(),db),/INGRESS_NOT_CONFIGURED/);
});
