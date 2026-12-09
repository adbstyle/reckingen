-- Alle 10 Minuten fällige Mails nachholen (Mail-Skript war nicht erreichbar o. ä.)
-- und stündlich abgelaufene Zähler löschen.
-- Die Adresse der Funktion steht in public.einstellungen (functions_url);
-- solange sie leer ist, macht der Job nichts.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'mails-nachholen',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := e.wert,
    body := '{"aktion":"mails"}'::jsonb,
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 60000
  )
  from public.einstellungen e
  where e.schluessel = 'functions_url' and e.wert like 'https://%'
    and exists (select 1 from public.mails where status in ('offen', 'unterwegs') and naechster <= now());
  $$
);

select cron.schedule(
  'zaehler-aufraeumen',
  '7 * * * *',
  $$ delete from public.zaehler where bis < now() $$
);
