const VERCEL_ORIGIN = "https://autonomous-ai-agent-system.vercel.app";
const MAX_TASK_ATTEMPTS = 3;
const ALLOWED_TABLES = new Set([
  "ujang_settings",
  "ujang_connector_runtime_controls",
  "ujang_tasks",
  "ujang_agents",
  "ujang_audit_logs",
  "ujang_worker_heartbeats"
]);

function table(env, name) {
  if (!ALLOWED_TABLES.has(name)) throw new Error("TABLE_NOT_ALLOWED");
  return `${env.SUPABASE_URL}/rest/v1/${name}`;
}

function headers(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
    ...extra
  };
}

async function db(env, name, query, options = {}) {
  const response = await fetch(`${table(env, name)}?${query}`, {
    method: options.method || "GET",
    headers: headers(env, options.headers || {}),
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) throw new Error(`SUPABASE_${response.status}: ${typeof data === "string" ? data : JSON.stringify(data)}`);
  return data;
}

async function writeHeartbeat(env, status) {
  try {
    await db(env, "ujang_worker_heartbeats", "", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: {
        owner_id: env.UJANG_OWNER_USER_ID,
        worker_name: "cloudflare-ujang-worker",
        status,
        active_tasks: 0,
        last_heartbeat: new Date().toISOString()
      }
    });
  } catch (error) {
    console.error("HEARTBEAT_WRITE_FAILED", error.message);
  }
}

async function checkSafety(env) {
  const owner = encodeURIComponent(env.UJANG_OWNER_USER_ID);
  const [settingsRows, controlRows, agents] = await Promise.all([
    db(env, "ujang_settings", `select=emergency_stopped,monthly_budget_usd&owner_id=eq.${owner}&limit=1`),
    db(env, "ujang_connector_runtime_controls", `select=master_stop,stop_reason&owner_id=eq.${owner}&limit=1`),
    db(env, "ujang_agents", `select=spent_usd&owner_id=eq.${owner}`)
  ]);
  const settings = settingsRows?.[0];
  const controls = controlRows?.[0];
  if (!settings || settings.emergency_stopped !== false) throw new Error("EMERGENCY_STOP_OR_SETTINGS_UNKNOWN");
  if (!controls || controls.master_stop !== false) throw new Error("MASTER_STOP_OR_CONTROLS_UNKNOWN");
  if (!Array.isArray(agents)) throw new Error("AGENT_BUDGET_STATE_UNKNOWN");
  const spent = agents.reduce((sum, row) => sum + Number(row.spent_usd || 0), 0);
  const budget = Number(settings.monthly_budget_usd);
  if (!Number.isFinite(budget) || budget <= 0 || !Number.isFinite(spent) || spent < 0) {
    throw new Error("BUDGET_STATE_INVALID");
  }
  if (spent >= budget) throw new Error("MONTHLY_BUDGET_LIMIT_REACHED");
}

async function generateText(env, prompt) {
  if (env.GEMINI_API_KEY) {
    const model = env.GEMINI_MODEL || "gemini-2.5-flash";
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 1024, temperature: 0.35 }
        })
      }
    );
    const data = await response.json().catch(() => ({}));
    const text = (data?.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("\n").trim();
    if (response.ok && text.length >= 20) return { text, provider: "gemini", model };
    console.error("GEMINI_FAILED", response.status, data?.error?.message || "empty response");
  }

  if (env.GROQ_API_KEY) {
    const model = env.GROQ_MODEL || "llama-3.3-70b-versatile";
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 1024,
        temperature: 0.35
      })
    });
    const data = await response.json().catch(() => ({}));
    const text = String(data?.choices?.[0]?.message?.content || "").trim();
    if (response.ok && text.length >= 20) return { text, provider: "groq", model };
    throw new Error(`GROQ_FAILED_${response.status}: ${data?.error?.message || "empty response"}`);
  }
  throw new Error("NO_AI_PROVIDER_CONFIGURED_OR_PROVIDER_FAILED");
}

async function dependenciesVerified(env, owner, dependencies) {
  if (dependencies == null) return true;
  if (!Array.isArray(dependencies)) return false;
  if (dependencies.length === 0) return true;
  const ids = [...new Set(dependencies.map(value => String(value || "").trim()))];
  if (ids.length !== dependencies.length || ids.some(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
    return false;
  }
  const rows = await db(
    env,
    "ujang_tasks",
    `select=id,status,qa_status&owner_id=eq.${owner}&id=in.(${ids.join(",")})`
  );
  if (!Array.isArray(rows) || rows.length !== ids.length) return false;
  const byId = new Map(rows.map(row => [row.id, row]));
  return ids.every(id => {
    const row = byId.get(id);
    return row && row.status === "VERIFIED" && ["PASSED","VERIFIED"].includes(String(row.qa_status || "").toUpperCase());
  });
}

async function executeOneTask(env) {
  const owner = encodeURIComponent(env.UJANG_OWNER_USER_ID);
  const tasks = await db(
    env,
    "ujang_tasks",
    `select=id,title,objective,owner_id,status,locked_by,lease_expires_at,retry_count,dependencies&owner_id=eq.${owner}&status=eq.IN%20PROGRESS&and=(retry_count.lt.${MAX_TASK_ATTEMPTS},or(locked_by.is.null,lease_expires_at.lt.${encodeURIComponent(new Date().toISOString())}))&order=created_at.asc&limit=10`
  );
  if (!Array.isArray(tasks) || tasks.length === 0) {
    await writeHeartbeat(env, "IDLE");
    return;
  }

  let task = null;
  for (const candidate of tasks) {
    let ready = false;
    try {
      ready = await dependenciesVerified(env, owner, candidate.dependencies);
    } catch (error) {
      console.error("TASK_DEPENDENCY_CHECK_FAILED", candidate.id, error.message);
      continue;
    }
    if (ready) { task = candidate; break; }
    console.log("TASK_BLOCKED_BY_DEPENDENCIES", candidate.id);
  }
  if (!task) {
    await writeHeartbeat(env, "BLOCKED_DEPENDENCY");
    return;
  }
  const executionId = `cf_${crypto.randomUUID()}`;
  const retryCount = Number.isInteger(Number(task.retry_count)) ? Number(task.retry_count) : 0;
  if (retryCount >= MAX_TASK_ATTEMPTS) return;
  const retryGuard = retryCount === 0 ? "or(retry_count.is.null,retry_count.eq.0)" : `retry_count.eq.${retryCount}`;
  const claimed = await db(
    env,
    "ujang_tasks",
    `id=eq.${encodeURIComponent(task.id)}&owner_id=eq.${owner}&status=eq.IN%20PROGRESS&and=(${retryGuard},or(locked_by.is.null,lease_expires_at.lt.${encodeURIComponent(new Date().toISOString())}))&select=id`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: {
        locked_by: "CLOUDFLARE_AUTONOMOUS_EXECUTOR",
        execution_id: executionId,
        started_at: new Date().toISOString(),
        lease_expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString()
      }
    }
  );
  if (!Array.isArray(claimed) || claimed.length !== 1) {
    await writeHeartbeat(env, "IDLE");
    return;
  }

  try {
    const prompt = [
      "Anda adalah asisten eksekusi UJANG. Berikan hasil kerja teknis yang jujur dan dapat diperiksa.",
      "Jangan mengaku telah mengakses sistem eksternal, mengubah file, atau menyelesaikan tindakan yang tidak benar-benar dilakukan.",
      "Jangan pernah menyatakan VERIFIED. Hasil harus menandai keterbatasan dan langkah verifikasi nyata.",
      `Judul: ${task.title}`,
      `Objektif: ${task.objective || task.title}`
    ].join("\n");
    const result = await generateText(env, prompt);
    const saved = await db(
      env,
      "ujang_tasks",
      `id=eq.${encodeURIComponent(task.id)}&owner_id=eq.${owner}&status=eq.IN%20PROGRESS&locked_by=eq.CLOUDFLARE_AUTONOMOUS_EXECUTOR&execution_id=eq.${encodeURIComponent(executionId)}&select=id`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: {
          status: "UNVERIFIED",
          qa_status: "UNVERIFIED",
          evidence_url: null,
          verification_note: "AI_DRAFT_ONLY: Worker hanya menghasilkan teks; tidak ada aksi eksternal atau perubahan sistem yang dieksekusi. Perlu eksekusi dan QA terpisah.",
          result_summary: `AI draft only (${result.provider}/${result.model}); no external action executed.`,
          result: {
            execution_id: executionId,
            provider: result.provider,
            model: result.model,
            output: result.text,
            generated_at: new Date().toISOString()
          },
          completed_at: null,
          locked_by: null,
          lease_expires_at: null
        }
      }
    );
    if (!Array.isArray(saved) || saved.length !== 1) {
      // A newer execution owns the task, or the task state changed. This worker is stale.
      console.log("STALE_EXECUTION_RESULT_DISCARDED", task.id, executionId);
      await writeHeartbeat(env, "IDLE");
      return;
    }
    await writeHeartbeat(env, "IDLE");
    console.log("TASK_AI_DRAFT_SAVED_UNVERIFIED", task.id, executionId, result.provider);
  } catch (error) {
    try {
      const nextRetryCount = retryCount + 1;
      const retryScheduled = nextRetryCount < MAX_TASK_ATTEMPTS;
      const failed = await db(
        env,
        "ujang_tasks",
        `id=eq.${encodeURIComponent(task.id)}&owner_id=eq.${owner}&status=eq.IN%20PROGRESS&locked_by=eq.CLOUDFLARE_AUTONOMOUS_EXECUTOR&execution_id=eq.${encodeURIComponent(executionId)}&select=id`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: {
            status: retryScheduled ? "IN PROGRESS" : "FAILED",
            retry_count: nextRetryCount,
            qa_status: "UNVERIFIED",
            verification_note: `Cloudflare executor error (attempt ${nextRetryCount}/${MAX_TASK_ATTEMPTS}): ${error.message}${retryScheduled ? " Retry akan dicoba pada siklus berikutnya." : " Batas percobaan tercapai."}`.slice(0, 1000),
            locked_by: null,
            lease_expires_at: null
          }
        }
      );
      if (!Array.isArray(failed) || failed.length !== 1) {
        console.log("STALE_EXECUTION_FAILURE_DISCARDED", task.id, executionId);
        await writeHeartbeat(env, "IDLE");
        return;
      }
      console.log(retryScheduled ? "TASK_RETRY_SCHEDULED" : "TASK_RETRY_EXHAUSTED", task.id, nextRetryCount);
      await writeHeartbeat(env, retryScheduled ? "RETRY_WAIT" : "ERROR");
      return;
    } catch (saveError) {
      console.error("TASK_FAILURE_WRITE_FAILED", saveError.message);
      throw saveError;
    }
  }
}

async function scheduledRun(env) {
  if (env.CLOUDFLARE_CRON_ENABLED !== "true") {
    console.log("CRON_GATED_OFF: GitHub Actions remains the active scheduler.");
    return;
  }
  const required = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "UJANG_OWNER_USER_ID"];
  const missing = required.filter(key => !env[key]);
  if (missing.length) {
    console.error("CRON_CONFIG_MISSING", missing.join(","));
    return;
  }
  try {
    await checkSafety(env);
    await executeOneTask(env);
  } catch (error) {
    console.error("CLOUDFLARE_UJANG_WORKER_HALTED", error.message);
    await writeHeartbeat(env, "LOCKDOWN", error.message);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const target = new URL(url.pathname + url.search, env.VERCEL_ORIGIN || VERCEL_ORIGIN);
      const requestHeaders = new Headers(request.headers);
      requestHeaders.set("Origin", VERCEL_ORIGIN);
      const init = {
        method: request.method,
        headers: requestHeaders,
        redirect: "manual"
      };
      if (!["GET", "HEAD"].includes(request.method)) init.body = request.body;
      const upstream = await fetch(target, init);
      const responseHeaders = new Headers(upstream.headers);
      responseHeaders.delete("set-cookie");
      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders
      });
    }

    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
      const dashboardUrl = new URL(url);
      dashboardUrl.pathname = "/ujang.html";
      return Response.redirect(dashboardUrl, 302);
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(scheduledRun(env));
  }
};
