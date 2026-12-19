begin;

create table if not exists public.ujang_market_research_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null,
  request_id uuid not null,
  region text not null check (char_length(region) between 2 and 80),
  report jsonb not null,
  created_at timestamptz not null default now(),
  unique (owner_id, request_id),
  unique (owner_id, id)
);
alter table public.ujang_market_research_runs enable row level security;
revoke all on public.ujang_market_research_runs from public, anon, authenticated;
grant select, insert on public.ujang_market_research_runs to authenticated;
create policy nxa_market_read_owner on public.ujang_market_research_runs for select to authenticated
  using (owner_id = (select auth.uid()));
create policy nxa_market_insert_owner on public.ujang_market_research_runs for insert to authenticated
  with check (owner_id = (select auth.uid()));

create table if not exists public.ujang_campaign_outcomes (
  owner_id uuid not null,
  research_id uuid not null,
  channel text not null check (channel in ('linkedin','instagram','website','email','direct_b2b')),
  qualified integer not null check (qualified between 0 and 1000000),
  demos integer not null check (demos >= 0 and demos <= qualified),
  sales integer not null check (sales >= 0 and sales <= demos),
  updated_at timestamptz not null default now(),
  primary key (owner_id, research_id, channel),
  foreign key (owner_id, research_id) references public.ujang_market_research_runs(owner_id,id)
);
alter table public.ujang_campaign_outcomes enable row level security;
revoke all on public.ujang_campaign_outcomes from public, anon, authenticated;
grant select, insert, update on public.ujang_campaign_outcomes to authenticated;
create policy nxa_outcome_read_owner on public.ujang_campaign_outcomes for select to authenticated
  using (owner_id = (select auth.uid()));
create policy nxa_outcome_insert_owner on public.ujang_campaign_outcomes for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy nxa_outcome_update_owner on public.ujang_campaign_outcomes for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

commit;
