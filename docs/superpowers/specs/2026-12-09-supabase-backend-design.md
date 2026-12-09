# Design: Anmeldung auf Supabase, Mails weiter über Gmail

Stand: 2026-12-09. Entscheid Adrian: Supabase, Mails über das bestehende Google-Skript.

## Warum

Die Anmeldung für Reckingen 27 läuft heute über Google Apps Script mit einem Google Sheet als Speicher. Das ist zu langsam. Laut Ausführungsprotokoll braucht Google für einen POST 2–4,5 s und für das reine Lesen der Belegung 1–4 s. Dazu kommen 1–2 s für die Weiterleitung von script.google.com. Ein Tester (Benno) sah nach dem Klick lange nichts und hielt die Anmeldung für fehlgeschlagen. Adrian: «Das geht so nicht.» Mit Google ist das nicht zu beheben, die 1–4 s für einen blossen Lesezugriff sind dessen Untergrenze.

## Ziele

- Anmelden, Ändern und Abmelden geben in unter 1 s eine Antwort, auch nach längerer Ruhe (kein Kaltstart von mehreren Sekunden).
- Die Belegung beim Seitenaufruf ist in unter 0,5 s da.
- Alles, was das Formular und die Team-Ansicht heute können, bleibt erhalten (siehe «Was gleich bleibt»).
- Die Mails gehen weiter von adrian.bader@gmail.com aus, Absendername «Lisa und Angelika, Reckingen 27», Antwort an lisa.anrig@proton.me. Sie kommen ein paar Sekunden nach der Bestätigung auf der Seite.

## Nicht-Ziele

- Kein Google Sheet mehr als Speicher oder Arbeitsfläche (Entscheid Adrian: «Sheet kann weg»). Die Team-Ansicht `team.html` mit ihrem Export ersetzt das Sheet.
- Keine eigene Domain, kein neuer Mail-Dienst (Resend o. ä.). Später möglich, nicht jetzt.
- Kein Umbau des Formulars oder der Team-Ansicht über das hinaus, was der Wechsel braucht.
- Keine Login-Konten für Teilnehmende oder das Team.

## Anti-Ziele (wäre ein Fehlschlag, auch wenn es technisch läuft)

- Personendaten (Kindernamen, Alter, Mail, Telefon) sind öffentlich lesbar, etwa über den anonymen Supabase-Schlüssel im Seitencode.
- Eine Anmeldung geht verloren oder kommt doppelt, weil die Mail scheitert oder zwei Leute gleichzeitig absenden.
- Die Warteliste stimmt nicht, weil zwei gleichzeitige Anmeldungen dieselben letzten Plätze bekommen.
- Das Supabase-Projekt schläft ein (Gratisplan pausiert nach 7 Tagen ohne Aktivität), und die Anmeldung fällt still aus.

## Rahmen

- Statische Seite auf GitHub Pages (adbstyle/reckingen), Vanilla JS ohne Build. Das bleibt so.
- Supabase-Organisation «AdB» (judbevwkrfykthqnyijv). Dort laufen schon die Projekte KIFU und kifu-staging. Ein neues Projekt kostet laut Supabase 0 CHF pro Monat. Für Reckingen kommt ein **eigenes Projekt «reckingen»**, nicht in KIFU hinein.
- Region: **eu-central-2 (Zürich)**, weil es Personendaten von Familien aus der Schweiz sind. Gibt es Zürich in der Organisation nicht, eu-central-1 (Frankfurt).
- Mails: Gmail-Tageskontingent über Apps Script ca. 100. Das reicht bei 45 Plätzen.
- Bestehende Anmeldungen: Im Sheet stehen nur Testanmeldungen (Benno und eventuell Lisa und Angelika). Sie werden nicht übernommen. Vor der Umstellung gibt Adrian Bescheid, falls doch echte dabei sind.

## Ansätze (besprochen)

1. **Supabase, Mails im Hintergrund über das bestehende Google-Skript** (gewählt). Speichern und antworten schnell in Supabase, Gmail bleibt Absender, keine Domain nötig. Dafür hängen die Mails weiter an Google, kommen aber verzögert und blockieren niemanden.
2. Supabase plus Resend mit eigener Domain. Alles an einem Ort. Braucht Domain und Konto, und der Absender ändert sich. Bleibt als späterer Schritt offen.
3. Cloudflare Worker plus D1. Gleich schnell, aber kein verbundenes Konto, und Gmail-Versand von dort ist mühsamer. Kein Vorteil gegenüber 1.
4. (Vorher verworfen) Google behalten und schneller machen, oder das Sheet behalten mit schnellem Vorbau. Höchstens 3 s, oder zwei Systeme.

## Was gleich bleibt (Verhalten, das Code.gs heute hat)

Die Seite spricht nur mit `LAGERLOGIK.speicher` in `lager.js` (`senden`, `laden`, `nummerSenden`, `stornieren`, `belegung`, `alle`). **Die Antwortformen bleiben genau gleich** (`{ ok, nummer, neu, warteliste }`, `grund: "mail-vorhanden" | "nicht-gefunden" | "geschlossen" | "zu-viele-versuche" | "fehler" | "keine-antwort" | "passwort"`). Dann ändern `anmeldung.js` und `team.js` nichts oder fast nichts.

Folgende Regeln aus `backend/Code.gs` werden 1:1 übernommen:

- Prüfung und Bereinigung der Eingaben (`pruefen_`): Mail-Muster, Vor- und Nachname, höchstens 12 Personen, Längen, Steuerzeichen, mindestens eine volljährige Person, jede Person mit Kategorie und mindestens einer Nacht.
- Honeypot `website_url`: still verwerfen und eine Schein-Antwort geben.
- Eine aktive Buchung pro Mailadresse. Bei einer zweiten Anmeldung kommt `mail-vorhanden`, und die bestehende Nummer geht per Mail raus (höchstens einmal pro Adresse und 10 Minuten).
- Buchungsnummer `R27-XXXXXX` aus dem Alphabet ohne 0/O/1/I/L, kryptografisch zufällig, eindeutig.
- Laufende Nummer `lfd` (ID fürs Abrechnungs-Excel), stabil auch nach Abmeldungen, nie wiederverwendet.
- Warteliste pro Nacht: Personen mit Bett (alle ausser Kleinkind) gegen `plaetze` (45), dazu `vonHand`. Gezählt werden alle anderen aktiven Buchungen ohne deren Wartelisten-Nächte.
- Anmeldeschluss (`anmeldeschluss`, heute leer) → `geschlossen`.
- Begrenzungen: höchstens 30 neue Buchungen pro Stunde insgesamt. Höchstens 10 Fehlversuche pro Mailadresse und Stunde beim Öffnen, Ändern und Abmelden. Team-Passwort: nach 20 Fehlversuchen 15 Minuten gesperrt, dazu eine kleine Verzögerung bei falschem Passwort.
- «Nummer vergessen» antwortet immer gleich, ob die Adresse angemeldet ist oder nicht.
- Abmelden setzt `status: "storniert"`. Die Buchung bleibt gespeichert und erscheint in der Team-Ansicht als abgemeldet.
- Mails mit den gleichen Texten wie heute: Bestätigung (neu und Änderung, mit Wartelisten-Absatz und Link), Buchungsnummer, Abmeldung, Team-Kopie an `TEAM_MAILS` (Neue Anmeldung, Änderung, Abmeldung). Der Link «Alle Anmeldungen» in der Team-Mail zeigt neu auf `team.html` statt aufs Sheet.
- Belegung öffentlich nur als Zahlen pro Nacht, ohne Namen.

## Wie es gebaut wird (entschieden)

**Speicher.** Eine Tabelle für Buchungen in Postgres. Die ganze Buchung liegt als JSON wie heute, dazu eigene Spalten für das, wonach gesucht oder sortiert wird (Nummer, Mail, Status, lfd, erstellt, geändert). Kein öffentlicher Lese- oder Schreibzugriff: RLS ist an, und es gibt keine Policy für `anon`.

**Belegung.** Eine öffentliche Datenbankfunktion (RPC, `security definer`) gibt nur die 7 Zahlen zurück. Die Seite ruft sie direkt über die Supabase-REST-Schnittstelle mit dem anonymen Schlüssel auf: schnell, ohne Edge Function.

**Alles andere** (senden, laden, nummer, stornieren, team) läuft über **eine Edge Function** mit derselben Aktions-Schnittstelle wie heute das Apps Script. Der anonyme Schlüssel steht in `config.js`. Er erlaubt nur den Aufruf der Funktion und der Belegungs-RPC.

**Gleichzeitigkeit.** Speichern und Warteliste-Rechnen laufen pro Buchung in einer Transaktion, mit einer Sperre über das ganze Lager (z. B. `pg_advisory_xact_lock`). Zwei gleichzeitige Anmeldungen bekommen also nicht dieselben letzten Plätze. Am einfachsten geht das mit einer Datenbankfunktion, die die Edge Function aufruft.

**Mails.** Nach dem Speichern legt die Edge Function die zu sendenden Mails in eine **Warteschlange-Tabelle** und antwortet sofort. Danach, ohne dass die Seite wartet (`EdgeRuntime.waitUntil`), schickt sie die Mails an das Google-Skript. Das ist ein **neues, eigenes Apps-Script-Projekt «Reckingen Mailversand»** (eigene Web-App-URL = `MAIL_URL`). Das alte Skript bleibt bis nach der Umstellung unverändert, so gibt es keine Lücke. Der Mailversand nimmt `{ an, betreff, text, art }` mit einem geheimen Schlüssel an und verschickt mit `MailApp` wie heute (Absendername und Antwortadresse fix im Skript). `art` ist `teilnehmende` oder `team`. Team-Kopien gehen wie heute nur raus, wenn danach noch Kontingent für 5 weitere Mails übrig ist. Sonst meldet das Skript «zurückgestellt», und die Mail wird später nochmals versucht. *(Entscheid Builder-Check)* Klappt der Versand, wird die Mail als gesendet markiert. Scheitert er, versucht ein Zeitplan in Supabase (pg_cron) es alle 10 Minuten nochmals, höchstens 5 Mal. Danach bleibt die Mail als «fehlgeschlagen» stehen, und die Team-Ansicht zeigt sie an.

**Mailtexte** baut die Edge Function. Die Texte werden aus `Code.gs` übernommen, damit es nur eine Quelle gibt. Das Google-Skript kennt keine Buchungen mehr.

**Wachhalten.** Damit das Gratisprojekt nicht pausiert, ruft eine geplante GitHub Action (im Repo) einmal täglich die Belegung ab. Die Seitenaufrufe zählen zwar auch als Aktivität, in ruhigen Wochen reicht das aber nicht. GitHub schaltet geplante Workflows nach 60 Tagen ohne Repo-Aktivität ab. Darum hält sich die Action selbst aktiv (Workflow über die GitHub-API wieder einschalten, ohne Commits). Scheitert der Abruf, schlägt der Lauf fehl, und GitHub mailt das an Adrian als Repo-Besitzer. *(Entscheid Builder-Check)*

**Einstellungen.** `LAGER` (Titel, Datum, Nächte, Plätze, Kategorien, Kosten, Begrenzungen) steht in der Edge Function. Es muss wie heute zu `config.js` passen. Geheimnisse liegen als Supabase-Secrets: `TEAM_PASSWORT`, `TEAM_MAILS`, `MAIL_SCHLUESSEL` (gleicher Wert wie im Google-Skript), `MAIL_URL`.

**Seite.** `config.js` bekommt `anmeldung: { modus: "supabase", projekt, schluessel }` (Projekt-URL und öffentlicher Schlüssel). `lager.js` bekommt einen dritten Modus neben `simulation` und `sheet`. Der Sheet-Modus fliegt nach der Umstellung raus. Die Zeitlimits im Client gehen zurück auf etwa 15 s. Der Wartezustand beim Absenden und die Meldung «keine Antwort» bleiben. `team.js`: Die Texte, die aufs Google Sheet verweisen, werden angepasst (Passwort-Hinweis, «Live aus dem Google Sheet»), dazu eine Anzeige für fehlgeschlagene Mails.

**Rückmeldung auf der Seite.** Die Antwort kommt vor dem Mailversand und kennt dessen Ergebnis nicht. Die heutige Warnung «Mail ging nicht raus» auf der Bestätigungsseite fällt weg. Gescheiterte Mails werden nachgeholt (siehe oben), und was endgültig scheitert, zeigt die Team-Ansicht. Die Bestätigungsseite zeigt die Buchungsnummer ohnehin selbst an. *(Entscheid Builder-Check)*

**Umstellung.** Alles wird im Projekt «reckingen» aufgebaut und getestet, neben dem alten System, mit `TEAM_MAILS` für den Test auf Adrian (keine Mails an Lisa und Angelika). Vor dem Livegang wird das Projekt geleert: Buchungen, Mail-Warteschlange und Zähler löschen, `lfd` beginnt wieder bei 1. Dafür gibt es ein Skript. Dann `TEAM_MAILS` auf Lisa und Angelika setzen, `config.js` umstellen und pushen. Danach das alte Skript abschalten (Bereitstellung archivieren). Das Sheet bleibt als Archiv liegen, bis Adrian es löscht. *(Entscheid Builder-Check)*

**Wer was macht.** Claude legt das Supabase-Projekt an (nach Adrians Ja), schreibt Datenbank, Edge Function, Mail-Skript, Action und Seitencode und stellt sie bereit, soweit die bestehenden Anmeldungen (Supabase-Verbindung, clasp) reichen. **Adrian setzt alle Geheimnisse selbst**: `TEAM_PASSWORT` und `MAIL_SCHLUESSEL` als Supabase-Secrets und denselben `MAIL_SCHLUESSEL` als Skripteigenschaft im Mail-Skript. Claude gibt dafür die genauen Schritte vor, tippt aber keine Passwörter oder Schlüssel ein. `TEAM_MAILS` und `MAIL_URL` sind keine Geheimnisse, die setzt Claude.

## Dem Builder überlassen

- Tabellen-, Spalten- und Funktionsnamen, ob die Prüfung in SQL oder TypeScript liegt, die Aufteilung der Edge Function.
- Wie die Begrenzungen gespeichert werden (Tabelle mit Zählern o. ä.), solange das Verhalten wie oben ist.
- Die Form der GitHub Action fürs Wachhalten.
- Tests: Die Regeln oben sind die Abnahme. Mindestens: Anmelden, zweite Anmeldung mit gleicher Mail, Ändern, Abmelden, Warteliste bei vollen Nächten, zwei gleichzeitige Anmeldungen um die letzten Plätze, Team-Passwort falsch/richtig, Mail-Versand scheitert und wird nachgeholt, und kein Zugriff auf Personendaten mit dem anonymen Schlüssel.
- Messen: Antwortzeit von Senden und Belegung vom Browser aus, Ziel wie oben.
