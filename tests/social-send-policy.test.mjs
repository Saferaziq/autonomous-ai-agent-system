import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/social-send.js";

function responseStub() {
  return { statusCode:200, body:null, status(code){this.statusCode=code;return this;}, json(value){this.body=value;return this;}, end(){return this;}, setHeader(){} };
}
const owner="11111111-1111-4111-8111-111111111111";
const baseEnv={
  SUPABASE_URL:"https://lhqinxxgwsrduzdcxpox.supabase.co",
  SUPABASE_ANON_KEY:"test-anon",
  UJANG_OWNER_USER_ID:owner,
  UJANG_OWNER_EMAIL:"owner@example.test"
};
function withEnv() {
  const old=Object.fromEntries(Object.keys(baseEnv).map(k=>[k,process.env[k]]));
  Object.assign(process.env,baseEnv);
  return () => { for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;} };
}

test("social reply approval request records a payload hash and does not send a provider message", async()=>{
  const originalFetch=globalThis.fetch, restore=withEnv(), calls=[];
  globalThis.fetch=async(input,init={})=>{
    const url=new URL(input),method=init.method||"GET",body=init.body?JSON.parse(init.body):null;
    calls.push({url,method,body});
    if(url.pathname==="/auth/v1/user")return new Response(JSON.stringify({id:owner,email:"owner@example.test"}),{status:200});
    if(url.pathname.endsWith("/ujang_settings"))return new Response(JSON.stringify([{emergency_stopped:false}]),{status:200});
    if(url.pathname.endsWith("/ujang_connector_runtime_controls"))return new Response(JSON.stringify([{master_stop:false}]),{status:200});
    if(url.pathname.endsWith("/ujang_social_conversations"))return new Response(JSON.stringify([{id:"conversation-1",social_account_id:"account-1",provider:"TELEGRAM",external_conversation_id:"123456"}]),{status:200});
    if(url.pathname.endsWith("/ujang_social_accounts"))return new Response(JSON.stringify([{id:"account-1",provider:"TELEGRAM",external_account_id:"987654",connection_status:"CONNECTED"}]),{status:200});
    if(url.pathname.endsWith("/ujang_approvals")&&method==="POST")return new Response(JSON.stringify([{id:"approval-1"}]),{status:201});
    throw new Error("Unexpected request "+url.href);
  };
  try{
    const res=responseStub();
    await handler({method:"POST",headers:{authorization:"Bearer owner-session",origin:"https://autonomous-ai-agent-system.vercel.app"},body:{action:"request_approval",provider:"TELEGRAM",conversation_id:"conversation-1",content:"Halo, kami siap membantu."}},res);
    assert.equal(res.statusCode,201);
    assert.equal(res.body.status,"WAITING_APPROVAL");
    assert.equal(res.body.approval_id,"approval-1");
    const approval=calls.find(x=>x.url.pathname.endsWith("/ujang_approvals")&&x.method==="POST");
    assert.equal(approval.body.action_type,"SOCIAL_SEND");
    assert.equal(approval.body.status,"WAITING APPROVAL");
    assert.equal(approval.body.payload_hash.length,64);
    assert.equal(calls.some(x=>x.url.hostname==="api.telegram.org"),false);
  }finally{globalThis.fetch=originalFetch;restore();}
});

test("social reply cannot send when the Owner approval is missing", async()=>{
  const originalFetch=globalThis.fetch, restore=withEnv(), calls=[];
  globalThis.fetch=async(input,init={})=>{
    const url=new URL(input),method=init.method||"GET";
    calls.push({url,method});
    if(url.pathname==="/auth/v1/user")return new Response(JSON.stringify({id:owner,email:"owner@example.test"}),{status:200});
    if(url.pathname.endsWith("/ujang_settings"))return new Response(JSON.stringify([{emergency_stopped:false}]),{status:200});
    if(url.pathname.endsWith("/ujang_connector_runtime_controls"))return new Response(JSON.stringify([{master_stop:false}]),{status:200});
    if(url.pathname.endsWith("/ujang_social_conversations"))return new Response(JSON.stringify([{id:"conversation-1",social_account_id:"account-1",provider:"TELEGRAM",external_conversation_id:"123456"}]),{status:200});
    if(url.pathname.endsWith("/ujang_social_accounts"))return new Response(JSON.stringify([{id:"account-1",provider:"TELEGRAM",external_account_id:"987654",connection_status:"CONNECTED"}]),{status:200});
    if(url.pathname.endsWith("/ujang_approvals"))return new Response("[]",{status:200});
    throw new Error("Provider API must not be called");
  };
  try{
    const res=responseStub();
    await handler({method:"POST",headers:{authorization:"Bearer owner-session",origin:"https://autonomous-ai-agent-system.vercel.app"},body:{action:"send_approved",provider:"TELEGRAM",conversation_id:"conversation-1",content:"Halo",approval_id:"missing-approval"}},res);
    assert.equal(res.statusCode,403);
    assert.equal(res.body.status,"APPROVAL_REQUIRED");
    assert.equal(calls.some(x=>x.url.hostname==="api.telegram.org"),false);
  }finally{globalThis.fetch=originalFetch;restore();}
});
