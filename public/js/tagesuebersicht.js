/* ═══════════════════════════════════════════════════════════════════════════
   Tagesübersicht — Startansicht „Heute"
   Paket P2-5, neu aufgebaut in CP1 (Spec-Dashboard-Design-v2 §3, Variante A
   „Horizont")

   WAS DIESE ANSICHT IST
   Bildband mit Begrüßung, eine Navy-Karte „Handlungsbedarf" als Anker, dazu
   Gesundheit, Termine, Briefing, Wetter, Datenquellen und offene Punkte.
   Jede Handlungszeile führt per Klick in den Fachbereich.

   WAS SIE NICHT IST
   Keine Kennzahlenwand, kein Gesamtscore, keine Diagramme, keine Doppelung
   der Warnungen aus den Fachbereichen.

   DATENQUELLEN (alle lesend, unverändert seit P2-5)
     GET /api/heute/umfeld                       Standort, Sonne/Mond, Wetter
     GET /api/calendar                           Termine, 7-Tage-Fenster
     GET /api/health/alerts                      Gesundheitswarnungen
     GET /api/health?days=3                      letzte Messwerte
     GET /api/fleet/vehicles?status=active       TÜV-Fristen
     GET /api/dashboard/status                   Dienste, Token, Backup
     GET /api/sharepoint/sync-status             Alter des Dokumentenindex
     GET /api/instagram/media                    Alter des Medienbestands
     GET /api/banking/accounts                   Alter der Salden
     GET /api/assets/properties                  Objekte
     GET /api/assets/properties/:code/nk-period-obligations
     GET /api/briefing?tage=7                    Morgen- und Abendbriefing

   Kein sammelnder Endpunkt, kein neuer Speicher. Fällt eine Quelle aus,
   zeigt genau ihre Karte den Fehler (Promise.allSettled, Zustandsmatrix §3.10).

   SICHERHEIT
   Fremdtexte (Briefing, Terminnamen, Orte, Warnmeldungen) werden NIE per
   innerHTML eingesetzt, sondern als DOM-Knoten mit textContent. Mit
   'unsafe-inline' in der CSP wäre eingeschleustes HTML sonst ausführbar.
   innerHTML wird hier nur für zustandBlock() verwendet — dessen Texte sind
   eigene und laufen dort durch esc().

   BEREITSCHAFT
   Nach Promise.allSettled und dem Füllen aller Karten setzt loadHeute
   data-geladen="1" auf #content. Darauf warten die Abnahmetests.

   Abhängigkeiten: esc, fmtDate, fmtDT, apiFetch, stamp, showTab,
   BEREICHSPARAMETER, currentTab (index.html); datenstand.js; zeit.js;
   iconElement (nav.js).
   ═══════════════════════════════════════════════════════════════════════════ */

const HEUTE_FRIST_DRINGEND_TAGE = 30;
const HEUTE_FRIST_VORGEMERKT_TAGE = 90;
/* Mobil zeigt die Handlungsbedarf-Karte höchstens so viele Zeilen, der Rest
   klappt über „Alle {n} anzeigen" auf (§3.3). */
const HEUTE_HANDLUNG_MOBIL_MAX = 5;
const HEUTE_TERMINE_MAX = 6;
const HEUTE_OFFEN_MAX = 5;

/* Bildband aus dem Owner-Banner (Dropbox /Austausch/dashboard-design/
   linkedin-banner.png, 05.11.2026): public/img/hero-horizont-{m,d}.{jpg,webp}.
   false schaltet das Band auf die bildlose Fläche zurück — ein <picture> auf
   fehlende Dateien erzeugte sonst 404 in der Konsole. */
const HEUTE_BAND_BILD = true;

const HEUTE_STUFEN = {
  1: { label: 'Kritisch',   punkt: 'tu-punkt-rot' },
  2: { label: 'Dringend',   punkt: 'tu-punkt-gold' },
  3: { label: 'Offen',      punkt: 'tu-punkt-blau' },
  4: { label: 'Vorgemerkt', punkt: 'tu-punkt-blau' },
};

/* ── DOM-Helfer ───────────────────────────────────────────────────────────── */

/* Element mit Klasse und optionalem Text (immer textContent). */
function heuteEl(tag, klasse, text) {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (text !== undefined && text !== null) e.textContent = String(text);
  return e;
}

/* Eigene, bereits maskierte Bausteine (zustandBlock) als Knoten. */
function heuteHtmlKnoten(html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  return t.content;
}

function heuteSkelett(klasse, anzahl) {
  const f = document.createDocumentFragment();
  for (let i = 0; i < (anzahl || 1); i++) f.appendChild(heuteEl('span', 'skeleton ' + (klasse || '')));
  return f;
}

/* Karte mit Kopf (Titel + optionale Aktion rechts) und leerem Körper. */
function heuteKarte(klasse, titel, opt) {
  const o = opt || {};
  const karte = heuteEl('section', 'card ' + klasse + (o.navy ? ' card-navy' : ''));
  karte.setAttribute('aria-label', titel);
  const kopf = heuteEl('div', 'card-head');
  kopf.appendChild(heuteEl('h2', o.gesperrt ? 'label-gesperrt' : '', titel));
  if (o.ziel) {
    const link = heuteEl('button', 'btn btn-ghost', o.zielText);
    link.type = 'button';
    link.addEventListener('click', () => heuteSprung(o.ziel, {}));
    kopf.appendChild(link);
  }
  const koerper = heuteEl('div', 'tu-koerper');
  karte.append(kopf, koerper);
  return { karte, kopf, koerper };
}

function heuteFuellen(ziel, ...knoten) {
  ziel.replaceChildren(...knoten);
}

/* ── Zeit- und Texthilfen ─────────────────────────────────────────────────── */

function heuteRestTage(datum) {
  if (!datum) return null;
  const heute = zeitTagInZone(new Date(), ZEIT_ZONE);
  return zeitTageDifferenz(heute, String(datum).slice(0, 10));
}

/* "Di 06.11." */
function heuteTagKurz(tag) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(tag || ''));
  if (!m) return 'Datum unklar';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const wochentag = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'short' }).format(d);
  return wochentag + ' ' + m[3] + '.' + m[2] + '.';
}

function heuteWochentag(tag) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(tag || ''));
  if (!m) return '';
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'short' })
    .format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
}

function heuteRestText(tage) {
  if (tage === null) return 'ohne Datum';
  if (tage < 0) return 'seit ' + Math.abs(tage) + (Math.abs(tage) === 1 ? ' Tag' : ' Tagen') + ' überfällig';
  if (tage === 0) return 'heute fällig';
  if (tage === 1) return 'morgen fällig';
  return 'in ' + tage + ' Tagen';
}

function heuteStunde() {
  return Number(new Intl.DateTimeFormat('de-DE', { timeZone: ZEIT_ZONE, hour: '2-digit', hour12: false }).format(new Date()));
}

function heuteGruss() {
  const h = heuteStunde();
  return h < 11 ? 'Guten Morgen' : h >= 18 ? 'Guten Abend' : 'Guten Tag';
}

/* Sprung in einen Fachbereich samt Deeplink-Parametern. showTab() räumt die
   Bereichsparameter auf, wenn es selbst den Verlaufseintrag schreibt —
   deshalb wird die Adresse hier gesetzt und showTab() ohne Verlauf gerufen. */
function heuteSprung(tab, parameter) {
  const url = new URL(window.location.href);
  for (const p of BEREICHSPARAMETER) url.searchParams.delete(p);
  url.searchParams.set('tab', tab);
  url.searchParams.delete('token');
  for (const [k, v] of Object.entries(parameter || {})) {
    if (v !== null && v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }
  history.pushState({ tab }, '', url.pathname + (url.search || ''));
  showTab(tab, { verlauf: false });
}

/* ── Handlungsbedarf sammeln ──────────────────────────────────────────────── */

function heutePostenGesundheit(alerts) {
  if (!Array.isArray(alerts)) return [];
  return alerts
    .filter(a => a && (a.severity === 'critical' || a.severity === 'warning'))
    .map(a => ({
      stufe: a.severity === 'critical' ? 1 : 2,
      tage: null,
      bereich: 'Gesundheit',
      titel: a.message || 'Gesundheitswarnung',
      frist: a.severity === 'critical' ? 'kritische Abweichung' : 'Abweichung über mehrere Tage',
      ziel: { tab: 'health', parameter: {} },
    }));
}

function heutePostenFahrzeuge(fahrzeuge) {
  if (!Array.isArray(fahrzeuge)) return [];
  return fahrzeuge.map(f => {
    const frist = f.tuevNextDueDate || f.tuevDate || null;
    const ziel = { tab: 'fleet', parameter: { fleet_code: f.vehicleCode, fleet_subtab: 'tuev' } };
    if (!frist) {
      return { stufe: 3, tage: null, bereich: 'Fuhrpark',
        titel: (f.name || f.vehicleCode) + ': keine TÜV-Frist erfasst', frist: 'ohne Frist', ziel };
    }
    const tage = heuteRestTage(frist);
    const stufe = tage === null ? 3
      : tage < 0 ? 1
      : tage <= HEUTE_FRIST_DRINGEND_TAGE ? 2
      : tage <= HEUTE_FRIST_VORGEMERKT_TAGE ? 3
      : 4;
    return { stufe, tage, bereich: 'Fuhrpark',
      titel: 'TÜV ' + (f.name || f.vehicleCode) + ': ' + fmtDate(frist),
      frist: heuteRestText(tage), ziel };
  });
}

/* Nebenkosten erzeugen hier keinen Handlungsbedarf (Owner-Entscheidung
   10.10.2026): Die Abrechnungsreife ist ein Dauerzustand der Datenpflege und
   bleibt unter Immobilien → Nebenkosten / Abrechnungsreife sichtbar. */

function heutePostenSortieren(posten) {
  return posten.slice().sort((a, b) => (a.stufe - b.stufe)
    || ((a.tage === null ? 99999 : a.tage) - (b.tage === null ? 99999 : b.tage)));
}

/* ── Bildband und Kurzzeile ───────────────────────────────────────────────── */

function heuteBandSchliessen() {
  const band = document.getElementById('kopfBand');
  if (band) { band.replaceChildren(); band.hidden = true; }
  document.body.classList.remove('band-aktiv');
  const c = document.getElementById('content');
  if (c) delete c.dataset.geladen;
}

function heuteBandAufbauen() {
  const band = document.getElementById('kopfBand');
  if (!band) return null;
  const hero = heuteEl('div', 'hero' + (HEUTE_BAND_BILD ? '' : ' hero-ohne-bild'));
  if (HEUTE_BAND_BILD) {
    /* §3.1: mobil Ausschnitt rechts, Desktop Querformat; WebP zuerst. */
    const bild = document.createElement('picture');
    const quelle = (media, datei, typ) => {
      const s = document.createElement('source');
      s.media = media; s.srcset = '/dashboard/img/' + datei; if (typ) s.type = typ;
      return s;
    };
    bild.append(
      quelle('(min-width: 640px)', 'hero-horizont-d.webp', 'image/webp'),
      quelle('(min-width: 640px)', 'hero-horizont-d.jpg'),
      quelle('(max-width: 639.98px)', 'hero-horizont-m.webp', 'image/webp'));
    const img = document.createElement('img');
    img.src = '/dashboard/img/hero-horizont-m.jpg';
    img.alt = '';
    img.className = 'hero-bild';
    bild.appendChild(img);
    hero.appendChild(bild);
  }
  const text = heuteEl('div', 'hero-text');
  const datum = new Intl.DateTimeFormat('de-DE', {
    timeZone: ZEIT_ZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date());
  text.append(
    heuteEl('div', 'hero-datum', datum),
    heuteEl('div', 'hero-gruss', heuteGruss()),
    heuteEl('div', 'hero-kurzzeile'));
  hero.appendChild(text);
  band.replaceChildren(hero);
  band.hidden = false;
  document.body.classList.add('band-aktiv');
  return text.querySelector('.hero-kurzzeile');
}

/* §3.2: n ist exakt der Zähler der Handlungsbedarf-Karte. Zweiter Satz nur,
   wenn der Banking-Eintrag der Datenquellen grün ist. */
function heuteKurzzeile(n, bankingGruen) {
  const satz = n === 1 ? '1 Punkt braucht heute eine Entscheidung.'
    : n + ' Punkte brauchen heute eine Entscheidung.';
  return satz + (bankingGruen ? ' Konten abgeglichen.' : '');
}

/* ── Karten ───────────────────────────────────────────────────────────────── */

function heuteHandlungFuellen(k, posten, fehlend) {
  const sortiert = heutePostenSortieren(posten);
  const jetzt = sortiert.filter(p => p.stufe < 4);
  const spaeter = sortiert.filter(p => p.stufe >= 4);
  const n = jetzt.length;

  const chip = heuteEl('span', 'chip chip-info tu-zaehler', n + ' offen');
  k.kopf.querySelector('.chip')?.remove();
  k.kopf.appendChild(chip);

  const teile = [];
  for (const q of fehlend) {
    teile.push(heuteHtmlKnoten(zustandBlock('fehler', q + ' nicht abrufbar — die Liste kann unvollständig sein.')));
  }

  const zeile = (p, i) => {
    const li = heuteEl('li');
    const knopf = heuteEl('button', 'list-row ohne-zeit tu-hzeile' + (i >= HEUTE_HANDLUNG_MOBIL_MAX ? ' tu-ueber' : ''));
    knopf.type = 'button';
    knopf.appendChild(heuteEl('span', 'tu-punkt ' + (HEUTE_STUFEN[p.stufe] || HEUTE_STUFEN[3]).punkt));
    knopf.querySelector('.tu-punkt').setAttribute('aria-label', (HEUTE_STUFEN[p.stufe] || HEUTE_STUFEN[3]).label);
    const text = heuteEl('span', 'zeile-text');
    text.append(heuteEl('span', 'zeile-titel', p.titel), heuteEl('span', 'zeile-sub', p.bereich + ' · ' + p.frist));
    knopf.append(text, iconElement('chevron-right', 'ic-18'));
    knopf.addEventListener('click', () => heuteSprung(p.ziel.tab, p.ziel.parameter));
    li.appendChild(knopf);
    if (i >= HEUTE_HANDLUNG_MOBIL_MAX) li.className = 'tu-ueber';
    return li;
  };

  if (!n && !fehlend.length) {
    const leer = heuteEl('div', 'tu-leer');
    leer.append(iconElement('check'), heuteEl('span', '', 'Heute nichts zu entscheiden.'));
    teile.push(leer);
  } else if (n) {
    const liste = heuteEl('ul', 'list tu-hliste');
    jetzt.forEach((p, i) => liste.appendChild(zeile(p, i)));
    teile.push(liste);
    if (n > HEUTE_HANDLUNG_MOBIL_MAX) {
      const alle = heuteEl('button', 'btn btn-ghost tu-alle', 'Alle ' + n + ' anzeigen');
      alle.type = 'button';
      alle.setAttribute('aria-expanded', 'false');
      alle.addEventListener('click', () => {
        const offen = k.karte.classList.toggle('alle-offen');
        alle.setAttribute('aria-expanded', String(offen));
        alle.textContent = offen ? 'Weniger anzeigen' : 'Alle ' + n + ' anzeigen';
      });
      teile.push(alle);
    }
  }
  if (spaeter.length) {
    const d = heuteEl('details', 'tu-spaeter');
    d.appendChild(heuteEl('summary', '', 'Fristen über ' + HEUTE_FRIST_VORGEMERKT_TAGE + ' Tage anzeigen (' + spaeter.length + ')'));
    const liste = heuteEl('ul', 'list tu-hliste');
    spaeter.forEach((p) => liste.appendChild(zeile(p, 0)));
    d.appendChild(liste);
    teile.push(d);
  }
  heuteFuellen(k.koerper, ...teile);
  return n;
}

/* Termin-Hilfen: kalenderZeitraum() aus zeit.js liefert Tag, Zeittext, Dauer. */
function heuteTermineSortiert(events) {
  return events.map(ev => ({ ev, z: kalenderZeitraum(ev) })).sort((a, b) =>
    String(a.z.tagesSchluessel || '').localeCompare(String(b.z.tagesSchluessel || ''))
    || (a.z.ganztags === b.z.ganztags ? 0 : a.z.ganztags ? -1 : 1)
    || String(a.z.zeitText || '').localeCompare(String(b.z.zeitText || '')));
}

function heuteNaechsterTermin(events) {
  if (!Array.isArray(events)) return null;
  const jetzt = Date.now();
  const kandidaten = events.filter(ev => !ev.isAllDay)
    .map(ev => ({ ev, start: graphZeitpunkt(ev.start) }))
    .filter(x => x.start && x.start.getTime() >= jetzt)
    .sort((a, b) => a.start - b.start);
  return kandidaten[0] || null;
}

function heuteTile(klasse, label, icon) {
  const t = heuteEl('div', 'tile ' + (klasse || ''));
  const kopf = heuteEl('div', 'tile-label');
  if (icon) kopf.appendChild(iconElement(icon, 'ic-16'));
  kopf.appendChild(heuteEl('span', '', label));
  t.append(kopf, heuteEl('div', 'tile-wert'), heuteEl('div', 'tile-sub'));
  t.querySelector('.tile-wert').appendChild(heuteSkelett('skeleton-wert'));
  return t;
}

function heuteTileSetzen(t, wert, sub, opt) {
  const o = opt || {};
  const w = t.querySelector('.tile-wert');
  w.replaceChildren(document.createTextNode(wert));
  w.classList.toggle('wert-fehlt', wert === '—');
  w.classList.toggle('tile-wert-text', !!o.text);
  t.querySelector('.tile-sub').textContent = sub || '';
  if (o.titel) t.title = o.titel; else t.removeAttribute('title');
}

function heuteKachelnFuellen(tTermin, kalender) {
  if (!Array.isArray(kalender)) {
    heuteTileSetzen(tTermin, '—', 'Kalender', { titel: 'Quelle nicht erreichbar' });
  } else {
    const n = heuteNaechsterTermin(kalender);
    if (!n) heuteTileSetzen(tTermin, 'Keine Termine', 'in den nächsten 7 Tagen', { text: true });
    else {
      const tag = zeitTagInZone(n.start, ZEIT_ZONE);
      const heute = zeitTagInZone(new Date(), ZEIT_ZONE);
      /* Countdown aus Zeitstempeln (zeit.js), nicht aus Uhrzeiten-Text:
         sonst verschiebt die Zone von Browser oder Server das Ergebnis. */
      const bis = zeitBisText(n.start.getTime(), Date.now());
      heuteTileSetzen(tTermin, zeitUhr(n.start),
        [tag === heute ? '' : heuteWochentag(tag), bis, n.ev.subject || '(kein Titel)'].filter(Boolean).join(' · '));
    }
  }
}

/* Letzter Wert je Messart aus /api/health (neueste zuerst geliefert). */
function heuteLetzterWert(entries, typ) {
  return entries.filter(e => e && e.type === typ)
    .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))[0] || null;
}

function heuteGesundheitFuellen(k, entries) {
  if (!Array.isArray(entries)) {
    heuteFuellen(k.koerper, heuteHtmlKnoten(zustandBlock('fehler', 'Die Gesundheitsdaten sind nicht abrufbar.')));
    return;
  }
  const kurzDatum = (ts) => { const t = zeitTagInZone(new Date(ts), ZEIT_ZONE); return t ? heuteTagKurz(t) : ''; };
  const schlaf = heuteLetzterWert(entries, 'sleep');
  const hrv = heuteLetzterWert(entries, 'hrv');
  const schritte = heuteLetzterWert(entries, 'steps');
  const kacheln = heuteEl('div', 'tiles-3');
  const tS = heuteTile('', 'Schlaf');
  const tH = heuteTile('', 'HRV');
  const tF = heuteTile('', 'Schritte');
  heuteTileSetzen(tS, schlaf ? Number(schlaf.value).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' h' : '—',
    schlaf ? kurzDatum(schlaf.timestamp) : 'keine Messung');
  heuteTileSetzen(tH, hrv ? Math.round(Number(hrv.value)) + ' ms' : '—', hrv ? kurzDatum(hrv.timestamp) : 'keine Messung');
  heuteTileSetzen(tF, schritte ? Number(schritte.value).toLocaleString('de-DE') : '—',
    schritte ? kurzDatum(schritte.timestamp) : 'keine Messung');
  kacheln.append(tS, tH, tF);
  heuteFuellen(k.koerper, kacheln);
}

function heuteTerminZeile(ev, z, folgetag) {
  const li = heuteEl('li', 'list-row' + (folgetag ? ' tu-folgetag' : ''));
  const zeit = folgetag ? heuteWochentag(z.tagesSchluessel)
    : z.ganztags ? 'ganzt.' : (z.zeitText.split(/[–-]/)[0] || '').trim();
  li.appendChild(heuteEl('span', 'tu-zeit' + (z.ganztags && !folgetag ? ' tu-zeit-klein' : ''), zeit));
  const text = heuteEl('span', 'zeile-text');
  const ort = ev.location && ev.location.displayName ? ev.location.displayName : '';
  /* Neben der Startzeit steht das Ende ausdruecklich ("bis 15:00 · 1 Std.").
     Eine nackte Dauer "1 Std." unter 14:00 las sich wie ein Countdown
     "in 1 h" (Owner-Befund 06.11.2026). */
  const ende = !z.ganztags && !z.mehrtaegig && !z.unplausibel ? graphZeitpunkt(ev.end) : null;
  /* Folgetag: links steht der Wochentag, also hier die volle Spanne. */
  const spanne = folgetag ? z.zeitText : 'bis ' + zeitUhr(ende);
  const dauer = ende ? spanne + (z.dauerText ? ' · ' + z.dauerText : '') : z.dauerText;
  const sub = [z.ganztags ? (z.mehrtaegig ? z.spanneText : 'ganztägig') : dauer, ort].filter(Boolean).join(' · ');
  text.appendChild(heuteEl('span', 'zeile-titel tu-termin-titel', ev.subject || '(kein Titel)'));
  if (sub) text.appendChild(heuteEl('span', 'zeile-sub', sub));
  if (z.unplausibel) text.appendChild(heuteEl('span', 'zeile-sub tu-warn', 'Zeitangabe unplausibel'));
  li.appendChild(text);
  return li;
}

function heuteTermineFuellen(k, events) {
  if (!Array.isArray(events)) {
    heuteFuellen(k.koerper, heuteHtmlKnoten(zustandBlock('fehler', 'Der Kalender ist nicht abrufbar. Es fehlen Termine — die Liste ist nicht leer.')));
    return;
  }
  const heute = zeitTagInZone(new Date(), ZEIT_ZONE);
  const morgen = zeitTagVerschieben(heute, 1);
  const alle = heuteTermineSortiert(events);
  const heuteListe = alle.filter(x => x.z.tagesSchluessel === heute);
  const folge = alle.filter(x => x.z.tagesSchluessel === morgen).slice(0, 2);
  const teile = [];
  /* kalender-500: letzter guter Stand statt leerer Kachel — mit Zeitpunkt. */
  if (events.veraltet) teile.push(heuteHtmlKnoten(kalenderStandHinweis(events)));
  if (!heuteListe.length) {
    teile.push(heuteHtmlKnoten(zustandBlock('keine_daten', 'Heute steht kein Termin im Kalender.')));
  } else {
    const liste = heuteEl('ul', 'list');
    heuteListe.slice(0, HEUTE_TERMINE_MAX).forEach(x => liste.appendChild(heuteTerminZeile(x.ev, x.z, false)));
    teile.push(liste);
  }
  if (folge.length) {
    const liste = heuteEl('ul', 'list tu-folgetag-liste');
    folge.forEach(x => liste.appendChild(heuteTerminZeile(x.ev, x.z, true)));
    teile.push(liste);
  }
  if (heuteListe.length > HEUTE_TERMINE_MAX) {
    const mehr = heuteEl('button', 'btn btn-ghost tu-alle', 'Alle Termine');
    mehr.type = 'button';
    mehr.addEventListener('click', () => heuteSprung('calendar', {}));
    teile.push(mehr);
  }
  heuteFuellen(k.koerper, ...teile);
}

/* ── Briefing ─────────────────────────────────────────────────────────────── */

let _heuteBriefings = [];
let _heuteBriefingWahl = null;   // { art, datum }
let _heuteBriefingKarte = null;

const HEUTE_BRIEFING_ART = { morgen: 'Morgen', abend: 'Abend' };

/* Der gespeicherte Text ist Telegram-HTML: Inhalt maskiert, einzige
   Auszeichnung <b>. Zerlegt in Absätze (Leerzeile) aus Stücken
   { text, fett }; einfache Umbrüche werden zu Leerzeichen (§3.7). Alles
   außer <b>/</b> bleibt TEXT — auch ein unmaskiert gespeichertes Element. */
function heuteBriefingAbsaetze(textHtml) {
  const entmaskiert = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const absaetze = [[]];
  let fett = false;
  for (const teil of String(textHtml || '').split(/(<\/?b>)/)) {
    if (teil === '<b>') { fett = true; continue; }
    if (teil === '</b>') { fett = false; continue; }
    const stuecke = entmaskiert(teil).split(/\n[ \t]*\n+/);
    stuecke.forEach((s, i) => {
      if (i > 0) absaetze.push([]);
      const text = s.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/[ \t]{2,}/g, ' ');
      if (text) absaetze[absaetze.length - 1].push({ text, fett });
    });
  }
  return absaetze
    .map(a => {
      const b = a.map(s => ({ ...s }));
      if (b.length) { b[0].text = b[0].text.replace(/^\s+/, ''); b[b.length - 1].text = b[b.length - 1].text.replace(/\s+$/, ''); }
      return b.filter(s => s.text);
    })
    .filter(a => a.length);
}

/* Absätze als DOM: <p> mit Textknoten und <strong>, nur textContent. */
function heuteBriefingTextKnoten(absaetze) {
  const box = document.createElement('div');
  box.className = 'hb-text';
  for (const absatz of absaetze) {
    const p = document.createElement('p');
    for (const s of absatz) {
      if (s.fett) { const b = document.createElement('strong'); b.textContent = s.text; p.appendChild(b); }
      else p.appendChild(document.createTextNode(s.text));
    }
    box.appendChild(p);
  }
  return box;
}

/* ── Briefing gegliedert (CP1-7, vollständig seit CP1-8) ───────────────────
   Der Core speichert nur den fertigen Telegram-Text (Tabelle briefings,
   Spalte text_html); eine Struktur gibt es dort nicht. Deshalb wird der Text
   hier nach seinen eigenen Marken zerlegt:
     <b>…</b>            Rubrik (Abschnittstitel)
     "• " / "- "         Eintrag
     eingerückte Zeile   eigener Eintrag (Kalender-Folgetermin, cc-Auftrag)
                         bzw. mit "→" Zusatz zum vorigen Eintrag (Posteingang)
     "Fr 06.11.  …"      Kalendertag, steht als Tageskopf über seinen Terminen
   Der erste Abschnitt (Datum, Ort, Sonne, Mond) wird zur Kopfzeile, „Wetter"
   bekommt eine eigene Form (Kennzahl, drei Tageszeilen, Druck).
   VOLLSTÄNDIGKEIT (CP1-8): Jede Zeile des Originals erscheint in der Karte,
   in ihrer Reihenfolge; es entfallen nur Emojis und Trennzeichen, die das
   Layout ersetzt (Doppelpunkt, Gedankenstrich, Klammern um die Dauer).
   briefing-panel.test.mjs prüft das gegen 13 echte Briefings.
   Emojis werden entfernt; 🔴 und ⚠️ werden vorher als Ton festgehalten.
   Rückgabe null = Format unbekannt → vollständiger Text als Absätze. */
function heuteBriefingGliedern(textHtml) {
  /* Abschnitte des Briefings, die Seite 1 nicht zeigt (Owner 23.12.2026 15:50). */
  const ohneAbschnitt = /^(Zuordnungsfragen|Offene cc-Aufträge \(24 h\)|cc-Aufträge heute|NK-Fristen\b.*)$/;   // „cc-Aufträge heute“ (abends) 16:15, „NK-Fristen (30 Tage)“ 16:24
  const entmaskiert = String(textHtml || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  /* Pictogramme samt Variantenwähler, Verbinder und Hauttönen. Pfeile (→),
     Aufzählungszeichen und ≤ sind keine Pictogramme und bleiben. */
  const ohneEmoji = (t) => t.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, '')
    .replace(/\s+/g, ' ').trim();
  const zeilen = entmaskiert.split('\n');
  const rubrik = /^<b>(.*)<\/b>\s*$/;
  if (!zeilen.some(z => rubrik.test(z))) return null;

  const roh = [];
  let aktuell = null;
  for (const z of zeilen) {
    const m = rubrik.exec(z);
    if (m) { aktuell = { titelRoh: m[1], zeilen: [] }; roh.push(aktuell); continue; }
    if (!aktuell) { if (z.trim()) return null; continue; }   // Text vor der ersten Rubrik: unbekannt
    aktuell.zeilen.push(z);
  }

  const ergebnis = { kopf: null, abschnitte: [] };

  /* Kopfabschnitt: Titel mit ausgeschriebenem Datum ("Freitag, 6. November 2026"),
     vollständig: Titelzeile, Ort, Sonne, Mondphase, Mond. */
  if (roh.length && /\p{L}+, \d{1,2}\. \p{L}+ \d{4}/u.test(roh[0].titelRoh)) {
    const k = roh.shift();
    const teile = [ohneEmoji(k.titelRoh)];
    for (const z of k.zeilen) {
      const t = z.trim();
      if (!t) continue;
      if (t.startsWith('☀')) teile.push('Sonne ' + ohneEmoji(t).replace(/ • /g, ' · '));
      else if (t.startsWith('🌙')) teile.push('Mond ' + ohneEmoji(t));
      else teile.push(ohneEmoji(t));
    }
    ergebnis.kopf = teile.filter(Boolean);
  }

  const eintrag = (text, tag) => {
    const ton = /🔴/u.test(text) ? 'rot' : /⚠/u.test(text) ? 'gelb' : '';
    const t = ohneEmoji(text);
    const e = { tag: tag || '', zeit: '', titel: t, sub: '', ton };
    const zeit = /^(ganztägig|\d{1,2}:\d\d(?:–\d{1,2}:\d\d)?) (.+?)(?: \(([^()]*)\))?$/.exec(t);
    const frist = /^(.+): ((?:in \d+ Tag(?:en)?|heute|morgen|seit \d+ Tag(?:en)?)\b.*)$/.exec(t);
    const aktion = t.indexOf(' — Ihre Aktion: ');
    if (zeit) { e.zeit = zeit[1]; e.titel = zeit[2]; e.sub = zeit[3] || ''; }
    else if (aktion > 0) { e.titel = t.slice(0, aktion); e.sub = t.slice(aktion + 3); }
    else if (frist) { e.titel = frist[1]; e.sub = frist[2]; }
    else {
      /* Erster Doppelpunkt außerhalb von Klammern trennt Bezeichnung und Wert. */
      let tiefe = 0, stelle = -1;
      for (let i = 0; i < t.length - 1; i++) {
        if (t[i] === '(') tiefe++;
        else if (t[i] === ')') tiefe--;
        else if (t[i] === ':' && t[i + 1] === ' ' && tiefe === 0) { stelle = i; break; }
      }
      const strich = t.indexOf(' — ');
      if (stelle > 0) { e.titel = t.slice(0, stelle); e.sub = t.slice(stelle + 2); }
      else if (strich > 0) { e.titel = t.slice(0, strich); e.sub = t.slice(strich + 3); }
    }
    return e;
  };

  const abschnittNeu = (titel) => ({ titel, icon: heuteBriefingIcon(titel), art: 'liste', eintraege: [], text: [] });

  for (const r of roh) {
    const titel = ohneEmoji(r.titelRoh);
    /* Owner 23.12.2026 15:50: „Zuordnungsfragen“ und „Offene cc-Aufträge (24 h)“ samt allen Zeilen nicht auf
       Seite 1. Nur die Anzeige; der gespeicherte Text, das Sekretariat und die Reports bleiben unverändert. */
    if (ohneAbschnitt.test(titel)) continue;
    if (/^Wetter\b/.test(titel)) {
      const w = heuteBriefingWetter(titel, r.zeilen, ohneEmoji);
      if (w) { ergebnis.abschnitte.push(w); continue; }
    }
    let a = abschnittNeu(titel);
    ergebnis.abschnitte.push(a);
    let tag = '';
    let nachLeerzeile = false;
    for (const z of r.zeilen) {
      if (!z.trim()) { nachLeerzeile = true; continue; }
      const eingerueckt = /^\s{2,}/.test(z);
      const t = z.trim();
      /* Abgesetzte Schlusszeile mit eigenem Symbol (z. B. "🔑 cc-Login: ok")
         gehört nicht zum Abschnitt davor. */
      if (nachLeerzeile && !eingerueckt && a.eintraege.length && /^\p{Extended_Pictographic}/u.test(t) && !t.startsWith('⚠')) {
        a = abschnittNeu('Sonstiges');
        ergebnis.abschnitte.push(a);
      }
      nachLeerzeile = false;
      const tagZeile = /^(Mo|Di|Mi|Do|Fr|Sa|So) (\d\d\.\d\d\.)\s+(.+)$/.exec(t);
      if (/^[•-] /.test(t) && !eingerueckt) a.eintraege.push(eintrag(t.slice(2), ''));
      else if (tagZeile && !eingerueckt) { tag = tagZeile[1] + ' ' + tagZeile[2]; a.eintraege.push(eintrag(tagZeile[3], tag)); }
      else if (eingerueckt && t.startsWith('→') && a.eintraege.length) {
        const vorher = a.eintraege[a.eintraege.length - 1];
        const zusatz = ohneEmoji(t);
        vorher.sub = vorher.sub ? vorher.sub + ' · ' + zusatz : zusatz;
      } else if (eingerueckt) a.eintraege.push(eintrag(t, ''));
      else if (t.startsWith('⚠')) a.eintraege.push(eintrag(t, ''));
      else a.text.push(ohneEmoji(t));
    }
  }
  /* Ein Abschnitt mit Einträgen und einzelnen Textzeilen: die Textzeilen
     werden ebenfalls Einträge, damit nichts zwischen den Zeilen verloren geht. */
  for (const a of ergebnis.abschnitte) {
    if (a.art === 'wetter') continue;
    if (a.eintraege.length && a.text.length) {
      a.eintraege.push(...a.text.map(t => eintrag(t, '')));
      a.text = [];
    }
    a.art = a.eintraege.length ? 'liste' : 'text';
  }
  ergebnis.abschnitte = ergebnis.abschnitte.filter(a => a.art === 'wetter' || a.eintraege.length || a.text.length);
  return ergebnis.abschnitte.length ? ergebnis : null;
}

/* Wetter-Abschnitt: "Jetzt: 2°C, Nebel" als Kennzahl, "Heute/Morgen/Überm.: …"
   als Tageszeilen, alles Übrige (Regenhinweis, Druck) als Textzeile an seiner
   Stelle. Werte unverändert aus dem Text, nur Leerzeichen vor Einheiten.
   null, wenn weder Kennzahl noch Tageszeile erkannt wird. */
function heuteBriefingWetter(titel, zeilen, ohneEmoji) {
  const einheit = (t) => t.replace(/(\d)(°C|mm|hPa)/g, '$1 $2');
  const w = { titel, icon: 'cloud', art: 'wetter', jetzt: null, vor: [], tage: [], nach: [] };
  for (const z of zeilen) {
    const t = ohneEmoji(z);
    if (!t) continue;
    const jetzt = /^Jetzt: ([^,]+?)(?:, (.+))?$/.exec(t);
    const tagZ = /^(Heute|Morgen|Überm\.|Übermorgen): (.+?) · (.+)$/.exec(t);
    if (jetzt && !w.jetzt) {
      w.jetzt = { wert: einheit(jetzt[1]), zustand: jetzt[2] || '' };
      if (/sonnig|klar|heiter/i.test(jetzt[2] || '')) w.icon = 'sun';
    } else if (tagZ) w.tage.push({ label: tagZ[1], wert: einheit(tagZ[2]), sub: einheit(tagZ[3]) });
    else (w.tage.length ? w.nach : w.vor).push(einheit(t));
  }
  return w.jetzt || w.tage.length ? w : null;
}

/* Abschnitt → Lucide-Symbol (docs/DESIGN.md, „Briefing"). */
function heuteBriefingIcon(titel) {
  const t = String(titel || '').toLowerCase();
  if (/posteingang|mail/.test(t)) return 'mail';
  if (/kalender|termine/.test(t)) return 'calendar';
  if (/cc-auftr|aufgaben|handlungsbedarf/.test(t)) return 'list-checks';
  if (/banking|finanzen|konten/.test(t)) return 'wallet';
  if (/trading/.test(t)) return 'trending-up';
  if (/reisen/.test(t)) return 'plane';
  if (/nk-|immobilien|objekte/.test(t)) return 'building';
  if (/fuhrpark/.test(t)) return 'car';
  if (/gesundheit/.test(t)) return 'heart-pulse';
  if (/fristen/.test(t)) return 'clock';
  return 'info';
}

/* Gegliedertes Briefing als DOM, ausschließlich textContent. Nichts wird
   gekürzt oder ausgeblendet (CP1-8). Kopf seit CP1-9 als Tagesbogen;
   jetzt = Minuten seit Mitternacht Berlin (für Tests injizierbar). */
function heuteBriefingGegliedertKnoten(g, jetzt, bogenDaten, zone) {
  const box = heuteEl('div', 'hb-inhalt');
  if (g.kopf) box.appendChild(heuteBriefingKopfKnoten(g.kopf, jetzt, bogenDaten, zone));
  for (const a of g.abschnitte) {
    const s = heuteEl('section', 'hb-abschnitt' + (a.art === 'wetter' ? ' hb-wetter' : ''));
    const h = heuteEl('h3', 'hb-titel');
    h.append(iconElement(a.icon, 'ic-16'), heuteEl('span', '', a.titel));
    s.appendChild(h);
    if (a.art === 'wetter') {
      if (a.jetzt) {
        const j = heuteEl('p', 'hb-jetzt');
        j.append(heuteEl('span', 'hb-jetzt-label', 'Jetzt'), heuteEl('span', 'hb-jetzt-wert', a.jetzt.wert));
        if (a.jetzt.zustand) j.appendChild(heuteEl('span', 'hb-jetzt-zustand', a.jetzt.zustand));
        s.appendChild(j);
      }
      for (const t of a.vor) s.appendChild(heuteEl('p', 'hb-notiz', t));
      if (a.tage.length) {
        const ul = heuteEl('ul', 'hb-liste');
        for (const d of a.tage) {
          const li = heuteEl('li', 'list-row hb-zeile mit-zeit');
          li.appendChild(heuteEl('span', 'hb-zeit', d.label));
          const text = heuteEl('span', 'zeile-text');
          text.append(heuteEl('span', 'zeile-titel', d.wert), heuteEl('span', 'zeile-sub', d.sub));
          li.appendChild(text);
          ul.appendChild(li);
        }
        s.appendChild(ul);
      }
      for (const t of a.nach) s.appendChild(heuteEl('p', 'hb-notiz', t));
    } else if (a.art === 'liste') {
      const ul = heuteEl('ul', 'hb-liste');
      for (const e of a.eintraege) {
        if (e.tag) ul.appendChild(heuteEl('li', 'hb-tagkopf', e.tag));
        const li = heuteEl('li', 'list-row hb-zeile' + (e.zeit ? ' mit-zeit' : ' ohne-zeit'));
        if (e.zeit) li.appendChild(heuteEl('span', 'hb-zeit', e.zeit));
        const text = heuteEl('span', 'zeile-text');
        text.appendChild(heuteEl('span', 'zeile-titel', e.titel));
        if (e.sub) text.appendChild(heuteEl('span', 'zeile-sub', e.sub));
        li.appendChild(text);
        if (e.ton) {
          const p = heuteEl('span', 'tu-punkt hb-punkt-' + e.ton);
          p.setAttribute('role', 'img');
          p.setAttribute('aria-label', e.ton === 'rot' ? 'Kritisch' : 'Hinweis');
          li.appendChild(p);
        }
        ul.appendChild(li);
      }
      s.appendChild(ul);
    } else {
      s.appendChild(heuteEl('p', 'hb-absatz', a.text.join(' ')));
    }
    box.appendChild(s);
  }
  return box;
}

/* ── Tagesbogen (CP1-9) ───────────────────────────────────────────────────
   Ersetzt die einzeilige Kopfzeile des Briefings durch den Tagesbogen aus
   dem Owner-Prototyp (Dropbox /Austausch/dashboard-design/
   tagesbogen-prototyp.html): links Datum, Zustellzeit, Ort und Tageslicht,
   rechts Sonnen- und Mondbahn über dem Horizont, darunter die Legende.
   Eingaben stammen ausschließlich aus der geparsten Kopfzeile des Briefings
   (heuteBriefingGliedern → g.kopf); berechnet werden nur Tageslichtdauer,
   Lage der Bahnen und die Position „jetzt" (Europe/Berlin).
   Pflicht sind Datum mit Zustellzeit, Ort und Sonnenzeiten — sonst bleibt die
   bisherige Textzeile. Der Mond ist optional: Ohne Mondzeilen entfallen
   Mondbahn und Mondlegende; sind die Mondzeiten nicht als ein Bogen innerhalb
   des Tages darstellbar (Aufgang fehlt, oder der Mond geht erst nach seinem
   Untergang wieder auf), entfällt nur die Mondbahn, die Legende nennt die
   Zeiten wörtlich. So geht keine Angabe der Kopfzeile verloren. */

/* Kopfzeile → Eingaben des Bogens, oder null (dann Textzeile). Zeiten in
   Minuten seit Mitternacht. Eine unbekannte Zeile führt ebenfalls zu null,
   damit sie nicht stillschweigend verschwindet. */
function heuteTagesbogenLesen(kopf) {
  if (!Array.isArray(kopf) || !kopf.length) return null;
  const minuten = (t) => {
    const m = /^(\d{1,2}):(\d\d)$/.exec(t || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const titel = /^(\p{L}+), (\d{1,2}\. \p{L}+) (\d{4}) — (\d{1,2}:\d\d) Uhr$/u.exec(kopf[0]);
  if (!titel) return null;
  const d = { wochentag: titel[1], tagMonat: titel[2], jahr: titel[3], zeit: titel[4],
    ort: '', sonneAuf: null, sonneUnter: null, sonneAufText: '', sonneUnterText: '', mond: null };
  let phase = null, mondZeile = null;
  /* CP1-11: neben „Sonne Aufgang 07:17 · Untergang 17:01" auch die Kurzform
     „Sonne 07:30–16:56", „Neumond 0 %" und „Mond 08:26–16:36". */
  const spanne = /^(?:Sonne|Mond) (\d{1,2}:\d\d) ?[–-] ?(\d{1,2}:\d\d)$/;
  for (const z of kopf.slice(1)) {
    const sonne = /^Sonne Aufgang (\d{1,2}:\d\d) · Untergang (\d{1,2}:\d\d)$/.exec(z) || (/^Sonne /.test(z) ? spanne.exec(z) : null);
    const ph = /^(.+?) \((\d{1,3}) ?%\)$/.exec(z) || /^(.+?) (\d{1,3}) ?%$/.exec(z);
    /* „Winnipeg (Ortszeit, MEZ −7 h)": Zusatz vom Ortsnamen trennen; die
       Ortszeile zeigt ihn einmal, nicht doppelt. */
    const ortszeit = /^(.+?) \(Ortszeit(?:, ?([^()]*))?\)$/.exec(z);
    if (sonne && d.sonneAuf === null) {
      d.sonneAufText = sonne[1]; d.sonneUnterText = sonne[2];
      d.sonneAuf = minuten(sonne[1]); d.sonneUnter = minuten(sonne[2]);
    } else if ((/^Mond (Aufgang|Untergang) /.test(z) || /^Mond /.test(z) && spanne.test(z)) && !mondZeile) mondZeile = z;
    else if (ph && !phase) phase = { text: ph[1], prozent: Number(ph[2]) };
    else if (!d.ort && ortszeit) { d.ort = ortszeit[1]; d.ortZusatz = (ortszeit[2] || '').trim(); }
    else if (!d.ort && z) d.ort = z;
    else return null;
  }
  if (!d.ort || d.sonneAuf === null || d.sonneUnter === null || d.sonneAuf >= d.sonneUnter) return null;
  if (phase || mondZeile) {
    const kurz = mondZeile ? spanne.exec(mondZeile) : null;
    const auf = kurz ? kurz[1] : mondZeile ? (/Aufgang (\d{1,2}:\d\d)/.exec(mondZeile) || [])[1] || '' : '';
    const unter = kurz ? kurz[2] : mondZeile ? (/Untergang (\d{1,2}:\d\d)/.exec(mondZeile) || [])[1] || '' : '';
    if (mondZeile && !auf && !unter) return null;
    /* Owner-Befund 16.12.2026 („Wo ist der Mond?“): Hat der Tag nur ein
       Mondereignis, nennt der Agent das fehlende aus dem Nachbartag —
       „Untergang 00:15 (morgen)“ bzw. „Aufgang 23:36 (gestern)“. Dann ist
       die Bahn eine über Mitternacht hinausreichende Bahn (Minuten < 0 oder
       > 1440), gezeichnet und auf das Tagesfenster beschnitten. */
    const unterMorgen = !!mondZeile && /Untergang \d{1,2}:\d\d \(morgen\)/.test(mondZeile);
    const aufGestern = !!mondZeile && /Aufgang \d{1,2}:\d\d \(gestern\)/.test(mondZeile);
    const p = phase ? phase.text : '';
    const m = { phase: p, prozent: phase ? phase.prozent : null,
      richtung: /abnehm|letztes viertel/i.test(p) ? 'abnehmend' : /zunehm|erstes viertel/i.test(p) ? 'zunehmend' : '',
      aufText: auf + (aufGestern ? ' (gestern)' : ''), unterText: unter + (unterMorgen ? ' (morgen)' : ''),
      auf: minuten(auf), unter: minuten(unter), bahn: false };
    if (aufGestern && m.auf !== null) m.auf -= 24 * 60;
    if (unterMorgen && m.unter !== null) m.unter += 24 * 60;
    /* Eine Bahn nur, wenn der Mond auf- und danach untergeht und die Phase
       bekannt ist (sie bestimmt die Sichel). */
    m.bahn = m.auf !== null && m.unter !== null && m.auf < m.unter && m.prozent !== null;
    /* CP1-10: Untergang vor dem Aufgang = der Mond ist um Mitternacht oben
       (gestern aufgegangen) und geht heute spät wieder auf. */
    m.ueberNacht = m.auf !== null && m.unter !== null && m.auf > m.unter && m.prozent !== null;
    d.mond = m;
  }
  return d;
}

/* Punkt auf einer Bahn bei Anteil u (0 = Aufgang, 1 = Untergang), wie im Prototyp. */
function heuteTagesbogenPunkt(b, u) {
  const a = Math.PI * (1 - u);
  return { x: b.cx + b.rx * Math.cos(a), y: 118 - b.ry * Math.sin(a) };
}

/* Beleuchteter Teil der Mondscheibe (Radius 13), wie im Prototyp:
   f = beleuchteter Anteil 0…1, abnehmend = Licht links. Die innere
   Ellipse ist auf r − 3 begrenzt, damit die Sichel nie zur Linie wird. */
function heuteTagesbogenMondPfad(f, abnehmend) {
  const r = 13;
  const rx = Math.min(r * Math.abs(1 - 2 * f), r - 3);
  const aussen = abnehmend ? 0 : 1;
  const innen = (f < 0.5) ? 1 - aussen : aussen;
  return 'M0,' + (-r) + ' A' + r + ',' + r + ' 0 0 ' + aussen + ' 0,' + r +
    ' A' + rx.toFixed(2) + ',' + r + ' 0 0 ' + innen + ' 0,' + (-r) + ' Z';
}

/* Geometrie und Zustand des Bogens für „jetzt" (Minuten seit Mitternacht).
   Zeitfenster: frühester Aufgang − 30 min bis spätester Untergang + 30 min,
   abgebildet auf x 20…580; Horizont bei y 118; Sonnenbahn 104 hoch,
   Mondbahn 66 (flacher, liegt hinten). Nacht = Sonne nicht über dem Horizont. */
function heuteTagesbogenGeometrie(d, jetzt) {
  const mitMond = !!(d.mond && d.mond.bahn);
  const ueberNacht = !!(d.mond && d.mond.ueberNacht);
  let winA = Math.min(d.sonneAuf, mitMond ? d.mond.auf : Infinity) - 30;
  let winE = Math.max(d.sonneUnter, mitMond ? d.mond.unter : -Infinity) + 30;
  /* Bahn über Mitternacht (Aufgang gestern oder Untergang morgen): Fenster auf
     den Tag 00:00–24:00 begrenzt, die Bahn wird beschnitten (clipPath). */
  const mondBeschnitten = mitMond && (d.mond.auf < 0 || d.mond.unter > 24 * 60);
  if (mondBeschnitten) { winA = Math.max(winA, 0); winE = Math.min(winE, 24 * 60); }
  if (ueberNacht) {
    /* CP1-10, nur an Tagen mit spätem Mondaufgang: Fenster ab 00:00 (der Mond
       ist um Mitternacht oben) bis Mondaufgang + 30 min, höchstens 24:00.
       Der Sonnenuntergang + 30 min bleibt als Untergrenze des Endes, damit
       die Sonnenbahn nie abgeschnitten wird. */
    winA = Math.min(d.sonneAuf - 30, 0);
    winE = Math.min(Math.max(d.mond.auf, d.sonneUnter) + 30, 24 * 60);
  }
  const X = (t) => 20 + (t - winA) / (winE - winA) * 560;
  const bahn = (auf, unter, ry) => {
    const x1 = X(auf), x2 = X(unter), rx = (x2 - x1) / 2;
    return { x1, x2, rx, ry, cx: (x1 + x2) / 2,
      d: 'M' + x1.toFixed(1) + ' 118 A' + rx.toFixed(1) + ' ' + ry + ' 0 0 1 ' + x2.toFixed(1) + ' 118' };
  };
  const anteil = (auf, unter) => jetzt < auf ? 0 : jetzt > unter ? 1 : (jetzt - auf) / (unter - auf);
  const S = bahn(d.sonneAuf, d.sonneUnter, 104);
  const uS = anteil(d.sonneAuf, d.sonneUnter);
  const sonneOben = jetzt >= d.sonneAuf && jetzt <= d.sonneUnter;
  const g = { S, uS, sonneOben, pS: heuteTagesbogenPunkt(S, uS), M: null, uM: 0, mondOben: false, pM: null, mondPfad: '',
    winA, winE, mondBoegen: null };
  if (mitMond) {
    g.M = bahn(d.mond.auf, d.mond.unter, 66);
    g.uM = anteil(d.mond.auf, d.mond.unter);
    g.mondOben = jetzt >= d.mond.auf && jetzt <= d.mond.unter;
    g.pM = heuteTagesbogenPunkt(g.M, g.uM);
    g.mondPfad = heuteTagesbogenMondPfad(d.mond.prozent / 100, d.mond.richtung === 'abnehmend');
    if (mondBeschnitten) {
      g.mondBeschnitten = true;
      /* Startpunkt der Gleitbewegung: wo die Bahn ins Fenster eintritt. */
      const c = Math.max(-1, Math.min(1, (20 - g.M.cx) / g.M.rx));
      g.uMStart = Math.min(g.uM, Math.max(0, 1 - Math.acos(c) / Math.PI));
    }
  }
  if (ueberNacht) {
    /* Zwei Bögen gleicher Dauer: der von gestern (Aufgang − 24 h bis
       Untergang) und der von heute (Aufgang bis Aufgang + Dauer). Gezeichnet
       wird nur, was im Fenster liegt (clipPath x 20…580). Die Scheibe steht
       auf dem Bogen, in dem „jetzt" liegt. */
    const dauer = (d.mond.unter - d.mond.auf + 24 * 60) % (24 * 60);
    const gestern = bahn(d.mond.auf - 24 * 60, d.mond.unter, 66);
    const heute = bahn(d.mond.auf, d.mond.auf + dauer, 66);
    gestern.u = anteil(d.mond.auf - 24 * 60, d.mond.unter);
    heute.u = anteil(d.mond.auf, d.mond.auf + dauer);
    g.mondBoegen = [gestern, heute];
    g.mondMarken = [X(d.mond.unter), X(d.mond.auf)];
    const aktiv = jetzt <= d.mond.unter ? gestern : jetzt >= d.mond.auf ? heute : null;
    g.mondOben = !!aktiv;
    g.mondAktiv = aktiv;
    if (aktiv) {
      g.pM = heuteTagesbogenPunkt(aktiv, aktiv.u);
      /* Startpunkt der Gleitbewegung: wo der Bogen ins Fenster eintritt. */
      const c = Math.max(-1, Math.min(1, (20 - aktiv.cx) / aktiv.rx));
      aktiv.uStart = Math.min(aktiv.u, Math.max(0, 1 - Math.acos(c) / Math.PI));
    }
    g.mondPfad = heuteTagesbogenMondPfad(d.mond.prozent / 100, d.mond.richtung === 'abnehmend');
  }
  g.nacht = !sonneOben;
  /* Jetzt-Chip unter der Sonne (tags), unter dem Mond oder mittig (nachts). */
  const ref = sonneOben ? g.pS.x : (g.mondOben ? g.pM.x : 300);
  g.chipX = ((ref - 14) / 572 * 100).toFixed(1) + '%';
  const hh = String(Math.floor(jetzt / 60)).padStart(2, '0') + ':' + String(jetzt % 60).padStart(2, '0');
  g.chipText = (sonneOben ? 'jetzt ' : 'Nacht · ') + hh;
  return g;
}

/* Aktuelle Uhrzeit als Minuten seit Mitternacht in der Zone (IANA), ohne
   Angabe in Europe/Berlin. Seit CP1-11 die Zone des Briefing-Orts. */
function heuteJetztMinuten(datum, zone) {
  const teile = new Intl.DateTimeFormat('de-DE', { timeZone: zone || 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(datum);
  const wert = (art) => Number((teile.find(t => t.type === art) || {}).value);
  return wert('hour') * 60 + wert('minute');
}

/* Abstand der Zone zu UTC in Minuten zum Zeitpunkt datum (aus Intl, damit
   Sommer- und Winterzeit stimmen). Unbekannte Zone: RangeError. */
function heuteZonenOffset(zone, datum) {
  const teile = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(datum);
  const wert = (art) => Number((teile.find(t => t.type === art) || {}).value);
  const lokal = Date.UTC(wert('year'), wert('month') - 1, wert('day'), wert('hour'), wert('minute'));
  return Math.round((lokal - Math.floor(datum.getTime() / 60000) * 60000) / 60000);
}

/* CP1-11: Ortszeit des Briefings. zone = { zeitzone, utcOffsetMin } aus dem
   Briefing-Objekt (beide können bei älteren Briefings fehlen). Liefert null,
   wenn keine oder eine unbekannte Zone angegeben ist oder sie zur Zeit wie
   Berlin geht — dann rechnet der Bogen wie bisher in Europe/Berlin. Sonst
   { zone, text: "MEZ −7 h" }: Abstand aus utcOffsetMin (fehlt es, aus Intl)
   zum aktuellen Berliner Offset; MEZ im Winter, MESZ im Sommer. */
function heuteTagesbogenOrtszeit(zone, datum) {
  const iana = zone && typeof zone.zeitzone === 'string' ? zone.zeitzone.trim() : '';
  /* CP1-12: utcOffsetMin hat Vorrang vor der IANA-Zone. Die Zeitzonendaten
     im Browser (ICU) können veraltet sein — z. B. kennt ICU-tz 2026a die
     dauerhafte UTC−5 von Manitoba seit 01.11.2026 nicht und rechnet −6. Der
     Agent liest den Abstand aus tzdata; Intl nur, wenn er fehlt. */
  const offset = zone && Number.isFinite(zone.utcOffsetMin) ? zone.utcOffsetMin : null;
  if (offset === null && (!iana || iana === 'Europe/Berlin')) return null;
  let ort, berlin;
  try {
    if (offset === null) heuteJetztMinuten(datum, iana);   // prüft die Zone
    ort = offset !== null ? offset : heuteZonenOffset(iana, datum);
    berlin = heuteZonenOffset('Europe/Berlin', datum);
  } catch { return null; }
  const diff = ort - berlin;
  if (diff === 0) return null;
  /* Schreibweise wie der Kopfzusatz des Agenten: „MEZ −6 h", „MEZ +4,5 h". */
  const std = Math.abs(diff) / 60;
  const zahl = Number.isInteger(std) ? String(std) : std.toFixed(1).replace('.', ',');
  return { zone: iana || null, offsetMin: offset, text: (berlin === 120 ? 'MESZ ' : 'MEZ ') + (diff < 0 ? '−' : '+') + zahl + ' h' };
}

/* CP1-12: Ortszeit als Minuten seit Mitternacht aus dem Abstand zu UTC —
   ohne Zeitzonendaten des Browsers. */
function heuteMinutenAusOffset(datum, offsetMin) {
  const utc = datum.getUTCHours() * 60 + datum.getUTCMinutes();
  return ((utc + offsetMin) % 1440 + 1440) % 1440;
}

/* CP1-12: Sichtbarer Rückfall. Trägt das Briefing keine Zone (ältere
   Briefings) und liegt der Ort im Kopf nicht am Heimatort, stehen Zeiten und
   „jetzt" in Berliner Zeit — das wird angezeigt statt verschwiegen. */
function heuteTagesbogenBerlinHinweis(d, zone) {
  const ohneZone = !zone || (!(typeof zone.zeitzone === 'string' && zone.zeitzone.trim()) && !Number.isFinite(zone.utcOffsetMin));
  return ohneZone && !!d.ort && d.ort !== 'Tuttlingen';
}

/* SVG-Element mit Attributen; Klassen per setAttribute (SVG kennt kein
   className als Zeichenkette). */
function heuteSvg(tag, attribute) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attribute || {})) e.setAttribute(k, String(v));
  return e;
}

/* Tagesbogen als DOM — Texte ausschließlich per textContent bzw. Textknoten. */
function heuteTagesbogenKnoten(d, jetzt) {
  const g = heuteTagesbogenGeometrie(d, jetzt);
  const tb = heuteEl('section', 'tb' + (g.nacht ? ' nacht' : ''));
  tb.setAttribute('aria-label', 'Tagesbogen: Datum, Sonnen- und Mondbahn');

  const licht = d.sonneUnter - d.sonneAuf;
  const datum = heuteEl('div', 'tb-datum');
  const datumZeile = heuteEl('div', 'datum');
  datumZeile.append(document.createTextNode(d.tagMonat), document.createElement('br'), document.createTextNode(d.jahr));
  /* CP1-12: Die Zustellzeit ist Berliner Zeit; bei anderer Ortszeit so benannt. */
  datum.append(heuteEl('div', 'tag', d.wochentag + ' · ' + d.zeit + ' Uhr' + (d.ortszeit ? ' Berlin' : '')), datumZeile,
    heuteEl('div', 'ort', d.ort + heuteTagesbogenOrtZusatz(d) + ' · ' + Math.floor(licht / 60) + ' h ' + (licht % 60) + ' min Tageslicht'));

  const svg = heuteSvg('svg', { viewBox: '0 -14 600 156', role: 'img', 'aria-label': 'Sonnen- und Mondbahn des Tages' });
  const defs = heuteSvg('defs');
  const verlauf = heuteSvg('linearGradient', { id: 'tbSonneGrad', x1: 0, x2: 1 });
  verlauf.append(heuteSvg('stop', { offset: 0, class: 'tb-stop-sonne' }), heuteSvg('stop', { offset: '.5', class: 'tb-stop-kern' }),
    heuteSvg('stop', { offset: 1, class: 'tb-stop-gold' }));
  const kern = heuteSvg('radialGradient', { id: 'tbSonneKern' });
  kern.append(heuteSvg('stop', { offset: 0, class: 'tb-stop-glanz' }), heuteSvg('stop', { offset: '.55', class: 'tb-stop-kern' }),
    heuteSvg('stop', { offset: 1, class: 'tb-stop-sonne' }));
  defs.append(verlauf, kern);
  const sterne = heuteSvg('g', { class: 'tb-sterne' });
  for (const [cx, cy, r] of [[70, 18, 1.4], [160, -4, 1.1], [300, -8, 1.6], [430, 2, 1.2], [530, 24, 1.4], [240, 28, 1], [380, 34, 1]]) {
    sterne.appendChild(heuteSvg('circle', { class: 'stern', cx, cy, r }));
  }
  sterne.style.display = g.nacht ? '' : 'none';
  svg.append(defs, sterne,
    heuteSvg('line', { class: 'tb-horizont', x1: 14, y1: 118, x2: 586, y2: 118, 'stroke-width': 1.5, 'stroke-linecap': 'round', opacity: '.7' }));

  /* Bahn: gestrichelter Rest und gezeichneter Teil bis „jetzt". */
  const bahnFertig = (klasse, b, u, breite, extra) => {
    const p = heuteSvg('path', Object.assign({ class: klasse + ' bahn-fertig', d: b.d, fill: 'none', 'stroke-width': breite,
      'stroke-linecap': 'round', pathLength: 1000 }, extra));
    p.style.setProperty('--rest', String(Math.round(1000 - u * 1000)));
    return p;
  };
  if (g.mondBoegen || g.mondBeschnitten) {
    /* CP1-10: Mondbahn über Mitternacht, auf das Zeitfenster beschnitten. */
    const clip = heuteSvg('clipPath', { id: 'tbMondFenster' });
    clip.appendChild(heuteSvg('rect', { x: 20, y: -14, width: 560, height: 156 }));
    defs.appendChild(clip);
  }
  if (g.M) {
    const fenster = g.mondBeschnitten ? { 'clip-path': 'url(#tbMondFenster)' } : {};
    svg.append(heuteSvg('path', Object.assign({ class: 'tb-mond-rest', d: g.M.d, fill: 'none', 'stroke-width': 1.6, 'stroke-dasharray': '2 6', 'stroke-linecap': 'round', opacity: '.7' }, fenster)),
      bahnFertig('tb-mond-fertig', g.M, g.uM, 2.4, Object.assign({ opacity: '.9' }, fenster)));
  }
  if (g.mondBoegen) {
    for (const b of g.mondBoegen) {
      svg.append(heuteSvg('path', { class: 'tb-mond-rest', d: b.d, fill: 'none', 'stroke-width': 1.6, 'stroke-dasharray': '2 6', 'stroke-linecap': 'round', opacity: '.7', 'clip-path': 'url(#tbMondFenster)' }),
        bahnFertig('tb-mond-fertig', b, b.u, 2.4, { opacity: '.9', 'clip-path': 'url(#tbMondFenster)' }));
    }
  }
  svg.append(heuteSvg('path', { class: 'tb-sonne-rest', d: g.S.d, fill: 'none', 'stroke-width': 2, 'stroke-dasharray': '3 7', 'stroke-linecap': 'round', opacity: '.6' }),
    bahnFertig('tb-sonne-fertig', g.S, g.uS, 3.5, { stroke: 'url(#tbSonneGrad)' }));

  /* Auf- und Untergangsmarken an den Bahnenden */
  const marken = heuteSvg('g');
  marken.append(heuteSvg('circle', { class: 'tb-marke-sonne', cx: g.S.x1.toFixed(1), cy: 118, r: 4 }),
    heuteSvg('circle', { class: 'tb-marke-sonne', cx: g.S.x2.toFixed(1), cy: 118, r: 4 }));
  if (g.mondBoegen) {
    for (const x of g.mondMarken) marken.appendChild(heuteSvg('circle', { class: 'tb-marke-mond', cx: x.toFixed(1), cy: 118, r: 3 }));
  }
  if (g.M) {
    /* Marken nur innerhalb des Fensters (bei beschnittener Bahn liegt ein Ende außerhalb). */
    for (const x of [g.M.x1, g.M.x2]) {
      if (x >= 19.5 && x <= 580.5) marken.appendChild(heuteSvg('circle', { class: 'tb-marke-mond', cx: x.toFixed(1), cy: 118, r: 3 }));
    }
  }
  svg.appendChild(marken);

  /* Himmelskörper: Start am Aufgangspunkt, dann per CSS-Übergang zur
     aktuellen Position (zwei Frames später, damit der Start gemalt ist). */
  const setze = (el, b, u, sichtbar, uStart) => {
    const p0 = heuteTagesbogenPunkt(b, uStart || 0), p1 = heuteTagesbogenPunkt(b, u);
    el.style.display = sichtbar ? '' : 'none';
    el.setAttribute('transform', 'translate(' + p0.x.toFixed(1) + ' ' + p0.y.toFixed(1) + ')');
    el.style.transform = 'translate(' + p0.x.toFixed(1) + 'px,' + p0.y.toFixed(1) + 'px)';
    const ziel = 'translate(' + p1.x.toFixed(1) + 'px,' + p1.y.toFixed(1) + 'px)';
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transform = ziel; }));
    } else el.style.transform = ziel;
  };
  const mondScheibe = () => {
    const mond = heuteSvg('g', { class: 'koerper tb-mond' });
    mond.append(heuteSvg('circle', { class: 'mond-glow', r: 20, opacity: '.35' }), heuteSvg('circle', { class: 'tb-mond-scheibe', r: 13 }),
      heuteSvg('path', { class: 'tb-mond-licht', d: g.mondPfad }),
      heuteSvg('circle', { class: 'tb-mond-rand', r: 13, fill: 'none', 'stroke-width': 1, opacity: '.9' }));
    svg.appendChild(mond);
    return mond;
  };
  if (g.M) setze(mondScheibe(), g.M, g.uM, g.mondOben, g.uMStart);
  /* Über Mitternacht: Scheibe nur, wenn der Mond oben ist. */
  if (g.mondBoegen && g.mondAktiv) setze(mondScheibe(), g.mondAktiv, g.mondAktiv.u, true, g.mondAktiv.uStart);
  const sonne = heuteSvg('g', { class: 'koerper tb-sonne' });
  sonne.append(heuteSvg('circle', { class: 'sonne-glow', r: 22, opacity: '.55' }),
    heuteSvg('circle', { class: 'tb-sonne-kern', r: 11, fill: 'url(#tbSonneKern)', 'stroke-width': 2 }));
  svg.appendChild(sonne);
  setze(sonne, g.S, g.uS, g.sonneOben);

  const chip = heuteEl('div', 'jetzt-chip');
  chip.style.setProperty('--x', g.chipX);
  chip.append(heuteEl('i'), heuteEl('span', 'jetzt-text', g.chipText));
  /* CP1-11: „jetzt" in der Ortszeit eines anderen Orts trägt den Hinweis. */
  if (d.ortszeit || d.berlinHinweis) {
    chip.className += ' mit-zone';
    chip.appendChild(heuteEl('span', 'jetzt-zone', d.ortszeit ? ' · Ortszeit' : ' · Berlin'));
  }
  const himmel = heuteEl('div', 'himmel');
  himmel.append(svg, chip);

  /* Legende: Werte fett (<b>), Bezeichnungen kräftig (<strong>). */
  const legende = heuteEl('div', 'legende');
  const eintrag = (punkt, name, teile) => {
    const s = heuteEl('span', '');
    s.append(heuteEl('i', punkt), heuteEl('strong', '', name));
    for (const [text, fett] of teile) s.appendChild(fett ? heuteEl('b', '', text) : document.createTextNode(text));
    legende.appendChild(s);
  };
  eintrag('s', 'Sonne', [[' ', false], [d.sonneAufText, true], [' – ', false], [d.sonneUnterText, true]]);
  if (d.mond) {
    const m = d.mond, teile = [];
    if (m.bahn || m.ueberNacht) teile.push([' ', false], [m.aufText, true], [' – ', false], [m.unterText, true]);
    else {
      if (m.aufText) teile.push([' Aufgang ', false], [m.aufText, true]);
      if (m.unterText) teile.push([(m.aufText ? ' · ' : ' ') + 'Untergang ', false], [m.unterText, true]);
    }
    if (m.phase) teile.push([(teile.length ? ' · ' : ' ') + m.phase, false]);
    if (m.prozent !== null) teile.push([' · ', false], [m.prozent + ' %', true]);
    eintrag('m', 'Mond', teile);
  }

  const bogen = heuteEl('div', 'tb-bogen');
  bogen.append(himmel, legende);
  tb.append(datum, bogen);
  return tb;
}

/* CP1-11: Zusatz der Ortszeile, „ · Ortszeit MEZ −7 h". Berechnet, wenn das
   Briefing eine abweichende Zone trägt, sonst der Zusatz aus der Kopfzeile
   (falls vorhanden), sonst leer. */
function heuteTagesbogenOrtZusatz(d) {
  if (d.ortszeit) return ' · Ortszeit ' + d.ortszeit.text;
  if (d.berlinHinweis && typeof d.ortZusatz !== 'string') return ' · Zeiten in Berliner Zeit';
  if (typeof d.ortZusatz === 'string') return ' · Ortszeit' + (d.ortZusatz ? ' ' + d.ortZusatz : '');
  return '';
}

/* CP1-10: Bogen für das Abendbriefing. Sein Kopf trägt nur das Datum
   („Abendbriefing — Donnerstag, 5. November 2026"); Ort, Sonne, Mond, Phase
   und Prozent kommen aus dem Morgenbriefing mit demselben Datum im Kopf, die
   Zustellzeit aus den Metadaten des Abendbriefings. Sonst null (Textzeile). */
function heuteTagesbogenAbend(abendKopf, morgenKopf, zustellZeit) {
  if (!Array.isArray(abendKopf) || abendKopf.length !== 1 || !/^\d{1,2}:\d\d$/.test(zustellZeit || '')) return null;
  const t = /^Abendbriefing — (\p{L}+, \d{1,2}\. \p{L}+ \d{4})$/u.exec(abendKopf[0]);
  const d = t ? heuteTagesbogenLesen(morgenKopf) : null;
  if (!d || d.wochentag + ', ' + d.tagMonat + ' ' + d.jahr !== t[1]) return null;
  return Object.assign({}, d, { zeit: zustellZeit, abend: true });
}

/* Kopf des gegliederten Briefings: Tagesbogen, sonst die bisherige
   Textzeile. Ein Fehler im Bogen darf das Briefing nicht blockieren. */
function heuteBriefingKopfKnoten(kopf, jetzt, daten, zone) {
  try {
    const gelesen = daten || heuteTagesbogenLesen(kopf);
    if (gelesen) {
      /* jetzt: Minuten (Tests, Bezug wie gegeben) oder Zeitpunkt; sonst die
         aktuelle Uhrzeit in der Ortszeit des Briefings (CP1-11). */
      const zeitpunkt = jetzt instanceof Date ? jetzt : new Date();
      const ortszeit = heuteTagesbogenOrtszeit(zone, zeitpunkt);
      const berlinHinweis = !ortszeit && heuteTagesbogenBerlinHinweis(gelesen, zone);
      const d = ortszeit ? Object.assign({}, gelesen, { ortszeit }) : berlinHinweis ? Object.assign({}, gelesen, { berlinHinweis }) : gelesen;
      /* CP1-12: Ortszeit aus utcOffsetMin, Intl mit der Zone nur als Rückfall. */
      const minuten = Number.isFinite(jetzt) ? jetzt
        : ortszeit && ortszeit.offsetMin !== null ? heuteMinutenAusOffset(zeitpunkt, ortszeit.offsetMin)
          : heuteJetztMinuten(zeitpunkt, ortszeit ? ortszeit.zone : 'Europe/Berlin');
      return heuteTagesbogenKnoten(d, minuten);
    }
  } catch (e) { /* weiter mit der Textzeile */ }
  return heuteEl('p', 'hb-kopf', kopf.join(' · '));
}

/* CP1-11: Zone eines Briefings als { zeitzone, utcOffsetMin }, oder null
   (ältere Briefings ohne Feld → Europe/Berlin). Ein Abendbriefing ohne
   eigene Zone erbt die des Morgenbriefings desselben Tages. */
function heuteBriefingZone(b, liste) {
  const zoneVon = (x) => x && x.zeitzone ? { zeitzone: x.zeitzone, utcOffsetMin: x.utcOffsetMin } : null;
  const eigene = zoneVon(b);
  if (eigene || !b || b.art !== 'abend' || !Array.isArray(liste)) return eigene;
  return zoneVon(liste.find(x => x.art === 'morgen' && x.datum === b.datum));
}

/* ortsfremd (CP1-12): Zone des Briefings weicht von Berlin ab — die
   Zustellzeit (Berliner Zeit) wird dann als solche benannt. */
function heuteBriefingStatus(b, ortsfremd) {
  if (b.status === 'gesendet') {
    const zeit = b.gesendetAt ? ' ' + zeitUhr(new Date(b.gesendetAt)) + (ortsfremd ? ' Berlin' : '') : '';
    const teile = ['Zugestellt' + zeit, 'Telegram'];
    if (b.mailOk === true) teile.push('Mail');
    if (b.mailOk === false) teile.push('Mail fehlgeschlagen');
    if (b.versuche > 1) teile.push('nachgeholt');
    return { klasse: 'chip-ok', text: teile.join(' · ') };
  }
  if (b.status === 'erzeugt') return { klasse: 'chip-warn', text: 'Erzeugt, Zustellung an Telegram fehlgeschlagen' };
  return { klasse: 'chip-err', text: 'Ausgefallen' + (b.fehler ? ': ' + b.fehler : '') };
}

/* Voreinstellung: das jüngste Briefing — abends also das Abendbriefing. */
function heuteBriefingVorwahl(liste) {
  if (!liste.length) return null;
  const neuestes = [...liste].sort((a, b) =>
    String(b.gesendetAt || b.erzeugtAt).localeCompare(String(a.gesendetAt || a.erzeugtAt)))[0];
  return { art: neuestes.art, datum: neuestes.datum };
}

function heuteBriefingInhalt() {
  const k = _heuteBriefingKarte;
  if (!k) return;
  const liste = _heuteBriefings;
  const wahl = _heuteBriefingWahl;

  /* Segment Morgen/Abend im Kartenkopf */
  let segment = k.kopf.querySelector('.segment');
  if (!segment) {
    segment = heuteEl('div', 'segment');
    segment.setAttribute('role', 'group');
    segment.setAttribute('aria-label', 'Briefing-Art');
    for (const art of ['morgen', 'abend']) {
      const b = heuteEl('button', '', HEUTE_BRIEFING_ART[art]);
      b.type = 'button';
      b.dataset.art = art;
      b.addEventListener('click', () => heuteBriefingWaehle(art, null));
      segment.appendChild(b);
    }
    k.kopf.appendChild(segment);
  }
  segment.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(!!wahl && wahl.art === b.dataset.art)));

  const teile = [];
  const b = wahl ? liste.find(x => x.art === wahl.art && x.datum === wahl.datum) : null;
  const istHeute = !!wahl && wahl.datum === zeitTagInZone(new Date(), ZEIT_ZONE);
  if (!b && istHeute) {
    /* Heute noch nicht dran (z. B. Abendbriefing am Vormittag): kein Fehler. */
    teile.push(heuteEl('div', 'chip chip-neutral hb-status', 'Noch nicht zugestellt'));
    teile.push(heuteEl('p', 'hb-kopf', wahl.art === 'abend'
      ? 'Das Abendbriefing kommt um 21:00 Uhr.' : 'Das Morgenbriefing kommt um 07:00 Uhr.'));
  } else if (!b) {
    teile.push(heuteHtmlKnoten(zustandBlock('keine_daten', 'Kein Briefing für diesen Tag.',
      { titel: 'Kein ' + (wahl && wahl.art === 'abend' ? 'Abendbriefing' : 'Morgenbriefing') })));
  } else {
    const zone = heuteBriefingZone(b, liste);
    let ortsfremd = false;
    try { ortsfremd = !!heuteTagesbogenOrtszeit(zone, new Date()); } catch { ortsfremd = false; }
    const st = heuteBriefingStatus(b, ortsfremd);
    teile.push(heuteEl('div', 'chip ' + st.klasse + ' hb-status', st.text));
    let gegliedert = null;
    try { gegliedert = b.textHtml ? heuteBriefingGliedern(b.textHtml) : null; } catch { gegliedert = null; }
    /* CP1-10: Abendbriefing mit dem Bogen aus dem Morgenbriefing desselben Tages. */
    let bogenDaten = null;
    if (gegliedert && b.art === 'abend') {
      try {
        const morgen = liste.find(x => x.art === 'morgen' && x.datum === b.datum && x.textHtml);
        const morgenG = morgen ? heuteBriefingGliedern(morgen.textHtml) : null;
        const zeitpunkt = b.gesendetAt || b.erzeugtAt;
        if (morgenG && zeitpunkt) bogenDaten = heuteTagesbogenAbend(gegliedert.kopf, morgenG.kopf, zeitUhr(new Date(zeitpunkt)));
      } catch { bogenDaten = null; }
    }
    /* CP1-8: vollständig, ohne Aufklappen — gegliedert oder als Absätze. */
    if (gegliedert) teile.push(heuteBriefingGegliedertKnoten(gegliedert, undefined, bogenDaten, zone));
    else if (b.textHtml) teile.push(heuteBriefingTextKnoten(heuteBriefingAbsaetze(b.textHtml)));
  }

  /* Tagesauswahl unter dem Text */
  const tage = [...new Set(liste.map(x => x.datum))].sort().reverse();
  const feld = heuteEl('label', 'field hb-tag');
  feld.appendChild(heuteEl('span', 'field-label', 'Tag'));
  const select = heuteEl('select', 'select');
  select.setAttribute('aria-label', 'Tag des Briefings');
  for (const d of tage) {
    const o = heuteEl('option', '', heuteTagKurz(d));
    o.value = d;
    if (wahl && wahl.datum === d) o.selected = true;
    select.appendChild(o);
  }
  select.addEventListener('change', () => heuteBriefingWaehle(null, select.value));
  feld.appendChild(select);
  teile.push(feld);

  heuteFuellen(k.koerper, ...teile);
}

function heuteBriefingBlock(k, liste) {
  _heuteBriefingKarte = k;
  if (!Array.isArray(liste)) {
    heuteFuellen(k.koerper, heuteHtmlKnoten(zustandBlock('fehler', 'Briefings nicht abrufbar.')));
    return;
  }
  _heuteBriefings = liste;
  _heuteBriefingWahl = heuteBriefingVorwahl(liste);
  if (!_heuteBriefingWahl) {
    heuteFuellen(k.koerper, heuteHtmlKnoten(zustandBlock('keine_daten', 'Noch kein Briefing gespeichert. Das erste Abendbriefing kommt um 21:00 Uhr, das erste Morgenbriefing um 07:00 Uhr.')));
    return;
  }
  heuteBriefingInhalt();
}

/* Klick auf Segment oder Tagesauswahl. null = diesen Teil der Wahl behalten. */
function heuteBriefingWaehle(art, datum) {
  if (!_heuteBriefingWahl) return;
  _heuteBriefingWahl = { art: art || _heuteBriefingWahl.art, datum: datum || _heuteBriefingWahl.datum };
  heuteBriefingInhalt();
}

/* ── Datenquellen ─────────────────────────────────────────────────────────── */

/* A7 (Phase 3): Die Statusquelle mischt live geprüfte und gespeicherte
   Zustände. Ein gespeicherter Zustand ist keine Aussage über jetzt und darf
   nicht grün erscheinen. */
function heuteQuelleSystemstatus(status) {
  if (!status) {
    return { kurz: 'Systemstatus', quelle: 'Systemstatus (Core)', zustand: 'getrennt', stand: null,
      hinweis: 'Statusquelle nicht erreichbar.' };
  }
  const dienste = status.services || [];
  const live = dienste.filter(d => d.source === 'live');
  const gespeichert = dienste.filter(d => d.source !== 'live');
  const aeltester = gespeichert.map(d => d.checked_at).filter(Boolean).sort()[0] || null;
  /* Pausierte Dienste (Trading, Owner 29.11.2026) sind bewusst aus und kein Befund. */
  const nichtOben = dienste.filter(d => d.status !== 'up' && d.status !== 'paused').length;
  let satz = live.length + (live.length === 1 ? ' Dienst live geprüft' : ' Dienste live geprüft');
  if (gespeichert.length) {
    satz += ', ' + gespeichert.length + (gespeichert.length === 1 ? ' gespeicherter Zustand' : ' gespeicherte Zustände')
      + (aeltester ? ' (ältester vom ' + fmtDate(aeltester) + ')' : '');
  }
  satz += '.';
  if (nichtOben) satz += ' ' + nichtOben + (nichtOben === 1 ? ' Dienst' : ' Dienste') + ' nicht auf „läuft“.';
  const intGestoert = (status.integrationen || []).filter(d => d.status === 'down').map(d => d.name);
  if (intGestoert.length) satz += ' Integration gestört: ' + intGestoert.join(', ') + '.';
  return {
    kurz: 'Systemstatus', quelle: 'Systemstatus (Core)',
    zustand: status._stale || gespeichert.length || nichtOben || intGestoert.length ? 'degradiert' : 'aktuell',
    stand: status.timestamp || null, abgleich: aeltester, hinweis: satz,
  };
}

function heuteQuellenBewerten(quellen) {
  const rang = { getrennt: 0, unbekannt: 1, veraltet: 2, degradiert: 3, aktuell: 4, erreichbar: 4, laeuft: 4, pausiert: 4, gestoert: 0 };
  return quellen.map(q => ({ ...q, _code: q.zustand || (q.live ? 'aktuell' : datenstandZustand(q.stand, q.schwelleTage)) }))
    .sort((a, b) => (rang[a._code] ?? 9) - (rang[b._code] ?? 9));
}

function heuteQuellenFuellen(k, bewertet) {
  const aktuell = bewertet.filter(q => q._code === 'aktuell' || q._code === 'erreichbar').length;
  k.kopf.querySelector('.chip')?.remove();
  k.kopf.appendChild(heuteEl('span', 'chip ' + (aktuell === bewertet.length ? 'chip-ok' : 'chip-warn'),
    aktuell + ' von ' + bewertet.length + ' aktuell'));
  const reihe = heuteEl('div', 'chip-row');
  for (const q of bewertet) {
    let klasse = 'chip-neutral tu-quelle-ok';
    let text = q.kurz;
    if (q._code === 'getrennt') { klasse = 'chip-err'; text += ' · nicht erreichbar'; }
    else if (q._code === 'veraltet') { klasse = 'chip-warn'; text += ' · ' + datenstandAlterTage(q.stand) + ' Tage'; }
    else if (q._code === 'unbekannt') { klasse = 'chip-warn'; text += ' · Alter unbekannt'; }
    else if (q._code === 'degradiert') { klasse = 'chip-warn'; text += ' · eingeschränkt'; }
    const chip = heuteEl('span', 'chip ' + klasse);
    chip.appendChild(heuteEl('span', '', text));
    /* Die frühere Textkarte steckt vollständig im Tooltip. */
    chip.title = [q.quelle, zustandsEintrag(q._code).label,
      q.stand ? 'Datenstand ' + datenstandZeitpunktText(q.stand) : null, q.hinweis].filter(Boolean).join(' · ');
    reihe.appendChild(chip);
  }
  heuteFuellen(k.koerper, reihe);
}

/* ── Offene Punkte ────────────────────────────────────────────────────────── */

/* ── Ruhend (Telegram-Diät 29.11.2026) ─────────────────────────────────────
   „Jetzt handeln"-Punkte, die Telegram dreimal gezeigt hat, ruhen: Telegram
   nennt nur noch die Zahl, die Liste steht hier. Ein Punkt wird wieder aktiv
   bei neuer Frist oder Statusänderung (Agent, briefing/diaet.ts). Felder:
   bereich, titel, termin (YYYY-MM-DD), tage, anzahl, freigabe?, ruhendSeit?.
   Texte nur per textContent. Keine Daten → Karte bleibt verborgen. */
function heuteRuhendText(e) {
  const tage = Number(e.tage);
  const frist = !Number.isFinite(tage) ? '' : tage < 0 ? Math.abs(tage) + ' Tg. überfällig' : tage === 0 ? 'heute fällig' : 'in ' + tage + ' Tg.';
  const teile = [frist, 'in ' + (Number(e.anzahl) || 0) + ' Briefings gezeigt'];
  if (e.freigabe) teile.push(e.freigabe);
  return teile.filter(Boolean).join(' · ');
}

function heuteRuhendFuellen(k, liste) {
  const zeigen = Array.isArray(liste) && liste.length > 0;
  k.karte.hidden = !zeigen;
  /* Rasterzeile „ruhend" nur, wenn die Karte sichtbar ist (tagesuebersicht.css). */
  if (k.karte.parentElement) k.karte.parentElement.classList.toggle('mit-ruhend', zeigen);
  if (!zeigen) return;
  heuteOffenFuellen(k, liste.map(e => ({ titel: String(e.bereich || '') + ' — ' + String(e.titel || ''), text: heuteRuhendText(e) })));
}

function heuteOffenFuellen(k, punkte) {
  if (!punkte.length) {
    heuteFuellen(k.koerper, heuteHtmlKnoten(zustandBlock('keine_daten', 'Keine offenen Punkte')));
    return;
  }
  const liste = heuteEl('ul', 'list');
  punkte.forEach((p, i) => {
    const li = heuteEl('li', 'list-row ohne-zeit tu-offen-zeile' + (i >= HEUTE_OFFEN_MAX ? ' tu-ueber' : ''));
    const text = heuteEl('span', 'zeile-text');
    text.append(heuteEl('span', 'zeile-titel tu-offen-titel', p.titel), heuteEl('span', 'zeile-sub tu-umbruch', p.text));
    li.appendChild(text);
    liste.appendChild(li);
  });
  const teile = [liste];
  if (punkte.length > HEUTE_OFFEN_MAX) {
    const alle = heuteEl('button', 'btn btn-ghost tu-alle', 'Alle anzeigen');
    alle.type = 'button';
    alle.addEventListener('click', () => { k.karte.classList.add('alle-offen'); alle.remove(); });
    teile.push(alle);
  }
  heuteFuellen(k.koerper, ...teile);
}

/* ── Laden ────────────────────────────────────────────────────────────────── */

async function loadHeute() {
  const c = document.getElementById('content');
  delete c.dataset.geladen;
  const wert = (r) => (r.status === 'fulfilled' ? r.value : null);

  /* 1. Gerüst mit Ladezuständen (§3.10) — DOM-Reihenfolge = mobile Reihenfolge. */
  const kurzzeile = heuteBandAufbauen();
  const raster = heuteEl('div', 'tu-raster');
  const kH = heuteKarte('tu-handlung', 'Handlungsbedarf', { navy: true, gesperrt: true });
  kH.koerper.appendChild(heuteSkelett('skeleton-zeile', 3));
  /* CP1-8: nur noch „Nächster Termin" (volle Breite); das Wetter steht im Briefing. */
  const kacheln = heuteEl('div', 'tu-kacheln');
  const tTermin = heuteTile('tu-kachel-termin', 'Nächster Termin', 'calendar');
  kacheln.append(tTermin);
  const kG = heuteKarte('tu-gesundheit', 'Gesundheit', { ziel: 'health', zielText: 'Details' });
  const skG = heuteEl('div', 'tiles-3');
  for (let i = 0; i < 3; i++) skG.appendChild(heuteSkelett('skeleton-kachel'));
  kG.koerper.appendChild(skG);
  const kT = heuteKarte('tu-termine', 'Termine heute', { ziel: 'calendar', zielText: 'Kalender' });
  kT.koerper.appendChild(heuteSkelett('skeleton-zeile', 3));
  const kB = heuteKarte('tu-briefing', 'Briefing');
  kB.koerper.appendChild(heuteSkelett('skeleton-absatz'));
  const kQ = heuteKarte('tu-quellen', 'Datenquellen');
  kQ.koerper.appendChild(heuteSkelett('skeleton-chip', 4));
  const kO = heuteKarte('tu-offen', 'Offene Punkte');
  kO.koerper.appendChild(heuteSkelett('skeleton-zeile', 2));
  /* Telegram-Diät 29.11.2026: ruhende „Jetzt handeln"-Punkte; die Karte erscheint nur, wenn es welche gibt. */
  const kR = heuteKarte('tu-ruhend', 'Ruhend (aus „Jetzt handeln“)');
  kR.karte.hidden = true;
  raster.append(kH.karte, kacheln, kG.karte, kT.karte, kB.karte, kR.karte, kQ.karte, kO.karte);
  c.replaceChildren(raster);

  /* 2. Abrufe — unverändert seit P2-5. */
  const [rUmfeld, rKalender, rAlerts, rHealth, rFahrzeuge, rStatus, rSp, rInsta, rKonten, rObjekte, rBriefing]
    = await Promise.allSettled([
      apiFetch('/api/heute/umfeld'),
      kalenderAbruf(),
      apiFetch('/api/health/alerts'),
      apiFetch('/api/health?days=3'),
      apiFetch('/api/fleet/vehicles?status=active'),
      apiFetch('/api/dashboard/status'),
      apiFetch('/api/sharepoint/sync-status'),
      apiFetch('/api/instagram/media'),
      apiFetch('/api/banking/accounts'),
      apiFetch('/api/assets/properties'),
      apiFetch('/api/briefing?tage=7'),
    ]);
  /* Inzwischen in einen anderen Bereich gewechselt: nichts überschreiben. */
  if (currentTab !== 'heute' || !c.contains(raster)) return;

  const umfeld = wert(rUmfeld);
  const kalender = wert(rKalender);
  const alerts = wert(rAlerts);
  const health = wert(rHealth);
  const fahrzeuge = wert(rFahrzeuge);
  const status = wert(rStatus);
  const spSync = wert(rSp);
  const insta = wert(rInsta);
  const konten = wert(rKonten);
  const objekte = wert(rObjekte);
  const briefing = wert(rBriefing);

  /* 3. Karten füllen — jede nur aus ihren eigenen Quellen. */
  const fehlend = [];
  if (!Array.isArray(alerts)) fehlend.push('Gesundheitswarnungen');
  if (!Array.isArray(fahrzeuge)) fehlend.push('TÜV-Fristen');
  const n = heuteHandlungFuellen(kH, [...heutePostenGesundheit(alerts), ...heutePostenFahrzeuge(fahrzeuge)], fehlend);
  heuteKachelnFuellen(tTermin, kalender);
  heuteGesundheitFuellen(kG, health);
  heuteTermineFuellen(kT, kalender);
  heuteBriefingBlock(kB, briefing && briefing.briefings);
  heuteRuhendFuellen(kR, briefing && briefing.ruhend);

  const letzterKontoAbgleich = Array.isArray(konten)
    ? (konten.map(k => k.lastSyncAt).filter(Boolean).sort().slice(-1)[0] || null) : null;
  const letzteHealthMessung = Array.isArray(health) && health.length
    ? health.map(e => e.timestamp).filter(Boolean).sort().slice(-1)[0] : null;
  const quellen = heuteQuellenBewerten([
    { kurz: 'Kalender', quelle: 'Kalender (Microsoft 365)', zustand: Array.isArray(kalender) ? 'aktuell' : 'getrennt',
      live: Array.isArray(kalender), stand: new Date().toISOString(),
      hinweis: Array.isArray(kalender) ? kalender.length + ' Termine im 7-Tage-Fenster.' : 'Abruf fehlgeschlagen.' },
    { kurz: 'Gesundheit', quelle: 'Gesundheit (Oura, Withings)', stand: letzteHealthMessung, schwelleTage: 2,
      zustand: Array.isArray(health) ? undefined : 'getrennt', hinweis: 'Ein automatischer Abgleich findet nicht statt.' },
    { kurz: 'Banking', quelle: 'Bankkonten (FinTS)', stand: letzterKontoAbgleich,
      zustand: Array.isArray(konten) ? undefined : 'getrennt',
      hinweis: 'Stand des letzten Abgleichs, nicht des letzten Verbindungsaufbaus.' },
    { kurz: 'SharePoint', quelle: 'SharePoint-Dokumentenindex',
      stand: spSync ? (spSync.last_success_at || spSync.last_run?.finished_at || null) : null,
      zustand: spSync ? undefined : 'getrennt',
      hinweis: spSync && spSync.active_files != null ? Number(spSync.active_files).toLocaleString('de-DE') + ' Dateien im Index.' : undefined },
    { kurz: 'Instagram', quelle: 'Instagram-Medien', stand: insta ? (insta.datenstand || insta.fetched_at || null) : null,
      zustand: insta ? undefined : 'getrennt', hinweis: 'Abgleich nur manuell per /instasync im Telegram-Bot.' },
    heuteQuelleSystemstatus(status),
    { kurz: 'Fuhrpark', quelle: 'Fuhrpark (Fristen)', live: Array.isArray(fahrzeuge),
      zustand: Array.isArray(fahrzeuge) ? 'aktuell' : 'getrennt', stand: new Date().toISOString(),
      hinweis: Array.isArray(fahrzeuge) ? fahrzeuge.length + ' aktive Fahrzeuge.' : 'Abruf fehlgeschlagen.' },
    { kurz: 'Wetter', quelle: 'Standort und Wetter', live: !!(umfeld && umfeld.wetter),
      zustand: umfeld ? (umfeld.wetter ? 'aktuell' : 'degradiert') : 'getrennt',
      stand: umfeld && umfeld.wetter ? umfeld.wetter.abgerufen : null,
      hinweis: umfeld && umfeld.wetter ? 'Open-Meteo, zwischengespeichert für 10 Minuten.' : 'Wetterabruf fehlgeschlagen.' },
  ]);
  heuteQuellenFuellen(kQ, quellen);
  const banking = quellen.find(q => q.kurz === 'Banking');
  if (kurzzeile) kurzzeile.textContent = heuteKurzzeile(n, !!banking && banking._code === 'aktuell');

  /* §-556-Pflichten je Objekt — ein lesender Abruf je Objekt. */
  let pflichtenGesamt = null;
  if (Array.isArray(objekte) && objekte.length) {
    const pflichten = await Promise.allSettled(objekte.map(o =>
      apiFetch('/api/assets/properties/' + encodeURIComponent(o.code) + '/nk-period-obligations')));
    const gelungen = pflichten.filter(p => p.status === 'fulfilled');
    pflichtenGesamt = gelungen.length
      ? gelungen.reduce((m, p) => m + (Array.isArray(p.value) ? p.value.length : 0), 0) : null;
  }
  if (currentTab !== 'heute' || !c.contains(raster)) return;
  heuteOffenFuellen(kO, [
    { titel: '§556-Pflichten',
      text: pflichtenGesamt === null ? 'Nicht abrufbar — der Stand ist unbekannt.'
        : pflichtenGesamt === 0 ? 'Nicht eingerichtet. Keine Pflicht erfasst — das ist kein „keine Pflichten", sondern eine nicht in Betrieb genommene Funktion.'
        : pflichtenGesamt + ' Pflichten erfasst.' },
    { titel: 'Änderungen seit dem letzten Besuch',
      text: 'Nicht umgesetzt. Dafür müsste festgehalten werden, wann Sie zuletzt hier waren — eine solche Speicherung gibt es nicht.' },
    { titel: 'Automatischer Abgleich',
      text: 'Abgeschaltet. Banking, SharePoint und Instagram werden nicht selbsttätig aktualisiert; das Alter steht bei den Datenquellen.' },
    { titel: 'Offene Vorgänge',
      text: status && status.workflows
        ? (status.workflows.pending || 0) + ' offene Vorgänge erfasst — siehe Bereich Automatisierung.'
        : 'Nicht abrufbar.' },
  ]);

  stamp();
  /* Die Datenstand-Leiste bleibt hier leer: „Datenquellen" sagt dasselbe. */
  setDatenstand([]);
  c.dataset.geladen = '1';
}
