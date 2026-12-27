(()=>{"use strict";const le=window.__nxaBoot,q=window.__nxaOps,de=window.__nxaCore,o=window.__nxaState,{SESSION_KEY:ce,isLive:G,byId:d,node:f,glyph:F,excluded:Ge,time:y,card:w,empty:m,details:D,kpi:C,safeText:c,badge:ue,statusTone:M,records:v,modules:R,visual:W,signalMotif:pe}=le,{sessionInfo:E,session:T,resetLiveOps:V,loadLiveOps:B,setOnUpdated:ge,getLiveOps:I,mkBtn:P,controlsCard:he,openProductDialog:z,syncProductsToAll:Y,requeueDevGoal:fe,dedupeHeartbeats:me,goalSummary:ke,goalResultSummary:ve,markAutoChatSeen:J,countUnreadAutoChats:be,autoChatCard:_e,renderCatalog:ye,renderOverview:we,renderAgent:Ce,renderApprovals:Ae}=q,{sectionsOk:Se,rows:Pe,heartbeat:je,repoName:xe,draftLink:Ee,record:U,commit:Q,list:L,quotaSnapshot:Te,stopAuditCard:Be,loadRegistry:$,renderServices:Le,repo:Ne,opportunityPanel:Oe,governanceCards:De,integrationsCards:Re,finishWorkspace:Ie,hasWorkspacePending:$e}=de,H=new Map;function K(t,a){if(H.has(t))return H.get(t);const e=document.createElement(a==="style"?"link":"script"),r=new Promise((s,i)=>{e.onload=s,e.onerror=i,a==="style"?(e.rel="stylesheet",e.href=t):(e.src=t,e.async=!0)}).catch(s=>{throw H.delete(t),e.remove(),s});return H.set(t,r),document.head.append(e),r}async function Wa(t){const a=!!E();if(t){t.disabled=!0,t.textContent=a?"Keluar…":"Menghubungkan Google…"}try{await X();if(a){const e=document.getElementById("logoutChat");e?e.click():localStorage.removeItem(ce),localStorage.removeItem(ce),x()}else{const e=document.getElementById("googleLoginBtn");e?e.click():location.hash="chat"}}finally{t&&(t.disabled=!1,t.textContent=E()?"Keluar":"Masuk dengan Google")}}de.triggerOwnerAuth=Wa;function X(){if(o.chatBoot)return o.chatBoot;const t=d("nxaChat"),a=d("nxaChatLoading"),e=d("nxaChatRetry");return a.textContent="Memuat Chat NXA\u2026",a.hidden=!1,e.hidden=!0,o.chatBoot=(async()=>{await Promise.all([K("/nxa-chat-inline-r1.css","style"),K("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2","script"),K("https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js","script").catch(()=>{})]),t.querySelector("#appShell")||t.append(d("nxaChatTemplate").content.cloneNode(!0)),await K("/nxa-chat-inline-r2.js","script"),window.__bootNxaChat&&await window.__bootNxaChat(),a.hidden=!0})().catch(()=>{a.textContent="Chat belum bisa dimuat. Coba lagi.",a.hidden=!1,e.hidden=!1,o.chatBoot=null}),o.chatBoot}const b={rows:Pe,sectionsOk:Se,repoName:xe,draftLink:Ee,record:U,commit:Q,list:L,quotaSnapshot:Te,stopAuditCard:Be,getRegistry:()=>o.registry,loadRegistry:$,getGovernance:()=>o.governance,refresh:x},N=(t,a,e,r)=>{const s=D(t,a,!0);return s.append(ue(e,r)),s};function Z(t){const e=`Susun strategi pemasaran serentak, draf kampanye multi-kanal, dan penawaran B2B/prospek untuk produk NXA berikut yang sudah tersinkron ke seluruh agen, tools, dan skill:

${t.map((r,s)=>{const i=c(r.product_name||r.title,120);return`${s+1}. ${i}${r.product_tagline?" \u2014 "+c(r.product_tagline,140):""}
   - Deskripsi: ${c(r.description,220)||"-"}
   - Alur Produk: ${c(r.product_flow,260)||"-"}
   - Kelebihan: ${c(r.product_advantages,220)||"-"}
   - Target Pasar: ${c(r.target_audience,120)||"-"}
   - Harga/Paket: ${c(r.pricing_summary,120)||(Number(r.selling_price_idr)>0?"Rp "+Number(r.selling_price_idr).toLocaleString("id-ID"):"-")}`}).join(`
`)}

Gunakan pemahaman penuh atas alur produk dan kelebihannya untuk menyusun pesan outreach, positioning, dan langkah eksekusi agen penjualan.`;location.hash="chat",X().then(()=>{setTimeout(()=>{const r=document.getElementById("chatInput");r&&(r.value=e,r.focus())},350)})}function ee(t,a=!1){const e=I(),r=v(e.projects),s=v(e.agents),i=v(e.skills),l=r.filter(n=>n.is_product_offer||n.product_name||n.product_flow||n.product_advantages),h=l.filter(n=>(n.status||"ACTIVE")!=="ARCHIVED"),g=s.filter(n=>Number(n.product_context?.product_count||0)>0).length,_=i.filter(n=>Number(n.product_context?.product_count||0)>0).length,u=l.map(n=>n.synced_to_agents_at).filter(Boolean).sort().pop()||null;if(a){const n=f("div",void 0,"grid g4");n.append(C("Produk Ditawarkan",e.projects?h.length:null,l.length+" total katalog penawaran"),C("Agen Paham Produk",e.agents?`${g}/${s.length}`:null,"Konteks alur & kelebihan produk"),C("Skill & Tools Siap",e.skills?`${_}/${i.length}`:null,"Termasuk product_catalog_summary"),C("Sinkron Terakhir",u?y(u):"Belum","Otomatis ke agen, tools & skill")),t.append(n)}const p=w("Katalog Produk Penawaran & Pemasaran Serentak (Sinkron ke Semua Agen, Tools & Skill)");if(p.append(m("Kelola nama, deskripsi, alur produk, kelebihan, target pasar, dan harga di satu tempat agar seluruh agen, tools, dan skill memahami produk untuk dipasarkan bersama.")),E()){const n=f("div",void 0,"action-bar"),A=P("+ Tambah Produk Penawaran",()=>z(A,null,b),"btn btn-chat"),S=f("span","","meta"),O=P("Sinkronkan ke Semua Agen, Tools & Skill",async()=>{S.textContent="Menyinkronkan produk\u2026";const k=await Y(O);S.textContent=k.ok?`Tersinkron: ${k.data?.synced_products??h.length} produk -> ${k.data?.synced_agents??s.length} agen & ${k.data?.synced_skills??i.length} skill.`:"Gagal sinkronisasi (pastikan sesi Owner aktif).",j()});if(n.append(A,O),h.length){const k=P("Pasarkan Serentak di Chat ("+h.length+" Produk)",async()=>{await Y(k),Z(h)});n.append(k)}n.append(S),p.append(n)}else p.append(m(G?"Masuk dengan Google (tombol di kanan atas) untuk menambah & menyinkronkan produk penawaran.":"Mode review."));if(l.length)for(const n of l){const A=c(n.product_name||n.title,120);if(!A)continue;const S=[n.product_tagline?c(n.product_tagline,120):null,n.description?"Deskripsi: "+c(n.description,180):null,n.product_flow?"Alur Produk: "+c(n.product_flow,200):null,n.product_advantages?"Kelebihan: "+c(n.product_advantages,180):null,n.target_audience?"Target: "+c(n.target_audience,100):null,n.pricing_summary?"Harga: "+c(n.pricing_summary,100):Number(n.selling_price_idr)>0?"Harga: Rp "+Number(n.selling_price_idr).toLocaleString("id-ID"):null,n.cta_link?"CTA: "+c(n.cta_link,100):null,n.synced_to_agents_at?"Sinkron: "+y(n.synced_to_agents_at):"Belum disinkronkan"].filter(Boolean).join(" \xB7 "),O=N(A,S,n.status||"ACTIVE",M(n.status));if(E()){const k=f("div",void 0,"links"),se=P("Edit Produk",()=>z(se,n,b)),qe=P("Pasarkan di Chat",()=>Z([n]));k.append(se,qe),O.append(k)}p.append(O)}else p.append(m('Belum ada produk penawaran terdaftar. Klik "+ Tambah Produk Penawaran" untuk mengisi nama, deskripsi, alur produk, dan kelebihan, lalu sinkronkan ke semua agen.'));t.append(p)}function He(t){const a=I(),e=v(a.clients),r=v(a.projects),s=v(a.expenses),i=a.settings?.monthly_budget_usd,l=f("div",void 0,"grid g4"),h=s.reduce((p,n)=>p+(Number(n.amount_idr)||0),0);l.append(C("Klien NXA",a.clients?e.length:null,"Tercatat di ujang_clients"),C("Proyek & Produk",a.projects?r.length:null,"Tercatat di ujang_projects"),C("Anggaran AI Bulanan",i!=null?"US$"+i:null,"Dari ujang_settings"),C("Pengeluaran NXA",a.expenses?"Rp "+h.toLocaleString("id-ID"):null,s.length+" catatan (non-Kas/HRD)")),t.append(l),ee(t,!1);const g=w("Pipeline Proyek NXA");if(r.length)for(const p of r){const n=c(p.product_name||p.title,120);n&&g.append(D(n,[p.status,p.is_product_offer?"PRODUK PENAWARAN":null,Number.isFinite(Number(p.progress))?`Progres ${p.progress}%`:null,p.selling_price_idr?"Nilai Rp "+Number(p.selling_price_idr).toLocaleString("id-ID"):null].filter(Boolean).join(" \xB7 "),!0))}else g.append(m("Belum ada data proyek NXA terbaca."));const _=w("Daftar Klien & Prospek NXA");if(e.length)for(const p of e){const n=c(p.company_name||p.name,120);n&&_.append(D(n,[c(p.name,80),c(p.stage,40),y(p.created_at)].filter(Boolean).join(" \xB7 "),!0))}else _.append(m("Belum ada klien NXA terbaca."));const u=w("Status Billing & Isolasi Kas/HRD");u.append(m("Gateway invoice/pembayaran otomatis (ujang_invoices) belum terhubung. Modul Kas dan HRD (nexaflow-kas.vercel.app) tetap terisolasi penuh."));const report=w("Laporan Keuangan Bulanan & Pajak");report.append(m("Baca ringkasan invoice, penerimaan tercatat, biaya dan status pajak berdasarkan data tiap perusahaan NXA."),P("Buka laporan bulan ini",()=>{location.hash="chat";X().then(()=>{setTimeout(()=>{const r=document.getElementById("chatInput");if(r){r.value="Tampilkan laporan keuangan bulanan";r.focus()}},350)})}));t.append(report,u,g,_)}function Ke(t,a,e){const r=I(),s=me(),i=w("Status Heartbeat Worker");if(s.length)for(const u of s)i.append(N(u.worker_name,y(u.last_heartbeat),u.status,M(u.status)));else a.item?i.append(D(a.stale?"Heartbeat lama":"Heartbeat tersedia",a.meta)):i.append(m("Belum ada heartbeat yang bisa diperiksa."));const l=v(r.devGoals).filter(u=>u.status==="FAILED"),h=w("Diagnostik Dev Goals Gagal ("+l.length+")");if(l.length)for(const u of l.slice(0,10)){const p=ve(u),n=/403|forbidden/i.test(p)?"Penyebab: Worker VPS (nxa-autodev-pilot) menerima HTTP 403 Forbidden (cek API key AI / token GitHub di VPS)":null,A=N(ke(u),[y(u.created_at),p||"Perlu cek log worker / key provider LLM di VPS",n].filter(Boolean).join(" \xB7 "),"FAILED","err");if(E()){const S=P("Antrekan Ulang",async()=>{await fe(u,S),e?.refresh?.()});A.append(S)}h.append(A)}else h.append(m("Tidak ada dev goal yang gagal."));const g=v(r.securityEvents),_=w("Event Keamanan (ujang_security_events)");if(g.length)for(const u of g)_.append(N(c(u.event_code,80)||"SECURITY_EVENT",[c(u.severity,20),c(u.actor,40),c(u.detail,160),y(u.created_at)].filter(Boolean).join(" \xB7 "),u.resolved?"RESOLVED":u.severity||"OPEN",u.resolved?"ok":"err"));else _.append(m(r.securityEvents?"0 kejadian keamanan tercatat.":"Belum membaca ujang_security_events."));t.append(_e(e),i,h,_,he(e))}function Xe(t,a){t.append(renderExecutionActivity(),renderDailyExecutionCheck(),a.stopAuditCard(),a.list("Jejak eksekusi cloud","audit",i=>a.record(i,"audit")))}function te(){const t=d("chat");if(!t)return;const a=t.querySelector(".chat-badge");a&&a.remove();const e=o.route==="chat"?0:be();e>0&&t.append(f("span",String(e>99?"99+":e),"chat-badge"))}function j(){const t=o.route==="chat";const ab=d("topAuthBtn");ab&&(ab.textContent=E()?"Keluar":"Masuk dengan Google",ab.className=E()?"btn":"btn btn-chat");d("nxaChat").hidden=!t,d("notice").hidden=t,d("filter").closest(".top-search").hidden=t,t&&(J(),X()),te(),d("view").hidden=t;const a=R.find(l=>l[1]===o.route)||R[0];d("breadcrumb").textContent=a[2];for(const l of d("navigation").querySelectorAll("a"))l.dataset.route===o.route?l.setAttribute("aria-current","page"):l.removeAttribute("aria-current");const e=d("view"),r=f("div",void 0,"view-head"),s=f("div",void 0,"headline");s.append(f("p",a[0]+" / NXA Autonomous OS","kicker"),f("h2",a[2]),f("p",W[o.route][0],"view-description")),r.append(s,F("0 0 350 180",pe,"motif")),e.replaceChildren(r),d("notice").textContent=o.notice;const i=je();switch(o.route){case"chat":break;case"overview":we(e,i,b);break;case"agent":Ce(e,i,b);break;case"opportunities":e.append(Oe(),renderMarketResearch());e.append(renderKasirDemoPilot());if(Pe("research").length)e.append(L("Catatan riset teknis","research",l=>U(l,"research")));break;case"revenue":He(e);break;case"approvals":Ae(e,b);break;case"alerts":Ke(e,i,b);break;case"logs":Xe(e,b);break;case"qa":e.append(L("Commit & Draft PR","commits",l=>Q(l)),L("Status QA per build","builds",l=>U(l,"builds")));break;case"products":ee(e,!0),e.append(L("Repositori & situs NexaFlow","repos",Ne));break;case"governance":De(e,b);break;case"integrations":Re(e);break;case"services":Le(e);break;case"registry":ye(e,b);break}ae()}ge(()=>j());function ae(){const t=d("filter").value.trim().toLocaleLowerCase("id");d("view").querySelectorAll("[data-searchable]").forEach(a=>{a.hidden=!!t&&!a.textContent.toLocaleLowerCase("id").includes(t)})}function nxaLandingRoute(route, known, integrationReturn, currentLocation) {
  if (known) return route;
  if (integrationReturn) return "integrations";
  // The legacy address remains an OAuth return URL, not a dashboard entry point.
  if (currentLocation.pathname === "/ujang.html" &&
    (/(?:^[?]|&)(?:code|error)=/.test(currentLocation.search) ||
     /(?:^[#]|&)(?:access_token|error)=/.test(currentLocation.hash))) return "chat";
  return "overview";
}
const kasirPilotChannels = {direct:"Langsung",website:"Situs",instagram:"Instagram",tiktok:"TikTok",telegram:"Telegram",email:"Email"};
const kasirPilotStages = {
  REQUESTED:["Permintaan masuk","Tandai prospek layak"],
  QUALIFIED:["Prospek layak","Tandai demo terlaksana"],
  DEMO:["Demo terlaksana","Catat penjualan"],
  SOLD:["Penjualan"]
};
function renderKasirDemoPilot(){
  const panel = w("Pilot demo NexaFlow Kasir");
  const launch = f("div",undefined,"links");
  for (const channel of ["website","instagram","tiktok","telegram"]) {
    const href = "/demo-kasir?utm_campaign=nxa_kasir_demo&utm_source=" + channel +
      "&utm_medium=" + (channel === "website" ? "referral" : "social");
    launch.append(le.link("Tautan " + kasirPilotChannels[channel],href));
  }
  panel.append(launch);
  const metrics = Pe("kasirDemoMetrics");
  if (!Se("kasirDemoMetrics") || !Se("kasirDemoLeads")) {
    panel.append(m(E() ? "Data pilot belum bisa dibaca." : "Masuk sebagai Owner untuk melihat hasil pilot."));
    return panel;
  }
  const summary = values => [
    values.clicks + " klik CTA", values.requests + " permintaan", values.qualified + " prospek layak",
    values.demos + " demo", values.sales + " penjualan"
  ].join(" · ");
  const totals = {clicks:0,requests:0,qualified:0,demos:0,sales:0};
  for (const row of metrics) {
    for (const key of Object.keys(totals)) totals[key] += row[key];
  }
  panel.append(D("Total kampanye",summary(totals)));
  for (const row of metrics) panel.append(D(kasirPilotChannels[row.channel],summary(row)));
  const leads = Pe("kasirDemoLeads");
  if (!leads.length) panel.append(m("Belum ada permintaan demo."));
  for (const lead of leads) {
    const [label, action] = kasirPilotStages[lead.stage];
    const item = D(lead.business || "Permintaan demo",[
      label,kasirPilotChannels[lead.channel],y(lead.at)
    ].join(" · "),true);
    if (lead.email) item.append(f("p",lead.email));
    if (action) {
      const button = f("button",action,"btn");
      const feedback = f("p");
      button.type = "button";
      feedback.setAttribute("role","status");
      button.addEventListener("click",async () => {
        const session = T();
        if (!session || button.disabled) return;
        button.disabled = true;
        try {
          const response = await fetch("/api/demo-kasir",{
            method:"POST",cache:"no-store",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session},
            body:JSON.stringify({action:"advance",visit_id:lead.id,stage:lead.stage}),
            signal:AbortSignal.timeout(10000)
          });
          if (response.status === 409) { await x(); return; }
          const result = await response.json();
          if (!response.ok || result.status !== "SAVED") throw Error("UPDATE_FAILED");
          await x();
        } catch {
          feedback.textContent = "Tahap belum tersimpan. Muat ulang sebelum mencoba lagi.";
        } finally {
          button.disabled = false;
        }
      });
      item.append(button,feedback);
    }
    panel.append(item);
  }
  return panel;
}
function renderExecutionActivity(){
  const panel=w("Jejak Eksekusi NXA");
  panel.append(m("Buka satu run untuk melihat langkahnya. Nama agen dan versi skill hanya tampil jika tercatat, bukan ditebak dari nama tool."));
  if(!E()){panel.append(m("Masuk dengan Google untuk melihat jejak eksekusi Owner."));return panel}
  if(!Se("activityTrace")){panel.append(m(o.inflight?"Memuat jejak eksekusi…":"Jejak eksekusi belum bisa dimuat. Gunakan Muat ulang."));return panel}
  const groups=Pe("activityTrace");
  if(!groups.length){panel.append(m("Belum ada eksekusi yang tercatat."));return panel}
  const agents=new Map(v(I().agents).map(a=>[a.id,c(a.name,65)]));
  const phrases={RUNNING:"Mulai tercatat, hasil belum ada",IN_PROGRESS:"Mulai tercatat, hasil belum ada",
    COMPLETED:"Selesai tercatat",EXECUTED:"Eksekusi tercatat",VERIFIED:"Verifikasi tercatat",
    FAILED:"Gagal",BLOCKED:"Diblokir",NO_DATA:"Berjalan, tanpa data",NO_RESULTS:"Berjalan, tanpa hasil",
    DRAFT_ONLY:"Draf saja",RESULTS_FOUND:"Hasil ditemukan",QUEUED:"Masuk antrean",
    RECORDED:"Tercatat",UNKNOWN:"Status belum diketahui"};
  const status=value=>phrases[value]||de.status(value);
  for(const group of groups){
    const run=f("details",void 0,"record");
    run.dataset.searchable="";
    const names=[...new Set(group.events.flatMap(event=>[event.tool,event.skill?.code]).filter(Boolean))];
    const label=names.slice(0,3).join(", ")||"Permintaan NXA";
    const partial=group.status==="COMPLETED"&&group.events.some(event=>["FAILED","BLOCKED"].includes(event.status));
    const header=f("summary",label+" · "+(partial?"Selesai dengan langkah gagal atau diblokir":status(group.status)));
    run.append(header,f("p",group.id+" · "+y(group.at)+" · "+group.events.length+" langkah tercatat","meta"));
    const steps=f("ol");
    for(const event of group.events){
      const item=f("li");
      item.append(f("strong",event.label+(event.tool?" · "+event.tool:"")));
      const trail=[y(event.at),status(event.status)];
      if(event.agentId)trail.push("Agen: "+(agents.get(event.agentId)||event.agentId));
      else if(event.tool||event.skill||event.type==="AGENT_ASSIGNED")trail.push("Agen belum teridentifikasi");
      if(event.skill)trail.push("Skill: "+event.skill.code+" · "+event.skill.version+
        (event.skill.scope.endsWith("_TEST")?" (uji, bukan produksi)":""));
      if(event.receipt)trail.push("ID tool: "+event.receipt);
      if(event.http)trail.push("HTTP "+event.http);
      if(event.code)trail.push(event.code);
      item.append(f("p",trail.filter(Boolean).join(" · "),"meta"));
      steps.append(item);
    }
    run.append(steps);
    panel.append(run);
  }
  panel.append(m("Riwayat ini menampilkan langkah terbaru yang tercatat. Tidak adanya log bukan bukti tindakan terjadi atau berhasil."));
  return panel;
}
function renderDailyExecutionCheck(){
  const panel=w("Cek Riset Harian");
  if(!Se("dailyMarketResearch")){panel.append(m("Status riset harian belum bisa dibaca."));return panel}
  const daily=Pe("dailyMarketResearch")[0];
  if(!daily){panel.append(m("Belum ada run riset harian tercatat."));return panel}
  panel.append(D("Run terakhir"+(daily.day?" · "+daily.day:""),[y(daily.at),dailyResearchLabels[daily.status]||de.status(daily.status)].join(" · "),true));
  if(!daily.prospects){panel.append(m("Run ini belum memuat hasil pencarian kandidat Kasir."));return panel}
  const p=daily.prospects;
  panel.append(D("NexaFlow Kasir · Bogor",p.status==="FOUND"?p.candidates.length+" kandidat untuk divalidasi":
    p.status==="SOURCE_UNAVAILABLE"?"Sumber pencarian bermasalah":"Riset selesai tanpa kandidat yang lolos",true));
  if(p.candidates.length){
    const detail=f("details",void 0,"record");
    detail.append(f("summary","Lihat kandidat dan sumber"));
    for(const item of p.candidates){
      const evidence=[item.source,item.hours?"Jam buka tercantum":null,item.menu?"Menu tercantum":null].filter(Boolean);
      const row=D(item.name,[item.score+"/100 kecocokan profil, bukan minat beli",...evidence].join(" · "),true);
      const link=le.safeUrl(item.url);
      if(link)row.append(le.link("Buka sumber",link.href));
      detail.append(row);
    }
    panel.append(detail);
  }
  return panel;
}
const dailyResearchLabels = {
  RUNNING: "Sedang berjalan",
  NEEDS_PRODUCT: "Menunggu produk yang diizinkan",
  NEEDS_RESEARCH: "Menunggu acuan riset",
  RESEARCHED: "Riset selesai",
  INSUFFICIENT_EVIDENCE: "Bukti belum cukup",
  FAILED: "Gagal"
};
function renderMarketResearch(){
  const panel = w("Hasil riset dengan sumber");
  const daily = Pe("dailyMarketResearch")[0];
  if (daily) {
    panel.append(D("Riset otomatis terakhir", y(daily.at) + " · " + dailyResearchLabels[daily.status], true));
  } else if (o.data.dailyMarketResearch?.status === "UNAVAILABLE") {
    panel.append(m("Status riset otomatis belum dapat dibaca."));
  }

  const reports = Pe("marketResearch");
  if (!reports.length) {
    panel.append(m(Se("marketResearch") ? "Belum ada laporan riset pasar tersimpan." : "Laporan riset pasar belum dapat dibaca."));
  }
  for (const report of reports) {
    const hasHypothesis = report.status === "RESEARCH_SAVED" &&
      report.segments.some(segment => segment.status === "HYPOTHESIS_WITH_SOURCES");
    const evidence = hasHypothesis ? "Hipotesis bersumber" : "Bukti belum cukup";
    const entry = D(report.product, [report.region, y(report.at), evidence].join(" · "), true);
    for (const segment of report.segments) {
      const sources = f("details");
      const status = segment.status === "HYPOTHESIS_WITH_SOURCES" ? "Hipotesis bersumber" : "Bukti belum cukup";
      sources.append(f("summary", segment.name + " · " + status));
      if (segment.sources.length) {
        const links = f("ul");
        for (const source of segment.sources) {
          const url = le.safeUrl(source.url);
          if (!url) continue;
          const item = f("li");
          const kind = source.kind === "PAGE_READ" ? "Halaman dibaca" : "Cuplikan pencarian";
          item.append(le.link(source.title, url.href), f("span", " · " + kind));
          links.append(item);
        }
        sources.append(links);
      } else {
        sources.append(m("Belum ada tautan sumber yang dapat ditampilkan."));
      }
      entry.append(sources);
    }
    panel.append(entry);
  }
  return panel;
}
function ne(t=!1){const a=location.hash.slice(1),e=a==="repos"?"products":a==="commits"?"qa":a==="research"?"opportunities":a,r=o.route==="chat",s=o.route==="opportunities";if(o.route=nxaLandingRoute(e,R.some(i=>i[1]===e),$e(),location),r&&o.route!=="chat"&&o.feedSession!==T()&&x(),s&&o.route!=="opportunities"&&o.openedOpportunity?.close(),o.route==="opportunities"&&o.loadOpp(),o.route==="logs"&&E()&&!o.data.activityTrace&&x(),E()&&(!q.getLiveOps().at||q.getLiveOps().token!==T())&&B(),$(),t&&(d("filter").value="",d("content").scrollTop=0),j(),matchMedia("(max-width:820px)").matches){const i=d("navigation"),h=i.querySelector("[aria-current=page]")?.getBoundingClientRect(),g=i.getBoundingClientRect();h&&(h.left<g.left||h.right>g.right)&&(i.scrollLeft+=h.left-g.left-7)}}async function x(){o.inflight?.abort();const t=T();if(o.feedSession!==t&&(o.governance=null,V()),o.feedSession=t,!t){o.data=Object.create(null),V(),o.notice=G?"Belum masuk sebagai Owner. Klik tombol Masuk dengan Google di kanan atas.":"Versi review. Data privat hanya tersedia di dashboard produksi.",d("reload").disabled=!1,j();return}B(!0);const a=new AbortController;o.inflight=a,d("reload").disabled=!0;const e=setTimeout(()=>a.abort(),14e3);try{const r={headers:{Authorization:"Bearer "+t},credentials:"same-origin",cache:"no-store",redirect:"error",signal:a.signal},s=fetch("/api/nxa-autonomous-feed?view=governance",r).then(g=>g.ok?g.json():null).then(g=>g?.ok===!0&&g.data?g:null).catch(()=>null),i=await fetch("/api/nxa-autonomous-feed?limit=15"+(o.route==="logs"?"&trace=1":""),r);if(i.status===401||i.status===403)throw Error("AUTH");const l=await i.json();if(!i.ok||l?.ok!==!0||!l.data||typeof l.data!="object")throw Error("FEED");if(o.inflight!==a||t!==T())return;o.data=l.data;const h=await s;if(o.inflight!==a||t!==T())return;o.governance=h,o.notice=(l.status==="PARTIAL"?"Sebagian data belum terbaca. ":"Data feed dibaca: ")+y(l.at)}catch(r){if(o.inflight!==a)return;o.data=Object.create(null),o.governance=null,o.notice=r.message==="AUTH"?"Akses ditolak server. Silakan masuk ulang lewat tombol di kanan atas.":"Feed belum tersedia. Coba muat ulang."}finally{clearTimeout(e),o.inflight===a&&(o.inflight=null,d("reload").disabled=!1,j())}}let oe;for(const[t,a,e]of R){t!==oe&&(d("navigation").append(f("div",t,"nav-section")),oe=t);const r=f("a",void 0,"nav-item");r.href="#"+a,r.dataset.route=a,r.setAttribute("aria-label",e),r.title=e;const s=f("span",void 0,"nav-ico");s.setAttribute("aria-hidden","true"),s.append(F("0 0 24 24",[W[a][1]])),r.append(s,f("span",e,"nav-label")),d("navigation").append(r)}const re="nxa-replacement-theme";function ie(t){document.documentElement.classList.toggle("terang",t),d("theme").setAttribute("aria-pressed",String(t)),d("theme").textContent=t?"Tema gelap":"Tema terang"}try{ie((localStorage.getItem(re)||(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"))==="light")}catch{}d("theme").onclick=()=>{const t=!document.documentElement.classList.contains("terang");ie(t);try{localStorage.setItem(re,t?"light":"dark")}catch{}},d("nxaChatRetry").addEventListener("click",X),d("filter").addEventListener("input",ae),d("topAuthBtn")&&(d("topAuthBtn").onclick=()=>Wa(d("topAuthBtn"))),d("reload").addEventListener("click",()=>{x(),B(!0),$(!0),o.route==="opportunities"&&o.loadOpp(!0)}),addEventListener("hashchange",()=>ne(!0)),addEventListener("storage",t=>{G&&(t.key===ce||t.key===null)&&(o.data=Object.create(null),V(),o.clearOpp(),x(),$(!0),o.route==="opportunities"&&o.loadOpp())}),addEventListener("nxa:auto-chat",()=>{o.route==="chat"&&J(),B(!0),te()}),typeof setInterval=="function"&&setInterval(()=>{document.visibilityState==="visible"&&E()&&o.route!=="chat"&&B(!0)},3e4),ne(),o.route!=="chat"&&x(),Ie(),o.show=j,o.loadChat=X,o.refresh=x})();
