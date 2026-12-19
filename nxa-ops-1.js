(()=>{"use strict";const F=window.__nxaBoot,{isLive:V,SESSION_KEY:H,node:o,link:ie,excluded:b,time:le,timestampWib:ue,copy:ce,card:de,empty:pe,details:me,kpi:fe,safeText:K,badge:ge,statusTone:ke,records:_e}=F,O="https://lhqinxxgwsrduzdcxpox.supabase.co",D="sb_publishable_hqxBef6Zkxng685gxbZuDg_4FBcSo_r",J=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,N=new Set(["nxa_dev_goals","ujang_workflows","ujang_agents","ujang_skills","nxa_skill_readiness","ujang_tasks","ujang_approvals","ujang_audit_logs","ujang_security_events","ujang_worker_heartbeats","ujang_clients","ujang_projects","ujang_expenses","ujang_connector_runtime_controls","ujang_settings","ujang_messages","ujang_conversations","nxa_research_notes","ujang_qa_runs","ujang_flow_runs"]);function Q(t){try{const e=String(t||"").split(".")[1];if(!e)return"";const a=JSON.parse(atob(e.replace(/-/g,"+").replace(/_/g,"/")));return typeof a?.sub=="string"?a.sub:""}catch{return""}}function w(){if(!V)return null;try{const t=JSON.parse(localStorage.getItem(H)||"null"),e=t?.currentSession??t,a=typeof e?.access_token=="string"?e.access_token:"",n=String(e?.user?.id||t?.user?.id||Q(a));return!a||!J.test(n)||e.expires_at&&Number(e.expires_at)<=Date.now()/1e3?null:{token:a,ownerId:n}}catch{return null}}function z(){return w()?.token||""}async function h(t,{query:e="",method:a="GET",body:n,prefer:f,signal:i}={}){const l=w();if(!l||!N.has(t)||t==="nxa_skill_readiness"&&a!=="GET")return{ok:!1,status:403,data:null};let m;if(n!==void 0&&(m=JSON.stringify(n),b.test(m)))return{ok:!1,status:403,data:{message:"Domain terisolasi dilarang."}};try{const s={apikey:D,Authorization:"Bearer "+l.token,"Content-Type":"application/json"};f&&(s.Prefer=f);const c=await fetch(O+"/rest/v1/"+t+(e?"?"+e:""),{method:a,headers:s,cache:"no-store",redirect:"error",signal:i,...m===void 0?{}:{body:m}}),r=await c.text();let u=null;try{u=r?JSON.parse(r):null}catch{u=r}return{ok:c.ok,status:c.status,data:u}}catch{return{ok:!1,status:503,data:null}}}async function y(t,e,a="EXECUTED"){const n=w();n&&await h("ujang_audit_logs",{method:"POST",prefer:"return=minimal",body:{owner_id:n.ownerId,actor:"NXA_DASHBOARD",event_type:String(t).slice(0,80),detail:String(e||"").slice(0,900),status:String(a||"EXECUTED").slice(0,40)}})}function Y(t){const e=typeof t?.goal=="string"?t.goal.trim():"";if(e.startsWith("{"))try{const a=JSON.parse(e);if(typeof a?.summary=="string"&&!b.test(a.summary))return a.summary.slice(0,180)}catch{}return K(e,180)||"Goal pengembangan NXA"}function Z(goal) {
  const parts = [];
  if (typeof goal?.id === "string" && J.test(goal.id)) parts.push("ID " + goal.id);
  const result = goal?.result;
  if (!result || typeof result !== "object") return parts.join(" · ");
  if (typeof result.stage === "string" && !b.test(result.stage)) parts.push("Tahap: " + result.stage.slice(0, 60));
  if (typeof result.branch === "string" && !b.test(result.branch)) parts.push("Branch: " + result.branch.slice(0, 100));
  if (Array.isArray(result.passed_checks) && result.passed_checks.length) {
    const passed = result.passed_checks.filter(check => typeof check === "string" && !b.test(check));
    if (passed.length) parts.push("Uji lulus: " + passed.map(check => check.slice(0, 75)).join(", "));
  }
  if (Array.isArray(result.test_logs) && result.test_logs.length) parts.push(result.test_logs.length + " catatan uji");
  if (typeof result.summary === "string" && !b.test(result.summary)) parts.push(result.summary.slice(0, 180));
  return parts.join(" · ");
}
function x(t,e){const a=String(e||"").toUpperCase().replace(/[^A-Z0-9]+/g,"_").replace(/^_+|_+$/g,"").slice(0,24);return t+"_"+(a||"AUTO")+"_"+Math.random().toString(36).slice(2,6).toUpperCase()}let I={at:0,token:null,loading:!1,error:null,agents:null,skills:null,workflows:null,devGoals:null,tasks:null,approvals:null,auditLogs:null,securityEvents:null,heartbeats:null,clients:null,projects:null,expenses:null,masterControl:null,settings:null,autoChats:null,researchNotes:null,qaRuns:null};function $(){I={at:0,token:null,loading:!1,error:null,agents:null,skills:null,workflows:null,devGoals:null,tasks:null,approvals:null,auditLogs:null,securityEvents:null,heartbeats:null,clients:null,projects:null,expenses:null,masterControl:null,settings:null,autoChats:null,researchNotes:null,qaRuns:null}}let T=()=>{},v;const C=(t,e,a="btn")=>{const n=o("button",t,a);return n.type="button",e&&(n.onclick=()=>e(n)),n},d=(t,e)=>{const a=o("label",t);return a.append(e),a},E=(t,e)=>{const a=o("select");for(const n of t){const[f,i]=e?n:[n,n],l=o("option",i);l.value=f,a.append(l)}return a};function ee(t,{title:e,desc:a,confirmLabel:n="Ya, Lanjutkan",onConfirm:f}){const i=o("dialog",void 0,"opp-dialog"),l=o("h3",e);l.id="nxa-confirm-title",i.setAttribute("aria-labelledby",l.id),i.setAttribute("aria-modal","true");const m=o("p",a),s=o("p",void 0,"empty");s.setAttribute("role","status");const c=o("div",void 0,"links");let r=!1;const u=C("Batal",()=>{r||i.close()}),p=C(n,async()=>{if(!r){r=!0,p.disabled=u.disabled=!0,s.textContent="Memproses\u2026";try{if(await f()===!1){r=!1,p.disabled=u.disabled=!1,s.textContent="Operasi gagal. Periksa sesi atau izin.";return}r=!1,i.close()}catch{r=!1,p.disabled=u.disabled=!1,s.textContent="Operasi gagal dijalankan."}}},"btn btn-chat");c.append(u,p),i.addEventListener("cancel",g=>{r&&g.preventDefault()}),i.addEventListener("close",()=>{i.remove(),t?.isConnected&&t.focus()},{once:!0}),i.append(l,m,s,c),document.body.append(i),i.showModal(),p.focus()}function j(t,{id:e,title:a,submitLabel:n,fields:f,firstFocus:i,onSubmit:l}){const m=w();if(!m)return;const s=o("dialog",void 0,"opp-dialog"),c=o("h3",a);c.id=e,s.setAttribute("aria-labelledby",c.id),s.setAttribute("aria-modal","true");const r=o("div",void 0,"opp-dialog-head"),u=C("Tutup",()=>s.close());r.append(c,u);const p=o("form",void 0,"vault-form"),g=o("button",n,"btn btn-chat");g.type="submit";const _=o("p",void 0,"empty");_.setAttribute("role","status");let k=!1;p.append(...f,g,_),p.onsubmit=async A=>{A.preventDefault(),await l({info:m,dlg:s,msg:_,setBusy:S=>{k=g.disabled=u.disabled=S}})},s.addEventListener("cancel",A=>{k&&A.preventDefault()}),s.addEventListener("close",()=>{s.remove(),t?.isConnected&&t.focus()},{once:!0}),s.append(r,p),document.body.append(s),s.showModal(),i.focus()}function te(t,e){const a=Object.assign(o("input"),{type:"text",required:!0,maxLength:100,placeholder:"Mis. NXA Security Watchdog"}),n=Object.assign(o("input"),{type:"text",required:!0,maxLength:160,placeholder:"Mis. Audit keamanan API & pemulihan bug"}),f=E(["SECURITY_QA","DEVELOPER","AUTONOMOUS","SALES_CRM","RESEARCH_CORE","Specialized"]),i=E([["ACTIVE","ACTIVE (Langsung Aktif)"],["STANDBY","STANDBY"]],!0),l=Object.assign(o("textarea"),{rows:2,maxLength:400,placeholder:"Deskripsi tugas agen (opsional)"});j(t,{id:"nxa-agent-dialog-title",title:"Buat Agen NXA Baru",submitLabel:"Simpan Agen",firstFocus:a,fields:[d("Nama Agen",a),d("Peran / Role",n),d("Kategori",f),d("Status Awal",i),d("Deskripsi",l)],onSubmit:async({info:m,dlg:s,msg:c,setBusy:r})=>{const u=a.value.trim(),p=n.value.trim(),g=l.value.trim();if(!u||!p){c.textContent="Nama dan peran agen wajib diisi.";return}if(b.test(u+" "+p+" "+g)){c.textContent="Ditolak: domain terisolasi dilarang.";return}const _=x("AG-NXA",u);r(!0),c.textContent="Menyimpan agen ke ujang_agents\u2026";const k=await h("ujang_agents",{method:"POST",prefer:"return=representation",body:{owner_id:m.ownerId,agent_code:_,name:u,role:p,category:f.value,status:i.value,entity_type:"AGENT",permissions_scope:"OWNER_SCOPED",model_name:"gemini-2.5-flash",description:g||null,spent_usd:0,tokens_used:0,error_count:0}});if(r(!1),!k.ok){c.textContent="Gagal membuat agen: "+(k.data?.message||k.status);return}await y("RUNTIME_CREATE_AGENT","Dashboard membuat agen "+_+" ("+u+")"),await v.loadLiveOps(!0),e?.loadRegistry?.(!0),s.close()}})}function ae(t,e){const a=Object.assign(o("input"),{type:"text",required:!0,maxLength:120,placeholder:"Mis. Audit Header Keamanan & Rate Limit"}),n=E(["SECURITY_QA","DEVELOPER","OPERATIONS","RESEARCH","SALES_CRM"]),f=E(["LOW","MEDIUM","HIGH"]),i=Object.assign(o("textarea"),{rows:2,maxLength:400,placeholder:"Deskripsi fungsi dan verifikasi skill"});j(t,{id:"nxa-skill-dialog-title",title:"Daftarkan Skill NXA Baru",submitLabel:"Simpan Skill",firstFocus:a,fields:[d("Nama Skill",a),d("Kategori",n),d("Tingkat Risiko",f),d("Deskripsi",i)],onSubmit:async({info:l,dlg:m,msg:s,setBusy:c})=>{const r=a.value.trim(),u=i.value.trim();if(!r){s.textContent="Nama skill wajib diisi.";return}if(b.test(r+" "+u)){s.textContent="Ditolak: domain terisolasi dilarang.";return}const p=x("SKL-NXA",r);c(!0),s.textContent="Menyimpan skill ke ujang_skills\u2026";const g=await h("ujang_skills",{method:"POST",prefer:"return=representation",body:{owner_id:l.ownerId,skill_code:p,name:r,category:n.value,version:"1.0.0",status:"ACTIVE",risk_level:f.value,description:u||null}});if(c(!1),!g.ok){s.textContent="Gagal membuat skill: "+(g.data?.message||g.status);return}await y("RUNTIME_CREATE_SKILL","Dashboard mendaftarkan skill "+p+" ("+r+")"),await v.loadLiveOps(!0),e?.loadRegistry?.(!0),m.close()}})}
async function submitDevGoal(info, payload) {
  try {
    const response = await fetch("/api/agent-runtime", {
      method: "POST",
      headers: { Authorization: "Bearer " + info.token, "Content-Type": "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({ action: "queue_dev_goal", ...payload })
    });
    const receipt = await response.json();
    if (w()?.token !== info.token) return { reason: "Sesi Owner berubah." };
    if (!response.ok || receipt?.ok !== true) return { reason: receipt?.reason || "Antrean belum terkonfirmasi." };
    if (typeof receipt.goal_id !== "string" || !J.test(receipt.goal_id) || receipt.goal_id !== receipt.devGoal?.id ||
        receipt.status !== receipt.devGoal?.status || !["QUEUED", "RUNNING", "READY_REVIEW", "MERGED", "COMPLETED", "FAILED"].includes(receipt.status)) {
      return { reason: "ID atau status goal belum terkonfirmasi." };
    }
    return receipt;
  } catch {
    return { reason: "Tanda terima goal belum terkonfirmasi." };
  }
}
function ne(trigger, initialGoal = "") {
  const goal = Object.assign(o("textarea"), { rows: 4, required: true, maxLength: 3500, value: initialGoal });
  const profile = o("select");
  for (const [label, value] of [["Python unittest", "python-test"], ["Node.js test", "node --test tests/*.test.mjs"]]) {
    const option = o("option", label);
    option.value = value;
    profile.append(option);
  }
  j(trigger, {
    id: "nxa-goal-dialog-title",
    title: "Antrekan NXA Dev Goal",
    submitLabel: "Masukkan ke antrean",
    firstFocus: goal,
    fields: [d("Target pengembangan", goal), d("Profil pengujian", profile)],
    onSubmit: async ({ info, msg, setBusy }) => {
      const value = goal.value.trim();
      if (!value || b.test(value)) {
        msg.textContent = value ? "Ditolak: domain terisolasi." : "Deskripsi dev goal wajib diisi.";
        return;
      }
      setBusy(true);
      msg.textContent = "Memeriksa tanda terima antrean…";
      const receipt = await submitDevGoal(info, { goal: value, checks: [profile.value] });
      setBusy(false);
      if (!receipt.ok) {
        msg.textContent = receipt.reason;
        return;
      }
      msg.textContent = (receipt.reused ? "Goal sudah tercatat" : "Goal masuk antrean") + " · " + receipt.status + " · " + receipt.goal_id;
      await v.loadLiveOps(true);
    }
  });
}
function se(t){const e=Object.assign(o("input"),{type:"text",required:!0,maxLength:120,placeholder:"Mis. NXA Security Regression & Deploy Guard"}),a=Object.assign(o("input"),{type:"text",maxLength:60,placeholder:"Opsional, mis. WF-NXA-SEC-GUARD"}),n=Object.assign(o("textarea"),{rows:3,required:!0,value:`scan_security_surface
run_regression_tests
report_audit_summary`});j(t,{id:"nxa-wf-dialog-title",title:"Buat Workflow Autonomous",submitLabel:"Simpan Workflow ACTIVE",firstFocus:e,fields:[d("Nama Workflow",e),d("Kode Workflow (WF-NXA-*)",a),d("Daftar Langkah (1 baris per langkah)",n)],onSubmit:async({info:f,dlg:i,msg:l,setBusy:m})=>{const s=e.value.trim(),c=a.value.trim(),r=c?c.toUpperCase().replace(/[^A-Z0-9_-]+/g,"-"):x("WF-NXA",s),u=n.value.split(`
`).map(g=>g.trim()).filter(Boolean).slice(0,12);if(!s||!u.length){l.textContent="Nama workflow dan minimal 1 langkah wajib diisi.";return}if(b.test(s+" "+r+" "+u.join(" "))){l.textContent="Ditolak: domain terisolasi dilarang.";return}m(!0),l.textContent="Menyimpan ke ujang_workflows\u2026";const p=await h("ujang_workflows",{method:"POST",prefer:"return=representation",body:{owner_id:f.ownerId,workflow_code:r,name:s,steps:u.map((g,_)=>({step:_+1,name:g})),status:"ACTIVE"}});if(m(!1),!p.ok){l.textContent="Gagal menyimpan workflow: "+(p.data?.message||p.status);return}await y("RUNTIME_CREATE_WORKFLOW","Workflow dibuat: "+r+" ("+s+")"),await v.loadLiveOps(!0),i.close()}})}async function P(t){const e=w();if(!e)return{ok:!1};t&&(t.disabled=!0);try{const a=await fetch(O+"/rest/v1/rpc/sync_nxa_products_to_agents",{method:"POST",headers:{apikey:D,Authorization:"Bearer "+e.token,"Content-Type":"application/json"},body:"{}"}),n=await a.json().catch(()=>null);return a.ok?(await v.loadLiveOps(!0),{ok:!0,data:n}):{ok:!1,data:n}}catch{return{ok:!1}}finally{t&&(t.disabled=!1)}}function oe(t,e=null,a=null){const n=Object.assign(o("input"),{type:"text",required:!0,maxLength:140,value:e?.product_name||e?.title||"",placeholder:"Mis. NXA Autonomous OS"}),f=Object.assign(o("input"),{type:"text",maxLength:220,value:e?.product_tagline||"",placeholder:"Mis. Asisten operasional & pemasaran otonom untuk bisnis"}),i=Object.assign(o("textarea"),{rows:2,maxLength:2e3,value:e?.description||"",placeholder:"Deskripsi lengkap produk yang ditawarkan"}),l=Object.assign(o("textarea"),{rows:3,maxLength:2500,value:e?.product_flow||"",placeholder:"Alur produk: 1) Input prospek -> 2) Analisis AI -> 3) Penawaran otomatis -> 4) Follow-up"}),m=Object.assign(o("textarea"),{rows:3,maxLength:2e3,value:e?.product_advantages||"",placeholder:"Kelebihan utama produk dibanding kompetitor"}),s=Object.assign(o("input"),{type:"text",maxLength:500,value:e?.target_audience||"",placeholder:"Mis. ISP, klinik, agensi B2B, UMKM berkembang"}),c=Object.assign(o("input"),{type:"text",maxLength:500,value:e?.pricing_summary||"",placeholder:"Mis. Paket Starter Rp 1.5jt/bln \xB7 Pro Rp 3.5jt/bln"}),r=Object.assign(o("input"),{type:"number",min:"0",value:String(Number(e?.selling_price_idr||0)||"")}),u=Object.assign(o("input"),{type:"text",maxLength:400,value:e?.cta_link||"",placeholder:"https://..."}),p=E([["ACTIVE","ACTIVE (Siap Dipasarkan)"],["PLANNED","PLANNED"],["ARCHIVED","ARCHIVED"]],!0);e?.status&&(p.value=e.status),j(t,{id:"nxa-product-dialog-title",title:e?"Edit Produk Penawaran":"Tambah Produk Penawaran NXA",submitLabel:"Simpan & Sinkronkan ke Agen/Skill",firstFocus:n,fields:[d("Nama Produk",n),d("Tagline / Positioning",f),d("Deskripsi Produk",i),d("Alur Produk (Workflow Penggunaan)",l),d("Kelebihan & Nilai Jual",m),d("Target Pasar",s),d("Skema Harga / Paket",c),d("Harga Dasar (IDR)",r),d("Link Demo / CTA",u),d("Status Produk",p)],onSubmit:async({info:g,dlg:_,msg:k,setBusy:A})=>{const S=n.value.trim(),R=f.value.trim(),U=i.value.trim(),M=l.value.trim(),G=m.value.trim(),B=s.value.trim(),X=c.value.trim(),W=u.value.trim();if(!S){k.textContent="Nama produk wajib diisi.";return}if(/(?:^|[^a-z0-9])(?:asnet|addr|kas_entries|hrd_settings|payslips?|employees|leave[\s._-]+requests|technician[\s._-]+assets|(?:pt[\s._-]+)?adi[\s._-]+sanggoro)(?=$|[^a-z0-9])/i.test([S,R,U,M,G,B,X,W].join(" "))){k.textContent="Ditolak: domain terisolasi dilarang.";return}A(!0),k.textContent="Menyimpan produk & menyinkronkan ke agen, tools & skill\u2026";const q={owner_id:g.ownerId,title:S,is_product_offer:!0,product_name:S,product_tagline:R||null,description:U||null,product_flow:M||null,product_advantages:G||null,target_audience:B||null,pricing_summary:X||null,selling_price_idr:Number(r.value||0)||0,cta_link:W||null,status:p.value},L=e?.id?await h("ujang_projects",{method:"PATCH",query:"id=eq."+encodeURIComponent(e.id)+"&owner_id=eq."+encodeURIComponent(g.ownerId),prefer:"return=representation",body:q}):await h("ujang_projects",{method:"POST",prefer:"return=representation",body:q});if(!L.ok){A(!1),k.textContent="Gagal menyimpan produk: "+(L.data?.message||L.status);return}await P(null),await y("RUNTIME_UPSERT_PRODUCT","Produk disimpan & disinkronkan: "+S),A(!1),a?.refresh?.(),_.close()}})}async function re(goal, button) {
  const info = w();
  if (!info || !goal?.id || goal.status !== "FAILED") return false;
  if (button) button.disabled = true;
  try {
    const receipt = await submitDevGoal(info, { retry_of: goal.id });
    if (!receipt.ok) return false;
    await v.loadLiveOps(true);
    return true;
  } finally {
    if (button) button.disabled = false;
  }
}
v=window.__nxaOps={SUPABASE_URL:O,SUPABASE_ANON:D,NXA_TABLES:N,sessionInfo:w,session:z,sbRest:h,auditNxa:y,getLiveOps:()=>I,setLiveOps:t=>{I=t},resetLiveOps:$,setOnUpdated:t=>{T=t},callOnUpdated:()=>T(),openConfirmDialog:ee,openFormDialog:j,openCreateAgentDialog:te,openCreateSkillDialog:ae,openCreateDevGoalDialog:ne,openCreateWorkflowDialog:se,openProductDialog:oe,syncProductsToAll:P,requeueDevGoal:re,mkBtn:C,fld:d,sel:E,goalSummary:Y,goalResultSummary:Z,makeCode:x}})();
