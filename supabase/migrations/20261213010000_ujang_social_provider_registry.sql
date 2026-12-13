begin;
alter table public.ujang_social_accounts
  drop constraint if exists ujang_social_accounts_provider_check;
alter table public.ujang_social_accounts
  add constraint ujang_social_accounts_provider_check
  check (provider in (
    'META','FACEBOOK','INSTAGRAM','WHATSAPP','TIKTOK','LINKEDIN','YOUTUBE',
    'TELEGRAM','X','THREADS','DISCORD','GMAIL','GOOGLE_BUSINESS_PROFILE','PINTEREST'
  ));
commit;