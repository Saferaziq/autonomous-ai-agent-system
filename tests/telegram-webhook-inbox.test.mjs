import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/telegram-webhook.js";
function response(){return{statusCode:200,body:null,status(c){this.statusCode=c;return this;},json(v){this.body=v;return this;},end(){return this;},setHeader(){}};}
const owner="11111111-1111-4111-8111-111111111111";
test("Telegram webhook rejects invalid secret before database access",async()=>{
 const original=globalThis.fetch,keys=["TELEGRAM_WEBHOOK_SECRET","SUPABASE_URL","SUPABASE_PROJECT_REF"];
 const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 Object.assign(process.env,{TELEGRAM_WEBHOOK_SECRET:"secret-value",SUPABASE_URL:"https://lhqinxxgwsrduzdcxpox.supabase.co",SUPABASE_PROJECT_REF:"lhqinxxgwsrduzdcxpox",SUPABASE_SERVICE_ROLE_KEY:"service-test",UJANG_OWNER_USER_ID:owner});
 let calls=0;globalThis.fetch=async()=>{calls++;throw new Error("must not access database");};
 try{const res=response();await handler({method:"POST",headers:{"x-telegram-bot-api-secret-token":"wrong"},body:{}},res);assert.equal(res.statusCode,401);assert.equal(res.body.status,"INVALID_WEBHOOK_SECRET");assert.equal(calls,0);}
 finally{globalThis.fetch=original;for(const[k,v]of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
test("Telegram webhook stores inbound message and deduplicates update",async()=>{
 const original=globalThis.fetch,keys=["TELEGRAM_WEBHOOK_SECRET","TELEGRAM_BOT_ID","SUPABASE_URL","SUPABASE_PROJECT_REF","SUPABASE_SERVICE_ROLE_KEY","UJANG_OWNER_USER_ID"];
 const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 Object.assign(process.env,{TELEGRAM_WEBHOOK_SECRET:"secret-value",TELEGRAM_BOT_ID:"987654",SUPABASE_URL:"https://lhqinxxgwsrduzdcxpox.supabase.co",SUPABASE_PROJECT_REF:"lhqinxxgwsrduzdcxpox",SUPABASE_SERVICE_ROLE_KEY:"service-test",UJANG_OWNER_USER_ID:owner});
 const calls=[];globalThis.fetch=async(input,init={})=>{
  const url=new URL(input),method=init.method||"GET",body=init.body?JSON.parse(init.body):null;calls.push({url,method,body});
  if(url.pathname.endsWith("/ujang_social_accounts")&&method==="GET")return new Response("[]",{status:200});
  if(url.pathname.endsWith("/ujang_social_accounts")&&method==="POST")return new Response(JSON.stringify([{id:"account-1"}]),{status:201});
  if(url.pathname.endsWith("/ujang_social_messages")&&method==="GET")return new Response("[]",{status:200});
  if(url.pathname.endsWith("/ujang_social_conversations")&&method==="GET")return new Response("[]",{status:200});
  if(url.pathname.endsWith("/ujang_social_conversations")&&method==="POST")return new Response(JSON.stringify([{id:"conversation-1"}]),{status:201});
  if(url.pathname.endsWith("/ujang_social_messages")&&method==="POST")return new Response(null,{status:201});
  throw new Error("Unexpected "+url.href);
 };
 try{
  const res=response();await handler({method:"POST",headers:{"x-telegram-bot-api-secret-token":"secret-value"},body:{update_id:555,message:{message_id:77,date:1797033600,chat:{id:12345},from:{id:54321,first_name:"Test"},text:"Halo UJANG"}}},res);
  assert.equal(res.statusCode,200);assert.equal(res.body.status,"SAVED");
  const write=calls.find(x=>x.url.pathname.endsWith("/ujang_social_messages")&&x.method==="POST");
  assert.equal(write.body.provider,"TELEGRAM");assert.equal(write.body.direction,"INBOUND");assert.equal(write.body.content,"Halo UJANG");assert.equal(write.body.idempotency_key,"telegram:987654:555");
 }finally{globalThis.fetch=original;for(const[k,v]of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
