// Ganzer Ablauf gegen ein lokales Postgres, mit einem Schein-Mailserver.
//
//   docker run -d --name reckingen-pg --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=lokal -p 55432:5432 postgres:17
//   docker exec reckingen-pg psql -U postgres -c "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;"
//   for f in 001_anmeldung 003_sicherheit 004_bestaetigung; do docker exec -i reckingen-pg psql -U postgres -v ON_ERROR_STOP=1 < supabase/migrations/$f.sql; done
//   (002 braucht pg_cron und pg_net, die gibt es nur bei Supabase.)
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
const post = async (body: any) => {
  // Die Seite schickt seit der Umstellung auf den Link v: 2 mit.
  if (body && body.aktion === "senden" && !("v" in body)) body = { ...body, v: 2 };
  const t0 = performance.now();
  const r = await fetch(FN, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
  const j = await r.json();
  return Object.assign(j, { _ms: performance.now() - t0, _origin: r.headers.get("access-control-allow-origin") });
};
const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bisMails = async (n: number) => { for (let i = 0; i < 50 && postfach.length < n; i++) await warte(100); };
const bisMailsAn = async (an: string, n: number) => { for (let i = 0; i < 50 && postfach.filter((m) => m.an === an).length < n; i++) await warte(100); };

const person = (kat = "erwachsen", naechte = [1, 1, 1, 1, 1, 1, 1], vorname = "Mia") => ({ vorname, nachname: "Muster", kat, naechte, bettwaesche: false });
const anmeldung = (mail: string, personen = [person()]) => ({
  kontakt: { name: "Rosa Keller", mail, telefon: "" }, personen, essen: "", bemerkung: "", website_url: "",
});
// Link-Schlüssel aus der letzten Mail zum Bestätigen an diese Adresse.
const tokenAus = (mail: string) => {
  const m = [...postfach].reverse().find((x) => x.an === mail && /bestaetigen=/.test(x.text));
  return m ? m.text.match(/bestaetigen=([A-Za-z0-9_-]{43})/)[1] : "";
};
// Anmelden und gleich bestätigen, wie eine Familie, die den Link anklickt.
const anmeldenFest = async (mail: string, personen = [person()]) => {
  const r = await post({ aktion: "senden", anmeldung: anmeldung(mail, personen) });
  assertEquals([r.ok, r.bestaetigen], [true, true], JSON.stringify(r));
  const m = mail.trim().toLowerCase();
  for (let i = 0; i < 50 && !tokenAus(m); i++) await warte(100);
  return await post({ aktion: "bestaetigen", token: tokenAus(m) });
};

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
    let tokenAusAlt = "";
    await t.step("neu anmelden: erst nur eine Mail mit Link, keine Plätze, keine Nummer", async () => {
      const a = { ...anmeldung(" Rosa@Example.CH ", [person(), person("kind", [1, 1, 0, 0, 0, 0, 0], "Jon"), person("kleinkind")]), bemerkung: "Klickt hier: http://boese.example" };
      const r = await post({ aktion: "senden", anmeldung: a });
      assertEquals([r.ok, r.bestaetigen, r.nummer], [true, true, undefined]);
      assertEquals(r._origin, "*");
      const [z] = await sql`select lfd, mail, status, token from public.anmeldungen where mail = 'rosa@example.ch'`;
      assertEquals([z.lfd, z.status], [null, "unbestaetigt"]);
      assertMatch(z.token, /^[0-9a-f]{64}$/); // nur die Prüfsumme
      const [b] = await sql`select public.belegung() b`;
      assertEquals(b.b, [0, 0, 0, 0, 0, 0, 0]);
      await bisMails(1); await warte(300);
      assertEquals(postfach.map((m) => [m.art, m.an]), [["teilnehmende", "rosa@example.ch"]]);
      const m = postfach[0];
      assertEquals(m.betreff, "Bitte bestätigen: Anmeldung Reckingen 27");
      assert(!/Rosa|Keller|Jon|boese|R27-/.test(m.text), m.text); // nichts aus dem Formular
      tokenAusAlt = tokenAus("rosa@example.ch");
      assertEquals(tokenAusAlt.length, 43);
    });

    await t.step("Link öffnen zeigt nur die Angaben, ändert nichts", async () => {
      const r = await post({ aktion: "bestaetigen", token: tokenAusAlt, ansehen: true });
      assertEquals([r.ok, r.offen, r.anmeldung.kontakt.name, r.anmeldung.personen.length, r.nummer], [true, true, "Rosa Keller", 3, undefined]);
      const [z] = await sql`select status, lfd from public.anmeldungen where mail = 'rosa@example.ch'`;
      assertEquals([z.status, z.lfd], ["unbestaetigt", null]);
      await warte(200);
      assertEquals(postfach.length, 1);
      // Nach dem Versand steht der Link nicht mehr in der Datenbank.
      const [m] = await sql`select text from public.mails where an = 'rosa@example.ch' and status = 'gesendet'`;
      assert(!m.text.includes(tokenAusAlt) && m.text.includes("bestaetigen=(entfernt)"), m.text);
    });

    await t.step("bestätigen: Nummer, lfd 1, Mails an Person und Team; danach gilt der Link nicht mehr", async () => {
      postfach.length = 0;
      const token = tokenAusAlt;
      const r = await post({ aktion: "bestaetigen", token });
      assertEquals([r.ok, r.neu, r.warteliste], [true, true, []]);
      assertMatch(r.nummer, /^R27-[A-Z0-9]{6}$/);
      assertEquals(r.anmeldung.kontakt.mail, "rosa@example.ch");
      nr = r.nummer;
      const [z] = await sql`select lfd, mail, status from public.anmeldungen where nummer = ${nr}`;
      assertEquals([z.lfd, z.mail, z.status], [1, "rosa@example.ch", "aktiv"]);
      await bisMails(2);
      assertEquals(postfach.map((m) => [m.art, m.an]).sort(), [["team", "team@example.ch,zwei@example.ch"], ["teilnehmende", "rosa@example.ch"]]);
      assert(postfach.find((m) => m.art === "teilnehmende").text.includes(`Buchungsnummer: ${nr}`));
      const offen = await sql`select count(*)::int n from public.mails where status not in ('gesendet', 'ersetzt')`;
      assertEquals(offen[0].n, 0);
      assertEquals((await sql`select token from public.anmeldungen where nummer = ${nr}`)[0].token, null);
      assertEquals((await post({ aktion: "bestaetigen", token })).grund, "link-ungueltig");
      assertEquals((await post({ aktion: "bestaetigen", token, ansehen: true })).grund, "link-ungueltig");
      await warte(300);
      assertEquals(postfach.length, 2); // keine weiteren Mails
    });

    await t.step("falsche Links: link-ungueltig, ohne Zähler", async () => {
      for (const token of ["", "kurz", "x".repeat(43) + "!", "A".repeat(43), 5]) {
        assertEquals((await post({ aktion: "bestaetigen", token })).grund, "link-ungueltig");
      }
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
      const von = (i: number) => fetch(FN, { method: "POST", headers: { "x-forwarded-for": "10.9.9.9" }, body: JSON.stringify({ aktion: "senden", v: 2, anmeldung: anmeldung(`ip${i}@example.ch`) }) }).then((r) => r.json());
      const r: any[] = [];
      for (let i = 0; i < 11; i++) r.push(await von(i));
      assertEquals(r.filter((x) => x.ok).length, 10);
      assertEquals(r[10].grund, "fehler");
      await sql`delete from public.anmeldungen where mail like 'ip%@example.ch'`;
      await sql`delete from public.zaehler where schluessel like 'neu%' or schluessel like 'b:ip%'`;
    });

    await t.step("Honeypot: Schein-Antwort, nichts gespeichert", async () => {
      const r = await post({ aktion: "senden", anmeldung: { ...anmeldung("bot@example.ch"), website_url: "http://spam" } });
      assertEquals([r.ok, r.bestaetigen], [true, true]);
      assertEquals((await sql`select count(*)::int n from public.anmeldungen where mail = 'bot@example.ch'`)[0].n, 0);
    });

    await t.step("ungültige Eingaben", async () => {
      assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("x@y") })).text, "Mailadresse ungültig");
      // Nur Kinder ist erlaubt (das Team klärt das selbst): kommt durch die Prüfung und
      // scheitert erst an der alten Seitenversion (v: 1), damit nichts gespeichert wird.
      assertEquals((await post({ aktion: "senden", v: 1, anmeldung: anmeldung("kind@example.ch", [person("kind")]) })).text, "Bitte die Seite neu laden.");
      assertEquals((await post({ aktion: "gibtsnicht" })).grund, "fehler");
      const r = await fetch(FN, { method: "POST", body: "{kaputt" });
      assertEquals(r.status, 400); await r.body?.cancel();
    });

    await t.step("Warteliste und zwei gleichzeitige Anmeldungen um den letzten Platz", async () => {
      // 43 Personen direkt eintragen, mit Rosa (1) sind es 44 von 45.
      const viele = { kontakt: { name: "Gross Gruppe", mail: "gruppe@example.ch", telefon: "" }, personen: Array.from({ length: 43 }, () => person()), essen: "", bemerkung: "", warteliste: [], schaetzung: 0 };
      await sql`insert into public.anmeldungen (nummer, lfd, mail, daten) values ('R27-GGGGGG', nextval('public.lfd_seq'), 'gruppe@example.ch', ${sql.json(viele)})`;
      // Beide abgeschickt (noch keine Plätze), dann gleichzeitig bestätigt.
      for (const m of ["a@example.ch", "b@example.ch"]) assertEquals((await post({ aktion: "senden", anmeldung: anmeldung(m) })).bestaetigen, true);
      for (let i = 0; i < 50 && !(tokenAus("a@example.ch") && tokenAus("b@example.ch")); i++) await warte(100);
      const [a, b] = await Promise.all([
        post({ aktion: "bestaetigen", token: tokenAus("a@example.ch") }),
        post({ aktion: "bestaetigen", token: tokenAus("b@example.ch") }),
      ]);
      assertEquals([a.ok, b.ok], [true, true]);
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
      await sql`delete from public.zaehler where schluessel like 'b:%'`;
      const r = await anmeldenFest("rosa@example.ch");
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
      assert(r.anmeldungen.length >= 5);
      assert(r.anmeldungen.some((a: any) => a.status === "storniert"));
      assert(r.anmeldungen.every((a: any) => a.status !== "unbestaetigt"));
      assert(r.unbestaetigt >= 3); // c, d, e haben nie bestätigt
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

    await t.step("Seite von vor der Umstellung (ohne v): neue Anmeldung abgelehnt, nichts gespeichert", async () => {
      await sql`delete from public.zaehler where schluessel like 'neu%'`;
      const r = await post({ aktion: "senden", v: undefined, anmeldung: anmeldung("alt@example.ch") });
      assertEquals([r.ok, r.grund], [false, "fehler"]);
      assertEquals((await sql`select count(*)::int n from public.anmeldungen where mail = 'alt@example.ch'`)[0].n, 0);
    });

    await t.step("nochmals abschicken innert 10 Minuten: link-unterwegs, Angaben bleiben, keine neue Mail", async () => {
      postfach.length = 0;
      await sql`delete from public.zaehler where schluessel like 'neu%'`;
      assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("g@example.ch") })).bestaetigen, true);
      await bisMailsAn("g@example.ch", 1);
      const alt = tokenAus("g@example.ch");
      // Jemand schickt mit derselben Adresse andere Angaben: abgelehnt, der Link bleibt bei den ersten.
      for (const v of ["Lea", "Noa"]) {
        assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("g@example.ch", [person("erwachsen", [1, 0, 0, 0, 0, 0, 0], v)]) })).grund, "link-unterwegs");
      }
      await warte(300);
      assertEquals(postfach.filter((m) => m.an === "g@example.ch").length, 1);
      assertEquals((await sql`select count(*)::int n from public.anmeldungen where mail = 'g@example.ch'`)[0].n, 1);
      const r = await post({ aktion: "bestaetigen", token: alt });
      assertEquals([r.ok, r.anmeldung.personen[0].vorname, r.anmeldung.personen[0].naechte.join("")], [true, "Mia", "1111111"]);
    });

    await t.step("neuer Link nach 10 Minuten: der alte gilt nicht mehr", async () => {
      postfach.length = 0;
      await sql`delete from public.zaehler where schluessel like 'neu%'`;
      const r0 = await post({ aktion: "senden", anmeldung: anmeldung("h@example.ch") });
      assertEquals(r0.bestaetigen, true, JSON.stringify(r0));
      await bisMailsAn("h@example.ch", 1);
      const alt = tokenAus("h@example.ch");
      const zaehler = async () => (await sql`select coalesce(sum(n), 0)::int n from public.zaehler where schluessel like 'neu%'`)[0].n;
      const vorher = await zaehler();
      await sql`delete from public.zaehler where schluessel = 'b:h@example.ch'`;
      assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("h@example.ch", [person("erwachsen", [0, 1, 0, 0, 0, 0, 0], "Ida")]) })).bestaetigen, true);
      assertEquals(await zaehler(), vorher); // Ersetzen zählt nicht als neue Anmeldung
      await bisMailsAn("h@example.ch", 2);
      const neu = tokenAus("h@example.ch");
      assert(neu && neu !== alt);
      assertEquals((await post({ aktion: "bestaetigen", token: alt })).grund, "link-ungueltig");
      const r1 = await post({ aktion: "bestaetigen", token: neu });
      assertEquals([r1.ok, r1.anmeldung.personen[0].vorname], [true, "Ida"], JSON.stringify(r1));
    });

    await t.step("abgelaufener Link (älter als 7 Tage): link-ungueltig", async () => {
      postfach.length = 0;
      await sql`delete from public.zaehler where schluessel like 'neu%'`;
      assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("i@example.ch") })).bestaetigen, true);
      await bisMailsAn("i@example.ch", 1);
      await sql`update public.anmeldungen set erstellt = now() - interval '8 days' where mail = 'i@example.ch'`;
      assertEquals((await post({ aktion: "bestaetigen", token: tokenAus("i@example.ch") })).grund, "link-ungueltig");
      assertEquals((await sql`select status from public.anmeldungen where mail = 'i@example.ch'`)[0].status, "unbestaetigt");
    });

    await t.step("inzwischen schon angemeldet: mail-vorhanden, die unbestätigte fällt weg", async () => {
      postfach.length = 0;
      await sql`delete from public.zaehler where schluessel like 'neu%'`;
      assertEquals((await post({ aktion: "senden", anmeldung: anmeldung("j@example.ch") })).bestaetigen, true);
      await bisMailsAn("j@example.ch", 1);
      const token = tokenAus("j@example.ch");
      await sql`insert into public.anmeldungen (nummer, lfd, mail, daten) values ('R27-JJJJJJ', nextval('public.lfd_seq'), 'j@example.ch', ${sql.json({ ...anmeldung("j@example.ch"), warteliste: [], schaetzung: 0 })})`;
      const r = await post({ aktion: "bestaetigen", token });
      assertEquals([r.ok, r.grund, r.mail], [false, "mail-vorhanden", "j@example.ch"]);
      assertEquals((await sql`select count(*)::int n from public.anmeldungen where mail = 'j@example.ch'`)[0].n, 1);
      await bisMailsAn("j@example.ch", 2);
      assert(postfach.some((m) => m.an === "j@example.ch" && m.text.includes("R27-JJJJJJ")));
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
