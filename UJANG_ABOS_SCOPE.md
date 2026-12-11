# NexaFlow Digital Solution — AI Business Operating System

## Product identity
The existing **UJANG system remains the core autonomous engine and technical identity**. **NexaFlow Digital Solution is the business and product brand built on top of UJANG**; it does not replace, fork, or rebuild UJANG. The existing GitHub repository, Vercel project, Supabase project, backend, workers, APIs, database, AI provider routing, agents, skills, memory, workflows, task executor, and integrations remain the same ecosystem. Existing UJANG technical identifiers, database table names, API routes, and repository paths are retained.

UJANG continues to operate autonomously as the Owner-controlled AI engine. Its business-facing role is expanded through NexaFlow Digital Solution: an AI Business Operating System (ABOS) designed to build, operate, and improve the company. Its operating cycle is:

DISCOVER → ANALYZE → PLAN → APPROVE → EXECUTE → VERIFY → DELIVER → EARN → IMPROVE.

## Core business areas
1. Business Center — company goals, operating status, operating plans, and KPIs.
2. Opportunity Center — real, source-backed opportunities and prospect qualification.
3. Product Management — only actual services/products and prices explicitly entered or approved by the Owner.
4. Marketing & Sales — campaigns, CRM, sales pipeline, proposals, and controlled follow-up.
5. Project Center — projects, tasks, workflows, QA, deliverables, and evidence.
6. Finance & Intelligence — invoices, payments, expenses, taxes, margins, cash flow, and business performance.

## Autonomous intelligence capabilities to preserve and evolve
- Agent Factory: create specialized agents based on evidenced business needs and policy.
- Skill Registry and Skill Evolution: discover, create, evaluate, test, version, and improve skills.
- Agent Center: assignment, workload, performance telemetry, and agent lifecycle.
- Memory & Knowledge Base: governed business memory and reusable knowledge.
- Workflow Center and Task Orchestration: plan, dispatch, monitor, retry safely, and verify work.
- Research and Developer Engine: investigate opportunities, build approved solutions, and test deliverables.
- AI provider/model routing, tool execution, integrations, security, audit logs, and Emergency STOP.
- Voice and text remain available as command interfaces. Android remains a client platform, not a device-automation operating domain.

## Governance and truth requirements
- The Owner remains the ultimate authority. The system is an operating engine for the Owner's company, not a separate legal entity.
- Approval gates apply to financial commitments, contracts, discounts, sensitive changes, and high-cost actions.
- Emergency STOP, least privilege, RLS, audit logs, and fail-closed behavior remain mandatory.
- Distinguish CREATED, EXECUTED, TESTED, VERIFIED, and PRODUCTION-READY.
- UI presence is not proof of backend execution. A completed task requires QA and verifiable evidence.
- Opportunities and prospects require real source evidence. Demo data must never be represented as real customers, completed work, or revenue.
- No product, service, price, prospect, customer, invoice, payment, or revenue may be invented.
- Automatic agent/skill evolution must be versioned, evaluated, tested, auditable, and constrained by Owner policy. It must not bypass approval or security controls.

## Explicitly out of scope
- Android Accessibility Service and screen reading.
- Android Operator, touch/click/scroll automation, and installed-app management.
- Device diagnostics, device monitoring, and Android permission dashboards.
- Android notification listener/notification harvesting.
- HRD and APK Profil Karyawan remain permanently excluded.

## Implementation boundaries
- Preserve the existing UJANG repository, Vercel project, Supabase project, deployment path, and runtime; do not create a replacement repository or parallel system.
- Keep existing UJANG technical identifiers, database names, APIs, workers, and service contracts; no rename or migration is required for branding.
- No Production database migrations, data deletion, merge, or deployment are included in this branch.
- Native bridge code is retained until dependencies are proven safe to remove.


## Critical database target configuration finding

The existing Vercel project environment variable `SUPABASE_PROJECT_REF` was inspected without decrypting secrets. Its Production and Preview targets both reference the Supabase project `lhqinxxgwsrduzdcxpox`, whose Supabase project name is `kas_entries`. This is the isolated APK Kas project, not an identified UJANG database. The reference must not be silently accepted as UJANG's database target.

- A fail-closed guard was added to the UJANG Supabase admin API and Cloudflare worker to refuse this exact Cash project reference before database requests.
- Regression tests cover both API and worker paths and assert that no database request is sent when the Cash project reference is configured.
- The Vercel environment variable and Cloudflare secrets have NOT been changed. No secret values were decrypted or displayed.
- The correct UJANG Supabase project has not yet been identified among the currently connected Supabase projects. Do not replace the reference with a guessed project.
- Until the correct UJANG project is explicitly identified and configured, the UJANG database-backed admin/worker paths must remain blocked. This is a configuration blocker, not proof that the production runtime has already picked up the new guard.

## Isolation boundaries — HRD, Cash App, and APK

- NexaFlow Digital Solution ABOS must operate only on its explicitly allowlisted business domains and tables.
- HRD remains a separate application/domain. No NexaFlow agent, workflow, migration, seed, or business API may read, write, update, or delete HRD data or schema.
- The Cash application remains a separate application/domain. Its ledger/transaction tables, settings, balances, and permissions are outside the ABOS write scope. No shared finance module may silently treat Cash-app records as NexaFlow agency finance records.
- APK Profil Karyawan remains a separate HRD-owned application and is permanently out of NexaFlow ABOS scope.
- Android is only a client platform for accessing NexaFlow. No Android Accessibility, screen control, notification capture, installed-app inventory, or device-management capability is part of the ABOS product.
- Isolation must be enforced server-side: separate credentials/roles and RLS policies, explicit table allowlists, deny-by-default authorization, and audit logs. UI hiding or prompt instructions alone are not security boundaries.
- Before any schema or integration change, verify actual table ownership, grants, RLS policies, foreign keys, triggers, views, and service-role call paths in an isolated staging environment. Do not infer isolation from table names alone.
- Any cross-domain access requires a separately scoped integration, least-privilege credentials, documented data contract, and explicit Owner approval. Default is DENY.
- No HRD or Cash data/schema migrations, cleanup, deletion, renaming, or backfills are authorized by this scope.

### Isolation acceptance criteria
1. ABOS role cannot SELECT/INSERT/UPDATE/DELETE HRD or Cash application tables.
2. HRD and Cash application roles cannot access ABOS tables unless explicitly granted by their own owners.
3. Automated tests prove denied cross-domain access and successful access to ABOS-owned tables in isolated staging.
4. Emergency STOP and audit logging remain active for ABOS execution.
5. APK remains a separately released application; no APK package, signing, or deployment changes are included.
