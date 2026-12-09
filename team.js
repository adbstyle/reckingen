// Team-Ansicht: alle Anmeldungen, Belegung pro Nacht, Essen, Export fürs
// Abrechnungs-Excel. Im Testbetrieb zusätzlich das Postfach mit den Mails.
(function () {
  "use strict";
  const C = window.LAGER, L = window.LAGERLOGIK;
  const main = document.getElementById("tMain");
  if (!C || !L) { main.textContent = "config.js oder lager.js fehlt."; return; }
  const S = L.speicher;
  const N = L.N;
  const PLAETZE = Math.max(1, Math.round(Number(C.plaetze)) || 45);
  const PW_KEY = "reckingen-team-pw";

  document.getElementById("tTitel").textContent = `Team-Ansicht ${C.titel}`;
  document.getElementById("tModus").textContent = S.modus === "simulation"
    ? "Testbetrieb: Die Daten stammen aus diesem Browser. Echte Anmeldungen landen erst in der Datenbank, wenn sie eingerichtet ist (BACKEND.md)."
    : "Live aus der Datenbank.";

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, "");
      else e.setAttribute(k, v);
    });
    kids.flat().forEach((k) => { if (k != null && k !== false) e.append(k); });
    return e;
  }
  const chf = (n) => "CHF " + new Intl.NumberFormat("de-CH", { maximumFractionDigits: 0 }).format(n);
  const fmtZeit = (s) => s ? new Date(s).toLocaleString("de-CH", { dateStyle: "short", timeStyle: "short" }) : "";
  let zeigeStornierte = false;

  /* ---------- Laden ---------- */

  async function start() {
    if (S.modus !== "simulation") {
      const pw = sessionStorage.getItem(PW_KEY);
      if (!pw) { anmelden(); return; }
      main.replaceChildren(el("p", { class: "t-laden", text: "Lade Anmeldungen …" }));
      const r = await S.alle(pw);
      if (!r.ok) {
        sessionStorage.removeItem(PW_KEY);
        anmelden(r.grund === "passwort" ? "Das Passwort stimmt nicht."
          : r.grund === "zu-viele-versuche" ? "Zu viele falsche Versuche. Versucht es in 15 Minuten nochmals."
          : "Die Anmeldungen sind gerade nicht erreichbar.");
        return;
      }
      zeigen(r.anmeldungen || [], [], r.mailProbleme || [], Number(r.unbestaetigt) || 0);
    } else {
      const r = await S.alle();
      zeigen(r.anmeldungen || [], r.mails || []);
    }
  }

  function anmelden(fehler) {
    const pw = el("input", { type: "password", id: "pw", autocomplete: "current-password", required: true });
    const form = el("form", { class: "t-login anm-box" },
      el("h2", { text: "Team-Passwort" }),
      el("p", { text: "Das Passwort hat Adrian. Es steht bei Supabase unter Edge Functions → Secrets (TEAM_PASSWORT)." }),
      el("div", { class: "fld" }, el("label", { for: "pw", class: "fld__label", text: "Passwort" }), pw),
      fehler ? el("p", { class: "fld__err", role: "alert", text: fehler }) : null,
      el("button", { class: "btn btn--primary", type: "submit", text: "Anmeldungen anzeigen" }));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      sessionStorage.setItem(PW_KEY, pw.value);
      start();
    });
    main.replaceChildren(form);
    pw.focus();
  }

  /* ---------- Anzeigen ---------- */

  function zeigen(alle, mails, mailProbleme = [], unbestaetigt = 0) {
    const aktiv = L.aktive(alle);
    const grund = L.grundBelegung();
    const pro = Array.from({ length: N }, () => ({ erw: 0, juki: 0, baby: 0, wl: 0 }));
    let personen = 0, naechte = 0, schaetzung = 0, warteliste = 0;
    aktiv.forEach((a) => {
      personen += a.personen.length;
      schaetzung += L.kosten(a.personen).mitte;
      if ((a.warteliste || []).length) warteliste++;
      const wl = L.wlSet(a);
      a.personen.forEach((p) => {
        const e = L.einteilung(p) || { erw: false, logis: true };
        L.naechteVon(p).forEach((x, i) => {
          if (!x) return;
          if (wl.has(L.iso(L.tag(i)))) { pro[i].wl++; return; } // Warteliste zählt nicht zur Belegung
          if (!e.logis) { pro[i].baby++; return; } // bis 3 Jahre: kein Schlafplatz
          naechte++; if (e.erw) pro[i].erw++; else pro[i].juki++;
        });
      });
    });

    const kz = el("section", { class: "t-kz", "aria-label": "Kennzahlen" },
      kennzahl(aktiv.length, aktiv.length === 1 ? "Buchung" : "Buchungen"),
      kennzahl(personen, "Personen"),
      kennzahl(naechte, "Übernachtungen"),
      kennzahl(chf(L.round10(schaetzung)), "geschätzt total"),
      warteliste ? kennzahl(warteliste, "mit Warteliste", true) : null);

    // replaceChildren macht aus null den Text «null», darum filtern.
    main.replaceChildren(...[
      kz,
      unbestaetigt ? el("p", { class: "fine", text: unbestaetigt === 1
        ? "Eine Anmeldung wartet noch auf die Bestätigung per Mail. Sie zählt erst, wenn die Familie den Link anklickt, und verfällt nach 7 Tagen."
        : `${unbestaetigt} Anmeldungen warten noch auf die Bestätigung per Mail. Sie zählen erst, wenn die Familien den Link anklicken, und verfallen nach 7 Tagen.` }) : null,
      mailProbleme.length ? abschnitt("Mails, die nicht rausgingen", mailProblemListe(mailProbleme)) : null,
      abschnitt("Belegung pro Nacht", belegungTabelle(pro, grund)),
      abschnitt("Anmeldungen", anmeldungenListe(alle)),
      abschnitt("Essen und Wünsche", essenListe(aktiv)),

      abschnitt("Für die Abrechnung", exportBox(alle)),
      S.modus === "simulation" ? abschnitt("Postfach (Testbetrieb)", postfach(mails)) : null,
      S.modus === "simulation" ? abschnitt("Testdaten", testdaten()) : null,
    ].filter(Boolean));
  }

  const kennzahl = (wert, text, warn) =>
    el("div", { class: "t-kz__item" + (warn ? " is-warn" : "") }, el("strong", { text: String(wert) }), el("span", { text }));

  const abschnitt = (titel, inhalt) => {
    const id = "t-" + titel.toLowerCase().replace(/[^a-zäöü]+/g, "-");
    return el("section", { class: "t-sec", "aria-labelledby": id }, el("h2", { id, text: titel }), inhalt);
  };

  function belegungTabelle(pro, grund) {
    const tb = el("tbody");
    const knapp = (L.STUFEN[1] && L.STUFEN[1].ab) || 24;
    const mitWl = pro.some((x) => x.wl);
    const mitBaby = pro.some((x) => x.baby);
    for (let i = 0; i < N; i++) {
      const total = pro[i].erw + pro[i].juki + grund[i];
      const frei = PLAETZE - total;
      tb.append(el("tr", { class: frei < 0 ? "is-over" : frei === 0 ? "is-full" : total < knapp ? "is-low" : "" },
        el("th", { scope: "row", text: L.nachtKurz(i) }),
        el("td", { text: String(pro[i].erw) }),
        el("td", { text: String(pro[i].juki) }),
        mitBaby ? el("td", { text: pro[i].baby ? String(pro[i].baby) : "" }) : null,
        grund.some(Boolean) ? el("td", { text: String(grund[i]) }) : null,
        el("td", { class: "t-num-strong", text: String(total) }),
        mitWl ? el("td", { text: pro[i].wl ? String(pro[i].wl) : "" }) : null,
        el("td", {}, el("span", { class: "t-bar", "aria-hidden": "true" }, el("span", { style: `width:${Math.min(100, (total / PLAETZE) * 100)}%` })),
          frei < 0 ? ` ${-frei} zu viel` : frei === 0 ? " voll" : ` ${frei} frei`),
        el("td", { class: "t-preis", text: `CHF ${L.logisPreis(total)}` })));
    }
    return el("div", { class: "t-scroll" },
      el("table", { class: "t-table" },
        el("thead", {}, el("tr", {},
          el("th", { scope: "col", text: "Nacht" }), el("th", { scope: "col", text: "Erw" }), el("th", { scope: "col", text: "Ju/Ki" }),
          mitBaby ? el("th", { scope: "col", text: "bis 3 J." }) : null,
          grund.some(Boolean) ? el("th", { scope: "col", text: "von Hand" }) : null,
          el("th", { scope: "col", text: "Total" }), mitWl ? el("th", { scope: "col", text: "Warteliste" }) : null, el("th", { scope: "col", text: `Platz (von ${PLAETZE})` }),
          el("th", { scope: "col", text: "Logis pro Person" }))),
        tb),
      el("p", { class: "fine", text: `Gelb: weniger als ${knapp} Personen, dann gilt der höchste Logis-Preis (CHF ${L.logisPreis(0)}). Erw zählt einen Punkt für Kost und Kult, Ju/Ki einen halben (unter 18 oder in Ausbildung). Kinder bis 3 Jahre zahlen kein Logis, zählen 0,25 Punkte und sind im Total nicht dabei, ebenso Personen auf der Warteliste.` }));
  }

  function anmeldungenListe(alle) {
    const liste = alle.filter((a) => zeigeStornierte || a.status !== "storniert")
      .sort((a, b) => String(b.erstellt).localeCompare(String(a.erstellt)));
    const storniert = alle.filter((a) => a.status === "storniert").length;
    const wrap = el("div", { class: "t-anm" });
    if (storniert) {
      wrap.append(el("label", { class: "check t-filter" },
        el("input", { type: "checkbox", checked: zeigeStornierte, onchange: (e) => { zeigeStornierte = e.target.checked; start(); } }),
        el("span", { text: `Abgemeldete zeigen (${storniert})` })));
    }
    if (!liste.length) {
      wrap.append(el("p", { class: "t-leer", text: "Noch keine Anmeldungen." }));
      return wrap;
    }
    liste.forEach((a) => {
      const k = L.kosten(a.personen);
      const kopf = el("div", { class: "t-karte__kopf" },
        el("div", {},
          el("h3", { text: a.kontakt.name }),
          el("p", { class: "t-karte__meta" },
            el("a", { href: `mailto:${a.kontakt.mail}`, text: a.kontakt.mail }),
            a.kontakt.telefon ? `, ${a.kontakt.telefon}` : "")),
        el("div", { class: "t-karte__rechts" },
          el("code", { class: "t-nr", text: a.nummer }),
          el("span", { class: "t-karte__chf", text: `ca. ${chf(L.round10(k.mitte))}` })));
      const tabelle = el("table", { class: "t-pers" },
        el("thead", {}, el("tr", {},
          el("th", { scope: "col", text: "Person" }), el("th", { scope: "col", text: "Alter" }),
          ...Array.from({ length: N }, (_, i) => el("th", { scope: "col", title: L.nachtLang(i), text: L.TAGE[L.tag(i).getDay()] })),
          el("th", { scope: "col", text: "Bettw." }))),
        el("tbody", {}, a.personen.map((p) => {
          const e = L.einteilung(p);
          return el("tr", {},
            el("th", { scope: "row" }, `${p.vorname} ${p.nachname}`.trim()),
            el("td", { class: "t-kat", text: e ? e.text : "fehlt" }),
            ...L.naechteVon(p).map((x, i) => el("td", { class: x ? "t-n is-on" : "t-n", "aria-label": `${L.nachtLang(i)}: ${x ? "da" : "nicht da"}`, text: x ? "●" : "·" })),
            el("td", { text: p.bettwaesche ? "ja" : "" }));
        })));
      const infos = [];
      if ((a.warteliste || []).length) infos.push(el("p", { class: "receipt__warn", text: `Warteliste für: ${a.warteliste.map((d) => L.nachtKurz(nachtIndex(d))).join(", ")}` }));
      if (a.essen) infos.push(el("p", {}, el("strong", { text: "Essen: " }), a.essen));
      if (a.bemerkung) infos.push(el("p", {}, el("strong", { text: "Bemerkung: " }), a.bemerkung));
      infos.push(el("p", { class: "t-karte__zeit", text: `Angemeldet ${fmtZeit(a.erstellt)}` + (a.geaendert && a.geaendert !== a.erstellt ? `, geändert ${fmtZeit(a.geaendert)}` : "") + (a.status === "storniert" ? ", abgemeldet" : "") }));
      wrap.append(el("article", { class: "t-karte" + (a.status === "storniert" ? " is-storniert" : "") }, kopf, el("div", { class: "t-scroll" }, tabelle), ...infos));
    });
    return wrap;
  }

  function nachtIndex(isoDatum) {
    for (let i = 0; i < N; i++) if (L.iso(L.tag(i)) === isoDatum) return i;
    return 0;
  }

  function essenListe(aktiv) {
    const mit = aktiv.filter((a) => a.essen), bem = aktiv.filter((a) => a.bemerkung);
    const liste = (l, f) => el("ul", { class: "t-essen" }, l.map((a) => el("li", {}, el("strong", { text: `${a.kontakt.name}: ` }), a[f])));
    return el("div", { class: "t-export" },
      el("h3", { text: "Allergien und Ernährung" }),
      mit.length ? liste(mit, "essen") : el("p", { class: "t-leer", text: "Keine Angaben." }),
      el("h3", { text: "Bemerkungen" }),
      bem.length ? liste(bem, "bemerkung") : el("p", { class: "t-leer", text: "Keine Bemerkungen." }));
  }

  // Mails, die auch nach mehreren Versuchen nicht rausgingen (Gmail-Fehler o. ä.).
  function mailProblemListe(liste) {
    return el("div", { class: "t-export" },
      el("p", { class: "receipt__warn ok__warn", text: "Diese Mails konnten wir nicht verschicken. Schreibt den Leuten bitte selbst, zum Beispiel mit der Buchungsnummer." }),
      el("ul", { class: "t-essen" }, liste.map((m) => el("li", {},
        el("strong", { text: `${m.an}: ` }), `${m.betreff} (${fmtZeit(m.erstellt)})`))));
  }

  function exportBox(alle) {
    const rows = L.uebernachtungen(alle);
    const msg = el("p", { class: "fine", role: "status" });
    const kopieren = async () => {
      const tsv = L.uebernachtungenTSV(alle).split("\n").slice(1).map((z) => z).join("\n");
      try { await navigator.clipboard.writeText(tsv); msg.textContent = `${rows.length} Zeilen kopiert. Im Excel im Blatt «Übernachtungen» auf Zelle A6 klicken und einfügen.`; }
      catch (e) { msg.textContent = "Kopieren ging nicht. Nehmt den CSV-Download."; }
    };
    const csv = () => {
      const kopf = ["Buchungsnummer", "Kontakt", "Mail", "Vorname", "Nachname", "Alterskategorie", "Punkte", "Kurtaxe", "Bettwäsche",
        ...Array.from({ length: N }, (_, i) => L.nachtKurz(i))];
      const zeilen = [kopf];
      L.aktive(alle).forEach((a) => a.personen.forEach((p) => {
        const e = L.einteilung(p) || {};
        const wl = L.wlSet(a);
        zeilen.push([a.nummer, a.kontakt.name, a.kontakt.mail, p.vorname, p.nachname, e.text, e.punkte, e.kurtaxe, p.bettwaesche ? 1 : 0,
          ...L.naechteVon(p).map((x, i) => (!x ? 0 : wl.has(L.iso(L.tag(i))) ? "WL" : 1))]);
      }));
      const text = "﻿" + zeilen.map((r) => r.map((v) => `"${String(L.zelle(v == null ? "" : String(v))).replace(/"/g, '""')}"`).join(";")).join("\r\n");
      const a = el("a", { href: URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" })), download: `${C.titel.replace(/\s+/g, "-")}-Personen.csv` });
      document.body.append(a); a.click(); a.remove();
    };

    const hilfe = el("table", { class: "t-table" },
      el("thead", {}, el("tr", {},
        el("th", { scope: "col", text: "ID" }), el("th", { scope: "col", text: "Name" }),
        el("th", { scope: "col", text: "Bettwäsche (Sets)" }),
        el("th", { scope: "col", text: "Kurtaxe-Nächte ab 16" }), el("th", { scope: "col", text: "Kurtaxe-Nächte 6–15" }),
        el("th", { scope: "col", text: "Ohne Logis, 0,25 Punkte (bis 3)" }))),
      el("tbody", {}, rows.map((r) => el("tr", {},
        el("td", { text: String(r.id) }), el("th", { scope: "row", text: `${r.vorname} ${r.nachname}`.trim() }),
        el("td", { text: String(r.bettwaesche) }), el("td", { text: String(r.kurtaxeVoll) }), el("td", { text: String(r.kurtaxeHalb) }), el("td", { text: String(r.ohneLogis) })))));

    return el("div", { class: "t-export" },
      el("p", { text: "Die Übernachtungen passen direkt ins Abrechnungs-Excel (Blatt «Übernachtungen», ab Zeile 6): pro Buchung ID, Vorname, Nachname und pro Nacht Erw und Ju/Ki. Nächte auf der Warteliste sind nicht dabei." }),
      rows.some((r) => r.ohneLogis) ? el("p", { class: "receipt__warn ok__warn", text: "Achtung: Kinder bis 3 Jahre sind in den kopierten Übernachtungen nicht dabei, weil sie kein Logis zahlen. Ihre Nächte stehen unten in der Spalte «Ohne Logis». Tragt sie im Excel bei Kost und Kult mit 0,25 Punkten pro Nacht nach." }) : null,
      L.grundBelegung().some(Boolean) ? el("p", { class: "receipt__warn ok__warn", text: "Achtung: Die von Hand eingetragenen Plätze (belegtProNacht in config.js) sind im Export nicht dabei. Tragt sie im Excel selbst nach." }) : null,
      el("div", { class: "ok__aktionen" },
        el("button", { type: "button", class: "btn btn--primary", text: "Übernachtungen kopieren", onclick: kopieren }),
        el("button", { type: "button", class: "btn btn--quiet", text: "Alle Personen als CSV", onclick: csv })),
      msg,
      el("p", { text: "Im Blatt «Abrechnung» gibt es Spalten, die das Excel nicht selbst ausrechnet. Diese Werte gehören dorthin:" }),
      el("div", { class: "t-scroll" }, hilfe),
      el("p", { class: "fine", text: "Bettwäsche: die Zahl in D, F und H (je ein Duvet-, Fix- und Kissenbezug pro Set). Kurtaxe: «Anzahl 6-15j» in Spalte M. Achtung, das Excel nimmt für die volle Kurtaxe (Spalte K) die Erw-Nächte; Jugendliche ab 16 und Leute in Ausbildung fehlen dort, darum hier die richtige Zahl. Kurtaxe 2027 laut Mietvertrag: CHF 4.00 ab 16, CHF 1.50 von 6 bis 15." }));
  }

  function postfach(mails) {
    if (!mails.length) return el("p", { class: "t-leer", text: "Noch keine Mails." });
    return el("div", { class: "t-post" }, mails.map((m) =>
      el("details", { class: "mailvorschau" },
        el("summary", {}, el("strong", { text: m.betreff }), el("span", { text: ` an ${m.an}, ${fmtZeit(m.zeit)}` })),
        el("pre", { text: m.text }))));
  }

  // Erfundene Familien zum Ausprobieren.
  function testdaten() {
    const msg = el("p", { class: "fine", role: "status" });
    return el("div", {},
      el("p", { text: "Füllt den Testbetrieb mit erfundenen Familien, damit man Belegung, Liste und Export sieht. Betrifft nur diesen Browser." }),
      el("div", { class: "ok__aktionen" },
        el("button", { type: "button", class: "btn btn--quiet", text: "Beispieldaten laden", onclick: () => { const n = beispiele(); msg.textContent = n ? `${n} Familien geladen.` : "Die Beispielfamilien sind schon da."; start(); } }),
        el("button", { type: "button", class: "linkbtn linkbtn--danger", text: "Alle Testdaten löschen", onclick: () => {
          if (confirm("Alle Test-Anmeldungen und Test-Mails in diesem Browser löschen?")) { S.sim.leeren(); start(); }
        } })),
      msg);
  }

  function beispiele() {
    const alle7 = Array(N).fill(1);
    const von = (a, b) => Array.from({ length: N }, (_, i) => (i >= a && i < b ? 1 : 0));
    const fam = [
      ["Sandra Keller", "sandra.keller@example.ch", [["Sandra", "Keller", "erwachsen", alle7, 1], ["Marco", "Keller", "erwachsen", alle7, 1], ["Lena", "Keller", "kind", alle7, 1], ["Noah", "Keller", "kind", alle7, 1]], "Lena vegetarisch", ""],
      ["Peter Brunner", "p.brunner@example.ch", [["Peter", "Brunner", "erwachsen", von(0, 4), 0], ["Anna", "Brunner", "jugendlich", von(0, 4), 0]], "", "Wir kommen erst am Abend an."],
      ["Fatima Haddad", "fatima.h@example.ch", [["Fatima", "Haddad", "erwachsen", alle7, 1], ["Yusuf", "Haddad", "kind", alle7, 1], ["Lina", "Haddad", "kleinkind", alle7, 0]], "kein Schweinefleisch", "Kinderbett für Lina wäre super"],
      ["Reto Imboden", "reto.imboden@example.ch", [["Reto", "Imboden", "erwachsen", von(2, 7), 0], ["Corinne", "Imboden", "erwachsen", von(2, 7), 0], ["Jan", "Imboden", "jugendlich", von(2, 7), 0], ["Mia", "Imboden", "kind", von(2, 7), 0], ["Elia", "Imboden", "kind", von(2, 7), 0]], "Mia: keine Nüsse", ""],
      ["Ursula Graf", "ursula.graf@example.ch", [["Ursula", "Graf", "erwachsen", alle7, 1], ["Tim", "Graf", "klein", alle7, 1]], "", ""],
    ];
    const jetzt = Date.now();
    const vorhanden = S.sim.alle();
    const mails = new Set(vorhanden.filter((a) => a.status !== "storniert").map((a) => L.normMail(a.kontakt.mail)));
    let lfd = vorhanden.reduce((m, a) => Math.max(m, Number(a.lfd) || 0), 0);
    const liste = fam.filter((f) => !mails.has(f[1])).map((f, k) => ({
      nummer: L.neueNummer(), lfd: ++lfd, status: "aktiv",
      erstellt: new Date(jetzt - (fam.length - k) * 864e5).toISOString(),
      geaendert: new Date(jetzt - (fam.length - k) * 864e5).toISOString(),
      kontakt: { name: f[0], mail: f[1], telefon: "" },
      personen: f[2].map(([vorname, nachname, kat, naechte, bw]) => ({ vorname, nachname, kat, naechte, bettwaesche: !!bw })),
      essen: f[3], bemerkung: f[4], warteliste: [], schaetzung: 0,
    }));
    liste.forEach((a) => { a.schaetzung = L.round10(L.kosten(a.personen).mitte); });
    S.sim.speichern([...vorhanden, ...liste]);
    return liste.length;
  }

  start();
})();
