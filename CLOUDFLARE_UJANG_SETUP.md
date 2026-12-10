# Cloudflare Worker integration for UJANG

This branch converts the current static-assets deployment into a module Worker while retaining the UJANG static UI.

## Routing
- Static UI/assets are served from the repository root (`./`) through the `ASSETS` binding.
- `/api/*` is proxied to the existing Vercel backend at `https://autonomous-ai-agent-system.vercel.app`. Owner JWT authorization remains enforced by the Vercel API.
- The Worker does not expose Supabase service-role credentials to the browser.

## Scheduled executor
The Worker has a 30-minute Cron Trigger. It is intentionally gated OFF by default (`CLOUDFLARE_CRON_ENABLED=false`) so GitHub Actions remains the only active scheduler during migration. Do not enable it until GitHub Actions scheduling has been deliberately paused and the Cloudflare secrets have been verified.

The executor:
- fails closed unless Emergency STOP is explicitly false and Master STOP is explicitly false;
- checks the configured monthly budget;
- only reads/writes the UJANG allowlisted tables;
- atomically claims at most one `IN PROGRESS` task whose lock is empty or lease has expired;
- assigns a 15-minute lease and reclaims expired leases safely using the execution ID as a write guard;
- saves generated AI text as `UNVERIFIED` draft only; it does not mark the task COMPLETED or VERIFIED;
- records failures as FAILED and does not claim independent QA.

## Transactional task deletion RPC (branch artifact only)

The SQL definition is stored at `database/rpc/ujang_delete_task_transactional.sql`.
It is **not a Supabase migration and has not been applied to Production**.

The function:
- runs as `SECURITY INVOKER`, checks both `auth.uid()` and the JWT email against the single Owner allowlist in `api/_security.js`, then relies on existing RLS;
- is executable only by `authenticated` (PUBLIC and `anon` execution are revoked);
- locks the Owner-scoped task row, returns NOT_FOUND for another Owner's task, and blocks tasks with child tasks;
- blocks a task with a live or indeterminate worker lease;
- deletes related approvals before the task, then writes the audit record in the same database transaction;
- returns explicit outcomes; a failed audit insert rolls back the delete.

The API path remains fail-closed unless `UJANG_TASK_DELETE_RPC_ENABLED=true` is deliberately configured after the SQL has been reviewed and deployed with separate Owner approval. Keep this variable unset/false until then. If `UJANG_OWNER_USER_ID` or `UJANG_OWNER_EMAIL` is overridden in Vercel, the SQL allowlist must be reviewed and synchronized before deployment. CI contract tests validate the SQL's declared security and ordering; they are not a live PostgreSQL integration test.

## Required Cloudflare runtime secrets
Add these under Worker > Settings > Variables and Secrets (Secrets, not plaintext variables):
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `UJANG_OWNER_USER_ID`
- `GEMINI_API_KEY` (optional if Groq is configured)
- `GROQ_API_KEY` (optional if Gemini is configured)

Optional variables:
- `GEMINI_MODEL` (default `gemini-2.5-flash`)
- `GROQ_MODEL` (default `llama-3.3-70b-versatile`)
- `CLOUDFLARE_CRON_ENABLED` remains `false` until cutover is approved.

Never put secret values in Git, screenshots, or chat. The service-role key must belong to the UJANG Supabase project. Confirm the Owner UUID against the existing UJANG `owner_id` before enabling the cron.

## Deployment / cutover
1. Review and merge this branch into `main` only after confirming the Vercel origin and UI path.
2. Cloudflare Git integration should build the `main` branch using `npx wrangler deploy` from repository root.
3. Add runtime secrets in the Cloudflare dashboard.
4. Verify the Worker serves `/ujang.html` and proxies an authenticated UJANG API request.
5. Verify Cloudflare Cron logs and Supabase heartbeat while the cron gate remains off.
6. Only after those checks, pause the GitHub Actions schedule, set `CLOUDFLARE_CRON_ENABLED=true`, and verify a controlled test task end-to-end. Keep rollback ready.

Do not claim a task is VERIFIED based only on the Worker heartbeat or AI-generated output.

## Free local PostgreSQL integration staging

This is an isolated UJANG-only test fixture. It is not connected to Supabase, Vercel, KAS, or HRD and must never be pointed at a remote database.

Requirements: Docker Engine and Docker Compose v2.

Run from the repository root:

```bash
bash tests/run-postgres-local.sh
```

The runner binds PostgreSQL to `127.0.0.1:5432`, initializes only `database/testing/ujang_phase1_staging.sql`, runs the six integration scenarios in `tests/postgres-integration.sh`, then removes the container and its temporary volume on exit. The fixed local database URL is checked again by the test script; do not change it to a remote host.

Coverage: concurrent single-winner claim, expired-lease reclaim, stale execution guard, bounded retry, Owner-scoped cancellation with approval rejection and audit, and rollback when audit insertion fails.

Important limitation: these tests execute isolated PostgreSQL fixture functions. They validate transaction/concurrency primitives and expected invariants, but do not execute the production Supabase RPC, Supabase RLS policies, Cloudflare Worker against a live database, or external AI providers. Therefore they do not establish live end-to-end or production readiness. Production SQL remains a branch artifact and is not applied by this runner.
