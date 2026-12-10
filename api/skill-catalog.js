import { applyStrictCors, verifyOwnerSession } from "./_security.js";

export function analyzeSkillCatalog(skills) {
  if (!Array.isArray(skills)) throw new Error("SKILL_CATALOG_INVALID");
  const counts = new Map();
  for (const skill of skills) {
    const code = String(skill.skill_code || "").trim();
    if (code) counts.set(code, (counts.get(code) || 0) + 1);
  }
  const distinctCodes = [...counts.keys()];
  const duplicateCodes = [...counts.entries()].filter(([, count]) => count > 1).map(([code, count]) => ({ code, rows: count }));
  const isPresent = value => typeof value === "string" && value.trim().length > 0;
  const issues = skills.map(skill => {
    const reasons = [];
    if (!isPresent(skill.skill_code)) reasons.push("SKILL_CODE_MISSING");
    if (counts.get(String(skill.skill_code || "").trim()) > 1) reasons.push("DUPLICATE_SKILL_CODE");
    if (!isPresent(skill.provenance)) reasons.push("PROVENANCE_MISSING");
    if (!isPresent(skill.evidence)) reasons.push("EVIDENCE_MISSING");
    if (!isPresent(skill.permission_scope)) reasons.push("PERMISSION_SCOPE_MISSING");
    if (!Array.isArray(skill.test_cases) || skill.test_cases.length === 0) reasons.push("TEST_CASES_MISSING");
    if (!Array.isArray(skill.dependencies)) reasons.push("DEPENDENCIES_INVALID");
    return {
      skill_code: skill.skill_code,
      status: skill.status,
      eligible: String(skill.status || "").toUpperCase() === "ACTIVE" && reasons.length === 0,
      reasons
    };
  });
  const v2Codes = distinctCodes.filter(code => /^SK-V2-/.test(code));
  const v2RangeCodes = v2Codes.filter(code => /^SK-V2-0(?:0[1-9]|1[0-9])$/.test(code));
  return {
    total_rows: skills.length,
    distinct_skill_codes: distinctCodes.length,
    duplicate_code_count: duplicateCodes.length,
    duplicate_row_count: skills.length - distinctCodes.length,
    active_rows: skills.filter(skill => String(skill.status || "").toUpperCase() === "ACTIVE").length,
    v2_rows: skills.filter(skill => /^SK-V2-/.test(String(skill.skill_code || ""))).length,
    v2_distinct_codes: v2Codes.length,
    v2_001_019_distinct_codes: v2RangeCodes.length,
    missing_evidence: issues.filter(item => item.reasons.includes("EVIDENCE_MISSING")).length,
    missing_provenance: issues.filter(item => item.reasons.includes("PROVENANCE_MISSING")).length,
    missing_permission_scope: issues.filter(item => item.reasons.includes("PERMISSION_SCOPE_MISSING")).length,
    missing_test_cases: issues.filter(item => item.reasons.includes("TEST_CASES_MISSING")).length,
    invalid_dependencies: issues.filter(item => item.reasons.includes("DEPENDENCIES_INVALID")).length,
    activation_eligible: issues.filter(item => item.eligible).length,
    unverified: issues.filter(item => !item.eligible).length,
    duplicate_codes: duplicateCodes,
    issues: issues.filter(item => item.reasons.length > 0).slice(0, 100)
  };
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, "GET, OPTIONS");
  if (!cors.ok) return res.status(403).json({ ok: false, status: "CORS_FORBIDDEN" });
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") return res.status(405).json({ ok: false, status: "METHOD_NOT_ALLOWED" });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;

  try {
    const response = await fetch(
      `${sbUrl}/rest/v1/ujang_skills?select=skill_code,name,category,version,status,risk_level,quality_score,provenance,dependencies,permission_scope,test_cases,evidence&owner_id=eq.${encodeURIComponent(user.id)}&limit=1000`,
      { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!response.ok) return res.status(503).json({ ok: false, status: "SKILL_CATALOG_LOOKUP_FAILED" });
    const rows = await response.json().catch(() => null);
    if (!Array.isArray(rows)) return res.status(502).json({ ok: false, status: "SKILL_CATALOG_UNCONFIRMED" });
    return res.status(200).json({
      ok: true, status: "READ_ONLY_INVENTORY",
      module_registry: { status: "STATIC_UI_ONLY", database_registry: false },
      skills: analyzeSkillCatalog(rows)
    });
  } catch {
    return res.status(503).json({ ok: false, status: "SKILL_CATALOG_LOOKUP_FAILED" });
  }
}
