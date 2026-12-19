// Instagram webhook boundary. No event is acknowledged until a durable handler exists.
function equalHex(a,b) {
  if (!/^[a-f0-9]{64}$/i.test(a||"") || !/^[a-f0-9]{64}$/i.test(b||"")) return false;
  let mismatch=0;
  for(let i=0;i<64;i++) mismatch |= a.charCodeAt(i)^b.charCodeAt(i);
  return mismatch===0;
}
export async function verifyInstagramSignature(body, signature, appSecret) {
  if (!appSecret || !signature?.startsWith("sha256=")) return false;
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(appSecret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const digest=new Uint8Array(await crypto.subtle.sign("HMAC",key,body));
  const expected=Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("");
  return equalHex(expected,signature.slice(7));
}
export async function instagramWebhook(request,env,handleEvent) {
  const url=new URL(request.url);
  if(request.method==="GET") {
    const mode=url.searchParams.get("hub.mode");
    const token=url.searchParams.get("hub.verify_token");
    const challenge=url.searchParams.get("hub.challenge");
    if(!env.META_WEBHOOK_VERIFY_TOKEN || mode!=="subscribe" || token!==env.META_WEBHOOK_VERIFY_TOKEN || !challenge)
      return new Response("Forbidden",{status:403});
    return new Response(challenge,{status:200,headers:{"content-type":"text/plain"}});
  }
  if(request.method!=="POST") return new Response("Method not allowed",{status:405});
  if(!env.META_APP_SECRET) return new Response("Not configured",{status:503});
  const raw=await request.arrayBuffer();
  if(raw.byteLength>1024*1024) return new Response("Payload too large",{status:413});
  if(!await verifyInstagramSignature(raw,request.headers.get("x-hub-signature-256"),env.META_APP_SECRET))
    return new Response("Invalid signature",{status:403});
  let event;
  try {event=JSON.parse(new TextDecoder().decode(raw));} catch {return new Response("Invalid JSON",{status:400});}
  if(event?.object!=="instagram" || !Array.isArray(event.entry)) return new Response("Invalid event",{status:400});
  if(typeof handleEvent!=="function") return new Response("Ingestion unavailable",{status:503});
  try {
    await handleEvent(event);
    return new Response("EVENT_PERSISTED",{status:200});
  } catch {
    // Let Meta retry. Never acknowledge an event that was not persisted.
    return new Response("Ingestion failed",{status:503});
  }
}
