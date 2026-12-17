grant select, insert, update on public.ujang_telegram_webhook_config to authenticated;
create policy "UJANG Owner reads Telegram verifier" on public.ujang_telegram_webhook_config
for select to authenticated using (owner_id = (select auth.uid()) and owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37');
create policy "UJANG Owner inserts Telegram verifier" on public.ujang_telegram_webhook_config
for insert to authenticated with check (owner_id = (select auth.uid()) and owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37');
create policy "UJANG Owner updates Telegram verifier" on public.ujang_telegram_webhook_config
for update to authenticated using (owner_id = (select auth.uid()) and owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37')
with check (owner_id = (select auth.uid()) and owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37');
