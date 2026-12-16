# Review: draft agent and skill records
Do not merge or deploy the entire feature branch 3e3a559. It carries an older
dashboard bundle than the live one. Its create_agent and create_skill immediately
insert ACTIVE rows from chat, weaken the agent approval policy, and its
queue_dev_goal accepts caller-provided checks and enqueues live worker tasks.
Untrusted goal text and commands are not a safe execution contract.

This review packages just an isolated registry staging helper with no API,
UI, worker, shell, webhook or production wiring. Agent records must start
DISABLED with no permissions; skills start DRAFT. Do not accept active status,
custom roles, scopes, models, executable code or free-form commands. The helper
does not create a queued goal or activate an entity.

Before integration onto the existing Vercel live bundle, use a server-owned
approval bound to the exact proposal and authenticated owner, recheck STOP
server-side, and enforce uniqueness and owner scope in the insert adapter.
Session, approval and STOP arguments are trusted server objects, never body
fields. Audit is append-only. Exercise real database constraints and negative
approval cases on staging without production secrets, then test the current UI
without replacing the existing R4 asset or features.
