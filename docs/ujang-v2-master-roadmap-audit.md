# UJANG V2.0 — Master Implementation Roadmap & Audit

Audit date: 2026-12-11 (WIB)  
Target: NexaFlow Digital Solution  
Repository: `Saferaziq/autonomous-ai-agent-system`  
Dashboard: `/ujang.html`  
Approved UJANG Supabase project: `lhqinxxgwsrduzdcxpox`

## Non-negotiable boundaries

- UJANG may read/write only UJANG-owned tables and approved UJANG API objects.
- APK Kasir, HRD, employee profile, and restaurant systems are permanently out of scope. Do not modify their tables, policies, rows, UI, credentials, or deployment.
- Android native/device-control capabilities are out of scope: no native bridge, screenshot capture, screen reading, notification reading, device diagnostics, app launching, or device-control agents/tools.
- Owner authority, Master STOP, emergency STOP, least privilege, audit trails, and evidence-backed QA remain mandatory.
- Never label model output or task creation as execution evidence. Never mark a task VERIFIED without independent QA evidence.
- Production database changes and production releases require separate Owner approval.

## Verified inventory snapshot

Read-only inspection of the approved UJANG database found:

- 53 UJANG base tables; all 53 have RLS enabled.
- Four previously policy-less UJANG tables now each have one Owner-scoped `FOR ALL TO authenticated` policy using `(select auth.uid()) = owner_id` in both `USING` and `WITH CHECK`: `ujang_connector_credentials`, `ujang_connector_oauth`, `ujang_project_budgets`, and `ujang_task_steps`. The policy count was read back from Supabase after application.
- Agents: 22 total (4 ACTIVE, 17 STANDBY, 1 DISABLED).
- Agent capabilities: no capability rows found; no agent-tool capability can be treated as verified.
- Skills after device-control cleanup: 301 rows, 262 ACTIVE, 279 distinct skill codes, 12 duplicate-code groups (22 extra rows), 37 rows with evidence, and zero rows with non-empty test cases.
- Tasks: four records currently have status `PARTIALLY COMPLETED`; no evidence here establishes end-to-end delivery.
- Latest worker heartbeat: 2026-12-11 08:46 WIB, status IDLE, zero active tasks. This is stale relative to the audit time; worker execution is not currently verified.
- The company-focused navigation registry now exposes 19 primary company routes. Technical-only pages are removed from the primary navigation; the separate advanced registry is intentionally curated rather than inflated to a target page count.

The live policy table currently has three active rules: a CRITICAL Owner-only rule for `github_action`, a wildcard HIGH rule requiring approval for OWNER/MASTER, and a wildcard CRITICAL Owner-only rule. This broad approval policy prevents low-risk autonomous execution until the Owner reviews it. A draft Phase 2 PR #7 reports 89 passing Node tests plus isolated PostgreSQL staging checks, but its policy/RPC rollout artifacts remain unmerged and feature-gated OFF. These are inventory observations, not a claim that the whole company runtime is operational.

## Social media and marketing integration status
- Integration Center now includes an Owner-facing encrypted credential entry form for Meta Business (Facebook Page / Instagram Professional), WhatsApp Business Cloud, TikTok for Business, LinkedIn, YouTube, Telegram, X, and Google Business Profile.
- Credential save uses authenticated `/api/connectors` `vault_save` and `ujang_secrets_vault`; saved values are masked in the vault list.
- This UI only stores credentials. It does not establish OAuth consent, validate scopes, refresh expiring tokens, verify webhooks, publish/schedule content, sync analytics, or create campaigns. No channel may be labelled CONNECTED until those relevant checks pass.
- Live `ujang_integrations` currently has one GitHub API row marked UNVERIFIED and no social channel rows. No social API credential has been validated.
- Next: platform-specific OAuth/callback, least-scope permission checks, token refresh/revocation, webhook verification, content calendar/approval, publishing adapters, analytics ingestion, and lead attribution. Owner approval remains required before public publishing or paid campaigns.
- Marketing scope should promote NexaFlow's actual offers: agency/digital services, SaaS (including NexaFlow Kasir), AI automation/integrations, and digital products. Never invent product prices/features or promote unrelated offers.

## Implementation status by phase

Status vocabulary: CREATED, EXECUTED, TESTED, VERIFIED, PRODUCTION-READY.

| Phase | Scope | Current evidence | Status | Remaining gate |
|---|---|---|---|---|
| P0 | Auth and project target guard | Main branch contains the approved Supabase project guard and restricted Google Owner OAuth scopes; production deployment is READY | TESTED / production login still unverified | Complete real-browser Google login/logout/session test |
| P0 | Database isolation | 53/53 UJANG tables have RLS enabled; the four previously policy-less UJANG tables now have Owner-scoped policies; Policy Gate blocks known Kas/HRD identifiers | PARTIALLY VERIFIED | Audit every API and worker allowlist; rerun negative cross-domain tests on the latest branch |
| P0 | Master STOP / emergency STOP | Database-backed STOP checks and Policy Gate exist | PARTIALLY COMPLETED | Verify propagation through every worker/API route; keep cron disabled until proven |
| P0 | Monitoring / worker | Heartbeat table exists; latest heartbeat is stale | NOT VERIFIED | Restore worker heartbeat, verify one-and-only-one scheduler, test lease/idempotency/recovery |
| P0 | AI provider gateway | Server-side `/api/ai` exists; vault-based key resolution exists | PARTIALLY COMPLETED | Verify vault encryption/decryption end-to-end and provider-specific health checks with real keys |
| P1 | Agent organization / permissions | 22 agent records and division policy map exist | PARTIALLY COMPLETED | Enroll and independently verify real agent-tool capabilities; define per-agent budgets and approval scopes |
| P1 | Skills / learning | 308 skill records exist | NOT VERIFIED | Resolve duplicate codes; add test cases and real evidence; only activate evidence-backed skills |
| P1 | Integration Center | Connector registry and encrypted vault API exist | PARTIALLY COMPLETED | Provider OAuth/API health checks, refresh/reconnect, sync cursors, retry/dead-letter, webhook signature verification |
| P1 | Project management / delivery | Task, project, workflow, QA, and invoice tables exist | PARTIALLY COMPLETED | One end-to-end customer project with task plan, execution evidence, QA, revision, handover, and closure |
| P1 | CRM / sales | Client and project tables/UI routes exist | PARTIALLY COMPLETED | Lead sourcing, qualification, consent, proposal, follow-up, conversion, and real customer evidence |
| P1 | Finance / administration | Invoice and expense objects exist | PARTIALLY COMPLETED | Reconcile payments, costs, taxes, margin, cashflow, recurring billing, and monthly reporting |
| P2 | SaaS multi-tenancy / customer portal | Tenant-related schema and UI foundation exist | NOT VERIFIED | Tenant RLS isolation tests, customer auth, plan/quota enforcement, billing, portal, support and audit |
| P2 | BI / self-improvement | Usage, QA, learning, and performance tables exist | NOT VERIFIED | Grounded KPIs, evaluated experiments, rollback controls, and owner-approved improvements |

## Changes included in this branch

1. Removed the Android native bridge and dashboard-side device-control paths: native screenshots, native notification actions, native autopilot calls, and native keystore references.
2. Removed device-control tools from the SECURITY_QA division allowlist and added a server-side hard deny for retired device-control tool names across every role, including MASTER, in `api/policy-gate.js`.
3. Changed dashboard AI chat to call the authenticated server endpoint `/api/ai`; provider keys are no longer passed from browser storage directly to vendor APIs.
4. Removed the AI settings form's local API-key fields. Provider/model selection is persisted to the UJANG-owned `ujang_settings` row; credentials are entered separately in the server-side encrypted vault.
5. Fixed the AI vault reader to decrypt the actual `encrypted_value + iv_hex + auth_tag_hex` row format written by `api/connectors.js`.
6. Added direct DeepSeek API routing for `deepseek-flash` and `deepseek-v4-pro`, in addition to existing Gemini, OpenAI, Anthropic, Groq, and OpenRouter routing.
7. Replaced the inflated 42-page label with a dynamic count and curated the all-pages registry to 19 company-focused routes; removed retired device-control quick actions from the chat UI.
8. Added durable chat persistence to `ujang_conversations` and `ujang_messages`, restore of the latest Owner conversation after login, automatic promotion of explicit Owner instructions/high-signal company decisions into `ujang_memory`, and redaction of credential-like values before transcript storage.\n9. Kept root and `public/ujang.html` synchronized.

## AI provider catalog in the current implementation

| Provider | Server vault secret | Model examples |
|---|---|---|
| Google Gemini | `GEMINI_API_KEY` | `gemini-2.5-flash`, `gemini-2.5-pro` |
| OpenAI | `OPENAI_API_KEY` | `gpt-4.1-mini`, `gpt-4.1`, `gpt-4o` |
| Anthropic Claude | `ANTHROPIC_API_KEY` | `claude-3-7-sonnet-latest`, `claude-3-5-haiku-latest` |
| DeepSeek direct | `DEEPSEEK_API_KEY` | `deepseek-flash`, `deepseek-v4-pro` |
| Groq | `GROQ_API_KEY` | `llama-3.3-70b-versatile`, `llama-3.1-8b-instant` |
| OpenRouter | `OPENROUTER_API_KEY` | Any provider model ID exposed through OpenRouter |

A custom model ID can be entered in the model selector. Model lists are presets, not a guarantee that an account has access to every model. The live provider test must use the Owner's actual key and report the actual provider/model returned by the server.

**Important:** no API keys were created, copied, rotated, or inserted during this work. No real provider connection can be marked VERIFIED until the Owner enters a key in the Server Vault and the live health check succeeds.

## Required acceptance gates before production

1. Automated syntax and unit tests pass for the changed UI, AI API, vault decryption, and Policy Gate.
2. Negative security tests prove that Kasir/HRD table names and endpoints are rejected across browser, API, worker, and server-side admin paths.
3. Verify all 53 UJANG RLS tables have correct Owner-scoped policies; specifically resolve the four zero-policy tables without weakening access.
4. Verify Master STOP and Emergency STOP across every execution path.
5. Verify DeepSeek direct API with a real key, then verify each other configured provider independently; test invalid key, quota exhaustion, timeout, malformed response, and failover.
6. Verify that browser storage, page source, logs, and API responses never expose plaintext provider keys.
7. Verify worker heartbeat, task claiming, lease renewal, idempotency, retry, recovery, and independent QA evidence. Do not enable duplicate schedulers.
8. Test all 35 registered navigation entries; explicitly label placeholder pages as planned rather than complete.
9. Complete one real customer lifecycle: lead → qualified → proposal → Owner approval → project → execution → QA → delivery → invoice → payment reconciliation → margin report.
10. Owner reviews the Preview and explicitly approves Production release. No production deployment is part of this branch.

## Current release classification

This branch is an implementation candidate, not a production release. It must pass CI and Preview verification, then receive Owner approval before merge/deploy. Do not report Autonomous Company Readiness until a real customer lifecycle and auditable revenue evidence are demonstrated.
