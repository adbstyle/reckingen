// deno test supabase/functions/anmeldung/ --allow-read
// Vergleicht die Regeln mit der bisherigen Google-Version (backend/Code.gs)
// und die Lagerdaten mit config.js.
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import vm from "node:vm";
import { LAGER } from "./lager.ts";
import * as L from "./logik.ts";

const wurzel = new URL("../../../", import.meta.url);
const lies = (p: string) => Deno.readTextFileSync(new URL(p, wurzel));

// Code.gs in einer Sandbox laden (nur reine Funktionen werden benutzt).
const alt: Record<string, any> = {};
vm.createContext(alt);
vm.runInContext(lies("backend/Code.gs") + "\n;globalThis.__ = { pruefen_, warteliste_, bestaetigung_, nummerMail_, kosten_, zeitraum_, einteilung_, LAGER };", alt);
const A = alt.__;

const person = (kat: string, naechte = [1, 1, 1, 1, 1, 1, 1], extra: Partial<L.Person> = {}): L.Person =>
  ({ vorname: "Mia", nachname: "Muster", kat, naechte, bettwaesche: false, ...extra });
const buchung = (personen: L.Person[], extra: Partial<L.Buchung> = {}): L.Buchung => ({
  nummer: "R27-ABCDEF", lfd: 1, status: "aktiv", erstellt: "", geaendert: "",
  kontakt: { name: "Rosa Keller", mail: "rosa@example.ch", telefon: "" },
  personen, essen: "", bemerkung: "", warteliste: [], schaetzung: 0, ...extra,
});

Deno.test("LAGER stimmt mit Code.gs überein", () => {
  for (const k of ["titel", "von", "naechte", "plaetze", "provisorisch", "anmeldeschluss", "maxNeuProStunde", "seite"] as const) {
    assertEquals(LAGER[k], A.LAGER[k], k);
  }
  assertEquals(JSON.parse(JSON.stringify(LAGER.kategorien)), JSON.parse(JSON.stringify(A.LAGER.kategorien)));
  assertEquals(LAGER.kosten, JSON.parse(JSON.stringify(A.LAGER.kosten)));
  assertEquals(LAGER.vonHand, Array.from(A.LAGER.vonHand));
});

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

Deno.test("pruefen: gleich wie Code.gs", () => {
  const faelle: unknown[] = [
    null, "x", {},
    { kontakt: { name: "Rosa", mail: "rosa@example.ch" }, personen: [person("erwachsen")] },
    { kontakt: { name: "Rosa Keller", mail: "rosa@example" }, personen: [person("erwachsen")] },
    { kontakt: { name: "Rosa Keller", mail: " Rosa@Example.CH " }, personen: [] },
    { kontakt: { name: "Rosa Keller", mail: "rosa@example.ch" }, personen: [person("kind")] },
    { kontakt: { name: "Rosa Keller", mail: "rosa@example.ch" }, personen: [person("erwachsen", [0, 0, 0, 0, 0, 0, 0])] },
    { kontakt: { name: "Rosa Keller", mail: "rosa@example.ch" }, personen: [person("gibtsnicht")] },
    { kontakt: { name: "Rosa\u0007 Keller", mail: "rosa@example.ch", telefon: "079" }, essen: "a\nb\u0001", personen: [person("jugendlich", [1, "1", 0, true, 0, 0, 0, 1] as any), person("kleinkind", [1], { bettwaesche: 1 as any })] },
    { kontakt: { name: "Rosa Keller", mail: "rosa@example.ch" }, personen: Array.from({ length: 15 }, () => person("erwachsen")) },
  ];
  for (const f of faelle) assertEquals(L.pruefen(f), JSON.parse(JSON.stringify(A.pruefen_(f))), JSON.stringify(f));
});

Deno.test("warteliste: gleich wie Code.gs, auch bei vollen Nächten", () => {
  const voll = Array.from({ length: 44 }, () => person("erwachsen"));
  const alle = [
    buchung(voll, { nummer: "R27-AAAAAA" }),
    buchung([person("erwachsen", [1, 0, 0, 0, 0, 0, 0])], { nummer: "R27-BBBBBB", warteliste: ["2027-07-31"] }),
    buchung([person("erwachsen")], { nummer: "R27-CCCCCC", status: "storniert" }),
  ];
  const neu = [person("erwachsen"), person("erwachsen", [0, 1, 1, 0, 0, 0, 0]), person("kleinkind")];
  const erwartet = Array.from(A.warteliste_(neu, alle, null));
  assertEquals(L.warteliste(neu, alle, null), erwartet);
  // 31.7.: 44 + 1 (die Person von B steht dort auf der Warteliste, zählt nicht) = 45, passt genau.
  assertEquals(erwartet, ["2027-08-01", "2027-08-02"]);
  // Eigene Buchung zählt beim Ändern nicht mit.
  assertEquals(L.warteliste(voll, alle, "R27-AAAAAA"), Array.from(A.warteliste_(voll, alle, "R27-AAAAAA")));
  assertEquals(L.warteliste(voll, alle, "R27-AAAAAA"), []);
});

Deno.test("Mailtexte und Kosten: gleich wie Code.gs", () => {
  const ps = [person("erwachsen"), person("kind", [0, 1, 1, 0, 1, 1, 0], { bettwaesche: true, vorname: "Jon", nachname: "" }), person("kleinkind")];
  const a = buchung(ps, { warteliste: ["2027-08-01", "2027-08-02"] });
  for (const neu of [true, false]) assertEquals(L.mailBestaetigung(a, neu), JSON.parse(JSON.stringify(A.bestaetigung_(a, neu))));
  assertEquals(L.mailNummer(a), JSON.parse(JSON.stringify(A.nummerMail_(a))));
  assertEquals(L.kosten(ps), JSON.parse(JSON.stringify(A.kosten_(ps))));
  for (const p of ps) assertEquals(L.zeitraum(p), A.zeitraum_(p));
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
