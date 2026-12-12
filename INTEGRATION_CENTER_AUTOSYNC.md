# UJANG Integration Center & Auto-Sync Architecture

Status: implementation specification for the existing UJANG dashboard and repository.
Target repository: `Saferaziq/autonomous-ai-agent-system`.
Target branch: `ujang/abos-remove-android-device-features`.
Production deployment: NOT authorized by this change.
Domain/DNS: must remain unchanged.
Data boundary: UJANG-owned `ujang_*` objects only. Never read or modify HRD, APK Kas, or restaurant cashier objects.

## 1. Objective

Make the dashboard Integration Center the single control plane for external channels and services. UJANG agents must be able to discover available connector capabilities, check connection state, receive inbound events, run permitted read/sync actions, request approvals for sensitive writes, and report evidence back through the originating channel.

A connector is not considered operational merely because credentials were saved or an endpoint returned HTTP 2xx. It must pass provider-specific authentication, permission/scope, webhook or polling, and a safe read test.

## 2. Provider catalog

Initial catalog:
- Telegram Bot API: webhook inbound, send-message outbound, bot identity test.
- WhatsApp Business Cloud API: Meta webhook, messages/templates/media as granted.
- Instagram: Meta OAuth/Graph API, account/media/comment capabilities only when the account and app permissions allow them.
- Facebook Pages: Meta OAuth/Graph API, page inbox/publishing capabilities only when approved scopes are granted.
- LinkedIn: OAuth and organization/member APIs subject to product approval and granted scopes.
- Gmail: Google OAuth, message read/draft/send capabilities only for granted scopes; sending is approval-gated.
- Google Drive: Google OAuth, file search/read/create capabilities within granted scopes.
- Google Business Profile: OAuth and supported account/location/review capabilities, subject to Google API access approval.
- Custom REST connector: optional advanced connector, isolated from built-in provider contracts.

Each provider definition must include: auth method, required credential fields, OAuth scopes, supported inbound events, supported outbound actions, rate-limit handling, token refresh support, permission test, health test, and unsupported-capability messages.

## 3. Dashboard behavior

The Integration Center must provide:
- Provider cards with status: NOT_CONFIGURED, NEEDS_AUTH, CONNECTING, CONNECTED, DEGRADED, REAUTH_REQUIRED, RATE_LIMITED, ERROR, DISABLED.
- Setup form generated from provider metadata. API-key providers receive secure secret fields; OAuth providers use a server-side OAuth connect/callback flow instead of asking users to paste access tokens.
- Connect, disconnect, test permissions, test connection, sync now, pause/resume auto-sync, view last sync, next sync, retry count, and sanitized event/error history.
- Never return plaintext secrets to the browser. Show only masked hints and metadata.
- A capability matrix so UJANG agents can see exactly which actions are available under each account's granted scopes.

## 4. Runtime topology

Inbound:
Platform webhook -> Cloudflare Worker route -> signature/secret verification -> deduplication by provider event ID -> durable queue/retry -> authenticated UJANG connector event endpoint -> policy gate -> agent/task router -> UJANG-only records -> response/event status.

Outbound:
UJANG task/agent -> connector capability registry -> policy gate and budget/STOP checks -> approval record when required -> provider adapter -> result verification -> audit/evidence -> originating channel reply.

Cloudflare is the edge gateway and webhook/queue/retry layer. UJANG remains the reasoning, policy, orchestration, and business-data layer. The Worker must not become a second AI brain or silently mark work VERIFIED.

## 5. Auto-sync and recovery policy

- Webhook-first where the provider supports reliable webhooks.
- Scheduled incremental sync for providers/endpoints that do not offer webhooks or where reconciliation is required.
- Persist per-connector cursor/checkpoint and last successful sync.
- Deduplicate events using provider + account + provider event/update ID.
- Use bounded exponential backoff with jitter for transient network/5xx failures.
- Honor provider Retry-After and rate limits; open a circuit breaker after repeated failures.
- Refresh OAuth access tokens server-side using encrypted refresh tokens before expiry where the provider supports refresh tokens.
- Automatically resume after transient failures and retry queued events without requiring manual reconnection.
- If refresh token is revoked, scopes are removed, the account is disabled, or provider requires fresh consent, set REAUTH_REQUIRED and notify Owner. Do not bypass provider authorization or loop retries indefinitely.
- Dead-letter exhausted events with sanitized diagnostics and a replay action subject to idempotency.
- Health checks must be provider-specific authenticated calls, not a generic unauthenticated HEAD request.

## 6. Credential and authorization security

- Secrets are accepted only over authenticated Owner sessions and stored encrypted server-side using a dedicated stable `UJANG_VAULT_KEY`; do not derive the vault key from a rotating service-role key.
- OAuth authorization-code exchange and refresh happen server-side. Validate state, nonce where applicable, redirect URI, issuer, and PKCE where supported.
- Do not store access tokens in browser storage, task text, Git, logs, or connector status responses.
- Restrict each connector to an Owner/account and minimum scopes. Support disconnect/revoke and credential rotation.
- Verify Telegram webhook secret token; verify Meta webhook challenge and request signatures; verify provider signatures for every supported webhook.
- Apply rate limits, payload size limits, replay protection, idempotency, SSRF protection, and sanitized structured logs.
- All outbound posts, DMs, bulk sends, destructive actions, financial actions, and account/admin changes require an explicit unexpired single-use Owner approval. Read-only research and permitted inbound sync may run autonomously within STOP, budget, tenant, and scope controls.

## 7. Data model boundary

Use only UJANG-owned tables. Reuse existing UJANG connector/vault/audit objects only after schema compatibility is verified. If additional state is needed, propose UJANG-prefixed tables/columns such as:
- `ujang_connector_accounts`: provider/account identity, scopes, status, owner.
- `ujang_connector_sync_state`: cursor, last_success_at, next_sync_at, retry state, checkpoint.
- `ujang_connector_events`: event ID, provider, account, idempotency key, processing state, sanitized metadata.
- `ujang_connector_runs`: health/sync run status, duration, counts, evidence, sanitized error.
- `ujang_connector_secrets` or existing `ujang_secrets_vault`: encrypted credentials and token metadata.

Do not create or query non-UJANG tables. Do not run production DDL until the exact live UJANG database target and existing schema have been verified and the migration is reviewed.

## 8. Agent command contract

Every connector action must use a typed command contract:
`{ provider, account_id, action, input, requested_by, task_id, idempotency_key }`.

The registry validates that:
1. provider/account is connected and not paused;
2. the requested action exists in that provider's capability list;
3. the credential has the required scopes;
4. Master STOP, Emergency STOP, tenant isolation, and budget permit execution;
5. the action's risk policy allows autonomous execution or has a matching Owner approval;
6. the adapter validates input and provider response;
7. the result is stored with status CREATED / EXECUTED / TESTED / VERIFIED only when corresponding evidence exists.

## 9. Delivery and acceptance gates

Phase A — Dashboard/provider catalog:
- All eight initial providers appear in Integration Center.
- Each card shows auth type, supported capabilities, required scopes, and honest connection status.
- No secret is exposed in browser/network responses.

Phase B — Credential/OAuth lifecycle:
- API key save/mask/rotate/delete works.
- OAuth state/callback/refresh/revoke works for providers that support it.
- Provider-specific permission tests distinguish missing scope, invalid token, rate limit, and outage.

Phase C — Webhook and auto-sync:
- Telegram webhook end-to-end first.
- Meta webhook routes for WhatsApp/Instagram/Facebook.
- Scheduled incremental sync for Gmail/Drive/LinkedIn/Google Business Profile where supported.
- Deduplication, retry, backoff, circuit breaker, checkpoint, and reauthorization notification are tested.

Phase D — UJANG agent execution:
- Agents can request only registered connector capabilities.
- Read/research actions can run under policy.
- External writes are approval-gated and audited.
- A Telegram command reaches UJANG, invokes an allowed capability, records evidence, and replies through Telegram.

Release gate:
- Unit/contract tests and provider-mock tests pass.
- Isolated staging tests pass.
- Preview tests pass without touching HRD/APK Kas/restaurant assets.
- Production secrets and provider permissions are verified without exposing values.
- No production deployment, DNS/domain change, or production schema write occurs without a separate Owner-approved release step.


## 10. Implementation status update — 2026-12-12

The following code has now been added on the UJANG social-operations development branch (not production):

- Integration Center UI catalog for Facebook Pages, Instagram Professional, WhatsApp Business, TikTok, LinkedIn, YouTube, Telegram, X, Google Business Profile and Pinterest. Each card opens its own credential form and saves values to the encrypted UJANG Vault using platform-specific secret names.
- Server-side connection tests are implemented for Telegram, Facebook Pages, Instagram Professional and WhatsApp Business. Other providers remain NOT_IMPLEMENTED until their OAuth/API contracts are added and verified.
- Telegram supports server-side `getMe` testing and an Owner-triggered `setWebhook` setup action using the stored bot token and webhook secret.
- WhatsApp webhook verifies Meta's `X-Hub-Signature-256`, reads the Meta App Secret and Verify Token from the encrypted Vault (or optional environment overrides), enforces the fixed UJANG Supabase project target, and persists inbound messages plus delivery status updates into UJANG Social Inbox tables.
- Telegram webhook verifies `X-Telegram-Bot-Api-Secret-Token`, enforces the fixed UJANG Supabase project target, and persists inbound messages into UJANG Social Inbox tables.
- Social Inbox reads persisted conversations/messages and exposes an approval-gated reply flow for WhatsApp and Telegram. WhatsApp free-form replies are blocked outside the 24-hour customer-service window; approved templates are not yet implemented.
- Agent Trace UI reads persisted UJANG agent events. The Cloudflare worker now emits real task lifecycle events (received, started, draft blocked, retry and failed); other execution paths still need instrumentation.
- Workflow Builder can create and save validated visual drafts with node palette and edges. A real workflow executor, isolated test-run engine, activation/pause, retry and node-level runtime execution are not yet implemented.

Production gates still outstanding:
- OAuth callback/refresh/revoke and provider permission lifecycle for Meta/TikTok/LinkedIn/YouTube/X/Google Business Profile/Pinterest.
- Meta app webhook subscription and account/page selection in the provider dashboard; the webhook URL and Verify Token must be configured there.
- Provider sandbox tests and authenticated Owner browser QA.
- Full visual node editor polish, persisted workflow version restore and a real node executor with STOP/approval/idempotency controls.
- Apply the UJANG-only migration only after reviewed production schema verification and explicit release authorization.
- Vercel Preview deployment is currently blocked by the Free-plan daily deployment limit; do not spam additional deploy attempts. GitHub CI remains the current code validation channel.
