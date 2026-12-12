# UJANG Social Operations, Agent Observability & Visual Workflow Specification

Status: IMPLEMENTATION SPECIFICATION — NOT A PRODUCTION FEATURE
Branch: feat/ujang-social-inbox-agent-traces
Base: PR #20 development head
Owner approval: Required before any production release or external message publishing.

## 1. Product outcome

UJANG must expose three connected operational surfaces:

1. Integration Center: platform-specific setup and connection lifecycle.
2. Social Inbox: inbound/outbound conversations, replies, delivery state, and audit history per channel/account.
3. Agent & Workflow Observability: truthful per-agent execution traces and an editable node-based workflow canvas inspired by n8n.

The UI must never imply that a connector, agent, workflow, or message is live unless a real backend event or provider response proves it.

## 2. Supported channel catalog

Priority 1:
- Meta Business: Facebook Pages and Instagram Professional via Meta Graph API. Show their distinct account/page identities even when they share a Meta app.
- WhatsApp Business Cloud API.
- TikTok for Business / Content Posting API (subject to app review and granted scopes).
- LinkedIn organization pages (subject to product access and organization authorization).
- YouTube Data API.
- Telegram Bot API.
- X API (only where the account's API tier grants the required operations).
- Google Business Profile API (only approved locations and supported methods).

Priority 2:
- Pinterest API.
- Gmail (customer email threads, not a social network).
- Google Drive (content assets and generated reports).

Each platform card must show: provider, account identity, connection state, last successful test, granted scopes, token expiry/refresh state where applicable, webhook state, and supported capabilities. Never label a credential as CONNECTED merely because it was saved.

## 3. Platform-specific setup

Use an explicit platform schema/field definition, not a free-form secret-name box as the primary UX.

- Meta/Facebook/Instagram: OAuth authorization, app ID/secret, Page selection, Page access token, Instagram professional account binding, requested scopes, webhook subscription and signature verification.
- WhatsApp Cloud: Meta app credentials, WABA ID, phone-number ID, system-user/permanent token as applicable, verify token, webhook callback, subscribed message/status events.
- TikTok: client key/secret, OAuth code exchange, creator/account binding, approved scopes, token refresh and publishing eligibility checks.
- LinkedIn: client ID/secret, OAuth, member/organization identity, approved scopes and organization posting entitlement.
- YouTube: OAuth client ID/secret, channel binding, refresh token; API key only for public read-only endpoints. Never treat an API key as authorization for private channel actions.
- Telegram: bot token, bot identity check, allowed chat/channel IDs, webhook URL and secret token.
- X: OAuth 2.0 or OAuth 1.0a credentials according to the endpoint; account identity and plan/endpoint entitlement checks.
- Google Business Profile: OAuth client and authorized location/account selection; only supported scopes and approved API access.
- Pinterest: OAuth client credentials, business account and board selection, approved scopes.

Secrets must be written server-side only, encrypted at rest, masked on read, excluded from browser storage, logs, analytics, error payloads and conversation text. Require least-privilege scopes. Provide rotate/revoke actions only after provider-specific support is implemented.

## 4. Social Inbox and conversation history

Clicking a connected social channel opens a channel workspace with:
- account/page selector and connection health;
- conversation list with contact identity, channel, last activity, unread state and assignment;
- conversation detail showing inbound messages and UJANG/operator replies in chronological order;
- delivery state (received, queued, sent, delivered, read, failed) only when supplied by provider callbacks;
- attachment/media metadata and safe preview;
- agent/owner assignment, internal notes, tags and search;
- reply composer with platform-specific constraints, opt-in/consent indicators and template rules;
- message event timeline linking webhook receipt, policy decision, agent action, approval, provider request and provider response;
- retry for retryable failures, idempotency keys, deduplication and dead-letter/error state.

Persist provider event IDs, account IDs, conversation IDs, message IDs, timestamps, direction, normalized text/media metadata, delivery status, actor/agent ID, workflow/task ID and audit correlation ID. Keep raw webhook payloads encrypted or minimized with strict retention. Verify webhook signatures before accepting events. Enforce owner/company isolation and RLS.

Do not fabricate conversation samples as real data. Empty state must say no conversations have been received yet. A manually composed outbound message is not delivered until the provider confirms it.

## 5. Agent execution trace

Agent Center must expose a per-task trace, not a decorative animation:
- task received and assigned;
- selected agent and reason/routing metadata (safe summary only);
- workflow node entered/exited;
- tool invoked and provider/service target;
- policy/risk evaluation and approval required/granted/denied;
- execution result, evidence reference and elapsed time;
- retries, timeout, blocked state and failure reason;
- QA result and final task status.

Every event must originate from an actual persisted event/audit row or execution callback. Show timestamp, actor, task ID, agent ID, node ID, correlation ID and evidence link where available. If there is no event source, display "Trace belum tersedia" rather than synthesizing activity.

Do not expose model chain-of-thought, hidden reasoning, private prompts, secrets or raw tool JSON. Show operational milestones and concise action summaries only.

## 6. Visual workflow editor (n8n-style)

Replace the current linear two-step form with:
- node canvas with pan/zoom, drag/drop and typed edges;
- node palette: Trigger, Schedule, Webhook, Chat, Agent, Social channel, HTTP, database, IF, Switch, Filter, Merge, Loop, Wait, Owner Approval, QA, Output;
- node configuration side panel with validated inputs and credential references (never secret values);
- edge validation, required-input checks and cycle/loop safeguards;
- save draft, version history, duplicate, archive and restore;
- test run in isolated/test mode with node-by-node output and sanitized logs;
- execution list and run detail correlated to task and agent traces;
- activate/pause with explicit readiness report and Owner approval gate.

A workflow status ACTIVE is not proof of a worker is consuming it. Do not activate until a real executor/worker, idempotency, retry policy, concurrency limits, STOP checks and observability are verified. A node canvas must serialize into a versioned workflow definition; do not overload the existing linear `steps` shape without a backward-compatible migration plan.

## 7. Required backend components (UJANG-only)

Before production:
- provider adapter registry with per-platform capability manifests;
- OAuth start/callback, state/nonce validation, token refresh and revocation;
- encrypted secret references and server-only secret resolution;
- signed webhook endpoints and event normalization;
- social account, conversation, message and delivery-event persistence;
- idempotent inbound/outbound message processing and retry/dead-letter handling;
- workflow definition/version and execution/node-run persistence;
- agent/task event stream with correlation IDs;
- owner/company RLS policies and audit logging;
- provider sandbox/test-mode support and rate-limit handling.

No HRD, employee profile, Kasir, restaurant cashier, or shared non-UJANG tables/policies may be read or modified. Any migration must be scoped to UJANG-owned tables and reviewed for isolation before application.

## 8. Acceptance gates

A feature is production-ready only when all applicable gates pass:
1. UI: responsive, accessible, readable in dark/light themes; forms validate per provider.
2. Security: secret masking, server-only handling, webhook signature verification, least privilege, RLS isolation.
3. Connector: OAuth/API credential lifecycle and provider identity test pass.
4. Inbox: inbound webhook event appears exactly once; outbound reply has provider-confirmed status; retries are idempotent.
5. Agent trace: each displayed event maps to persisted evidence; no synthetic "working" status.
6. Workflow: draft save/load/version, node validation, isolated test execution, stop/approval enforcement, retry and failure recovery.
7. Regression: chat JSON leak, conversation persistence, Owner authority, Master STOP, and UJANG-only isolation remain passing.
8. Release: latest CI green, Preview browser QA, rollback path, explicit Owner approval. Preview must not write test messages into production tables without explicit approval.

## 9. Current verified baseline at specification time

- PR #17 dashboard redesign: OPEN, Draft, not merged.
- PR #19 chat parser/theme patch: OPEN, Draft, not merged.
- PR #20 chat JSON suppression, persistence and Thinking Progress: OPEN, Draft, not merged.
- PR #20 head commit `45435c68e2f3a36478d159a9723149a56ac91b0d`: GitHub Actions run #333 completed successfully (run ID `48913944368`).
- PR #20 Preview deployment was previously reported READY at `https://autonomous-ai-agent-system-e0wsyootc-ilyas-880f.vercel.app/ujang.html`; this specification does not re-verify current deployment availability.
- Existing Integration Center still has a generic social secret form and explicitly notes OAuth callbacks, token refresh, permission tests, webhook verification, publishing and analytics sync are not implemented/verified.
- Existing Workflow Center displays a linear trigger → steps → output layout and creates tasks; it is not a node-based n8n editor.
- Existing Agent Center contains virtual-office visualization and derives work state from loaded agents/tasks; a complete persisted event-by-event execution trace is not yet established.
- No verified social conversation inbox or inbound/outbound message history is established by the current code evidence.

## 10. Release recommendation

Do not merge or deploy the social operations scope until implementation and acceptance gates above are complete. Keep PR #20 as the current P0/chat candidate and this scope on a separate development branch. Do not run provider sends, social publishing, scheduler activation or production database writes as tests without explicit Owner authorization.
