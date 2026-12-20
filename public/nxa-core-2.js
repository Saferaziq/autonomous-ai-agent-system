(()=>{"use strict";const L=window.__nxaBoot,M=window.__nxaOps,P=window.__nxaCore,s=window.__nxaState,{LIVE:x,isLive:w,node:u,link:C,glyph:D,timestampWib:I,copy:v,card:b,empty:c,details:l,time:K,records:U,oppLabels:X,canonicalReview:V,reviewText:W,showOpportunityDetail:F,CW:oa,GOV_RELEASE:y}=L,{sessionInfo:z,session:h,mkBtn:A,fld:H,controlsCard:$,openCreateDevGoalDialog:q}=M,{quotaSnapshot:J,localFetch:Y}=P;function E(e){
  const a=h();if(!a)return;
  const specs=[
    {key:"GEMINI_API_KEY",label:"Google Gemini (Utama)",re:/^AIza[A-Za-z0-9_-]{25,100}$/,hint:"AIza..."},
    {key:"GROQ_API_KEY",label:"Groq (Cadangan Cepat · Llama/Mixtral)",re:/^gsk_[A-Za-z0-9_-]{20,160}$/,hint:"gsk_..."},
    {key:"DEEPSEEK_API_KEY",label:"DeepSeek (Cadangan · Chat/Reasoner)",re:/^sk-[A-Za-z0-9_-]{16,160}$/,hint:"sk-..."},
    {key:"OPENAI_API_KEY",label:"OpenAI (Cadangan · GPT-4o/4.1/o3)",re:/^sk-[A-Za-z0-9_-]{16,220}$/,hint:"sk-..."},
    {key:"ANTHROPIC_API_KEY",label:"Anthropic (Cadangan · Claude)",re:/^sk-ant-[A-Za-z0-9_-]{16,220}$/,hint:"sk-ant-..."},
    {key:"OPENROUTER_API_KEY",label:"OpenRouter (Cadangan Multi-Model)",re:/^sk-or-[A-Za-z0-9_-]{16,220}$/,hint:"sk-or-..."}
  ];
  const t=u("dialog",void 0,"opp-dialog");
  t.setAttribute("aria-labelledby","vault-heading");
  const d=u("h3","Vault API Key AI (Utama & Cadangan)");d.id="vault-heading";
  const i=A("Tutup",()=>t.close());
  const p=c("Isi satu atau beberapa API key sekaligus lalu klik Simpan. Kosongkan kolom yang tidak ingin diubah. Key disimpan terenkripsi untuk auto-failover.");
  const r=u("form",void 0,"vault-form");
  const rows=[];
  for(const sp of specs){
    const inp=Object.assign(u("input"),{type:"password",maxLength:256,autocomplete:"off",spellcheck:!1,placeholder:sp.hint+" (opsional)"});
    const badge=u("small","Memuat status\u2026");
    const fldEl=H(sp.label,inp);
    fldEl.append(badge);
    r.append(fldEl);
    rows.push({sp,inp,badge});
  }
  const loadSaved=async()=>{
    const res=await Y("/api/connectors",a,AbortSignal.timeout(8e3),{action:"vault_list"});
    if(a!==h()||!t.isConnected)return;
    if(!res?.ok||!Array.isArray(res.secrets)){for(const row of rows)row.badge.textContent="Status belum terbaca.";return}
    for(const row of rows){
      const found=res.secrets.find(x=>x.secret_key===row.sp.key);
      row.badge.textContent=found?"Tersimpan: "+(found.masked_hint||"aktif"):"Belum tersimpan";
    }
  };
  const m=u("button","Simpan Semua yang Diisi","btn");m.type="submit";
  const n=u("p");n.setAttribute("role","status");
  let k=!1;
  r.append(m,n);
  r.onsubmit=async f=>{
    if(f.preventDefault(),k||a!==h()||!w){n.textContent="Sesi belum tersedia. Masuk ulang lewat Chat NXA.";return}
    const filled=rows.map(row=>({...row,val:row.inp.value.trim()})).filter(x=>x.val.length>0);
    if(!filled.length){n.textContent="Isi minimal 1 kolom API key terlebih dahulu.";return}
    for(const item of filled){
      if(!item.sp.re.test(item.val)){n.textContent="Format "+item.sp.key+" tidak valid (harus diawali "+item.sp.hint+").";return}
    }
    k=m.disabled=i.disabled=!0;for(const row of rows)row.inp.disabled=!0;
    n.textContent="Menyimpan "+filled.length+" API key ke Vault\u2026";
    const savedKeys=[],failedMsgs=[];
    for(const item of filled){
      const O=await Y("/api/connectors",a,AbortSignal.timeout(12e3),{action:"vault_save",secret_key:item.sp.key,label:item.sp.label,category:"AI_PROVIDER",value:item.val});
      if(a!==h()){t.close();return}
      if(O?.ok===!0&&O.secret_key===item.sp.key){item.inp.value="";savedKeys.push(item.sp.key+(O.masked_hint?" ("+O.masked_hint+")":""))}
      else{failedMsgs.push(item.sp.key+": "+(O?.reason||"gagal"))}
    }
    k=m.disabled=i.disabled=!1;for(const row of rows)row.inp.disabled=!1;
    n.textContent=(savedKeys.length?"Tersimpan: "+savedKeys.join(", ")+". ":"")+(failedMsgs.length?"Gagal: "+failedMsgs.join("; "):"Siap dipakai auto-failover.");
    if(savedKeys.length)void loadSaved();
  };
  t.addEventListener("cancel",f=>{k&&f.preventDefault()});
  t.addEventListener("close",()=>{for(const row of rows)row.inp.value="";t.remove(),e.isConnected&&e.focus()},{once:!0});
  t.append(d,p,r,i);document.body.append(t);t.showModal();void loadSaved();rows[0].inp.focus();
}const _="nxa.workspace.pending",N={gmail:"Gmail",drive:"Google Drive"},S={},G=new URLSearchParams(location.hash.slice(1)),R=new URLSearchParams(location.search),Q=G.get("provider_token")||"",Z=G.has("access_token")||G.has("provider_token")||R.has("code")||G.has("error")||R.has("error"),T=()=>{try{return!!sessionStorage.getItem(_)}catch{return!1}},aa=["/ujang.html","/","/nxa-autonomous.html"].includes(location.pathname)&&(Z||T());
async function readIntegration(kind, id) {
  await s.loadChat();
  if (!window.NXAIntegrationInbox) throw Error("INTEGRATION_UNAVAILABLE");
  return window.NXAIntegrationInbox.read(kind, id);
}

const integrationError = error => ({
  OWNER_REQUIRED: "Masuk dengan akun Google Owner untuk melihat data.",
  GOOGLE_REAUTH_REQUIRED: "Izin Google belum tersedia atau sesi Google berakhir. Masuk kembali dengan Google dan setujui izin.",
  GOOGLE_UNAVAILABLE: "Google belum merespons. Coba lagi atau buka Gmail langsung.",
  GOOGLE_RATE_LIMITED: "Gmail sedang membatasi permintaan. Coba lagi sebentar.",
  SOCIAL_UNAVAILABLE: "Percakapan belum bisa dibaca. Coba lagi."
})[error?.message] || "Data belum bisa dibaca. Coba lagi.";

function integrationDialog(trigger, title, fallback = null) {
  const dialog = u("dialog", undefined, "opp-dialog");
  const label = u("h3", title);
  label.id = "integration-inbox-title";
  dialog.setAttribute("aria-labelledby", label.id);
  const status = u("p");
  status.setAttribute("role", "status");
  const content = u("div");
  dialog.append(label, A("Tutup", () => dialog.close()));
  if (fallback) dialog.append(fallback);
  dialog.append(status, content);
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (trigger.isConnected) trigger.focus();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  let sequence = 0;
  return (fetchItems, render) => {
    const request = ++sequence;
    const session = h();
    content.replaceChildren();
    status.textContent = "Memuat…";
    return Promise.resolve().then(fetchItems).then(items => {
      if (!dialog.open || request !== sequence) return;
      if (h() !== session) return dialog.close();
      status.textContent = "";
      render(items, content);
    }).catch(error => {
      if (dialog.open && request === sequence) status.textContent = integrationError(error);
    });
  };
}

function openGmailInbox(trigger) {
  const load = integrationDialog(trigger, "Email masuk", C("Buka Gmail langsung", "https://mail.google.com/mail/u/0/#inbox"));
  const header = (message, name) => message?.payload?.headers?.find(item => typeof item?.name === "string" && item.name.toLowerCase() === name)?.value;
  function showList(important) {
    return load(() => readIntegration("gmail-list", important), (threads, content) => {
      content.append(A(important ? "Semua email masuk" : "Email penting", () => showList(!important)));
      if (!threads.length) content.append(c("Tidak ada email pada tampilan ini."));
      for (const thread of threads) {
        const subject = header(thread.latest, "subject") || "Percakapan email";
        const preview = thread.latest?.snippet || thread.snippet || "";
        const item = l(subject, preview, true);
        item.append(A("Buka percakapan email", () => showThread(thread.id, important)));
        content.append(item);
      }
    });
  }
  function showThread(id, important) {
    return load(() => readIntegration("gmail-thread", id), (thread, content) => {
      content.append(A("Kembali ke email masuk", () => showList(important)));
      for (const message of thread.messages || []) {
        const subject = header(message, "subject") || "Email";
        const sender = header(message, "from");
        content.append(l(subject, [sender, message.plainText || message.snippet].filter(Boolean).join(" · "), true));
      }
    });
  }
  return showList(false);
}

// Instagram uses the official, account-scoped provider inbox; other providers retain the existing registry inbox.
function openInstagramMarket(trigger){
  const owner=socialSessionIdentity(z());if(!w||!owner)return;
  const dialog=u("dialog",undefined,"opp-dialog");
  const title=u("h3","Riset Pasar Instagram");title.id="ig-market-title";dialog.setAttribute("aria-labelledby",title.id);
  const close=A("Tutup",()=>dialog.close());
  const form=u("form",undefined,"vault-form"),mode=u("select"),query=Object.assign(u("input"),{type:"text",maxLength:61,autocomplete:"off",placeholder:"#hashtag atau @username"});
  for(const [key,label] of [["own","Analisis akun sendiri"],["hashtag","Riset hashtag"],["business","Profil bisnis / kompetitor"],["activity","Aktivitas webhook"]]){
    const option=u("option",label);option.value=key;mode.append(option);
  }
  const field=H("Hashtag / username bisnis",query);
  const submit=u("button","Jalankan riset","btn");submit.type="submit";
  const status=u("p");status.setAttribute("role","status");const output=u("div");
  const sync=()=>{const required=["business","hashtag"].includes(mode.value);field.hidden=!required;query.required=required;query.disabled=!required;if(!required)query.value=""};
  mode.addEventListener("change",sync);form.append(H("Jenis riset",mode),field,submit);
  const number=x=>x==null?"Tidak tersedia":String(x);
  const render=data=>{
    output.replaceChildren();status.textContent=data.status+" · Meta Graph API · "+(data.checked_at?I(data.checked_at):"");
    if(data.account){output.append(l("@"+data.account.username,"Pengikut "+number(data.account.followers)+" · Jumlah konten "+number(data.account.posts),true));if(data.account.source)output.append(C("Buka profil publik",data.account.source))}
    if(data.source)output.append(C("Lihat hashtag",data.source));
    if(data.analysis){const an=data.analysis;output.append(l("Sampel konten",number(an.sample_size)+" · "+number(an.posts_with_visible_counts)+" dengan jumlah suka dan komentar",true),l("Median interaksi",number(an.median_interactions),true));
      if(an.median_interactions_per_100_followers!=null)output.append(l("Median interaksi per 100 pengikut",number(an.median_interactions_per_100_followers),true));
      if(an.sample_posts_by_day&&Object.keys(an.sample_posts_by_day).length)output.append(l("Sebaran tanggal konten dalam sampel",Object.entries(an.sample_posts_by_day).sort().map(([day,count])=>day+": "+count).join(" · "),true));
      if(an.frequent_hashtags?.length)output.append(l("Hashtag berulang",an.frequent_hashtags.map(t=>t.tag+" ("+t.count+")").join(", "),true));
      for(const post of an.strongest_posts?.length?an.strongest_posts:(data.posts||[]).slice(0,5)){const item=l(post.type,"Suka "+number(post.likes)+" · Komentar "+number(post.comments)+" · "+(post.date?I(post.date):""),true);if(post.caption)item.append(u("p",post.caption));if(post.source)item.append(C("Lihat konten asli",post.source));output.append(item)}
    }
    if(data.insights)output.append(l("Insight reach",number(data.insights.reach)+" · "+data.insights.reach_status+" · Media "+data.insights.media_status,true));
    if(data.counts){output.append(l("Event tercatat",String(data.sample_size),true));for(const [key,count] of Object.entries(data.counts))output.append(l(key.replace("INSTAGRAM_",""),String(count),true));if(data.comment_samples?.length)output.append(l("Sampel teks komentar (disamarkan)",data.comment_samples.join(" · "),true))}
    if(data.note)output.append(c(data.note));
  };
  form.onsubmit=async event=>{
    event.preventDefault();if(submit.disabled)return;
    const info=z();if(socialSessionIdentity(info)!==owner){status.textContent="Sesi Owner berubah. Buka kembali panel.";return}
    const payload={action:"research",mode:mode.value,...(["business","hashtag"].includes(mode.value)?{query:query.value.trim()}:{})};
    submit.disabled=true;mode.disabled=true;query.disabled=true;status.textContent="Mengambil data resmi dari Meta…";output.replaceChildren();
    try{const res=await fetch("/api/instagram/setup",{method:"POST",headers:{Authorization:"Bearer "+info.token,"Content-Type":"application/json"},body:JSON.stringify(payload),credentials:"same-origin",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(30000)});
      const data=await res.json().catch(()=>null);
      if(!dialog.open||socialSessionIdentity(z())!==owner)return;
      if(!res.ok||!data?.ok){status.textContent=(data?.reason||"Data riset belum tersedia.")+(data?.status?" · "+data.status:"")+(data?.meta_code!=null?" · kode Meta "+data.meta_code:"");return}
      render(data);
    }catch{if(dialog.open)status.textContent="Permintaan riset belum berhasil. Coba kembali."}finally{submit.disabled=false;mode.disabled=false;sync()}
  };
  dialog.addEventListener("close",()=>{dialog.remove();if(trigger.isConnected)trigger.focus()},{once:true});dialog.append(title,close,form,status,output);document.body.append(dialog);dialog.showModal();sync();
}
function openInstagramInbox(trigger){
  const ownerSession=socialSessionIdentity(z());
  if(!w||!ownerSession)return;
  const liveToken=()=>{const info=z();return socialSessionIdentity(info)===ownerSession?info.token:null};
  const dialog=u("dialog",undefined,"opp-dialog");
  const title=u("h3","Percakapan Instagram · @nxaautonomous");
  title.id="nxa-instagram-inbox-title";dialog.setAttribute("aria-labelledby",title.id);
  const close=A("Tutup",()=>dialog.close());
  const status=u("p");status.setAttribute("role","status");
  const detail=u("div");
  dialog.append(title,close,status,detail);
  dialog.addEventListener("close",()=>{dialog.remove();if(trigger.isConnected)trigger.focus()},{once:true});
  document.body.append(dialog);dialog.showModal();
  let sequence=0,busy=false,sendPending=false;
  const messages={TOKEN_MISSING:"Token Instagram belum tersimpan.",TOKEN_INVALID:"Token tidak valid atau kedaluwarsa.",VAULT_UNAVAILABLE:"Vault tidak dapat dibaca.",META_DENIED:"Meta menolak akses DM. Periksa izin instagram_manage_messages, akses pesan, dan App Review.",RATE_LIMITED:"Meta membatasi permintaan. Tunggu sebentar.",META_UNREACHABLE:"Meta tidak merespons.",THREAD_NOT_FOUND:"Percakapan tidak tersedia pada akun ini.",REPLY_WINDOW_CLOSED:"Waktu balasan 24 jam sudah berakhir atau pengirim belum dapat diverifikasi.",CONFIRMATION_REQUIRED:"Konfirmasi dan isi pesan diperlukan.",SEND_STATUS_UNKNOWN:"Status kirim belum diketahui. Muat ulang percakapan dan periksa sebelum mengirim ulang.",INVALID_RESPONSE:"Respons Meta tidak dapat dibaca."};
  function explain(data){
    return (messages[data?.status]||"Permintaan belum berhasil. Periksa sesi Owner atau akses Meta.")+(Number.isInteger(data?.meta_code)?" (kode Meta "+data.meta_code+")":"");
  }
  async function call(body){
    const token=liveToken();if(!token)return {ok:false,status:"OWNER_REQUIRED"};
    try{
      const res=await fetch("/api/instagram/setup",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body),credentials:"same-origin",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(body.action==="reply"?35000:25000)});
      const data=await res.json().catch(()=>null);
      return data||{ok:false,status:body.action==="reply"?"SEND_STATUS_UNKNOWN":"META_UNREACHABLE"};
    }catch{return {ok:false,status:body.action==="reply"?"SEND_STATUS_UNKNOWN":"META_UNREACHABLE"}}
  }
  function valid(request){return dialog.open&&request===sequence&&!!liveToken()}
  async function loadList(){
    if(sendPending)return;
    const request=++sequence;busy=true;status.textContent="Memuat percakapan dari Meta…";detail.replaceChildren();
    const data=await call({action:"inbox"});busy=false;
    if(!valid(request))return;
    status.textContent=data.ok?"Akses DM: terverifikasi oleh Meta.":explain(data);
    detail.append(A("Muat ulang",loadList));
    if(!data.ok)return;
    if(!data.threads?.length)detail.append(c("Meta belum mengembalikan percakapan pada akun ini. Coba kirim DM dari akun penguji yang disetujui."));
    for(const item of data.threads||[]){
      const name=item.contact?.name||"Kontak Instagram";
      const row=l(name,item.updated_at?I(item.updated_at):"",true);
      row.append(A("Buka percakapan",()=>loadThread(item.id)));detail.append(row);
    }
    if(data.more) detail.append(c("Menampilkan maksimal 50 percakapan pertama."));
  }
  async function loadThread(id,notice=""){
    if(sendPending)return;
    const request=++sequence;busy=true;status.textContent="Memuat pesan dari Meta…";detail.replaceChildren();
    const data=await call({action:"thread",conversation_id:id});busy=false;
    if(!valid(request))return;
    detail.append(A("Kembali ke daftar",loadList),A("Muat ulang pesan",()=>loadThread(id)));
    if(!data.ok){status.textContent=explain(data);return}
    const thread=data.thread;
    status.textContent=notice||"Pesan dari Instagram · maksimal 20 pesan terbaru.";
    for(const message of [...(thread.messages||[])].sort((a,b)=>(Date.parse(a.created_at)||0)-(Date.parse(b.created_at)||0))){
      detail.append(l(message.direction==="OUTBOUND"?"@nxaautonomous":message.sender||thread.contact?.name||"Kontak", [message.body||"Pesan tanpa teks / lampiran",message.created_at?I(message.created_at):""].filter(Boolean).join(" · "),true));
    }
    if(!thread.can_reply){detail.append(c("Balasan belum tersedia. Meta membatasi balasan standar ke 24 jam sejak pesan masuk terakhir."));return}
    const form=u("form",undefined,"vault-form");
    const input=Object.assign(u("textarea"),{required:true,maxLength:1000,rows:3,placeholder:"Tulis balasan…"});
    const send=u("button","Kirim balasan","btn");send.type="submit";
    let replyArmed=false;
    input.oninput=()=>{replyArmed=false};
    form.append(H("Balasan kepada "+(thread.contact?.name||"kontak Instagram"),input),send);
    form.onsubmit=async event=>{
      event.preventDefault();if(sendPending||busy||!liveToken()||!input.value.trim())return;
      if(!replyArmed){replyArmed=true;status.textContent="Klik Kirim balasan sekali lagi untuk konfirmasi mengirim ke "+(thread.contact?.name||"kontak Instagram")+".";return}
      replyArmed=false;
      sendPending=true;send.disabled=true;input.disabled=true;close.disabled=true;
      status.textContent="Mengirim melalui Meta…";
      const result=await call({action:"reply",conversation_id:id,text:input.value.trim(),confirmed:true});
      sendPending=false;close.disabled=false;
      if(!valid(request))return;
      if(result.status==="SENT"){input.value="";await loadThread(id,"Meta mengonfirmasi pesan dikirim. Status dibaca penerima belum diketahui.");return}
      status.textContent=explain(result);
      if(result.status==="SEND_STATUS_UNKNOWN"){detail.append(c("Jangan kirim ulang sebelum memeriksa percakapan terbaru."));return}
      send.disabled=false;input.disabled=false;
    };
    detail.append(form);
  }
  dialog.addEventListener("cancel",event=>{if(sendPending)event.preventDefault()});
  void loadList();
}
function openSocialInbox(trigger, platform, name) {
  if(platform==="instagram")return openInstagramInbox(trigger);
  const load = integrationDialog(trigger, "Percakapan " + name);
  const showList = () => load(() => readIntegration("social-list", { platform }), (threads, content) => {
    if (!threads.length) content.append(c("Belum ada percakapan " + name + " yang tercatat di NXA."));
    for (const thread of threads) {
      const contact = thread.contact_name || "Kontak";
      const row = l(contact, thread.last_message_preview || "Pratinjau belum tersedia.", true);
      row.append(A("Buka percakapan", () => load(() => readIntegration("social-thread", { platform, id: thread.id }), (messages, detail) => {
        detail.append(A("Kembali ke daftar percakapan", showList));
        if (!messages.length) detail.append(c("Belum ada pesan tersimpan."));
        for (const message of [...messages].reverse()) {
          const direction = String(message.direction || "").toLowerCase();
          detail.append(l(direction === "outbound" ? "Pesan keluar" : direction === "inbound" ? contact : "Pesan",
            message.body || "Pesan tanpa teks.", true));
        }
      })));
      content.append(row);
    }
  });
  return showList();
}

let googleConnectionCheck;
function B() {
  const card = b("Gmail dan Google Drive");
  const session = h();
  const gmail = A("Buka email masuk", () => openGmailInbox(gmail));
  gmail.disabled = true;
  const status = u("p", session ? "Memeriksa izin Google…" : "Masuk dengan Google untuk membuka Gmail dan Drive.", "empty");
  status.setAttribute("role", "status");
  card.append(status, gmail, C(session ? "Buka Chat NXA" : "Masuk dengan Google", "#chat"));
  if (w && session) {
    const links = u("div", undefined, "links");
    async function reconnectGoogle(service, button) {
      if (h() !== session) return;
      button.disabled = true;
      const notice = u("p", "Membuka persetujuan Google…");
      notice.setAttribute("role", "status");
      card.append(notice);
      try {
        await s.loadChat();
        if (h() !== session) return;
        if (!window.NXAWorkspaceBridge?.connect) throw Error("INTEGRATION_UNAVAILABLE");
        await window.NXAWorkspaceBridge.connect(service);
      } catch (error) {
        if (h() === session) notice.textContent = integrationError(error);
        button.disabled = false;
      }
    }
    const reconnectGmail = A("Sambungkan ulang Gmail", () => reconnectGoogle("gmail", reconnectGmail));
    const reconnectDrive = A("Sambungkan ulang Google Drive", () => reconnectGoogle("drive", reconnectDrive));
    links.append(reconnectGmail, reconnectDrive);
    card.append(links);
    const now = Date.now();
    if (googleConnectionCheck?.session !== session || now - googleConnectionCheck.at > 30000) {
      googleConnectionCheck = { session, at: now, result: readIntegration("google-status") };
    }
    googleConnectionCheck.result.then(([mail, drive]) => {
      if (h() !== session) return;
      const summary = entry => entry.connected
        ? "Terhubung" + (entry.email ? " · " + entry.email : "")
        : integrationError({ message: entry.error });
      status.textContent = "";
      status.append(u("span", "Gmail: " + summary(mail)), u("br"), u("span", "Google Drive: " + summary(drive)));
      gmail.disabled = !mail.connected;
    }).catch(error => { if (h() === session) status.textContent = integrationError(error); });
  }
  return card;
}
async function ea() {
  if (!w) return;
  let pending;
  try {
    const stored = sessionStorage.getItem(_);
    if (stored) pending = JSON.parse(stored);
  } catch {}
  if (!aa && !pending) return;
  try { sessionStorage.removeItem(_); } catch {}
  if (!pending || !Object.hasOwn(N, pending.service) || !Number.isFinite(pending.at) ||
      Date.now() - pending.at > 600000 || Date.now() < pending.at || typeof pending.owner !== "string") {
    if (location.pathname === "/ujang.html") {
      try {
        await s.loadChat();
        await new Promise(resolve => setTimeout(resolve, 900));
        history.replaceState(null, "", "/#chat");
      } catch {}
    }
    return;
  }
  s.route = "integrations";
  s.show();
  let result;
  try {
    await s.loadChat();
    result = await window.NXAWorkspaceBridge?.complete({...pending, providerToken: Q});
  } catch {}
  S[pending.service] = ({
    VERIFIED: "Terhubung & tercatat AKTIF di registri konektor NXA.",
    VERIFIED_NOT_RECORDED: "Izin Google terverifikasi. Penyimpanan status ke registri NXA belum terkonfirmasi.",
    PERMISSION_REQUIRED: "Izin Google belum dicentang. Klik Sambungkan ulang dan centang izin baca."
  })[result] || "Izin belum terkonfirmasi. Coba sambungkan ulang dan cek persetujuan Google.";
  try { history.replaceState(null, "", "/#integrations"); }
  catch { location.hash = "integrations"; }
  s.route = "integrations";
  await Promise.allSettled([P.loadRegistry(true), M.loadLiveOps(true)]);
  s.show();
}
const socialCredentialFields = {
  telegram: [["api_id", "Telegram API ID"], ["api_hash", "Telegram API hash"]],
  discord: [["token", "Token bot Discord"]],
  instagram: [["token", "Access token Instagram"]],
  facebook: [["token", "Page access token Facebook"]],
  linkedin: [["token", "Access token LinkedIn"]],
  tiktok: [["token", "Access token TikTok"]],
  whatsapp_business: [["token", "Access token WhatsApp Business"]],
  google_business_profile: [["token", "OAuth access token Google Business Profile"]]
};

const telegramStatusView = {session:null, value:"", time:0, node:null, pending:null, revision:0};
function telegramAccountText(code, username) {
  const handle = typeof username === "string" && /^[A-Za-z0-9_]{1,32}$/.test(username) ? " · @" + username : "";
  const labels = {
    CONNECTED:"Terhubung · Akun terverifikasi" + handle,
    DISCONNECTED:"Belum terhubung.",
    CODE_REQUIRED:"Menunggu kode login Telegram.",
    PASSWORD_REQUIRED:"Menunggu verifikasi dua langkah.",
    TELEGRAM_SESSION_EXPIRED:"Sesi kedaluwarsa.",
    TELEGRAM_ACCOUNT_NOT_VERIFIED:"Sesi tersimpan, tetapi akun tidak bisa diverifikasi.",
    TELEGRAM_LOGIN_EXPIRED:"Permintaan kode kedaluwarsa.",
    UNAUTHORIZED:"Masuk dengan Google untuk mengecek koneksi."
  };
  return Object.hasOwn(labels,code) ? labels[code] : "Status Telegram belum dapat diperiksa.";
}
function scopeTelegramStatus(session) {
  if (telegramStatusView.session !== session) {
    telegramStatusView.session = session;
    telegramStatusView.value = "";
    telegramStatusView.time = 0;
    telegramStatusView.pending = null;
    telegramStatusView.revision++;
  }
}
function rememberTelegramStatus(session, code, username) {
  if (session !== h()) return;
  scopeTelegramStatus(session);
  telegramStatusView.revision++;
  telegramStatusView.value = telegramAccountText(code, username);
  telegramStatusView.time = Date.now();
  if (telegramStatusView.node?.isConnected) telegramStatusView.node.textContent = telegramStatusView.value;
}
function readTelegramStatus(session, force = false) {
  scopeTelegramStatus(session);
  if (telegramStatusView.pending) return telegramStatusView.pending;
  if (!force && telegramStatusView.time && Date.now() - telegramStatusView.time < 45000) return;
  const revision = telegramStatusView.revision;
  const op = (async () => {
    let response, result;
    try {
      response = await fetch("/api/social-inbox?action=telegram_account", {
        method:"POST", headers:{Authorization:"Bearer "+session,"Content-Type":"application/json"},
        body:JSON.stringify({account_action:"status",report_only:true}),
        credentials:"same-origin", redirect:"error", cache:"no-store",
        signal:AbortSignal.timeout(24000)
      });
      result = await response.json().catch(() => null);
    } catch {}
    if (revision === telegramStatusView.revision) {
      rememberTelegramStatus(session, result?.status, result?.username);
    }
    return {response,result};
  })().finally(() => {
    if (telegramStatusView.pending === op) telegramStatusView.pending = null;
  });
  telegramStatusView.pending = op;
  return op;
}
function openTelegramAccount(trigger) {
  const session = h();
  if (!w || !session) return;
  const dialog = u("dialog", undefined, "opp-dialog telegram-dialog");
  const heading = u("h3", "Akun Telegram");
  heading.id = "telegram-account-heading";
  dialog.setAttribute("aria-labelledby", heading.id);
  const close = A("Tutup", () => dialog.close());
  close.type = "button";
  const header = u("div", undefined, "opp-dialog-head");
  const title = u("div");
  title.append(u("p", "INTEGRASI", "telegram-eyebrow"), heading);
  header.append(title, close);

  const form = u("form", undefined, "vault-form telegram-form");
  form.noValidate = true;
  const badge = u("p", "", "telegram-badge");
  const status = u("p", "", "telegram-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const fields = {}, rows = {}, actions = {};
  const inputs = u("div", undefined, "telegram-fields");
  for (const [key, label, type, length] of [
    ["api_id", "API ID", "text", 10], ["api_hash", "API hash", "password", 32],
    ["phone", "Nomor Telegram (+kode negara)", "tel", 16],
    ["code", "Kode login Telegram", "password", 10],
    ["password", "Sandi verifikasi dua langkah", "password", 256],
    ["group", "Username grup publik", "text", 33]
  ]) {
    const input = Object.assign(u("input"), {type,maxLength:length,autocomplete:"off",spellcheck:false});
    if (key === "api_id" || key === "code") input.inputMode = "numeric";
    if (key === "code") input.autocomplete = "one-time-code";
    if (key === "phone") input.placeholder = "+62…";
    if (key === "group") input.placeholder = "@namagrup";
    fields[key] = input;
    rows[key] = H(label,input);
    if (key !== "group") inputs.append(rows[key]);
  }
  const mainActions = u("div", undefined, "links telegram-actions");
  const advanced = u("details", undefined, "telegram-advanced");
  advanced.append(u("summary", "Opsi lanjutan"), rows.group);
  const groupActions = u("div", undefined, "links telegram-actions");
  advanced.append(groupActions);
  const confirmRow = u("div", undefined, "links telegram-confirm");
  const disclosure = u("p", "", "telegram-help");
  const labels = {
    CONNECTED:"Akun Telegram terverifikasi.",
    DISCONNECTED:"Belum ada akun yang terhubung.",
    CODE_REQUIRED:"Kode dikirim. Masukkan angkanya saja.",
    PASSWORD_REQUIRED:"Telegram meminta sandi verifikasi dua langkah.",
    GROUP_MEMBERSHIP_VERIFIED:"Keanggotaan grup terverifikasi.",
    INVALID_CODE:"Isi kode login Telegram dengan angka saja.",
    INVALID_PASSWORD:"Isi sandi verifikasi dua langkah Telegram.",
    INVALID_TELEGRAM_ACCOUNT_CONFIG:"Periksa API ID, API hash, dan nomor dengan kode negara.",
    INVALID_GROUP_USERNAME:"Masukkan username grup publik, misalnya @namagrup.",
    TELEGRAM_LOGIN_EXPIRED:"Permintaan kode kedaluwarsa. Gunakan Minta kode.",
    TELEGRAM_SESSION_EXISTS:"Sudah ada sesi atau permintaan kode. Status sedang diperiksa.",
    TELEGRAM_ACCOUNT_NOT_VERIFIED:"Sesi tersimpan, tapi akun belum bisa diverifikasi.",
    TELEGRAM_SESSION_EXPIRED:"Sesi lama sudah tidak berlaku. Putuskan sesi itu sebelum login ulang.",
    TELEGRAM_VAULT_READ_FAILED:"Sesi belum dapat dibaca. Coba Cek koneksi.",
    TELEGRAM_ACCOUNT_SERVICE_UNAVAILABLE:"Layanan belum merespons. Coba Cek koneksi kembali.",
    UNAUTHORIZED:"Sesi NXA tidak aktif. Masuk lewat Google, lalu buka panel ini lagi."
  };
  const stages = {
    checking:["Memeriksa sesi", "NXA sedang mengecek sesi yang sudah tersimpan.", [], ["status"]],
    unknown:["Status belum tersedia", "Cek koneksi sebelum meminta kode baru.", [], ["status"]],
    setup:["1 · Hubungkan akun", "Gunakan API ID dan API hash aplikasi dari my.telegram.org.", ["api_id","api_hash","phone"], ["begin","status"]],
    code:["2 · Masukkan kode", "Cek pesan resmi Telegram di perangkat yang sudah login. Jika dikirim lewat SMS, cek SMS. Masukkan kode hanya di sini.", ["code"], ["complete","cancel"]],
    password:["3 · Verifikasi dua langkah", "Gunakan sandi 2FA akun Telegram, bukan kode login.", ["password"], ["complete","cancel"]],
    connected:["Terhubung", "Akun siap digunakan di dashboard.", [], ["status","disconnect"]],
    stale:["Sesi perlu diperbarui", "Putuskan sesi lama sebelum menghubungkan ulang.", [], ["status","disconnect"]]
  };
  let stage = "checking", busy = false, disconnectArmed = false, requestController;
  function render() {
    const [label, help, shownFields, shownActions] = stages[stage];
    badge.textContent = label;
    disclosure.textContent = help;
    for (const [key, row] of Object.entries(rows)) {
      row.hidden = key === "group" ? stage !== "connected" : !shownFields.includes(key);
      fields[key].disabled = busy || row.hidden;
    }
    for (const [key, button] of Object.entries(actions)) {
      button.hidden = key === "group_status" ? stage !== "connected" : !shownActions.includes(key);
      button.disabled = busy;
    }
    advanced.hidden = stage !== "connected";
    confirmRow.hidden = !disconnectArmed;
    confirmRow.querySelectorAll("button").forEach(button => { button.disabled = busy; });
    form.setAttribute("aria-busy", String(busy));
  }
  function setStage(next, focus = true) {
    const changed = stage !== next;
    stage = next;
    render();
    if (!changed || !focus) return;
    const input = stages[stage][2][0];
    (input ? fields[input] : actions.status)?.focus();
  }
  async function call(action, confirmed = false) {
    if (busy || session !== h()) return;
    if (action === "disconnect" && !confirmed) {
      disconnectArmed = true;
      render();
      confirmDisconnect.focus();
      return;
    }
    const body = {account_action:action};
    for (const key of ({begin:["api_id","api_hash","phone"],complete:stage==="password"?["password"]:["code"],group_status:["group"]})[action] || []) {
      body[key] = fields[key].value.trim();
    }
    if (action === "begin" && (!/^[1-9][0-9]{0,9}$/.test(body.api_id) || !/^[0-9a-f]{32}$/i.test(body.api_hash) || !/^\+[1-9]\d{6,14}$/.test(body.phone))) {
      status.textContent = labels.INVALID_TELEGRAM_ACCOUNT_CONFIG;
      return;
    }
    if (action === "complete" && stage === "code" && !/^\d{4,10}$/.test(body.code)) {
      status.textContent = labels.INVALID_CODE;
      fields.code.focus();
      return;
    }
    if (action === "complete" && stage === "password") {
      body.password = fields.password.value;
      if (!body.password) { status.textContent = labels.INVALID_PASSWORD; fields.password.focus(); return; }
    }
    disconnectArmed = false;
    busy = true;
    render();
    requestController = new AbortController();
    const timeout = setTimeout(() => requestController?.abort(), 25000);
    status.textContent = "Memeriksa Telegram…";
    let next = stage, refreshStatus = false;
    try {
      const {response, result} = action === "status" ? await readTelegramStatus(session, true) : await (async () => {
      const response = await fetch("/api/social-inbox?action=telegram_account", {
        method:"POST", headers:{Authorization:"Bearer "+session,"Content-Type":"application/json"},
        body:JSON.stringify(body), credentials:"same-origin", redirect:"error", cache:"no-store",
        signal:requestController.signal
      });
      return {response,result:await response.json().catch(() => null)};
      })();
      if (!response) throw Error("TELEGRAM_STATUS_UNAVAILABLE");
      if (session !== h() || !dialog.open) return;
      const code = result?.status;
      if (action !== "status" && ["CONNECTED","DISCONNECTED","CODE_REQUIRED","PASSWORD_REQUIRED","TELEGRAM_SESSION_EXPIRED","TELEGRAM_LOGIN_EXPIRED","TELEGRAM_ACCOUNT_NOT_VERIFIED"].includes(code)) {
        rememberTelegramStatus(session, code, result?.username);
      }
      const info = response.ok && code === "CONNECTED"
        ? (typeof result?.title === "string" && result.title || (typeof result?.username === "string" ? "@" + result.username : ""))
        : "";
      status.textContent = (Object.hasOwn(labels,code) ? labels[code] : (response.ok ? "Status Telegram belum terbaca." : "Cek Telegram gagal (HTTP " + response.status + ").")) + (info ? " · " + info : "");
      if (response.ok) {
        next = ({CONNECTED:"connected",DISCONNECTED:"setup",CODE_REQUIRED:"code",PASSWORD_REQUIRED:"password"})[code] || (stage === "checking" ? "unknown" : stage);
        if (["CONNECTED","GROUP_MEMBERSHIP_VERIFIED"].includes(code) || (code === "DISCONNECTED" && action === "disconnect")) void P.loadRegistry(true);
        if (action === "begin" && code === "CODE_REQUIRED") {
          fields.api_hash.value = "";
          fields.phone.value = "";
        }
      } else {
        if (code === "TELEGRAM_LOGIN_EXPIRED") next = "setup";
        else if (["TELEGRAM_SESSION_EXPIRED","TELEGRAM_ACCOUNT_NOT_VERIFIED"].includes(code)) next = "stale";
        else if (stage === "checking") next = "unknown";
        refreshStatus = code === "TELEGRAM_SESSION_EXISTS" && (action === "begin" || action === "cancel");
      }
    } catch {
      if (dialog.open) status.textContent = "Telegram belum merespons. Coba cek lagi.";
      if (stage === "checking") next = "unknown";
    } finally {
      clearTimeout(timeout);
      requestController = undefined;
      if (action === "complete") {
        fields.code.value = "";
        fields.password.value = "";
      }
      busy = false;
      if (dialog.open && session === h()) {
        setStage(next);
        if (refreshStatus) void call("status");
      }
    }
  }
  for (const [action, label] of [["begin","Minta kode"],["complete","Verifikasi login"],["status","Cek koneksi"],
    ["group_status","Cek keanggotaan"],["cancel","Batalkan login"],["disconnect","Putuskan akun"]]) {
    const button = A(label, () => call(action));
    button.type = "button";
    actions[action] = button;
    if (["begin","complete"].includes(action)) button.classList.add("telegram-primary");
    (action === "group_status" ? groupActions : mainActions).append(button);
  }
  const confirmDisconnect = A("Ya, putuskan akun", () => call("disconnect", true));
  const keepSession = A("Pertahankan sesi", () => { disconnectArmed = false; render(); actions.disconnect.focus(); });
  confirmDisconnect.type = keepSession.type = "button";
  confirmRow.append(u("p", "Putuskan sesi Telegram di NXA?"), confirmDisconnect, keepSession);
  form.onsubmit = event => {
    event.preventDefault();
    if (stage === "setup") void call("begin");
    else if (stage === "code" || stage === "password") void call("complete");
  };
  form.append(disclosure, inputs, mainActions, confirmRow, advanced);
  dialog.addEventListener("close", () => {
    requestController?.abort(); form.reset(); dialog.remove();
    (trigger.isConnected ? trigger : document.getElementById?.("telegram-manage-account"))?.focus();
  }, {once:true});
  dialog.append(header, badge, form, status);
  document.body.append(dialog);
  dialog.showModal();
  render();
  void call("status");
}
function socialSessionIdentity(info){
  if(!info?.ownerId||!info.token) return null;
  try{
    const payload=JSON.parse(atob(info.token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")));
    if(typeof payload.session_id==="string"&&/^[a-f0-9-]{36}$/i.test(payload.session_id))
      return info.ownerId+":"+payload.session_id;
  }catch{}
  return info.ownerId+":"+info.token;
}
const instagramTestView={session:null,value:"",node:null};
function scopeInstagramTest(session){
  if(instagramTestView.session!==session){
    instagramTestView.session=session;instagramTestView.value="";instagramTestView.node=null;
  }
}
function instagramTestText(result){
  if(result?.ok&&result.status==="VERIFIED"&&result.scope==="INSTAGRAM_PROFILE_ONLY"&&result.account?.username==="nxaautonomous")
    return "Terverifikasi · @nxaautonomous · akses profil berhasil. DM belum diuji.";
  const messages={TOKEN_MISSING:"Access Token belum tersimpan di Vault.",VAULT_UNAVAILABLE:"Token tidak dapat dibaca dari Vault.",TOKEN_INVALID:"Token tidak valid atau kedaluwarsa. Buat token baru di Meta.",META_DENIED:"Meta menolak akses profil. Periksa izin dan akun yang dipilih.",META_UNREACHABLE:"Meta tidak dapat dijangkau. Coba lagi.",ACCOUNT_MISMATCH:"Akun tidak sesuai. Gunakan @nxaautonomous."};
  const code=Number.isInteger(result?.meta_code)?" (kode Meta "+result.meta_code+")":"";
  return (messages[result?.status]||"Koneksi belum terverifikasi. Periksa sesi Owner dan koneksi NXA.")+code;
}
function showInstagramTest(session,text){
  if(session!==socialSessionIdentity(z())) return;
  scopeInstagramTest(session);
  instagramTestView.value=text;
  if(instagramTestView.node?.isConnected) instagramTestView.node.textContent=text;
}
async function testInstagram(session,token){
  showInstagramTest(session,"Menguji akses akun Instagram…");
  const result=await Y("/api/instagram/setup",token,AbortSignal.timeout(16000),{action:"test"});
  const text=instagramTestText(result);
  showInstagramTest(session,text);
  return text;
}
const TIKTOK_CALLBACK_URL = "https://autonomous-ai-agent-system.vercel.app/api/tiktok/callback";
const TIKTOK_PENDING_KEY = "nxa-tiktok-oauth-pending", TIKTOK_RETURN_KEY = "nxa-tiktok-oauth-return";
const tiktokView = {session:null,value:"",ids:[],node:null,pending:false};
const validTikTokId = value => typeof value==="string"&&/^[1-9][0-9]{0,24}$/.test(value);
function scopeTikTok(session){
  if(tiktokView.session!==session){
    tiktokView.session=session;tiktokView.value="";tiktokView.ids=[];tiktokView.node=null;tiktokView.pending=false;
  }
}
function showTikTok(session,message,ids){
  if(socialSessionIdentity(z())!==session)return;
  scopeTikTok(session);tiktokView.value=message;
  if(ids)tiktokView.ids=ids;
  if(tiktokView.node?.isConnected)tiktokView.node.textContent=message;
}
async function tiktokRequest(token,body,timeout=20000){
  try{
    const reply=await fetch("/api/connectors",{
      method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
      credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(timeout),body:JSON.stringify(body)
    });
    const result=await reply.json();
    return result&&typeof result.status==="string"?{...result,ok:reply.ok&&result.ok===true}:null;
  }catch{return null}
}
function tiktokOAuthText(result){
  const messages={
    TIKTOK_APP_CONFIG_INVALID:"App ID atau App Secret tidak valid. Isi keduanya dari Basic Information.",
    TIKTOK_APP_CONFIG_MISSING:"Isi App ID dan App Secret sekali saja.",
    TIKTOK_AUTH_INVALID:"Sesi otorisasi sudah dipakai, kedaluwarsa, atau berubah. Klik Hubungkan TikTok lagi.",
    TIKTOK_AUTH_EXCHANGE_FAILED:"TikTok menolak penukaran kode. Periksa App ID, App Secret dan redirect URL, lalu ulangi otorisasi.",
    TIKTOK_NO_AD_ACCOUNTS:"Otorisasi tidak menyertakan akun iklan. Pastikan akun TikTok Business memiliki ad account.",
    TIKTOK_VAULT_UNAVAILABLE:"Vault tidak dapat diakses. Hubungi admin NXA.",
    TIKTOK_VAULT_WRITE_FAILED:"Penyimpanan ke Vault gagal. Token belum diperbarui.",
    TIKTOK_UNREACHABLE:"TikTok tidak dapat dijangkau. Ulangi otorisasi.",
    SOCIAL_CREDENTIALS_INVALID:"Format access token salah. Gunakan nilai token saja tanpa Bearer, JSON atau spasi.",
    SOCIAL_VAULT_NOT_CONFIGURED:"Kunci enkripsi Vault belum dikonfigurasi.",
    SOCIAL_VAULT_WRITE_FAILED:"Vault menolak penyimpanan token.",
    UNAUTHORIZED:"Sesi Owner tidak aktif. Masuk ulang.",
    FORBIDDEN:"Sesi ini bukan Owner NXA.",
    LOCKDOWN:"STOP aktif. Eksekusi diblokir.",
    STOP_STATE_UNKNOWN:"Status STOP belum dapat dipastikan. Eksekusi diblokir."
  };
  const code=Number.isSafeInteger(result?.tiktok_code)?" (kode TikTok "+result.tiktok_code+")":"";
  return (messages[result?.status]||"Permintaan belum terkonfirmasi. Coba lagi.")+code;
}
async function resumeTikTokOAuth(session){
  if(!session||!w)return;
  scopeTikTok(session);
  if(tiktokView.pending)return;
  let returned;
  try{
    returned=JSON.parse(sessionStorage.getItem(TIKTOK_RETURN_KEY)||"null");
    if(!returned)return;
    sessionStorage.removeItem(TIKTOK_RETURN_KEY);
  }catch{return}
  if(returned.failed||!Number.isFinite(returned.expires)||returned.expires<Date.now()||
      !/^[a-f0-9]{64}$/.test(returned.state||"")||!/^[A-Za-z0-9_-]{8,512}$/.test(returned.code||"")){
    showTikTok(session,"Otorisasi dibatalkan atau kedaluwarsa. Klik Hubungkan TikTok lagi.",[]);return;
  }
  tiktokView.pending=true;
  showTikTok(session,"Menukar kode otorisasi dan menyimpan Access Token…",[]);
  try{
    const result=await tiktokRequest(z().token,{action:"tiktok_oauth_exchange",state:returned.state,code:returned.code},30000);
    if(socialSessionIdentity(z())!==session)return;
    if(!result?.ok||result.status!=="TIKTOK_OAUTH_TOKEN_SAVED"||!Array.isArray(result.advertiser_ids)||
        !result.advertiser_ids.length||!result.advertiser_ids.every(validTikTokId)){
      showTikTok(session,tiktokOAuthText(result),[]);return;
    }
    const ids=result.advertiser_ids;
    showTikTok(session,ids.length===1?"Token tersimpan. Menguji Consolidated Report…":
      "Token tersimpan. Pilih akun iklan di panel TikTok untuk menguji laporan.",ids);
    if(ids.length===1){
      const test=await tiktokRequest(z().token,{action:"tiktok_connection_test",advertiser_id:ids[0]});
      showTikTok(session,tiktokTestText(test,ids[0]),ids);
    }
  }finally{if(tiktokView.session===session)tiktokView.pending=false}
}
function tiktokTestText(result, advertiserId) {
  if (result?.ok === true && result.status === "VERIFIED" &&
      result.scope === "TIKTOK_AD_INSIGHT_REPORT_ONLY" &&
      result.advertiser_id === advertiserId && Number.isFinite(Date.parse(result.checked_at))) {
    return "Terverifikasi · Consolidated Report · Advertiser " + advertiserId +
      " · " + I(result.checked_at) + ". DM, komentar dan posting belum diuji.";
  }
  if(result?.tiktok_code===40105)return "TikTok menolak Access Token (40105). Klik Hubungkan TikTok untuk menghasilkan token yang benar.";
  if(result?.tiktok_code===40102)return "Access Token kedaluwarsa (40102). Hubungkan TikTok kembali.";
  const messages = {
    TIKTOK_ADVERTISER_ID_INVALID: "Advertiser ID tidak valid. Gunakan ID akun iklan dari TikTok Ads Manager.",
    TIKTOK_TOKEN_MISSING: "Access token belum tersimpan di Vault.",
    TIKTOK_TOKEN_INVALID: "Access Token tersimpan tidak dapat digunakan. Klik Hubungkan TikTok untuk memperoleh token baru.",
    TIKTOK_VAULT_UNAVAILABLE: "Token tidak dapat dibaca dari Vault. Periksa konfigurasi NXA.",
    TIKTOK_UNREACHABLE: "TikTok tidak dapat dijangkau. Coba lagi.",
    TIKTOK_NOT_VERIFIED: "TikTok belum mengizinkan laporan. Akses akun dan izin Consolidated Report belum dapat dikonfirmasi.",
    TIKTOK_REPORT_PERMISSION_DENIED: "Akses akun iklan terverifikasi. TikTok masih menolak Consolidated Report untuk token ini. Hubungkan TikTok kembali setelah izin laporan aktif.",
    TIKTOK_ADVERTISER_ACCESS_UNCONFIRMED: "TikTok belum mengonfirmasi akses token ke akun iklan ini. Saat menghubungkan TikTok, pilih akun iklan dengan Advertiser ID yang sama.",
    LOCKDOWN: "STOP aktif. Uji koneksi diblokir.",
    STOP_STATE_UNKNOWN: "Status STOP belum dapat dipastikan. Uji diblokir.",
    UNAUTHORIZED: "Sesi Owner tidak valid. Masuk ulang ke NXA."
  };
  const code = Number.isSafeInteger(result?.tiktok_code) ? " (kode TikTok " + result.tiktok_code + ")" : "";
  return (messages[result?.status] || "Koneksi belum terverifikasi. Periksa sesi Owner dan koneksi NXA.") + code;
}
function openSocialCredentials(trigger, platform, name) {
  const session = socialSessionIdentity(z());
  if (!w || !session) return;
  const currentToken=()=>{const info=z();return socialSessionIdentity(info)===session?info.token:null};

  const dialog = u("dialog", undefined, "opp-dialog");
  const heading = u("h3", "Kredensial " + name);
  heading.id = "social-vault-heading";
  dialog.setAttribute("aria-labelledby", heading.id);
  const help = c(platform === "telegram"
    ? "Masukkan API ID dan API hash aplikasi Telegram. Login akun Telegram adalah langkah terpisah."
    : platform === "tiktok" ? "Simpan Access Token TikTok Marketing API, bukan App Secret. Uji koneksi dengan token yang tersimpan."
    : "Simpan token akses platform. Koneksi akun belum diverifikasi.");
  const close = A("Tutup", () => dialog.close());
  const form = u("form", undefined, "vault-form");
  const submit = u("button", "Simpan ke Vault", "btn");
  submit.type = "submit";
  const status = u("p");
  status.setAttribute("role", "status");
  const fields = socialCredentialFields[platform].map(([key, label]) => {
    const input = Object.assign(u("input"), {
      type: key === "api_id" ? "text" : "password",
      required: true,
      maxLength: 4096,
      autocomplete: "off",
      spellcheck: false
    });
    if (key === "api_id") {
      input.inputMode = "numeric";
      input.pattern = "[1-9][0-9]{0,9}";
    }
    if (key === "api_hash") input.pattern = "[A-Fa-f0-9]{32}";
    form.append(H(label, input));
    return [key, input];
  });
  form.append(submit, status);
  const controls = [submit, close, ...fields.map(([, input]) => input)];
  let tiktokNote = null;
  let tiktokPanel = null;
  let tiktokAdvanced = null;
  if (platform === "tiktok") {
    scopeTikTok(session);
    const advertiser = Object.assign(u("input"), {
      type: "text", inputMode: "numeric", maxLength: 25, autocomplete: "off",
      spellcheck: false, placeholder: "ID akun iklan TikTok"
    });
    tiktokNote = u("p", tiktokView.pending ? "Otorisasi sedang diproses. Tunggu hasil di kartu TikTok." : tiktokView.value || "Belum diuji pada panel ini.");
    if(tiktokView.ids.length===1)advertiser.value=tiktokView.ids[0];
    tiktokNote.setAttribute("role", "status");
    advertiser.addEventListener("input", () => { tiktokNote.textContent = "Belum diuji untuk Advertiser ID ini."; });
    fields[0][1].addEventListener("input", () => { tiktokNote.textContent = "Simpan token baru sebelum menguji koneksi."; });
    const testButton = A("Uji koneksi TikTok", async () => {
      if (submit.disabled || testButton.disabled || tiktokView.pending) return;
      const token = currentToken();
      if (!token) { tiktokNote.textContent = "Sesi Owner tidak aktif. Masuk ulang ke NXA."; return; }
      if (fields.some(([, input]) => input.value.trim())) {
        tiktokNote.textContent = "Simpan access token terlebih dahulu, atau kosongkan kolom token untuk menguji token yang sudah tersimpan.";
        return;
      }
      const advertiserId = advertiser.value.trim();
      if (!/^[1-9][0-9]{0,24}$/.test(advertiserId)) {
        tiktokNote.textContent = "Isi Advertiser ID dari TikTok Ads Manager (bukan App ID).";
        advertiser.focus();
        return;
      }
      controls.forEach(control => { control.disabled = true; });
      tiktokNote.textContent = "Menguji Consolidated Report dengan token di Vault…";
      try {
        const result = await tiktokRequest(token,{action:"tiktok_connection_test",advertiser_id:advertiserId});
        if (dialog.open && currentToken()){tiktokNote.textContent=tiktokTestText(result,advertiserId);showTikTok(session,tiktokNote.textContent);}
      } catch {
        if (dialog.open && currentToken()) tiktokNote.textContent = "Uji koneksi gagal. Coba lagi.";
      } finally {
        controls.forEach(control => { control.disabled = false; });
      }
      if (dialog.open && !currentToken()) dialog.close();
    });
    testButton.type = "button";
    controls.push(advertiser, testButton);
    tiktokPanel = u("div");
    const oauthForm = u("div",undefined,"vault-form");
    const callback=Object.assign(u("input"),{type:"text",readOnly:true,value:TIKTOK_CALLBACK_URL});
    const copyCallback=A("Salin redirect URL",async()=>{
      try{await navigator.clipboard.writeText(TIKTOK_CALLBACK_URL);oauthNote.textContent="Redirect URL disalin."}
      catch{callback.focus();callback.select();oauthNote.textContent="Salin URL yang dipilih."}
    });
    const appId=Object.assign(u("input"),{type:"text",inputMode:"numeric",maxLength:25,placeholder:"App ID TikTok",autocomplete:"off"});
    const appSecret=Object.assign(u("input"),{type:"password",maxLength:4096,placeholder:"App Secret TikTok",autocomplete:"off",spellcheck:false});
    const oauthNote=u("p");oauthNote.setAttribute("role","status");
    const connect=A("Hubungkan TikTok",async()=>{
      if(connect.disabled||submit.disabled||tiktokView.pending)return;
      const token=currentToken();if(!token){oauthNote.textContent="Masuk ulang sebagai Owner.";return}
      const id=appId.value.trim(),secret=appSecret.value.trim();
      if((id||secret)&&(!validTikTokId(id)||!(/^[!-~]{8,4096}$/).test(secret))){
        oauthNote.textContent="Isi App ID dan App Secret yang benar, atau kosongkan keduanya jika sudah tersimpan.";return
      }
      controls.forEach(control=>{control.disabled=true});
      oauthNote.textContent="Menyiapkan otorisasi TikTok…";
      try{
        const result=await tiktokRequest(token,{action:"tiktok_oauth_start",...(id&&secret?{app_id:id,app_secret:secret}:{})});
        if(!dialog.open||!currentToken())return;
        if(!result?.ok||result.status!=="TIKTOK_AUTH_STARTED"){
          oauthNote.textContent=tiktokOAuthText(result);return
        }
        const url=new URL(result.url);
        if(url.origin!=="https://business-api.tiktok.com"||url.pathname!=="/portal/auth"||
            url.searchParams.get("redirect_uri")!==TIKTOK_CALLBACK_URL||
            !/^[a-f0-9]{64}$/.test(result.state||"")||url.searchParams.get("state")!==result.state||
            !Number.isFinite(result.expires)||result.expires<Date.now()){
          oauthNote.textContent="Tautan otorisasi tidak valid. Coba lagi.";return
        }
        sessionStorage.removeItem(TIKTOK_RETURN_KEY);
        sessionStorage.setItem(TIKTOK_PENDING_KEY,JSON.stringify({state:result.state,expires:result.expires}));
        appSecret.value="";
        location.assign(url.href);
      }catch{oauthNote.textContent="Tidak dapat memulai otorisasi. Pastikan penyimpanan sesi browser diizinkan."}
      finally{controls.forEach(control=>{control.disabled=false})}
    });
    connect.type="button";
    copyCallback.type="button";
    controls.push(appId,appSecret,connect,copyCallback);
    dialog.addEventListener("close",()=>{appSecret.value=""},{once:true});
    oauthForm.append(u("h4","Hubungkan akun iklan"),
      c("Sekali saja: tambahkan redirect URL berikut di TikTok API for Business → Basic Information → Advertiser redirect URL."),
      H("Redirect URL NXA",callback),copyCallback,
      H("App ID",appId),H("App Secret",appSecret),
      c("Isi App ID dan App Secret dari Basic Information. Untuk menyambungkan ulang, kosongkan keduanya jika sudah tersimpan."),
      connect,oauthNote);
    const reportSection=u("div",undefined,"vault-form");
    reportSection.append(u("h4","Uji akses TikTok Ads"),
      c("Gunakan Advertiser ID dari Ads Manager. Uji ini hanya membaca laporan iklan."));
    if(tiktokView.ids.length>1){
      const accounts=u("select");
      const placeholder=u("option","Pilih akun iklan");placeholder.value="";accounts.append(placeholder);
      for(const id of tiktokView.ids){const option=u("option",id);option.value=id;accounts.append(option)}
      accounts.onchange=()=>{advertiser.value=accounts.value;tiktokNote.textContent="Belum diuji untuk akun ini."};
      controls.push(accounts);reportSection.append(H("Akun iklan yang diotorisasi",accounts));
    }
    reportSection.append(H("Advertiser ID",advertiser),testButton,tiktokNote);
    tiktokPanel.append(reportSection);
    tiktokAdvanced=u("details");
    tiktokAdvanced.append(u("summary","Pengaturan OAuth (opsional)"),oauthForm);
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || (platform==="tiktok"&&tiktokView.pending)) return;
    const credentials = Object.fromEntries(fields.map(([key, input]) => [key, input.value.trim()]));
    const token=currentToken();
    if (!token) {
      status.textContent = "Sesi Owner tidak aktif atau berganti. Masuk ulang ke NXA, lalu buka kembali panel ini.";
      return;
    }
    controls.forEach(control => { control.disabled = true; });
    status.textContent = "Menyimpan ke Vault…";
    const payload={action:"social_credentials_save",platform,credentials};
    const result = platform==="tiktok"?await tiktokRequest(token,payload,12000):await Y("/api/connectors",token,AbortSignal.timeout(12000),payload);
    controls.forEach(control => { control.disabled = false; });
    if (!currentToken()) {
      dialog.close();
      return;
    }
    if (result?.ok === true && result.status === "SOCIAL_CREDENTIALS_SAVED") {
      form.reset();
      status.textContent = platform==="instagram" ? "Token tersimpan terenkripsi. Klik Uji koneksi Instagram." : platform==="tiktok" ? "Token tersimpan terenkripsi. Klik Uji koneksi TikTok." : "Token tersimpan terenkripsi di Vault. Koneksi akun belum diverifikasi.";
      if(platform==="instagram") showInstagramTest(session,"Token tersimpan · belum diuji.");
      if (tiktokNote){tiktokNote.textContent="Token tersimpan. Klik Uji koneksi TikTok.";showTikTok(session,tiktokNote.textContent,[]);}
      void P.loadRegistry(true);
    } else {
      status.textContent = platform==="tiktok"?tiktokOAuthText(result):result?.reason || "Penyimpanan belum terkonfirmasi. Periksa format, sesi NXA, STOP, dan Vault.";
    }
  };
  dialog.addEventListener("cancel", event => { if (submit.disabled) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    form.reset();
    dialog.remove();
    if (trigger.isConnected) trigger.focus();
  }, { once: true });
  dialog.append(heading, help);
  if (tiktokPanel) dialog.append(tiktokPanel);
  if (platform === "instagram") {
    const call = body => {const token=currentToken();return token?Y("/api/instagram/setup",token,AbortSignal.timeout(18000),body):Promise.resolve(null)};
    const note = u("p");
    note.setAttribute("role","status");
    const webhookCheck=A("Cek status webhook DM",async()=>{
      webhookCheck.disabled=true;
      const result=await call({action:"webhook_status"});
      webhookCheck.disabled=false;
      if(!dialog.open||!currentToken())return;
      note.textContent=result?.ok?(result.signature_configured&&result.storage_ready
        ?(result.last_webhook_at?"Webhook siap · pesan terakhir: "+I(result.last_webhook_at):"Webhook siap menerima pesan. Belum ada pesan masuk tercatat.")
        :(!result.signature_configured?"META_APP_SECRET belum dikonfigurasi di Vercel.":"Penyimpanan webhook belum siap.")):"Status webhook belum dapat diperiksa.";
    });
    const testButton = A("Uji koneksi Instagram", async () => {
      if(!currentToken()||testButton.disabled||submit.disabled) return;
      testButton.disabled=true;submit.disabled=true;
      note.textContent="Menguji akses akun Instagram…";
      try{
        const message=await testInstagram(session,currentToken());
        if(dialog.open&&!!currentToken()) note.textContent=message;
      }finally{testButton.disabled=false;submit.disabled=false}
    });
    const tokenBox = Object.assign(u("input"),{readOnly:true,hidden:true,autocomplete:"off"});
    const copy = A("Salin token verifikasi", async () => {
      const result = await call({action:"verify"});
      if (!dialog.open || !currentToken()) return;
      if (!result?.token) {note.textContent="Token belum tersedia. Periksa sesi Owner dan konfigurasi Vercel.";return}
      try {
        await navigator.clipboard.writeText(result.token);
        note.textContent="Token disalin. Tempel di kolom Verifikasi token di Meta.";
      } catch {
        tokenBox.value=result.token; tokenBox.hidden=false; tokenBox.select();
        note.textContent="Salin token yang dipilih, lalu tempel di Meta.";
      }
    });
    const login = A("Login dengan Instagram",async () => {
      if(!currentToken() || login.disabled) return;
      const popup=window.open("about:blank","_blank","popup,width=580,height=740");
      if(!popup){note.textContent="Izinkan pop-up untuk login.";return}
      login.disabled=true;
      const start=await call({action:"start"});
      if(!start?.url || !currentToken() || !dialog.open){
        popup.close(); login.disabled=false;
        note.textContent=start?.error==="META_APP_SECRET_MISSING"?"META_APP_SECRET belum diatur di Vercel.":"Login belum tersedia. Periksa sesi Owner.";
        return;
      }
      const cleanup=()=>{clearTimeout(timer);window.removeEventListener("message",receive);popup.close();login.disabled=false};
      async function receive(event){
        if(event.origin!==location.origin || event.source!==popup || event.data?.type!=="nxa-ig" || event.data.state!==start.state) return;
        cleanup();
        if(!event.data.code || !currentToken()){note.textContent="Login dibatalkan atau sesi berubah.";return}
        login.disabled=true;
        note.textContent="Menyimpan akses Instagram…";
        const result=await call({action:"exchange",code:event.data.code,state:start.state});
        login.disabled=false;
        note.textContent=result?.ok?"Token tersimpan di Vault. Izin akun dan DM belum diuji.":"Login belum terkonfirmasi. Periksa konfigurasi Meta.";
        if(result?.ok) {showInstagramTest(session,"Token tersimpan · belum diuji.");void P.loadRegistry(true)}
      }
      const timer=setTimeout(()=>{cleanup();note.textContent="Waktu login habis. Silakan ulangi."},600000);
      dialog.addEventListener("close",cleanup,{once:true});
      window.addEventListener("message",receive);
      popup.location.replace(start.url);
    });
    dialog.addEventListener("close",()=>{tokenBox.value=""},{once:true});
    dialog.append(u("h4","Verifikasi webhook Meta"),u("p",location.origin+"/api/instagram/webhook"),copy,tokenBox,note,login,testButton,webhookCheck,u("h4","Token akses manual"));
  }
  if(platform==="tiktok") dialog.append(form,tiktokAdvanced,close);
  else dialog.append(form,close);
  document.body.append(dialog);
  dialog.showModal();
  if(platform==="tiktok")close.focus();else fields[0][1].focus();
}

function ta(e){
  const a=b("Akun NXA");
  const authBtn=A(h()?"Keluar dari Sesi Owner":"Masuk dengan Google",()=>{w?P.triggerOwnerAuth?.(authBtn):window.open(x,"noopener")});
  a.append(
    l("Google · Masuk ke NXA","Masuk dengan Google dari sini atau tombol di kanan atas untuk mengaktifkan sesi Owner serta izin baca Gmail & Drive."),
    authBtn,
    l("GitHub & Email lain","Status integrasi GitHub memakai konektor API terpisah dari login akun dashboard.")
  );
  const t=s.registry.integrations?.result?.data;
  const d=b("Google Workspace dan GitHub");
  const i=(n,k)=>U(n).find(f=>k.includes(f.code));
  for(const n of"GitHub:github,Google Workspace:google-workspace|google_workspace".split(",")){
    const[k,f]=n.split(":"),g=i(t?.connectors,f.split("|"));
    d.append(l(k,g?.status?"Terhubung ("+g.status+") · "+I(g.at):"Belum terhubung di registri."));
  }
  d.append(c("Status dibaca dari registri konektor NXA."));
  const p = b("Media sosial");
  p.append(c("Kelola sambungan akun, periksa status, atau lihat percakapan masuk."));
  const platforms = [
    ["Telegram", "telegram"],
    ["Instagram", "instagram"],
    ["Facebook", "facebook"],
    ["LinkedIn", "linkedin"],
    ["TikTok", "tiktok"],
    ["WhatsApp Business", "whatsapp_business", "whatsapp"],
    ["Discord", "discord"],
    ["Google Business Profile", "google_business_profile"]
  ];
  for (const [name, platform, alias] of platforms) {
    const record = i(t?.social, [platform, alias].filter(Boolean));
    let statusText = record?.status
      ? (record.status === "ACTIVE" || record.status === "CONNECTED" ? "Tercatat terhubung" : "Status registri: " + record.status) +
        (record.at ? " · " + I(record.at) : "")
      : "Belum ada catatan koneksi.";
    if (platform === "telegram" || platform === "instagram" || platform === "tiktok") statusText = "";
    const row = l(name, statusText || undefined, true);
    if (platform === "telegram") {
      const session = w ? h() : null;
      scopeTelegramStatus(session);
      const value = u("p", session ? telegramStatusView.value || "Memeriksa sambungan Telegram…" : "Masuk dengan Google untuk mengecek koneksi.");
      value.setAttribute("aria-live", "polite");
      value.id = "telegram-connection-status";
      telegramStatusView.node = value;
      row.append(value);
      if (session) void readTelegramStatus(session);
    }
    if(platform==="instagram"){
      const session=w?socialSessionIdentity(z()):null;
      scopeInstagramTest(session);
      const value=u("p",session?instagramTestView.value||"Akses profil belum diuji pada sesi ini.":"Masuk dengan Google untuk menguji koneksi.");
      value.setAttribute("aria-live","polite");instagramTestView.node=value;row.append(value);
    }
    if(platform==="tiktok"){
      const session=w?socialSessionIdentity(z()):null;scopeTikTok(session);
      const value=u("p",session?tiktokView.value||"Akses Consolidated Report belum diuji pada sesi ini.":"Masuk dengan Google untuk menghubungkan TikTok.");
      value.setAttribute("aria-live","polite");tiktokView.node=value;row.append(value);
      if(session)void resumeTikTokOAuth(session);
    }
    const actions = u("div", undefined, "links");
    const button = A(platform === "telegram" ? "Kelola akun Telegram" : platform==="tiktok" ? "Hubungkan TikTok" : "Kelola token akses",
      () => platform === "telegram" ? openTelegramAccount(button) : openSocialCredentials(button, platform, name));
    button.disabled = !w || !h();
    if (platform === "telegram") button.id = "telegram-manage-account";
    if (platform === "whatsapp_business" && w && h()) {
      const session = h();
      const readiness = u("p", "Memeriksa kesiapan webhook WhatsApp…");
      readiness.setAttribute("role", "status");
      row.append(readiness);
      void fetch("/api/social-inbox?action=whatsapp_webhook_status", {
        headers: { Authorization: "Bearer " + session }, cache: "no-store",
        redirect: "error", signal: AbortSignal.timeout(8000)
      }).then(async response => {
        const data = await response.json();
        if (h() !== session) return;
        readiness.textContent = response.ok && data.status === "NOT_CONFIGURED"
          ? "Webhook WhatsApp Business belum dikonfigurasi di server."
          : "Penerimaan pesan dari webhook WhatsApp Business belum terverifikasi.";
      }).catch(() => {
        if (h() === session) readiness.textContent = "Status webhook WhatsApp Business belum bisa dibaca.";
      });
    }
    const inbox = A("Lihat percakapan " + name, () => openSocialInbox(inbox, platform, name));
    inbox.disabled = !w || !h();
    actions.append(button, inbox);
    if(platform==="instagram"){const research=A("Riset pasar Instagram",()=>openInstagramMarket(research));research.disabled=!w||!h();actions.append(research)}
    row.append(actions);
    p.append(row);
  }
  if (!w || !h()) p.append(c(w ? "Masuk dengan Google (tombol di kanan atas) untuk membuka Vault." : "Vault tersedia pada dashboard produksi."));
  const r=b("API Key AI (utama dan cadangan)"),o=A("Kelola API Key AI (Utama & Cadangan)",n=>E(n));o.disabled=!h(),r.append(c("Simpan API key Google Gemini (utama) serta cadangan Groq, DeepSeek, OpenAI, Anthropic, dan OpenRouter secara terenkripsi."),o),h()||r.append(c(w?"Masuk dengan Google (tombol di kanan atas) untuk membuka Vault.":"Input dinonaktifkan di preview."));
  const m=u("div",void 0,"grid g2");
  m.append(a,r,B(),d,p);
  e.append(m);
}function j(){const e=b("Rilis worker produksi"),a=u("div",void 0,"links");return a.append(C("Lihat commit rilis",y.releaseUrl),C("Bukti uji produksi #65",y.smokeUrl)),e.append(l("Konfigurasi produksi \xB7 "+y.sha,"Uji rilis tercatat "+K(y.verifiedAt)+". Ini catatan rilis, bukan status worker saat ini."),a),e}function na(e,a){const t=u("div",void 0,"grid g2"),d=b("Batas Gemini Free Tier"),i=J(),p=u("div",void 0,"links");p.append(C("Bukti uji kuota di staging",y.quotaTestUrl)),d.append(l("Gemini 3.5 Flash-Lite \xB7 US$0","Maksimal 6 panggilan per run dan 40 per hari. Kuota harian direset pukul 00.00 WIB. Jika batas tercapai, worker berhenti tanpa fallback berbayar."),l("Reservasi hari ini",i?i.reserved+" / 40 \xB7 Tersisa "+i.remaining+" slot \xB7 Reset "+I(i.reset_at):"Belum terbaca. Angka kosong bukan berarti kuota belum dipakai."),c("Angka ini menghitung reservasi, termasuk permintaan provider yang gagal. Ini bukan tagihan atau jumlah respons sukses."),p);const r=b("Audit Supabase"),o=b("Aturan operasional");r.append(l("Worker hanya bisa menambah dan membaca log","INSERT dan SELECT diizinkan. UPDATE, DELETE, dan TRUNCATE ditolak pada tabel jejak audit.")),t.append(d,r),o.append(l("Boleh otomatis","Pembuatan agen/skill/workflow/dev goal untuk Owner, riset publik, build/test repo lab, serta Draft PR di bawah guard STOP & isolasi."),l("Kendali Owner & infrastruktur","Kontrol Master/Emergency STOP, antrean persetujuan Owner, RLS terisolasi Supabase, batas 12/12 fungsi Vercel Hobby, dan Cloudflare cron aktif."),l("Di luar lingkup NXA","Kas, HRD, ASNET, ADDR, dan PT Adi Sanggoro tidak boleh diakses atau digabung.")),e.append(j(),t,$(a),o)}function ia(){const e=b("Peluang untuk dipush");if(e.append(c("Draf untuk ditinjau; tidak menjalankan build, outreach, atau deploy.")),s.opp.state==="login"||s.opp.state==="preview")e.append(c(s.opp.state==="login"?"Masuk dengan Google (tombol di kanan atas) untuk membaca draf.":"Data produksi hanya tersedia pada domain NXA."));else if(s.opp.state==="error")e.append(c("Draf belum dapat dimuat. Gunakan Muat ulang untuk mencoba lagi."));else if(s.opp.state!=="ready")e.append(c("Memuat draf peluang\u2026"));else if(!s.opp.items.length)e.append(c(s.opp.omitted?"Belum ada draf yang memenuhi verifikasi sumber.":"Belum ada draf peluang tersimpan di produksi."));else{for(const a of s.opp.items){if(a?.status!=="DRAFT"||!Number.isInteger(a.score?.value)||!a.score?.dimensions||!Array.isArray(a.evidence_sources))continue;const t=l(a.topic,a.problem,!0),d=u("p",void 0,"opp-badge");d.append(D("0 0 24 24",["M4 5h16v14H4zM8 12h8"],"opp-icon"),document.createTextNode("DRAFT \xB7 "+(a.requires_validation===!0?"Perlu validasi":a.score.label)+" \xB7 "+a.score.value+"/100")),t.append(d);const i=V(a),p=Object.hasOwn(P.reviewPaths,i?.status)?i.status:"UNREVIEWED",r=u("p",void 0,"opp-review-badge");r.append(D("0 0 24 24",[P.reviewPaths[p]],"opp-icon"),u("span","Review: "+W(i))),t.append(r,v("Calon pembeli:",a.target_buyer)),t.append(v("Rincian skor:",Object.entries(X).map(([n,k])=>k+" "+a.score.dimensions[n].points+"/25").join(" \xB7 ")),v("Alasan:",a.score.ranking_reason),v("Langkah berikutnya:",a.next_action),v("Kriteria berhenti:",a.kill_criteria));const o=A("Riwayat dan sumber ("+a.evidence_sources.length+")",n=>F(a,n,P.detailCtx));o.dataset.opportunityId=a.id,o.setAttribute("aria-haspopup","dialog");const m=u("div",void 0,"links");m.append(o),z()&&m.append(A("Jadikan Dev Goal",n=>q(n,`[Peluang: ${a.topic}] ${a.next_action}
Masalah: ${a.problem}
Target pembeli: ${a.target_buyer}`))),t.append(m),e.append(t)}s.opp.omitted&&e.append(c("Sebagian draf disembunyikan karena tidak memenuhi pemeriksaan."))}return e}Object.assign(P,{addVaultDialog:E,workspaceControls:B,finishWorkspace:ea,hasWorkspacePending:T,integrationsCards:ta,releaseCard:j,governanceCards:na,opportunityPanel:ia})})();
