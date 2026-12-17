grant select on public.ujang_telegram_events to authenticated;
create policy "UJANG Owner reads Telegram events" on public.ujang_telegram_events
for select to authenticated using (
  owner_id = (select auth.uid()) and owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'
);
