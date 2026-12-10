import { normalizeProviderError } from "./provider-error.js";

const API = "https://api.cloudflare.com/client/v4";

async function callCloudflare(fetchImpl, url, token) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = { message: "Cloudflare returned a non-JSON response" }; }
  return { response, data };
}

function diagnostic(providerStage, status, data) {
  return {
    stage: providerStage,
    ...normalizeProviderError("Cloudflare", status, data)
  };
}

/**
 * Read-only Cloudflare connection check. It never changes Workers or Cron.
 * Supports both user-scoped (cfut_*) and account-owned (cfat_*) tokens,
 * including legacy tokens by trying both documented verify endpoints.
 */
export async function diagnoseCloudflare({ fetchImpl = fetch, token, accountId }) {
  if (!token || !accountId) {
    return { ok: false, status: "MISSING_CONFIG", missing: [!token ? "CLOUDFLARE_API_TOKEN" : null, !accountId ? "CLOUDFLARE_ACCOUNT_ID" : null].filter(Boolean) };
  }
  if (!/^[a-f0-9]{32}$/i.test(String(accountId))) {
    return { ok: false, status: "INVALID_ACCOUNT_ID", reason: "CLOUDFLARE_ACCOUNT_ID must be a 32-character hexadecimal Account ID." };
  }

  const verifiers = [
    { type: "USER", url: `${API}/user/tokens/verify` },
    { type: "ACCOUNT", url: `${API}/accounts/${encodeURIComponent(accountId)}/tokens/verify` }
  ];
  let verified = null;
  const verificationErrors = [];
  for (const candidate of verifiers) {
    try {
      const { response, data } = await callCloudflare(fetchImpl, candidate.url, token);
      if (response.ok && data?.success === true && String(data?.result?.status || "").toLowerCase() === "active") {
        verified = candidate;
        break;
      }
      verificationErrors.push(diagnostic(`TOKEN_VERIFY_${candidate.type}`, response.status, data));
    } catch {
      verificationErrors.push({ stage: `TOKEN_VERIFY_${candidate.type}`, status: "NETWORK_ERROR", message: "Could not reach Cloudflare token verification endpoint." });
    }
  }

  if (!verified) {
    const last = verificationErrors[verificationErrors.length - 1];
    return {
      ok: false,
      status: "TOKEN_NOT_VERIFIED",
      reason: "Cloudflare token could not be verified as active using either supported token verification endpoint.",
      diagnostics: verificationErrors.slice(0, 2)
    };
  }

  try {
    const { response, data } = await callCloudflare(
      fetchImpl,
      `${API}/accounts/${encodeURIComponent(accountId)}/workers/scripts`,
      token
    );
    if (!response.ok || data?.success !== true) {
      const detail = diagnostic("WORKERS_SCRIPTS_LIST", response.status, data);
      return {
        ok: false,
        status: response.status === 403 ? "WORKERS_PERMISSION_DENIED" : response.status === 404 ? "ACCOUNT_OR_ENDPOINT_NOT_FOUND" : "WORKERS_API_FAILED",
        token: { type: verified.type, status: "ACTIVE" },
        diagnostics: [detail],
        required_permission: "Workers Scripts Read (Account scope) for listing Workers; Workers Scripts Edit only if deploying/updating scripts."
      };
    }
    const workers = Array.isArray(data.result) ? data.result : [];
    return {
      ok: true,
      status: "VERIFIED",
      token: { type: verified.type, status: "ACTIVE" },
      account: { status: "ACCESSIBLE" },
      workers: { status: "ACCESSIBLE", count: workers.length, items: workers.slice(0, 50).map(w => ({ id: String(w.id || ""), modified_on: w.modified_on || null })) },
      permissions: { listing: "PASS", required_for_listing: "Workers Scripts Read", writes_enabled: false },
      cron: { enabled: false, changed: false }
    };
  } catch {
    return {
      ok: false,
      status: "CLOUDFLARE_NETWORK_ERROR",
      token: { type: verified.type, status: "ACTIVE" },
      reason: "Token is active, but the Workers Scripts endpoint could not be reached."
    };
  }
}
