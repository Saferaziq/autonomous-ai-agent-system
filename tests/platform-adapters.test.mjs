import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/platform-adapters.js";

const ownerId = "fa2c2a90-46b7-4633-bd89-6571aa6f9e37";
const accountId = "0123456789abcdef0123456789abcdef";
const expectedUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/workers`;

function response(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => status === 204 ? "" : JSON.stringify(data)
  };
}

function makeRes() {
  return {
    code: 0,
    body: null,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; }
  };
}

test("Cloudflare adapter lists workers on the current endpoint and reports safe diagnostics", async () => {
  const envKeys = [
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "UJANG_OWNER_USER_ID", "UJANG_OWNER_EMAIL",
    "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"
  ];
  const previousEnv = new Map(envKeys.map(key => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  const requests = [];
  let cloudflareStatus = 200;
  let cloudflareBody = {
    success: true,
    result: [
      { id: "worker-id-ujang-1", name: "autonomous-ai-agent-system", modified_on: "2026-12-13T00:00:00Z" },
      { id: "worker-id-other-1", name: "unrelated-worker", modified_on: "2026-12-12T00:00:00Z" }
    ]
  };

  Object.assign(process.env, {
    SUPABASE_URL: "https://lhqinxxgwsrduzdcxpox.supabase.co",
    SUPABASE_ANON_KEY: "fixture-anon",
    UJANG_OWNER_USER_ID: ownerId,
    UJANG_OWNER_EMAIL: "dinamis.id.shop@gmail.com",
    CLOUDFLARE_API_TOKEN: "fixture-cloudflare-token",
    CLOUDFLARE_ACCOUNT_ID: accountId
  });

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, init });
    if (url.endsWith("/auth/v1/user")) {
      return response(200, { id: ownerId, email: "dinamis.id.shop@gmail.com" });
    }
    if (url.includes("/rest/v1/ujang_settings?")) {
      return response(200, [{ owner_id: ownerId, emergency_stopped: false }]);
    }
    if (url.includes("/rest/v1/ujang_connector_runtime_controls?")) {
      return response(200, [{ owner_id: ownerId, master_stop: false }]);
    }
    if (url === expectedUrl && init.method !== "POST") {
      return response(cloudflareStatus, cloudflareBody);
    }
    if (url.endsWith("/rest/v1/ujang_audit_logs")) return response(204, null);
    return response(404, { message: "Unexpected fixture request" });
  };

  const invoke = async () => {
    const res = makeRes();
    await handler({
      method: "POST",
      headers: {
        origin: "https://autonomous-ai-agent-system.vercel.app",
        authorization: "Bearer fixture-owner-session"
      },
      body: { action: "cloudflare_list_workers" }
    }, res);
    return res;
  };

  try {
    const ok = await invoke();
    assert.equal(ok.code, 200);
    assert.equal(ok.body.status, "VERIFIED");
    assert.deepEqual(ok.body.workers.map(worker => worker.id), ["autonomous-ai-agent-system"]);
    assert.equal(ok.body.workers[0].worker_id, "worker-id-ujang-1");
    const cfRequest = requests.find(item => item.url.startsWith("https://api.cloudflare.com/"));
    assert.equal(cfRequest.url, expectedUrl);
    assert.equal(cfRequest.init.headers.Authorization, "Bearer fixture-cloudflare-token");
    assert.equal(requests.some(item => item.url.includes("/workers/scripts")), false);

    cloudflareStatus = 400;
    cloudflareBody = {
      success: false,
      errors: [{ code: 10000, message: "Invalid account identifier" }],
      result: { secret: "must-not-leak" }
    };
    const failed = await invoke();
    assert.equal(failed.code, 400);
    assert.equal(failed.body.provider_diagnostic.errors[0].code, "10000");
    assert.equal(failed.body.provider_diagnostic.errors[0].message, "Invalid account identifier");
    assert.equal(JSON.stringify(failed.body).includes("must-not-leak"), false);
    assert.equal(JSON.stringify(failed.body).includes("fixture-cloudflare-token"), false);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
