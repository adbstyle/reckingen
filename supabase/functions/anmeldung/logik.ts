// Regeln und Mailtexte (übernommen aus der früheren Google-Version).
// Ohne Datenbank und ohne Netz, damit sie sich direkt testen lassen.

import { type Kategorie, LAGER } from "./lager.ts";

export type Person = { vorname: string; nachname: string; kat: string; naechte: number[]; bettwaesche: boolean };
export type Kontakt = { name: string; mail: string; telefon: string };
export type Daten = {
  kontakt: Kontakt; personen: Person[]; essen: string; bemerkung: string;
  warteliste: string[]; schaetzung: number; provisorisch?: boolean;
};
// So sieht eine Buchung für Seite und Team-Ansicht aus (wie früher die JSON-Spalte im Sheet).
export type Buchung = Daten & { nummer: string; lfd: number; status: "aktiv" | "storniert"; erstellt: string; geaendert: string };
export type Mail = { betreff: string; text: string };

// ---------- Text und Normalform ----------

export const txt = (s: unknown, n: number, mehrzeilig = false) => String(s == null ? "" : s)
  .replace(mehrzeilig ? /[\u0000-\u0009\u000b-\u001f]/g : /[\u0000-\u001f]/g, " ").trim().slice(0, n);
export const mailNorm = (s: unknown) => String(s || "").trim().toLowerCase();
export const nummerNorm = (s: unknown) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^R(\d\d)/, "R$1-");
export const vorname = (a: { kontakt: Kontakt }) => String(a.kontakt.name).split(" ")[0];

const MAIL_MUSTER = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
export const mailGueltig = (m: string) => m.length <= 120 && MAIL_MUSTER.test(m);

// ---------- Kategorien ----------

export const kat = (p: { kat?: string }): Kategorie | null => LAGER.kategorien.find((k) => k.key === p.kat) || null;
// Braucht die Person einen Schlafplatz (und zahlt Logis)? Kinder bis 3 nicht.
export const mitBett = (p: { kat?: string }) => { const k = kat(p); return !k || k.logis !== false; };

export function einteilung(p: { kat?: string }) {
  const k = kat(p) || { titel: "?", hinweis: "", punkte: 1, kurtaxe: LAGER.alter.kurtaxeVoll } as Kategorie;
  return {
    erw: k.punkte >= 1, punkte: k.punkte, kurtaxe: k.kurtaxe, titel: k.titel, logis: k.logis !== false,
    text: k.hinweis ? `${k.titel} (${k.hinweis})` : k.titel,
  };
}

// ---------- Prüfen ----------

// Gibt die bereinigte Buchung zurück oder einen Fehlertext.
export function pruefen(a: unknown): Daten | string {
  if (!a || typeof a !== "object") return "Keine Daten";
  const roh = a as Record<string, unknown>;
  const k = (roh.kontakt || {}) as Record<string, unknown>;
  const mail = mailNorm(k.mail);
  if (mail.length > 120 || !MAIL_MUSTER.test(mail)) return "Mailadresse ungültig";
  if (String(k.name || "").trim().split(/\s+/).length < 2) return "Vor- und Nachname fehlen";
  const personen: Person[] = (Array.isArray(roh.personen) ? roh.personen : []).slice(0, 12).map((x: unknown) => {
    const p = (x || {}) as Record<string, unknown>;
    const n = Array.isArray(p.naechte) ? p.naechte : [];
    return {
      vorname: txt(p.vorname, 40), nachname: txt(p.nachname, 60),
      kat: String(p.kat || ""),
      naechte: Array.from({ length: LAGER.naechte }, (_, i) => (Number(n[i]) ? 1 : 0)),
      bettwaesche: !!p.bettwaesche,
    };
  });
  if (!personen.length) return "Keine Personen";
  if (personen.some((p) => !p.vorname || !kat(p) || !p.naechte.some(Boolean))) return "Angaben unvollständig";
  if (!personen.some((p) => kat(p)!.volljaehrig)) return "Mindestens eine erwachsene Person";
  return {
    kontakt: { name: txt(k.name, 80), mail, telefon: txt(k.telefon, 30) },
    personen,
    essen: txt(roh.essen, 600, true), bemerkung: txt(roh.bemerkung, 1200, true),
    warteliste: [], // rechnet der Server selbst
    schaetzung: 0,
  };
}

// ---------- Datum ----------

const TAGE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
// In UTC gerechnet: nur Kalenderdaten, keine Uhrzeiten.
export function tag(i: number) { const [y, m, d] = LAGER.von.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + i)); }
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export function nachtKurz(i: number) { const a = tag(i), b = tag(i + 1); return `${TAGE[a.getUTCDay()]} ${a.getUTCDate()}./${b.getUTCDate()}.`; }
const kurz = (d: Date) => `${TAGE[d.getUTCDay()]} ${d.getUTCDate()}. ${MONATE[d.getUTCMonth()]}`;

export function zeitraum(p: Person) {
  if (p.naechte.every(Boolean)) return "die ganze Woche";
  const teile: string[] = [];
  for (let i = 0; i < p.naechte.length; i++) {
    if (!p.naechte[i]) continue;
    let j = i;
    while (j + 1 < p.naechte.length && p.naechte[j + 1]) j++;
    teile.push(`${kurz(tag(i))} bis ${kurz(tag(j + 1))}`);
    i = j;
  }
  return teile.join(" und ");
}

// Wie zeitraum, aber mit der Zahl der Nächte davor: «bis Di» liest sich sonst
// leicht so, als wäre die Nacht auf Mittwoch dabei.
export function naechteText(p: Person) {
  const n = p.naechte.filter(Boolean).length;
  return n === p.naechte.length ? zeitraum(p) : `${n} ${n === 1 ? "Nacht" : "Nächte"}, ${zeitraum(p)}`;
}

// Alterskategorie wie auf der Seite: «Erwachsen, ab 18» (ohne Klammer in der Klammer).
const gruppe = (p: Person) => { const k = kat(p); return k ? (k.hinweis ? `${k.titel}, ${k.hinweis}` : k.titel) : "?"; };

// Wie chf() auf der Seite (lager.js).
const chf = (x: number) => "CHF " + new Intl.NumberFormat("de-CH", { maximumFractionDigits: 0 }).format(x);

// Anmeldeschluss: bis und mit diesem Tag, Schweizer Zeit.
export function geschlossen(jetzt = new Date()) {
  if (!LAGER.anmeldeschluss) return false;
  const heute = jetzt.toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" });
  return heute > LAGER.anmeldeschluss;
}

// ---------- Belegung und Warteliste ----------

type MitPersonen = { personen: Person[]; warteliste?: string[]; status?: string; nummer?: string };

// Personen mit Bett pro Nacht, ohne Nächte auf der Warteliste (wie belegung() in SQL).
export function belegung(alle: MitPersonen[]) {
  const b = Array.from({ length: LAGER.naechte }, () => 0);
  alle.filter((a) => a.status !== "storniert").forEach((a) => {
    const wl = new Set(a.warteliste || []);
    a.personen.filter(mitBett).forEach((p) => p.naechte.forEach((x, i) => { if (x && !wl.has(iso(tag(i)))) b[i]++; }));
  });
  return b;
}

// Nächte, in denen es mit allen anderen (ohne die eigene Buchung) zu viele sind.
export function warteliste(personen: Person[], alle: MitPersonen[], ohneNummer: string | null) {
  const andere = belegung(alle.filter((a) => a.nummer !== ohneNummer));
  const out: string[] = [];
  for (let i = 0; i < LAGER.naechte; i++) {
    const g = personen.filter((p) => mitBett(p) && p.naechte[i]).length;
    const b = andere[i] + (Number(LAGER.vonHand[i]) || 0);
    if (g && b + g > LAGER.plaetze) out.push(iso(tag(i)));
  }
  return out;
}

export function kosten(personen: Person[]) {
  const K = LAGER.kosten;
  let nn = 0, punkte = 0, kurtaxe = 0, bw = 0;
  personen.forEach((p) => {
    const e = einteilung(p);
    const n = p.naechte.filter(Boolean).length;
    punkte += n * e.punkte; kurtaxe += n * e.kurtaxe;
    if (p.bettwaesche && n) bw += K.bettwaesche;
    if (!e.logis) return;
    nn += n;
  });
  const fix = kurtaxe + nn * K.nebenkosten + bw;
  const min = nn * K.logisMin + punkte * K.punktMin + fix;
  const max = nn * K.logisMax + punkte * K.punktMax + fix;
  return { min, max, mitte: (min + max) / 2 };
}

// ---------- Buchungsnummer ----------

const ZEICHEN = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function neueNummer() {
  // Verwerfen statt Modulo, damit alle Zeichen gleich wahrscheinlich sind.
  let s = `R${LAGER.von.slice(2, 4)}-`;
  while (s.length < 10) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 248) s += ZEICHEN[b % ZEICHEN.length];
  }
  return s;
}

// ---------- Mails ----------

export const link = (nummer: string) => `${LAGER.seite}?buchung=${encodeURIComponent(nummer)}#anmeldung`;

function wartelisteText(a: Buchung) {
  const wl = a.warteliste || [];
  if (!wl.length) return "";
  const namen = wl.map((d) => { for (let i = 0; i < LAGER.naechte; i++) if (iso(tag(i)) === d) return nachtKurz(i); return d; });
  return `Warteliste: In ${wl.length === 1 ? "der Nacht " : "den Nächten "}${namen.join(", ")}` +
    " hat es im Moment nicht für alle Platz. Dafür seid ihr auf der Warteliste, wir melden uns.\n\n";
}

const personenZeilen = (a: Buchung) => a.personen.map((p) => `- ${`${p.vorname} ${p.nachname}`.trim()} (${gruppe(p)}), ` +
  naechteText(p) + (p.bettwaesche ? ", Bettwäsche" : "")).join("\n");

export function mailBestaetigung(a: Buchung, neu: boolean): Mail {
  const k = kosten(a.personen);
  return {
    betreff: `${neu ? "Anmeldung " : "Änderung "}${LAGER.titel}: ${a.nummer}`,
    text:
      `Hallo ${vorname(a)}\n\n` +
      (neu ? `Danke für eure Anmeldung für ${LAGER.titel}. Wir haben sie erhalten.` : `Eure Anmeldung für ${LAGER.titel} ist geändert.`) + "\n\n" +
      `Buchungsnummer: ${a.nummer}\n\n` +
      personenZeilen(a) + "\n\n" +
      (a.essen ? `Essen: ${a.essen}\n\n` : "") +
      (a.bemerkung ? `Bemerkung: ${a.bemerkung}\n\n` : "") +
      `Geschätzte Kosten: ca. ${chf(Math.round(k.mitte / 10) * 10)} (zwischen ${chf(Math.floor(k.min / 10) * 10)} und ${chf(Math.ceil(k.max / 10) * 10)}). ` +
      "Abgerechnet wird nach dem Lager.\n\n" +
      wartelisteText(a) +
      (LAGER.provisorisch ? "Das Datum ist noch provisorisch. Wir melden uns, sobald es feststeht.\n\n" : "") +
      `Ändern könnt ihr eure Anmeldung jederzeit mit der Buchungsnummer und dieser Mailadresse:\n${link(a.nummer)}\n\n` +
      "Liebe Grüsse\nAdrian und Angelika",
  };
}

export function mailNummer(a: Buchung): Mail {
  return {
    betreff: `Eure Buchungsnummer für ${LAGER.titel}`,
    text:
      `Hallo ${vorname(a)}\n\n` +
      `Mit dieser Mailadresse gibt es schon eine Anmeldung für ${LAGER.titel}.\n\n` +
      `Buchungsnummer: ${a.nummer}\n\n` +
      `Damit könnt ihr sie hier ansehen und ändern:\n${link(a.nummer)}\n\n` +
      "Habt ihr das nicht angefordert? Dann könnt ihr diese Mail ignorieren.\n\n" +
      "Liebe Grüsse\nAdrian und Angelika",
  };
}

export function mailAbmeldung(a: Buchung): Mail {
  return {
    betreff: `Abmeldung ${LAGER.titel}: ${a.nummer}`,
    text: `Hallo ${vorname(a)}\n\nEure Anmeldung ${a.nummer} ist abgemeldet, mit allen Personen:\n\n${personenZeilen(a)}\n\n` +
      "Schade, vielleicht klappt es nächstes Jahr.\n\nLiebe Grüsse\nAdrian und Angelika",
  };
}

export function mailTeam(was: string, a: Buchung): Mail {
  return {
    betreff: `${was} ${LAGER.titel}: ${a.kontakt.name}`,
    text: `${was}: ${a.nummer}\n${a.kontakt.name}, ${a.kontakt.mail}${a.kontakt.telefon ? ", " + a.kontakt.telefon : ""}\n\n` +
      a.personen.map((p) => `- ${p.vorname} ${p.nachname}, ${einteilung(p).text}, ${zeitraum(p)}${p.bettwaesche ? ", Bettwäsche" : ""}`).join("\n") +
      (a.essen ? `\n\nEssen: ${a.essen}` : "") + (a.bemerkung ? `\n\nBemerkung: ${a.bemerkung}` : "") +
      ((a.warteliste || []).length ? `\n\nWarteliste für: ${a.warteliste.join(", ")}` : "") +
      `\n\nAlle Anmeldungen: ${LAGER.seite}team.html`,
  };
}

// ---------- Bestätigen per Link ----------

// Zufälliger Link-Schlüssel (32 Bytes, base64url). In der Datenbank steht nur
// seine Prüfsumme, der Schlüssel selbst nur in der Mail.
export function neuesToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export const tokenGueltig = (t: unknown) => typeof t === "string" && /^[A-Za-z0-9_-]{43}$/.test(t);
export async function tokenHash(t: string) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
  return [...h].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export const TAGE_GUELTIG = 7;

// Bewusst ohne Namen und ohne Text aus dem Formular: Wer eine fremde Adresse
// eingibt, kann so nichts Eigenes in eine Mail von uns schreiben.
export function mailBestaetigen(token: string): Mail {
  return {
    betreff: `Bitte bestätigen: Anmeldung ${LAGER.titel}`,
    text:
      "Hallo\n\n" +
      `Mit dieser Mailadresse wurde eine Anmeldung für ${LAGER.titel} ausgefüllt. ` +
      "Sie gilt erst, wenn ihr sie bestätigt: Link öffnen, Angaben prüfen und auf «Anmeldung bestätigen» klicken.\n" +
      `${LAGER.seite}?bestaetigen=${token}#anmeldung\n\n` +
      `Der Link gilt ${TAGE_GUELTIG} Tage. Nach dem Bestätigen bekommt ihr eine Mail mit der Buchungsnummer.\n\n` +
      "Habt ihr euch nicht angemeldet? Dann könnt ihr diese Mail ignorieren, es passiert nichts.\n\n" +
      "Liebe Grüsse\nAdrian und Angelika",
  };
}
