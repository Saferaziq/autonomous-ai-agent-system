const DIVISION_TOOLS = Object.freeze({
  SALES_CRM: new Set(["web_search","browse_url","crm_action","gmail_list","gmail_read","gmail_draft","drive_search","drive_create","drive_read","supabase_query","handoff_task","update_task","save_memory","create_task","request_approval"]),
  DEVELOPER: new Set(["github_action","supabase_query","supabase_admin","manage_skill","create_repo","upsert_file","webhook_call","web_search","browse_url","drive_search","drive_create","drive_read","run_js_sandbox","handoff_task","update_task","save_memory","create_task","request_approval"]),
  FINANCE: new Set(["crm_action","drive_search","drive_create","drive_read","gmail_list","gmail_read","supabase_query","handoff_task","update_task","save_memory","create_task","request_approval"]),
  SECURITY_QA: new Set(["supabase_query","device_diagnostic","read_screen","read_notifications","take_screenshot","list_installed_apps","open_app","click_text","input_text","scroll_screen","press_back","web_search","browse_url","handoff_task","update_task","save_memory","create_task","request_approval"]),
  RESEARCH_CORE: new Set(["web_search","browse_url","gmail_list","gmail_read","drive_search","drive_read","save_memory","supabase_query","handoff_task","update_task","create_task","request_approval"])
});

const READ_ONLY_TOOLS = new Set([
  "web_search","browse_url","gmail_list","gmail_read","drive_search","drive_read",
  "supabase_query","device_diagnostic","read_screen","read_notifications","take_screenshot","list_installed_apps","request_approval"
]);
const HIGH_RISK_TOOLS = new Set([
  "gmail_draft","webhook_call","run_js_sandbox","click_text","input_text","open_app","scroll_screen","press_back",
  "create_repo","upsert_file","drive_create","crm_action","github_action","manage_skill",
  "update_task","save_memory","handoff_task","create_task"
]);
const CRITICAL_TOOLS = new Set([
  "create_agent","run_migration","delete_email","transfer_ownership","modify_owner_identity",
  "delete_record","delete_task","execute_sql","run_shell","deploy_production","toggle_master_stop","supabase_admin"
]);
const FORBIDDEN_PATTERNS = [
  /ujang_owner_identity/i,
  /transfer.*owner/i,
  /change.*owner_id/i,
  /grant.*owner/i,
  /escalat.*privilege/i,
  /\b(kas_entries|kas_settings|hrd_settings|employees|payslips|leave_requests|technician_assets)\b/i
];

export function normalizeDivision(rawDivision) {
  const raw = String(rawDivision || "").trim().toUpperCase();
  if (["MASTER","UJANG MASTER","UJANG_MASTER","OWNER","ALL"].includes(raw)) return "MASTER";
  if (["SALES_CRM","DEVELOPER","FINANCE","SECURITY_QA","RESEARCH_CORE"].includes(raw)) return raw;
  if (raw.includes("SALES") || raw.includes("MARKETING") || raw.includes("CRM") || /BRAND|KONTEN|SEO|CAMPAIGN|ONBOARDING|RETENSI|PROSPEK|PIPELINE|NEGOSIASI|STRATEGI|OPERASIONAL NEXAFLOW/.test(raw)) return "SALES_CRM";
  if (raw.includes("DEV") || raw.includes("TECH") || raw.includes("INFRA") || /ARSITEKTUR|CODING|DEBUGGING|BUILD|VPS|CLOUD|DEPLOYMENT|BACKUP|TASK MANAGER|DELEGATOR|TIMELINE|MILESTONE/.test(raw)) return "DEVELOPER";
  if (raw.includes("FIN") || raw.includes("KEUANGAN") || /BIAYA|PAJAK|MARGIN|CASH FLOW|KALKULASI/.test(raw)) return "FINANCE";
  if (raw.includes("SEC") || raw.includes("QA") || raw.includes("AUDIT") || /ACCESSIBILITY|DEVICE DIAGNOSTIC|INCIDENT RESPONSE|TESTING|AUDIT IZIN/.test(raw)) return "SECURITY_QA";
  if (raw.includes("RES") || raw.includes("RISET") || /DUE DILIGENCE|VERIFIKASI SUMBER|AI PROVIDER/.test(raw)) return "RESEARCH_CORE";
  return null;
}

export function classifyRisk(action) {
  const name = String(action || "").trim();
  if (!name || !/^[a-z][a-z0-9_]{1,63}$/.test(name)) {
    return { risk: "CRITICAL", requireApproval: true, known: false };
  }
  if (CRITICAL_TOOLS.has(name)) return { risk: "CRITICAL", requireApproval: true, known: true };
  if (HIGH_RISK_TOOLS.has(name)) return { risk: "HIGH", requireApproval: true, known: true };
  if (READ_ONLY_TOOLS.has(name)) return { risk: "LOW", requireApproval: false, known: true };
  // Unknown capabilities must never inherit the LOW-risk default.
  return { risk: "CRITICAL", requireApproval: true, known: false };
}

export function evaluatePolicy({ action, args = {}, division = "MASTER" } = {}) {
  const normalizedDivision = normalizeDivision(division);
  if (!normalizedDivision) {
    return { allowed: false, status: "DIVISION_UNKNOWN", reason: "Divisi agen tidak dikenal; kebijakan menolak secara default." };
  }
  if (!action || typeof action !== "string" || !/^[a-z][a-z0-9_]{1,63}$/.test(action.trim())) {
    return { allowed: false, status: "ACTION_INVALID", reason: "Nama tool/action tidak valid." };
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { allowed: false, status: "ARGS_INVALID", reason: "args harus berupa object JSON." };
  }

  const payload = JSON.stringify({ action, args });
  if (FORBIDDEN_PATTERNS.some(pattern => pattern.test(payload))) {
    return { allowed: false, status: "SECURITY_INCIDENT", reason: "Aksi menyentuh batas isolasi HRD/KAS atau kontrol kepemilikan yang dilindungi." };
  }

  const risk = classifyRisk(action);
  if (!risk.known) {
    return { allowed: false, status: "TOOL_NOT_REGISTERED", risk: "CRITICAL", requireApproval: true, reason: "Tool tidak terdaftar; eksekusi ditolak secara fail-closed." };
  }
  if (normalizedDivision !== "MASTER" && !DIVISION_TOOLS[normalizedDivision].has(action)) {
    return { allowed: false, status: "DIVISION_FORBIDDEN", division: normalizedDivision, risk: risk.risk, requireApproval: risk.requireApproval, reason: `Divisi ${normalizedDivision} tidak memiliki izin menjalankan ${action}.` };
  }
  return {
    allowed: true,
    status: risk.requireApproval ? "WAITING_APPROVAL" : "POLICY_ALLOWED",
    division: normalizedDivision,
    risk: risk.risk,
    requireApproval: risk.requireApproval
  };
}

export function applyOwnerPolicyRules(policy, rules, requesterRole = "OWNER", action = "*") {
  if (!policy || policy.allowed !== true || !Array.isArray(rules)) {
    return { allowed: false, status: "POLICY_STATE_UNKNOWN", reason: "Owner policy rules are unavailable or invalid." };
  }
  const matching = rules.filter(rule => rule && rule.active === true && (rule.target_tool === "*" || rule.target_tool === action));
  for (const rule of matching) {
    const roles = Array.isArray(rule.allowed_roles) ? rule.allowed_roles.map(value => String(value).toUpperCase()) : [];
    if (roles.length && !roles.includes(String(requesterRole).toUpperCase()) && !roles.includes("MASTER")) {
      return { allowed: false, status: "POLICY_ROLE_FORBIDDEN", reason: `Rule ${rule.rule_code || "OWNER_POLICY"} does not allow requester role.` };
    }
  }
  const rank = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
  let risk = policy.risk || "CRITICAL";
  let requireApproval = policy.requireApproval === true;
  for (const rule of matching) {
    const level = String(rule.risk_level || "CRITICAL").toUpperCase();
    if (rank[level] === undefined) {
      return { allowed: false, status: "POLICY_STATE_INVALID", reason: "Owner policy contains an invalid risk level." };
    }
    if (rank[level] > rank[risk]) risk = level;
    if (rule.require_approval === true) requireApproval = true;
  }
  return { ...policy, risk, requireApproval, status: requireApproval ? "WAITING_APPROVAL" : "POLICY_ALLOWED" };
}
