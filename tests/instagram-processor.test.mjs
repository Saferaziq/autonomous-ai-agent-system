import test from "node:test";
import assert from "node:assert/strict";
import {processInstagramInbox} from "../cloudflare/instagram-processor.mjs";
const env={UJANG_INSTAGRAM_AUTO_REPLY_ENABLED:"true",META_INSTAGRAM_ACCESS_TOKEN:"test",META_INSTAGRAM_MESSAGES_ENDPOINT:"https://graph.instagram.com/v22.0/12345/messages",UJANG_OWNER_USER_ID:"owner"};
function setup() {
  const calls=[];const record={id:"event1",sanitized_payload:{sender_id:"67890",text:"Halo"}};
  const db=async(_env,table,query,options)=>{
    calls.push({table,query,options});
    if(!options) return [record];
    if(query.includes("processing_status=eq.RECEIVED")) return [{id:"event1"}];
    return [];
  };
  return {calls,db};
}
test("feature off never touches database or Meta",async()=>{
  const {db}=setup();
  assert.deepEqual(await processInstagramInbox({...env,UJANG_INSTAGRAM_AUTO_REPLY_ENABLED:"false"},{db:()=>{throw Error("db called")},checkSafety:()=>{throw Error("safety called")},generateText:()=>{},send:()=>{}}),{status:"DISABLED"});
});
test("rejects unapproved Meta destination",async()=>{
  const {db}=setup();
  await assert.rejects(processInstagramInbox({...env,META_INSTAGRAM_MESSAGES_ENDPOINT:"https://evil.example/messages"},{db,checkSafety:async()=>{},generateText:async()=>{},send:async()=>{}}),/META_ENDPOINT_NOT_ALLOWED/);
});
test("sends one reply and marks event processed only with Meta message id",async()=>{
  const {db,calls}=setup();let sent=0;
  const result=await processInstagramInbox(env,{db,checkSafety:async()=>{},generateText:async()=>({text:"Halo, ada yang bisa dibantu?"}),send:async()=>{sent++;return {ok:true,json:async()=>({message_id:"mid-123"})}}});
  assert.equal(result.status,"SENT");assert.equal(sent,1);
  assert.ok(calls.some(c=>c.options?.body?.processing_status==="PROCESSED"));
});
test("Meta response without message id must fail closed",async()=>{
  const {db,calls}=setup();
  const result=await processInstagramInbox(env,{db,checkSafety:async()=>{},generateText:async()=>({text:"Halo, ada yang bisa dibantu?"}),send:async()=>({ok:true,json:async()=>({recipient_id:"67890"})})});
  assert.equal(result.status,"FAILED");
  assert.ok(calls.some(c=>c.options?.body?.processing_status==="FAILED"));
});
test("safety rejection prevents outbound request",async()=>{
  const {db}=setup();let sent=false;
  await assert.rejects(processInstagramInbox(env,{db,checkSafety:async()=>{throw Error("STOP")},generateText:async()=>({text:"reply"}),send:async()=>{sent=true}}),/STOP/);
  assert.equal(sent,false);
});
