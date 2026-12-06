# Anmeldungen im Google Sheet

Das Formular auf der Seite schickt jede Anmeldung an ein Google Sheet.
Ein kleines Skript im Sheet (Apps Script) speichert sie, verschickt die Mails
mit der Buchungsnummer und meldet der Seite die Belegung pro Nacht. Von Hand
nachführen muss niemand etwas.

Einrichten dauert etwa 15 Minuten und braucht ein Google-Konto. Die Mails
gehen von diesem Konto aus (Gmail erlaubt rund 100 pro Tag, das reicht).

## Was es kann

- **Anmelden:** Pro Person Name, Alterskategorie (Alter während des Lagers),
  Nächte und Bettwäsche. Kurtaxe, Punkte und Kosten ergeben sich aus der Kategorie.
- **Mail mit Buchungsnummer** (z. B. `R27-K3F3M6`) an die angegebene Adresse,
  dazu eine Kopie an Lisa und Angelika.
- **Eine Buchung pro Mailadresse.** Wer sich mit derselben Adresse nochmals
  anmeldet, bekommt keine zweite Buchung, sondern per Mail die bestehende
  Buchungsnummer.
- **Ändern und abmelden** mit Buchungsnummer und Mailadresse. Den Link dazu
  gibt es in jeder Mail.
- **Nummer vergessen?** Mailadresse eingeben, die Nummer kommt per Mail.
  Die Seite sagt dabei nie, ob eine Adresse angemeldet ist.
- **Belegung pro Nacht** auf der Seite kommt live aus dem Sheet (nur Zahlen,
  keine Namen).
- **Team-Ansicht** (`team.html`, mit Passwort): alle Anmeldungen, Belegung,
  Allergien, Export fürs Abrechnungs-Excel.

## Einrichten

1. Neues Google Sheet anlegen, z. B. «Reckingen 27 Anmeldungen».
2. **Erweiterungen → Apps Script**. Den ganzen Inhalt von
   [backend/Code.gs](backend/Code.gs) einfügen und speichern.
3. Oben im Skript unter `LAGER` prüfen: Titel, Datum, Nächte, Plätze, Adresse
   der Seite. Sie müssen zu `config.js` passen.
4. **Projekteinstellungen** (Zahnrad) → **Skripteigenschaften** →
   Eigenschaft `TEAM_PASSWORT` mit einem Passwort fürs Team anlegen, und
   `TEAM_MAILS` mit den Adressen, die bei jeder Anmeldung eine Kopie
   bekommen (mit Komma getrennt). So stehen sie nicht im öffentlichen Code.
   Ist das Skript nicht an das Sheet gebunden (eigenständiges Projekt),
   zusätzlich `TABELLE_ID` mit der ID aus der Sheet-URL.
5. Im Editor die Funktion `einrichten` auswählen und ▶ **Ausführen**. Google
   fragt nach Berechtigungen (Sheet bearbeiten, Mails senden): erlauben. Danach
   gibt es die Blätter «Anmeldungen», «Personen» und «Übernachtungen».
6. **Bereitstellen → Neue Bereitstellung**, Typ **Web-App**.
   Ausführen als: **Ich**. Zugriff: **Jeder**. Bereitstellen und die
   Web-App-URL kopieren (endet auf `/exec`).
7. In `config.js`:

   ```js
   anmeldung: {
     modus: "sheet",
     url: "https://script.google.com/macros/s/…/exec",
   },
   ```

8. `node --check config.js`, committen, pushen. Einmal selber testweise
   anmelden, Mail prüfen, in der Team-Ansicht wieder abmelden.

Wird das Skript später geändert: `backend/deploy.sh` ausführen. Es prüft die
Syntax, lädt Code.gs mit [clasp](https://github.com/google/clasp) hoch und
aktualisiert die bestehende Web-App, die URL bleibt dieselbe. Einmalig nötig:
`npm install -g @google/clasp`, `clasp login` mit dem Konto, dem das Skript
gehört, und die Apps Script API unter
<https://script.google.com/home/usersettings> einschalten. Script-ID steht in
`backend/.clasp.json`, die Bereitstellungs-ID in `deploy.sh`.

Ohne clasp: **Bereitstellen → Bereitstellungen verwalten → Bearbeiten → Neue
Version**.

## Die Blätter

| Blatt | Inhalt |
|---|---|
| Anmeldungen | Eine Zeile pro Buchung. Die letzte Spalte enthält alle Daten und darf nicht von Hand geändert werden. |
| Personen | Eine Zeile pro Person mit Alter, Einteilung, Kurtaxe und Nächten (1 = da). |
| Übernachtungen | Wie im Abrechnungs-Excel: ID, Vorname, Nachname, pro Nacht Erw und Ju/Ki, darunter das Total. |

Alle drei Blätter schreibt das Skript bei jeder Änderung neu. Korrekturen
also auf der Anmeldeseite machen (Buchung öffnen und ändern), nicht im Sheet.

## Abrechnung

In der Team-Ansicht unter «Für die Abrechnung»: **Übernachtungen kopieren**
und im Abrechnungs-Excel im Blatt «Übernachtungen» auf A6 einfügen. Darunter
stehen Bettwäsche-Sets und Kurtaxe-Nächte pro Familie für das Blatt
«Abrechnung». Die Ausgaben (Einkäufe) gehören nicht hierher.

## Ausprobieren ohne Sheet

Solange `modus: "simulation"` steht, bleibt alles im eigenen Browser. Die
Seite zeigt einen Hinweis «Testbetrieb», die Mails erscheinen in der
Team-Ansicht unter «Postfach». Dort gibt es auch Beispieldaten.

## Grenzen und Einstellungen

- **Mail-Kontingent:** Ein normales Google-Konto darf pro Tag Mails an etwa 100 Empfänger schicken. Jede Empfängerin zählt einzeln: Eine Anmeldung kostet 1 Mail an die Familie plus je 1 pro Adresse in `team`. Mit zwei Team-Adressen reicht das für rund 30 Anmeldungen pro Tag. Wird es knapp, lässt das Skript zuerst die Team-Kopien weg. Geht die Mail an die Familie nicht raus, zeigt die Seite die Buchungsnummer trotzdem an und bittet, sie zu notieren.
- **`anmeldeschluss`** (oben in Code.gs, gleich wie in config.js): Danach nimmt das Skript keine neuen Anmeldungen mehr an. Ändern und Abmelden geht weiter.
- **`vonHand`:** dieselben Zahlen wie `belegtProNacht` in config.js. Das Skript braucht sie, um die Warteliste richtig zu rechnen.
- **`maxNeuProStunde`:** Schutz gegen Massen-Anmeldungen durch Bots (Standard 30 pro Stunde).
- **Fehlversuche:** Nach 10 falschen Kombinationen von Buchungsnummer und Mail pro Adresse ist eine Stunde Pause. Für die Team-Ansicht gilt: 20 falsche Passwörter, dann 15 Minuten Pause.
- **Wer ist angemeldet?** Wer eine Mailadresse ins Formular tippt, sieht, ob es dazu schon eine Anmeldung gibt («Mit dieser Mailadresse gibt es schon eine Anmeldung»). Das ist der Preis für «eine Buchung pro Mail». Die Buchungsnummer selbst geht immer nur an die Mailadresse, nie auf den Bildschirm.

## Datenschutz

Die Seite und das Repo enthalten keine Anmeldedaten. Namen, Jahrgänge,
Allergien und Mailadressen liegen nur im Google Sheet. Öffentlich abrufbar
ist nur die Zahl der Belegten pro Nacht. Buchungsnummern sind zufällig, eine
Buchung öffnet nur, wer Nummer und Mailadresse kennt.
