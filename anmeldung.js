// Anmeldeformular: eine Karte pro Person mit Alterskategorie und Nächten.
// Speichert über LAGERLOGIK.speicher (Simulation im Browser oder Supabase).
// Neue Anmeldungen bestätigt die Familie per Link aus der Mail, erst dann gibt
// es die Buchungsnummer. Danach lässt sie sich ändern und abmelden.
(function () {
  "use strict";
  const C = window.LAGER, L = window.LAGERLOGIK, R = window.RECK;
  if (!C || !L || !R) return;

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const S = L.speicher;
  const N = L.N;
  const chf = (n) => "CHF " + new Intl.NumberFormat("de-CH", { maximumFractionDigits: 0 }).format(n);
  const chf2 = (n) => "CHF " + new Intl.NumberFormat("de-CH", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n);
  const round5 = (n) => Math.round(n / 5) * 5;
  const plural = (n, a, b) => (n === 1 ? a : b);
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const MAX_PERSONEN = 12;
  const ENTWURF = `reckingen-entwurf-${L.JAHR}`;
  const KONTAKT_FELDER = new Set(["kName", "kMail", "kTel", "kEssen", "kBem"]);
  // Stichtag fürs Alter: der erste Lagertag.
  const STICHTAG = `${L.VON.getDate()}. ${L.MONATE[L.VON.getMonth()]} ${L.VON.getFullYear()}`;
  const fmtZahl = (n) => new Intl.NumberFormat("de-CH").format(n);
  const punkteWort = (p) => (p === 1 ? "Ganzer Punkt" : p === 0.5 ? "Halber Punkt" : p === 0.25 ? "Viertelpunkt" : `${fmtZahl(p)} Punkte`);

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
  const sr = (t) => el("span", { class: "sr-only", text: t });

  const slot = $("#formSlot");
  const intro = $("#formIntro");
  let uid = 0;

  /* ---------- Zustand ---------- */

  const st = {
    modus: "neu",            // "neu" | "aendern"
    nummer: null,            // beim Ändern
    original: null,          // gespeicherte Fassung der Buchung (Belegung ohne sich selbst)
    snapshot: null,          // zum Erkennen ungespeicherter Änderungen
    beruehrt: false,         // irgendetwas eingegeben (für den Entwurf)
    personenBeruehrt: false, // Personen selbst angepasst
    personen: [],
    kontakt: { name: "", mail: "", telefon: "" },
    essen: "", bemerkung: "",
  };

  const leerePerson = (kat, von = 0, bis = N, bw = false) => ({
    id: ++uid, vorname: "", nachname: "", kat: kat || "",
    naechte: Array.from({ length: N }, (_, i) => i >= von && i < bis), bettwaesche: bw,
    autoVor: false, autoNach: false, vorschlagNach: false, naechteVon: "",
  });

  // «Anna Maria Keller» → «Anna Maria» / «Keller», «Anna von Gunten» → «Anna» / «von Gunten».
  // Namenszusätze wie von, de, van gehören zum Nachnamen. Das ist nur ein Vorschlag:
  // Vorausgefüllte Felder werden beim Antippen markiert, Tippen ersetzt sie.
  const ZUSATZ = new Set(["von", "van", "de", "der", "den", "da", "di", "du", "del", "della", "la", "le", "ten", "ter", "zu", "zur", "zum", "dos", "das"]);
  function teileName(name) {
    const w = String(name || "").replace(/\s*\([^)]*\)\s*$/, "").trim().split(/\s+/).filter(Boolean);
    if (w.length < 2) return { vor: w[0] || "", nach: "" };
    let i = w.length - 1;
    while (i > 1 && ZUSATZ.has(w[i - 1].toLowerCase())) i--;
    return { vor: w.slice(0, i).join(" "), nach: w.slice(i).join(" ") };
  }

  // Neues Formular: eine Person für die ganze Woche, weitere kommen mit «Person hinzufügen».
  function startPersonen() {
    const out = [leerePerson()];
    const n = teileName(st.kontakt.name);
    out.forEach((p) => { if (n.nach) { p.nachname = n.nach; p.autoNach = true; } });
    if (n.vor) { out[0].vorname = n.vor; out[0].autoVor = true; }
    return out;
  }

  /* ---------- Entwurf (geht beim Neuladen nicht verloren) ---------- */

  function entwurfSpeichern() {
    if (st.modus !== "neu" || !st.beruehrt || st.entwurfAus) return;
    try {
      localStorage.setItem(ENTWURF, JSON.stringify({
        kontakt: st.kontakt, personen: st.personen, essen: st.essen, bemerkung: st.bemerkung,
        personenBeruehrt: st.personenBeruehrt,
      }));
    } catch (e) { /* privater Modus: egal */ }
  }
  function entwurfLaden() {
    try {
      const d = JSON.parse(localStorage.getItem(ENTWURF));
      if (!d || !Array.isArray(d.personen) || !d.personen.length) return false;
      st.kontakt = Object.assign({ name: "", mail: "", telefon: "" }, d.kontakt);
      st.personen = d.personen.map((p) => ({ ...leerePerson(), ...p, id: ++uid, naechte: L.naechteVon(p) }));
      st.essen = d.essen || ""; st.bemerkung = d.bemerkung || "";
      st.beruehrt = true; st.personenBeruehrt = d.personenBeruehrt !== false;
      return true;
    } catch (e) { return false; }
  }
  const entwurfLoeschen = () => { try { localStorage.removeItem(ENTWURF); } catch (e) { /* egal */ } };

  /* ---------- Belegung und Kosten ---------- */

  // Belegung aller anderen (beim Ändern ohne die eigene gespeicherte Fassung),
  // ohne Begrenzung auf die Plätze.
  function basisBelegung() {
    const b = R.belegtRoh;
    if (st.original) (st.original.personen || []).filter(L.mitBett).forEach((p) =>
      L.naechteVon(p).forEach((x, i) => { if (x) b[i] = Math.max(0, b[i] - 1); }));
    return b;
  }
  // Schlafplätze pro Nacht (Kinder bis 3 Jahre ohne Logis zählen nicht).
  const gruppeProNacht = () => Array.from({ length: N }, (_, i) => st.personen.filter((p) => L.mitBett(p) && p.naechte[i]).length);
  function engpassNaechte() {
    const basis = basisBelegung(), g = gruppeProNacht();
    const out = [];
    for (let i = 0; i < N; i++) if (g[i] > 0 && basis[i] + g[i] > R.PLAETZE) out.push(i);
    return out;
  }
  const kostenJetzt = () => L.kosten(st.personen);

  /* ---------- Gerüst ---------- */

  function aufbauen() {
    slot.innerHTML = "";
    if (S.modus === "simulation") {
      slot.append(el("div", { class: "sim-banner", role: "note" },
        el("strong", { text: "Testbetrieb. " }),
        "Anmeldungen bleiben nur in diesem Browser, Mails werden nicht verschickt. Was ankommen würde, zeigt die ",
        el("a", { href: "team.html", text: "Team-Ansicht" }), "."));
    }
    slot.append(el("div", { id: "anmBereich" }));
    // Der Link aus der Mail funktioniert auch nach dem Anmeldeschluss.
    const p = new URLSearchParams(location.search);
    if (p.get("bestaetigen")) { zeigeBestaetigen(p.get("bestaetigen")); return; }
    if (p.get("buchung")) { zeigeSuche(p.get("buchung")); return; }
    if (R.anmeldungZu) { zeigeGeschlossen(); return; }
    if (!entwurfLaden()) st.personen = startPersonen();
    zeigeFormular();
  }

  const bereich = () => $("#anmBereich");

  function zeigeGeschlossen() {
    intro.hidden = true;
    bereich().replaceChildren(
      el("div", { class: "anm-box" },
        el("p", { text: "Die Anmeldung ist geschlossen. Schreibt uns, wir sagen euch, ob es noch Platz hat." }),
        el("a", { class: "btn btn--primary", href: "#kontakt", text: "Zu den Kontakten" })),
      aendernLinks());
  }

  function aendernLinks() {
    return el("p", { class: "anm-links" },
      "Schon angemeldet? ",
      el("button", { type: "button", class: "linkbtn", text: "Anmeldung ändern oder abmelden", onclick: () => zeigeSuche("") }));
  }

  function linkZuruecksetzen() {
    if (history.replaceState && location.search) history.replaceState(null, "", location.pathname + "#anmeldung");
  }

  /* ---------- Formular ---------- */

  function feld(label, input, hilfe) {
    const id = input.id;
    const wrap = el("div", { class: "fld" });
    wrap.append(el("label", { for: id, class: "fld__label" }, label));
    if (hilfe) {
      wrap.append(el("span", { class: "fld__hint", id: `${id}-hint`, text: hilfe }));
      input.setAttribute("aria-describedby", `${id}-hint`);
    }
    input.dataset.err = `${id}-err`;
    wrap.append(input, el("span", { class: "fld__err", id: `${id}-err`, hidden: true }));
    return wrap;
  }

  function zeigeFormular(fokus) {
    intro.hidden = false;
    intro.textContent = st.modus === "aendern"
      ? "Passt an, was sich geändert hat, und speichert. Ihr bekommt danach eine Mail mit den neuen Angaben."
      : "Eine Anmeldung pro Familie oder Gruppe. Tragt alle ein, die mitkommen, mit ihrem Alter und den Nächten, in denen sie da sind. Danach bekommt ihr eine Mail mit einem Link: Klickt darauf, dann ist die Anmeldung fest und ihr bekommt die Buchungsnummer.";

    const form = el("form", { class: "anm", id: "anmForm", novalidate: true });
    form.addEventListener("submit", absenden);
    form.addEventListener("input", onInput);
    form.addEventListener("change", onInput);

    const fehlerBox = el("div", { class: "anm-fehler", id: "anmFehler", tabindex: "-1", role: "group", "aria-labelledby": "anmFehlerH", hidden: true });

    if (st.modus === "aendern") {
      form.append(el("div", { class: "anm-edit" },
        el("p", {}, "Ihr ändert die Anmeldung ", el("strong", { text: st.nummer }), "."),
        el("button", { type: "button", class: "linkbtn", text: "Abbrechen", onclick: abbrechen }),
        el("button", { type: "button", class: "linkbtn linkbtn--danger", text: "Ganze Anmeldung abmelden", onclick: abmeldenFragen })));
    }

    // 1. Kontakt
    const name = el("input", { id: "kName", name: "name", autocomplete: "name", required: true, value: st.kontakt.name, maxlength: "80" });
    const mail = el("input", {
      id: "kMail", name: "mail", type: "email", autocomplete: "email", required: true, value: st.kontakt.mail,
      maxlength: "120", inputmode: "email", readonly: st.modus === "aendern",
    });
    const tel = el("input", { id: "kTel", name: "telefon", type: "tel", autocomplete: "tel", value: st.kontakt.telefon, maxlength: "30" });
    const kontakt = el("fieldset", { class: "anm-sec" },
      el("legend", { text: "Wer meldet an?" }),
      el("div", { class: "fld-row" },
        feld("Vor- und Nachname", name),
        feld("Handy", tel, "Freiwillig, für den Lager-Chat")),
      feld("E-Mail", mail, st.modus === "aendern"
        ? "Die Mailadresse gehört zur Buchung. Für eine andere Adresse: abmelden und neu anmelden, oder uns schreiben."
        : "Hierhin schicken wir den Link zum Bestätigen und die Buchungsnummer. Pro Mailadresse gibt es eine Anmeldung."));

    // 2. Personen
    const liste = el("div", { class: "anm-personen", id: "anmPersonen" });
    const add = el("button", { type: "button", class: "btn btn--quiet anm-add", id: "anmAdd", text: "Person hinzufügen", onclick: personDazu });
    const personen = el("fieldset", { class: "anm-sec" },
      el("legend", { text: "Wer kommt mit?" }),
      liste, add,
      el("p", { class: "fine", id: "anmMax", tabindex: "-1", hidden: true, text: `Mehr als ${MAX_PERSONEN} Personen? Macht zwei Anmeldungen oder schreibt uns.` }));

    // 3. Essen und Wünsche
    const essen = el("textarea", { id: "kEssen", name: "essen", rows: "2", maxlength: "600" });
    essen.value = st.essen;
    const bem = el("textarea", { id: "kBem", name: "bemerkung", rows: "3", maxlength: "1200" });
    bem.value = st.bemerkung;
    const wuensche = el("fieldset", { class: "anm-sec" },
      el("legend", { text: "Essen und Wünsche" }),
      feld("Allergien und Ernährung", essen),
      feld("Was wir sonst wissen sollten", bem));

    // 4. Hinweis zum Datum, Falle für Bots, Absenden
    const zust = C.provisorisch ? el("p", { class: "fine anm-datum", text: "Das Datum ist noch provisorisch. Wir melden uns, sobald es feststeht." }) : null;
    const falle = el("div", { class: "anm-falle", "aria-hidden": "true" },
      el("label", { for: "kWeb", text: "Website (leer lassen)" }),
      el("input", { id: "kWeb", name: "website_url", tabindex: "-1", autocomplete: "new-password" }));
    const senden = el("button", { type: "submit", class: "btn btn--primary btn--block", id: "anmSenden" },
      st.modus === "aendern" ? "Änderungen speichern" : R.ausgebucht ? "Auf die Warteliste" : "Verbindlich anmelden");

    const verbindlich = st.modus === "neu"
      ? el("p", { class: "fine anm-verbindlich", text: (R.ausgebucht
        ? "Ihr kommt auf die Warteliste, wir melden uns, sobald Platz frei wird. "
        : "Mit der Anmeldung planen wir fest mit euch. ") +
        "Ändern oder abmelden könnt ihr später mit der Buchungsnummer aus der Mail. Abgerechnet wird nach dem Lager." })
      : null;
    const aktionen = el("div", { class: "anm-aktionen" },
      verbindlich,
      senden,
      el("p", { class: "fine anm-status", id: "anmStatus", role: "status", "aria-live": "polite" }),
      st.modus === "aendern"
        ? el("button", { type: "button", class: "linkbtn linkbtn--danger", text: "Ganze Anmeldung abmelden", onclick: abmeldenFragen })
        : null);

    // Laufende Zusammenfassung
    const sum = el("section", { class: "anm-sum", "aria-labelledby": "sumH" },
      el("h3", { id: "sumH", text: "Eure Anmeldung" }),
      el("p", { class: "anm-sum__wer", id: "sumWer" }),
      el("ol", { class: "anm-sum__naechte", id: "sumNaechte", "aria-label": "Betten pro Nacht" }),
      el("p", { class: "receipt__total" }, el("span", { class: "receipt__ca", text: "ca." }), " ", el("span", { id: "sumTotal" })),
      el("p", { class: "receipt__range", id: "sumRange" }),
      el("dl", { class: "receipt__lines", id: "sumLines" }),
      el("p", { class: "receipt__warn", id: "sumWarn", hidden: true }),
      el("details", { class: "anm-sum__wie" },
        el("summary", { text: "So rechnen wir" }),
        el("p", { text: "Logis ist das Bett: Ihr zahlt es pro Person und Nacht. Je mehr Leute kommen, desto günstiger wird es. Kleinkinder bis 3 schlafen ohne eigenes Bett und zahlen kein Logis. Dazu kommen Kurtaxe und Nebenkosten." }),
        el("p", { text: "Essen, Getränke und Ausflüge (Kost und Kult) teilen wir am Schluss nach Punkten auf: Erwachsene zählen einen Punkt pro Nacht, Kinder, Jugendliche und Leute in Ausbildung bis 25 einen halben, Kleinkinder bis 3 einen Viertelpunkt. Darum ist der Betrag eine Schätzung." }),
        el("p", { text: `Massgebend ist das Alter am ersten Lagertag, dem ${STICHTAG}.` }),
        el("p", { text: "Zum Vergleich, Abrechnung 2026: Eine Familie mit zwei Erwachsenen und zwei Kindern (6 bis 14) zahlte für die ganze Woche mit Bettwäsche CHF 1'167." })),
      el("p", { class: "sr-only", role: "status", id: "sumStatus" }));

    form.append(fehlerBox, el("div", { class: "anm-grid" },
      el("div", { class: "anm-main" }, kontakt, personen, wuensche),
      sum,
      // Zustimmung und Absenden kommen nach der Zusammenfassung (auf dem Handy darunter).
      el("div", { class: "anm-abschluss" }, zust, falle, aktionen)));

    bereich().replaceChildren(form, st.modus === "neu" ? aendernLinks() : "");
    renderPersonen();
    zusammenfassung(true);
    if (fokus) fokus();
  }

  /* ---------- Personenkarten ---------- */

  function katSelect(p) {
    const s = el("select", { id: `p${p.id}-kat`, "data-f": "kat", required: true, autocomplete: "off" });
    s.append(new Option("Bitte wählen", ""));
    L.KATS.forEach((k) => s.append(new Option(k.hinweis ? `${k.titel}, ${k.hinweis}` : k.titel, k.key)));
    s.value = L.einteilung(p) ? p.kat : "";
    return s;
  }

  function badge(p) {
    const e = L.einteilung(p);
    if (!e) return "Alter fehlt noch, bis dahin rechnen wir wie für Erwachsene";
    return [
      e.logis ? null : "Ohne eigenes Bett, kein Logis",
      `${punkteWort(e.punkte)} fürs Essen`,
      e.kurtaxe ? `Kurtaxe ${chf2(e.kurtaxe)} pro Nacht` : "keine Kurtaxe",
    ].filter(Boolean).join(", ");
  }

  const alleLabel = (p, n) => `${p.naechte.every(Boolean) ? "keine Nächte" : "alle Nächte"}, Person ${n}`;

  function karte(p, idx) {
    const n = idx + 1;
    const e = L.einteilung(p);
    const vor = el("input", { id: `p${p.id}-vor`, "data-f": "vorname", required: true, value: p.vorname, maxlength: "40", autocomplete: "off", class: p.autoVor && p.vorname ? "is-vorschlag" : null });
    const nach = el("input", { id: `p${p.id}-nach`, "data-f": "nachname", value: p.nachname, maxlength: "60", autocomplete: "off", class: (p.autoNach || p.vorschlagNach) && p.nachname ? "is-vorschlag" : null });
    const kat = katSelect(p);

    const chips = el("div", { class: "chips", role: "group", "aria-labelledby": `p${p.id}-nl` });
    for (let i = 0; i < N; i++) {
      const cb = el("input", { type: "checkbox", "data-nacht": String(i), id: `p${p.id}-n${i}`, checked: p.naechte[i], "data-err": `p${p.id}-n-err` });
      chips.append(el("label", { class: "chip", for: `p${p.id}-n${i}`, title: L.nachtLang(i) }, cb,
        el("span", { "aria-hidden": "true" },
          el("b", { text: L.TAGE[L.tag(i).getDay()] }), el("small", { text: `${L.tag(i).getDate()}./${L.tag(i + 1).getDate()}.` })),
        sr(L.nachtLang(i))));
    }

    const selbst = idx === 0 && st.modus === "neu"
      ? el("p", { class: "fine pers__selbst", text: "Kommt die anmeldende Person nicht mit? Dann hier die erste Person eintragen, die mitkommt. Kinder brauchen eine erwachsene Begleitperson in derselben Anmeldung." })
      : null;
    return el("fieldset", { class: "pers" + (st.personen.length > 1 ? " has-weg" : ""), "data-id": String(p.id) },
      el("legend", { class: "pers__head" }, el("span", { class: "pers__nr", text: `Person ${n}` })),
      st.personen.length > 1
        ? el("button", { type: "button", class: "pers__weg", "data-weg": String(p.id) }, "Entfernen", sr(` Person ${n}`))
        : null,
      el("p", { class: "pers__badge" + (e ? "" : " is-open"), id: `p${p.id}-badge`, text: badge(p) }),
      selbst,
      el("div", { class: "fld-row" },
        feld(["Vorname", sr(` Person ${n}`)], vor),
        feld(["Nachname", sr(` Person ${n}`)], nach)),
      feld(["Alter am ersten Lagertag", sr(` Person ${n}`)], kat),
      el("div", { class: "pers__nights" },
        el("div", { class: "pers__nl" },
          el("span", { id: `p${p.id}-nl`, class: "fld__label" }, "Nächte im Haus", sr(`, Person ${n}`)),
          el("button", { type: "button", class: "linkbtn", "data-alle": String(p.id), "aria-label": alleLabel(p, n), text: p.naechte.every(Boolean) ? "keine" : "alle" })),
        chips,
        p.naechteVon ? el("p", { class: "fine pers__uebernommen", id: `p${p.id}-uebernommen`, text: `Nächte wie bei ${p.naechteVon} übernommen. Bitte prüfen.` }) : null,
        el("span", { class: "fld__err", id: `p${p.id}-n-err`, hidden: true })),
      C.kosten && Number(C.kosten.bettwaesche) > 0
        ? el("label", { class: "check pers__bw" },
          el("input", { type: "checkbox", "data-f": "bettwaesche", checked: p.bettwaesche }),
          el("span", { text: `Bettwäsche mieten (${chf2(Number(C.kosten.bettwaesche))}), sonst selber mitbringen` }, sr(`, Person ${n}`)))
        : null);
  }

  function renderPersonen() {
    const box = $("#anmPersonen");
    if (!box) return;
    box.replaceChildren(...st.personen.map(karte));
    $("#anmAdd").hidden = st.personen.length >= MAX_PERSONEN;
    $("#anmMax").hidden = st.personen.length < MAX_PERSONEN;
  }

  const personVon = (node) => {
    const f = node.closest(".pers");
    return f ? st.personen.find((p) => String(p.id) === f.dataset.id) : null;
  };
  const nrVon = (p) => st.personen.indexOf(p) + 1;

  function personDazu() {
    if (sendet) return;
    if (st.personen.length >= MAX_PERSONEN) return;
    const vorlage = st.personen[st.personen.length - 1];
    const p = leerePerson("");
    if (vorlage) {
      p.nachname = vorlage.nachname; p.autoNach = !!vorlage.autoNach; p.vorschlagNach = !!vorlage.nachname;
      p.naechte = vorlage.naechte.slice();
      // Bettwäsche bewusst nicht übernehmen: kostet extra und gilt oft nur für eine Person.
      // Nur wenn nicht alle Nächte gewählt sind, ist die Übernahme eine Überraschung.
      if (!p.naechte.every(Boolean)) p.naechteVon = vorlage.vorname.trim() || `Person ${st.personen.length}`;
    }
    st.personen.push(p);
    beruehrt(true);
    renderPersonen();
    zusammenfassung();
    if (st.personen.length >= MAX_PERSONEN) $("#anmMax").focus();
    else $(`#p${p.id}-vor`).focus();
  }

  function personWeg(id) {
    const i = st.personen.findIndex((p) => String(p.id) === String(id));
    if (i < 0 || st.personen.length <= 1) return;
    const p = st.personen[i];
    if ((p.vorname && !p.autoVor) || p.kat) {
      const wer = p.vorname ? p.vorname : `Person ${i + 1}`;
      if (!confirm(`${wer} aus der Anmeldung entfernen?`)) return;
    }
    st.personen.splice(i, 1);
    beruehrt(true);
    renderPersonen();
    zusammenfassung();
    const naechste = st.personen[Math.min(i, st.personen.length - 1)];
    $(`#p${naechste.id}-vor`).focus();
    status(`Person entfernt. Noch ${st.personen.length} ${plural(st.personen.length, "Person", "Personen")}.`, true);
  }

  /* ---------- Eingaben ---------- */

  function beruehrt(personen) {
    st.beruehrt = true;
    if (personen) {
      st.personenBeruehrt = true;
    }
    entwurfSpeichern();
  }

  function kontaktNameGeaendert(wert) {
    st.kontakt.name = wert;
    const n = teileName(wert);
    st.personen.forEach((p) => {
      if (p.autoNach || !p.nachname) {
        p.nachname = n.nach; p.autoNach = !!n.nach;
        if (p.autoNach) p.vorschlagNach = false;
        const f = $(`#p${p.id}-nach`); if (f) { f.value = n.nach; f.classList.toggle("is-vorschlag", p.autoNach); }
      }
    });
    const p1 = st.personen[0];
    if (p1 && (p1.autoVor || !p1.vorname)) {
      p1.vorname = n.vor; p1.autoVor = !!n.vor;
      const f = $(`#p${p1.id}-vor`); if (f) { f.value = n.vor; f.classList.toggle("is-vorschlag", p1.autoVor); }
    }
  }

  function onInput(e) {
    const t = e.target;
    if (t.id === "kWeb") return;
    if (t.id === "kName") kontaktNameGeaendert(t.value);
    else if (t.id === "kMail") st.kontakt.mail = t.value;
    else if (t.id === "kTel") st.kontakt.telefon = t.value;
    else if (t.id === "kEssen") st.essen = t.value;
    else if (t.id === "kBem") st.bemerkung = t.value;
    else {
      const p = personVon(t);
      if (!p) return;
      if (t.dataset.nacht != null) {
        p.naechte[Number(t.dataset.nacht)] = t.checked;
        if (p.naechteVon) { p.naechteVon = ""; const u = $(`#p${p.id}-uebernommen`); if (u) u.remove(); }
        const b = $(`[data-alle="${p.id}"]`);
        if (b) { b.textContent = p.naechte.every(Boolean) ? "keine" : "alle"; b.setAttribute("aria-label", alleLabel(p, nrVon(p))); }
      } else if (t.dataset.f === "kat") p.kat = t.value;
      else if (t.dataset.f === "bettwaesche") p.bettwaesche = t.checked;
      else if (t.dataset.f === "vorname") { p.vorname = t.value; p.autoVor = false; t.classList.remove("is-vorschlag"); }
      else if (t.dataset.f === "nachname") { p.nachname = t.value; p.autoNach = false; p.vorschlagNach = false; t.classList.remove("is-vorschlag"); }
      const bd = $(`#p${p.id}-badge`);
      if (bd) { bd.textContent = badge(p); bd.classList.toggle("is-open", !L.einteilung(p)); }
    }
    beruehrt(!KONTAKT_FELDER.has(t.id));
    if (!KONTAKT_FELDER.has(t.id)) zusammenfassung();
    // Fehlerliste offen: still neu prüfen, damit Behobenes verschwindet.
    if (!$("#anmFehler").hidden) {
      const f = pruefen();
      if (f.length) fehlerListe(f); else $("#anmFehler").hidden = true;
    }
  }

  slot.addEventListener("focusin", (e) => {
    const t = e.target;
    if (!t.classList || !t.classList.contains("is-vorschlag")) return;
    t.dataset.fokusNeu = "1";
    setTimeout(() => { if (document.activeElement === t && t.classList.contains("is-vorschlag")) t.select(); }, 0);
    setTimeout(() => { delete t.dataset.fokusNeu; }, 400);
  });
  // Safari setzt beim Loslassen der Maus den Cursor und hebt die Markierung auf.
  // Nur beim Klick, der das Feld fokussiert, danach lässt sich der Cursor normal setzen.
  slot.addEventListener("mouseup", (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.fokusNeu) { e.preventDefault(); delete t.dataset.fokusNeu; }
  });

  slot.addEventListener("click", (e) => {
    const weg = e.target.closest("[data-weg]");
    if (weg) { personWeg(weg.dataset.weg); return; }
    const alle = e.target.closest("[data-alle]");
    if (alle) {
      const p = st.personen.find((x) => String(x.id) === alle.dataset.alle);
      const ziel = !p.naechte.every(Boolean);
      p.naechte = p.naechte.map(() => ziel);
      if (p.naechteVon) { p.naechteVon = ""; const u = $(`#p${p.id}-uebernommen`); if (u) u.remove(); }
      $$(`.pers[data-id="${p.id}"] [data-nacht]`).forEach((cb) => { cb.checked = ziel; });
      alle.textContent = ziel ? "keine" : "alle";
      alle.setAttribute("aria-label", alleLabel(p, nrVon(p)));
      beruehrt(true); zusammenfassung();
      status(`Person ${nrVon(p)}: ${ziel ? `alle ${N} Nächte` : "keine Nacht"} ausgewählt.`, true);
      if (!$("#anmFehler").hidden) { const f = pruefen(); if (f.length) fehlerListe(f); else $("#anmFehler").hidden = true; }
    }
  });

  /* ---------- Zusammenfassung ---------- */

  let statusTimer, letzterStatus = "";
  function status(text, sofort) {
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      if (text === letzterStatus) return;
      letzterStatus = text;
      const s = $("#sumStatus"); if (s) s.textContent = text;
    }, sofort ? 50 : 900);
  }

  function zeile(dt, was, betrag) {
    return el("div", {}, el("dt", { text: dt }),
      el("dd", {}, el("span", { class: "receipt__what", text: was }), el("span", { class: "receipt__amount", text: betrag })));
  }

  function zusammenfassung(still) {
    if (!$("#sumTotal")) return;
    const k = kostenJetzt();
    const g = gruppeProNacht();
    const basis = basisBelegung();
    const n = st.personen.length;
    const ohneBett = st.personen.filter((p) => !L.mitBett(p)).length;
    $("#sumWer").textContent = `${n} ${plural(n, "Person", "Personen")}${ohneBett ? `, davon ${ohneBett} ohne eigenes Bett` : ""}, ` +
      `${k.personenNaechte} ${plural(k.personenNaechte, "Übernachtung", "Übernachtungen")} im Bett`;

    $("#sumNaechte").replaceChildren(...Array.from({ length: N }, (_, i) => {
      const frei = Math.max(0, R.PLAETZE - basis[i]);
      const zuviel = R.geladen && g[i] > frei;
      const platzText = !R.geladen ? "Belegung wird noch geladen"
        : zuviel ? `nicht für alle Platz, frei sind ${frei}`
        : `danach noch ${frei - g[i]} frei`;
      const li = el("li", { class: "sn" + (zuviel ? " is-full" : g[i] ? " is-on" : "") },
        el("span", { class: "sn__tag", "aria-hidden": "true", text: L.TAGE[L.tag(i).getDay()] }),
        el("span", { class: "sn__zahl", "aria-hidden": "true", text: String(g[i]) }),
        sr(`${L.nachtLang(i)}: ${g[i]} ${plural(g[i], "Bett", "Betten")} für euch, ${platzText}.`));
      li.title = `${L.nachtLang(i)}: ${g[i]} ${plural(g[i], "Bett", "Betten")} für euch, ${platzText}`;
      return li;
    }));

    const total = chf(L.round10(k.mitte));
    $("#sumTotal").textContent = total;
    $("#sumRange").textContent = `zwischen ${chf(Math.floor(k.min / 10) * 10)} und ${chf(Math.ceil(k.max / 10) * 10)}`;
    const nBw = st.personen.filter((p) => p.bettwaesche).length;
    $("#sumLines").replaceChildren(
      zeile("Logis", `${k.personenNaechte} ${plural(k.personenNaechte, "Nacht", "Nächte")}`, `ca. ${chf(round5((k.logis.min + k.logis.max) / 2))}`),
      zeile("Kost und Kult", `${fmtZahl(k.punkte)} ${plural(k.punkte, "Punkt", "Punkte")}`, `ca. ${chf(round5((k.kk.min + k.kk.max) / 2))}`),
      zeile("Kurtaxe", "Gemeinde Goms", chf2(k.kurtaxe)),
      zeile("Nebenkosten", "Strom, Kehricht", chf2(k.neben)),
      k.bw > 0 ? zeile("Bettwäsche", `${nBw} ${plural(nBw, "Set", "Sets")}`, chf2(k.bw)) : "");

    const eng = R.geladen ? engpassNaechte() : [];
    const w = $("#sumWarn");
    w.hidden = !eng.length;
    if (eng.length) {
      w.textContent = `In ${plural(eng.length, "der Nacht", "den Nächten")} ${eng.map(L.nachtKurz).join(", ")} hat es nicht für alle Platz. ` +
        "Meldet euch trotzdem an: Ihr kommt für diese Nächte auf die Warteliste, wir schauen es zusammen an.";
    }
    if (!still) status(`${n} ${plural(n, "Person", "Personen")}, ca. ${total}.`);
  }

  /* ---------- Prüfen ---------- */

  function fehler(input, text) {
    const errId = input.dataset.err || `${input.id}-err`;
    const err = $(`#${errId}`);
    input.setAttribute("aria-invalid", "true");
    const ids = new Set((input.getAttribute("aria-describedby") || "").split(" ").filter(Boolean));
    ids.add(errId);
    input.setAttribute("aria-describedby", [...ids].join(" "));
    if (err) { err.textContent = text; err.hidden = false; }
    return { input, text };
  }

  function allesZuruecksetzen() {
    $$("[aria-invalid]", slot).forEach((i) => {
      i.removeAttribute("aria-invalid");
      const ids = (i.getAttribute("aria-describedby") || "").split(" ").filter((x) => x && x !== i.dataset.err);
      if (ids.length) i.setAttribute("aria-describedby", ids.join(" ")); else i.removeAttribute("aria-describedby");
    });
    $$(".fld__err", slot).forEach((e) => { e.hidden = true; e.textContent = ""; });
  }

  function pruefen() {
    allesZuruecksetzen();
    const out = [];
    const name = $("#kName"), mail = $("#kMail");
    if (st.kontakt.name.trim().split(/\s+/).filter(Boolean).length < 2) out.push(fehler(name, "Bitte Vor- und Nachname angeben."));
    if (!st.kontakt.mail.trim()) out.push(fehler(mail, "Bitte eine Mailadresse angeben, dorthin kommt der Link zum Bestätigen."));
    else if (!L.mailOk(st.kontakt.mail)) out.push(fehler(mail, "Diese Mailadresse sieht nicht richtig aus, z. B. name@beispiel.ch."));

    let erwachsen = false;
    st.personen.forEach((p, i) => {
      const n = i + 1;
      if (!p.vorname.trim()) out.push(fehler($(`#p${p.id}-vor`), `Vorname von Person ${n} fehlt.`));
      if (!L.einteilung(p)) out.push(fehler($(`#p${p.id}-kat`), `Alter von Person ${n} fehlt.`));
      if (!p.naechte.some(Boolean)) {
        const chips = $$(`.pers[data-id="${p.id}"] [data-nacht]`);
        const f = fehler(chips[0], `Person ${n}: mindestens eine Nacht ankreuzen.`);
        chips.slice(1).forEach((c) => c.setAttribute("aria-invalid", "true"));
        out.push(f);
      }
      const e = L.einteilung(p);
      if (e && e.volljaehrig) erwachsen = true;
    });
    if (st.personen.length && st.personen.every((p) => L.einteilung(p)) && !erwachsen) {
      out.push(fehler($(`#p${st.personen[0].id}-kat`), "Mindestens eine erwachsene Begleitperson (ab 18) muss mitkommen. Tragt sie hier ein."));
    } else if (erwachsen) {
      // Kinder brauchen in jeder ihrer Nächte jemanden ab 18 aus derselben Anmeldung.
      const gross = (p) => { const e = L.einteilung(p); return !!(e && e.volljaehrig); };
      const allein = [];
      for (let i = 0; i < N; i++) {
        if (st.personen.some((p) => p.naechte[i] && gross(p))) continue;
        if (st.personen.some((p) => p.naechte[i] && L.einteilung(p))) allein.push(i);
      }
      if (allein.length) {
        const kind = st.personen.find((p) => !gross(p) && allein.some((i) => p.naechte[i]));
        const chips = $$(`.pers[data-id="${kind.id}"] [data-nacht]`);
        const wer = kind.vorname.trim() || `Person ${st.personen.indexOf(kind) + 1}`;
        out.push(fehler(chips[allein[0]] || chips[0],
          `${wer}: In ${plural(allein.length, "der Nacht", "den Nächten")} ${allein.map(L.nachtKurz).join(", ")} ist keine erwachsene Begleitperson aus eurer Anmeldung dabei. Kinder brauchen in jeder Nacht eine.`));
      }
    }
    return out;
  }

  function fehlerListe(liste, titel) {
    const box = $("#anmFehler");
    box.replaceChildren(
      el("h3", { id: "anmFehlerH", text: titel || (liste.length === 1 ? "Eine Angabe fehlt noch" : `${liste.length} Angaben fehlen noch`) }),
      el("ul", {}, liste.map((f) => el("li", {},
        el("a", { href: `#${f.input.id}`, text: f.text, onclick: (ev) => { ev.preventDefault(); f.input.focus(); f.input.scrollIntoView({ block: "center", behavior: reduceMotion() ? "auto" : "smooth" }); } })))));
    box.hidden = false;
  }
  function fehlerZeigen(liste, titel) { fehlerListe(liste, titel); $("#anmFehler").focus(); }

  /* ---------- Absenden ---------- */

  function daten() {
    const k = kostenJetzt();
    return {
      kontakt: { name: st.kontakt.name.trim().replace(/\s+/g, " "), mail: L.normMail(st.kontakt.mail), telefon: st.kontakt.telefon.trim() },
      personen: st.personen.map((p) => ({
        vorname: p.vorname.trim(), nachname: p.nachname.trim(), kat: p.kat,
        naechte: p.naechte.map((x) => (x ? 1 : 0)), bettwaesche: !!p.bettwaesche,
      })),
      essen: st.essen.trim(), bemerkung: st.bemerkung.trim(),
      warteliste: engpassNaechte().map((i) => L.iso(L.tag(i))), // der Server rechnet es selbst nach
      schaetzung: L.round10(k.mitte),
      provisorisch: !!C.provisorisch,
      website_url: $("#kWeb") ? $("#kWeb").value : "",
    };
  }

  let sendet = false;
  async function absenden(e) {
    e.preventDefault();
    if (sendet) return;
    const f = pruefen();
    if (f.length) { fehlerZeigen(f); return; }
    $("#anmFehler").hidden = true;
    const btn = $("#anmSenden");
    const status = $("#anmStatus");
    const label = btn.textContent;
    const d = daten();
    sendet = true;
    const gesperrt = sperren(btn);
    btn.setAttribute("aria-disabled", "true");
    btn.classList.add("is-busy");
    btn.textContent = "Wird gespeichert …";
    if (status) status.textContent = "Wir speichern eure Angaben und schicken die Mail. Das dauert ein paar Sekunden, bitte Seite offen lassen.";
    const spaet = setTimeout(() => { if (status) status.textContent = "Dauert etwas länger als sonst. Bitte nicht nochmals klicken, wir sind dran."; }, 8000);
    let r;
    try {
      r = await S.senden(d, st.modus === "aendern" ? st.nummer : null);
    } catch (err) {
      r = { ok: false, grund: "fehler", text: String((err && err.message) || err) };
    } finally {
      clearTimeout(spaet);
      sendet = false;
      entsperren(gesperrt);
      btn.removeAttribute("aria-disabled");
      btn.classList.remove("is-busy");
      btn.textContent = label;
      if (status) status.textContent = "";
    }

    // Die Angaben liegen jetzt beim Server: Entwurf aus dem Browser löschen, damit sie
    // auf einem geteilten Gerät nicht für die nächste Person im Formular stehen.
    if (r && r.ok && r.bestaetigen) { entwurfLoeschen(); st.entwurfAus = true; zeigeFastGeschafft(d); return; }
    if (r && r.ok) {
      // Nur eine neue Anmeldung «besitzt» den Entwurf; eine Änderung lässt ihn stehen.
      if (st.modus === "neu") entwurfLoeschen();
      if (Array.isArray(r.warteliste)) d.warteliste = r.warteliste;
      zeigeBestaetigung(r.nummer, d, r.neu, r);
      belegungNeu();
      return;
    }
    if (r && r.grund === "mail-vorhanden") { zeigeMailVorhanden(d.kontakt.mail, r.simMail); return; }
    if (r && r.grund === "link-unterwegs") {
      fehlerZeigen([{ input: $("#kMail"), text: "An diese Adresse haben wir eben einen Link zum Bestätigen geschickt. Bestätigt mit diesem Link und ändert danach mit der Buchungsnummer, was nicht stimmt. Oder schickt in 10 Minuten nochmals ab, dann kommt ein neuer Link mit diesen Angaben." }],
        "Der Link ist schon unterwegs");
      return;
    }
    if (r && r.grund === "nicht-gefunden") {
      fehlerZeigen([{ input: $("#kMail"), text: "Diese Buchung haben wir nicht mehr gefunden. Öffnet sie bitte nochmals mit der Buchungsnummer." }]);
      return;
    }
    if (r && r.grund === "geschlossen") {
      fehlerZeigen([{ input: $("#kName"), text: "Die Anmeldung ist inzwischen geschlossen. Schreibt uns, vielleicht hat es trotzdem Platz." }]);
      return;
    }
    zeigeTechnischerFehler(d, r && r.text, r && r.grund === "keine-antwort", st.modus === "aendern");
  }

  // Während des Speicherns: alles ausser Knopf und Statuszeile sperren,
  // auch für Tastatur und Screenreader (inert statt nur CSS).
  function sperren(btn) {
    const formEl = $("#anmForm");
    const aktionen = btn.closest(".anm-aktionen") || btn;
    // Von der Aktionszeile bis über das Formular hinaus alle Geschwister sperren,
    // damit Knopf und Statuszeile (Live-Region) bedienbar und hörbar bleiben.
    const ziele = [];
    // Auch die Geschwister des Formulars (z. B. «Anmeldung ändern oder abmelden»).
    for (let n = aktionen; n && n !== formEl.parentElement; n = n.parentElement) {
      ziele.push(...[...n.parentElement.children].filter((c) => c !== n && !c.inert));
    }
    if (aktionen !== btn) ziele.push(...[...aktionen.querySelectorAll("button")].filter((b) => b !== btn && !b.inert));
    if (ziele.some((z) => z.contains(document.activeElement))) btn.focus({ preventScroll: true });
    ziele.forEach((z) => { z.inert = true; });
    formEl.classList.add("is-sendet");
    return { formEl, ziele };
  }
  function entsperren({ formEl, ziele }) {
    ziele.forEach((z) => { z.inert = false; });
    formEl.classList.remove("is-sendet");
  }

  async function belegungNeu() {
    try { const b = await S.belegung(); R.setBelegung(b.belegt); } catch (e) { /* nicht schlimm */ }
  }

  function fokusAuf(node) {
    node.setAttribute("tabindex", "-1");
    $("#anmeldung").scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth" });
    node.focus({ preventScroll: true });
  }

  // Testbetrieb: die Mail zeigen, die diese Aktion «verschickt» hat.
  // verdecken: Buchungsnummer nicht auf dem Bildschirm zeigen.
  function simMailVorschau(m, verdecken) {
    if (S.modus !== "simulation" || !m) return null;
    const weg = (t) => (verdecken ? t.replace(/R\d\d-[A-Z0-9]{6}/g, "R••-••••••") : t);
    return el("details", { class: "mailvorschau" },
      el("summary", { text: "Testbetrieb: Diese Mail würde verschickt" }),
      el("p", { class: "mailvorschau__kopf" }, el("strong", { text: "An: " }), m.an, el("br"), el("strong", { text: "Betreff: " }), weg(m.betreff)),
      el("pre", { text: weg(m.text) }),
      verdecken ? el("p", { class: "fine", text: "Die Buchungsnummer ist hier verdeckt, sie steht nur in der Mail. Ganz sichtbar in der Team-Ansicht." }) : null);
  }

  function zeigeBestaetigung(nummer, d, neu, r) {
    intro.hidden = true;
    linkZuruecksetzen();
    const nurWl = L.nurWarteliste(d);
    const h = el("h3", { class: "ok__titel", text: nurWl ? "Ihr steht auf der Warteliste." : neu ? "Ihr seid angemeldet." : "Gespeichert." });
    const box = el("div", { class: "ok" + (nurWl ? " is-wl" : "") },
      h,
      el("p", { class: "ok__nr" }, el("span", { text: "Eure Buchungsnummer" }), el("strong", { text: nummer })),
      r && r.mailFehler
        ? el("p", { class: "receipt__warn ok__warn", text: "Die Mail an euch konnte gerade nicht verschickt werden. Notiert euch die Buchungsnummer, wir melden uns." })
        : neu
          ? el("p", {}, `Wir schicken sie euch in den nächsten Minuten an ${d.kontakt.mail}. Mit Buchungsnummer und Mailadresse könnt ihr die Anmeldung später ändern oder abmelden.`)
          : el("p", {}, `Wir schicken euch die geänderten Angaben in den nächsten Minuten an ${d.kontakt.mail}.`),
      personenListe(d.personen),
      L.wartelisteText(d) ? el("p", { class: "receipt__warn ok__warn", text: L.wartelisteText(d) }) : null,
      el("div", { class: "ok__aktionen" },
        el("button", { type: "button", class: "btn btn--quiet", text: "Ändern oder abmelden", onclick: () => ladenUndAendern(nummer, d.kontakt.mail) })),
      simMailVorschau(r && r.simMail));
    bereich().replaceChildren(box);
    st.modus = "neu"; st.nummer = null; st.original = null; st.beruehrt = false; st.personenBeruehrt = false;
    st.letzte = { nummer, mail: d.kontakt.mail };
    fokusAuf(h);
  }

  function personenListe(personen) {
    return el("ul", { class: "ok__liste" }, personen.map((p) => {
      const e = L.einteilung(p);
      const gruppe = e ? (e.hinweis ? `${e.titel}, ${e.hinweis}` : e.titel) : "?";
      return el("li", {}, el("strong", { text: `${p.vorname} ${p.nachname}`.trim() }), ` (${gruppe}), ${L.naechteText(p)}${p.bettwaesche ? ", Bettwäsche" : ""}`);
    }));
  }

  // Neu angemeldet: Die Mail mit dem Link ist unterwegs. Die Angaben bleiben nur
  // im offenen Formular (nicht im Browser-Speicher), falls die Mail falsch war.
  function zeigeFastGeschafft(d) {
    intro.hidden = true;
    const h = el("h3", { class: "ok__titel", text: "Fast geschafft: Bitte bestätigt eure Anmeldung." });
    const box = el("div", { class: "ok" },
      h,
      el("p", {}, `Wir haben euch eine Mail an ${d.kontakt.mail} geschickt. Klickt auf den Link darin. Erst dann ist eure Anmeldung fest, und ihr bekommt die Buchungsnummer.`),
      el("p", { class: "fine", text: "Keine Mail da? Schaut im Spam-Ordner nach. Der Link gilt 7 Tage. Falsche Mailadresse? Korrigiert sie und schickt nochmals ab. Stimmt sonst etwas nicht, bestätigt trotzdem und ändert es danach mit der Buchungsnummer." }),
      el("div", { class: "ok__aktionen" },
        el("button", { type: "button", class: "btn btn--quiet", text: "Mailadresse korrigieren", onclick: () => zeigeFormular(() => fokusAuf($("#kMail"))) })));
    bereich().replaceChildren(box);
    fokusAuf(h);
  }

  // Link aus der Mail: erst die Angaben zeigen, bestätigt wird mit dem Knopf.
  // (Manche Mailprogramme öffnen Links vorab; die sollen nichts bestätigen.)
  async function zeigeBestaetigen(token) {
    intro.hidden = true;
    const h = el("h3", { text: "Wir laden eure Anmeldung …" });
    bereich().replaceChildren(el("div", { class: "anm-box", "aria-busy": "true" }, h));
    fokusAuf(h);
    let r;
    try { r = await S.bestaetigen(token, true); } catch (err) { r = { ok: false, grund: "fehler" }; }
    if (r && r.ok && r.offen) {
      const a = r.anmeldung;
      const t = el("h3", { class: "ok__titel", text: "Stimmen die Angaben?" });
      const knopf = el("button", { type: "button", class: "btn btn--primary", text: "Anmeldung bestätigen" });
      const box = el("div", { class: "ok" }, t,
        el("p", {}, `Anmeldung von ${a.kontakt.name} (${a.kontakt.mail}):`),
        personenListe(a.personen || []),
        a.essen ? el("p", {}, `Essen: ${a.essen}`) : null,
        a.bemerkung ? el("p", {}, `Bemerkung: ${a.bemerkung}`) : null,
        el("div", { class: "ok__aktionen" }, knopf),
        el("p", { class: "fine", text: "Erst mit dem Klick ist die Anmeldung fest. Stimmt etwas nicht? Bestätigt trotzdem und ändert es danach mit der Buchungsnummer aus der nächsten Mail. Habt ihr euch gar nicht angemeldet? Dann nicht bestätigen, die Anmeldung verfällt nach 7 Tagen von selbst." }));
      knopf.addEventListener("click", async () => {
        knopf.disabled = true; knopf.textContent = "Wird bestätigt …"; box.setAttribute("aria-busy", "true");
        let r2;
        try { r2 = await S.bestaetigen(token); } catch (err) { r2 = { ok: false, grund: "fehler" }; }
        bestaetigt(token, r2);
      });
      bereich().replaceChildren(box);
      fokusAuf(t);
      return;
    }
    bestaetigt(token, r);
  }

  function bestaetigt(token, r) {
    if (r && r.ok && r.anmeldung) {
      entwurfLoeschen();
      zeigeBestaetigung(r.nummer, r.anmeldung, true, r);
      belegungNeu();
      return;
    }
    if (r && r.grund === "mail-vorhanden") { linkZuruecksetzen(); zeigeMailVorhanden(r.mail || ""); return; }
    if (r && r.grund === "geschlossen") { linkZuruecksetzen(); zeigeGeschlossen(); return; }
    if (r && r.grund === "link-ungueltig") {
      linkZuruecksetzen();
      const t = el("h3", { text: "Dieser Link gilt nicht mehr." });
      bereich().replaceChildren(el("div", { class: "anm-box" }, t,
        el("p", { text: "Ein Link zum Bestätigen gilt 7 Tage und nur einmal. Nach einer neuen Anmeldung gilt nur noch der neuste. Ist eure Anmeldung schon bestätigt, habt ihr eine Mail mit der Buchungsnummer bekommen." }),
        el("div", { class: "ok__aktionen" },
          el("button", { type: "button", class: "btn btn--primary", text: "Nochmals anmelden", onclick: () => { if (!entwurfLaden()) st.personen = startPersonen(); zeigeFormular(); } }),
          el("button", { type: "button", class: "linkbtn", text: "Anmeldung ändern oder abmelden", onclick: () => zeigeSuche("") }))));
      fokusAuf(t);
      return;
    }
    const t = el("h3", { text: "Das hat gerade nicht geklappt." });
    bereich().replaceChildren(el("div", { class: "anm-box" }, t,
      el("p", { text: "Eure Anmeldung ist noch nicht bestätigt. Versucht es in einer Minute nochmals." }),
      el("div", { class: "ok__aktionen" },
        el("button", { type: "button", class: "btn btn--primary", text: "Nochmals versuchen", onclick: () => zeigeBestaetigen(token) }))));
    fokusAuf(t);
  }

  function zeigeMailVorhanden(mail, simMail) {
    intro.hidden = true;
    const m = L.normMail(mail);
    const h = el("h3", { text: "Mit dieser Mailadresse gibt es schon eine Anmeldung." });
    const box = el("div", { class: "anm-box" }, h,
      el("p", {}, `Wir schicken euch die Buchungsnummer nochmals an ${m} (höchstens eine solche Mail alle 10 Minuten). Damit könnt ihr die bestehende Anmeldung ansehen und ändern, auch Personen dazunehmen.`),
      el("div", { class: "ok__aktionen" },
        el("button", { type: "button", class: "btn btn--primary", text: "Buchungsnummer eingeben", onclick: () => zeigeSuche("", m) }),
        el("button", { type: "button", class: "linkbtn", text: "Andere Mailadresse verwenden", onclick: () => { st.kontakt.mail = ""; zeigeFormular(() => $("#kMail").focus()); } })),
      simMailVorschau(simMail, true));
    bereich().replaceChildren(box);
    fokusAuf(h);
  }

  function zeigeTechnischerFehler(d, text, keineAntwort, aenderung) {
    const to = (C.kontakte || []).map((k) => k.mail).filter(Boolean).join(",");
    const body = `Hallo zusammen\n\nDas Anmeldeformular hat nicht funktioniert (${text || "Fehler"}). Hier unsere Angaben:\n\n` +
      `${d.kontakt.name}, ${d.kontakt.mail}${d.kontakt.telefon ? ", " + d.kontakt.telefon : ""}\n\n` +
      d.personen.map((p) => `- ${p.vorname} ${p.nachname}, ${(L.einteilung(p) || {}).text || "Alter fehlt"}, ${L.zeitraum(p)}${p.bettwaesche ? ", Bettwäsche" : ""}`).join("\n") +
      (d.essen ? `\n\nEssen: ${d.essen}` : "") + (d.bemerkung ? `\n\n${d.bemerkung}` : "") + "\n\nLiebe Grüsse\n";
    const box = $("#anmFehler");
    if (!box) { zeigeSuche(""); return; }
    box.replaceChildren(
      el("h3", { id: "anmFehlerH", text: keineAntwort ? "Wir haben keine Antwort bekommen." : "Das hat gerade nicht geklappt." }),
      keineAntwort
        ? el("p", {}, aenderung
          ? "Vielleicht sind die Änderungen trotzdem gespeichert. Schaut in den nächsten Minuten in euer Postfach: Kommt eine Mail mit den neuen Angaben, ist alles gut. Kommt keine, versucht es nochmals oder schickt uns die Angaben per Mail:"
          : "Vielleicht ist die Anmeldung trotzdem angekommen. Schaut in den nächsten Minuten in euer Postfach: Kommt eine Mail mit einem Link zum Bestätigen, klickt darauf, dann ist alles gut. Kommt keine, versucht es nochmals oder schickt uns die Angaben per Mail:")
        : el("p", {}, "Eure Angaben sind noch da. Versucht es in einer Minute nochmals, oder schickt sie uns per Mail:"),
      el("a", { class: "btn btn--quiet", href: `mailto:${to}?subject=${encodeURIComponent("Anmeldung " + C.titel)}&body=${encodeURIComponent(body)}`, text: "Angaben per Mail schicken" }));
    box.hidden = false;
    box.focus();
  }

  /* ---------- Bestehende Anmeldung finden ---------- */

  function fehlerAn(msg, inputs, text) {
    msg.textContent = text; msg.hidden = false;
    inputs.forEach((i) => { i.setAttribute("aria-invalid", "true"); i.setAttribute("aria-describedby", msg.id); });
  }
  function fehlerWeg(msg, inputs) {
    msg.hidden = true;
    inputs.forEach((i) => { i.removeAttribute("aria-invalid"); i.removeAttribute("aria-describedby"); });
  }

  function zeigeSuche(nummer, mail) {
    if (sendet) return;
    intro.hidden = true;
    const h = el("h3", { text: "Anmeldung ändern" });
    const nr = el("input", { id: "sNr", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", value: nummer || "", placeholder: `R${String(L.JAHR).slice(-2)}-XXXXXX`, maxlength: "14" });
    const ml = el("input", { id: "sMail", type: "email", autocomplete: "email", inputmode: "email", value: mail || "", maxlength: "120" });
    const msg = el("p", { class: "fld__err", id: "sMsg", role: "alert", hidden: true });
    const form = el("form", { class: "anm-box suche", novalidate: true },
      h,
      el("p", { text: "Mit der Buchungsnummer aus eurer Mail und der Mailadresse, mit der ihr euch angemeldet habt." }),
      el("div", { class: "fld-row" }, feld("Buchungsnummer", nr), feld("E-Mail", ml)),
      msg,
      el("div", { class: "ok__aktionen" },
        el("button", { type: "submit", class: "btn btn--primary", id: "sLaden", text: "Anmeldung öffnen" }),
        el("button", { type: "button", class: "linkbtn", text: "Buchungsnummer vergessen?", onclick: () => zeigeVergessen(ml.value) })),
      el("p", { class: "anm-links" },
        el("button", { type: "button", class: "linkbtn", text: R.anmeldungZu ? "Zurück" : "Zurück zur neuen Anmeldung", onclick: zurueckZumFormular })));
    form.addEventListener("input", () => fehlerWeg(msg, [nr, ml]));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      fehlerWeg(msg, [nr, ml]);
      if (!nr.value.trim() || !L.mailOk(ml.value)) {
        const welche = [!nr.value.trim() ? nr : null, !L.mailOk(ml.value) ? ml : null].filter(Boolean);
        fehlerAn(msg, welche, "Bitte Buchungsnummer und Mailadresse eingeben.");
        welche[0].focus();
        return;
      }
      await ladenUndAendern(nr.value, ml.value, msg, [nr, ml]);
    });
    bereich().replaceChildren(form);
    fokusAuf(h);
    if (nummer && !mail) setTimeout(() => ml.focus(), 50);
  }

  async function ladenUndAendern(nummer, mail, msg, inputs) {
    const btn = $("#sLaden");
    if (btn) { btn.setAttribute("aria-disabled", "true"); btn.textContent = "Wird gesucht …"; }
    const r = await S.laden(nummer, mail);
    if (btn) { btn.removeAttribute("aria-disabled"); btn.textContent = "Anmeldung öffnen"; }
    if (!r || !r.ok) {
      const text = r && r.grund === "fehler"
        ? "Die Anmeldungen sind gerade nicht erreichbar. Versucht es bitte später nochmals."
        : r && r.grund === "zu-viele-versuche"
          ? "Zu viele Versuche. Bitte in einer Stunde nochmals, oder lasst euch die Nummer schicken."
          : "Buchungsnummer und Mailadresse passen nicht zusammen. Prüft beide, oder lasst euch die Nummer nochmals schicken.";
      if (msg) fehlerAn(msg, inputs || [], text); else zeigeSuche(nummer, mail);
      return;
    }
    const a = r.anmeldung;
    st.modus = "aendern";
    st.nummer = a.nummer;
    st.original = a;
    st.kontakt = { name: a.kontakt.name || "", mail: a.kontakt.mail || "", telefon: a.kontakt.telefon || "" };
    st.personen = (a.personen || []).map((p) => ({ ...leerePerson(), ...p, id: ++uid, naechte: L.naechteVon(p) }));
    st.essen = a.essen || ""; st.bemerkung = a.bemerkung || "";
    st.beruehrt = true; st.personenBeruehrt = true;
    zeigeFormular(() => fokusAuf($(".anm-edit") || $("#anmForm")));
    st.snapshot = JSON.stringify(daten());
  }

  function zeigeVergessen(mail) {
    const h = el("h3", { text: "Buchungsnummer vergessen?" });
    const ml = el("input", { id: "vMail", type: "email", autocomplete: "email", inputmode: "email", value: mail || "", maxlength: "120" });
    const msg = el("p", { class: "fld__err", id: "vMsg", role: "alert", hidden: true });
    const form = el("form", { class: "anm-box suche", novalidate: true }, h,
      el("p", { text: "Gebt die Mailadresse ein, mit der ihr euch angemeldet habt. Wir schicken die Buchungsnummer dorthin." }),
      feld("E-Mail", ml), msg,
      el("div", { class: "ok__aktionen" },
        el("button", { type: "submit", class: "btn btn--primary", text: "Nummer schicken" }),
        el("button", { type: "button", class: "linkbtn", text: "Zurück", onclick: () => zeigeSuche("", ml.value) })));
    form.addEventListener("input", () => fehlerWeg(msg, [ml]));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!L.mailOk(ml.value)) { fehlerAn(msg, [ml], "Bitte eine gültige Mailadresse eingeben."); ml.focus(); return; }
      const r = await S.nummerSenden(ml.value);
      if (!r || !r.ok) { fehlerAn(msg, [ml], "Das hat gerade nicht geklappt. Versucht es bitte später nochmals."); return; }
      const h2 = el("h3", { text: "Schaut in euer Postfach." });
      bereich().replaceChildren(el("div", { class: "anm-box" }, h2,
        el("p", {}, `Gibt es zu ${L.normMail(ml.value)} eine Anmeldung, ist die Buchungsnummer jetzt unterwegs. Kommt nichts an, schaut im Spam-Ordner nach oder schreibt uns.`),
        el("div", { class: "ok__aktionen" },
          el("button", { type: "button", class: "btn btn--primary", text: "Buchungsnummer eingeben", onclick: () => zeigeSuche("", L.normMail(ml.value)) })),
        simMailVorschau(r.simMail, true)));
      fokusAuf(h2);
    });
    bereich().replaceChildren(form);
    fokusAuf(h);
  }

  /* ---------- Abmelden ---------- */

  function abmeldenFragen() {
    if (sendet) return;
    const d = el("dialog", { class: "frage", "aria-labelledby": "frageH" },
      el("h3", { id: "frageH", text: "Ganze Anmeldung abmelden?" }),
      el("p", {}, `Damit meldet ihr alle ${st.original.personen.length} Personen der Buchung ${st.nummer} ab. Wollt ihr nur einzelne Personen oder Nächte streichen, ändert sie im Formular.`),
      el("div", { class: "ok__aktionen" },
        el("button", { type: "button", class: "btn btn--quiet", text: "Nein, zurück", onclick: () => d.close() }),
        el("button", { type: "button", class: "btn btn--danger", text: "Ja, abmelden", onclick: async () => {
          d.close();
          const r = await S.stornieren(st.nummer, st.kontakt.mail);
          if (!r || !r.ok) { zeigeTechnischerFehler(daten(), r && (r.text || r.grund)); return; }
          await belegungNeu();
          intro.hidden = true;
          linkZuruecksetzen();
          const nummer = st.nummer;
          st.modus = "neu"; st.nummer = null; st.original = null;
          const h = el("h3", { text: "Ihr seid abgemeldet." });
          bereich().replaceChildren(el("div", { class: "anm-box" }, h,
            el("p", {}, `Die Buchung ${nummer} ist abgemeldet, die Plätze sind wieder frei. Ihr bekommt eine Bestätigung per Mail.`),
            R.anmeldungZu ? null : el("div", { class: "ok__aktionen" },
              el("button", { type: "button", class: "btn btn--quiet", text: "Neu anmelden", onclick: zurueckZumFormular })),
            simMailVorschau(r.simMail)));
          fokusAuf(h);
        } })));
    d.addEventListener("close", () => d.remove());
    document.body.append(d);
    d.showModal();
  }

  function abbrechen() {
    if (sendet) return;
    if (st.snapshot && JSON.stringify(daten()) !== st.snapshot && !confirm("Eure Änderungen sind noch nicht gespeichert. Verwerfen?")) return;
    zurueckZumFormular();
  }

  function zurueckZumFormular() {
    if (sendet) return;
    st.modus = "neu"; st.nummer = null; st.original = null; st.snapshot = null; st.entwurfAus = false;
    st.kontakt = { name: "", mail: "", telefon: "" };
    st.essen = ""; st.bemerkung = ""; st.beruehrt = false; st.personenBeruehrt = false;
    linkZuruecksetzen();
    if (R.anmeldungZu) { zeigeGeschlossen(); fokusAuf($("#anmeldung-h")); return; }
    if (!entwurfLaden()) st.personen = startPersonen();
    zeigeFormular(() => fokusAuf($("#anmeldung-h")));
  }

  // Belegung ändert sich (geladen oder nach dem Absenden): neu rechnen.
  const setB = R.setBelegung;
  R.setBelegung = (l) => { setB(l); zusammenfassung(true); };

  aufbauen();
})();
