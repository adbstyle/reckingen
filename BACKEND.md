# Anmeldungen: Supabase und Mailversand

Das Formular schickt jede Anmeldung an eine kleine Funktion bei Supabase
(Datenbank in Zürich). Sie prüft und speichert die Anmeldung, antwortet sofort
und verschickt die Mails danach über ein Google-Skript von
adrian.bader@gmail.com. Die Belegung pro Nacht kommt direkt aus der
Datenbank. Von Hand nachführen muss niemand etwas.

Bis Dezember 2026 lief alles über ein Google Sheet mit Apps Script. Das war
zu langsam (4–7 Sekunden pro Anmeldung). Warum und wie umgebaut wurde:
[docs/superpowers/specs/2026-12-09-supabase-backend-design.md](docs/superpowers/specs/2026-12-09-supabase-backend-design.md).

## Was es kann

- **Anmelden:** pro Person Name, Alterskategorie, Nächte und Bettwäsche.
- **Bestätigen per Link:** Nach dem Absenden bekommt die Familie eine Mail mit einem Link (ohne Namen, ohne Text aus dem Formular). Der Link zeigt die Angaben, erst der Knopf «Anmeldung bestätigen» macht sie fest (Mailprogramme, die Links vorab öffnen, bestätigen so nichts). Danach gilt der Link nicht mehr. Vorher belegt sie keine Betten, und das Team bekommt nichts. Wer nicht klickt, verfällt nach 7 Tagen. So kann niemand mit einer fremden Mailadresse Betten belegen oder in eine Mail von uns schreiben.
- **Mail mit Buchungsnummer** (z. B. `R27-K3F3M6`) nach dem Klick, dazu eine Kopie ans Team (`team_mails`).
- **Eine Buchung pro Mailadresse.** Bei einer zweiten Anmeldung mit derselben Adresse kommt keine zweite Buchung, sondern die bestehende Nummer per Mail.
- **Ändern und abmelden** mit Buchungsnummer und Mailadresse, Link in jeder Mail.
- **Nummer vergessen?** Die Seite verrät dabei nie, ob eine Adresse angemeldet ist.
- **Warteliste** pro Nacht, sobald alle 45 Betten belegt sind. Auch bei zwei gleichzeitigen Anmeldungen bekommt nur eine den letzten Platz.
- **Team-Ansicht** (`team.html`, mit Passwort): alle Anmeldungen, Belegung, Allergien, Export fürs Abrechnungs-Excel, und Mails, die nicht rausgingen.

## Die Teile

| Teil | Wo | Aufgabe |
|---|---|---|
| Datenbank | Supabase-Projekt «reckingen», [supabase/migrations/](supabase/migrations/) | Buchungen, Mail-Warteschlange, Zähler. Von aussen nur `belegung()` lesbar. |
| Funktion «anmeldung» | [supabase/functions/anmeldung/](supabase/functions/anmeldung/) | Anmelden, Ändern, Abmelden, Team-Ansicht, Mails in die Warteschlange und verschicken. Regeln und Mailtexte in `logik.ts`, Lagerdaten in `lager.ts`. |
| Mail-Skript | Apps Script «Reckingen 27 Mailversand», [backend/mail/](backend/mail/) | Verschickt fertige Mails über Gmail. Kennt keine Anmeldungen. |
| Nachholen | pg_cron alle 10 Minuten | Mails, die nicht rausgingen, nochmals versuchen (bis 5 Mal). |
| Aufräumen | pg_cron stündlich | Abgelaufene Zähler und unbestätigte Anmeldungen älter als 7 Tage löschen. |
| Wachhalten | [.github/workflows/wachhalten.yml](.github/workflows/wachhalten.yml) | Täglicher Abruf, damit das Gratisprojekt nicht einschläft. Braucht die Repo-Variablen `SUPABASE_PROJEKT` und `SUPABASE_SCHLUESSEL`. |

## Einrichten (einmalig)

Diese Schritte macht Adrian selbst. Passwörter und Schlüssel tippt Claude nicht ein.

1. **Gmail erlauben:** Das Mail-Skript öffnen
   (<https://script.google.com/d/12OZpeFppUdfvFUSvXb_rC7_BnOCFja4LAn-cuBupU6gqQ2gRohBCGCRf/edit>),
   oben die Funktion `einrichten` wählen, ▶ **Ausführen** und die Berechtigung
   «E-Mails in Ihrem Namen senden» erlauben.
2. **Schlüssel für den Mailversand** erzeugen, zum Beispiel im Terminal mit
   `openssl rand -hex 32`, und an zwei Orten eintragen:
   - im Mail-Skript unter **Projekteinstellungen → Skripteigenschaften** als `MAIL_SCHLUESSEL`;
   - bei Supabase unter **Edge Functions → Secrets** als `MAIL_SCHLUESSEL`.
3. **Team-Passwort** bei Supabase unter **Edge Functions → Secrets** als
   `TEAM_PASSWORT` eintragen (darf das bisherige sein).
4. Claude kann danach testen, ob Mails rausgehen.

In der Tabelle `einstellungen` stehen ausserdem `mail_url` (Adresse des
Mail-Skripts, endet auf `/exec`) und `functions_url`
(`https://<ref>.supabase.co/functions/v1/anmeldung`, fürs Nachholen per
pg_cron). Beides trägt Claude beim Einrichten ein.

Die Adressen fürs Team stehen nicht im Code, sondern in der Datenbank
(Tabelle `einstellungen`, Zeile `team_mails`, mit Komma getrennt). Ändern im
Supabase-Dashboard unter **Table Editor → einstellungen**.

## Ändern am Code

- **Funktion:** `deno test --allow-read supabase/functions/anmeldung/` prüft
  die Regeln gegen die Ergebnisse der früheren Google-Version
  (`logik_erwartet.json`) und gegen `config.js`. Nach dem Nachführen von
  `lager.ts` die Datei neu erzeugen: `deno run -A supabase/tests/erwartet_erzeugen.ts`
  (holt die alte `Code.gs` aus dem Git-Verlauf und setzt die neuen Lagerdaten ein).
  `supabase/tests/integration_test.ts` spielt den ganzen Ablauf gegen ein
  lokales Postgres durch (Anleitung oben in der Datei). Hochladen mit der
  Supabase-CLI (`supabase functions deploy anmeldung`; `supabase/config.toml`
  schaltet die JWT-Prüfung ab, die Funktion prüft selbst) oder durch Claude.
- **Lagerdaten jedes Jahr:** `config.js` und `supabase/functions/anmeldung/lager.ts`
  anpassen (der Test vergleicht sie), dazu in der Datenbank die Tabelle
  `public.lager` im SQL-Editor nachführen, zum Beispiel
  `update public.lager set von = '2028-07-29', naechte = 7, ohne_bett = '{kleinkind}';`.
  Die Migration `001_anmeldung.sql` nicht ändern, sie ist schon eingespielt.
  Neue Kategorien ohne eigenes Bett (`logis: false`) gehören in `ohne_bett`.
- **Mail-Skript:** `backend/mail/deploy.sh` lädt es hoch, die Adresse bleibt gleich.
- **Reihenfolge beim Hochladen:** erst Migration, dann Funktion, dann Seite
  (Push). Die Funktion lehnt neue Anmeldungen von Seiten ohne `v: 2` ab, damit
  eine alte Seite im Browser-Cache nicht «angemeldet» anzeigt.

## Seite umstellen

In `config.js`:

```js
anmeldung: {
  modus: "supabase",
  projekt: "https://<ref>.supabase.co",
  schluessel: "<öffentlicher Schlüssel (publishable/anon)>",
},
```

Der öffentliche Schlüssel darf ins Repo, er öffnet nur `belegung()`.

## Vor dem Livegang

[supabase/reset_vor_livegang.sql](supabase/reset_vor_livegang.sql) im
Supabase-SQL-Editor ausführen: löscht alle Test-Anmeldungen, und die laufende
Nummer (ID im Abrechnungs-Excel) beginnt wieder bei 1.

## Abrechnung

In der Team-Ansicht unter «Für die Abrechnung»: **Übernachtungen kopieren**
und im Abrechnungs-Excel im Blatt «Übernachtungen» auf A6 einfügen. Darunter
stehen Bettwäsche-Sets und Kurtaxe-Nächte pro Familie für das Blatt «Abrechnung».

## Ausprobieren ohne Server

Mit `modus: "simulation"` in `config.js` bleibt alles im eigenen Browser. Die
Mails erscheinen in der Team-Ansicht unter «Postfach», dort gibt es auch
Beispieldaten.

## Grenzen

- **Mail-Kontingent:** Gmail erlaubt rund 100 Empfänger pro Tag. Wird es knapp, kommen die Team-Kopien später; Mails an Familien haben Vorrang.
- **Mails kommen ein paar Sekunden nach dem Absenden bzw. dem Klick.** Das Mail-Skript merkt sich jede verschickte Mail zwei Tage lang und schickt sie in dieser Zeit nicht nochmals. Geht eine auch nach 5 Versuchen nicht raus, steht sie in der Team-Ansicht unter «Mails, die nicht rausgingen».
- **`anmeldeschluss`** in `lager.ts`: danach keine neuen Anmeldungen mehr, Ändern und Abmelden geht weiter.
- **`maxNeuProStunde`:** höchstens 30 neue Anmeldungen pro Stunde insgesamt und 10 pro Gerät (Schutz gegen Bots).
- **Link zum Bestätigen:** höchstens einer pro Adresse alle 10 Minuten. Wer in der Zeit mit derselben Adresse nochmals abschickt, bekommt einen Hinweis, und die Angaben bleiben, wie sie sind. Danach ersetzt ein neues Abschicken die Angaben samt Link (das zählt nicht als neue Anmeldung). Plätze und Warteliste werden erst beim Bestätigen vergeben.
- **Änderungen:** werden immer gespeichert, Mails dazu gehen höchstens 5 pro Buchung und Stunde raus. Eine noch nicht verschickte Mail an die Familie fällt weg, wenn eine neuere kommt.
- **Team-Kopie:** höchstens 20 Adressen in `team_mails`.
- **Fehlversuche:** 10 falsche Kombinationen von Nummer und Mail pro Adresse und Gerät (50 insgesamt), dann eine Stunde Pause. Team-Passwort: 20 Fehlversuche pro Gerät (200 insgesamt), dann 15 Minuten Pause.
- **Wer ist angemeldet?** Wer eine Mailadresse ins Formular tippt, sieht, ob es dazu schon eine Anmeldung gibt. Das ist der Preis für «eine Buchung pro Mail». Die Nummer selbst geht immer nur an die Mailadresse.

## Datenschutz

Seite und Repo enthalten keine Anmeldedaten. Namen, Alterskategorien,
Allergien und Mailadressen liegen nur in der Datenbank in Zürich; mit dem
öffentlichen Schlüssel in `config.js` lässt sich nur `belegung()` abrufen (Zahlen
pro Nacht). Die Mailtexte gehen beim Versand durch das Google-Skript und Gmail.
Buchungsnummern sind zufällig, eine Buchung öffnet nur, wer Nummer und
Mailadresse kennt. Vom Link zum Bestätigen bleibt nach dem Versand in der
Datenbank nur eine Prüfsumme.
