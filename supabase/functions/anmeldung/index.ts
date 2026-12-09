// Edge Function «anmeldung»: Anmelden, Bestätigen, Ändern, Abmelden, Nummer
// schicken, Team-Ansicht und Mailversand.
// POST, Körper JSON (als text/plain, damit der Browser keine Vorabfrage macht).
//
// Neue Anmeldungen sind erst «unbestaetigt»: Die Familie bekommt eine Mail mit
// einem Link (ohne Namen, ohne Text aus dem Formular). Erst der Klick macht sie
// «aktiv»: dann zählen die Plätze, es gibt eine Buchungsnummer und die Team-Mail.
//
// Geheimnisse (Supabase → Edge Functions → Secrets, setzt Adrian):
//   TEAM_PASSWORT    Passwort für team.html
//   MAIL_SCHLUESSEL  gleicher Wert wie die Skripteigenschaft im Mail-Skript
// Nicht geheim, in der Tabelle public.einstellungen: team_mails, mail_url.

import postgres from "npm:postgres@3.4.5";
import { LAGER } from "./lager.ts";
import {
  type Buchung, type Daten, geschlossen, kosten, type Mail, mailAbmeldung, mailBestaetigen, mailBestaetigung, mailGueltig, mailNorm,
  mailNummer, mailTeam, neueNummer, neuesToken, nummerNorm, pruefen, TAGE_GUELTIG, tokenGueltig, tokenHash, txt, warteliste,
} from "./logik.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 10 });
type Tx = postgres.TransactionSql;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
  "Access-Control-Max-Age": "86400",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

// Alle Schreibvorgänge laufen nacheinander (eine Sperre fürs ganze Lager),
// damit zwei gleichzeitige Anmeldungen nicht dieselben letzten Plätze bekommen.
const SPERRE = 2027_0731;

type Ergebnis = { antwort: Record<string, unknown>; mails?: number[] };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ ok: true, hinweis: `Anmeldungen ${LAGER.titel}` });
  const roh = await req.text();
  if (roh.length > 60_000) return json({ ok: false, grund: "fehler", text: "Anfrage zu gross" }, 413);
  let body: Record<string, any>;
  try { body = JSON.parse(roh); } catch { return json({ ok: false, grund: "fehler", text: "Ungültige Anfrage" }, 400); }
  if (!body || typeof body !== "object") return json({ ok: false, grund: "fehler", text: "Ungültige Anfrage" }, 400);
  // Absender-Adresse für Zähler pro Gerät. Lässt sich fälschen, darum gelten
  // daneben immer auch die gemeinsamen Grenzen.
  body.__ip = String(req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 45) || "?";

  try {
    let e: Ergebnis;
    switch (body.aktion) {
      case "senden": e = await sql.begin((tx) => senden(tx, body)) as Ergebnis; break;
      case "bestaetigen": e = await sql.begin((tx) => bestaetigen(tx, body)) as Ergebnis; break;
      case "laden": e = await sql.begin((tx) => laden(tx, body)) as Ergebnis; break;
      case "nummer": e = await sql.begin((tx) => nummerSenden(tx, body)) as Ergebnis; break;
      case "stornieren": e = await sql.begin((tx) => stornieren(tx, body)) as Ergebnis; break;
      case "team": return json(await team(body));
      case "mails": return json(await versenden(null));
      default: return json({ ok: false, grund: "fehler", text: "Unbekannte Aktion" }, 400);
    }
    // Mails erst nach dem Speichern und ohne dass die Seite darauf wartet.
    if (e.mails && e.mails.length) {
      const p = versenden(e.mails).catch((err) => console.error("Mailversand:", err));
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(p);
    }
    return json(e.antwort);
  } catch (err) {
    console.error(err);
    return json({ ok: false, grund: "fehler", text: "Interner Fehler" }, 500);
  }
});

// ---------- Lesen und Schreiben ----------

async function sperren(tx: Tx) { await tx`select pg_advisory_xact_lock(${SPERRE})`; }
// Sperre pro Zähler (Mailadresse, Team-Passwort): Prüfen und Hochzählen am Stück,
// damit viele gleichzeitige Versuche nicht alle an der Grenze vorbeikommen.
async function sperrenFuer(tx: Tx, schluessel: string) { await tx`select pg_advisory_xact_lock(1, hashtext(${schluessel}))`; }

function alsBuchung(r: any): Buchung {
  return {
    ...(r.daten as Daten), nummer: r.nummer, lfd: r.lfd, status: r.status,
    erstellt: new Date(r.erstellt).toISOString(), geaendert: new Date(r.geaendert).toISOString(),
  };
}
// Bestätigte und abgemeldete Buchungen. Unbestätigte zählen nirgends mit.
async function lesen(tx: Tx | typeof sql) {
  const rows = await tx`select nummer, lfd, status, daten, erstellt, geaendert from public.anmeldungen
    where status <> 'unbestaetigt' order by lfd`;
  return rows.map(alsBuchung);
}

async function einstellung(tx: Tx | typeof sql, schluessel: string) {
  const [r] = await tx`select wert from public.einstellungen where schluessel = ${schluessel}`;
  return r ? String(r.wert) : "";
}

async function mailAnlegen(tx: Tx, nummer: string, art: "teilnehmende" | "team", an: string, m: Mail) {
  const [r] = await tx`insert into public.mails (nummer, art, an, betreff, text)
    values (${nummer}, ${art}, ${an}, ${m.betreff}, ${m.text}) returning id`;
  return Number(r.id);
}
async function teamMail(tx: Tx, was: string, a: Buchung) {
  const team = (await einstellung(tx, "team_mails")).split(",").map((x) => x.trim()).filter(Boolean);
  return team.length ? [await mailAnlegen(tx, a.nummer, "team", team.join(","), mailTeam(was, a))] : [];
}

// ---------- Begrenzungen ----------

// Zählt plus dazu (Fenster in Sekunden) und gibt den neuen Stand zurück.
async function zaehlen(tx: Tx, schluessel: string, sekunden: number, plus = 1) {
  const [r] = await tx`
    insert into public.zaehler (schluessel, n, bis) values (${schluessel}, ${plus}, now() + make_interval(secs => ${sekunden}))
    on conflict (schluessel) do update set
      n   = case when public.zaehler.bis < now() then excluded.n   else public.zaehler.n + excluded.n end,
      bis = case when public.zaehler.bis < now() then excluded.bis else public.zaehler.bis end
    returning n`;
  return Number(r.n);
}
async function stand(tx: Tx, schluessel: string) {
  const [r] = await tx`select n from public.zaehler where schluessel = ${schluessel} and bis >= now()`;
  return r ? Number(r.n) : 0;
}
// Fehlversuche (Öffnen, Ändern, Abmelden) pro Mailadresse und Stunde: höchstens 10
// vom selben Gerät, 50 insgesamt. So kann niemand mit ein paar falschen Nummern
// eine Familie aus ihrer eigenen Buchung aussperren.
const darfVersuchen = async (tx: Tx, mail: string, ip: string) =>
  (await stand(tx, `v:${mailNorm(mail)}|${ip}`)) < 10 && (await stand(tx, "v:" + mailNorm(mail))) < 50;
const fehlversuch = async (tx: Tx, mail: string, ip: string) => {
  await zaehlen(tx, `v:${mailNorm(mail)}|${ip}`, 3600);
  await zaehlen(tx, "v:" + mailNorm(mail), 3600);
};
// Höchstens eine «Nummer»-Mail pro Adresse und 10 Minuten.
const darfMailen = async (tx: Tx, mail: string) => (await zaehlen(tx, "m:" + mail, 600)) === 1;
// Höchstens eine Mail zum Bestätigen pro Adresse und 10 Minuten.
const darfLinkMailen = async (tx: Tx, mail: string) => (await zaehlen(tx, "b:" + mail, 600)) === 1;
// Höchstens maxNeuProStunde neue Buchungen pro Stunde, insgesamt.
// Dazu höchstens 10 neue pro Gerät und Stunde, damit nicht einer alle aufbraucht.
const darfNeu = async (tx: Tx, ip: string) =>
  (await zaehlen(tx, "neu-ip:" + ip, 3600)) <= 10 &&
  (await zaehlen(tx, "neu:" + Math.floor(Date.now() / 3_600_000), 3700)) <= LAGER.maxNeuProStunde;
// Mails bei Änderungen: höchstens 5 pro Buchung und Stunde (sonst leert eine
// Schleife das Gmail-Kontingent für alle). Die Änderung selbst wird trotzdem gespeichert.
const darfAenderungMailen = async (tx: Tx, nummer: string) => (await zaehlen(tx, "aend:" + nummer, 3600)) <= 5;
// Noch nicht verschickte Mails an die Familie sind überholt, sobald eine neuere kommt.
async function ersetzen(tx: Tx, nummer: string) {
  await tx`update public.mails set status = 'ersetzt' where nummer = ${nummer} and art = 'teilnehmende' and status = 'offen'`;
}

// ---------- Aktionen ----------

async function senden(tx: Tx, body: Record<string, any>): Promise<Ergebnis> {
  const roh = body.anmeldung || {};
  // Bot (verstecktes Feld ausgefüllt): still verwerfen.
  if (txt(roh.website_url, 200)) return { antwort: { ok: true, bestaetigen: true } };
  const a = pruefen(roh);
  if (typeof a === "string") return { antwort: { ok: false, grund: "fehler", text: a } };
  await sperren(tx);
  const alle = await lesen(tx);

  if (body.nummer) {
    if (!await darfVersuchen(tx, a.kontakt.mail, body.__ip)) return { antwort: { ok: false, grund: "zu-viele-versuche" } };
    const alt = alle.find((x) => x.nummer === nummerNorm(body.nummer) && x.kontakt.mail === a.kontakt.mail && x.status !== "storniert");
    if (!alt) { await fehlversuch(tx, a.kontakt.mail, body.__ip); return { antwort: { ok: false, grund: "nicht-gefunden" } }; }
    a.warteliste = warteliste(a.personen, alle, alt.nummer);
    a.schaetzung = Math.round(kosten(a.personen).mitte / 10) * 10;
    const [r] = await tx`update public.anmeldungen set daten = ${tx.json(a as any)}, geaendert = now()
      where nummer = ${alt.nummer} returning nummer, lfd, status, daten, erstellt, geaendert`;
    const neu = alsBuchung(r);
    let mails: number[] = [];
    if (await darfAenderungMailen(tx, neu.nummer)) {
      await ersetzen(tx, neu.nummer);
      mails = [await mailAnlegen(tx, neu.nummer, "teilnehmende", neu.kontakt.mail, mailBestaetigung(neu, false)), ...await teamMail(tx, "Änderung", neu)];
    }
    return { antwort: { ok: true, nummer: neu.nummer, neu: false, warteliste: neu.warteliste }, mails };
  }

  if (geschlossen()) return { antwort: { ok: false, grund: "geschlossen" } };
  const vorhanden = alle.find((x) => x.kontakt.mail === a.kontakt.mail && x.status !== "storniert");
  if (vorhanden) {
    const mails = await darfMailen(tx, vorhanden.kontakt.mail)
      ? [await mailAnlegen(tx, vorhanden.nummer, "teilnehmende", vorhanden.kontakt.mail, mailNummer(vorhanden))] : [];
    return { antwort: { ok: false, grund: "mail-vorhanden" }, mails };
  }
  // Seiten von vor der Umstellung kennen den Link nicht und würden «angemeldet» zeigen.
  if (Number(body.v) !== 2) return { antwort: { ok: false, grund: "fehler", text: "Bitte die Seite neu laden." } };
  a.schaetzung = Math.round(kosten(a.personen).mitte / 10) * 10;
  const mail = a.kontakt.mail;
  // Schon eine unbestätigte mit dieser Adresse: neue Angaben nur zusammen mit
  // einem neuen Link (höchstens alle 10 Minuten). So tauscht niemand still die
  // Angaben hinter einem Link aus, den die Familie schon hat. Ersetzen zählt
  // nicht als neue Anmeldung.
  const [offen] = await tx`select nummer from public.anmeldungen where mail = ${mail} and status = 'unbestaetigt'`;
  if (offen) {
    if (!await darfLinkMailen(tx, mail)) return { antwort: { ok: false, grund: "link-unterwegs" } };
  } else {
    if (!await darfNeu(tx, body.__ip)) return { antwort: { ok: false, grund: "fehler", text: "Gerade sehr viele Anmeldungen. Bitte in einer Stunde nochmals versuchen." } };
    await darfLinkMailen(tx, mail); // zählt mit, damit gleich danach kein zweiter Link kommt
  }
  const token = neuesToken();
  let nummer: string;
  if (offen) {
    nummer = offen.nummer;
    await tx`update public.anmeldungen set daten = ${tx.json(a as any)}, token = ${await tokenHash(token)}, erstellt = now(), geaendert = now()
      where nummer = ${nummer}`;
    await ersetzen(tx, nummer); // der alte Link gilt nicht mehr
  } else {
    do { nummer = neueNummer(); } while ((await tx`select 1 from public.anmeldungen where nummer = ${nummer}`).length);
    await tx`insert into public.anmeldungen (nummer, status, lfd, mail, daten, token)
      values (${nummer}, 'unbestaetigt', null, ${mail}, ${tx.json(a as any)}, ${await tokenHash(token)})`;
  }
  const mails = [await mailAnlegen(tx, nummer, "teilnehmende", mail, mailBestaetigen(token))];
  return { antwort: { ok: true, bestaetigen: true }, mails };
}

// Link aus der Mail. Mit ansehen: true nur die Angaben zeigen (ändert nichts,
// damit Mailprogramme, die Links vorab öffnen, nichts bestätigen). Sonst wird
// die Anmeldung fest, und der Link gilt danach nicht mehr.
async function bestaetigen(tx: Tx, body: Record<string, any>): Promise<Ergebnis> {
  const ungueltig = { antwort: { ok: false, grund: "link-ungueltig" } };
  if (!tokenGueltig(body.token)) return ungueltig;
  const hash = await tokenHash(body.token);
  // Erst ohne Sperre nachsehen, damit falsche Links niemanden aufhalten.
  const [vorab] = await tx`select status, daten, erstellt < now() - make_interval(days => ${TAGE_GUELTIG}) as abgelaufen
    from public.anmeldungen where token = ${hash}`;
  if (!vorab || vorab.status !== "unbestaetigt" || vorab.abgelaufen) return ungueltig;
  if (body.ansehen) {
    const d = vorab.daten as Daten;
    return { antwort: { ok: true, offen: true, anmeldung: { kontakt: d.kontakt, personen: d.personen, essen: d.essen, bemerkung: d.bemerkung } } };
  }
  await sperren(tx);
  const [r] = await tx`select nummer, lfd, status, mail, daten, erstellt, geaendert,
      erstellt < now() - make_interval(days => ${TAGE_GUELTIG}) as abgelaufen
    from public.anmeldungen where token = ${hash}`;
  if (!r || r.status !== "unbestaetigt" || r.abgelaufen) return ungueltig;
  const alle = await lesen(tx);
  // Inzwischen auf anderem Weg mit derselben Adresse angemeldet: die bestehende gilt.
  const vorhanden = alle.find((x) => x.kontakt.mail === r.mail && x.status !== "storniert");
  if (vorhanden) {
    await tx`delete from public.anmeldungen where nummer = ${r.nummer}`;
    const mails = await darfMailen(tx, r.mail)
      ? [await mailAnlegen(tx, vorhanden.nummer, "teilnehmende", r.mail, mailNummer(vorhanden))] : [];
    return { antwort: { ok: false, grund: "mail-vorhanden", mail: r.mail }, mails };
  }
  // Anmeldeschluss: zählt, wann das Formular abgeschickt wurde.
  if (geschlossen(new Date(r.erstellt))) return { antwort: { ok: false, grund: "geschlossen" } };
  const d = r.daten as Daten;
  // Plätze erst jetzt vergeben: wer zuerst bestätigt, bekommt sie.
  d.warteliste = warteliste(d.personen, alle, null);
  const [z] = await tx`update public.anmeldungen
    set status = 'aktiv', token = null, lfd = nextval('public.lfd_seq'), daten = ${tx.json(d as any)}, erstellt = now(), geaendert = now()
    where nummer = ${r.nummer} returning nummer, lfd, status, daten, erstellt, geaendert`;
  const neu = alsBuchung(z);
  const mails = [await mailAnlegen(tx, neu.nummer, "teilnehmende", neu.kontakt.mail, mailBestaetigung(neu, true)), ...await teamMail(tx, "Neue Anmeldung", neu)];
  return { antwort: { ok: true, nummer: neu.nummer, neu: true, warteliste: neu.warteliste, anmeldung: neu }, mails };
}

async function laden(tx: Tx, body: Record<string, any>): Promise<Ergebnis> {
  const mail = mailNorm(body.mail);
  // Ungültige Adressen gar nicht erst zählen (sonst füllt Unsinn die Tabelle zaehler).
  if (!mailGueltig(mail)) return { antwort: { ok: false, grund: "nicht-gefunden" } };
  await sperrenFuer(tx, "v:" + mail);
  if (!await darfVersuchen(tx, mail, body.__ip)) return { antwort: { ok: false, grund: "zu-viele-versuche" } };
  const [r] = await tx`select nummer, lfd, status, daten, erstellt, geaendert from public.anmeldungen
    where nummer = ${nummerNorm(body.nummer)} and mail = ${mail} and status = 'aktiv'`;
  if (!r) { await fehlversuch(tx, mail, body.__ip); return { antwort: { ok: false, grund: "nicht-gefunden" } }; }
  return { antwort: { ok: true, anmeldung: alsBuchung(r) } };
}

// Antwort ist immer gleich, damit niemand herausfindet, wer angemeldet ist.
async function nummerSenden(tx: Tx, body: Record<string, any>): Promise<Ergebnis> {
  const mail = mailNorm(body.mail);
  if (!mailGueltig(mail)) return { antwort: { ok: true } };
  const [r] = await tx`select nummer, lfd, status, daten, erstellt, geaendert from public.anmeldungen
    where mail = ${mail} and status = 'aktiv'`;
  const mails = r && await darfMailen(tx, mail) ? [await mailAnlegen(tx, r.nummer, "teilnehmende", mail, mailNummer(alsBuchung(r)))] : [];
  return { antwort: { ok: true }, mails };
}

async function stornieren(tx: Tx, body: Record<string, any>): Promise<Ergebnis> {
  const mail = mailNorm(body.mail);
  if (!mailGueltig(mail)) return { antwort: { ok: false, grund: "nicht-gefunden" } };
  await sperrenFuer(tx, "v:" + mail);
  if (!await darfVersuchen(tx, mail, body.__ip)) return { antwort: { ok: false, grund: "zu-viele-versuche" } };
  await sperren(tx);
  const [r] = await tx`update public.anmeldungen set status = 'storniert', geaendert = now()
    where nummer = ${nummerNorm(body.nummer)} and mail = ${mail} and status = 'aktiv'
    returning nummer, lfd, status, daten, erstellt, geaendert`;
  if (!r) { await fehlversuch(tx, mail, body.__ip); return { antwort: { ok: false, grund: "nicht-gefunden" } }; }
  const a = alsBuchung(r);
  await ersetzen(tx, a.nummer);
  const mails = [await mailAnlegen(tx, a.nummer, "teilnehmende", a.kontakt.mail, mailAbmeldung(a)), ...await teamMail(tx, "Abmeldung", a)];
  return { antwort: { ok: true }, mails };
}

async function gleich(a: string, b: string) {
  const h = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

// Nach 20 falschen Passwörtern vom selben Gerät 15 Minuten gesperrt,
// nach 200 insgesamt für alle (Schutz, falls jemand die Absender-Adresse fälscht).
async function team(body: Record<string, any>) {
  const pw = Deno.env.get("TEAM_PASSWORT") || "";
  const pruefung = await sql.begin(async (tx) => {
    await sperrenFuer(tx, "pw");
    const geraet = "pw:" + body.__ip;
    if ((await stand(tx, geraet)) >= 20 || (await stand(tx, "pw")) >= 200) return "zu-viele-versuche";
    if (pw && await gleich(String(body.passwort || ""), pw)) return "ok";
    await zaehlen(tx, geraet, 900);
    await zaehlen(tx, "pw", 900);
    return "passwort";
  });
  if (pruefung === "zu-viele-versuche") return { ok: false, grund: pruefung };
  if (pruefung === "passwort") {
    await new Promise((r) => setTimeout(r, 800));
    return { ok: false, grund: "passwort" };
  }
  const [anmeldungen, probleme, [offen]] = await Promise.all([
    lesen(sql),
    sql`select erstellt, nummer, art, an, betreff, fehler from public.mails where status = 'fehlgeschlagen' order by erstellt desc limit 50`,
    sql`select count(*)::int n from public.anmeldungen where status = 'unbestaetigt'`,
  ]);
  return {
    ok: true, anmeldungen, unbestaetigt: offen.n,
    mailProbleme: probleme.map((m) => ({ ...m, erstellt: new Date(m.erstellt).toISOString() })),
  };
}

// ---------- Mailversand über das Mail-Skript (Gmail) ----------

const MAX_VERSUCHE = 5;

// Verschickt fällige Mails (oder nur die mit diesen IDs). Läuft nach jeder
// Aktion und alle 10 Minuten über pg_cron, um Fehlgeschlagenes nachzuholen.
// Höchstens 5 pro Lauf: 5 × 30 s Wartezeit bleiben unter der Frist von 10 Minuten,
// so beansprucht kein zweiter Lauf eine Mail, die noch an der Reihe ist.
// Das Mail-Skript merkt sich die Kennung und verschickt dieselbe Mail nie zweimal,
// auch wenn hier die Antwort verloren ging und die Mail nochmals drankommt.
async function versenden(nurIds: number[] | null) {
  const url = await einstellung(sql, "mail_url");
  const schluessel = Deno.env.get("MAIL_SCHLUESSEL") || "";
  // Beanspruchen: «unterwegs» mit Frist, falls die Funktion mittendrin abbricht.
  const faellig = await sql`
    update public.mails set status = 'unterwegs', versuche = versuche + 1, naechster = now() + interval '10 minutes'
    where id in (
      select id from public.mails
      where status in ('offen', 'unterwegs') and naechster <= now()
        ${nurIds ? sql`and id = any(${nurIds})` : sql``}
      order by id for update skip locked limit 5)
    returning id, art, an, betreff, text, versuche, extract(epoch from erstellt)::bigint as seit`;
  let gesendet = 0;
  for (const m of faellig) {
    let ergebnis: { ok?: boolean; grund?: string } = {};
    try {
      if (!url || !schluessel) throw new Error(!url ? "mail_url fehlt" : "MAIL_SCHLUESSEL fehlt");
      const r = await fetch(url, {
        method: "POST", redirect: "follow", signal: AbortSignal.timeout(30_000),
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ schluessel, kennung: `${m.id}-${m.seit}`, art: m.art, an: m.an, betreff: m.betreff, text: m.text }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      ergebnis = await r.json();
    } catch (err) {
      ergebnis = { ok: false, grund: String((err as Error).message || err) };
    }
    if (ergebnis.ok) {
      gesendet++;
      // Der Link zum Bestätigen steht danach nur noch in der Mail selbst.
      await sql`update public.mails set status = 'gesendet', fehler = null,
        text = regexp_replace(text, 'bestaetigen=[A-Za-z0-9_-]+', 'bestaetigen=(entfernt)', 'g') where id = ${m.id}`;
    } else if (ergebnis.grund === "kontingent") {
      // Gmail-Tageskontingent knapp: später nochmals, zählt nicht als Fehlversuch.
      await sql`update public.mails set status = 'offen', versuche = versuche - 1, naechster = now() + interval '1 hour', fehler = 'Kontingent' where id = ${m.id}`;
    } else if (m.versuche >= MAX_VERSUCHE || ergebnis.grund === "empfaenger" || ergebnis.grund === "leer") {
      // Ungültige Empfänger oder leere Mail: nochmals versuchen hilft nicht.
      await sql`update public.mails set status = 'fehlgeschlagen', fehler = ${String(ergebnis.grund || "unbekannt").slice(0, 300)} where id = ${m.id}`;
    } else {
      await sql`update public.mails set status = 'offen', naechster = now() + make_interval(mins => ${10 * m.versuche}),
        fehler = ${String(ergebnis.grund || "unbekannt").slice(0, 300)} where id = ${m.id}`;
    }
  }
  return { ok: true, faellig: faellig.length, gesendet };
}
