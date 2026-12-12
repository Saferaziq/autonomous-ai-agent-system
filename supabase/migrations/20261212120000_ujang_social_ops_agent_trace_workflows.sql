-- UJANG-only social operations, agent trace and visual workflow persistence.
-- Apply only after reviewing the target Supabase project and validating isolation.
-- No HRD, employee, Kasir, restaurant, or shared application tables are referenced.
begin;

grant usage on schema public to authenticated;

create table if not exists public.ujang_social_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  provider text not null check (provider in ('META','FACEBOOK','INSTAGRAM','WHATSAPP','TIKTOK','LINKEDIN','YOUTUBE','TELEGRAM','X','GOOGLE_BUSINESS_PROFILE','PINTEREST')),
  external_account_id text,
  account_name text,
  connection_status text not null default 'NOT_CONFIGURED'
    check (connection_status in ('NOT_CONFIGURED','NEEDS_AUTH','CONNECTING','CONNECTED','DEGRADED','REAUTH_REQUIRED','RATE_LIMITED','ERROR','DISABLED')),
  granted_scopes text[] not null default '{}',
  secret_refs jsonb not null default '{}'::jsonb,
  capabilities jsonb not null default '{}'::jsonb,
  webhook_status text not null default 'NOT_CONFIGURED',
  last_tested_at timestamptz,
  last_success_at timestamptz,
  token_expires_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, provider, external_account_id)
);

create table if not exists public.ujang_social_conversations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  social_account_id uuid not null references public.ujang_social_accounts(id) on delete cascade,
  provider text not null,
  external_conversation_id text not null,
  contact_external_id text,
  contact_name text,
  subject text,
  status text not null default 'OPEN' check (status in ('OPEN','PENDING','CLOSED','ARCHIVED')),
  unread_count integer not null default 0 check (unread_count >= 0),
  assigned_agent_id uuid,
  assigned_to text,
  last_message_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, provider, social_account_id, external_conversation_id)
);

create table if not exists public.ujang_social_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  conversation_id uuid not null references public.ujang_social_conversations(id) on delete cascade,
  social_account_id uuid not null references public.ujang_social_accounts(id) on delete cascade,
  provider text not null,
  external_message_id text,
  idempotency_key text not null,
  direction text not null check (direction in ('INBOUND','OUTBOUND')),
  actor_type text not null default 'CONTACT' check (actor_type in ('CONTACT','OWNER','AGENT','SYSTEM')),
  actor_id text,
  content text,
  media jsonb not null default '[]'::jsonb,
  delivery_status text not null default 'RECEIVED'
    check (delivery_status in ('RECEIVED','QUEUED','SENT','DELIVERED','READ','FAILED','UNKNOWN')),
  provider_event_id text,
  task_id uuid,
  workflow_run_id uuid,
  correlation_id text,
  error_code text,
  error_summary text,
  provider_timestamp timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, idempotency_key)
);
create unique index if not exists ujang_social_messages_provider_id_uq
  on public.ujang_social_messages(owner_id, provider, social_account_id, external_message_id)
  where external_message_id is not null;
create index if not exists ujang_social_conversations_recent_idx
  on public.ujang_social_conversations(owner_id, social_account_id, last_message_at desc);
create index if not exists ujang_social_messages_conversation_idx
  on public.ujang_social_messages(owner_id, conversation_id, created_at);

create table if not exists public.ujang_agent_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  task_id uuid,
  agent_id uuid,
  workflow_run_id uuid,
  node_run_id uuid,
  correlation_id text not null,
  event_key text not null,
  event_type text not null check (event_type in (
    'TASK_RECEIVED','AGENT_ASSIGNED','AGENT_STARTED','NODE_STARTED','TOOL_STARTED',
    'APPROVAL_REQUIRED','APPROVAL_GRANTED','APPROVAL_DENIED','TOOL_SUCCEEDED',
    'TOOL_FAILED','RETRY_SCHEDULED','QA_PASSED','QA_FAILED','TASK_COMPLETED',
    'TASK_FAILED','TASK_BLOCKED','TASK_STOPPED'
  )),
  actor_type text not null default 'SYSTEM',
  actor_id text,
  summary text not null,
  evidence_url text,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (owner_id, correlation_id, event_key)
);
create index if not exists ujang_agent_events_task_idx
  on public.ujang_agent_events(owner_id, task_id, occurred_at);

create table if not exists public.ujang_workflow_definitions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  name text not null,
  description text,
  status text not null default 'DRAFT' check (status in ('DRAFT','TESTING','READY','ACTIVE','PAUSED','ARCHIVED')),
  definition jsonb not null default '{"nodes":[],"edges":[]}'::jsonb,
  current_version integer not null default 1 check (current_version > 0),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.ujang_workflow_versions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  workflow_id uuid not null references public.ujang_workflow_definitions(id) on delete cascade,
  version integer not null check (version > 0),
  definition jsonb not null,
  change_summary text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (owner_id, workflow_id, version)
);
create table if not exists public.ujang_workflow_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  workflow_id uuid not null references public.ujang_workflow_definitions(id) on delete restrict,
  workflow_version integer not null,
  task_id uuid,
  correlation_id text not null,
  trigger_type text not null default 'MANUAL',
  status text not null default 'QUEUED' check (status in ('QUEUED','RUNNING','WAITING_APPROVAL','SUCCEEDED','FAILED','CANCELLED','STOPPED')),
  input jsonb not null default '{}'::jsonb,
  output jsonb not null default '{}'::jsonb,
  error_summary text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, correlation_id)
);
create table if not exists public.ujang_workflow_node_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  workflow_run_id uuid not null references public.ujang_workflow_runs(id) on delete cascade,
  node_id text not null,
  node_type text not null,
  status text not null default 'PENDING' check (status in ('PENDING','RUNNING','WAITING_APPROVAL','SUCCEEDED','FAILED','SKIPPED','STOPPED')),
  input_summary jsonb not null default '{}'::jsonb,
  output_summary jsonb not null default '{}'::jsonb,
  error_summary text,
  attempt integer not null default 1 check (attempt > 0),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, workflow_run_id, node_id, attempt)
);

do $$
declare t text;
begin
  foreach t in array array[
    'ujang_social_accounts','ujang_social_conversations','ujang_social_messages',
    'ujang_agent_events','ujang_workflow_definitions','ujang_workflow_versions',
    'ujang_workflow_runs','ujang_workflow_node_runs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', 'ujang_owner_all_' || t, t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)',
      'ujang_owner_all_' || t, t
    );
  end loop;
end $$;

commit;
