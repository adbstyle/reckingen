(function () {
  "use strict";

  const C = window.LAGER;
  // config.js fehlt oder hat einen Tippfehler: Dann bleibt der Notfall-Hinweis
  // aus index.html stehen, statt dass die Seite still nicht funktioniert.
  if (!C || typeof C !== "object") {
    console.error("config.js konnte nicht gelesen werden (Tippfehler?). Prüfen mit: node --check config.js");
    return;
  }
  C.kontakte = Array.isArray(C.kontakte) ? C.kontakte : [];
  C.kosten = C.kosten || {};
  C.kosten.logis = C.kosten.logis || { min: 19, max: 22 };
  C.kosten.punktpreis = C.kosten.punktpreis || { min: 19, max: 24 };
  if (C.kosten.nebenkosten == null) C.kosten.nebenkosten = 0;
  if (C.kosten.bettwaesche == null) C.kosten.bettwaesche = 0;
  const F = window.FOTOS || {};
  const $ = (sel) => document.querySelector(sel);

  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* ---------- Fotos ---------- */

  // Bilder erst laden, wenn sie in die Nähe des Bildschirms kommen.
  // (Eigenes Nachladen, weil loading="lazy" bei per Skript erzeugten
  // Bildern nicht in allen Browsern zuverlässig wartet.)
  const lazyIO = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          aktivieren(e.target);
          lazyIO.unobserve(e.target);
        });
      }, { rootMargin: "600px 0px" })
    : null;

  function aktivieren(pic) {
    pic.querySelectorAll("source").forEach((s) => { s.srcset = s.dataset.srcset; });
    const img = pic.querySelector("img");
    img.src = img.dataset.src;
  }

  // Baut <picture> mit AVIF, WebP und JPG-Rückfall aus fotos/fotos.js.
  function picture(name, sizes, alt, eager) {
    const f = F[name];
    if (!f) return null;
    const pic = el("picture");
    const set = (ext) => f.s.map((w) => `fotos/${name}-${w}.${ext} ${w}w`).join(", ");
    ["avif", "webp"].forEach((ext) => {
      const s = el("source");
      s.type = `image/${ext}`;
      s.sizes = sizes;
      s.dataset.srcset = set(ext);
      pic.appendChild(s);
    });
    const img = el("img");
    img.decoding = "async";
    img.width = f.w;
    img.height = f.h;
    img.alt = alt || "";
    img.style.backgroundColor = f.c;
    img.dataset.src = `fotos/${name}-960.jpg`;
    pic.appendChild(img);
    if (eager || !lazyIO) aktivieren(pic);
    else lazyIO.observe(pic);
    return pic;
  }

  /* ---------- Datum, Titel, Anmeldeschluss ---------- */

  const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli",
    "August", "September", "Oktober", "November", "Dezember"];
  const TAGE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const TAGE_LANG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  const parse = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  const iso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const lang = (d) => `${d.getDate()}. ${MONATE[d.getMonth()]} ${d.getFullYear()}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

  let VON = parse(String(C.von || ""));
  let BIS = parse(String(C.bis || ""));
  if (!(VON < BIS)) {
    console.error("config.js: von/bis fehlen oder sind falsch (Format JJJJ-MM-TT). Nehme 7 Nächte an.");
    VON = isNaN(VON) ? new Date(C.jahr || new Date().getFullYear(), 6, 24) : VON;
    BIS = addDays(VON, 7);
  }
  const N = Math.max(1, Math.round((BIS - VON) / 864e5)); // Anzahl Nächte
  const tag = (i) => addDays(VON, i);

  function datumText() {
    if (VON.getMonth() === BIS.getMonth() && VON.getFullYear() === BIS.getFullYear()) {
      return `${VON.getDate()}. bis ${lang(BIS)}`;
    }
    if (VON.getFullYear() === BIS.getFullYear()) {
      return `${VON.getDate()}. ${MONATE[VON.getMonth()]} bis ${lang(BIS)}`;
    }
    return `${lang(VON)} bis ${lang(BIS)}`;
  }

  $("#datum").textContent = datumText();
  $("#provisorisch").hidden = !C.provisorisch;
  $("#titel").textContent = C.titel;

  let anmeldungZu = false;
  if (C.anmeldeschluss) {
    const schluss = parse(C.anmeldeschluss);
    const heute = new Date(); heute.setHours(0, 0, 0, 0);
    anmeldungZu = heute > schluss;
    const d = $("#deadline");
    d.hidden = false;
    d.textContent = anmeldungZu
      ? `Anmeldeschluss war der ${lang(schluss)}. Vielleicht hat es trotzdem noch Platz.`
      : `Anmeldeschluss ist der ${lang(schluss)}.`;
  }

  /* ---------- Belegung pro Nacht ---------- */

  // Startet mit den Zahlen aus config.js und wird ersetzt, sobald die
  // Belegung aus den Anmeldungen geladen ist (siehe ladeBelegung unten).
  const PLAETZE = Math.max(1, Math.round(Number(C.plaetze)) || 45);
  const belegtListe = Array.isArray(C.belegtProNacht) ? C.belegtProNacht : [];
  if (belegtListe.length !== N) {
    console.warn(`config.js: belegtProNacht hat ${belegtListe.length} Zahlen, es sind aber ${N} Nächte ` +
      `(${C.von} bis ${C.bis}). Nach einer Datumsänderung die Zahlen neu eintragen.`);
  }
  // belegtRoh: echte Zahl (kann über den Plätzen liegen, Warteliste),
  // belegt: für die Balken auf die Plätze begrenzt.
  let belegt = [], belegtRoh = [], frei = [], ausgebucht = false, geladen = false;
  function setBelegt(liste) {
    belegtRoh = Array.from({ length: N }, (_, i) => Math.max(0, Math.round(Number(liste[i])) || 0));
    belegt = Array.from({ length: N }, (_, i) => {
      const v = Math.round(Number(liste[i])) || 0;
      return Math.min(Math.max(0, v), PLAETZE);
    });
    frei = belegt.map((b) => PLAETZE - b);
    ausgebucht = frei.length > 0 && frei.every((f) => f === 0);
  }
  setBelegt(belegtListe);

  $("#plaetzeText").textContent = PLAETZE;

  function heroBeds() {
    if (!geladen) { $("#heroBeds").textContent = ""; return; }
    const minFrei = Math.min(...frei);
    $("#heroBeds").textContent =
      ausgebucht ? "Ausgebucht. Tragt euch auf die Warteliste ein."
      : minFrei === 0 ? "Einzelne Nächte sind schon voll, andere haben noch Platz."
      : minFrei <= 10 ? "In einzelnen Nächten wird es knapp."
      : "Es hat noch Platz in allen Nächten.";
  }

  function drawNights() {
    const list = $("#nights");
    list.innerHTML = "";
    for (let i = 0; i < N; i++) {
      const a = tag(i), b = tag(i + 1);
      const li = el("li", "night" + (!geladen ? " is-loading" : frei[i] === 0 ? " is-full" : frei[i] <= 10 ? " is-tight" : ""));
      const label = el("span", "night__day");
      label.textContent = `${TAGE[a.getDay()]} ${a.getDate()}./${b.getDate()}.`;
      label.title = `Nacht von ${TAGE_LANG[a.getDay()]} auf ${TAGE_LANG[b.getDay()]}`;
      const bar = el("span", "night__bar");
      bar.setAttribute("aria-hidden", "true");
      const fill = el("span", "night__fill");
      fill.style.width = geladen ? `${(belegt[i] / PLAETZE) * 100}%` : "0%";
      bar.appendChild(fill);
      const out = el("span", "night__free",
        !geladen ? "…" : frei[i] === 0 ? "voll" : `${frei[i]} frei`);
      const sr = el("span", "sr-only",
        ` Nacht von ${TAGE_LANG[a.getDay()]}, ${a.getDate()}. ${MONATE[a.getMonth()]}, auf ${TAGE_LANG[b.getDay()]}, ${b.getDate()}. ${MONATE[b.getMonth()]}: ` +
        (geladen ? `${frei[i]} von ${PLAETZE} Plätzen frei.` : "wird geladen."));
      li.append(label, bar, out, sr);
      label.setAttribute("aria-hidden", "true");
      out.setAttribute("aria-hidden", "true");
      list.appendChild(li);
    }
  }
  heroBeds();
  drawNights();

  function focusForm() {
    $("#anmeldung").scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth" });
    $("#anmeldung-h").focus({ preventScroll: true });
  }

  function texteNachBelegung() {
    if (anmeldungZu) return;
    $("#heroAnmelden").textContent = ausgebucht ? "Auf die Warteliste" : "Anmelden";
  }

  if (anmeldungZu) {
    $("#heroAnmelden").textContent = "Kontakt";
    $("#heroAnmelden").href = "#kontakt";
  }
  texteNachBelegung();

  // Schnittstelle fürs Formular.
  window.RECK = {
    N, PLAETZE, anmeldungZu,
    get belegt() { return belegt.slice(); },
    get belegtRoh() { return belegtRoh.slice(); },
    get frei() { return frei.slice(); },
    get ausgebucht() { return ausgebucht; },
    get geladen() { return geladen; },
    focusForm,
    // Neue Belegung (nach dem Laden oder nach einer Anmeldung) überall zeigen.
    setBelegung(liste) {
      geladen = true;
      setBelegt(liste);
      heroBeds();
      drawNights();
      texteNachBelegung();
    },
  };

  // Belegung aus den Anmeldungen holen (Google Sheet oder Simulation).
  if (window.LAGERLOGIK) {
    window.LAGERLOGIK.speicher.belegung().then((r) => {
      window.RECK.setBelegung(r.belegt);
      const hinweis = $("#belegungStand");
      if (hinweis) hinweis.textContent = r.live
        ? "Die Zahlen kommen direkt aus den Anmeldungen."
        : "Die Zahlen konnten gerade nicht geladen werden und sind vielleicht nicht aktuell.";
    });
  } else {
    window.RECK.setBelegung(belegtListe);
  }

  // Seite läuft: Notfall-Hinweis aus index.html entfernen.
  document.querySelectorAll("[data-notfall]").forEach((n) => n.remove());

  /* ---------- Bilder auf der Seite ---------- */

  const lightboxSets = {};

  function zoomButton(item, setName, index, sizes) {
    const pic = picture(item.foto, sizes, item.text);
    if (!pic) return null;
    const b = el("button", "zoom");
    b.type = "button";
    b.setAttribute("aria-label", `${item.text}, gross anzeigen`);
    b.appendChild(pic);
    b.addEventListener("click", () => openLightbox(setName, index, b));
    return b;
  }

  // Eindrücke
  (function () {
    const box = $("#mosaic");
    const items = (C.eindruecke || []).filter((f) => F[f.foto]);
    lightboxSets.eindruecke = items;
    items.forEach((item, i) => {
      const big = i === 0;
      const wide = F[item.foto].w / F[item.foto].h > 2.2;
      const doppelt = i === 5 || i === 6; // auf breiten Bildschirmen zwei Spalten breit
      const sizes = big ? "(min-width: 74.5rem) 36rem, (min-width: 46rem) calc(50vw - 1.75rem), calc(100vw - 2.5rem)"
        : wide ? "(min-width: 74.5rem) 72rem, calc(100vw - 2.5rem)"
        : doppelt ? "(min-width: 74.5rem) 36rem, (min-width: 46rem) calc(50vw - 1.75rem), calc(50vw - 1.5rem)"
        : "(min-width: 74.5rem) 18rem, (min-width: 46rem) calc(25vw - 1rem), calc(50vw - 1.5rem)";
      const b = zoomButton(item, "eindruecke", i, sizes);
      if (!b) return;
      b.classList.add("mosaic__item");
      if (big) b.classList.add("is-big");
      if (wide) b.classList.add("is-wide");
      else if (doppelt) b.classList.add("is-double");
      box.appendChild(b);
    });
    if (!items.length) $("#eindruecke").hidden = true;
  })();

  // Aktivitäten
  (function () {
    const list = $("#doings");
    const ohneFoto = (C.aktivitaeten || []).filter((a) => !a.foto || !F[a.foto]);
    if (ohneFoto.length) {
      const p = el("p", "doings__more");
      p.appendChild(el("strong", "", "Ausserdem: "));
      p.append(ohneFoto.map((a) => a.text ? `${a.titel} (${a.text.replace(/\.$/, "")})` : a.titel).join(", ") + ".");
      list.after(p);
    }
    (C.aktivitaeten || []).filter((a) => a.foto && F[a.foto]).forEach((a) => {
      const li = el("li", "doing");
      const pic = picture(a.foto, "(min-width: 74.5rem) 17rem, (min-width: 62.25rem) calc((100vw - 6.25rem) / 4), (min-width: 47rem) calc((100vw - 5rem) / 3), (min-width: 22.5rem) calc((100vw - 3.5rem) / 2), calc(100vw - 2.5rem)", "");
      if (pic) { pic.classList.add("doing__pic"); li.appendChild(pic); }
      li.appendChild(el("h3", "doing__title", a.titel));
      if (a.text) li.appendChild(el("p", "doing__text", a.text));
      list.appendChild(li);
    });
  })();

  // Lagerhaus
  (function () {
    const g = $("#gallery");
    const items = (C.hausFotos || []).filter((f) => F[f.foto]);
    lightboxSets.haus = items;
    items.forEach((item, i) => {
      const sizes = i === 0
        ? "(min-width: 74.5rem) 38.5rem, (min-width: 60rem) calc((100vw - 4.5rem) * 0.55), calc(100vw - 2.5rem)"
        : "(min-width: 74.5rem) 12.5rem, (min-width: 60rem) calc((100vw - 4.5rem) * 0.18), calc((100vw - 3.5rem) / 3)";
      const b = zoomButton(item, "haus", i, sizes);
      if (!b) return;
      b.classList.add("gallery__item");
      if (i === 0) b.classList.add("is-big");
      g.appendChild(b);
    });
  })();

  /* ---------- Lightbox ---------- */

  const lb = $("#lightbox");
  let lbSet = [], lbIndex = 0, lbOpener = null;

  function showLightbox() {
    const item = lbSet[lbIndex];
    const holder = $("#lbPicture");
    const pic = picture(item.foto, "min(94vw, 1600px)", "", true);
    holder.replaceWith(pic);
    pic.id = "lbPicture";
    $("#lbCaption").textContent = `${item.text} (${lbIndex + 1} von ${lbSet.length})`;
    const many = lbSet.length > 1;
    $("#lbPrev").hidden = !many;
    $("#lbNext").hidden = !many;
  }

  function openLightbox(setName, index, opener) {
    lbSet = lightboxSets[setName];
    lbIndex = index;
    lbOpener = opener || document.activeElement;
    showLightbox();
    if (typeof lb.showModal === "function") lb.showModal();
    else lb.setAttribute("open", "");
    $("#lbClose").focus();
  }

  function step(d) {
    lbIndex = (lbIndex + d + lbSet.length) % lbSet.length;
    showLightbox();
  }

  function closeLightbox() {
    if (lb.open && typeof lb.close === "function") lb.close();
    else lb.removeAttribute("open");
  }

  lb.addEventListener("close", () => { if (lbOpener) lbOpener.focus(); });
  $("#lbClose").addEventListener("click", closeLightbox);
  $("#lbPrev").addEventListener("click", () => step(-1));
  $("#lbNext").addEventListener("click", () => step(1));
  lb.addEventListener("click", (e) => { if (e.target === lb) closeLightbox(); });
  lb.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") step(-1);
    if (e.key === "ArrowRight") step(1);
  });
  let touchX = null;
  lb.addEventListener("touchstart", (e) => {
    touchX = e.touches.length === 1 ? e.touches[0].clientX : null;
  }, { passive: true });
  lb.addEventListener("touchend", (e) => {
    if (touchX == null || e.touches.length > 0) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
    touchX = null;
  });

  /* ---------- Kontakte ---------- */

  // Logos: Signal und WhatsApp von Simple Icons (CC0), Mail von Lucide (ISC).
  // Inline, damit keine fremden Server angefragt werden.
  const ICONS = {
    Signal: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 0q-.934 0-1.83.139l.17 1.111a11 11 0 0 1 3.32 0l.172-1.111A12 12 0 0 0 12 0M9.152.34A12 12 0 0 0 5.77 1.742l.584.961a10.8 10.8 0 0 1 3.066-1.27zm5.696 0-.268 1.094a10.8 10.8 0 0 1 3.066 1.27l.584-.962A12 12 0 0 0 14.848.34M12 2.25a9.75 9.75 0 0 0-8.539 14.459c.074.134.1.292.064.441l-1.013 4.338 4.338-1.013a.62.62 0 0 1 .441.064A9.7 9.7 0 0 0 12 21.75c5.385 0 9.75-4.365 9.75-9.75S17.385 2.25 12 2.25m-7.092.068a12 12 0 0 0-2.59 2.59l.909.664a11 11 0 0 1 2.345-2.345zm14.184 0-.664.909a11 11 0 0 1 2.345 2.345l.909-.664a12 12 0 0 0-2.59-2.59M1.742 5.77A12 12 0 0 0 .34 9.152l1.094.268a10.8 10.8 0 0 1 1.269-3.066zm20.516 0-.961.584a10.8 10.8 0 0 1 1.27 3.066l1.093-.268a12 12 0 0 0-1.402-3.383M.138 10.168A12 12 0 0 0 0 12q0 .934.139 1.83l1.111-.17A11 11 0 0 1 1.125 12q0-.848.125-1.66zm23.723.002-1.111.17q.125.812.125 1.66c0 .848-.042 1.12-.125 1.66l1.111.172a12.1 12.1 0 0 0 0-3.662M1.434 14.58l-1.094.268a12 12 0 0 0 .96 2.591l-.265 1.14 1.096.255.36-1.539-.188-.365a10.8 10.8 0 0 1-.87-2.35m21.133 0a10.8 10.8 0 0 1-1.27 3.067l.962.584a12 12 0 0 0 1.402-3.383zm-1.793 3.848a11 11 0 0 1-2.345 2.345l.664.909a12 12 0 0 0 2.59-2.59zm-19.959 1.1L.357 21.48a1.8 1.8 0 0 0 2.162 2.161l1.954-.455-.256-1.095-1.953.455a.675.675 0 0 1-.81-.81l.454-1.954zm16.832 1.769a10.8 10.8 0 0 1-3.066 1.27l.268 1.093a12 12 0 0 0 3.382-1.402zm-10.94.213-1.54.36.256 1.095 1.139-.266c.814.415 1.683.74 2.591.961l.268-1.094a10.8 10.8 0 0 1-2.35-.869zm3.634 1.24-.172 1.111a12.1 12.1 0 0 0 3.662 0l-.17-1.111q-.812.125-1.66.125a11 11 0 0 1-1.66-.125"/></svg>',
    WhatsApp: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>',
    Mail: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>',
  };

  const contacts = $("#contacts");
  C.kontakte.forEach((k) => {
    const nr = String(k.telefon || "").replace(/[^\d+]/g, "");
    const wrap = el("div", "contact");
    wrap.appendChild(el("h3", "", k.name));
    const links = el("div", "contact__links");
    const ziele = [];
    if (nr) {
      ziele.push(["Signal", `https://signal.me/#p/${nr}`]);
      ziele.push(["WhatsApp", `https://wa.me/${nr.replace("+", "")}`]);
    }
    if (k.mail) ziele.push(["Mail", `mailto:${k.mail}?subject=${encodeURIComponent(C.titel)}`]);
    ziele.forEach(([label, href]) => {
      const a = el("a", `icon-link icon-link--${label.toLowerCase()}`);
      a.href = href;
      a.innerHTML = ICONS[label];
      const was = label === "Mail" ? `Mail an ${k.name}` : `${k.name} auf ${label} schreiben`;
      a.setAttribute("aria-label", was);
      a.title = was;
      if (href.startsWith("http")) { a.target = "_blank"; a.rel = "noopener"; }
      links.appendChild(a);
    });
    wrap.appendChild(links);
    contacts.appendChild(wrap);
  });
})();
