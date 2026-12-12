# UJANG Platform Adapters

This document describes the owner-authenticated platform adapter endpoint:
`POST /api/platform-adapters`.

## Security model

- Every request requires a valid Supabase Owner access token in `Authorization: Bearer <session>`.
- Both `ujang_settings.emergency_stopped` and `ujang_connector_runtime_controls.master_stop` must exist and be explicitly false. Missing or unreadable controls block execution.
- Platform credentials are server-side environment variables only. Never place them in browser code, Git commits, task payloads, or chat messages.
- GitHub writes are restricted to `UJANG_GITHUB_REPO` (default `Saferaziq/autonomous-ai-agent-system`) and branches beginning with `ujang/`. The adapter cannot write to `main`.
- GitHub writes and Vercel Preview deployments require an unexpired, single-use `ujang_approvals` record with a matching SHA-256 payload hash.
- Vercel production deployment and Cloudflare Worker deployment are intentionally not exposed by this first adapter release.
- All attempted operations are recorded in `ujang_audit_logs` where the Owner session permits it.

## Supported actions

| Action | Effect | Approval |
| --- | --- | --- |
| `status` | Reads Owner STOP controls and reports which provider credentials are configured (never returns secret values) | No |
| `supabase_owner_health` | Confirms the authenticated Owner can read their UJANG settings | No |
| `github_list_repos` | Lists repository metadata for the configured GitHub token | No |
| `github_read_file` | Reads a file from the allowlisted repository | No |
| `request_approval` | Creates a 15-minute approval request for a supported write action | No |
| `github_write_file` | Creates or updates a file on a `ujang/*` branch only | Yes |
| `vercel_list_deployments` | Reads deployment history for the configured Vercel project | No |
| `vercel_preview_deploy` | Creates a Preview deployment for a specified reviewed Git commit | Yes |
| `cloudflare_list_workers` | Lists Worker names/metadata for the configured account | No |

## Vercel environment configuration

Set these in Vercel Project Settings -> Environment Variables (Production and Preview as required):

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `UJANG_OWNER_USER_ID`
- `UJANG_OWNER_EMAIL`
- `GITHUB_TOKEN`
- `UJANG_GITHUB_REPO` (optional; defaults to the repository above)
- `VERCEL_TOKEN`
- `VERCEL_PROJECT_ID`
- `VERCEL_TEAM_ID` (if the project is team-scoped)
- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (for read-only Worker inventory)
- `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` (for existing Supabase Management API operations)
- `META_APP_SECRET` (optional if `SOCIAL_WHATSAPP_APP_SECRET` is saved in the encrypted Owner Vault); `WA_VERIFY_TOKEN` for Meta webhook GET verification.
- `TELEGRAM_WEBHOOK_SECRET` (optional if `SOCIAL_TELEGRAM_WEBHOOK_SECRET` is saved in the encrypted Owner Vault); `TELEGRAM_BOT_ID` is optional when a tested Telegram account already exists in `ujang_social_accounts`.
- `META_GRAPH_API_VERSION` (optional; defaults to `v21.0`).

Use least-privilege provider tokens. Do not send secret values to UJANG as ordinary task text. Vercel Preview deploys need a token with deployment permissions and access to the linked Git repository. Cloudflare inventory needs account-level Worker read permission.

## Approval payloads

For GitHub writes, create the approval with `requested_action: "github_write_file"` and `args` containing the exact `repo`, `path`, `branch`, `content`, and `message` values that will be sent to the write action.

For a Vercel Preview, create the approval with `requested_action: "vercel_preview_deploy"` and `args: { "branch": "ujang/feature-name", "sha": "<40-character-commit-sha>" }`.

The subsequent execution call must send the same argument values plus the returned `approval_id`. Any payload change invalidates the approval. Approvals expire after 15 minutes and are consumed once.

## Not yet enabled

- Cloudflare Worker deployment: keep using reviewed Wrangler deployment until a dedicated deploy path can preserve and verify existing Worker bindings and secrets.
- Supabase DDL/migrations: continue through reviewed migrations and explicit Owner approval. Raw SQL execution is not exposed by this adapter.
- Vercel Production promotion: intentionally disabled. Preview must be tested before a separate production release process is implemented.
- Scheduler: keep Cloudflare Cron gated off until end-to-end task execution, QA evidence, and rollback are verified.
