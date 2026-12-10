import test from "node:test";
import assert from "node:assert/strict";
import { diagnoseCloudflare } from "../api/cloudflare-diagnostics.js";

function reply(status, data) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data) };
}

test("Cloudflare diagnostics verify user token then list Workers read-only", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.endsWith("/user/tokens/verify")) return reply(200, { success: true, result: { status: "active" } });
    if (url.endsWith("/workers/scripts")) return reply(200, { success: true, result: [{ id: "ujang-worker" }] });
    throw new Error("unexpected URL");
  };
  const result = await diagnoseCloudflare({ fetchImpl, token: "test-token", accountId: "a".repeat(32) });
  assert.equal(result.status, "VERIFIED");
  assert.equal(result.token.type, "USER");
  assert.equal(result.workers.count, 1);
  assert.equal(result.cron.changed, false);
  assert.equal(calls.length, 2);
});

test("Cloudflare diagnostics fall back to account-owned token verification", async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith("/user/tokens/verify")) return reply(401, { success: false, errors: [{ code: 1000, message: "Invalid user token" }] });
    if (url.includes("/accounts/") && url.endsWith("/tokens/verify")) return reply(200, { success: true, result: { status: "active" } });
    if (url.endsWith("/workers/scripts")) return reply(200, { success: true, result: [] });
    throw new Error("unexpected URL");
  };
  const result = await diagnoseCloudflare({ fetchImpl, token: "account-token", accountId: "b".repeat(32) });
  assert.equal(result.status, "VERIFIED");
  assert.equal(result.token.type, "ACCOUNT");
});

test("Cloudflare diagnostics distinguish missing Workers Scripts permission", async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith("/user/tokens/verify")) return reply(200, { success: true, result: { status: "active" } });
    if (url.endsWith("/workers/scripts")) return reply(403, { success: false, errors: [{ code: 10000, message: "Requires Workers Scripts Read permission" }] });
    throw new Error("unexpected URL");
  };
  const result = await diagnoseCloudflare({ fetchImpl, token: "test-token", accountId: "c".repeat(32) });
  assert.equal(result.status, "WORKERS_PERMISSION_DENIED");
  assert.equal(result.required_permission, "Workers Scripts Read (Account scope) for listing Workers; Workers Scripts Edit only if deploying/updating scripts.");
  assert.equal(JSON.stringify(result).includes("test-token"), false);
});

test("Cloudflare diagnostics reject malformed Account IDs before network calls", async () => {
  let called = false;
  const result = await diagnoseCloudflare({ fetchImpl: async () => { called = true; }, token: "test-token", accountId: "bad" });
  assert.equal(result.status, "INVALID_ACCOUNT_ID");
  assert.equal(called, false);
});
