import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import handler from "../api/wa-webhook.js";

function resStub() {
  return {
    statusCode:200, body:null, sent:null,
    status(code){this.statusCode=code;return this;},
    json(value){this.body=value;return this;},
    send(value){this.sent=value;return this;},
    end(){return this;},
    setHeader(){}
  };
}
function sign(raw, secret) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
}
const owner = "11111111-1111-4111-8111-111111111111";
const payload = {
  object:"whatsapp_business_account",
  entry:[{changes:[{field:"messages",value:{
    metadata:{phone_number_id:"123456789"},
    contacts:[{wa_id:"628123456789",profile:{name:"Customer Test"}}],
    messages:[{id:"wamid.test.001",from:"628123456789",timestamp:"1797033600",type:"text",text:{body:"Halo UJANG"}}]
  }}]}]
};

test("WhatsApp webhook rejects invalid signatures before database access", async () => {
  const originalFetch=globalThis.fetch;
  const keys=["META_APP_SECRET","SUPABASE_URL","SUPABASE_PROJECT_REF","SUPABASE_SERVICE_ROLE_KEY","UJANG_OWNER_USER_ID"]; const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  process.env.META_APP_SECRET="meta-test-secret";
  process.env.SUPABASE_URL="https://lhqinxxgwsrduzdcxpox.supabase.co";
  process.env.SUPABASE_PROJECT_REF="lhqinxxgwsrduzdcxpox";
  process.env.SUPABASE_SERVICE_ROLE_KEY="service-test"; process.env.UJANG_OWNER_USER_ID=owner;
  let calls=0; globalThis.fetch=async()=>{calls++;throw new Error("database must not be called");};
  try {
    const raw=Buffer.from(JSON.stringify(payload)); const res=resStub();
    await handler({method:"POST",headers:{"x-hub-signature-256":"sha256="+"0".repeat(64)},rawBody:raw},res);
    assert.equal(res.statusCode,401);
    assert.equal(res.body.status,"INVALID_WEBHOOK_SIGNATURE");
    assert.equal(calls,0);
  } finally {
    globalThis.fetch=originalFetch;
    for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
});

test("WhatsApp webhook persists inbound messages with provider idempotency", async () => {
  const originalFetch=globalThis.fetch;
  const keys=["META_APP_SECRET","SUPABASE_URL","SUPABASE_PROJECT_REF","SUPABASE_SERVICE_ROLE_KEY","UJANG_OWNER_USER_ID"];
  const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  Object.assign(process.env,{
    META_APP_SECRET:"meta-test-secret",
    SUPABASE_URL:"https://lhqinxxgwsrduzdcxpox.supabase.co",
    SUPABASE_PROJECT_REF:"lhqinxxgwsrduzdcxpox",
    SUPABASE_SERVICE_ROLE_KEY:"service-role-test",
    UJANG_OWNER_USER_ID:owner
  });
  const calls=[];
  globalThis.fetch=async(input,init={})=>{
    const url=new URL(input), method=init.method||"GET";
    const body=init.body?JSON.parse(init.body):null;
    calls.push({url,method,body});
    if(url.pathname.endsWith("/ujang_social_accounts")&&method==="GET")return new Response("[]",{status:200});
    if(url.pathname.endsWith("/ujang_social_accounts")&&method==="POST")return new Response(JSON.stringify([{id:"account-1",connection_status:"NEEDS_AUTH"}]),{status:201});
    if(url.pathname.endsWith("/ujang_social_messages")&&method==="GET")return new Response("[]",{status:200});
    if(url.pathname.endsWith("/ujang_social_conversations")&&method==="GET")return new Response("[]",{status:200});
    if(url.pathname.endsWith("/ujang_social_conversations")&&method==="POST")return new Response(JSON.stringify([{id:"conversation-1",unread_count:1}]),{status:201});
    if(url.pathname.endsWith("/ujang_social_messages")&&method==="POST")return new Response(null,{status:201});
    throw new Error("Unexpected request: "+url.href);
  };
  try {
    const raw=Buffer.from(JSON.stringify(payload)), res=resStub();
    await handler({method:"POST",headers:{"x-hub-signature-256":sign(raw,"meta-test-secret")},rawBody:raw},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.inbound_saved,1);
    const messageWrite=calls.find(x=>x.url.pathname.endsWith("/ujang_social_messages")&&x.method==="POST");
    assert.equal(messageWrite.body.owner_id,owner);
    assert.equal(messageWrite.body.conversation_id,"conversation-1");
    assert.equal(messageWrite.body.direction,"INBOUND");
    assert.equal(messageWrite.body.content,"Halo UJANG");
    assert.match(messageWrite.body.idempotency_key,/wamid\.test\.001/);
    assert.equal(JSON.stringify(messageWrite.body).includes("meta-test-secret"),false);
  } finally {
    globalThis.fetch=originalFetch;
    for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
});
