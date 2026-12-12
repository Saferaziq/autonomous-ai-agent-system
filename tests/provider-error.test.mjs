import test from "node:test";
import assert from "node:assert/strict";
import { normalizeProviderError } from "../lib/ujang/provider-error.js";

test("Cloudflare diagnostics preserve API error codes and messages without raw payloads", () => {
  const result = normalizeProviderError("Cloudflare", 400, {
    success: false,
    errors: [{ code: 10000, message: "Invalid account identifier" }],
    messages: [{ message: "Request validation failed" }],
    result: { secret: "must-not-leak" }
  });
  assert.equal(result.provider, "Cloudflare");
  assert.equal(result.http_status, 400);
  assert.equal(result.errors[0].code, "10000");
  assert.equal(result.errors[0].message, "Invalid account identifier");
  assert.equal(JSON.stringify(result).includes("must-not-leak"), false);
});

test("Supabase Management API diagnostics classify permission errors safely", () => {
  const result = normalizeProviderError("Supabase Management API", 403, {
    code: "insufficient_privileges",
    message: "Your account does not have the necessary privileges",
    details: "Organization role is insufficient",
    hint: "Ask an organization administrator"
  });
  assert.equal(result.http_status, 403);
  assert.equal(result.code, "insufficient_privileges");
  assert.match(result.message, /necessary privileges/);
  assert.match(result.hint, /administrator/);
});

test("provider diagnostic text is bounded and normalized", () => {
  const result = normalizeProviderError("Cloudflare", 400, {
    errors: [{ message: "bad\nrequest\t".repeat(1000) }]
  });
  assert.ok(result.errors[0].message.length <= 240);
  assert.equal(/[\r\n\t]/.test(result.errors[0].message), false);
});
