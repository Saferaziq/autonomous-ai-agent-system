import test from "node:test";
import assert from "node:assert/strict";
import { validateEvidence } from "../api/evidence-verifier.js";

test("valid HTTPS evidence requires independent QA and a timestamp", () => {
  const result = validateEvidence({
    evidenceUrl: "https://github.com/example/repo/actions/runs/123",
    executorId: "agent-1", verifierId: "qa-agent-2", qaStatus: "PASSED",
    verifiedAt: new Date().toISOString()
  });
  assert.equal(result.valid, true);
  assert.equal(result.status, "VERIFIED");
});

test("placeholder evidence and same executor/verifier are rejected", () => {
  const result = validateEvidence({
    evidenceUrl: "worker://task/123", executorId: "agent-1", verifierId: "agent-1",
    qaStatus: "PASSED", verifiedAt: new Date().toISOString()
  });
  assert.equal(result.valid, false);
  assert.ok(result.reasons.includes("EVIDENCE_PLACEHOLDER_FORBIDDEN"));
  assert.ok(result.reasons.includes("INDEPENDENT_VERIFIER_REQUIRED"));
});

test("failed QA, non-HTTPS and invalid timestamps remain UNVERIFIED", () => {
  const result = validateEvidence({
    evidenceUrl: "http://localhost/test", executorId: "agent-1", verifierId: "qa-2",
    qaStatus: "FAILED", verifiedAt: "not-a-date"
  });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasons.includes("EVIDENCE_HTTPS_REQUIRED"));
  assert.ok(result.reasons.includes("QA_NOT_PASSED"));
  assert.ok(result.reasons.includes("VERIFICATION_TIMESTAMP_INVALID"));
});
