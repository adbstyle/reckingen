// Einstellungen des Lagers (jedes Jahr prüfen, gleich wie config.js).
// Von, Nächte: auch in der Tabelle public.lager (für belegung()).

export const LAGER = {
  titel: "Reckingen 27",
  von: "2027-07-31", // Anreisetag (Mietvertrag Blinnensand)
  naechte: 7,
  plaetze: 45,
  provisorisch: false,
  anmeldeschluss: "", // z. B. "2027-05-31"; danach keine neuen Anmeldungen mehr
  vonHand: [0, 0, 0, 0, 0, 0, 0], // Plätze pro Nacht, die nicht übers Formular kamen (wie belegtProNacht in config.js)
  maxNeuProStunde: 30, // Schutz gegen Massen-Anmeldungen
  seite: "https://adbstyle.github.io/reckingen/",
  kosten: {
    logisMin: 19, logisMax: 22, punktMin: 19, punktMax: 24,
    nebenkosten: 1.5, bettwaesche: 18,
  },
  alter: { kurtaxeVoll: 4, kurtaxeHalb: 1.5 },
  kategorien: [
    { key: "erwachsen", titel: "Erwachsen", hinweis: "ab 18", punkte: 1, kurtaxe: 4, volljaehrig: true },
    { key: "jugendlich", titel: "Jugendlich", hinweis: "16 bis 17 oder in Ausbildung bis 25", punkte: 0.5, kurtaxe: 4, volljaehrig: true },
    { key: "kind", titel: "Kind", hinweis: "6 bis 15", punkte: 0.5, kurtaxe: 1.5 },
    { key: "klein", titel: "Kind", hinweis: "4 bis 5", punkte: 0.5, kurtaxe: 0 },
    { key: "kleinkind", titel: "Kleinkind", hinweis: "bis 3", punkte: 0.25, kurtaxe: 0, logis: false },
  ] as Kategorie[],
};

export type Kategorie = {
  key: string; titel: string; hinweis: string; punkte: number; kurtaxe: number;
  volljaehrig?: boolean; logis?: boolean;
};
