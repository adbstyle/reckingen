-- Vor dem Livegang einmal ausführen: löscht alle Testdaten.
-- Buchungen, Mail-Warteschlange und Zähler weg, lfd beginnt wieder bei 1.
-- Einstellungen (team_mails, mail_url) bleiben.
truncate public.anmeldungen, public.mails, public.zaehler restart identity;
select setval('public.lfd_seq', 1, false);
