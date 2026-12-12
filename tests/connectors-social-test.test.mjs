import test from "node:test";
import assert from "node:assert/strict";
import handler, { encryptSecret } from "../api/connectors.js";

function responseStub() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; },
    setHeader() {}
  };
}

test("Telegram connection test decrypts server-side token and never returns it", async () => {
  const originalFetch = globalThis.fetch;
  const oldEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    UJANG_OWNER_USER_ID: process.env.UJANG_OWNER_USER_ID,
    UJANG_OWNER_EMAIL: process.env.UJANG_OWNER_EMAIL,
    UJANG_VAULT_KEY: process.env.UJANG_VAULT_KEY
  };
  const token = "123456789:secret-telegram-token";
  process.env.SUPABASE_URL = "https://ujang-test.supabase.co";
  process.env.SUPABASE_ANON_KEY = "test-anon";
  process.env.UJANG_OWNER_USER_ID = "11111111-1111-4111-8111-111111111111";
  process.env.UJANG_OWNER_EMAIL = "owner@example.test";
  process.env.UJANG_VAULT_KEY = "stable-test-vault-key";
  const encrypted = encryptSecret(token);
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : null });
    if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify({
      id: process.env.UJANG_OWNER_USER_ID, email: process.env.UJANG_OWNER_EMAIL
    }), { status: 200 });
    if (url.pathname.endsWith("/ujang_settings")) return new Response(JSON.stringify([{ emergency_stopped:false }]), { status:200 });
    if (url.pathname.endsWith("/ujang_connector_runtime_controls")) return new Response(JSON.stringify([{ master_stop:false }]), { status:200 });
    if (url.pathname.endsWith("/ujang_secrets_vault")) return new Response(JSON.stringify([encrypted]), { status:200 });
    if (url.hostname === "api.telegram.org") return new Response(JSON.stringify({
      ok:true, result:{ id:987654, username:"ujang_test_bot", first_name:"UJANG Test" }
    }), { status:200 });
    if (url.pathname.endsWith("/ujang_social_accounts") && method === "POST") return new Response(JSON.stringify([{
      id:"account-1", provider:"TELEGRAM", external_account_id:"987654", account_name:"@ujang_test_bot", connection_status:"CONNECTED"
    }]), { status:201 });
    throw new Error("Unexpected fetch " + url.href);
  };
  try {
    const res = responseStub();
    await handler({
      method:"POST",
      headers:{ authorization:"Bearer owner-session", origin:"https://autonomous-ai-agent-system.vercel.app" },
      body:{ action:"social_test", provider:"TELEGRAM" }
    }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.status, "CONNECTED");
    assert.equal(res.body.account.account_name, "@ujang_test_bot");
    assert.equal(JSON.stringify(res.body).includes(token), false);
    assert.ok(calls.some(call => call.url.hostname === "api.telegram.org"));
    const accountWrite = calls.find(call => call.url.pathname.endsWith("/ujang_social_accounts") && call.method === "POST");
    assert.equal(accountWrite.body.connection_status, "CONNECTED");
    assert.equal(JSON.stringify(accountWrite.body).includes(token), false);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("Telegram webhook setup uses Vault credentials and configures the fixed callback", async () => {
  const originalFetch = globalThis.fetch;
  const oldEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    UJANG_OWNER_USER_ID: process.env.UJANG_OWNER_USER_ID,
    UJANG_OWNER_EMAIL: process.env.UJANG_OWNER_EMAIL,
    UJANG_VAULT_KEY: process.env.UJANG_VAULT_KEY
  };
  const token = "123456789:secret-telegram-token";
  const webhookSecret = "safe_webhook_secret_2026";
  Object.assign(process.env, {
    SUPABASE_URL:"https://ujang-test.supabase.co",
    SUPABASE_ANON_KEY:"test-anon",
    UJANG_OWNER_USER_ID:"11111111-1111-4111-8111-111111111111",
    UJANG_OWNER_EMAIL:"owner@example.test",
    UJANG_VAULT_KEY:"stable-test-vault-key"
  });
  const encryptedToken = encryptSecret(token), encryptedWebhook = encryptSecret(webhookSecret);
  const calls=[];
  globalThis.fetch=async(input,init={})=>{
    const url=new URL(input),method=init.method||"GET";
    calls.push({url,method,body:init.body?JSON.parse(init.body):null});
    if(url.pathname==="/auth/v1/user")return new Response(JSON.stringify({id:process.env.UJANG_OWNER_USER_ID,email:process.env.UJANG_OWNER_EMAIL}),{status:200});
    if(url.pathname.endsWith("/ujang_settings"))return new Response(JSON.stringify([{emergency_stopped:false}]),{status:200});
    if(url.pathname.endsWith("/ujang_connector_runtime_controls"))return new Response(JSON.stringify([{master_stop:false}]),{status:200});
    if(url.pathname.endsWith("/ujang_secrets_vault")){
      const key=url.searchParams.get("secret_key");
      return new Response(JSON.stringify([key==="eq.SOCIAL_TELEGRAM_BOT_TOKEN"?encryptedToken:encryptedWebhook]),{status:200});
    }
    if(url.hostname==="api.telegram.org"&&url.pathname.endsWith("/getMe"))return new Response(JSON.stringify({ok:true,result:{id:987654,username:"ujang_test_bot"}}),{status:200});
    if(url.hostname==="api.telegram.org"&&url.pathname.endsWith("/setWebhook"))return new Response(JSON.stringify({ok:true,result:true}),{status:200});
    if(url.pathname.endsWith("/ujang_social_accounts")&&method==="POST")return new Response(JSON.stringify([{id:"account-1"}]),{status:201});
    throw new Error("Unexpected fetch "+url.href);
  };
  try{
    const res=responseStub();
    await handler({method:"POST",headers:{authorization:"Bearer owner-session",origin:"https://autonomous-ai-agent-system.vercel.app"},body:{action:"social_webhook_setup",provider:"TELEGRAM"}},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.status,"WEBHOOK_ACTIVE");
    const setWebhook=calls.find(x=>x.url.hostname==="api.telegram.org"&&x.url.pathname.endsWith("/setWebhook"));
    assert.equal(setWebhook.body.url,"https://autonomous-ai-agent-system.vercel.app/api/telegram-webhook");
    assert.equal(setWebhook.body.secret_token,webhookSecret);
    assert.equal(JSON.stringify(res.body).includes(token),false);
  }finally{
    globalThis.fetch=originalFetch;
    for(const[key,value]of Object.entries(oldEnv)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  }
});
