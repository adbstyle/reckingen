// Erzeugt logik_erwartet.json: so hat die frühere Google-Version (backend/Code.gs,
// im Git-Verlauf bis Commit 8fac7aa) gerechnet und geschrieben. logik_test.ts
// vergleicht logik.ts damit. Die Lagerdaten kommen aus lager.ts, also nach dem
// jährlichen Nachführen von lager.ts einfach neu erzeugen:
//   deno run -A supabase/tests/erwartet_erzeugen.ts
import vm from "node:vm";
import { LAGER } from "../functions/anmeldung/lager.ts";
const wurzel = new URL("../../", import.meta.url);
const git = new Deno.Command("git", { args: ["show", "8fac7aa:backend/Code.gs"], cwd: wurzel, stdout: "piped" }).outputSync();
if (!git.success) throw new Error("backend/Code.gs nicht im Git-Verlauf gefunden");
// LAGER aus Code.gs mit den heutigen Werten aus lager.ts überschreiben.
const code = new TextDecoder().decode(git.stdout).replace("const LAGER = {", "const LAGER = Object.assign({").replace(/\n\};\n/, "\n}, globalThis.__NEU);\n");
if (!code.includes("globalThis.__NEU")) throw new Error("LAGER in Code.gs nicht gefunden");
const alt: Record<string, any> = { __NEU: structuredClone(LAGER) };
vm.createContext(alt);
vm.runInContext(code + "\n;globalThis.__ = { pruefen_, warteliste_, bestaetigung_, nummerMail_, kosten_, zeitraum_, LAGER };", alt);
const tag = (i: number) => { const d = new Date(LAGER.von + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); };
const A = alt.__;
const j = (x: unknown) => JSON.parse(JSON.stringify(x));
const person = (kat: string, naechte: any = [1, 1, 1, 1, 1, 1, 1], extra: any = {}) => ({ vorname: "Mia", nachname: "Muster", kat, naechte, bettwaesche: false, ...extra });
const buchung = (personen: any[], extra: any = {}) => ({ nummer: "R27-ABCDEF", lfd: 1, status: "aktiv", erstellt: "", geaendert: "", kontakt: { name: "Rosa Keller", mail: "rosa@example.ch", telefon: "" }, personen, essen: "", bemerkung: "", warteliste: [], schaetzung: 0, ...extra });
const faelle: unknown[] = [
  null, "x", {},
  { kontakt: { name: "Rosa", mail: "rosa@example.ch" }, personen: [person("erwachsen")] },
  { kontakt: { name: "Rosa Keller", mail: "rosa@example" }, personen: [person("erwachsen")] },
  { kontakt: { name: "Rosa Keller", mail: " Rosa@Example.CH " }, personen: [] },
  { kontakt: { name: "Rosa Keller", mail: "rosa@example.ch" }, personen: [person("kind")] },
  { kontakt: { name: "Rosa Keller", mail: "rosa@example.ch" }, personen: [person("erwachsen", [0, 0, 0, 0, 0, 0, 0])] },
  { kontakt: { name: "Rosa Keller", mail: "rosa@example.ch" }, personen: [person("gibtsnicht")] },
  { kontakt: { name: "Rosa\u0007 Keller", mail: "rosa@example.ch", telefon: "079" }, essen: "a\nb\u0001", personen: [person("jugendlich", [1, "1", 0, true, 0, 0, 0, 1]), person("kleinkind", [1], { bettwaesche: 1 })] },
  { kontakt: { name: "Rosa Keller", mail: "rosa@example.ch" }, personen: Array.from({ length: 15 }, () => person("erwachsen")) },
];
const voll = Array.from({ length: 44 }, () => person("erwachsen"));
const alle = [buchung(voll, { nummer: "R27-AAAAAA" }), buchung([person("erwachsen", [1, 0, 0, 0, 0, 0, 0])], { nummer: "R27-BBBBBB", warteliste: [tag(0)] }), buchung([person("erwachsen")], { nummer: "R27-CCCCCC", status: "storniert" })];
const neu = [person("erwachsen"), person("erwachsen", [0, 1, 1, 0, 0, 0, 0]), person("kleinkind")];
const ps = [person("erwachsen"), person("kind", [0, 1, 1, 0, 1, 1, 0], { bettwaesche: true, vorname: "Jon", nachname: "" }), person("kleinkind")];
const a = buchung(ps, { warteliste: [tag(1), tag(2)] });
const out = {
  pruefen: faelle.map((f) => ({ eingabe: f, ergebnis: j(A.pruefen_(f)) })),
  warteliste: { alle, neu, ergebnis: j(A.warteliste_(neu, alle, null)), voll, ohneEigene: j(A.warteliste_(voll, alle, "R27-AAAAAA")) },
  mails: { buchung: a, neu: j(A.bestaetigung_(a, true)), aenderung: j(A.bestaetigung_(a, false)), nummer: j(A.nummerMail_(a)) },
  kosten: { personen: ps, ergebnis: j(A.kosten_(ps)), zeitraum: ps.map((p) => A.zeitraum_(p)) },
};
Deno.writeTextFileSync(new URL("supabase/functions/anmeldung/logik_erwartet.json", wurzel), JSON.stringify(out, null, 1) + "\n");
