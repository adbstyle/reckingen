/**
 * Speicher für die Anmeldungen von Reckingen 27 (Google Apps Script).
 *
 * Gehört in ein Google Sheet: Erweiterungen → Apps Script, diesen Text
 * einfügen, oben die Einstellungen prüfen, dann «Bereitstellen → Neue
 * Bereitstellung → Web-App» (Ausführen als: ich, Zugriff: jeder).
 * Schritt für Schritt in BACKEND.md.
 *
 * Das Skript legt drei Blätter an und hält sie aktuell:
 *   Anmeldungen     eine Zeile pro Buchung
 *   Personen        eine Zeile pro Person, mit Nächten
 *   Übernachtungen  genau wie im Abrechnungs-Excel (Erw und Ju/Ki pro Nacht)
 */

// ---------- Einstellungen (jedes Jahr prüfen, gleich wie config.js) ----------

const LAGER = {
  titel: 'Reckingen 27',
  von: '2027-07-31',          // Anreisetag (Mietvertrag Blinnensand)
  naechte: 7,
  plaetze: 45,
  provisorisch: false,
  anmeldeschluss: '',         // z. B. '2027-05-31'; danach nimmt das Skript keine neuen Anmeldungen mehr an
  vonHand: [0, 0, 0, 0, 0, 0, 0], // Plätze pro Nacht, die nicht übers Formular kamen (wie belegtProNacht in config.js)
  maxNeuProStunde: 30,        // Schutz gegen Massen-Anmeldungen
  seite: 'https://adbstyle.github.io/reckingen/',   // Adresse der Anmeldeseite
  absenderName: 'Lisa und Angelika, Reckingen 27',
  antwortAn: 'lisa.anrig@proton.me',                // Antworten auf die Mails gehen hierhin
  // Wer bei jeder Anmeldung eine Kopie bekommt: Skripteigenschaft TEAM_MAILS,
  // Adressen mit Komma getrennt (leer oder fehlend: keine Kopie).
  kosten: {
    logisMin: 19, logisMax: 22, punktMin: 19, punktMax: 24,
    nebenkosten: 1.5, bettwaesche: 18,
  },
  alter: { kurtaxeVoll: 4, kurtaxeHalb: 1.5 }, // Mietvertrag 2027: über 15 Jahre 4.00, 6 bis 15 Jahre 1.50
  // Alterskategorien, gleich wie in config.js (Alter während des Lagers).
  kategorien: [
    { key: 'erwachsen', titel: 'Erwachsen', hinweis: 'ab 18', punkte: 1, kurtaxe: 4, volljaehrig: true },
    { key: 'jugendlich', titel: 'Jugendlich 16 bis 17 / in Ausbildung bis 25 in Lehre oder Studium', hinweis: '', punkte: 0.5, kurtaxe: 4, volljaehrig: true },
    { key: 'kind', titel: 'Kind', hinweis: '6 bis 15', punkte: 0.5, kurtaxe: 1.5 },
    { key: 'klein', titel: 'Kind', hinweis: '4 bis 5', punkte: 0.5, kurtaxe: 0 },
    { key: 'kleinkind', titel: 'Kleinkind', hinweis: 'bis 3', punkte: 0.25, kurtaxe: 0, logis: false },
  ],
};
// Das Team-Passwort für team.html steht NICHT hier, sondern unter
// Projekteinstellungen → Skripteigenschaften → TEAM_PASSWORT.

// ---------- Einstieg ----------

function doGet(e) {
  const aktion = (e && e.parameter && e.parameter.aktion) || '';
  if (aktion === 'belegung') return json({ ok: true, belegt: belegung_(), stand: new Date().toISOString() });
  return json({ ok: true, hinweis: 'Anmeldungen ' + LAGER.titel });
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, grund: 'fehler', text: 'Ungültige Anfrage' }); }
  if (body.aktion === 'team') {
    try { return json(team_(body)); } catch (err) { console.error(err); return json({ ok: false, grund: 'fehler', text: String(err && err.message || err) }); }
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json({ ok: false, grund: 'fehler', text: 'Gerade viel los, bitte nochmals versuchen.' });
  try {
    switch (body.aktion) {
      case 'senden': return json(senden_(body));
      case 'laden': return json(laden_(body));
      case 'nummer': return json(nummerSenden_(body));
      case 'stornieren': return json(stornieren_(body));
      default: return json({ ok: false, grund: 'fehler', text: 'Unbekannte Aktion' });
    }
  } catch (err) {
    console.error(err);
    return json({ ok: false, grund: 'fehler', text: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- Aktionen ----------

function senden_(body) {
  const roh = body.anmeldung || {};
  if (String(roh.website_url || '').trim()) return { ok: true, nummer: 'R00-000000', neu: true, warteliste: [] }; // Bot: still verwerfen
  const a = pruefen_(roh);
  if (typeof a === 'string') return { ok: false, grund: 'fehler', text: a };
  const alle = lesen_();
  const jetzt = new Date().toISOString();

  if (body.nummer) {
    if (!darfVersuchen_(a.kontakt.mail, false)) return { ok: false, grund: 'zu-viele-versuche' };
    const alt = alle.find((x) => x.nummer === norm_(body.nummer) && x.kontakt.mail === a.kontakt.mail && x.status !== 'storniert');
    if (!alt) { darfVersuchen_(a.kontakt.mail, true); return { ok: false, grund: 'nicht-gefunden' }; }
    a.warteliste = warteliste_(a.personen, alle, alt.nummer);
    const neu = Object.assign({}, a, { nummer: alt.nummer, lfd: alt.lfd, erstellt: alt.erstellt, geaendert: jetzt, status: 'aktiv' });
    schreiben_(alle.map((x) => (x.nummer === alt.nummer ? neu : x)));
    const mailFehler = !mail_(neu.kontakt.mail, bestaetigung_(neu, false));
    teamMail_('Änderung', neu);
    return { ok: true, nummer: neu.nummer, neu: false, warteliste: neu.warteliste, mailFehler };
  }

  if (geschlossen_()) return { ok: false, grund: 'geschlossen' };
  const vorhanden = alle.find((x) => x.kontakt.mail === a.kontakt.mail && x.status !== 'storniert');
  if (vorhanden) {
    if (darfMailen_(vorhanden.kontakt.mail)) mail_(vorhanden.kontakt.mail, nummerMail_(vorhanden));
    return { ok: false, grund: 'mail-vorhanden' };
  }
  if (!darfNeu_()) return { ok: false, grund: 'fehler', text: 'Gerade sehr viele Anmeldungen. Bitte in einer Stunde nochmals versuchen.' };
  let nummer;
  do { nummer = neueNummer_(); } while (alle.some((x) => x.nummer === nummer));
  a.warteliste = warteliste_(a.personen, alle, null);
  const lfd = naechsteLfd_(alle);
  const neu = Object.assign({}, a, { nummer, lfd, erstellt: jetzt, geaendert: jetzt, status: 'aktiv' });
  alle.push(neu);
  schreiben_(alle);
  const mailFehler = !mail_(neu.kontakt.mail, bestaetigung_(neu, true));
  teamMail_('Neue Anmeldung', neu);
  return { ok: true, nummer, neu: true, warteliste: neu.warteliste, mailFehler };
}

function geschlossen_() {
  if (!LAGER.anmeldeschluss) return false;
  const [y, m, d] = LAGER.anmeldeschluss.split('-').map(Number);
  return new Date() > new Date(y, m - 1, d, 23, 59, 59);
}

// Laufende Nummer (ID im Abrechnungs-Excel), bleibt auch nach Abmeldungen stabil.
function naechsteLfd_(alle) {
  const props = PropertiesService.getScriptProperties();
  const n = Math.max(Number(props.getProperty('LFD') || 0), alle.reduce((m, a) => Math.max(m, Number(a.lfd) || 0), 0)) + 1;
  props.setProperty('LFD', String(n));
  return n;
}

// Nächte, in denen es mit allen anderen (ohne die eigene Buchung) zu viele sind.
function warteliste_(personen, alle, ohneNummer) {
  const b = LAGER.vonHand.slice(0, LAGER.naechte).map((x) => Number(x) || 0);
  while (b.length < LAGER.naechte) b.push(0);
  alle.filter((a) => a.status !== 'storniert' && a.nummer !== ohneNummer).forEach((a) => {
    const wl = new Set(a.warteliste || []);
    a.personen.filter(mitBett_).forEach((p) => p.naechte.forEach((x, i) => { if (x && !wl.has(iso_(tag_(i)))) b[i]++; }));
  });
  const out = [];
  for (let i = 0; i < LAGER.naechte; i++) {
    const g = personen.filter((p) => mitBett_(p) && p.naechte[i]).length;
    if (g && b[i] + g > LAGER.plaetze) out.push(iso_(tag_(i)));
  }
  return out;
}

// Höchstens maxNeuProStunde neue Buchungen pro Stunde, insgesamt.
function darfNeu_() {
  const c = CacheService.getScriptCache(), key = 'neu:' + Math.floor(Date.now() / 3600000);
  const n = Number(c.get(key) || 0) + 1;
  c.put(key, String(n), 3700);
  return n <= LAGER.maxNeuProStunde;
}

function laden_(body) {
  if (!darfVersuchen_(body.mail, false)) return { ok: false, grund: 'zu-viele-versuche' };
  const a = lesen_().find((x) => x.nummer === norm_(body.nummer) && x.kontakt.mail === mailNorm_(body.mail) && x.status !== 'storniert');
  if (!a) { darfVersuchen_(body.mail, true); return { ok: false, grund: 'nicht-gefunden' }; }
  return { ok: true, anmeldung: a };
}

// Antwort ist immer gleich, damit niemand herausfindet, wer angemeldet ist.
function nummerSenden_(body) {
  const mail = mailNorm_(body.mail);
  const a = lesen_().find((x) => x.kontakt.mail === mail && x.status !== 'storniert');
  if (a && darfMailen_(mail)) mail_(mail, nummerMail_(a));
  return { ok: true };
}

function stornieren_(body) {
  if (!darfVersuchen_(body.mail, false)) return { ok: false, grund: 'zu-viele-versuche' };
  const alle = lesen_();
  const a = alle.find((x) => x.nummer === norm_(body.nummer) && x.kontakt.mail === mailNorm_(body.mail) && x.status !== 'storniert');
  if (!a) { darfVersuchen_(body.mail, true); return { ok: false, grund: 'nicht-gefunden' }; }
  a.status = 'storniert';
  a.geaendert = new Date().toISOString();
  schreiben_(alle);
  mail_(a.kontakt.mail, {
    betreff: 'Abmeldung ' + LAGER.titel + ': ' + a.nummer,
    text: 'Hallo ' + vorname_(a) + '\n\nEure Anmeldung ' + a.nummer + ' ist abgemeldet. Schade, vielleicht klappt es nächstes Jahr.\n\nLiebe Grüsse\nLisa und Angelika',
  });
  teamMail_('Abmeldung', a);
  return { ok: true };
}

function team_(body) {
  const c = CacheService.getScriptCache();
  const fehlversuche = Number(c.get('pwfehler') || 0);
  if (fehlversuche >= 20) return { ok: false, grund: 'zu-viele-versuche' };
  const pw = PropertiesService.getScriptProperties().getProperty('TEAM_PASSWORT');
  if (!pw || String(body.passwort || '') !== pw) {
    c.put('pwfehler', String(fehlversuche + 1), 900);
    Utilities.sleep(800);
    return { ok: false, grund: 'passwort' };
  }
  return { ok: true, anmeldungen: lesen_() };
}

// ---------- Prüfen ----------

function pruefen_(a) {
  if (!a || typeof a !== 'object') return 'Keine Daten';
  const k = a.kontakt || {};
  const mail = mailNorm_(k.mail);
  if (mail.length > 120 || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/.test(mail)) return 'Mailadresse ungültig';
  if (String(k.name || '').trim().split(/\s+/).length < 2) return 'Vor- und Nachname fehlen';
  const personen = (Array.isArray(a.personen) ? a.personen : []).slice(0, 12).map((p) => ({
    vorname: txt_(p.vorname, 40), nachname: txt_(p.nachname, 60),
    kat: String(p.kat || ''),
    naechte: Array.from({ length: LAGER.naechte }, (_, i) => (p.naechte && Number(p.naechte[i]) ? 1 : 0)),
    bettwaesche: !!p.bettwaesche,
  }));
  if (!personen.length) return 'Keine Personen';
  if (personen.some((p) => !p.vorname || !kat_(p) || !p.naechte.some(Boolean))) return 'Angaben unvollständig';
  if (!personen.some((p) => kat_(p).volljaehrig)) return 'Mindestens eine erwachsene Person';
  return {
    kontakt: { name: txt_(k.name, 80), mail, telefon: txt_(k.telefon, 30) },
    personen,
    essen: txt_(a.essen, 600, true), bemerkung: txt_(a.bemerkung, 1200, true),
    warteliste: [], // rechnet der Server selbst
    schaetzung: 0,
  };
}

const txt_ = (s, n, mehrzeilig) => String(s == null ? '' : s)
  .replace(mehrzeilig ? /[\u0000-\u0009\u000b-\u001f]/g : /[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const mailNorm_ = (s) => String(s || '').trim().toLowerCase();
const norm_ = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^R(\d\d)/, 'R$1-');
const vorname_ = (a) => String(a.kontakt.name).split(' ')[0];

// Zufall aus einer UUID gehasht (Math.random ist nicht kryptografisch).
function neueNummer_() {
  const z = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now());
  let s = 'R' + LAGER.von.slice(2, 4) + '-';
  for (let i = 0; i < 6; i++) s += z.charAt(((bytes[i] % 256) + 256) % 256 % z.length);
  return s;
}

// Höchstens eine «Nummer vergessen»-Mail pro Adresse und 10 Minuten.
function darfMailen_(mail) {
  const c = CacheService.getScriptCache(), key = 'm:' + mail;
  if (c.get(key)) return false;
  c.put(key, '1', 600);
  return true;
}
// Höchstens 10 Fehlversuche pro Adresse und Stunde (Öffnen, Ändern, Abmelden).
// zaehlen=false prüft nur, zaehlen=true zählt einen Fehlversuch dazu.
function darfVersuchen_(mail, zaehlen) {
  const c = CacheService.getScriptCache(), key = 'v:' + mailNorm_(mail);
  const n = Number(c.get(key) || 0);
  if (zaehlen) c.put(key, String(n + 1), 3600);
  return n < 10;
}

// ---------- Blätter ----------

const BLATT = { anm: 'Anmeldungen', pers: 'Personen', ueb: 'Übernachtungen' };
const DATEN_KOPF = 'Daten (nicht ändern)';

// Die Tabelle: gebundenes Script nimmt seine eigene, ein eigenständiges
// Script die aus der Skripteigenschaft TABELLE_ID (ID aus der Tabellen-URL).
function datei_() {
  const id = PropertiesService.getScriptProperties().getProperty('TABELLE_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
}

function blatt_(name) {
  const ss = datei_();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

// Die vollständigen Daten stehen als JSON in der letzten Spalte von
// «Anmeldungen». Die anderen Spalten und Blätter sind zum Lesen da und
// werden bei jeder Änderung neu geschrieben.
function lesen_() {
  const sh = blatt_(BLATT.anm);
  if (sh.getLastRow() < 2) return [];
  const kopf = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const spalte = kopf.indexOf(DATEN_KOPF);
  if (spalte < 0) throw new Error('Spalte «' + DATEN_KOPF + '» fehlt im Blatt Anmeldungen.');
  const werte = sh.getRange(2, spalte + 1, sh.getLastRow() - 1, 1).getValues();
  return werte.filter((r) => String(r[0]).trim()).map((r, i) => {
    try { return JSON.parse(r[0]); }
    // Lieber abbrechen als beim nächsten Schreiben eine Buchung verlieren.
    catch (e) { throw new Error('Zeile ' + (i + 2) + ' im Blatt Anmeldungen ist beschädigt (Spalte «' + DATEN_KOPF + '»).'); }
  });
}

function schreiben_(alle) {
  const tage = Array.from({ length: LAGER.naechte }, (_, i) => nachtKurz_(i));

  const kopfA = ['Buchungsnummer', 'Status', 'Angemeldet', 'Geändert', 'Name', 'E-Mail', 'Handy', 'Personen',
    'Übernachtungen', 'Bettwäsche', 'Schätzung CHF', 'Warteliste', 'Essen', 'Bemerkung', DATEN_KOPF];
  const zeilenA = alle.map((a) => [
    a.nummer, a.status, datum_(a.erstellt), datum_(a.geaendert), a.kontakt.name, a.kontakt.mail, a.kontakt.telefon,
    a.personen.length, a.personen.reduce((s, p) => s + p.naechte.filter(Boolean).length, 0),
    a.personen.filter((p) => p.bettwaesche).length, Math.round(kosten_(a.personen).mitte / 10) * 10, (a.warteliste || []).join(', '),
    a.essen, a.bemerkung, JSON.stringify(a),
  ]);
  tabelle_(blatt_(BLATT.anm), kopfA, zeilenA);

  const aktiv = alle.filter((a) => a.status !== 'storniert');
  const kopfP = ['Buchungsnummer', 'Vorname', 'Nachname', 'Alterskategorie', 'Punkte', 'Kurtaxe', 'Bettwäsche', ...tage];
  const zeilenP = [];
  aktiv.forEach((a) => {
    const wl = new Set(a.warteliste || []);
    a.personen.forEach((p) => {
      const e = einteilung_(p);
      zeilenP.push([a.nummer, p.vorname, p.nachname, e.text, e.punkte, e.kurtaxe, p.bettwaesche ? 1 : 0,
        ...p.naechte.map((x, i) => (!x ? 0 : wl.has(iso_(tag_(i))) ? 'WL' : 1))]);
    });
  });
  tabelle_(blatt_(BLATT.pers), kopfP, zeilenP);

  // Wie im Abrechnungs-Excel: ID, Vorname, Nachname, pro Nacht Erw und Ju/Ki.
  const kopfU = ['ID', 'Vorname', 'Nachname'];
  tage.forEach((t) => kopfU.push(t + ' Erw', t + ' Ju/Ki'));
  kopfU.push('Bettwäsche Sets', 'Kurtaxe-Nächte ab 16', 'Kurtaxe-Nächte 6–15', 'Nächte ohne Logis, 0,25 Punkte (bis 3)', 'Buchungsnummer');
  // Ohne Nächte auf der Warteliste.
  const zeilenU = aktiv.map((a, idx) => {
    const pro = Array.from({ length: LAGER.naechte }, () => [0, 0]);
    const wl = new Set(a.warteliste || []);
    let voll = 0, halb = 0, ohneLogis = 0;
    a.personen.forEach((p) => {
      const e = einteilung_(p);
      p.naechte.forEach((x, i) => {
        if (!x || wl.has(iso_(tag_(i)))) return;
        if (!e.logis) { ohneLogis++; return; }
        pro[i][e.erw ? 0 : 1]++;
        if (e.kurtaxe === LAGER.alter.kurtaxeVoll) voll++;
        else if (e.kurtaxe === LAGER.alter.kurtaxeHalb) halb++;
      });
    });
    const n = namen_(a);
    return [a.lfd || idx + 1, n.vor, n.nach, ...pro.flat(), a.personen.filter((p) => p.bettwaesche).length, voll, halb, ohneLogis, a.nummer];
  });
  const total = ['', 'Total', ''];
  for (let c = 3; c < kopfU.length - 1; c++) total.push(zeilenU.reduce((s, r) => s + (Number(r[c]) || 0), 0));
  total.push('');
  tabelle_(blatt_(BLATT.ueb), kopfU, zeilenU.length ? [...zeilenU, total] : []);
}

// Kontakt als Vor- und Nachname: von der passenden Person, sonst letztes Wort als Nachname.
function namen_(a) {
  const name = String(a.kontakt.name || '').trim();
  const p = (a.personen || []).find((x) => name.toLowerCase().startsWith(String(x.vorname).toLowerCase() + ' ') && x.nachname);
  if (p) return { vor: p.vorname, nach: p.nachname };
  const w = name.split(/\s+/);
  return w.length > 1 ? { vor: w.slice(0, -1).join(' '), nach: w[w.length - 1] } : { vor: name, nach: '' };
}

// Text, der mit = + - @ beginnt, würde Google Sheets als Formel ausführen;
// Text, der wie eine Zahl oder ein Datum aussieht (Handynummer), würde umgewandelt.
const zelle_ = (v) => (typeof v === 'string' && (/^[=+\-@\t\r]/.test(v) || /^[\d\s.\/:'’]+$/.test(v)) && v !== '' ? "'" + v : v);

function tabelle_(sh, kopf, zeilen) {
  sh.clearContents();
  sh.getRange(1, 1, 1, kopf.length).setValues([kopf]).setFontWeight('bold');
  if (zeilen.length) sh.getRange(2, 1, zeilen.length, kopf.length).setValues(zeilen.map((r) => r.map(zelle_)));
  sh.setFrozenRows(1);
}

// Nur Formular-Anmeldungen ohne Warteliste; die Plätze von Hand rechnet die Seite aus config.js dazu.
function belegung_() {
  const b = Array.from({ length: LAGER.naechte }, () => 0);
  lesen_().filter((a) => a.status !== 'storniert').forEach((a) => {
    const wl = new Set(a.warteliste || []);
    a.personen.filter(mitBett_).forEach((p) => p.naechte.forEach((x, i) => { if (x && !wl.has(iso_(tag_(i)))) b[i]++; }));
  });
  return b;
}

// ---------- Rechnen (gleich wie lager.js) ----------

const kat_ = (p) => LAGER.kategorien.find((k) => k.key === p.kat) || null;
// Braucht die Person einen Schlafplatz (und zahlt Logis)? Kinder bis 3 Jahre nicht.
const mitBett_ = (p) => { const k = kat_(p); return !k || k.logis !== false; };

// Ohne gültige Kategorie (sollte nach pruefen_ nicht vorkommen) wie Erwachsene.
function einteilung_(p) {
  const k = kat_(p) || { titel: '?', hinweis: '', punkte: 1, kurtaxe: LAGER.alter.kurtaxeVoll };
  return {
    erw: k.punkte >= 1, punkte: k.punkte, kurtaxe: k.kurtaxe, titel: k.titel, logis: k.logis !== false,
    text: k.hinweis ? k.titel + ' (' + k.hinweis + ')' : k.titel,
  };
}

function kosten_(personen) {
  const K = LAGER.kosten;
  let nn = 0, punkte = 0, kurtaxe = 0, bw = 0;
  personen.forEach((p) => {
    const e = einteilung_(p);
    const n = p.naechte.filter(Boolean).length;
    punkte += n * e.punkte; kurtaxe += n * e.kurtaxe;
    if (p.bettwaesche && n) bw += K.bettwaesche; // auch für Kleinkinder möglich
    if (!e.logis) return; // bis 3 Jahre: kein Logis, keine Nebenkosten
    nn += n;
  });
  const fix = kurtaxe + nn * K.nebenkosten + bw;
  const min = nn * K.logisMin + punkte * K.punktMin + fix;
  const max = nn * K.logisMax + punkte * K.punktMax + fix;
  return { min, max, mitte: (min + max) / 2 };
}

// ---------- Datum ----------

const TAGE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
function tag_(i) { const [y, m, d] = LAGER.von.split('-').map(Number); return new Date(y, m - 1, d + i); }
function nachtKurz_(i) { const a = tag_(i), b = tag_(i + 1); return TAGE[a.getDay()] + ' ' + a.getDate() + './' + b.getDate() + '.'; }
function kurz_(d) { return TAGE[d.getDay()] + ' ' + d.getDate() + '. ' + MONATE[d.getMonth()]; }
function iso_(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function datum_(s) { return s ? Utilities.formatDate(new Date(s), 'Europe/Zurich', 'dd.MM.yyyy HH:mm') : ''; }

function zeitraum_(p) {
  if (p.naechte.every(Boolean)) return 'die ganze Woche';
  const teile = [];
  for (let i = 0; i < p.naechte.length; i++) {
    if (!p.naechte[i]) continue;
    let j = i;
    while (j + 1 < p.naechte.length && p.naechte[j + 1]) j++;
    teile.push(kurz_(tag_(i)) + ' bis ' + kurz_(tag_(j + 1)));
    i = j;
  }
  return teile.join(' und ');
}

// ---------- Mails ----------

const chf_ = (n) => 'CHF ' + String(Math.round(n / 10) * 10).replace(/\B(?=(\d{3})+(?!\d))/g, '’');
const link_ = (nummer) => LAGER.seite + '?buchung=' + encodeURIComponent(nummer) + '#anmeldung';

function bestaetigung_(a, neu) {
  const zeilen = a.personen.map((p) => '- ' + (p.vorname + ' ' + p.nachname).trim() + ' (' + einteilung_(p).text + '), ' +
    zeitraum_(p) + (p.bettwaesche ? ', Bettwäsche' : ''));
  return {
    betreff: (neu ? 'Anmeldung ' : 'Änderung ') + LAGER.titel + ': ' + a.nummer,
    text:
      'Hallo ' + vorname_(a) + '\n\n' +
      (neu ? 'Danke für eure Anmeldung für ' + LAGER.titel + '. Wir haben sie erhalten.' : 'Eure Anmeldung für ' + LAGER.titel + ' ist geändert.') + '\n\n' +
      'Buchungsnummer: ' + a.nummer + '\n\n' +
      zeilen.join('\n') + '\n\n' +
      'Abgerechnet wird nach dem Lager.\n\n' +
      wartelisteText_(a) +
      (LAGER.provisorisch ? 'Das Datum ist noch provisorisch. Wir melden uns, sobald es feststeht.\n\n' : '') +
      'Ändern könnt ihr eure Anmeldung jederzeit mit der Buchungsnummer und dieser Mailadresse:\n' + link_(a.nummer) + '\n\n' +
      'Liebe Grüsse\nLisa und Angelika',
  };
}

function wartelisteText_(a) {
  const wl = a.warteliste || [];
  if (!wl.length) return '';
  const namen = wl.map((d) => { for (let i = 0; i < LAGER.naechte; i++) if (iso_(tag_(i)) === d) return nachtKurz_(i); return d; });
  return 'Warteliste: In ' + (wl.length === 1 ? 'der Nacht ' : 'den Nächten ') + namen.join(', ') +
    ' hat es im Moment nicht für alle Platz. Dafür seid ihr auf der Warteliste, wir melden uns.\n\n';
}

function nummerMail_(a) {
  return {
    betreff: 'Eure Buchungsnummer für ' + LAGER.titel,
    text:
      'Hallo ' + vorname_(a) + '\n\n' +
      'Mit dieser Mailadresse gibt es schon eine Anmeldung für ' + LAGER.titel + '.\n\n' +
      'Buchungsnummer: ' + a.nummer + '\n\n' +
      'Damit könnt ihr sie hier ansehen und ändern:\n' + link_(a.nummer) + '\n\n' +
      'Habt ihr das nicht angefordert? Dann könnt ihr diese Mail ignorieren.\n\n' +
      'Liebe Grüsse\nLisa und Angelika',
  };
}

// Gibt false zurück, wenn die Mail nicht rausging (Tageskontingent leer oder Fehler).
function mail_(an, m) {
  try {
    if (MailApp.getRemainingDailyQuota() < 1) { console.warn('Mail-Kontingent aufgebraucht'); return false; }
    MailApp.sendEmail({ to: an, subject: m.betreff, body: m.text, name: LAGER.absenderName, replyTo: LAGER.antwortAn });
    return true;
  } catch (err) { console.error('Mail an ' + an + ' fehlgeschlagen: ' + err); return false; }
}

function teamListe_() {
  return String(PropertiesService.getScriptProperties().getProperty('TEAM_MAILS') || '')
    .split(',').map((x) => x.trim()).filter(Boolean);
}

function teamMail_(was, a) {
  const team = teamListe_();
  if (!team.length) return;
  const text = was + ': ' + a.nummer + '\n' + a.kontakt.name + ', ' + a.kontakt.mail + (a.kontakt.telefon ? ', ' + a.kontakt.telefon : '') + '\n\n' +
    a.personen.map((p) => '- ' + p.vorname + ' ' + p.nachname + ', ' + einteilung_(p).text + ', ' + zeitraum_(p) + (p.bettwaesche ? ', Bettwäsche' : '')).join('\n') +
    (a.essen ? '\n\nEssen: ' + a.essen : '') + (a.bemerkung ? '\n\nBemerkung: ' + a.bemerkung : '') +
    ((a.warteliste || []).length ? '\n\nWarteliste für: ' + a.warteliste.join(', ') : '') +
    '\n\nAlle Anmeldungen: ' + datei_().getUrl();
  try {
    if (MailApp.getRemainingDailyQuota() < team.length + 5) return; // Kontingent für Teilnehmende aufsparen
    MailApp.sendEmail({ to: team.join(','), subject: was + ' ' + LAGER.titel + ': ' + a.kontakt.name, body: text, name: LAGER.absenderName });
  } catch (err) { console.error('Team-Mail fehlgeschlagen: ' + err); }
}

// Einmal von Hand ausführen (▶ im Editor), um die Berechtigungen zu erteilen
// und die Blätter anzulegen.
function einrichten() {
  schreiben_(lesen_());
  if (!PropertiesService.getScriptProperties().getProperty('TEAM_PASSWORT')) {
    console.log('Noch kein TEAM_PASSWORT gesetzt: Projekteinstellungen → Skripteigenschaften.');
  }
  console.log('Fertig. Belegung: ' + belegung_().join(', '));
}
