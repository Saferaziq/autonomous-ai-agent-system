-- UJANG-only operational observability and social inbox foundation.
-- This migration creates only ujang_* objects. It does not touch shared HRD/Kasir resources.
begin;

create table if not exists public.ujang_social_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  provider text not null check (provider in ('META','FACEBOOK','INSTAGRAM','WHATSAPP','TIKTOK','LINKEDIN','YOUTUBE','TELEGRAM','X','GOOGLE_BUSINESS_PROFILE','PINTEREST')),
  external_account_id text not null,
  display_name text not null default '',
  status text not null default 'NOT_CONFIGURED' check (status in ('NOT_CONFIGURED','NEEDS_AUTH','CONNECTING','CONNECTED','DEGRADED','REAUTH_REQUIRED','RATE_LIMITED','ERROR','DISABLED')),
  granted_scopes text[] not null default '{}',
  capabilities jsonb not null default '{}'::jsonb,
  token_expires_at timestamptz,
  last_tested_at timestamptz,
  last_webhook_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_id, provider, external_account_id)
);

create table if not exists public.ujang_social_conversations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  social_account_id uuid not null references public.ujang_social_accounts(id) on delete cascade,
  provider text not null,
  external_conversation_id text not null,
  contact_external_id text,
  contact_name text not null default '',
  status text not null default 'OPEN' check (status in ('OPEN','PENDING','CLOSED','ARCHIVED')),
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_at timestamptz,
  last_message_preview text not null default '',
  assigned_agent_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_id, provider, social_account_id, external_conversation_id)
);

create table if not exists public.ujang_social_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  conversation_id uuid not null references public.ujang_social_conversations(id) on delete cascade,
  provider text not null,
  external_message_id text not null,
  direction text not null check (direction in ('INBOUND','OUTBOUND')),
  actor_type text not null check (actor_type in ('CONTACT','OWNER','AGENT','SYSTEM')),
  actor_id text,
  message_type text not null default 'TEXT',
  body text not null default '',
  media jsonb not null default '[]'::jsonb,
  delivery_status text not null default 'RECEIVED' check (delivery_status in ('QUEUED','SENT','DELIVERED','READ','RECEIVED','FAILED','UNKNOWN')),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failure_code text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(owner_id, provider, external_message_id)
);

create table if not exists public.ujang_social_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  provider text not null,
  social_account_id uuid references public.ujang_social_accounts(id) on delete set null,
  external_event_id text not null,
  event_type text not null,
  processing_status text not null default 'RECEIVED' check (processing_status in ('RECEIVED','PROCESSING','PROCESSED','DUPLICATE','FAILED','DEAD_LETTER')),
  conversation_id uuid references public.ujang_social_conversations(id) on delete set null,
  message_id uuid references public.ujang_social_messages(id) on delete set null,
  correlation_id text,
  sanitized_payload jsonb not null default '{}'::jsonb,
  error_code text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique(owner_id, provider, external_event_id)
);

create table if not exists public.ujang_agent_execution_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  task_id uuid,
  agent_id uuid,
  workflow_run_id uuid,
  node_run_id uuid,
  correlation_id text not null,
  event_type text not null check (event_type in ('TASK_RECEIVED','AGENT_ASSIGNED','NODE_STARTED','TOOL_STARTED','APPROVAL_REQUIRED','APPROVAL_GRANTED','APPROVAL_DENIED','TOOL_FINISHED','NODE_FINISHED','RETRY_SCHEDULED','TASK_BLOCKED','TASK_FAILED','QA_PASSED','QA_FAILED','TASK_COMPLETED')),
  status text not null default 'RECORDED',
  summary text not null default '',
  evidence_url text,
  safe_metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);

create table if not exists public.ujang_workflow_definitions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  workflow_key text not null,
  name text not null,
  description text not null default '',
  version integer not null default 1 check (version > 0),
  status text not null default 'DRAFT' check (status in ('DRAFT','TESTING','ACTIVE','PAUSED','ARCHIVED')),
  definition jsonb not null default '{"nodes":[],"edges":[]}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_id, workflow_key, version)
);

create table if not exists public.ujang_workflow_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  workflow_id uuid not null references public.ujang_workflow_definitions(id) on delete restrict,
  workflow_version integer not null,
  task_id uuid,
  correlation_id text not null unique,
  trigger_type text not null default 'MANUAL',
  status text not null default 'QUEUED' check (status in ('QUEUED','RUNNING','WAITING_APPROVAL','SUCCEEDED','FAILED','CANCELLED','STOPPED')),
  started_at timestamptz,
  finished_at timestamptz,
  error_code text,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.ujang_workflow_node_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  workflow_run_id uuid not null references public.ujang_workflow_runs(id) on delete cascade,
  node_id text not null,
  node_type text not null,
  execution_order integer not null,
  status text not null default 'PENDING' check (status in ('PENDING','RUNNING','WAITING_APPROVAL','SUCCEEDED','FAILED','SKIPPED','STOPPED')),
  input_summary jsonb not null default '{}'::jsonb,
  output_summary jsonb not null default '{}'::jsonb,
  evidence_url text,
  error_code text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  unique(workflow_run_id, node_id, execution_order)
);

create index if not exists idx_ujang_social_conversations_owner_activity
  on public.ujang_social_conversations(owner_id, last_message_at desc);
create index if not exists idx_ujang_social_messages_conversation_time
  on public.ujang_social_messages(owner_id, conversation_id, created_at);
create index if not exists idx_ujang_social_events_status
  on public.ujang_social_events(owner_id, processing_status, received_at);
create index if not exists idx_ujang_agent_events_correlation
  on public.ujang_agent_execution_events(owner_id, correlation_id, occurred_at);
create index if not exists idx_ujang_workflow_runs_owner_created
  on public.ujang_workflow_runs(owner_id, created_at desc);
create index if not exists idx_ujang_workflow_node_runs_order
  on public.ujang_workflow_node_runs(owner_id, workflow_run_id, execution_order);

do $$
declare t text;
begin
  foreach t in array array[
    'ujang_social_accounts',
    'ujang_social_conversations',
    'ujang_social_messages',
    'ujang_social_events',
    'ujang_agent_execution_events',
    'ujang_workflow_definitions',
    'ujang_workflow_runs',
    'ujang_workflow_node_runs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_select', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid()) = owner_id)', t || '_owner_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_insert', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = owner_id)', t || '_owner_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_update', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)', t || '_owner_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_delete', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select auth.uid()) = owner_id)', t || '_owner_delete', t);
  end loop;
end $$;

grant select, insert, update, delete on
  public.ujang_social_accounts,
  public.ujang_social_conversations,
  public.ujang_social_messages,
  public.ujang_social_events,
  public.ujang_agent_execution_events,
  public.ujang_workflow_definitions,
  public.ujang_workflow_runs,
  public.ujang_workflow_node_runs
to authenticated;

commit;
