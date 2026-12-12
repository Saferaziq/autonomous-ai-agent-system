
(function () {
  const providers = [
    {id:"FACEBOOK",name:"Facebook Pages",auth:"Meta OAuth / Page token",fields:[["app_id","Meta App ID"],["app_secret","Meta App Secret"],["page_access_token","Page Access Token"],["page_id","Page ID"]]},
    {id:"INSTAGRAM",name:"Instagram Professional",auth:"Meta OAuth / Graph API",fields:[["app_id","Meta App ID"],["app_secret","Meta App Secret"],["page_access_token","Page Access Token"],["business_account_id","Instagram Business Account ID"]]},
    {id:"WHATSAPP",name:"WhatsApp Business",auth:"WhatsApp Cloud API",fields:[["app_id","Meta App ID"],["app_secret","Meta App Secret"],["access_token","System User Access Token"],["phone_number_id","Phone Number ID"],["business_account_id","WABA ID"],["verify_token","Webhook Verify Token"]]},
    {id:"TIKTOK",name:"TikTok",auth:"OAuth 2.0 / Content API",fields:[["client_key","Client Key"],["client_secret","Client Secret"],["access_token","Access Token"],["open_id","Open ID"]]},
    {id:"LINKEDIN",name:"LinkedIn",auth:"OAuth 2.0 / Organization API",fields:[["client_id","Client ID"],["client_secret","Client Secret"],["access_token","Access Token"],["organization_id","Organization ID"]]},
    {id:"YOUTUBE",name:"YouTube",auth:"Google OAuth 2.0 / Data API",fields:[["client_id","OAuth Client ID"],["client_secret","OAuth Client Secret"],["refresh_token","Refresh Token"],["channel_id","Channel ID"],["api_key","API Key (public read only)"]]},
    {id:"TELEGRAM",name:"Telegram",auth:"Bot API / Webhook",fields:[["bot_token","Bot Token"],["allowed_chat_id","Allowed Chat ID"],["webhook_secret","Webhook Secret"]]},
    {id:"X",name:"X",auth:"OAuth 2.0 / OAuth 1.0a",fields:[["api_key","API Key"],["api_secret","API Secret"],["access_token","Access Token"],["access_token_secret","Access Token Secret"]]},
    {id:"GOOGLE_BUSINESS_PROFILE",name:"Google Business Profile",auth:"Google OAuth 2.0",fields:[["client_id","OAuth Client ID"],["client_secret","OAuth Client Secret"],["refresh_token","Refresh Token"],["account_id","Business Account ID"],["location_id","Location ID"]]},
    {id:"PINTEREST",name:"Pinterest",auth:"OAuth 2.0 / Business API",fields:[["app_id","App ID"],["app_secret","App Secret"],["access_token","Access Token"],["board_id","Board ID"]]}
  ];
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch];
    });
  }
  window.initUjangSocialOpsWorkspace = function (args) {
    const main = args.main, state = args.state, toast = args.toast || function () {};
    if (!main || !state || !state.supabase) return;
    const old = main.querySelector("#socialVaultForm");
    if (old && old.closest(".panel")) old.closest(".panel").remove();
    const root = document.createElement("section");
    root.id = "ujangSocialOpsWorkspace";
    root.className = "panel rounded-2xl p-5 space-y-4";
    root.innerHTML =
      "<div class='flex flex-wrap justify-between gap-3'><div><h3 class='text-sm font-bold text-white'>Social Operations Center</h3><p class='text-xs text-slate-400 mt-1'>Integrasi per platform, riwayat percakapan, jejak kerja agen, dan workflow visual.</p></div><button id='sopsRefresh' class='px-3 py-2 rounded-lg panel-inset text-xs text-cyan-300'>Refresh</button></div>" +
      "<div class='flex flex-wrap gap-2 border-b border-slate-700 pb-3'>" +
      "<button data-tab='channels' class='sops-tab px-3 py-2 rounded-lg bg-cyan-500/15 text-cyan-200 text-xs'>Channels</button>" +
      "<button data-tab='inbox' class='sops-tab px-3 py-2 rounded-lg panel-inset text-slate-300 text-xs'>Social Inbox</button>" +
      "<button data-tab='agents' class='sops-tab px-3 py-2 rounded-lg panel-inset text-slate-300 text-xs'>Agent Trace</button>" +
      "<button data-tab='workflows' class='sops-tab px-3 py-2 rounded-lg panel-inset text-slate-300 text-xs'>Workflow Builder</button></div>" +
      "<div id='sopsChannels' class='grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3'></div>" +
      "<div id='sopsInbox' class='hidden space-y-3'></div><div id='sopsAgents' class='hidden space-y-3'></div><div id='sopsWorkflows' class='hidden space-y-3'></div>" +
      "<div id='sopsModal' class='hidden fixed inset-0 z-[100] bg-black/70 p-4 overflow-y-auto'><div class='max-w-2xl mx-auto mt-8 panel rounded-2xl p-5 space-y-4'><div class='flex justify-between gap-3'><div><h4 id='sopsModalTitle' class='font-bold text-white'></h4><p id='sopsModalAuth' class='text-xs text-slate-400'></p></div><button id='sopsModalClose' class='text-xl text-slate-400'>×</button></div><div id='sopsModalFields' class='grid grid-cols-1 sm:grid-cols-2 gap-3'></div><p id='sopsWebhookInfo' class='text-[10px] text-cyan-200'></p><p class='text-[11px] text-amber-200'>Credential disimpan terenkripsi. Status Connected hanya setelah tes provider berhasil. OAuth dan izin aplikasi tetap harus diselesaikan.</p><div class='flex justify-end gap-2'><button id='sopsCancel' class='px-3 py-2 rounded-lg panel-inset text-xs'>Batal</button><button id='sopsSave' class='px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-bold'>Simpan terenkripsi</button></div></div></div>";
    main.appendChild(root);
    const $ = id => root.querySelector("#" + id);
    let active = null, selectedProvider = "", selectedConversation = "", workflows = [];
    async function token() {
      const result = await state.supabase.auth.getSession();
      return result.data && result.data.session ? result.data.session.access_token : "";
    }
    async function api(action, payload, method) {
      const bearer = await token();
      if (!bearer) throw new Error("Login Owner diperlukan.");
      const url = new URL("/api/social-ops", window.location.origin);
      if (method !== "POST") {
        url.searchParams.set("action", action);
        Object.keys(payload || {}).forEach(k => url.searchParams.set(k, String(payload[k])));
      }
      const response = await fetch(url, {
        method: method || "GET",
        headers: {"Content-Type":"application/json","Authorization":"Bearer " + bearer},
        body: method === "POST" ? JSON.stringify(Object.assign({action:action}, payload || {})) : undefined
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok === false) throw new Error(data.reason || data.status || "API request failed.");
      return data;
    }
    async function vaultSave(payload) {
      const bearer = await token();
      const response = await fetch("/api/connectors", {
        method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer " + bearer},
        body:JSON.stringify(Object.assign({action:"vault_save",category:"SOCIAL_MEDIA"},payload))
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.reason || "Gagal menyimpan credential.");
      return data;
    }
    function tab(name) {
      ["channels","inbox","agents","workflows"].forEach(key => {
        $( "sops" + key[0].toUpperCase() + key.slice(1)).classList.toggle("hidden", key !== name);
      });
      root.querySelectorAll("[data-tab]").forEach(btn => {
        btn.className = btn.dataset.tab === name ? "sops-tab px-3 py-2 rounded-lg bg-cyan-500/15 text-cyan-200 text-xs" : "sops-tab px-3 py-2 rounded-lg panel-inset text-slate-300 text-xs";
      });
      if (name === "inbox") loadInbox();
      if (name === "agents") loadAgents();
      if (name === "workflows") loadWorkflows();
    }
    function openConfig(id) {
      active = providers.find(p => p.id === id);
      if (!active) return;
      $("sopsModalTitle").textContent = active.name + " — Credentials";
      $("sopsModalAuth").textContent = "Metode autentikasi: " + active.auth;
      $("sopsModalFields").innerHTML = active.fields.map(f =>
        "<label class='text-xs text-slate-300 space-y-1'><span>" + esc(f[1]) + "</span><input data-field='" + esc(f[0]) + "' type='" + (/secret|token|key/i.test(f[0]) ? "password" : "text") + "' autocomplete='new-password' placeholder='Masukkan " + esc(f[1]) + "' class='w-full px-3 py-2 rounded-lg panel-inset text-white'></label>"
      ).join("");
      const webhookInfo = active.id === "TELEGRAM"
        ? "Webhook URL: https://autonomous-ai-agent-system.vercel.app/api/telegram-webhook · Telegram header secret disimpan sebagai TELEGRAM_WEBHOOK_SECRET di Vault."
        : active.id === "WHATSAPP"
          ? "Webhook URL: https://autonomous-ai-agent-system.vercel.app/api/wa-webhook · Meta App Secret dan Verify Token digunakan untuk verifikasi webhook."
          : "Webhook dan OAuth callback akan ditampilkan setelah adapter provider tersedia.";
      $("sopsWebhookInfo").textContent = webhookInfo;
      $("sopsModal").classList.remove("hidden");
    }
    async function loadChannels() {
      try {
        const [accounts, vault] = await Promise.all([
          api("accounts", {}, "GET"),
          (async function () {
            const bearer = await token();
            const r = await fetch("/api/connectors", {method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer " + bearer},body:JSON.stringify({action:"vault_list"})});
            return r.json();
          })()
        ]);
        const saved = new Set((vault.secrets || []).map(x => x.secret_key));
        const connected = new Map((accounts.accounts || []).map(x => [x.provider,x]));
        $("sopsChannels").innerHTML = providers.map(p => {
          const account = connected.get(p.id), hasCred = p.fields.some(f => saved.has("SOCIAL_" + p.id + "_" + f[0].toUpperCase()));
          const status = account ? account.connection_status : (hasCred ? "SAVED — NOT TESTED" : "NOT_CONFIGURED");
          const statusColor = status === "CONNECTED" ? "text-emerald-300" : "text-amber-300";
          return "<article class='panel-inset rounded-xl p-3 space-y-2'><div class='flex justify-between gap-2'><div><div class='font-bold text-white text-sm'>" + esc(p.name) + "</div><div class='text-[10px] text-slate-400 mt-1'>" + esc(p.auth) + "</div></div><span class='text-[9px] font-bold " + statusColor + "'>" + esc(status) + "</span></div><div class='text-[10px] text-slate-500'>" + (account ? "Account: " + esc(account.account_name || account.external_account_id) : "Belum ada akun terverifikasi") + "</div><div class='grid grid-cols-4 gap-1.5'><button data-config='" + p.id + "' class='px-2 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/20 text-cyan-200 text-[10px] font-bold'>Configure</button><button data-test='" + p.id + "' class='px-2 py-2 rounded-lg panel-inset text-emerald-300 text-[10px]'>Test</button><button data-webhook='" + p.id + "' " + (p.id === "TELEGRAM" ? "" : "disabled") + " class='px-2 py-2 rounded-lg panel-inset text-[10px] " + (p.id === "TELEGRAM" ? "text-emerald-300" : "text-slate-600") + "'>Webhook</button><button data-inbox='" + p.id + "' class='px-2 py-2 rounded-lg panel-inset text-slate-300 text-[10px]'>Inbox</button></div></article>";
        }).join("");
        root.querySelectorAll("[data-config]").forEach(b => b.onclick = () => openConfig(b.dataset.config));
        root.querySelectorAll("[data-test]").forEach(b => b.onclick = () => testProvider(b.dataset.test));
        root.querySelectorAll("[data-webhook]").forEach(b => b.onclick = () => setupWebhook(b.dataset.webhook));
        root.querySelectorAll("[data-inbox]").forEach(b => b.onclick = () => { selectedProvider = b.dataset.inbox; tab("inbox"); });
      } catch (e) { $("sopsChannels").innerHTML = "<p class='text-xs text-rose-300'>" + esc(e.message) + "</p>"; }
    }
    async function testProvider(id) {
      const bearer = await token();
      if (!bearer) return toast("Login Owner diperlukan.", "error");
      const button = root.querySelector("[data-test='" + id + "']");
      if (button) { button.disabled = true; button.textContent = "Testing..."; }
      try {
        const response = await fetch("/api/connectors", {
          method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer " + bearer},
          body:JSON.stringify({action:"social_test",provider:id})
        });
        const result = await response.json().catch(() => ({}));
        if (result.status === "CONNECTED") toast(id + " terhubung: " + (result.account?.account_name || "akun terverifikasi"), "success");
        else toast(id + ": " + (result.reason || result.status || "belum terverifikasi"), "error");
        await loadChannels();
      } catch (e) { toast(e.message, "error"); }
      finally { if (button) { button.disabled = false; button.textContent = "Test"; } }
    }
    async function setupWebhook(id) {
      if (id !== "TELEGRAM") return toast("Setup webhook otomatis belum tersedia untuk provider ini.", "error");
      const bearer = await token();
      if (!bearer) return toast("Login Owner diperlukan.", "error");
      try {
        const response = await fetch("/api/connectors", {method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer " + bearer},body:JSON.stringify({action:"social_webhook_setup",provider:id})});
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) throw new Error(result.reason || result.status || "Webhook setup gagal.");
        toast("Telegram webhook aktif: " + result.webhook_url, "success");
        await loadChannels();
      } catch (e) { toast(e.message, "error"); }
    }
    async function saveConfig() {
      if (!active) return;
      const inputs = Array.from($("sopsModalFields").querySelectorAll("[data-field]"));
      const values = inputs.map(i => ({key:i.dataset.field,value:i.value.trim()})).filter(x => x.value);
      const required = {
        FACEBOOK:["page_access_token","page_id"], INSTAGRAM:["page_access_token","business_account_id"],
        WHATSAPP:["access_token","phone_number_id"], TIKTOK:["client_key","client_secret"],
        LINKEDIN:["client_id","client_secret"], YOUTUBE:["client_id","client_secret"],
        TELEGRAM:["bot_token"], X:["api_key","api_secret","access_token","access_token_secret"],
        GOOGLE_BUSINESS_PROFILE:["client_id","client_secret"], PINTEREST:["app_id","app_secret"]
      }[active.id] || [];
      const present = new Set(values.map(x => x.key));
      const missing = required.filter(key => !present.has(key));
      if (missing.length) return toast("Field wajib belum diisi: " + missing.join(", "), "error");
      if (!values.length) return toast("Isi credential terlebih dahulu.", "error");
      const button = $("sopsSave"); button.disabled = true; button.textContent = "Menyimpan...";
      try {
        for (const item of values) await vaultSave({label:active.id,secret_key:"SOCIAL_" + active.id + "_" + item.key.toUpperCase(),value:item.value});
        inputs.forEach(i => i.value = "");
        $("sopsModal").classList.add("hidden");
        toast("Credential tersimpan terenkripsi. Koneksi belum otomatis aktif.", "success");
        await loadChannels();
      } catch (e) { toast(e.message, "error"); }
      finally { button.disabled = false; button.textContent = "Simpan terenkripsi"; }
    }
    async function loadInbox() {
      const box = $("sopsInbox"); box.innerHTML = "<p class='text-xs text-slate-400'>Memuat percakapan...</p>";
      try {
        const result = await api("conversations", {}, "GET");
        let rows = result.conversations || [];
        if (selectedProvider) rows = rows.filter(x => x.provider === selectedProvider);
        if (!rows.length) {
          box.innerHTML = "<div class='panel-inset rounded-xl p-6 text-center'><div class='text-sm font-semibold text-white'>Belum ada percakapan masuk</div><p class='text-xs text-slate-400 mt-1'>Pesan akan muncul setelah webhook provider diterima dan disimpan.</p></div>";
          return;
        }
        box.innerHTML = "<div class='grid grid-cols-1 lg:grid-cols-[minmax(220px,.8fr)_minmax(0,1.4fr)] gap-3'><div class='panel-inset rounded-xl p-2 space-y-1 max-h-[520px] overflow-y-auto'>" + rows.map(c => "<button data-conversation='" + esc(c.id) + "' data-provider='" + esc(c.provider) + "' class='w-full text-left p-3 rounded-lg hover:bg-white/5'><div class='flex justify-between gap-2'><strong class='text-xs text-white'>" + esc(c.contact_name || c.contact_external_id || "Kontak") + "</strong><span class='text-[9px] text-cyan-300'>" + esc(c.provider) + "</span></div><div class='text-[10px] text-slate-400 mt-1'>" + esc(c.status) + " · " + Number(c.unread_count || 0) + " unread</div></button>").join("") + "</div><div id='sopsMessageDetail' class='panel-inset rounded-xl p-3 min-h-[260px]'><p class='text-xs text-slate-400'>Pilih percakapan.</p></div></div>";
        root.querySelectorAll("[data-conversation]").forEach(b => b.onclick = () => { selectedProvider=b.dataset.provider; loadMessages(b.dataset.conversation); });
      } catch (e) { box.innerHTML = "<p class='text-xs text-rose-300'>" + esc(e.message) + "</p>"; }
    }
    async function loadMessages(id) {
      selectedConversation = id;
      const box = $("sopsMessageDetail"); if (!box) return;
      box.innerHTML = "<p class='text-xs text-slate-400'>Memuat riwayat...</p>";
      try {
        const result = await api("messages", {conversation_id:id}, "GET");
        const rows = result.messages || [];
        const canReply = ["WHATSAPP","TELEGRAM"].includes(selectedProvider);
        box.innerHTML = "<div class='space-y-2 max-h-[430px] overflow-y-auto'>" + (rows.length ? rows.map(m => "<div class='flex " + (m.direction === "OUTBOUND" ? "justify-end" : "justify-start") + "'><div class='max-w-[85%] rounded-xl p-3 " + (m.direction === "OUTBOUND" ? "bg-cyan-500/10 border border-cyan-500/20" : "bg-slate-800/70") + "'><div class='text-[9px] text-slate-400 mb-1'>" + esc(m.actor_type) + " · " + esc(m.delivery_status) + " · " + esc(m.created_at || "") + "</div><div class='text-xs text-white whitespace-pre-wrap break-words'>" + esc(m.content || "[Media / pesan non-teks]") + "</div></div></div>").join("") : "<p class='text-xs text-slate-400'>Belum ada pesan pada percakapan ini.</p>") + "</div><div class='mt-3 border-t border-slate-700 pt-3'><textarea id='sopsReplyText' " + (canReply ? "" : "disabled") + " rows='3' class='w-full px-3 py-2 rounded-lg panel-inset text-white text-xs' placeholder='" + (canReply ? "Tulis balasan..." : "Adapter balasan belum tersedia untuk provider ini") + "'></textarea><div class='flex flex-wrap items-center gap-2 mt-2'><button id='sopsRequestReplyApproval' " + (canReply ? "" : "disabled") + " class='px-3 py-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs'>Minta approval Owner</button><button id='sopsSendApprovedReply' " + (canReply ? "" : "disabled") + " class='px-3 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-bold'>Kirim setelah disetujui</button></div><p id='sopsReplyStatus' class='text-[10px] text-slate-400 mt-2'>Setiap balasan memerlukan approval Owner. WhatsApp dibatasi jendela layanan 24 jam; Telegram dan WhatsApp baru didukung.</p></div>";
        let approvalId = "";
        $("sopsRequestReplyApproval").onclick = async () => {
          const text = $("sopsReplyText").value.trim();
          if (!text) return toast("Isi balasan terlebih dahulu.", "error");
          try {
            const approval = await fetch("/api/social-send", {method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer " + await token()},body:JSON.stringify({action:"request_approval",provider:selectedProvider,conversation_id:id,content:text})});
            const result = await approval.json().catch(() => ({}));
            if (!approval.ok || !result.ok) throw new Error(result.reason || result.status || "Gagal meminta approval.");
            approvalId = result.approval_id;
            $("sopsReplyStatus").textContent = "Approval ID: " + approvalId + " · Silakan setujui di Approval Center, lalu kirim dari sini.";
            toast("Permintaan approval dibuat.", "success");
          } catch (e) { toast(e.message, "error"); }
        };
        $("sopsSendApprovedReply").onclick = async () => {
          const text = $("sopsReplyText").value.trim();
          if (!approvalId || !text) return toast("Minta approval terlebih dahulu.", "error");
          try {
            const response = await fetch("/api/social-send", {method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer " + await token()},body:JSON.stringify({action:"send_approved",provider:selectedProvider,conversation_id:id,content:text,approval_id:approvalId})});
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.ok) throw new Error(result.reason || result.status || "Pengiriman gagal.");
            $("sopsReplyText").value = ""; approvalId = "";
            $("sopsReplyStatus").textContent = "Pesan terkirim. Status SENT menunggu delivery receipt provider jika tersedia.";
            toast("Balasan terkirim.", "success");
            loadMessages(id);
          } catch (e) { toast(e.message, "error"); }
        };
      } catch (e) { box.innerHTML = "<p class='text-xs text-rose-300'>" + esc(e.message) + "</p>"; }
    }
    async function loadAgents() {
      const box = $("sopsAgents"); box.innerHTML = "<p class='text-xs text-slate-400'>Memuat event agen...</p>";
      try {
        const result = await api("agent_events", {}, "GET"), rows = result.agent_events || [];
        box.innerHTML = rows.length ? "<div class='space-y-2 max-h-[560px] overflow-y-auto'>" + rows.map(e => "<article class='panel-inset rounded-xl p-3'><div class='flex flex-wrap justify-between gap-2'><strong class='text-xs text-white'>" + esc(e.event_type) + "</strong><span class='text-[10px] text-slate-500'>" + esc(e.occurred_at || "") + "</span></div><p class='text-xs text-slate-300 mt-1'>" + esc(e.summary) + "</p><div class='text-[9px] font-mono text-slate-500 mt-2'>Task " + esc(e.task_id || "-") + " · Agent " + esc(e.agent_id || "-") + " · " + esc(e.correlation_id || "-") + "</div></article>").join("") + "</div>" : "<div class='panel-inset rounded-xl p-5 text-xs text-slate-400'>Belum ada event agen tersimpan. Aktivitas animasi tidak dianggap bukti eksekusi.</div>";
      } catch (e) { box.innerHTML = "<p class='text-xs text-rose-300'>" + esc(e.message) + "</p>"; }
    }
    async function loadWorkflows() {
      const box = $("sopsWorkflows");
      try {
        const result = await api("workflows", {}, "GET"); workflows = result.workflows || [];
        box.innerHTML = "<div class='grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(260px,.8fr)] gap-3'><div class='space-y-3'><div class='flex gap-2'><input id='sopsWfName' placeholder='Nama workflow' class='flex-1 min-w-0 px-3 py-2 rounded-lg panel-inset text-white text-xs'><button id='sopsWfNew' class='px-3 py-2 rounded-lg panel-inset text-xs'>Draft baru</button></div><div class='panel-inset rounded-xl p-3 space-y-2'><strong class='text-xs text-white'>Node Palette</strong><div class='flex flex-wrap gap-1.5'>" + ["TRIGGER","WEBHOOK","AGENT","SOCIAL_CHANNEL","HTTP","IF","SWITCH","FILTER","MERGE","LOOP","WAIT","OWNER_APPROVAL","QA","OUTPUT"].map(t => "<button data-node='" + t + "' class='px-2 py-1.5 rounded-md bg-slate-700 text-[9px] text-slate-200'>" + t + "</button>").join("") + "</div></div><div class='panel-inset rounded-xl p-3 space-y-2'><strong class='text-xs text-white'>Workflow Canvas — Draft</strong><div id='sopsCanvas' class='grid grid-cols-1 sm:grid-cols-2 gap-2 min-h-[110px]'></div><div class='grid grid-cols-1 sm:grid-cols-3 gap-2'><select id='sopsFrom' class='px-2 py-2 rounded-lg panel-inset text-xs text-white'></select><select id='sopsTo' class='px-2 py-2 rounded-lg panel-inset text-xs text-white'></select><button id='sopsConnect' class='px-2 py-2 rounded-lg panel-inset text-xs'>Hubungkan</button></div><div id='sopsEdges' class='text-[10px] text-slate-400'></div><button id='sopsWfSave' class='w-full py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-bold'>Simpan Workflow Draft</button><p class='text-[10px] text-amber-200'>Draft editor awal. Aktivasi dan eksekusi belum dibuka sebelum executor dan approval lulus QA.</p></div></div><div class='panel-inset rounded-xl p-3 space-y-2'><strong class='text-xs text-white'>Workflow tersimpan (" + workflows.length + ")</strong>" + (workflows.length ? workflows.map(w => "<button data-load-wf='" + esc(w.id) + "' class='w-full text-left p-2 rounded-lg bg-slate-800'><div class='text-xs font-semibold text-white'>" + esc(w.name) + "</div><div class='text-[10px] text-slate-400'>" + esc(w.status) + " · v" + Number(w.current_version || 1) + "</div></button>").join("") : "<p class='text-xs text-slate-500'>Belum ada workflow.</p>") + "</div></div>";
        let nodes = [], edges = [], workflowId = null;
        function draw() {
          $("sopsCanvas").innerHTML = nodes.map(n => "<div draggable='true' class='rounded-xl border border-cyan-500/20 bg-slate-900 p-3' data-node-card='" + esc(n.id) + "'><div class='text-[9px] text-cyan-300'>" + esc(n.type) + "</div><div class='text-xs text-white'>" + esc(n.label) + "</div><div class='text-[9px] text-slate-500'>" + esc(n.id) + "</div></div>").join("") || "<p class='text-xs text-slate-500'>Tambahkan node dari palette.</p>";
          const options = nodes.map(n => "<option value='" + esc(n.id) + "'>" + esc(n.label) + "</option>").join("");
          $("sopsFrom").innerHTML = options; $("sopsTo").innerHTML = options;
          $("sopsEdges").textContent = edges.map(e => e.from + " → " + e.to).join(" · ") || "Belum ada koneksi.";
          $("sopsCanvas").querySelectorAll("[draggable=true]").forEach(card => {
            card.addEventListener("dragstart", e => e.dataTransfer.setData("text/plain", card.dataset.nodeCard));
            card.addEventListener("dragover", e => e.preventDefault());
            card.addEventListener("drop", e => { e.preventDefault(); const moving = e.dataTransfer.getData("text/plain"); const index = nodes.findIndex(n => n.id === moving); const target = nodes.findIndex(n => n.id === card.dataset.nodeCard); if (index >= 0 && target >= 0) { const item = nodes.splice(index,1)[0]; nodes.splice(target,0,item); draw(); } });
          });
        }
        root.querySelectorAll("[data-node]").forEach(b => b.onclick = () => { const type=b.dataset.node; const id=type.toLowerCase()+"_"+(nodes.length+1); nodes.push({id:id,type:type,label:type.replace(/_/g," ")}); draw(); });
        $("sopsConnect").onclick = () => { if (!$("sopsFrom").value || !$("sopsTo").value) return; edges.push({from:$("sopsFrom").value,to:$("sopsTo").value}); draw(); };
        $("sopsWfNew").onclick = () => { nodes=[]; edges=[]; workflowId=null; $("sopsWfName").value=""; draw(); };
        $("sopsWfSave").onclick = async () => {
          const name=$("sopsWfName").value.trim(); if (!name || !nodes.length) return toast("Isi nama dan tambahkan minimal satu node.","error");
          try { const saved=await api("save_workflow_draft",{workflow_id:workflowId,name:name,definition:{nodes:nodes.map(n=>({id:n.id,type:n.type,config:{}})),edges:edges},change_summary:"Draft saved from visual editor"},"POST"); workflowId=saved.workflow.id; toast("Workflow draft tersimpan, belum aktif.","success"); loadWorkflows(); }
          catch(e) { toast(e.message,"error"); }
        };
        root.querySelectorAll("[data-load-wf]").forEach(b => b.onclick = () => { const row=workflows.find(w=>w.id===b.dataset.loadWf); if (!row) return; workflowId=row.id; nodes=(row.definition.nodes||[]).map(n=>({id:n.id,type:n.type,label:n.label||n.type})); edges=row.definition.edges||[]; $("sopsWfName").value=row.name; draw(); });
        draw();
      } catch (e) { box.innerHTML = "<p class='text-xs text-rose-300'>" + esc(e.message) + "</p>"; }
    }
    root.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => tab(b.dataset.tab));
    $("sopsModalClose").onclick = $("sopsCancel").onclick = () => $("sopsModal").classList.add("hidden");
    $("sopsSave").onclick = saveConfig;
    $("sopsRefresh").onclick = () => { loadChannels(); if (!$("sopsInbox").classList.contains("hidden")) loadInbox(); if (!$("sopsAgents").classList.contains("hidden")) loadAgents(); };
    loadChannels();
  };
})();
