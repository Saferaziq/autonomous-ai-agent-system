# UJANG — Autonomous Business Operating System Scope

## Product direction
UJANG is the Owner-controlled business operating system for NexaFlow Digital Solusi. Its operating cycle is DISCOVER → ANALYZE → PLAN → APPROVE → EXECUTE → VERIFY → DELIVER → EARN → IMPROVE.

## Core business areas
1. Business Center — company goals, operating status and KPIs.
2. Opportunity Center — real, source-backed opportunities and prospect qualification.
3. Marketing & Sales — Owner-approved products, campaigns, CRM, pipeline and proposals.
4. Project Center — projects, tasks, workflows, QA and delivery evidence.
5. Finance & Intelligence — invoices, payments, expenses, tax, margins and business performance.

## Intelligence capabilities retained
- Agent Factory and automatic agent creation, subject to Owner policy and approval.
- Skill Registry and Skill Evolution, including discovery, evaluation, testing and Owner approval.
- Agent Center, performance telemetry, memory and knowledge base.
- Workflow orchestration, research and developer capabilities.
- AI provider/model routing, connectors, security, audit logs and emergency STOP.
- Voice and text remain available as the responsive command interface.

## Explicitly out of scope
- Android Accessibility Service and screen reading.
- Android Operator, touch/click/scroll automation and installed-app management.
- Device diagnostics, device monitoring and Android permission dashboards.
- Android notification listener/notification harvesting.
- Native device-control features unrelated to business operations.

The UJANG application remains usable on Android through its responsive web/TWA interface. Android is a client platform, not an operating domain for UJANG.

## Governance and implementation boundaries
- Owner Authority, approval gates, fail-closed policy, RLS, audit logs and Emergency STOP remain mandatory.
- Do not treat UI presence as proof of backend execution.
- Distinguish CREATED, EXECUTED, TESTED, VERIFIED and PRODUCTION-READY.
- Real opportunities require source evidence; demo records must never be represented as customers or revenue.
- HRD and APK Profil Karyawan remain permanently excluded.
- This scope change is UI/product-surface work only. Internal native bridge/backend code is retained temporarily until its dependencies are proven safe to remove.
- No Production database migrations, data deletion, merge or deployment are included in this branch.
