const PLACEHOLDER_PATTERNS = [
  /^worker:\/\//i, /^mock:/i, /^placeholder/i, /^simulated:/i, /^data:/i,
  /^javascript:/i, /^file:/i
];

export function validateEvidence({ evidenceUrl, executorId, verifierId, qaStatus, verifiedAt } = {}) {
  const reasons = [];
  let parsed;
  try { parsed = new URL(String(evidenceUrl || "")); } catch { reasons.push("EVIDENCE_URL_INVALID"); }
  if (parsed && parsed.protocol !== "https:") reasons.push("EVIDENCE_HTTPS_REQUIRED");
  if (parsed && (parsed.username || parsed.password)) reasons.push("EVIDENCE_CREDENTIALS_FORBIDDEN");
  if (PLACEHOLDER_PATTERNS.some(pattern => pattern.test(String(evidenceUrl || "").trim()))) {
    reasons.push("EVIDENCE_PLACEHOLDER_FORBIDDEN");
  }
  if (!executorId || !verifierId || String(executorId) === String(verifierId)) {
    reasons.push("INDEPENDENT_VERIFIER_REQUIRED");
  }
  if (String(qaStatus || "").toUpperCase() !== "PASSED") reasons.push("QA_NOT_PASSED");
  const timestamp = new Date(verifiedAt || "").getTime();
  if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > Date.now() + 60_000) {
    reasons.push("VERIFICATION_TIMESTAMP_INVALID");
  }
  return { valid: reasons.length === 0, status: reasons.length === 0 ? "VERIFIED" : "UNVERIFIED", reasons };
}
