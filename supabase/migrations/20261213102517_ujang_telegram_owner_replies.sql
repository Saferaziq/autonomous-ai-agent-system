alter table public.ujang_telegram_events
  add column private_chat_id bigint check (private_chat_id > 0);

create table public.ujang_telegram_replies (
  owner_id uuid not null,
  bot_id text not null,
  inbound_update_id bigint not null,
  body text not null check (length(body) between 1 and 4000),
  status text not null check (status in ('PENDING','SENT','FAILED','UNKNOWN')),
  telegram_message_id bigint,
  created_at timestamptz not null default now(),
  primary key (owner_id, bot_id, inbound_update_id),
  foreign key (owner_id, bot_id, inbound_update_id)
    references public.ujang_telegram_events (owner_id, bot_id, update_id)
);
alter table public.ujang_telegram_replies enable row level security;
revoke all on public.ujang_telegram_replies from public, anon, authenticated;
grant select, insert on public.ujang_telegram_replies to authenticated;
grant update (status, telegram_message_id) on public.ujang_telegram_replies to authenticated;
create policy "UJANG Owner reads Telegram replies" on public.ujang_telegram_replies
for select to authenticated using (owner_id = (select auth.uid()) and owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37');
create policy "UJANG Owner reserves Telegram replies" on public.ujang_telegram_replies
for insert to authenticated with check (owner_id = (select auth.uid()) and owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'
  and status = 'PENDING' and telegram_message_id is null);
create policy "UJANG Owner records Telegram result" on public.ujang_telegram_replies
for update to authenticated using (owner_id = (select auth.uid()) and owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37' and status = 'PENDING')
with check (owner_id = (select auth.uid()) and owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37' and
  ((status = 'SENT' and telegram_message_id > 0) or (status in ('FAILED','UNKNOWN') and telegram_message_id is null)));
