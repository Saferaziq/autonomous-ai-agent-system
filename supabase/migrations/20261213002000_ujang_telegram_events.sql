create table public.ujang_telegram_events (
 owner_id uuid not null,
 bot_id text not null,
 update_id bigint not null,
 text text not null check (length(text)<=4096),
 created_at timestamptz not null default now(),
 primary key (owner_id,bot_id,update_id)
);
alter table public.ujang_telegram_events enable row level security;
revoke all on public.ujang_telegram_events from public, anon, authenticated;
grant select,insert on public.ujang_telegram_events to service_role;
