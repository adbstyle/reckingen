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

const ABSENDER = 'Adrian und Angelika, Reckingen 27';
const ANTWORT_AN = 'adrian.bader@gmail.com';
const MAX_EMPFAENGER = 20;  // Team-Kopie geht an mehrere, sonst eine Adresse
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
  if (kennung && (cache.get(kennung) || schonGesendet_(kennung))) return antwort_({ ok: true, doppelt: true });
  try {
    const rest = MailApp.getRemainingDailyQuota();
    if (rest < an.length + (b.art === 'team' ? RESERVE_TEAM : 0)) return antwort_({ ok: false, grund: 'kontingent' });
    MailApp.sendEmail({ to: an.join(','), subject: betreff, body: text, name: ABSENDER, replyTo: ANTWORT_AN });
  } catch (err) {
    console.error('Mail fehlgeschlagen: ' + err);
    return antwort_({ ok: false, grund: 'gmail: ' + String(err && err.message || err).slice(0, 200) });
  }
  // Verschickt ist verschickt: ein Fehler beim Merken darf nicht zu «nochmals» führen.
  // Cache und Skripteigenschaften, weil der Cache Einträge früher verlieren kann.
  if (kennung) {
    try { cache.put(kennung, '1', 21600); } catch (err) { console.error('Cache: ' + err); }
    try { merken_(kennung); } catch (err) { console.error('Eigenschaften: ' + err); }
  }
  return antwort_({ ok: true });
}

// Merkt sich die Kennungen der letzten 2 Tage in den Skripteigenschaften.
function merken_(kennung) {
  const sperre = LockService.getScriptLock();
  sperre.waitLock(10000);
  try { merkenOhneSperre_(kennung); } finally { sperre.releaseLock(); }
}
function merkenOhneSperre_(kennung) {
  const props = PropertiesService.getScriptProperties();
  const jetzt = Date.now();
  const alle = JSON.parse(props.getProperty('GESENDET') || '{}');
  Object.keys(alle).forEach((k) => { if (jetzt - alle[k] > 2 * 86400000) delete alle[k]; });
  alle[kennung] = jetzt;
  props.setProperty('GESENDET', JSON.stringify(alle));
}
function schonGesendet_(kennung) {
  return Object.prototype.hasOwnProperty.call(JSON.parse(PropertiesService.getScriptProperties().getProperty('GESENDET') || '{}'), kennung);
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
