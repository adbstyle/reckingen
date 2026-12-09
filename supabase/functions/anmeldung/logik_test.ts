// deno test supabase/functions/anmeldung/ --allow-read
// Prüft die Regeln gegen die Ergebnisse der früheren Google-Version
// (eingefroren in logik_erwartet.json) und die Lagerdaten gegen config.js.
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import vm from "node:vm";
import { LAGER } from "./lager.ts";
import * as L from "./logik.ts";

const wurzel = new URL("../../../", import.meta.url);
const lies = (p: string) => Deno.readTextFileSync(new URL(p, wurzel));
const E = JSON.parse(Deno.readTextFileSync(new URL("./logik_erwartet.json", import.meta.url)));

Deno.test("LAGER stimmt mit config.js überein", () => {
  const ctx: Record<string, any> = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(lies("config.js"), ctx);
  const C = ctx.window.LAGER;
  assertEquals(C.plaetze, LAGER.plaetze);
  assertEquals(C.titel, LAGER.titel);
  assertEquals(C.von, LAGER.von);
  assertEquals((Date.parse(C.bis) - Date.parse(C.von)) / 86_400_000, LAGER.naechte);
  assertEquals(C.anmeldeschluss || "", LAGER.anmeldeschluss);
  assertEquals(!!C.provisorisch, LAGER.provisorisch);
  assertEquals(Array.from(C.belegtProNacht || []).map(Number), LAGER.vonHand);
  assertEquals(JSON.parse(JSON.stringify(C.kategorien.map((k: any) => [k.key, k.punkte, k.kurtaxe, !!k.volljaehrig, k.logis !== false]))),
    LAGER.kategorien.map((k) => [k.key, k.punkte, k.kurtaxe, !!k.volljaehrig, k.logis !== false]));
});

Deno.test("Migration hat dieselben Lagerdaten", () => {
  const sql = lies("supabase/migrations/001_anmeldung.sql");
  const ohneBett = LAGER.kategorien.filter((k) => k.logis === false).map((k) => k.key).join(",");
  assert(sql.includes(`values ('${LAGER.von}', ${LAGER.naechte}, '{${ohneBett}}')`), "public.lager passt nicht zu LAGER");
});

Deno.test("pruefen: gleich wie die Google-Version", () => {
  for (const f of E.pruefen) assertEquals(L.pruefen(f.eingabe), f.ergebnis, JSON.stringify(f.eingabe));
});

Deno.test("warteliste: gleich wie die Google-Version, auch bei vollen Nächten", () => {
  const W = E.warteliste;
  assertEquals(L.warteliste(W.neu, W.alle, null), W.ergebnis);
  // 1. Nacht: 44 + 1 (die Person von B steht dort auf der Warteliste, zählt nicht) = 45, passt genau.
  assertEquals(W.ergebnis.length, 2);
  // Eigene Buchung zählt beim Ändern nicht mit.
  assertEquals(L.warteliste(W.voll, W.alle, "R27-AAAAAA"), W.ohneEigene);
  assertEquals(W.ohneEigene, []);
});

Deno.test("Mailtexte und Kosten: gleich wie die Google-Version", () => {
  const M = E.mails;
  // Betreff der Buchungsmail ist gleich geblieben; der Text ist seit der Simulation
  // vom 9.12.2026 ausführlicher (siehe nächster Test).
  assertEquals(L.mailBestaetigung(M.buchung, true).betreff, M.neu.betreff);
  assertEquals(L.mailBestaetigung(M.buchung, false).betreff, M.aenderung.betreff);
  assertEquals(L.mailNummer(M.buchung), M.nummer);
  assertEquals(L.kosten(E.kosten.personen), E.kosten.ergebnis);
  E.kosten.personen.forEach((p: L.Person, i: number) => assertEquals(L.zeitraum(p), E.kosten.zeitraum[i]));
});

Deno.test("pruefen: Anmeldung nur mit Kindern ist erlaubt", () => {
  const d = L.pruefen({ kontakt: { name: "Lio Gerber", mail: "lio@example.ch" },
    personen: [{ vorname: "Lio", nachname: "Gerber", kat: "kind", naechte: [1, 1, 1, 0, 0, 0, 0] }] });
  assert(typeof d !== "string", String(d));
});

Deno.test("Buchungs- und Abmeldemail: Nächte gezählt, Essen, Kosten, Personen", () => {
  const ganz = [1, 1, 1, 1, 1, 1, 1];
  const a = {
    nummer: "R27-ABCDEF", warteliste: [], essen: "Mila keine Nüsse", bemerkung: "",
    kontakt: { name: "Ruth Gerber", mail: "ruth@example.ch", telefon: "" },
    personen: [
      { vorname: "Ruth", nachname: "Gerber", kat: "erwachsen", naechte: ganz, bettwaesche: true },
      { vorname: "Mila", nachname: "Gerber", kat: LAGER.kategorien.find((k) => k.logis === false)!.key, naechte: [1, 1, 1, 0, 0, 0, 0], bettwaesche: false },
    ],
  } as unknown as L.Buchung;
  const m = L.mailBestaetigung(a, true).text;
  assert(m.includes("- Ruth Gerber (Erwachsen, ab 18), die ganze Woche, Bettwäsche"), m);
  assertMatch(m, /- Mila Gerber \([^()]+\), 3 Nächte, Sa 31\. Juli bis Di 3\. August\n/);
  assert(m.includes("Essen: Mila keine Nüsse"));
  assertMatch(m, /Geschätzte Kosten: ca\. CHF [\d’]+ \(zwischen CHF [\d’]+ und CHF [\d’]+\)\. Abgerechnet wird nach dem Lager\./);
  assert(!m.includes("Bemerkung:"));
  const ab = L.mailAbmeldung(a).text;
  assert(ab.includes("- Ruth Gerber (Erwachsen, ab 18), die ganze Woche") && ab.includes("- Mila Gerber"), ab);
});

Deno.test("Mail zum Bestätigen: nur fester Text und Link, nichts aus dem Formular", () => {
  const t = "A".repeat(43);
  const m = L.mailBestaetigen(t);
  assertEquals(m.betreff, `Bitte bestätigen: Anmeldung ${LAGER.titel}`);
  assert(m.text.includes(`${LAGER.seite}?bestaetigen=${t}#anmeldung`));
  assert(m.text.startsWith("Hallo\n\n"));
  assert(!/Rosa|Keller|Buchungsnummer: R/.test(m.text));
  assertMatch(L.neuesToken(), /^[A-Za-z0-9_-]{43}$/);
});

Deno.test("neueNummer: Format und Alphabet", () => {
  const s = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const n = L.neueNummer();
    assertMatch(n, /^R27-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    s.add(n);
  }
  assert(s.size > 1990);
  assertEquals(L.nummerNorm(" r27 abc-def "), "R27-ABCDEF");
});

Deno.test("geschlossen: Anmeldeschluss nach Schweizer Zeit", () => {
  const vorher = LAGER.anmeldeschluss;
  try {
    (LAGER as any).anmeldeschluss = "2027-05-31";
    assertEquals(L.geschlossen(new Date("2027-05-31T21:59:00Z")), false); // 23:59 in Zürich
    assertEquals(L.geschlossen(new Date("2027-05-31T22:01:00Z")), true); // 00:01 am 1. Juni
  } finally { (LAGER as any).anmeldeschluss = vorher; }
});
