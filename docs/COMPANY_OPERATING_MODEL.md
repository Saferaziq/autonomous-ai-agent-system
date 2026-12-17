# UJANG Company Operating Model

## Product direction
UJANG is the autonomous operating system for NexaFlow Digital Solution. It coordinates agency services, SaaS, digital products, and AI automation delivery. It is not a generic chatbot or a device-control product.

## Primary company lifecycle
1. Market intelligence and opportunity qualification.
2. Lead capture, CRM, qualification, and follow-up.
3. Product/service catalog, proposals, pricing, and owner-approved discounts.
4. Project kickoff, task decomposition, agent assignment, and delivery milestones.
5. Evidence-based QA, revision handling, client acceptance, and handover.
6. Invoicing, payment tracking, cost accounting, margin, and tax reporting.
7. Retention, support, referrals, campaign attribution, and continuous improvement.

## Dashboard information architecture
- Business Overview: company KPIs, blockers, owner approvals, cash and delivery health.
- Opportunity Center and Sales & CRM: leads, pipeline, qualification, and follow-ups.
- Marketing & Channel Integrations: brand-safe campaign planning and connected publishing channels.
- Project Management and Proposals: delivery status, milestones, scope, revisions, and handover.
- Finance & Profitability: revenue, costs, margin, invoices, payment state, and monthly tax reports.
- Agent Operations, Task & Evidence, Workflow Orchestration: execution, ownership, proof, and QA.
- Business Intelligence and Research Center: verified performance, market intelligence, and attribution.
- Memory & Company Knowledge, Skills & SOP: durable operating context and reusable procedures.
- Security & QA, Audit Trail, Settings: governance, approvals, and configuration.

Technical-only pages such as the 3D office, PRD workspace, router internals, and terminal should not dominate the daily navigation. Keep them under an advanced/system area only where they have an operational owner and a real use case. Retired Android device-control workflows remain out of scope.

## Durable conversation memory
- Persist authenticated chat turns to `ujang_conversations` and `ujang_messages`, scoped by the signed-in Owner through RLS.
- Keep the local chat cache as a convenience only; it is not the source of truth.
- Auto-promote important user instructions, business decisions, durable preferences, and operating rules to `ujang_memory`.
- Do not save API keys, access/refresh tokens, passwords, private keys, or secret values in memory.
- Keep memory searchable, categorized, auditable, and editable by the Owner. Do not infer or store sensitive personal data.
- A successful UI write is not a verified memory until the database returns success. Failures must be logged and surfaced without claiming persistence.

## Governance and release gates
- UJANG's sole objective is growing realized revenue for NexaFlow Digital Solution. UJANG chooses what to research, plan, or learn to help reach that objective. Agents and skills support that objective; they do not set a new mission or grant themselves permissions.
- Separate experimentation from operating authority. Public research, internal drafts, and isolated tests must use scoped inputs and should not require approval for each step. Proposed skills or agents may be developed in isolation; broader access, live integration, and production changes remain outside that lane. Do not describe independent skill activation as implemented until it is verified.
- The GitHub Explorer is read-only. The platform write adapter may only submit Markdown under `docs/ujang-drafts/` on a `ujang/` branch with a valid, single-use Owner approval bound to the content. Dashboard code, worker, CI, secrets, configuration, database migrations and other paths cannot be changed by UJANG through that adapter. Owner engineering access remains separate.
- Preserve the existing Owner identity, STOP, budgets, repository, production database, and live product catalog. Never transfer money, grant access, or deploy to production on the strength of model output. Keep changes in isolated drafts and tests unless the Owner authorizes the relevant operation through its separate release process.
- Owner approval is required for production releases, commercial activation, external publishing, discounts, and high-risk actions.
- Master STOP must block execution immediately.
- Distinguish CREATED, EXECUTED, TESTED, VERIFIED, and PRODUCTION-READY.
- Only evidence-backed QA may mark a deliverable VERIFIED.
- Social API key storage is not OAuth connection. Require provider OAuth, scopes, token refresh, webhook verification, and publish/read tests before showing CONNECTED.
- Never fabricate prices, features, campaign outcomes, client records, revenue, or delivery evidence.

## Data boundary
Use only UJANG-owned `ujang_*` tables and approved APIs. Do not change APK Kasir, HRD, employee-profile, or restaurant cashier tables, policies, screens, or data. Continue using the existing Supabase Free project and strict owner-scoped RLS.

## Known release blockers to keep visible
- Real Cloudflare token/account/Workers verification and worker heartbeat.
- End-to-end agent capability tests and task execution evidence.
- Social OAuth and real publishing adapters.
- Lead-to-invoice-to-payment-to-delivery acceptance proof.
- Visual contrast/accessibility checks in both light and dark themes.
