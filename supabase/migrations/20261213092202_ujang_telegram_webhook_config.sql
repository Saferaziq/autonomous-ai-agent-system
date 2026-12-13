create table public.ujang_telegram_webhook_config (
  owner_id uuid primary key,
  bot_id text not null check (bot_id ~ '^[0-9]{5,16}$'),
  secret_sha256 text not null check (secret_sha256 ~ '^[a-f0-9]{64}$')
);
alter table public.ujang_telegram_webhook_config enable row level security;
revoke all on public.ujang_telegram_webhook_config from public, anon, authenticated;
grant select, insert, update on public.ujang_telegram_webhook_config to service_role;
