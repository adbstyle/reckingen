/**
 * Mailversand für Reckingen 27 (Google Apps Script, eigenes Projekt).
 *
 * Kennt keine Anmeldungen. Die Edge Function «anmeldung» bei Supabase
 * schickt fertige Mails hierher, das Skript verschickt sie über Gmail
 * (adrian.bader@gmail.com), mit Absendername und Antwortadresse wie bisher.
 *
 * Skripteigenschaft MAIL_SCHLUESSEL: gleicher Wert wie das Supabase-Secret
 * MAIL_SCHLUESSEL. Ohne passenden Schlüssel geht nichts raus.
 * Bereitstellen: ./deploy.sh (Web-App, ausführen als ich, Zugriff: jeder).
 */

const ABSENDER = 'Lisa und Angelika, Reckingen 27';
const ANTWORT_AN = 'lisa.anrig@proton.me';
const MAX_EMPFAENGER = 5;   // Team-Kopie geht an mehrere, sonst eine Adresse
const RESERVE_TEAM = 5;     // Team-Kopien nur, wenn danach noch so viele Mails übrig sind

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return antwort_({ ok: false, grund: 'ungueltig' }); }
  const schluessel = PropertiesService.getScriptProperties().getProperty('MAIL_SCHLUESSEL');
  if (!schluessel || !b || typeof b.schluessel !== 'string' || !gleich_(b.schluessel, schluessel)) {
    Utilities.sleep(500);
    return antwort_({ ok: false, grund: 'schluessel' });
  }
  const an = String(b.an || '').split(',').map((x) => x.trim()).filter(Boolean);
  const muster = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
  if (!an.length || an.length > MAX_EMPFAENGER || an.some((x) => !muster.test(x) || x.length > 120)) return antwort_({ ok: false, grund: 'empfaenger' });
  const betreff = String(b.betreff || '').slice(0, 200), text = String(b.text || '').slice(0, 20000);
  if (!betreff || !text) return antwort_({ ok: false, grund: 'leer' });
  // Gleiche Kennung schon verschickt (Antwort ging unterwegs verloren): nicht nochmals.
  const kennung = typeof b.kennung === 'string' ? 'g:' + b.kennung.slice(0, 60) : '';
  const cache = CacheService.getScriptCache();
  if (kennung && cache.get(kennung)) return antwort_({ ok: true, doppelt: true });
  try {
    const rest = MailApp.getRemainingDailyQuota();
    if (rest < an.length + (b.art === 'team' ? RESERVE_TEAM : 0)) return antwort_({ ok: false, grund: 'kontingent' });
    MailApp.sendEmail({ to: an.join(','), subject: betreff, body: text, name: ABSENDER, replyTo: ANTWORT_AN });
    if (kennung) cache.put(kennung, '1', 21600);  // 6 Stunden, länger als alle Wiederholungen
    return antwort_({ ok: true });
  } catch (err) {
    console.error('Mail fehlgeschlagen: ' + err);
    return antwort_({ ok: false, grund: 'gmail: ' + String(err && err.message || err).slice(0, 200) });
  }
}

function doGet() { return antwort_({ ok: true, hinweis: 'Mailversand Reckingen 27' }); }

function antwort_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function gleich_(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Einmal von Hand im Editor ausführen (▶), um Gmail zu erlauben.
function einrichten() {
  console.log('Mail-Kontingent heute: ' + MailApp.getRemainingDailyQuota());
  if (!PropertiesService.getScriptProperties().getProperty('MAIL_SCHLUESSEL')) console.log('MAIL_SCHLUESSEL fehlt noch (Projekteinstellungen → Skripteigenschaften).');
}
