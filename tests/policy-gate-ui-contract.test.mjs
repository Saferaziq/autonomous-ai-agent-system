import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = [
  "../ujang.html",
  "../public/ujang.html"
].map(path => readFileSync(new URL(path, import.meta.url), "utf8"));

test("both UJANG dashboards call backend Policy Gate for every tool", () => {
  for (const source of files) {
    assert.match(source, /Server-side policy is mandatory for every tool/);
    assert.match(source, /fetch\('\/api\/policy-gate'/);
    assert.doesNotMatch(source, /if\s*\(pol\.requireApproval\)\s*\{/);
  }
});

test("both dashboards route tools to a real database agent and return approval IDs", () => {
  for (const source of files) {
    assert.match(source, /function policyDivisionForTool\(tool\)/);
    assert.match(source, /function findPolicyAgent\(division\)/);
    assert.match(source, /agent_id: agentId/);
    assert.match(source, /payload_hash: gData\.payload_hash/);
    assert.match(source, /createdApprovalId = approvalRow\?\.id/);
  }
});
