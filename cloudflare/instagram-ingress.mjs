// Durable Instagram inbox ingress; never sends outbound messages.
export async function persistInstagramEvents(env,event,db) {
  if(!env.UJANG_OWNER_USER_ID || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("INGRESS_NOT_CONFIGURED");
  const owner=encodeURIComponent(env.UJANG_OWNER_USER_ID);
  let persisted=0;
  for(const entry of event.entry) {
    const accountId=String(entry.id||"");
    if(!/^[0-9]{1,32}$/.test(accountId)) throw new Error("INVALID_ACCOUNT_ID");
    const accounts=await db(env,"ujang_social_accounts",
      `select=id&owner_id=eq.${owner}&provider=eq.INSTAGRAM&external_account_id=eq.${encodeURIComponent(accountId)}&status=eq.CONNECTED&limit=1`);
    if(!Array.isArray(accounts)||accounts.length!==1) throw new Error("INSTAGRAM_ACCOUNT_NOT_REGISTERED");
    for(const item of entry.messaging||[]) {
      // Do not treat delivery receipts or echo messages as inbound customer DMs.
      if(!item.message?.mid || item.message.is_echo===true) continue;
      const recipient=String(item.recipient?.id||accountId);
      if(recipient!==accountId) throw new Error("INSTAGRAM_RECIPIENT_MISMATCH");
      const sender=String(item.sender?.id||"");
      if(!/^[0-9]{1,32}$/.test(sender)) continue;
      const mid=String(item.message.mid);
      if(mid.length>256) throw new Error("INVALID_MESSAGE_ID");
      const payload={
        owner_id:env.UJANG_OWNER_USER_ID,provider:"INSTAGRAM",
        social_account_id:accounts[0].id,external_event_id:mid,
        event_type:"INBOUND_MESSAGE",processing_status:"RECEIVED",
        sanitized_payload:{sender_id:sender,recipient_id:recipient,
          text:String(item.message.text||"").slice(0,4000),timestamp:item.timestamp||null}
      };
      await db(env,"ujang_social_events","on_conflict=owner_id,provider,external_event_id",{
        method:"POST",headers:{Prefer:"resolution=ignore-duplicates,return=minimal"},body:payload
      });
      persisted++;
    }
  }
  return persisted;
}
