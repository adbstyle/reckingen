-- Alle 10 Minuten fällige Mails nachholen (Mail-Skript war nicht erreichbar o. ä.).
-- __PROJEKT__ beim Einspielen durch die Projekt-URL ersetzen (https://<ref>.supabase.co).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'mails-nachholen',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := '__PROJEKT__/functions/v1/anmeldung',
    body := '{"aktion":"mails"}'::jsonb,
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 60000
  )
  where exists (select 1 from public.mails where status in ('offen', 'unterwegs') and naechster <= now());
  $$
);
