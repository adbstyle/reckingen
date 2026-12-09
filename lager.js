// Gemeinsame Logik für Anmeldeseite (index.html) und Team-Ansicht (team.html):
// Alterskategorie, Kosten pro Person, Belegung pro Nacht, Export fürs
// Abrechnungs-Excel und der Speicher (Simulation im Browser oder Supabase).
(function () {
  "use strict";
  const C = window.LAGER;
  if (!C || typeof C !== "object") return;

  const A = Object.assign({ kurtaxeVoll: 4, kurtaxeHalb: 1.5 }, C.alter || {});
  const K = C.kosten || {};
  const STUFEN = (Array.isArray(K.logisStufen) && K.logisStufen.length ? K.logisStufen
    : [{ ab: 0, preis: 22 }, { ab: 24, preis: 21 }, { ab: 30, preis: 20 }, { ab: 35, preis: 19 }])
    .slice().sort((a, b) => a.ab - b.ab);

  /* ---------- Datum ---------- */

  const parse = (s) => {
    const [y, m, d] = String(s || "").split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  let VON = parse(C.von), BIS = parse(C.bis);
  if (!(VON < BIS)) { VON = isNaN(VON) ? new Date(C.jahr || 2027, 6, 24) : VON; BIS = addDays(VON, 7); }
  const N = Math.max(1, Math.round((BIS - VON) / 864e5));
  const JAHR = VON.getFullYear();
  const TAGE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const TAGE_LANG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli",
    "August", "September", "Oktober", "November", "Dezember"];
  const tag = (i) => addDays(VON, i);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const nachtKurz = (i) => `${TAGE[tag(i).getDay()]} ${tag(i).getDate()}./${tag(i + 1).getDate()}.`;
  const nachtLang = (i) => {
    const a = tag(i), b = tag(i + 1);
    return `Nacht von ${TAGE_LANG[a.getDay()]}, ${a.getDate()}. ${MONATE[a.getMonth()]}, auf ${TAGE_LANG[b.getDay()]}, ${b.getDate()}. ${MONATE[b.getMonth()]}`;
  };
  const kurz = (d) => `${TAGE[d.getDay()]} ${d.getDate()}. ${MONATE[d.getMonth()]}`;

  /* ---------- Personen ---------- */

  // Alterskategorien aus config.js (Alter während des Lagers).
  const KATS = (Array.isArray(C.kategorien) ? C.kategorien : []).map((k) => ({
    key: String(k.key), titel: String(k.titel || k.key), hinweis: String(k.hinweis || ""),
    punkte: Number(k.punkte) || 0, kurtaxe: Number(k.kurtaxe) || 0, volljaehrig: !!k.volljaehrig,
    logis: k.logis !== false,
  }));

  // Einteilung wie in der Abrechnung: "erw" zählt einen Punkt, "juki" einen halben.
  function einteilung(p) {
    const k = p && KATS.find((x) => x.key === p.kat);
    if (!k) return null;
    return { ...k, erw: k.punkte >= 1, text: k.hinweis ? `${k.titel} (${k.hinweis})` : k.titel };
  }

  // Braucht die Person einen Schlafplatz (und zahlt Logis)? Ohne Kategorie: ja.
  const mitBett = (p) => { const e = einteilung(p); return !e || e.logis; };

  const naechteVon = (p) => Array.from({ length: N }, (_, i) => !!(p.naechte && p.naechte[i]));
  const anzNaechte = (p) => naechteVon(p).filter(Boolean).length;

  // Zusammenhängende Zeiträume, z. B. "Sa 24. Juli bis Mi 28. Juli".
  function zeitraum(p) {
    const n = naechteVon(p);
    if (n.every(Boolean)) return "die ganze Woche";
    const teile = [];
    for (let i = 0; i < N; i++) {
      if (!n[i]) continue;
      let j = i;
      while (j + 1 < N && n[j + 1]) j++;
      teile.push(`${kurz(tag(i))} bis ${kurz(tag(j + 1))}`);
      i = j;
    }
    return teile.length ? teile.join(" und ") : "keine Nacht";
  }

  // Mit der Zahl der Nächte davor, wie in den Mails: «3 Nächte, Sa 31. Juli bis Di 3. August».
  function naechteText(p) {
    const n = anzNaechte(p);
    return n === N || !n ? zeitraum(p) : `${n} ${n === 1 ? "Nacht" : "Nächte"}, ${zeitraum(p)}`;
  }

  /* ---------- Belegung ---------- */

  const aktive = (liste) => (liste || []).filter((a) => a && a.status !== "storniert");

  function belegungAus(liste, ausser) {
    const b = Array.from({ length: N }, () => 0);
    aktive(liste).forEach((a) => {
      if (ausser && a.nummer === ausser) return;
      (a.personen || []).filter(mitBett).forEach((p) => naechteVon(p).forEach((x, i) => { if (x) b[i]++; }));
    });
    return b;
  }

  function grundBelegung() {
    const l = Array.isArray(C.belegtProNacht) ? C.belegtProNacht : [];
    return Array.from({ length: N }, (_, i) => Math.max(0, Math.round(Number(l[i])) || 0));
  }

  const logisPreis = (anzahl) => {
    const n = Math.min(40, Math.max(20, anzahl)); // wie VLOOKUP(MIN(40,MAX(20,…))) im Excel
    let preis = STUFEN[0].preis;
    STUFEN.forEach((s) => { if (n >= s.ab) preis = s.preis; });
    return preis;
  };

  /* ---------- Kosten ---------- */

  // Ohne Kategorie rechnen wir wie für Erwachsene, damit die Schätzung eher
  // zu hoch als zu tief ist.
  const ersatz = () => ({ punkte: 1, kurtaxe: A.kurtaxeVoll });

  // Kosten einer Anmeldung, überall gleich gerechnet (Formular,
  // Bestätigung, Mail, Team-Ansicht, Apps Script). Logis als Spanne, weil
  // der Preis pro Nacht erst mit der Schlussbelegung feststeht.
  function kosten(personen) {
    let logisMin = 0, logisMax = 0, punkte = 0, kurtaxe = 0, nn = 0, bw = 0;
    (personen || []).forEach((p) => {
      const e = einteilung(p) || ersatz(p);
      const bett = mitBett(p);
      const n = naechteVon(p);
      n.forEach((x) => {
        if (!x) return;
        punkte += e.punkte;
        kurtaxe += e.kurtaxe;
        if (!bett) return; // bis 3 Jahre: kein Logis, keine Nebenkosten
        nn++;
        logisMin += K.logis ? K.logis.min : 19;
        logisMax += K.logis ? K.logis.max : 22;
      });
      if (p.bettwaesche && n.some(Boolean)) bw += Number(K.bettwaesche) || 0; // auch für Kleinkinder möglich
    });
    const neben = nn * (Number(K.nebenkosten) || 0);
    const pp = K.punktpreis || { min: 19, max: 24 };
    const kk = { min: punkte * pp.min, max: punkte * pp.max };
    const logis = { min: logisMin, max: logisMax };
    const fix = kurtaxe + neben + bw;
    const min = logis.min + kk.min + fix, max = logis.max + kk.max + fix;
    return { personenNaechte: nn, punkte, kurtaxe, neben, bw, logis, kk, min, max, mitte: (min + max) / 2 };
  }

  /* ---------- Warteliste ---------- */

  const wlSet = (a) => new Set((a && a.warteliste) || []);
  // Nächte einer Buchung, in denen es mit allen anderen zusammen zu viele sind.
  function wartelisteFuer(personen, belegtOhne) {
    const plaetze = Math.max(1, Math.round(Number(C.plaetze)) || 45);
    const out = [];
    for (let i = 0; i < N; i++) {
      const g = (personen || []).filter((p) => mitBett(p) && naechteVon(p)[i]).length;
      if (g > 0 && belegtOhne[i] + g > plaetze) out.push(iso(tag(i)));
    }
    return out;
  }

  // Text in Exportzellen: Excel würde = + - @ am Anfang als Formel ausführen.
  const zelle = (v) => {
    if (typeof v !== "string") return v;
    const t = v.replace(/[\t\r\n]+/g, " ");
    return /^[=+\-@]/.test(t) ? "'" + t : t;
  };

  /* ---------- Export fürs Abrechnungs-Excel ---------- */

  // Eine Zeile pro Anmeldung wie im Blatt «Übernachtungen»:
  // ID, Vorname, Nachname, dann pro Nacht Erw und Ju/Ki.
  function uebernachtungen(liste) {
    return aktive(liste).map((a, idx) => {
      const pro = Array.from({ length: N }, () => ({ erw: 0, juki: 0 }));
      const wl = wlSet(a);
      let bw = 0, kVoll = 0, kHalb = 0, wartend = 0, ohne = 0;
      (a.personen || []).forEach((p) => {
        const e = einteilung(p) || { erw: false, kurtaxe: 0, logis: true };
        naechteVon(p).forEach((x, i) => {
          if (!x) return;
          if (wl.has(iso(tag(i)))) { wartend++; return; } // Warteliste: noch nicht abrechnen
          // Ohne Logis (bis 3 Jahre): eigene Spalten, nicht bei Erw oder Ju/Ki
          if (!e.logis) { ohne++; return; }
          if (e.erw) pro[i].erw++; else pro[i].juki++;
          if (e.kurtaxe === A.kurtaxeVoll) kVoll++;
          else if (e.kurtaxe === A.kurtaxeHalb) kHalb++;
        });
        if (p.bettwaesche) bw++;
      });
      const n = namen(a);
      return {
        id: a.lfd || idx + 1, nummer: a.nummer, vorname: n.vorname, nachname: n.nachname,
        pro, bettwaesche: bw, kurtaxeVoll: kVoll, kurtaxeHalb: kHalb, wartend, ohneLogis: ohne,
      };
    });
  }

  // Vor- und Nachname der Kontaktperson: aus der passenden Person, sonst
  // letztes Wort als Nachname.
  function namen(a) {
    const name = String(a.kontakt && a.kontakt.name || "").trim();
    const p = (a.personen || []).find((x) => name.toLowerCase().startsWith(String(x.vorname || "").toLowerCase() + " ") &&
      name.toLowerCase().endsWith(" " + String(x.nachname || "").toLowerCase()) && x.nachname);
    if (p) return { vorname: p.vorname, nachname: p.nachname };
    const w = name.split(/\s+/);
    return w.length > 1 ? { vorname: w.slice(0, -1).join(" "), nachname: w[w.length - 1] } : { vorname: name, nachname: "" };
  }

  function uebernachtungenTSV(liste) {
    const rows = uebernachtungen(liste);
    const kopf = ["ID", "Vorname", "Nachname"];
    for (let i = 0; i < N; i++) kopf.push(`${iso(tag(i))} Erw`, `${iso(tag(i))} Ju/Ki`);
    const out = [kopf.join("\t")];
    rows.forEach((r) => out.push([r.id, zelle(r.vorname), zelle(r.nachname), ...r.pro.flatMap((x) => [x.erw, x.juki])].join("\t")));
    return out.join("\n");
  }

  /* ---------- Buchungsnummer ---------- */

  // Ohne verwechselbare Zeichen (0/O, 1/I/L). Zufällig, damit man fremde
  // Buchungen nicht erraten kann.
  const ZEICHEN = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  function neueNummer() {
    const z = new Uint32Array(6);
    (window.crypto || window.msCrypto).getRandomValues(z);
    return `R${String(JAHR).slice(-2)}-` + Array.from(z, (v) => ZEICHEN[v % ZEICHEN.length]).join("");
  }
  const normNummer = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "")
    .replace(/^R(\d\d)/, "R$1-");
  const normMail = (s) => String(s || "").trim().toLowerCase();
  const mailOk = (s) => {
    const m = String(s || "").trim();
    return m.length <= 120 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(m) &&
      !/\.\./.test(m) && !/^\./.test(m) && !/\.@/.test(m);
  };

  /* ---------- Mails (Text, gleich wie im Apps Script) ---------- */

  const chf = (n) => "CHF " + new Intl.NumberFormat("de-CH", { maximumFractionDigits: 0 }).format(n);
  const round10 = (n) => Math.round(n / 10) * 10;

  function wartelisteText(a) {
    const wl = (a.warteliste || []);
    if (!wl.length) return "";
    const alle = (a.personen || []).every((p) => naechteVon(p).every((x, i) => !x || wl.includes(iso(tag(i)))));
    const liste = wl.map((d) => { for (let i = 0; i < N; i++) if (iso(tag(i)) === d) return nachtKurz(i); return d; }).join(", ");
    return alle
      ? `Das Haus ist in euren Nächten im Moment voll. Ihr steht auf der Warteliste (${liste}). Wir melden uns, sobald Platz frei wird. Zahlen müsst ihr erst, wenn ihr dabei seid.`
      : `Für ${wl.length === 1 ? "die Nacht" : "die Nächte"} ${liste} hat es im Moment nicht für alle Platz. Dafür steht ihr auf der Warteliste, wir melden uns.`;
  }
  const nurWarteliste = (a) => (a.warteliste || []).length > 0 &&
    (a.personen || []).every((p) => naechteVon(p).every((x, i) => !x || a.warteliste.includes(iso(tag(i)))));

  function mailBestaetigung(a, link, neu) {
    const k = kosten(a.personen);
    const zeilen = (a.personen || []).map((p) => {
      const e = einteilung(p);
      return `- ${p.vorname} ${p.nachname || ""}`.trimEnd() + ` (${e ? (e.hinweis ? `${e.titel}, ${e.hinweis}` : e.titel) : "?"}), ${naechteText(p)}` +
        (p.bettwaesche ? ", Bettwäsche" : "");
    });
    return {
      betreff: `${neu ? "Anmeldung" : "Änderung"} ${C.titel}: ${a.nummer}`,
      text:
        `Hallo ${String(a.kontakt.name).split(" ")[0]}\n\n` +
        (neu ? `Danke für eure Anmeldung für ${C.titel}. Wir haben sie erhalten.`
             : `Eure Anmeldung für ${C.titel} ist geändert.`) + "\n\n" +
        (wartelisteText(a) ? wartelisteText(a) + "\n\n" : "") +
        `Buchungsnummer: ${a.nummer}\n\n` +
        zeilen.join("\n") + "\n\n" +
        "Abgerechnet wird nach dem Lager.\n\n" +
        (C.provisorisch ? "Das Datum ist noch provisorisch. Wir melden uns, sobald es feststeht.\n\n" : "") +
        `Ändern könnt ihr eure Anmeldung jederzeit mit der Buchungsnummer und dieser Mailadresse:\n${link}\n\n` +
        "Liebe Grüsse\nAdrian und Angelika",
    };
  }

  function mailNummer(a, link) {
    return {
      betreff: `Eure Buchungsnummer für ${C.titel}`,
      text:
        `Hallo ${String(a.kontakt.name).split(" ")[0]}\n\n` +
        `Mit dieser Mailadresse gibt es schon eine Anmeldung für ${C.titel}.\n\n` +
        `Buchungsnummer: ${a.nummer}\n\n` +
        `Damit könnt ihr sie hier ansehen und ändern:\n${link}\n\n` +
        "Habt ihr das nicht angefordert? Dann könnt ihr diese Mail ignorieren.\n\n" +
        "Liebe Grüsse\nAdrian und Angelika",
    };
  }

  /* ---------- Speicher ---------- */

  // "supabase": Datenbank bei Supabase, sonst Simulation im Browser.
  const ANM = C.anmeldung || {};
  const MODUS = ANM.modus === "supabase" ? "supabase" : "simulation";
  const SERVER = MODUS !== "simulation";
  const PROJEKT = SERVER ? String(ANM.projekt || "").replace(/\/+$/, "") : "";
  const URL_FN = PROJEKT && `${PROJEKT}/functions/v1/anmeldung`;
  // Belegung direkt aus der Datenbank: GET ohne eigene Kopfzeilen, also ohne Vorabfrage.
  const URL_BELEGUNG = `${PROJEKT}/rest/v1/rpc/belegung?apikey=${encodeURIComponent(ANM.schluessel || "")}`;
  if (SERVER && !URL_FN) console.error('config.js: anmeldung.modus ist "supabase", aber "projekt" fehlt.');
  // Wie lange die Seite höchstens auf eine Antwort wartet.
  const WARTEN_SENDEN = 20000;
  const SIM_KEY = `reckingen-sim-${JAHR}`;
  const SIM_MAIL = `reckingen-sim-mails-${JAHR}`;

  const seitenLink = (nummer) => {
    const base = location.href.replace(/[?#].*$/, "").replace(/team\.html$/, "");
    return `${base}?buchung=${encodeURIComponent(nummer)}#anmeldung`;
  };

  const sim = {
    alle() { try { return JSON.parse(localStorage.getItem(SIM_KEY)) || []; } catch (e) { return []; } },
    speichern(l) { localStorage.setItem(SIM_KEY, JSON.stringify(l)); },
    mails() { try { return JSON.parse(localStorage.getItem(SIM_MAIL)) || []; } catch (e) { return []; } },
    mail(an, m) {
      const l = sim.mails();
      const eintrag = { an, betreff: m.betreff, text: m.text, zeit: new Date().toISOString() };
      l.unshift(eintrag);
      localStorage.setItem(SIM_MAIL, JSON.stringify(l.slice(0, 50)));
      return eintrag;
    },
    leeren() { localStorage.removeItem(SIM_KEY); localStorage.removeItem(SIM_MAIL); },
  };

  // Antwort-Arten von senden():
  //   { ok: true, bestaetigen: true }         neu: Mail mit Link zum Bestätigen ist unterwegs
  //   { ok: false, grund: "link-unterwegs" }  Link vor weniger als 10 Minuten verschickt
  //   { ok: true, nummer, neu }               gespeichert (Änderung; im Testbetrieb auch neu)
  //   { ok: false, grund: "mail-vorhanden" }  Mail hat schon eine Buchung, Nummer ist per Mail unterwegs
  //   { ok: false, grund: "nicht-gefunden" }  Nummer und Mail passen nicht zusammen
  //   { ok: false, grund: "fehler", text }    technischer Fehler
  async function holen(url, opts, wartenMs = 15000) {
    if (!URL_FN) throw new Error("Keine Adresse für die Anmeldungen eingestellt");
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), wartenMs);
    try {
      const r = await fetch(url, { ...opts, signal: ctrl.signal, redirect: "follow" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  // text/plain: keine Vorabfrage (CORS), die Funktion liest den Text als JSON.
  const post = (body, wartenMs) => holen(URL_FN, {
    method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body),
  }, wartenMs);

  const speicher = {
    modus: MODUS,

    async senden(anm, nummer) {
      const daten = JSON.parse(JSON.stringify(anm));
      daten.kontakt.mail = normMail(daten.kontakt.mail);
      if (SERVER) {
        try { return await post({ aktion: "senden", v: 2, nummer: nummer || "", anmeldung: daten }, WARTEN_SENDEN); }
        catch (e) {
          // Abbruch nach Wartezeit: Der Server hat vielleicht trotzdem gespeichert.
          if (e && e.name === "AbortError") return { ok: false, grund: "keine-antwort", text: "keine Antwort" };
          return { ok: false, grund: "fehler", text: String(e.message || e) };
        }
      }
      await new Promise((r) => setTimeout(r, 450)); // fühlt sich an wie ein Server
      const l = sim.alle();
      const jetzt = new Date().toISOString();
      // Wie der Server: Warteliste aus der aktuellen Belegung ohne diese Buchung.
      const ohne = (nr) => { const b = belegungAus(l, nr), g = grundBelegung(); return b.map((x, i) => x + g[i]); };
      if (nummer) {
        const i = l.findIndex((a) => a.nummer === normNummer(nummer) && a.kontakt.mail === daten.kontakt.mail && a.status !== "storniert");
        if (i < 0) return { ok: false, grund: "nicht-gefunden" };
        const a = { ...l[i], ...daten, nummer: l[i].nummer, lfd: l[i].lfd, erstellt: l[i].erstellt, geaendert: jetzt, status: "aktiv" };
        a.warteliste = wartelisteFuer(a.personen, ohne(a.nummer));
        l[i] = a;
        sim.speichern(l);
        const simMail = sim.mail(a.kontakt.mail, mailBestaetigung(a, seitenLink(a.nummer), false));
        return { ok: true, nummer: a.nummer, neu: false, warteliste: a.warteliste, simMail };
      }
      const alt = aktive(l).find((a) => a.kontakt.mail === daten.kontakt.mail);
      if (alt) {
        const simMail = sim.mail(alt.kontakt.mail, mailNummer(alt, seitenLink(alt.nummer)));
        return { ok: false, grund: "mail-vorhanden", simMail };
      }
      const lfd = l.reduce((m, a) => Math.max(m, Number(a.lfd) || 0), 0) + 1;
      const a = { ...daten, nummer: neueNummer(), lfd, erstellt: jetzt, geaendert: jetzt, status: "aktiv" };
      a.warteliste = wartelisteFuer(a.personen, ohne(null));
      l.push(a);
      sim.speichern(l);
      const simMail = sim.mail(a.kontakt.mail, mailBestaetigung(a, seitenLink(a.nummer), true));
      return { ok: true, nummer: a.nummer, neu: true, warteliste: a.warteliste, simMail };
    },

    // Link aus der Mail. ansehen: nur die Angaben holen ({ ok: true, offen: true, anmeldung }).
    // Sonst bestätigen. Antworten:
    //   { ok: true, nummer, neu, warteliste, anmeldung }  jetzt fest
    //   { ok: false, grund: "link-ungueltig" }             abgelaufen, ersetzt oder schon benutzt
    //   { ok: false, grund: "mail-vorhanden", mail }       Adresse hat schon eine Buchung
    //   { ok: false, grund: "geschlossen" | "fehler" }
    async bestaetigen(token, ansehen) {
      if (!SERVER) return { ok: false, grund: "link-ungueltig" };
      try { return await post({ aktion: "bestaetigen", token: String(token || ""), ansehen: !!ansehen }, WARTEN_SENDEN); }
      catch (e) { return { ok: false, grund: "fehler", text: String(e.message || e) }; }
    },

    // Buchung zum Ändern holen. Braucht Nummer UND Mail.
    async laden(nummer, mail) {
      if (SERVER) {
        try { return await post({ aktion: "laden", nummer: normNummer(nummer), mail: normMail(mail) }); }
        catch (e) { return { ok: false, grund: "fehler", text: String(e.message || e) }; }
      }
      await new Promise((r) => setTimeout(r, 250));
      const a = aktive(sim.alle()).find((x) => x.nummer === normNummer(nummer) && x.kontakt.mail === normMail(mail));
      return a ? { ok: true, anmeldung: a } : { ok: false, grund: "nicht-gefunden" };
    },

    // Nummer vergessen: Antwort ist immer gleich, damit niemand ausprobieren
    // kann, welche Adressen angemeldet sind.
    async nummerSenden(mail) {
      if (SERVER) {
        try { return await post({ aktion: "nummer", mail: normMail(mail) }); }
        catch (e) { return { ok: false, grund: "fehler", text: String(e.message || e) }; }
      }
      await new Promise((r) => setTimeout(r, 300));
      const a = aktive(sim.alle()).find((x) => x.kontakt.mail === normMail(mail));
      const simMail = a ? sim.mail(a.kontakt.mail, mailNummer(a, seitenLink(a.nummer))) : null;
      return { ok: true, simMail };
    },

    async stornieren(nummer, mail) {
      if (SERVER) {
        try { return await post({ aktion: "stornieren", nummer: normNummer(nummer), mail: normMail(mail) }); }
        catch (e) { return { ok: false, grund: "fehler", text: String(e.message || e) }; }
      }
      const l = sim.alle();
      const a = l.find((x) => x.nummer === normNummer(nummer) && x.kontakt.mail === normMail(mail) && x.status !== "storniert");
      if (!a) return { ok: false, grund: "nicht-gefunden" };
      a.status = "storniert";
      a.geaendert = new Date().toISOString();
      sim.speichern(l);
      const simMail = sim.mail(a.kontakt.mail, {
        betreff: `Abmeldung ${C.titel}: ${a.nummer}`,
        text: `Hallo ${String(a.kontakt.name).split(" ")[0]}\n\nEure Anmeldung ${a.nummer} ist abgemeldet. Schade, vielleicht klappt es nächstes Jahr.\n\nLiebe Grüsse\nAdrian und Angelika`,
      });
      return { ok: true, simMail };
    },

    // Belegung pro Nacht (ohne Namen), für alle sichtbar.
    async belegung() {
      const grund = grundBelegung();
      if (SERVER) {
        try {
          const j = await holen(URL_BELEGUNG, {}, 10000);
          const belegt = j;
          if (!Array.isArray(belegt)) throw new Error("keine Belegung");
          return { belegt: grund.map((g, i) => g + (Number(belegt[i]) || 0)), live: true, stand: null };
        } catch (e) {
          console.warn("Belegung konnte nicht geladen werden, nehme config.js:", e);
          return { belegt: grund, live: false, stand: null };
        }
      }
      const b = belegungAus(sim.alle());
      return { belegt: grund.map((g, i) => g + b[i]), live: true, stand: null };
    },

    // Alle Anmeldungen, nur fürs Team (auf dem Server mit Team-Passwort).
    async alle(passwort) {
      if (SERVER) {
        try { return await post({ aktion: "team", passwort }); }
        catch (e) { return { ok: false, grund: "fehler", text: String(e.message || e) }; }
      }
      return { ok: true, anmeldungen: sim.alle(), mails: sim.mails() };
    },

    sim,
  };

  window.LAGERLOGIK = {
    N, JAHR, VON, BIS, A, TAGE, TAGE_LANG, MONATE, tag, iso, kurz, nachtKurz, nachtLang,
    KATS, einteilung, mitBett, naechteVon, anzNaechte, zeitraum, naechteText,
    aktive, belegungAus, grundBelegung, logisPreis, kosten, STUFEN,
    wlSet, wartelisteFuer, wartelisteText, nurWarteliste, zelle, namen,
    uebernachtungen, uebernachtungenTSV,
    neueNummer, normNummer, normMail, mailOk, seitenLink, mailBestaetigung, mailNummer,
    chf, round10, speicher,
  };
})();
