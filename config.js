// Alles, was sich von Jahr zu Jahr ändert, steht hier.
// Nach einer Änderung: speichern, committen, pushen. Fertig.
window.LAGER = {
  jahr: 2027,
  titel: "Reckingen 27",

  // Datum im Format JJJJ-MM-TT: Anreisetag und Abreisetag.
  // Solange "provisorisch" true ist, steht auf der Seite «Datum provisorisch».
  von: "2027-07-31",
  bis: "2027-08-07",
  provisorisch: false,

  // Anmeldeschluss (JJJJ-MM-TT) oder null, wenn es keinen gibt.
  anmeldeschluss: null,

  // Schlafplätze im Lagerhaus. Die Belegung pro Nacht rechnet die Seite
  // selbst aus den Anmeldungen aus (Datenbank, siehe BACKEND.md).
  // "belegtProNacht" zählt nur Plätze, die nicht über das Formular kamen
  // (z. B. Leute, die per Telefon zugesagt haben). Eine Zahl pro Nacht.
  plaetze: 45,
  belegtProNacht: [0, 0, 0, 0, 0, 0, 0],

  // Wohin die Anmeldungen gehen.
  //   modus "simulation": nur zum Ausprobieren. Anmeldungen bleiben im
  //     eigenen Browser, die Team-Ansicht (team.html) zeigt sie an.
  //   modus "supabase": echte Datenbank bei Supabase. "projekt" ist die
  //     Projektadresse, "schluessel" der öffentliche Schlüssel (darf ins Repo,
  //     er öffnet nur die Belegung pro Nacht). Anleitung in BACKEND.md.
  anmeldung: {
    modus: "supabase",
    projekt: "https://emtuxxlhorsduzctarbe.supabase.co",
    schluessel: "sb_publishable_rcD2C96UYU_wPxyYeEv4ZA_U96S9o6o",
  },

  // Kostenmodell wie in der Abrechnung 2026 (Reckingen Ferienlager 26.xlsx).
  // Logis: Franken pro Person und Nacht. Das Haus verrechnet je nach
  //   Belegung der Nacht (logisStufen: ab so vielen Personen dieser Preis).
  //   Weil die Belegung erst am Schluss feststeht, zeigt die Seite eine Spanne.
  // Kost und Kult: Alle Einkäufe werden am Schluss nach Punkten pro Nacht
  //   verteilt: ab 18 ein Punkt, jünger oder in Ausbildung ein halber.
  //   2026: CHF 21.00 pro Punkt.
  // Kurtaxe (Gemeinde Goms) pro Nacht laut Mietvertrag 2027: über 15 Jahre 4.00,
  //   6 bis 15 Jahre 1.50, darunter frei. Logis: Kinder bis 3 Jahre gratis.
  // Nebenkosten: Kehricht, Strom, WLAN, Reinigung pro Person und Nacht
  //   (2026: CHF 1.47).
  // Bettwäsche: freiwillig, pro Set CHF 18.00 (Preisliste Blinnensand).
  kosten: {
    logis: { min: 19, max: 22 },
    logisStufen: [{ ab: 0, preis: 22 }, { ab: 24, preis: 21 }, { ab: 30, preis: 20 }, { ab: 35, preis: 19 }],
    punktpreis: { min: 19, max: 24 },
    nebenkosten: 1.5,
    bettwaesche: 18,
  },

  // Kurtaxe-Sätze (Gemeinde Goms), für die Auswertung im Abrechnungs-Excel.
  alter: { kurtaxeVoll: 4, kurtaxeHalb: 1.5 },

  // Alterskategorien, wie sie im Anmeldeformular zur Auswahl stehen. Massgebend
  // ist das Alter am ersten Lagertag. Pro Kategorie: Punkte für Kost und Kult
  // und Kurtaxe pro Nacht. volljaehrig: zählt als erwachsene Begleitperson
  // (jede Anmeldung braucht mindestens eine). logis: false heisst kein eigenes
  // Bett, also kein Logis, keine Nebenkosten und kein Schlafplatz in der
  // Belegung. Gleiche Liste in supabase/functions/anmeldung/lager.ts.
  kategorien: [
    { key: "erwachsen", titel: "Erwachsen", hinweis: "ab 18", punkte: 1, kurtaxe: 4, volljaehrig: true },
    { key: "jugendlich", titel: "Jugendlich", hinweis: "16 bis 17 oder in Ausbildung bis 25", punkte: 0.5, kurtaxe: 4, volljaehrig: true },
    { key: "kind", titel: "Kind", hinweis: "6 bis 15", punkte: 0.5, kurtaxe: 1.5 },
    { key: "klein", titel: "Kind", hinweis: "4 bis 5", punkte: 0.5, kurtaxe: 0 },
    { key: "kleinkind", titel: "Kleinkind", hinweis: "bis 3", punkte: 0.25, kurtaxe: 0, logis: false },
  ],

  kontakte: [
    { name: "Lisa Anrig", mail: "lisa.anrig@proton.me", telefon: "+41795195443" },
    { name: "Angelika Koprio", mail: "koprioa@hotmail.com", telefon: "+41764947841" },
  ],

  // Fotos: Original in fotos-original/ legen, dann `python3 scripts/fotos.py`.
  // Hier nur den Dateinamen ohne Endung eintragen. Nur eigene Fotos verwenden
  // und Gesichter von Kindern abdecken. (Das Titelbild steht in index.html.)

  eindruecke: [
    { foto: "lagerfeuer", text: "Lagerfeuer vor dem Haus" },
    { foto: "essen-draussen", text: "Buffet auf der Wiese" },
    { foto: "velotour", text: "Velotour mit den Kindern" },
    { foto: "znacht-terrasse", text: "Znacht auf der Terrasse" },
    { foto: "sup-see", text: "SUP auf dem See" },
    { foto: "verkleidet", text: "Verkleidet vor dem Lagerhaus" },
    { foto: "wald-spielplatz", text: "Waldspielplatz" },
    { foto: "fussball-abend", text: "Fussball am Abend" },
  ],

  // Aktivitäten ohne Foto erscheinen kurz unter den Bildern.
  aktivitaeten: [
    { titel: "Badi Reckingen", text: "Gleich neben dem Haus. Sie wird renoviert und ist im Sommer 2027 sehr wahrscheinlich noch zu.", foto: "akt-badi" },
    { titel: "Minigolf", text: "Nebenan, mit dem Reckinger Minigolf-Masters über sechs Tage.", foto: "akt-minigolf" },
    { titel: "Wandern", text: "Gemütlich oder streng, direkt ab Haus.", foto: "akt-wandern" },
    { titel: "Geschinersee", text: "Baden und SUP am Sandstrand.", foto: "akt-geschinersee" },
    { titel: "Velo und Bike", text: "Durchs Goms, bis Oberwald oder Brig.", foto: "akt-velo" },
    { titel: "Pässe", text: "Furka, Grimsel und Nufenen, drei der schönsten Pässe." },
    { titel: "Heidelbeeren", text: "Sammeln, wenn sie schon reif sind.", foto: "akt-heidelbeeren" },
    { titel: "Pilze", text: "Eierschwämme findet man sicher, der Rest braucht Glück.", foto: "akt-pilze" },
    { titel: "Kneippweg Blitzingen", text: "Barfuss durchs kalte Wasser." },
    { titel: "Spielplatz Münster", text: "Grillen, spielen, Tennis und Flugzeuge schauen.", foto: "akt-spielplatz-muenster" },
    { titel: "Stalenkapelle", text: "Ein kurzer Spaziergang zur Kapelle.", foto: "akt-stalenkapelle" },
    { titel: "Zirkus Harlekin", text: "Klein und skurril." },
    { titel: "Sportplatz", text: "Fussball, Basketball, Volleyball, Frisbee vor dem Haus.", foto: "akt-sportplatz" },
    { titel: "Tennis", text: "Plätze in der Nähe.", foto: "akt-tennis" },
    { titel: "Spiele am Abend", text: "Tichu, Jassen und alles, was im Schrank liegt.", foto: "akt-spiele" },
  ],

  hausFotos: [
    { foto: "haus-aussen", text: "Das Lagerhaus mit Terrasse" },
    { foto: "sportplatz", text: "Sportplatz direkt beim Haus" },
    { foto: "zimmer-2er", text: "2er-Zimmer" },
    { foto: "speisesaal-leer", text: "Speisesaal für 50 Personen" },
    { foto: "kueche-kuehlschrank", text: "Grosse Küche" },
    { foto: "schrank", text: "Zimmer mit Kajütenbett und Schrank" },
  ],
};
