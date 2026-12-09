-- Anmeldungen Reckingen auf Supabase.
-- Zugriff von aussen nur über die Edge Function «anmeldung» (Service-Rolle)
-- und die öffentliche Funktion belegung() (nur Zahlen pro Nacht).

-- Lagerdaten, die auch die Datenbank braucht (für belegung()).
-- Gleiche Werte wie LAGER in supabase/functions/anmeldung/lager.ts und config.js.
create table public.lager (
  id boolean primary key default true check (id),
  von date not null,
  naechte int not null check (naechte between 1 and 14),
  -- Kategorien ohne eigenes Bett (logis: false), zählen nicht zur Belegung.
  ohne_bett text[] not null
);
insert into public.lager (von, naechte, ohne_bett) values ('2027-07-31', 7, '{kleinkind}');

-- Nicht-geheime Einstellungen der Edge Function (nicht im öffentlichen Repo):
-- team_mails (Komma-Liste), mail_url (Web-App-URL des Mail-Skripts).
create table public.einstellungen (
  schluessel text primary key,
  wert text not null default ''
);
insert into public.einstellungen (schluessel) values ('team_mails'), ('mail_url');
-- functions_url: https://<ref>.supabase.co/functions/v1/anmeldung (für das Nachholen per pg_cron)
insert into public.einstellungen (schluessel) values ('functions_url');

-- Eine Zeile pro Buchung. «daten» ist die ganze Buchung wie früher im Sheet
-- (kontakt, personen, essen, bemerkung, warteliste, schaetzung, provisorisch).
create sequence public.lfd_seq;  -- ID fürs Abrechnungs-Excel, nie wiederverwendet
create table public.anmeldungen (
  nummer    text primary key check (nummer ~ '^R\d\d-[A-Z0-9]{6}$'),
  lfd       int not null unique default nextval('public.lfd_seq'),
  status    text not null default 'aktiv' check (status in ('aktiv', 'storniert')),
  mail      text not null,
  daten     jsonb not null,
  erstellt  timestamptz not null default now(),
  geaendert timestamptz not null default now()
);
alter sequence public.lfd_seq owned by public.anmeldungen.lfd;
-- Eine aktive Buchung pro Mailadresse.
create unique index anmeldungen_mail_aktiv on public.anmeldungen (mail) where status = 'aktiv';

-- Warteschlange für Mails. Die Edge Function legt sie im selben Schritt wie
-- die Buchung an und verschickt sie danach über das Mail-Skript (Gmail).
create table public.mails (
  id        bigint generated always as identity primary key,
  erstellt  timestamptz not null default now(),
  nummer    text,
  art       text not null check (art in ('teilnehmende', 'team')),
  an        text not null,
  betreff   text not null,
  text      text not null,
  status    text not null default 'offen' check (status in ('offen', 'unterwegs', 'gesendet', 'fehlgeschlagen', 'ersetzt')),
  versuche  int not null default 0,
  naechster timestamptz not null default now(),
  fehler    text
);
create index mails_faellig on public.mails (naechster) where status in ('offen', 'unterwegs');

-- Zähler für Begrenzungen (Fehlversuche, neue Buchungen pro Stunde, Passwort).
create table public.zaehler (
  schluessel text primary key,
  n          int not null,
  bis        timestamptz not null
);

-- Niemand ausser der Service-Rolle sieht oder ändert die Tabellen.
alter table public.lager enable row level security;
alter table public.einstellungen enable row level security;
alter table public.anmeldungen enable row level security;
alter table public.mails enable row level security;
alter table public.zaehler enable row level security;
revoke all on public.lager, public.einstellungen, public.anmeldungen, public.mails, public.zaehler from anon, authenticated;
revoke all on sequence public.lfd_seq from anon, authenticated;

-- Belegung pro Nacht: Personen mit Bett (Kategorie nicht in lager.ohne_bett) aus aktiven
-- Buchungen, ohne Nächte auf der Warteliste. Gleiche Regel wie belegung_ in Code.gs.
create function public.belegung()
returns int[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_agg(coalesce(z.n, 0) order by g.i)
  from public.lager l
  cross join lateral generate_series(0, l.naechte - 1) as g(i)
  left join lateral (
    select count(*)::int as n
    from public.anmeldungen a
    cross join lateral jsonb_array_elements(a.daten -> 'personen') as p(person)
    where a.status = 'aktiv'
      and coalesce(p.person ->> 'kat', '') <> all (l.ohne_bett)
      and coalesce((p.person -> 'naechte' ->> g.i)::int, 0) = 1
      and not coalesce(a.daten -> 'warteliste', '[]'::jsonb) ? to_char(l.von + g.i, 'YYYY-MM-DD')
  ) z on true;
$$;
revoke all on function public.belegung() from public;
grant execute on function public.belegung() to anon, authenticated, service_role;
