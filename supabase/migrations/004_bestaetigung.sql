-- Neue Anmeldungen gelten erst, wenn die Familie den Link in der Mail anklickt.
-- Bis dahin: Status «unbestaetigt», keine Plätze, keine Team-Mail, keine lfd.

alter table public.anmeldungen drop constraint anmeldungen_status_check;
alter table public.anmeldungen add constraint anmeldungen_status_check
  check (status in ('unbestaetigt', 'aktiv', 'storniert'));

-- lfd erst beim Bestätigen, damit verfallene Anmeldungen keine Lücken in die
-- Abrechnungsnummern reissen. Die Funktion setzt lfd selbst (null bzw. nextval).
-- Der Vorgabewert bleibt, damit die alte Funktion bis zum Hochladen der neuen
-- weiter Anmeldungen speichern kann.
alter table public.anmeldungen alter column lfd drop not null;
alter table public.anmeldungen add constraint anmeldungen_lfd_check
  check (status = 'unbestaetigt' or lfd is not null);

-- Prüfsumme (SHA-256, hex) des Links aus der Mail. Der Link selbst steht nur in der Mail.
alter table public.anmeldungen add column token text unique;

-- Höchstens eine unbestätigte Anmeldung pro Mailadresse.
create unique index anmeldungen_mail_unbestaetigt on public.anmeldungen (mail) where status = 'unbestaetigt';

-- belegung() zählt schon nur status = 'aktiv', bleibt unverändert.

-- Unbestätigte nach 7 Tagen löschen (stündlich). Lokal ohne pg_cron übersprungen.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'unbestaetigte-loeschen',
      '17 * * * *',
      $job$ delete from public.anmeldungen where status = 'unbestaetigt' and erstellt < now() - interval '7 days' $job$
    );
  end if;
end $$;
