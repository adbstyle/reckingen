# Reckingen 27

Ausschreibung und Anmeldung für das Familienlager in Reckingen (Goms).
Eine statische Seite für GitHub Pages. Die Anmeldungen landen in einer Datenbank
bei Supabase (siehe [BACKEND.md](BACKEND.md)), das Team sieht sie unter `team.html`.

## Was du jedes Jahr anpasst

Alles steht in [config.js](config.js): Titel, Datum, Anmeldeschluss,
Speicher für die Anmeldungen, Kostenmodell, Altersgrenzen, Kontakte, Aktivitäten und
welche Fotos wo erscheinen. Die übrigen Dateien musst du
nicht anfassen.

- **Anmeldungen:** laufen automatisch über die Datenbank, die Belegung pro
  Nacht kommt von dort. Einrichten: [BACKEND.md](BACKEND.md).
  `belegtProNacht` nur für Plätze, die nicht übers Formular kamen.
- **Fotos:** Original (JPG, PNG, HEIC, beliebig gross) in `fotos-original/`
  legen und umrechnen:

  ```bash
  python3 scripts/fotos.py
  ```

  Das erzeugt in `fotos/` je Bild AVIF und WebP in 480, 960 und 1600 px plus
  ein JPG als Rückfall, dazu `fotos/fotos.js` mit Grösse und Platzhalterfarbe.
  Danach den Dateinamen (ohne Endung) in `config.js` eintragen, zum Beispiel
  unter `eindruecke`. Braucht ImageMagick (`brew install imagemagick`).
  Die Originale bleiben lokal und kommen nicht ins Repo.
- **Vorschaubild für WhatsApp** (`og.png`): Das Datum ist ins Bild
  geschrieben. Bei einem neuen Datum `og-vorlage.html` anpassen und neu
  rendern:

  ```bash
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars --window-size=1200,630 --virtual-time-budget=4000 --screenshot=og.png "file://$PWD/og-vorlage.html"
  ```

## Lokal ansehen

```bash
python3 -m http.server 8427
```

Dann <http://localhost:8427> öffnen.

## Wichtig

Das Repo ist öffentlich. Anmeldedaten (Namen, Alter, Allergien) gehören nie
hierher, sie bleiben in der Datenbank. `team.html` ist öffentlich erreichbar,
zeigt aber ohne Team-Passwort nichts an.

## Nach jeder Änderung an config.js prüfen

    node --check config.js

Ohne Meldung ist alles in Ordnung. Hat config.js einen Tippfehler, zeigt die
Seite im Anmeldebereich nur einen Notfall-Hinweis (Mail an Adrian oder
WhatsApp-Chat). Der Text dieses Hinweises steht fest in `index.html`
(`data-notfall`), Jahr und Adresse dort jedes Jahr mitprüfen. Wird das Datum
verschoben, muss `belegtProNacht` wieder genau eine Zahl pro Nacht haben,
und `supabase/functions/anmeldung/lager.ts` samt Tabelle `public.lager`
müssen nachgeführt werden (siehe BACKEND.md).
