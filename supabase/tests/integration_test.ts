// Ganzer Ablauf gegen ein lokales Postgres, mit einem Schein-Mailserver.
//
//   docker run -d --name reckingen-pg --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=lokal -p 55432:5432 postgres:17
//   docker exec reckingen-pg psql -U postgres -c "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;"
//   docker exec -i reckingen-pg psql -U postgres < supabase/migrations/001_anmeldung.sql
//   deno test -A supabase/tests/integration_test.ts
//
// Löscht vorher alle Daten in dieser Datenbank. Nur lokal benutzen.
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import postgres from "npm:postgres@3.4.5";
import { belegung as belegungJs } from "../functions/anmeldung/logik.ts";

const DB = Deno.env.get("TEST_DB_URL") || "postgres://postgres:lokal@127.0.0.1:55432/postgres";
const FN = "http://127.0.0.1:8731";
const sql = postgres(DB, { prepare: false, max: 2, onnotice: () => {} });

// Schein-Mailserver: merkt sich alles, Verhalten umschaltbar.
let mailModus: "ok" | "fehler" | "kontingent" = "ok";
const postfach: any[] = [];
const mailServer = Deno.serve({ port: 8790, onListen() {} }, async (req) => {
  const b = JSON.parse(await req.text());
  if (b.schluessel !== "test-schluessel") return Response.json({ ok: false, grund: "schluessel" });
  if (mailModus === "fehler") return new Response("kaputt", { status: 500 });
  if (mailModus === "kontingent") return Response.json({ ok: false, grund: "kontingent" });
  postfach.push(b);
  return Response.json({ ok: true });
});

let fn: Deno.ChildProcess;
const post = async (body: unknown) => {
  const t0 = performance.now();
  const r = await fetch(FN, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
  const j = await r.json();
  return Object.assign(j, { _ms: performance.now() - t0, _origin: r.headers.get("access-control-allow-origin") });
};
const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bisMails = async (n: number) => { for (let i = 0; i < 50 && postfach.length < n; i++) await warte(100); };

const person = (kat = "erwachsen", naechte = [1, 1, 1, 1, 1, 1, 1], vorname = "Mia") => ({ vorname, nachname: "Muster", kat, naechte, bettwaesche: false });
const anmeldung = (mail: string, personen = [person()]) => ({
  kontakt: { name: "Rosa Keller", mail, telefon: "" }, personen, essen: "", bemerkung: "", website_url: "",
});

Deno.test({
  name: "Anmeldung auf Supabase: ganzer Ablauf", sanitizeOps: false, sanitizeResources: false,
  async fn(t) {
    await sql`truncate public.anmeldungen, public.mails, public.zaehler restart identity`;
    await sql`select setval('public.lfd_seq', 1, false)`;
    await sql`update public.einstellungen set wert = 'http://127.0.0.1:8790' where schluessel = 'mail_url'`;
    await sql`update public.einstellungen set wert = 'team@example.ch, zwei@example.ch' where schluessel = 'team_mails'`;
    fn = new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", new URL("./serve_lokal.ts", import.meta.url).pathname],
      env: { SUPABASE_DB_URL: DB, TEAM_PASSWORT: "test-passwort", MAIL_SCHLUESSEL: "test-schluessel", PORT: "8731" },
      stdout: "inherit", stderr: "inherit",
    }).spawn();
    for (let i = 0; i < 100; i++) { try { await fetch(FN, { method: "OPTIONS" }); break; } catch { await warte(100); } }

    let nr = "";
    await t.step("neu anmelden: Nummer, lfd 1, Mails an Person und Team", async () => {
      const r = await post({ aktion: "senden", anmeldung: anmeldung(" Rosa@Example.CH ", [person(), person("kind", [1, 1, 0, 0, 0, 0, 0], "Jon"), person("kleinkind")]) });
      assertEquals([r.ok, r.neu, r.warteliste], [true, true, []]);
      assertMatch(r.nummer, /^R27-[A-Z0-9]{6}$/);
      assertEquals(r._origin, "*");
      nr = r.nummer;
      const [z] = await sql`select lfd, mail, status from public.anmeldungen where nummer = ${nr}`;
      assertEquals([z.lfd, z.mail, z.status], [1, "rosa@example.ch", "aktiv"]);
      await bisMails(2);
      assertEquals(postfach.map((m) => [m.art, m.an]).sort(), [["team", "team@example.ch,zwei@example.ch"], ["teilnehmende", "rosa@example.ch"]]);
      assert(postfach.find((m) => m.art === "teilnehmende").text.includes(`Buchungsnummer: ${nr}`));
      const offen = await sql`select count(*)::int n from public.mails where status <> 'gesendet'`;
      assertEquals(offen[0].n, 0);
    });

    await t.step("Belegung: SQL-Funktion zählt Kleinkind nicht", async () => {
      const [b] = await sql`select public.belegung() b`;
      assertEquals(b.b, [2, 2, 1, 1, 1, 1, 1]);
    });

    await t.step("gleiche Mail nochmals: mail-vorhanden, Nummer-Mail nur einmal in 10 Minuten", async () => {
      postfach.length = 0;
      assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("rosa@example.ch") })).grund, "mail-vorhanden");
      assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("rosa@example.ch") })).grund, "mail-vorhanden");
      await bisMails(1); await warte(300);
      assertEquals(postfach.length, 1);
      assertEquals(postfach[0].betreff, "Eure Buchungsnummer für Reckingen 27");
    });

    await t.step("laden: falsche Nummer nicht-gefunden, richtige liefert die Buchung", async () => {
      assertEquals((await post({ aktion: "laden", nummer: "R27-XXXXXX", mail: "rosa@example.ch" })).grund, "nicht-gefunden");
      const r = await post({ aktion: "laden", nummer: nr.toLowerCase().replace("-", " "), mail: "ROSA@example.ch" });
      assertEquals(r.ok, true);
      assertEquals(r.anmeldung.nummer, nr);
      assertEquals(r.anmeldung.lfd, 1);
      assertEquals(r.anmeldung.personen.length, 3);
    });

    await t.step("ändern: gleiche Nummer und lfd, Änderungsmail", async () => {
      postfach.length = 0;
      const r = await post({ aktion: "senden", nummer: nr, anmeldung: anmeldung("rosa@example.ch", [person()]) });
      assertEquals([r.ok, r.neu, r.nummer], [true, false, nr]);
      await bisMails(2);
      assert(postfach.some((m) => m.betreff === `Änderung Reckingen 27: ${nr}`));
      const [z] = await sql`select lfd, jsonb_array_length(daten->'personen') n from public.anmeldungen where nummer = ${nr}`;
      assertEquals([z.lfd, z.n], [1, 1]);
    });

    await t.step("viele Änderungen: gespeichert, aber höchstens 5 Mails pro Stunde", async () => {
      // Schon 1 Änderung oben; 6 weitere.
      const vorher = (await sql`select count(*)::int n from public.mails where nummer = ${nr}`)[0].n;
      for (let i = 0; i < 6; i++) assertEquals((await post({ aktion: "senden", nummer: nr, anmeldung: anmeldung("rosa@example.ch", [person("erwachsen", [1, 1, 1, 1, 1, 1, 1], "M" + i)]) })).ok, true);
      const nachher = (await sql`select count(*)::int n from public.mails where nummer = ${nr}`)[0].n;
      assertEquals(nachher - vorher, 4 * 2); // Änderungen 2 bis 5 mit Mail, 6 und 7 ohne
      const [z] = await sql`select daten->'personen'->0->>'vorname' v from public.anmeldungen where nummer = ${nr}`;
      assertEquals(z.v, "M5");
      await sql`delete from public.zaehler where schluessel like 'aend:%'`;
    });

    await t.step("überholte Mail an die Familie wird nicht mehr verschickt", async () => {
      await sql`insert into public.mails (nummer, art, an, betreff, text, naechster) values (${nr}, 'teilnehmende', 'rosa@example.ch', 'alt', 'alt', now() + interval '1 hour')`;
      await post({ aktion: "senden", nummer: nr, anmeldung: anmeldung("rosa@example.ch") });
      const [m] = await sql`select status from public.mails where betreff = 'alt'`;
      assertEquals(m.status, "ersetzt");
      await sql`delete from public.zaehler where schluessel like 'aend:%'`;
    });

    await t.step("neue Anmeldungen: höchstens 10 pro Gerät und Stunde", async () => {
      const von = (i: number) => fetch(FN, { method: "POST", headers: { "x-forwarded-for": "10.9.9.9" }, body: JSON.stringify({ aktion: "senden", anmeldung: anmeldung(`ip${i}@example.ch`) }) }).then((r) => r.json());
      const r: any[] = [];
      for (let i = 0; i < 11; i++) r.push(await von(i));
      assertEquals(r.filter((x) => x.ok).length, 10);
      assertEquals(r[10].grund, "fehler");
      await sql`update public.anmeldungen set status = 'storniert' where mail like 'ip%@example.ch'`;
      await sql`delete from public.zaehler where schluessel like 'neu%'`;
    });

    await t.step("Honeypot: Schein-Antwort, nichts gespeichert", async () => {
      const r = await post({ aktion: "senden", anmeldung: { ...anmeldung("bot@example.ch"), website_url: "http://spam" } });
      assertEquals([r.ok, r.nummer], [true, "R00-000000"]);
      assertEquals((await sql`select count(*)::int n from public.anmeldungen where mail = 'bot@example.ch'`)[0].n, 0);
    });

    await t.step("ungültige Eingaben", async () => {
      assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("x@y") })).text, "Mailadresse ungültig");
      assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("kind@example.ch", [person("kind")]) })).text, "Mindestens eine erwachsene Person");
      assertEquals((await post({ aktion: "gibtsnicht" })).grund, "fehler");
      const r = await fetch(FN, { method: "POST", body: "{kaputt" });
      assertEquals(r.status, 400); await r.body?.cancel();
    });

    await t.step("Warteliste und zwei gleichzeitige Anmeldungen um den letzten Platz", async () => {
      // 43 Personen direkt eintragen, mit Rosa (1) sind es 44 von 45.
      const viele = { kontakt: { name: "Gross Gruppe", mail: "gruppe@example.ch", telefon: "" }, personen: Array.from({ length: 43 }, () => person()), essen: "", bemerkung: "", warteliste: [], schaetzung: 0 };
      await sql`insert into public.anmeldungen (nummer, mail, daten) values ('R27-GGGGGG', 'gruppe@example.ch', ${sql.json(viele)})`;
      const [a, b] = await Promise.all([
        post({ aktion: "senden", anmeldung: anmeldung("a@example.ch") }),
        post({ aktion: "senden", anmeldung: anmeldung("b@example.ch") }),
      ]);
      const wl = [a.warteliste.length, b.warteliste.length].sort();
      assertEquals(wl, [0, 7]); // genau eine bekommt den Platz
      const [bel] = await sql`select public.belegung() b`;
      assertEquals(bel.b, [45, 45, 45, 45, 45, 45, 45]);
      const alle = (await sql`select status, daten from public.anmeldungen`).map((r) => ({ ...r.daten, status: r.status }));
      assertEquals(belegungJs(alle), bel.b); // SQL und JS rechnen gleich
    });

    await t.step("abmelden: Status, Mail, Platz wieder frei, Wartende rücken nicht automatisch nach", async () => {
      postfach.length = 0;
      assertEquals((await post({ aktion: "stornieren", nummer: nr, mail: "rosa@example.ch" })).ok, true);
      assertEquals((await post({ aktion: "stornieren", nummer: nr, mail: "rosa@example.ch" })).grund, "nicht-gefunden");
      await bisMails(2);
      assert(postfach.some((m) => m.betreff === `Abmeldung Reckingen 27: ${nr}`));
      const [bel] = await sql`select public.belegung() b`;
      assertEquals(bel.b, [44, 44, 44, 44, 44, 44, 44]);
      // Mit gleicher Mail wieder anmelden geht, neue lfd.
      const r = await post({ aktion: "senden", anmeldung: anmeldung("rosa@example.ch") });
      assertEquals(r.ok, true);
      const [z] = await sql`select lfd from public.anmeldungen where nummer = ${r.nummer}`;
      assert(z.lfd > 3);
    });

    await t.step("10 Fehlversuche pro Adresse, dann gesperrt", async () => {
      for (let i = 0; i < 10; i++) await post({ aktion: "laden", nummer: "R27-XXXXXX", mail: "zz@example.ch" });
      assertEquals((await post({ aktion: "laden", nummer: "R27-XXXXXX", mail: "zz@example.ch" })).grund, "zu-viele-versuche");
      assertEquals((await post({ aktion: "laden", nummer: "R27-XXXXXX", mail: "anders@example.ch" })).grund, "nicht-gefunden");
    });

    await t.step("Unsinn als Mailadresse: kein Zähler, keine Zeile", async () => {
      const vorher = (await sql`select count(*)::int n from public.zaehler`)[0].n;
      for (const m of ["x".repeat(5000), "keine-mail", ""]) {
        assertEquals((await post({ aktion: "laden", nummer: "R27-XXXXXX", mail: m })).grund, "nicht-gefunden");
        assertEquals((await post({ aktion: "stornieren", nummer: "R27-XXXXXX", mail: m })).grund, "nicht-gefunden");
        assertEquals((await post({ aktion: "nummer", mail: m })).ok, true);
      }
      assertEquals((await sql`select count(*)::int n from public.zaehler`)[0].n, vorher);
    });

    await t.step("Mails tragen eine Kennung (gegen doppelten Versand)", () => {
      assert(postfach.length > 0 && postfach.every((m) => /^\d+-\d+$/.test(m.kennung)));
    });

    await t.step("Nummer vergessen: immer gleiche Antwort", async () => {
      assertEquals((await post({ aktion: "nummer", mail: "niemand@example.ch" })).ok, true);
      assertEquals((await post({ aktion: "nummer", mail: "a@example.ch" })).ok, true);
    });

    await t.step("Mailversand scheitert: nachholen, nach 5 Versuchen fehlgeschlagen und in der Team-Ansicht", async () => {
      mailModus = "fehler";
      const r = await post({ aktion: "senden", anmeldung: anmeldung("c@example.ch") });
      assertEquals(r.ok, true); // Anmeldung klappt trotzdem
      await warte(800);
      let [m] = await sql`select status, versuche, fehler from public.mails where an = 'c@example.ch'`;
      assertEquals([m.status, m.versuche], ["offen", 1]);
      mailModus = "ok";
      await sql`update public.mails set naechster = now() where an = 'c@example.ch'`;
      assertEquals((await post({ aktion: "mails" })).gesendet >= 1, true);
      [m] = await sql`select status from public.mails where an = 'c@example.ch'`;
      assertEquals(m.status, "gesendet");

      mailModus = "fehler";
      await post({ aktion: "senden", anmeldung: anmeldung("d@example.ch") });
      await warte(800);
      for (let i = 0; i < 5; i++) { await sql`update public.mails set naechster = now() where status = 'offen'`; await post({ aktion: "mails" }); }
      [m] = await sql`select status, versuche from public.mails where an = 'd@example.ch'`;
      assertEquals([m.status, m.versuche], ["fehlgeschlagen", 5]);
      mailModus = "ok";
      const team = await post({ aktion: "team", passwort: "test-passwort" });
      assert(team.mailProbleme.some((x: any) => x.an === "d@example.ch"));
    });

    await t.step("Kontingent knapp: später nochmals, ohne Fehlversuch", async () => {
      mailModus = "kontingent";
      await post({ aktion: "senden", anmeldung: anmeldung("e@example.ch") });
      await warte(800);
      const [m] = await sql`select status, versuche, naechster > now() + interval '50 minutes' spaet from public.mails where an = 'e@example.ch'`;
      assertEquals([m.status, m.versuche, m.spaet], ["offen", 0, true]);
      mailModus = "ok";
    });

    await t.step("Team-Ansicht: falsches Passwort, richtiges, Sperre nach 20", async () => {
      const f = await post({ aktion: "team", passwort: "falsch" });
      assertEquals(f.grund, "passwort");
      assert(f._ms >= 750);
      const r = await post({ aktion: "team", passwort: "test-passwort" });
      assertEquals(r.ok, true);
      assert(r.anmeldungen.length >= 6);
      assert(r.anmeldungen.some((a: any) => a.status === "storniert"));
      // 25 falsche gleichzeitig: genau bis 20 gezählt, der Rest abgewiesen.
      await sql`delete from public.zaehler where schluessel like 'pw%'`;
      const viele = await Promise.all(Array.from({ length: 25 }, () => post({ aktion: "team", passwort: "falsch" })));
      assertEquals(viele.filter((x) => x.grund === "passwort").length, 20);
      assertEquals(viele.filter((x) => x.grund === "zu-viele-versuche").length, 5);
      assertEquals((await sql`select n from public.zaehler where schluessel = 'pw:?'`)[0].n, 20);
      assertEquals((await post({ aktion: "team", passwort: "test-passwort" })).grund, "zu-viele-versuche");
      // Anderes Gerät kommt noch rein, bis 200 insgesamt.
      const vonAnders = () => fetch(FN, { method: "POST", headers: { "x-forwarded-for": "10.0.0.9" }, body: JSON.stringify({ aktion: "team", passwort: "test-passwort" }) }).then((r) => r.json());
      assertEquals((await vonAnders()).ok, true);
      await sql`update public.zaehler set n = 200 where schluessel = 'pw'`;
      assertEquals((await vonAnders()).grund, "zu-viele-versuche");
      await sql`delete from public.zaehler where schluessel like 'pw%'`;
    });

    await t.step("anonymer Zugriff: keine Personendaten, nur belegung()", async () => {
      // Jede Abfrage in eigener Transaktion als Rolle anon; jede muss scheitern.
      const alsAnon = (q: string) => sql.begin(async (tx) => { await tx`set local role anon`; await tx.unsafe(q); })
        .then(() => `erlaubt: ${q}`, (e) => (String(e).includes("permission denied") ? null : `anderer Fehler: ${e}`));
      const anon = (await Promise.all([
        ...["anmeldungen", "mails", "zaehler", "einstellungen", "lager"].map((t) => alsAnon(`select * from public.${t} limit 1`)),
        alsAnon(`insert into public.anmeldungen (nummer, mail, daten) values ('R27-HACKER', 'x', '{}')`),
        alsAnon(`update public.einstellungen set wert = 'http://boese' where schluessel = 'mail_url'`),
        alsAnon(`select nextval('public.lfd_seq')`),
      ])).filter(Boolean);
      assertEquals(anon, []);
      const [b] = await sql.begin(async (tx) => { await tx`set local role anon`; return await tx`select public.belegung() b`; });
      assertEquals(b.b.length, 7);
    });

    await t.step("Tempo: Anmelden lokal unter 300 ms", async () => {
      const ms: number[] = [];
      for (const m of ["t1", "t2", "t3"]) ms.push((await post({ aktion: "senden", anmeldung: anmeldung(`${m}@example.ch`) }))._ms);
      console.log("Antwortzeiten ms:", ms.map(Math.round));
      assert(Math.max(...ms) < 300);
    });

    fn.kill(); await fn.status;
    await mailServer.shutdown();
    await sql.end();
  },
});
