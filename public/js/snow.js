/* Reiter „Snow Monitor" – Global Snow Monitor (Owner-Auftrag 30.11.2026).
 *
 * Nur Darstellung. Daten, Bewertung und Alarme liegen im Core (modules/snow),
 * das Dashboard holt sie über proxyToCore (GET /api/snow/*). Änderungen:
 * Einstellungen (PUT, CSRF, Audit im Core) und – seit v2 – die Leitgebiete der
 * Karte (PUT /api/snow/leitgebiete, Dashboard, CSRF). Der Schneekalender liest
 * über GET /api/snow/kalender (Dashboard, nur SELECT).
 *
 * Ohne Alpine, im Stil von wiki.js/familie.js (esc, apiFetch). Karte: Leaflet
 * mit lokaler Natural-Earth-Weltkarte – kein externer Kachelserver, die CSP
 * des Dashboards bleibt unverändert.
 *
 * v2 (design-snow-v2a, 02.12.2026, Vorlage snow-v2-prototyp.html):
 *   - eine Schnee-Skala in 6 Stufen (design.css --snow-0…5) für Karte,
 *     Badges, Zellen und Kalender; Rechenregeln in snow-geo.js
 *   - Akzente mit fester Bedeutung: Blau = Schnee/Ski Score, Eisgrün = Travel,
 *     Pflaume = Außergewöhnlichkeit, Gold = Prognose/Hinweis/Leitgebiet,
 *     Rot = Lawine ≥ 3 / Sturm / Warnung, Grün = gute Bedingungen
 *   - Karte: Regionsflächen statt Cluster, Leitgebiet beschriftet, übrige
 *     Mitglieder nummeriert, Nummernliste unter der Karte
 *   - Prognose immer gestrichelt (Fläche, Kalenderzelle, Balken)
 *   - fehlender Wert = „–", nie 0
 */

const SNOW = {
  daten: null, unterreiter: 'uebersicht', ansicht: 'n72',
  filter: { region: '', land: '', kategorie: '', minSki: 0 },
  sort: { feld: 'travel', ab: true }, alle: false,
  karte: null, schicht: null, welt: null, csrf: '',
  regionKonfig: null, leitWahl: {}, regionen: [], marker: [],
  kalender: { modus: 'leit', region: '', bis: null },
};

/* Ansichten der Karte. Klassengrenzen je Werteart: snow-geo.js SNOW_SKALA. */
const SNOW_ANSICHTEN = {
  n24: { label: 'Neuschnee 24 h', kurz: 'Neuschnee 24 h', feld: 'n24', art: 'cm', prog: false },
  n72: { label: 'Neuschnee 72 h', kurz: '72 h', feld: 'n72', art: 'cm', prog: false },
  n7: { label: 'Neuschnee 7 Tage', kurz: '7 Tage', feld: 'n7', art: 'cm', prog: false },
  f72: { label: 'Prognose 3 Tage', kurz: 'Prognose 3 T', feld: 'f72', art: 'cm', prog: true },
  f7: { label: 'Prognose 7 Tage', kurz: 'Prognose 7 T', feld: 'f7', art: 'cm', prog: true },
  hs: { label: 'Schneehöhe', kurz: 'Schneehöhe', feld: 'schneehoehe', art: 'hs', prog: false },
  ski: { label: 'Snow & Ski Score', kurz: 'Ski Score', feld: 'ski', art: 'score', prog: false },
  travel: { label: 'Travel Opportunity Score', kurz: 'Travel', feld: 'travel', art: 'score', prog: false },
  anomalie: { label: 'Außergewöhnlichkeit (Anomaly)', kurz: 'Anomalie', feld: 'anomalie', art: 'score', prog: false },
};
const SNOW_GRENZEN = SNOW_SKALA;
const SNOW_REGIONEN = { europa: 'Europa', nordamerika: 'Nordamerika', japan: 'Japan', international: 'Weitere Regionen' };
const SNOW_AUSSCHNITTE = {
  Welt: [[-50, -170], [72, 180]], Alpen: [[43.8, 4.5], [48.2, 16.5]], Europa: [[36, -20], [70, 32]],
  Nordamerika: [[34, -155], [62, -100]], Japan: [[34.5, 134], [45.8, 146]], 'Kaukasus & Zentralasien': [[33, 33], [50, 90]],
};
/* Kontinent-/Regionszoom: sichtbare Längenspanne höchstens so viele Grad. Dann erscheinen
   die nummerierten Mitglieder; darüber gilt der Weltzoom mit höchstens 12 Beschriftungen.
   Längenspanne statt Zoomstufe, damit das Telefon (schmalere Karte, kleinere Zoomstufe)
   bei „Nordamerika" ebenfalls Nummern zeigt. */
const SNOW_NUMMERN_SPANNE = 100;

function snowKlasse(wert, art) { return snowStufe(wert, art); }
const snowCm = (x) => (x === null || x === undefined ? '–' : String(Math.round(x)));
const snowTag = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.` : '–');
const snowWertText = (x) => (x === null || x === undefined ? '–' : esc(Math.round(x)));
/* Badges nach A1: Ski Score in der Schnee-Skala, Travel in Eisgrün, Anomalie in Pflaume. */
const snowScore = (x) => `<span class="snow-badge s${Math.max(0, snowStufe(x, 'score'))}${x === null || x === undefined ? ' leer' : ''}">${snowWertText(x)}</span>`;
const snowTravel = (x) => `<span class="snow-badge ice${x === null || x === undefined ? ' leer' : ''}">${snowWertText(x)}</span>`;
const snowAnomalie = (x) => `<span class="snow-badge plum${x === null || x === undefined ? ' leer' : ''}">${snowWertText(x)}</span>`;
/* Zelle in der Schnee-Skala (Neuschnee/Prognose in cm); Prognose gestrichelt. */
const snowZelle = (x, art = 'cm', prog = false) => `<span class="snow-z z${Math.max(0, snowStufe(x, art))}${prog ? ' p' : ''}${x === null || x === undefined ? ' leer' : ''}">${snowCm(x)}</span>`;
const snowIcon = (name, extra = '') => `<svg class="ic ic-16 ${extra}" aria-hidden="true"><use href="/dashboard/vendor/icons.svg#${name}"></use></svg>`;
const snowKurz = (name) => String(name).split(' (')[0];
const snowLawine = (x) => (typeof x === 'number' && x >= 3 ? `<span class="snow-lawine">Lawine ${esc(x)}</span>` : `Lawine ${x ?? '–'}`);

function snowAdresse(param, wert) {
  const url = new URL(window.location.href);
  if (wert === null || wert === undefined || wert === '') url.searchParams.delete(param); else url.searchParams.set(param, wert);
  url.searchParams.delete('token');
  history.replaceState(history.state, '', url.pathname + (url.search || ''));
}

/* ── Einstieg ─────────────────────────────────────────────────────────── */

async function loadSnow() {
  const p = new URLSearchParams(location.search);
  if (p.get('snow_ansicht') && SNOW_ANSICHTEN[p.get('snow_ansicht')]) SNOW.ansicht = p.get('snow_ansicht');
  if (p.get('gebiet')) return snowDetail(p.get('gebiet'));
  if (p.get('briefing')) { SNOW.unterreiter = 'briefings'; }
  return snowZeige(SNOW.unterreiter);
}

function snowRahmen(inhalt) {
  const knopf = (id, text) => `<button type="button" data-snow-reiter="${id}" aria-pressed="${SNOW.unterreiter === id}">${text}</button>`;
  document.getElementById('content').innerHTML = `<div class="snow-seite">
    <nav class="snow-unternav" aria-label="Snow Monitor">
      ${knopf('uebersicht', 'Übersicht')}${knopf('saison', 'Saison')}${knopf('briefings', 'Briefings')}${knopf('einstellungen', 'Einstellungen')}${knopf('status', 'Datenstatus')}
    </nav>
    <div id="snowInhalt">${inhalt}</div></div>`;
  document.querySelectorAll('[data-snow-reiter]').forEach((b) => b.addEventListener('click', () => {
    snowAdresse('briefing', null);
    snowZeige(b.dataset.snowReiter);
  }));
}

async function snowZeige(reiter) {
  SNOW.unterreiter = reiter;
  snowRahmen('<div class="spinner">Laden…</div>');
  try {
    if (reiter === 'uebersicht') await snowUebersicht();
    else if (reiter === 'saison') await snowSaison();
    else if (reiter === 'briefings') await snowBriefings();
    else if (reiter === 'einstellungen') await snowEinstellungen();
    else await snowStatus();
  } catch (e) {
    document.getElementById('snowInhalt').innerHTML = '<div class="empty">Snow Monitor nicht erreichbar: ' + esc(netzFehlerText(e)) + '</div>';
  }
  const lu = document.getElementById('lastUpdate');
  if (lu && SNOW.daten?.stand?.letzterLauf) lu.textContent = 'Daten: ' + fmtDT(SNOW.daten.stand.letzterLauf.beendet);
}

/* ── Übersicht ───────────────────────────────────────────────────────── */

function snowGefiltert() {
  const f = SNOW.filter;
  return (SNOW.daten?.gebiete || []).filter((g) => (!f.region || g.region === f.region) && (!f.land || g.land === f.land)
    && (!f.kategorie || g.kategorie === f.kategorie) && (g.ski ?? 0) >= f.minSki);
}

/* Übersicht (v2, 02.12.2026): Kopf „Schneelage" → Weltkarte mit Regionen →
   drei Listen → Schneewolke → Schneekalender → Top 10 und Regionen →
   ENSO-Zeile → letztes Briefing/Stand. Quellen, Läufe und Fehler stehen nur
   im Unterreiter „Datenstatus". */

/** Beste Reisegelegenheit über den Alarm-Schwellen (Europa / Fernreise), sonst null. */
function snowGelegenheit(gebiete, schwellen) {
  const s = schwellen || {};
  const passt = (g) => g.alterStunden <= 18 && g.travel >= (g.fern ? (s.travelMinFern ?? 78) : (s.travelMin ?? 72));
  return [...(gebiete || [])].filter(passt).sort((a, b) => b.travel - a.travel)[0] || null;
}

/** Eine Störung für die Fußzeile — oder null, wenn alles läuft. */
function snowStoerung(d, jetzt) {
  const lauf = d?.stand?.letzterLauf;
  if (!lauf) return 'noch kein Lauf';
  if (lauf.status === 'fehler') return 'letzter Lauf fehlgeschlagen';
  if (jetzt - Date.parse(lauf.beendet) > 14 * 3600e3) return 'letzter Lauf älter als 14 h';
  if ((d.stand.veraltet || []).length) return `${d.stand.veraltet.length} Gebiete veraltet`;
  return null;
}

/** ENSO in einer Zeile: „El Niño stark – Hintergrund". Stärke nach |ONI| (NOAA-Klassen). */
function snowEnsoZeile(enso) {
  if (!enso) return null;
  const name = { el_nino: 'El Niño', la_nina: 'La Niña', neutral: 'ENSO neutral' }[enso.phase] || 'ENSO unbekannt';
  const oni = typeof enso.oniWert === 'number' ? Math.abs(enso.oniWert) : null;
  const staerke = enso.phase === 'neutral' || oni === null ? '' : oni >= 1.5 ? ' stark' : oni >= 1.0 ? ' mäßig' : ' schwach';
  return `${name}${staerke} – Hintergrund`;
}

const snowReisezeit = (h) => (h === null || h === undefined ? '–' : `${String(h).replace('.', ',')} h`);

/** Regionsdatei (statisch) und Leitgebiet-Wahl (Einstellungen) – beide nur lesend. */
async function snowRegionenLaden() {
  if (!SNOW.regionKonfig) {
    try { SNOW.regionKonfig = await (await fetch('/dashboard/js/snow-regionen.json')).json(); } catch (e) { SNOW.regionKonfig = { regionen: [] }; }
  }
  try { SNOW.leitWahl = (await apiFetch('/api/snow/leitgebiete')).leitgebiete || {}; } catch (e) { SNOW.leitWahl = {}; }
}

function snowRegionName(g) {
  const r = (SNOW.regionKonfig?.regionen || []).find((x) => (x.mitglieder || []).includes(g.id));
  return r ? r.name : (SNOW_REGIONEN[g.region] || g.region);
}

async function snowUebersicht() {
  const [d] = await Promise.all([apiFetch('/api/snow/uebersicht'), snowRegionenLaden()]);
  SNOW.daten = d;
  const ziel = document.getElementById('snowInhalt');
  if (!d.gebiete.length) {
    ziel.innerHTML = '<div class="empty">Noch keine Bewertungen. Der erste planmäßige Lauf füllt den Snow Monitor (05:15 und 17:15).</div>';
    return;
  }
  const frisch = d.gebiete.filter((g) => g.alterStunden <= 18);
  const hero = snowHero(d);

  const top5 = [...frisch].sort((a, b) => b.travel - a.travel).slice(0, 5);
  const topKarte = `<section class="card snow-karte-block"><h3>${snowIcon('plane')} Top 5 · Travel Score</h3><ul class="snow-liste">${top5.map((g) => `<li data-snow-gebiet="${esc(g.id)}" tabindex="0">
      <span class="n">${esc(snowKurz(g.name))}</span><span class="m">${esc(g.land)} · ${esc(snowRegionName(g))} · 72 h ${snowCm(g.n72)} · 7 T ${snowCm(g.n7)} cm · ${snowLawine(g.lawine)}</span>
      ${snowTravel(g.travel)}</li>`).join('')}</ul></section>`;

  const alarme = d.alarme.filter((a) => a.gesendet).slice(0, 4);
  const alarmKarte = alarme.length ? `<section class="card snow-karte-block"><h3>${snowIcon('bell')} Powder Alerts (14 Tage)</h3>${alarme.map((a) => `<div class="snow-alarm">${esc(a.text)}<div class="snow-meta">${fmtDT(a.erstellt_at)}</div></div>`).join('')}</section>` : '';

  const ensoZeile = snowEnsoZeile(d.enso);
  const enso = ensoZeile ? `<details class="snow-zeile"><summary>ENSO: ${esc(ensoZeile)}</summary>
      <div class="snow-meta">NOAA CPC: ${esc(d.enso.status || 'unbekannt')}${d.enso.oniWert !== null ? ` · ONI ${esc(d.enso.oniSaison)} ${d.enso.oniWert > 0 ? '+' : ''}${esc(d.enso.oniWert)} °C` : ''}</div>
      <ul>${(d.enso.tendenzen || []).map((t) => `<li><b>${esc(t.region)}:</b> ${esc(t.tendenz)} <span class="snow-meta">(${esc(t.staerke)})</span></li>`).join('')}</ul>
      <div class="snow-meta">Typische Tendenzen, keine Reisegrundlage. ${esc(d.enso.synopsis || '')}</div></details>` : '';

  const lauf = d.stand.letzterLauf;
  const stoerung = snowStoerung(d, Date.now());
  const fuss = `<div class="snow-fuss">${d.letztesBriefing ? `<a href="#" data-snow-briefing="${d.letztesBriefing.id}">Letztes Snow Briefing: ${esc(d.letztesBriefing.titel || 'öffnen')}</a><br>` : ''}
      Stand ${lauf ? fmtDT(lauf.beendet) : '–'}${stoerung ? ` · <a href="#" data-snow-reiter-link="status" class="snow-stoerung">${snowIcon('alert-triangle')} ${esc(stoerung)} – Datenstatus prüfen</a>` : ''}</div>`;

  const pille = (attr, wert, text, aktiv) => `<button type="button" class="snow-pille" ${attr}="${esc(wert)}" aria-pressed="${aktiv}">${esc(text)}</button>`;
  ziel.innerHTML = `
    <div class="snow-uebersicht">
      ${hero}
      <section class="card snow-kartenblock" id="snowKartenblock">
        <div class="snow-karte-kopf">
          <div><h2 class="snow-h2">${snowIcon('map-pin')} Weltkarte</h2><div class="snow-meta" id="snowKarteUnter"></div></div>
          <div class="snow-pillen" role="group" aria-label="Ansicht">${Object.entries(SNOW_ANSICHTEN).map(([k, v]) => pille('data-snow-ansicht', k, v.kurz, SNOW.ansicht === k)).join('')}</div>
        </div>
        <div class="snow-pillen snow-schnellwahl" role="group" aria-label="Ausschnitt">${Object.keys(SNOW_AUSSCHNITTE).map((n) => pille('data-snow-ausschnitt', n, n, n === 'Welt')).join('')}</div>
        <details class="snow-filterzeile"><summary>Filter</summary>${snowFilterLeiste(d.gebiete)}</details>
        <div id="snowKarte" class="snow-karte" role="region" aria-label="Weltkarte der Skiregionen"></div>
        <div id="snowLegende" class="snow-legende"></div>
        <div id="snowNummern" class="snow-nummern" aria-label="Gebiete im Kartenausschnitt"></div>
        <div class="snow-meta snow-karte-fuss">Werte an der Bezugshöhe (Tal + 70 % der Höhendifferenz). Regionsfläche = Hülle der Gebiete, keine Interpolation dazwischen. Kartengrundlage: Natural Earth.</div>
      </section>
      <div class="snow-raster3 snow-oben">${topKarte}${snowSchwerpunkte(d.gebiete)}${alarmKarte}</div>
      <section class="card" id="snowWolke"></section>
      <section class="card" id="snowKalender"></section>
      <div class="card" id="snowRangliste"></div>
      <div class="snow-raster" id="snowRegional"></div>
      ${enso}
      ${fuss}
    </div>`;

  document.querySelectorAll('[data-snow-briefing]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); snowAdresse('briefing', a.dataset.snowBriefing); snowZeige('briefings'); }));
  document.querySelectorAll('[data-snow-reiter-link]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); snowZeige(a.dataset.snowReiterLink); }));
  ziel.querySelectorAll('.snow-hero [data-snow-gebiet]').forEach((x) => {
    x.addEventListener('click', () => snowDetail(x.dataset.snowGebiet));
    x.addEventListener('keydown', (e) => { if (e.key === 'Enter') snowDetail(x.dataset.snowGebiet); });
  });
  snowFilterBinden();
  snowRanglisteZeichnen();
  snowRegionalZeichnen();
  snowWolkeZeichnen();
  snowKalenderZeichnen();
  /* Mobil ist die Karte 4:3 und offen (Owner 02.12.2026: Leitgebiete ohne Hineinzoomen lesbar). */
  await snowKarteAufbauen();
}

/** Kopf „Schneelage": Navy-Verlauf mit Bergsilhouette, Text aus snowHeroText(). */
function snowHero(d) {
  const regionen = snowRegionenBilden(d.gebiete, SNOW.regionKonfig, SNOW.leitWahl, 'n72');
  const t = snowHeroText(d.gebiete, regionen, d.schwellen);
  const lauf = d.stand.letzterLauf;
  const datum = lauf ? new Date(lauf.beendet) : new Date();
  const datumText = datum.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Berlin' })
    + ' · ' + datum.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
  const k = t.kpis;
  const kachel = (id, wert, text, em, emKlasse) => `<div class="snow-kpi"${id ? ` data-snow-gebiet="${esc(id)}" role="link" tabindex="0"` : ''}><b>${wert}</b><span>${text}</span>${em ? `<em class="${emKlasse}">${em}</em>` : ''}</div>`;
  const bestes = k.bestes
    ? kachel(k.bestes.gebiet.id, esc(snowLabelName(k.bestes.gebiet.name)), `Bestes Gebiet · Travel ${esc(k.bestes.gebiet.travel)}`,
      k.gelegenheit ? `Reisegelegenheit · Schwelle ${esc(k.bestes.schwelle)}` : `Keine Reisegelegenheit · Schwelle ${esc(k.bestes.schwelle)}`, k.gelegenheit ? 'gruen' : 'ice')
    : kachel(null, '–', 'Bestes Gebiet', 'keine frischen Daten', 'ice');
  const n72 = k.n72
    ? kachel(k.n72.gebiet.id, `${snowCm(k.n72.gebiet.n72)} cm`, `Stärkster Schneefall 72 h · ${esc(snowLabelName(k.n72.gebiet.name))}`, esc(k.n72.region), 'schnee')
    : kachel(null, '0 cm', 'Stärkster Schneefall 72 h', 'trocken', 'schnee');
  const f7 = k.f7
    ? kachel(k.f7.gebiet.id, `${snowCm(k.f7.gebiet.f7)} cm`, `Meiste Erwartung 7 T · ${esc(snowLabelName(k.f7.gebiet.name))}`, 'Prognose', 'gold')
    : kachel(null, '0 cm', 'Meiste Erwartung 7 T', 'Prognose', 'gold');
  const lawine = k.lawine.anzahl
    ? kachel(null, `${esc(k.lawine.hoechste)} · ${esc(k.lawine.anzahl)}`, `Lawinenstufe ≥ 3 in ${esc(k.lawine.anzahl)} ${k.lawine.anzahl === 1 ? 'Gebiet' : 'Gebieten'}`, esc(k.lawine.namen.join(', ') + (k.lawine.anzahl > 2 ? ' …' : '')), 'rot')
    : kachel(null, 'ruhig', 'Lawinenlage ruhig · keine Stufe ≥ 3', 'Lawinenstufe &lt; 3', 'gruen');
  return `<section class="snow-hero" aria-label="Schneelage">
      <div class="snow-hero-innen">
        <div class="snow-hero-ueb">${snowIcon('mountain-snow')} Schneelage · ${esc(datumText)}</div>
        <h2>${esc(t.schlagzeile)}</h2>
        <p>${t.saetze.map(esc).join(' ')}</p>
        <div class="snow-kpis">${bestes}${n72}${f7}${lawine}</div>
      </div>
    </section>`;
}

function snowSchwerpunkte(gebiete) {
  const frisch = gebiete.filter((g) => g.alterStunden <= 18);
  const top = (feld, n = 5) => [...frisch].filter((g) => g[feld] !== null).sort((a, b) => b[feld] - a[feld]).slice(0, n);
  const liste = (xs, wert, klasse) => xs.length ? `<ul class="snow-liste">${xs.map((g) => `<li data-snow-gebiet="${esc(g.id)}" tabindex="0"><span class="n">${esc(snowKurz(g.name))}</span><span class="m">${esc(g.land)} · ${esc(snowRegionName(g))}</span><b class="${klasse}">${wert(g)}</b></li>`).join('')}</ul>` : '<div class="snow-meta">nichts Nennenswertes</div>';
  return `
    <section class="card snow-karte-block"><h3>${snowIcon('cloud-snow')} Neuschnee 72 h · Schwerpunkte</h3>${liste(top('n72').filter((g) => g.n72 >= 5), (g) => `${snowCm(g.n72)} cm`, 'snow-mm')}<div class="snow-meta">modelliert (Median ECMWF/GFS/ICON)</div></section>
    <section class="card snow-karte-block"><h3>${snowIcon('snowflake')} Erwartet in 7 Tagen</h3>${liste(top('f7').filter((g) => g.f7 >= 5), (g) => `${snowCm(g.f7)} cm`, 'snow-mm prog')}<div class="snow-meta">Prognose, Unsicherheit beachten</div></section>`;
}

function snowFilterLeiste(gebiete) {
  const laender = [...new Set(gebiete.map((g) => g.land))].sort();
  const opt = (wert, text, aktiv) => `<option value="${esc(wert)}"${aktiv === wert ? ' selected' : ''}>${esc(text)}</option>`;
  return `<div class="snow-filter">
    <label>Region <select id="snowFRegion">${opt('', 'alle', SNOW.filter.region)}${Object.entries(SNOW_REGIONEN).map(([k, v]) => opt(k, v, SNOW.filter.region)).join('')}</select></label>
    <label>Land <select id="snowFLand">${opt('', 'alle', SNOW.filter.land)}${laender.map((l) => opt(l, l, SNOW.filter.land)).join('')}</select></label>
    <label>Kategorie <select id="snowFKat">${opt('', 'alle', SNOW.filter.kategorie)}${opt('kern', 'Kerngebiete', SNOW.filter.kategorie)}${opt('ergaenzend', 'ergänzend', SNOW.filter.kategorie)}${opt('hidden_gem', 'Hidden Gems', SNOW.filter.kategorie)}</select></label>
    <label>Ski Score ab <input id="snowFSki" type="number" min="0" max="100" step="5" value="${SNOW.filter.minSki}" style="width:70px"></label>
  </div>`;
}

function snowFilterBinden() {
  const neu = () => { snowKarteZeichnen(); snowRanglisteZeichnen(); snowRegionalZeichnen(); };
  document.querySelectorAll('[data-snow-ansicht]').forEach((b) => b.addEventListener('click', () => {
    SNOW.ansicht = b.dataset.snowAnsicht;
    snowAdresse('snow_ansicht', SNOW.ansicht);
    document.querySelectorAll('[data-snow-ansicht]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    snowKarteZeichnen();
  }));
  document.getElementById('snowFRegion').addEventListener('change', (e) => { SNOW.filter.region = e.target.value; neu(); });
  document.getElementById('snowFLand').addEventListener('change', (e) => { SNOW.filter.land = e.target.value; neu(); });
  document.getElementById('snowFKat').addEventListener('change', (e) => { SNOW.filter.kategorie = e.target.value; neu(); });
  document.getElementById('snowFSki').addEventListener('change', (e) => { SNOW.filter.minSki = Number(e.target.value) || 0; neu(); });
  document.querySelectorAll('[data-snow-ausschnitt]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-snow-ausschnitt]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    /* Telefon: Nordamerika ohne Alaska, sonst bleibt für die Rockies und die Sierra kaum Fläche */
    const telefon = matchMedia('(max-width: 640px)').matches;
    const name = b.dataset.snowAusschnitt;
    if (SNOW.karte) SNOW.karte.fitBounds(telefon && name === 'Nordamerika' ? [[35, -126], [55, -104]] : SNOW_AUSSCHNITTE[name]);
  }));
}

/* ── Karte ───────────────────────────────────────────────────────────── */

async function snowKarteAufbauen() {
  const el = document.getElementById('snowKarte');
  if (!el) return;
  if (typeof L === 'undefined') { el.innerHTML = '<div class="empty">Kartenbibliothek nicht geladen.</div>'; return; }
  if (SNOW.karte) { SNOW.karte.remove(); SNOW.karte = null; }
  const karte = L.map(el, { worldCopyJump: true, minZoom: 0.5, maxZoom: 10, zoomSnap: 0.25, zoomDelta: 0.5, attributionControl: true });
  karte.attributionControl.setPrefix(false);
  karte.attributionControl.addAttribution('Natural Earth · Open-Meteo (CC BY 4.0) · SNOTEL · SLF · JMA · EAWS');
  SNOW.karte = karte;
  try {
    if (!SNOW.welt) SNOW.welt = await (await fetch('/dashboard/vendor/leaflet/welt-50m.json')).json();
    const css = getComputedStyle(document.documentElement);
    L.geoJSON(SNOW.welt.land, { interactive: false, style: { color: css.getPropertyValue('--border').trim(), weight: 0.6, fillColor: css.getPropertyValue('--surface').trim(), fillOpacity: 1 } }).addTo(karte);
    L.geoJSON(SNOW.welt.grenzen, { interactive: false, style: { color: css.getPropertyValue('--border').trim(), weight: 0.6 } }).addTo(karte);
  } catch (e) { /* ohne Grundkarte bleiben Regionen und Beschriftungen nutzbar */ }
  /* Weicher Rand der Regionsflächen: SVG-Filter im Leaflet-Overlay (wie im Prototyp),
     angesprochen über die CSS-Klasse .snow-flaeche. */
  const svg = karte.getPanes().overlayPane.querySelector('svg');
  if (svg && !svg.querySelector('#snowWeich')) {
    const ns = 'http://www.w3.org/2000/svg';
    const defs = document.createElementNS(ns, 'defs');
    const filter = document.createElementNS(ns, 'filter');
    filter.setAttribute('id', 'snowWeich'); filter.setAttribute('x', '-20%'); filter.setAttribute('y', '-20%'); filter.setAttribute('width', '140%'); filter.setAttribute('height', '140%');
    const blur = document.createElementNS(ns, 'feGaussianBlur');
    blur.setAttribute('stdDeviation', '5');
    filter.appendChild(blur); defs.appendChild(filter); svg.insertBefore(defs, svg.firstChild);
  }
  karte.fitBounds(SNOW_AUSSCHNITTE.Welt);
  karte.on('zoomend moveend', snowKarteNachBewegung);
  snowKarteZeichnen();
}

function snowWertMitEinheit(wert, art) {
  if (wert === null || wert === undefined) return '–';
  return art === 'score' ? String(Math.round(wert)) : `${Math.round(wert)} cm`;
}

/** Regionsflächen, Leitgebiet-Beschriftung und Nummernpunkte für die gewählte Ansicht. */
function snowKarteZeichnen() {
  if (!SNOW.karte) return;
  const a = SNOW_ANSICHTEN[SNOW.ansicht];
  if (SNOW.schicht) SNOW.karte.removeLayer(SNOW.schicht);
  const gruppe = L.layerGroup();
  const regionen = snowRegionenBilden(snowGefiltert(), SNOW.regionKonfig, SNOW.leitWahl, a.feld);
  SNOW.regionen = regionen;
  SNOW.marker = [];
  for (const r of regionen) {
    const k = snowStufe(r.wert, a.art);
    if (r.flaeche.length) {
      /* Fläche = 60-km-Hülle; der breite, weiche Rand (feste 18 px) hält kleine Regionen auch
         im Kontinent- und Weltzoom als Farbfläche sichtbar. Prognose: zusätzlich gestrichelte Kontur. */
      const flaeche = L.polygon(r.flaeche, { className: `snow-flaeche k${k}${a.prog ? ' prog' : ''}`, weight: 18, lineJoin: 'round', smoothFactor: 1.5 });
      if (a.prog) gruppe.addLayer(L.polygon(r.flaeche, { className: `snow-kontur k${k}`, weight: 2, dashArray: '6 4', fill: false, interactive: false }));
      flaeche.bindTooltip(`<b>${esc(r.name)}</b><br>${esc(a.label)}: ${esc(snowWertMitEinheit(r.wert, a.art))}${r.mitglieder.length >= 4 ? ' (Median)' : r.mitglieder.length > 1 ? ' (Mittel)' : ''}`, { sticky: true });
      flaeche.on('click', () => SNOW.karte.fitBounds(flaeche.getBounds(), { maxZoom: 7, padding: [20, 20] }));
      /* Weichzeichner als SVG-Attribut: url(#…) in snow.css würde relativ zur CSS-Datei aufgelöst
         und fände den Filter nicht – der Pfad bliebe dann unsichtbar. */
      flaeche.on('add', () => flaeche.getElement()?.setAttribute('filter', 'url(#snowWeich)'));
      gruppe.addLayer(flaeche);
    }
    const l = r.leit;
    const leitIcon = L.divIcon({
      className: 'snow-leit-pin', iconSize: null, iconAnchor: [7, 7],
      html: `<span class="snow-leit" data-snow-nr="${esc(r.id)}:L"><i></i><span class="t">${esc(snowLabelName(l.name))} <b>${esc(snowWertMitEinheit(l[a.feld], a.art))}</b></span></span>`,
    });
    const lm = L.marker([l.lat, l.lon], { icon: leitIcon, keyboard: true, title: `${snowKurz(l.name)} – Leitgebiet ${r.name}`, zIndexOffset: 1000, riseOnHover: true });
    lm.on('click', () => snowDetail(l.id));
    gruppe.addLayer(lm);
    SNOW.marker.push({ region: r, marker: lm, leit: true });
    for (const { nr, gebiet: g } of r.nummern) {
      const icon = L.divIcon({ className: 'snow-nr-pin', iconSize: [22, 22], iconAnchor: [11, 11], html: `<span class="snow-nr" data-snow-nr="${esc(r.id)}:${nr}">${nr}</span>` });
      const m = L.marker([g.lat, g.lon], { icon, keyboard: true, title: `${nr} ${snowKurz(g.name)}` });
      m.bindTooltip(`<b>${esc(snowKurz(g.name))}</b> (${esc(g.land)})<br>${esc(a.label)}: ${esc(snowWertMitEinheit(g[a.feld], a.art))}<br>Ski ${esc(g.ski ?? '–')} · Travel ${esc(g.travel ?? '–')}`, { direction: 'top', offset: [0, -10] });
      m.on('click', () => {
        // Touch: erst hervorheben (Liste), Detail über den Listeneintrag; Maus: direkt zum Detail
        if (matchMedia('(hover: none)').matches) snowNummerHervor(`${r.id}:${nr}`, true);
        else snowDetail(g.id);
      });
      m.on('mouseover', () => snowNummerHervor(`${r.id}:${nr}`, false));
      m.on('mouseout', () => snowNummerHervor(null));
      gruppe.addLayer(m);
      SNOW.marker.push({ region: r, marker: m, leit: false, nr, gebiet: g });
    }
  }
  SNOW.schicht = gruppe;
  SNOW.karte.addLayer(gruppe);
  const unter = document.getElementById('snowKarteUnter');
  if (unter) unter.textContent = `Regionen nach ${a.label}${a.prog ? ' (Prognose, gestrichelt)' : ''} · Leitgebiete beschriftet, übrige nummeriert`;
  snowLegendeZeichnen(a);
  snowKarteNachBewegung();
}

function snowLegendeZeichnen(a) {
  const g = SNOW_SKALA[a.art];
  const einheit = a.art === 'score' ? '' : ' cm';
  const stufen = [`&lt; ${g[0]}`].concat(g.map((x, i) => (i < g.length - 1 ? `${x}–${g[i + 1]}` : `≥ ${x}`)));
  document.getElementById('snowLegende').innerHTML = `<b>${esc(a.label)}</b>
    <span class="snow-skala${a.prog ? ' prog' : ''}">${stufen.map((_, k) => `<i class="k${k}"></i>`).join('')}</span>
    <span>${stufen.join(' · ')}${einheit}</span>
    <span class="snow-legende-zeichen"><i class="snow-leit-muster"></i>Leitgebiet · <i class="snow-nr-muster">1</i> weitere Gebiete${a.prog ? ' · gestrichelt = Prognose' : ''}</span>`;
}

/* Nach jeder Bewegung: Beschriftungen ohne Überlappung (Weltzoom höchstens 12),
   Nummern erst ab Kontinentzoom, Nummernliste für den sichtbaren Ausschnitt. */
function snowKarteNachBewegung() {
  const karte = SNOW.karte;
  if (!karte || !SNOW.marker.length) return;
  const groesse = karte.getSize();
  const bounds = karte.getBounds();
  const weltZoom = bounds.getEast() - bounds.getWest() > SNOW_NUMMERN_SPANNE;
  const el = karte.getContainer();
  el.classList.toggle('nummern-aus', weltZoom);
  const kandidaten = [];
  for (const m of SNOW.marker) {
    if (!m.leit) continue;
    const ll = m.marker.getLatLng();
    const p = karte.latLngToContainerPoint(ll);
    const t = m.marker.getElement()?.querySelector('.t');
    const breite = (t ? t.offsetWidth : 90) + 16;
    // nur Beschriftungen, die vollständig ins Kartenbild passen (sonst abgeschnitten am Rand)
    if (p.x < 0 || p.y < 12 || p.x + breite > groesse.x || p.y > groesse.y - 24) continue;
    kandidaten.push({ id: m.region.id, x: p.x - 7, y: p.y - 10, breite, hoehe: 20, wert: m.region.wert ?? m.region.leit[SNOW_ANSICHTEN[SNOW.ansicht].feld] });
  }
  const beschriftet = snowLabelAuswahl(kandidaten, weltZoom, 12);
  for (const m of SNOW.marker) {
    if (m.leit) m.marker.getElement()?.querySelector('.snow-leit')?.classList.toggle('ohne-text', !beschriftet.has(m.region.id));
  }
  snowNummernListe(bounds, weltZoom, beschriftet);
}

function snowNummernListe(bounds, weltZoom, beschriftet) {
  const ziel = document.getElementById('snowNummern');
  if (!ziel) return;
  const a = SNOW_ANSICHTEN[SNOW.ansicht];
  const sichtbar = (g) => bounds.contains([g.lat, g.lon]);
  const eintrag = (schluessel, marke, g, klasse) => `<button type="button" class="snow-nr-eintrag" data-snow-gebiet="${esc(g.id)}" data-snow-nr="${esc(schluessel)}"><b class="${klasse}">${marke}</b><span>${esc(snowKurz(g.name))}</span><span class="w">${esc(snowWertMitEinheit(g[a.feld], a.art))}</span></button>`;
  let html = '';
  let anzahl = 0;
  const kurzListe = matchMedia('(max-width: 640px)').matches ? 10 : 20;
  const grenze = SNOW.nrAlle ? Infinity : kurzListe;
  for (const r of SNOW.regionen) {
    if (weltZoom) {
      if (!beschriftet.has(r.id) || !sichtbar(r.leit)) continue;
      html += eintrag(`${r.id}:L`, '●', r.leit, 'leit');
      anzahl++;
      continue;
    }
    const nummern = r.nummern.filter((n) => sichtbar(n.gebiet));
    if (!sichtbar(r.leit) && !nummern.length) continue;
    if (anzahl >= grenze) { anzahl += 1 + nummern.length; continue; }
    html += `<div class="snow-nr-region">${esc(r.name)} <span>${esc(snowWertMitEinheit(r.wert, a.art))}</span></div>`;
    html += eintrag(`${r.id}:L`, '●', r.leit, 'leit');
    html += nummern.map((n) => eintrag(`${r.id}:${n.nr}`, n.nr, n.gebiet, '')).join('');
    anzahl += 1 + nummern.length;
  }
  ziel.innerHTML = anzahl
    ? (weltZoom ? `<div class="snow-nr-region">Beschriftete Leitgebiete <span>Hineinzoomen oder Ausschnitt wählen zeigt die nummerierten Gebiete</span></div>` : '') + html
    : '<div class="snow-meta">Keine Gebiete im Ausschnitt.</div>';
  if (!weltZoom && anzahl > kurzListe) ziel.innerHTML += `<button type="button" class="btn btn-ghost snow-nr-alle" id="snowNrAlle">${SNOW.nrAlle ? 'weniger zeigen' : `alle ${anzahl} Gebiete im Ausschnitt zeigen`}</button>`;
  document.getElementById('snowNrAlle')?.addEventListener('click', () => { SNOW.nrAlle = !SNOW.nrAlle; snowNummernListe(bounds, weltZoom, beschriftet); });
  ziel.querySelectorAll('.snow-nr-eintrag').forEach((b) => {
    b.addEventListener('click', () => snowDetail(b.dataset.snowGebiet));
    b.addEventListener('mouseenter', () => snowNummerHervor(b.dataset.snowNr, false));
    b.addEventListener('focus', () => snowNummerHervor(b.dataset.snowNr, false));
    b.addEventListener('mouseleave', () => snowNummerHervor(null));
  });
}

/** Nummer auf der Karte und Listeneintrag gemeinsam hervorheben (null = aufheben). */
function snowNummerHervor(schluessel, rollen) {
  document.querySelectorAll('.snow-hervor').forEach((x) => x.classList.remove('snow-hervor'));
  if (!schluessel) return;
  document.querySelectorAll(`[data-snow-nr="${CSS.escape(schluessel)}"]`).forEach((x) => x.classList.add('snow-hervor'));
  if (rollen) document.querySelector(`.snow-nr-eintrag[data-snow-nr="${CSS.escape(schluessel)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/* ── Schneewolke ─────────────────────────────────────────────────────── */

function snowWolkeZeichnen() {
  const el = document.getElementById('snowWolke');
  if (!el) return;
  const mobil = matchMedia('(max-width: 640px)').matches;
  const frisch = (SNOW.daten?.gebiete || []).filter((g) => g.alterStunden <= 18);
  const w = snowWolke(frisch, mobil ? 40 : undefined);
  const farbe = { europa: 'r-eu', nordamerika: 'r-na', japan: 'r-jp' };
  el.innerHTML = `<div class="snow-karte-kopf"><h2 class="snow-h2">${snowIcon('cloud-snow')} Schneewolke · 7-Tage-Prognose</h2><span class="snow-meta">Größe = erwarteter Neuschnee · Farbe = Region · antippen öffnet das Gebiet</span></div>
    ${w.eintraege.length ? `<div class="snow-wolke">${w.eintraege.map(({ gebiet: g, stufe }) => `<a href="#" class="${farbe[g.region] || 'r-ww'} s${stufe}" data-snow-gebiet="${esc(g.id)}" title="${esc(snowKurz(g.name))}: ${snowCm(g.f7)} cm in 7 Tagen erwartet">${esc(snowLabelName(g.name))}</a>`).join('')}</div>` : '<div class="snow-meta">Keine Prognose über 0 cm.</div>'}
    <div class="snow-wolke-legende"><span><i class="r-eu"></i>Europa</span><span><i class="r-na"></i>Nordamerika</span><span><i class="r-jp"></i>Japan</span><span><i class="r-ww"></i>Kaukasus, Zentralasien, Anatolien, Asien</span>${w.grenzen.length ? `<span>Stufen ab ${w.grenzen.map((x) => snowCm(x)).join(' · ')} cm</span>` : ''}</div>`;
  el.querySelectorAll('[data-snow-gebiet]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); snowDetail(a.dataset.snowGebiet); }));
}

/* ── Schneekalender ──────────────────────────────────────────────────── */

function snowKalenderAuswahl() {
  const frisch = (SNOW.daten?.gebiete || []).filter((g) => g.alterStunden <= 18);
  const k = SNOW.kalender;
  if (k.modus === 'top10') return [...frisch].sort((a, b) => b.travel - a.travel).slice(0, 10);
  const regionen = snowRegionenBilden(SNOW.daten?.gebiete || [], SNOW.regionKonfig, SNOW.leitWahl, 'n72');
  if (k.modus === 'region') {
    const r = regionen.find((x) => x.id === k.region) || regionen[0];
    k.region = r ? r.id : '';
    return r ? [r.leit, ...r.nummern.map((n) => n.gebiet)] : [];
  }
  // Leitgebiete der Regionen mit mehreren Gebieten, nach Region (stärkste zuerst)
  return regionen.filter((r) => r.mitglieder.length > 1).map((r) => r.leit);
}

async function snowKalenderZeichnen() {
  const el = document.getElementById('snowKalender');
  if (!el) return;
  const k = SNOW.kalender;
  const gebiete = snowKalenderAuswahl();
  const regionen = snowRegionenBilden(SNOW.daten?.gebiete || [], SNOW.regionKonfig, SNOW.leitWahl, 'n72').filter((r) => r.mitglieder.length > 1);
  const kopf = `<div class="snow-karte-kopf"><h2 class="snow-h2">${snowIcon('calendar')} Schneekalender</h2>
      <div class="snow-pillen" role="group" aria-label="Auswahl">
        <button type="button" class="snow-pille" data-snow-kal="leit" aria-pressed="${k.modus === 'leit'}">Leitgebiete</button>
        <button type="button" class="snow-pille" data-snow-kal="top10" aria-pressed="${k.modus === 'top10'}">Top 10 Travel</button>
        <label class="snow-pille snow-pille-wahl${k.modus === 'region' ? ' an' : ''}">Region <select id="snowKalRegion">${regionen.map((r) => `<option value="${esc(r.id)}"${k.modus === 'region' && r.id === k.region ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
      </div></div>`;
  el.innerHTML = kopf + '<div class="spinner">Laden…</div>';
  const binden = () => {
    el.querySelectorAll('[data-snow-kal]').forEach((b) => b.addEventListener('click', () => { k.modus = b.dataset.snowKal; snowKalenderZeichnen(); }));
    el.querySelector('#snowKalRegion')?.addEventListener('change', (e) => { k.modus = 'region'; k.region = e.target.value; snowKalenderZeichnen(); });
  };
  binden();
  let d;
  try {
    const q = new URLSearchParams({ tage: '14', gebiete: gebiete.map((g) => g.id).join(',') });
    if (k.bis) q.set('bis', k.bis);
    d = await apiFetch('/api/snow/kalender?' + q.toString());
  } catch (e) {
    el.innerHTML = kopf + `<div class="snow-meta">Schneekalender nicht abrufbar: ${esc(netzFehlerText(e))}</div>`;
    binden();
    return;
  }
  const wochentag = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('de-DE', { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
  const zurueckMoeglich = d.aeltestes && d.aeltestes < d.von;
  const vorMoeglich = d.bis < d.vorgabeBis;
  const pfeil = (richtung, an, text) => `<button type="button" class="snow-kal-pfeil ${richtung}" data-snow-kal-blatt="${richtung}" ${an ? '' : 'disabled'} aria-label="${text}">${snowIcon('chevron-right')}</button>`;
  const zeilen = gebiete.map((g) => `<button type="button" class="k" data-snow-gebiet="${esc(g.id)}" title="${esc(snowKurz(g.name))}">${esc(snowLabelName(g.name))}</button>${d.tage.map((t) => {
    const z = d.zellen[g.id]?.[t];
    const text = z && z.wert !== null ? `${snowCm(z.wert)} cm` : 'keine Daten';
    return `<div class="${snowKalenderKlasse(z)}${t === d.heute ? ' heute' : ''}" title="${esc(snowLabelName(g.name))} ${snowTag(t)} ${z?.prog || t >= d.heute ? 'Prognose' : 'Analyse'}: ${text}" role="img" aria-label="${esc(snowLabelName(g.name))} ${snowTag(t)}: ${text}"></div>`;
  }).join('')}`).join('');
  el.innerHTML = kopf + `
    <div class="snow-kal-leiste">${pfeil('zurueck', zurueckMoeglich, '7 Tage zurück')}<span>${snowTag(d.von)}–${snowTag(d.bis)} · Analyse links, Prognose gestrichelt · wächst über den Winter</span>${pfeil('vor', vorMoeglich, '7 Tage vor')}</div>
    <div class="snow-kal-scroll"><div class="snow-kal" style="--snow-kal-tage:${d.tage.length}">
      <div></div>${d.tage.map((t) => `<div class="h${t === d.heute ? ' heute' : ''}">${wochentag(t)}<br>${t.slice(8, 10)}.</div>`).join('')}
      ${zeilen || `<div class="snow-meta" style="grid-column:1/-1">Keine Gebiete in dieser Auswahl.</div>`}
    </div></div>
    <div class="snow-legende"><b>cm je Tag</b><span class="snow-skala">${[0, 1, 2, 3, 4, 5].map((s) => `<i class="k${s}"></i>`).join('')}</span><span>&lt; 1 · 1–5 · 5–10 · 10–20 · 20–30 · ≥ 30</span><span><i class="snow-kal-muster p"></i>Prognose</span><span><i class="snow-kal-muster leer"></i>keine Daten</span></div>`;
  binden();
  el.querySelectorAll('[data-snow-kal-blatt]').forEach((b) => b.addEventListener('click', () => {
    k.bis = b.dataset.snowKalBlatt === 'zurueck' ? snowTagePlus(d.bis, -7) : (snowTagePlus(d.bis, 7) >= d.vorgabeBis ? null : snowTagePlus(d.bis, 7));
    snowKalenderZeichnen();
  }));
  el.querySelectorAll('.snow-kal [data-snow-gebiet]').forEach((b) => b.addEventListener('click', () => snowDetail(b.dataset.snowGebiet)));
}

function snowTagePlus(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/* ── Ranglisten ──────────────────────────────────────────────────────── */

const SNOW_SPALTEN = [
  ['rang', 'Rang'], ['name', 'Skigebiet'], ['land', 'Land'], ['n72', 'Neuschnee 72 h'], ['n7', 'Neuschnee 7 Tage'],
  ['f7', 'Prognose 7 Tage'], ['schneehoehe', 'Schneehöhe Berg'], ['lawine', 'Lawine'], ['ski', 'Ski Score'], ['travel', 'Travel Score'],
];

function snowRanglisteZeichnen() {
  const el = document.getElementById('snowRangliste');
  if (!el) return;
  const { feld, ab } = SNOW.sort;
  const liste = snowGefiltert().filter((g) => g.alterStunden <= 18 || SNOW.alle);
  const sortiert = [...liste].sort((a, b) => {
    const x = a[feld]; const y = b[feld];
    if (typeof x === 'string') return ab ? String(y).localeCompare(x) : String(x).localeCompare(y);
    return ab ? (y ?? -1) - (x ?? -1) : (x ?? 1e9) - (y ?? 1e9);
  });
  const zeigen = SNOW.alle ? sortiert : sortiert.slice(0, 10);
  el.innerHTML = `
    <div class="snow-kopf"><h3 class="snow-h2">${SNOW.alle ? 'Alle Skigebiete' : 'Globale Top 10'} <span class="snow-meta">sortiert nach ${esc(SNOW_SPALTEN.find((s) => s[0] === feld)?.[1] || feld)}</span></h3>
      <button type="button" class="btn btn-ghost" id="snowAlle">${SNOW.alle ? 'nur Top 10' : `alle ${liste.length} zeigen`}</button></div>
    <div class="snow-tab-scroll"><table class="snow-tabelle">
      <thead><tr>${SNOW_SPALTEN.map(([k, t]) => `<th data-snow-sort="${k}" ${k === feld ? `aria-sort="${ab ? 'descending' : 'ascending'}"` : ''}>${esc(t)}</th>`).join('')}</tr></thead>
      <tbody>${zeigen.map((g, i) => `<tr class="klickbar" data-snow-gebiet="${esc(g.id)}">
        <td>${i + 1}</td><td>${esc(snowKurz(g.name))}${g.kategorie === 'hidden_gem' ? ` <span class="snow-gem" title="Hidden Gem">${snowIcon('gem')}</span>` : ''}${g.bevorzugt ? ' <span class="snow-bevorzugt" title="bevorzugt">bevorzugt</span>' : ''}${g.alterStunden > 18 ? ' <span class="snow-meta">(veraltet)</span>' : ''}</td><td>${esc(g.land)}</td>
        <td>${snowZelle(g.n72)}</td><td>${snowZelle(g.n7)}</td><td>${snowZelle(g.f7, 'cm', true)}</td>
        <td class="${g.schneehoeheArt === 'modelliert' ? 'modell' : ''}" title="${esc(g.schneehoeheArt || 'fehlt')}">${snowCm(g.schneehoehe)}${g.schneehoeheArt === 'modelliert' ? '*' : ''}</td>
        <td>${typeof g.lawine === 'number' && g.lawine >= 3 ? `<span class="snow-lawine">${esc(g.lawine)}</span>` : esc(g.lawine ?? '–')}</td>
        <td>${snowScore(g.ski)}</td><td>${snowTravel(g.travel)}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="snow-meta">Alle Mengen in cm an der Bezugshöhe. Neuschnee = Modellanalyse, Prognose gestrichelt, * = Schneehöhe nur modelliert (keine Messstation). Lawine ≥ 3 rot.</div>`;
  el.querySelectorAll('[data-snow-sort]').forEach((th) => th.addEventListener('click', () => {
    const f = th.dataset.snowSort === 'rang' ? 'travel' : th.dataset.snowSort;
    SNOW.sort = { feld: f, ab: SNOW.sort.feld === f ? !SNOW.sort.ab : true };
    snowRanglisteZeichnen();
  }));
  document.getElementById('snowAlle').addEventListener('click', () => { SNOW.alle = !SNOW.alle; snowRanglisteZeichnen(); });
  snowDetailLinks(el);
}

function snowRegionalZeichnen() {
  const el = document.getElementById('snowRegional');
  if (!el) return;
  const frisch = snowGefiltert().filter((g) => g.alterStunden <= 18);
  const karte = (titel, xs, hinweis) => `<div class="card"><h3>${titel}</h3>${xs.length ? `<ul class="snow-liste">${xs.map((g) => `<li data-snow-gebiet="${esc(g.id)}" tabindex="0"><span class="n">${esc(snowKurz(g.name))}</span><span class="m">72 h ${snowCm(g.n72)} · 7 T+ ${snowCm(g.f7)} cm · HS ${snowCm(g.schneehoehe)}</span>${snowTravel(g.travel)}</li>`).join('')}</ul>` : '<div class="snow-meta">keine Gebiete im Filter</div>'}${hinweis ? `<div class="snow-meta">${esc(hinweis)}</div>` : ''}</div>`;
  const top = (pred) => frisch.filter(pred).sort((a, b) => b.travel - a.travel).slice(0, 5);
  const gems = frisch.filter((g) => g.kategorie !== 'kern').sort((a, b) => ((b.anomalie ?? 0) + b.travel) - ((a.anomalie ?? 0) + a.travel)).slice(0, 5);
  el.innerHTML = Object.entries(SNOW_REGIONEN).map(([r, n]) => karte(esc(n), top((g) => g.region === r))).join('')
    + karte(`${snowIcon('gem')} Hidden Gems &amp; Extraordinary Destinations`, gems, 'Sortiert nach Anomalie + Travel. Einreise, Sicherheitslage und Liftbetrieb vor Buchung prüfen.');
  snowDetailLinks(el);
}

function snowDetailLinks(wurzel) {
  wurzel.querySelectorAll('[data-snow-gebiet]').forEach((x) => {
    x.addEventListener('click', () => snowDetail(x.dataset.snowGebiet));
    if (x.tagName === 'LI') x.addEventListener('keydown', (e) => { if (e.key === 'Enter') snowDetail(x.dataset.snowGebiet); });
  });
}
document.addEventListener('click', (e) => {
  const x = e.target.closest && e.target.closest('.snow-oben [data-snow-gebiet]');
  if (x) snowDetail(x.dataset.snowGebiet);
});

/* ── Diagramme (SVG, eine Achse, Hover über <title>) ─────────────────── */

function snowLinien(reihen, opt) {
  const B = 640; const H = opt.hoehe || 180; const R = { l: 34, r: 70, o: 10, u: 22 };
  const alle = reihen.flatMap((r) => r.punkte);
  if (!alle.length) return '<div class="snow-meta">noch keine Verlaufsdaten</div>';
  const xs = alle.map((p) => p.x); const x0 = Math.min(...xs); const x1 = Math.max(...xs) || x0 + 1;
  const yMax = opt.yMax ?? Math.max(10, ...alle.map((p) => p.y));
  const X = (x) => R.l + ((x - x0) / Math.max(1, x1 - x0)) * (B - R.l - R.r);
  const Y = (y) => H - R.u - (y / yMax) * (H - R.o - R.u);
  const raster = [0, 0.5, 1].map((f) => `<line class="raster" x1="${R.l}" x2="${B - R.r}" y1="${Y(f * yMax)}" y2="${Y(f * yMax)}"/><text x="${R.l - 4}" y="${Y(f * yMax) + 4}" text-anchor="end">${Math.round(f * yMax)}</text>`).join('');
  const linien = reihen.map((r) => {
    if (!r.punkte.length) return '';
    const d = r.punkte.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
    const letzt = r.punkte[r.punkte.length - 1];
    const punkte = r.punkte.map((p) => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="5" fill="transparent"><title>${esc(r.name)} ${new Date(p.x).toLocaleDateString('de-DE')}: ${Math.round(p.y)}</title></circle>`).join('');
    return `<path class="linie" d="${d}" style="stroke:${r.farbe}"/>${punkte}<text x="${X(letzt.x) + 6}" y="${Y(letzt.y) + 4}">${esc(r.name)}</text>`;
  }).join('');
  const t0 = new Date(x0).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const t1 = new Date(x1).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const legende = reihen.length > 1 ? `<div class="snow-legende">${reihen.map((r) => `<span><i style="background:${r.farbe};border-radius:2px;height:3px"></i>${esc(r.name)}</span>`).join('')}</div>` : '';
  return `<svg class="snow-diagramm" viewBox="0 0 ${B} ${H}" role="img" aria-label="${esc(opt.titel || 'Verlauf')}">${raster}<line class="achse" x1="${R.l}" x2="${B - R.r}" y1="${Y(0)}" y2="${Y(0)}"/>${linien}<text x="${R.l}" y="${H - 4}">${t0}</text><text x="${B - R.r}" y="${H - 4}" text-anchor="end">${t1}</text></svg>${legende}`;
}

/** Tagesbalken: Vergangenheit gefüllt (Modellanalyse), Zukunft als gestrichelter Rahmen (Prognose). */
function snowBalken(tage, heute) {
  if (!tage.length) return '<div class="snow-meta">keine Tageswerte</div>';
  const B = 640; const H = 170; const R = { l: 34, r: 8, o: 10, u: 22 };
  const max = Math.max(10, ...tage.map((t) => t.wert ?? 0));
  const breite = (B - R.l - R.r) / tage.length;
  const Y = (y) => H - R.u - (y / max) * (H - R.o - R.u);
  const balken = tage.map((t, i) => {
    const x = R.l + i * breite + 1;
    const prog = t.datum >= heute;
    const h = t.wert === null ? 0 : Math.max(0, Y(0) - Y(t.wert));
    const beschr = i % Math.ceil(tage.length / 8) === 0 ? `<text x="${x + breite / 2}" y="${H - 6}" text-anchor="middle">${snowTag(t.datum)}</text>` : '';
    return `<rect class="balken${prog ? ' prog' : ''}" x="${x.toFixed(1)}" y="${(Y(0) - h).toFixed(1)}" width="${Math.max(1, breite - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="2"><title>${snowTag(t.datum)} ${prog ? 'Prognose' : 'Modellanalyse'}: ${t.wert === null ? 'fehlt' : Math.round(t.wert) + ' cm'}</title></rect>${beschr}`;
  }).join('');
  const raster = [0, 0.5, 1].map((f) => `<line class="raster" x1="${R.l}" x2="${B - R.r}" y1="${Y(f * max)}" y2="${Y(f * max)}"/><text x="${R.l - 4}" y="${Y(f * max) + 4}" text-anchor="end">${Math.round(f * max)}</text>`).join('');
  return `<svg class="snow-diagramm" viewBox="0 0 ${B} ${H}" role="img" aria-label="Neuschnee je Tag in cm">${raster}${balken}</svg>
    <div class="snow-legende"><span><i style="background:var(--snow-3);border-radius:2px"></i>Neuschnee (Modellanalyse)</span><span><i class="ring" style="border-radius:2px"></i>Prognose (Median der Modelle)</span><span>cm je Tag</span></div>`;
}

/* ── Detailansicht ───────────────────────────────────────────────────── */

async function snowDetail(id) {
  snowAdresse('gebiet', id);
  if (SNOW.karte) { SNOW.karte.remove(); SNOW.karte = null; SNOW.schicht = null; }
  const c = document.getElementById('content');
  c.innerHTML = '<div class="spinner">Laden…</div>';
  let d;
  try { d = await apiFetch('/api/snow/gebiet/' + encodeURIComponent(id)); }
  catch (e) { c.innerHTML = '<div class="empty">Gebiet nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>'; return; }
  const g = d.gebiet; const b = d.bewertung; const k = b?.kennzahlen; const z = d.zuordnung || {};
  const heute = k?.datum || new Date().toISOString().slice(0, 10);
  // Tageswerte: Vergangenheit aus ECMWF-Analyse, Zukunft Median aus dem jüngsten Lauf
  const vergangen = d.verlauf.beobachtungen.filter((x) => x.quelle === 'om:ecmwf_ifs025' && x.datum < heute).slice(-14).map((x) => ({ datum: x.datum, wert: x.neuschnee_cm }));
  const progJeTag = {};
  for (const p of d.verlauf.prognosen) (progJeTag[p.datum] ||= []).push(p.neuschnee_cm);
  const median = (xs) => { const a = xs.filter((x) => x !== null).sort((p, q) => p - q); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; };
  const zukunft = Object.keys(progJeTag).sort().slice(0, 14).map((datum) => ({ datum, wert: median(progJeTag[datum]) }));
  const verlauf = d.verlauf.bewertungen.map((x) => ({ x: Date.parse(x.berechnet_at), ski: x.ski_score, travel: x.travel_score }));
  const hsReihen = {};
  for (const x of d.verlauf.beobachtungen) if (x.schneehoehe_cm !== null) (hsReihen[x.quelle] ||= []).push({ x: Date.parse(x.datum), y: x.schneehoehe_cm });
  const hsNamen = Object.keys(hsReihen).filter((q) => !q.startsWith('om:') || q === 'om:ecmwf_ifs025');
  const teilTabelle = (titel, teile) => teile ? `<details><summary>${esc(titel)}</summary><table class="snow-tabelle"><tr><th style="text-align:left">Teil</th><th>Gewicht</th><th>Wert</th><th style="text-align:left">Grundlage</th></tr>${Object.entries(teile).map(([n, t]) => `<tr><td style="text-align:left">${esc(n)}</td><td>${esc(typeof t.gewicht === 'number' ? Math.round(t.gewicht * 100) / 100 : t.gewicht)}</td><td>${t.wert === null ? 'fehlt' : Math.round(t.wert * 100)}</td><td style="text-align:left;white-space:normal">${esc(t.text)}</td></tr>`).join('')}</table></details>` : '';
  const progTabelle = Object.keys(progJeTag).sort().slice(0, 14).map((datum) => {
    const zeilen = d.verlauf.prognosen.filter((p) => p.datum === datum);
    const m = (f) => median(zeilen.map((p) => p[f]));
    return `<tr><td style="text-align:left">${snowTag(datum)}</td><td>${zeilen.map((p) => `<span title="${esc(d.modellNamen[p.modell] || p.modell)}">${snowCm(p.neuschnee_cm)}</span>`).join(' / ')}</td><td>${snowCm(m('temp_min'))} / ${snowCm(m('temp_max'))}</td><td>${m('nullgrad_m') === 0 ? 'am Boden' : snowCm(m('nullgrad_m'))}</td><td>${snowCm(m('boeen_max_kmh'))}</td><td>${snowCm(m('bewoelkung_tag'))}</td></tr>`;
  }).join('');
  const fenster = b?.begruendung?.fenster;
  c.innerHTML = `<div class="snow-seite snow-detail">
    <div class="card">
      <button type="button" class="btn btn-ghost" id="snowZurueck">← Übersicht</button>
      <div class="snow-kopf"><h2>${esc(g.name)}</h2><span class="snow-meta">${esc(g.land)} · ${esc(SNOW_REGIONEN[g.region] || g.region)} · ${esc(g.kategorie === 'hidden_gem' ? 'Hidden Gem' : g.kategorie)} · ${esc(g.tal)}–${esc(g.berg)} m, Bezugshöhe ${esc(d.hoeheBezug)} m</span></div>
      ${b ? `<div class="snow-meta">Bewertet ${fmtDT(b.berechnet_at)}${b.alterStunden > 18 ? ' – <b>veraltet</b>' : ''} · Datenqualität ${esc(b.datenqualitaet)}/100 · Prognosesicherheit ${b.sicherheit ?? '–'}/100</div>` : '<div class="snow-warn">Noch keine Bewertung.</div>'}
      ${b ? `<div class="snow-scores">
        <div class="snow-sc ski"><small>${snowIcon('mountain-snow')} Snow &amp; Ski</small><b>${snowWertText(b.ski)}</b><span>Piste ${snowWertText(b.piste)} · Tiefschnee ${snowWertText(b.tiefschnee)}</span></div>
        <div class="snow-sc travel"><small>${snowIcon('plane')} Travel Opportunity</small><b>${snowWertText(b.travel)}</b><span>${b.fern ? 'Fernreise' : 'Europa'} · Schwelle ${esc(b.fern ? (SNOW.daten?.schwellen?.travelMinFern ?? 78) : (SNOW.daten?.schwellen?.travelMin ?? 72))}</span></div>
        <div class="snow-sc anom"><small>${snowIcon('gem')} Außergewöhnlichkeit</small><b>${snowWertText(b.anomalie)}</b><span>Anomalie gegenüber dem Mittel</span></div>
      </div>
      <div class="snow-werte">
        <div class="snow-wt"><small>${snowIcon('cloud-snow')} Neuschnee</small><b>${snowCm(k.modell.n24)} · ${snowCm(k.modell.n72)} · ${snowCm(k.modell.n7)}</b><span>24 h · 72 h · 7 T, cm (modelliert)</span></div>
        <div class="snow-wt prog"><small>${snowIcon('snowflake')} Prognose</small><b>${snowCm(k.modell.f24)} · ${snowCm(k.modell.f72)} · ${snowCm(k.modell.f7)}</b><span>24 h · 3 T · 7 T, cm · Trend 8–14 T: ${snowCm(k.modell.f8bis14)}</span></div>
        <div class="snow-wt"><small>${snowIcon('mountain')} Schneehöhe</small><b>${snowCm(b.schneehoehe)} cm</b><span>${esc(b.schneehoeheArt || 'fehlt')}</span></div>
        <div class="snow-wt${typeof k.lawine.stufe === 'number' && k.lawine.stufe >= 3 ? ' err' : ''}"><small>${snowIcon('alert-triangle')} Lawinenstufe</small><b>${k.lawine.stufe ?? '–'}</b><span>${esc(k.lawine.quelle || (k.lawine.dienstVorhanden ? '' : 'kein Dienst'))} ${esc(k.lawine.region || '')}</span></div>
        <div class="snow-wt"><small>${snowIcon('calendar')} Bestes Skifenster</small><b>${snowTag(fenster?.anreiseTag)} → ${snowTag(fenster?.besterTag)}</b><span>${esc(fenster?.guteTage ?? 0)} gute Tage · Aufenthalt ${esc(fenster?.aufenthaltTage ?? '–')} T</span></div>
      </div>` : ''}
      ${b && (b.deckel.length || b.hinweise.length) ? `<div class="snow-hinweis">${[...b.deckel, ...b.hinweise].map((x) => `• ${esc(x)}`).join('<br>')}</div>` : ''}
    </div>
    <div class="snow-raster" style="margin-top:12px">
      <div class="card"><h3>Neuschnee je Tag</h3>${snowBalken([...vergangen, ...zukunft], heute)}</div>
      <div class="card"><h3>Bewertungsverlauf</h3>${snowLinien([
        { name: 'Ski', farbe: 'var(--snow-4)', punkte: verlauf.map((v) => ({ x: v.x, y: v.ski })) },
        { name: 'Travel', farbe: 'var(--ice)', punkte: verlauf.map((v) => ({ x: v.x, y: v.travel })) }], { yMax: 100, titel: 'Ski und Travel Score' })}</div>
      <div class="card"><h3>Schneehöhe (cm)</h3>${snowLinien(hsNamen.map((q, i) => ({ name: q.startsWith('om:') ? 'Modell ECMWF' : `Messung ${q.split(':')[0].toUpperCase()}`, farbe: ['var(--snow-4)', 'var(--navy)', 'var(--snow-2)'][i % 3], punkte: hsReihen[q].sort((a, b) => a.x - b.x) })), { titel: 'Schneehöhe' })}
        <div class="snow-meta">${z.station ? `Messstation ${esc(z.station.name)} (${esc(z.station.hoehe)} m, ${esc(z.station.km)} km entfernt, Netz ${esc(z.station.netz.toUpperCase())})` : 'Keine Messstation im Umkreis – Schneehöhe nur modelliert.'}</div></div>
    </div>
    <div class="card" style="margin-top:12px"><h3 style="margin:0 0 6px;font-size:15px">Prognose 14 Tage (jüngster Lauf)</h3>
      <div style="overflow-x:auto"><table class="snow-tabelle"><tr><th style="text-align:left">Tag</th><th>Neuschnee cm (ECMWF / GFS / ICON)</th><th>Temp. min / max °C</th><th>Nullgrad m</th><th>Böen km/h</th><th>Bewölkung %</th></tr>${progTabelle || '<tr><td colspan="6">keine Prognose</td></tr>'}</table></div>
      <div class="snow-meta">Werte an ${esc(d.hoeheBezug)} m. Tage 8–14 sind Trend mit hoher Unsicherheit. Spannweite der Modelle = Unsicherheit.</div>
      ${fenster?.tage ? `<details><summary>Skifenster je Tag</summary><ul>${fenster.tage.map((t) => `<li>${snowTag(t.datum)}: ${t.powder ? `<span class="snow-tag-gut">${snowIcon('snowflake')} Powder</span> ` : t.gut ? '<span class="snow-tag-gut">gut</span> ' : '<span class="snow-tag-nein">nein</span> '}${esc(t.grund)}</li>`).join('')}</ul></details>` : ''}
    </div>
    <div class="card" style="margin-top:12px"><h3 style="margin:0 0 6px;font-size:15px">Nachvollziehbarkeit der Bewertung</h3>
      ${b ? teilTabelle(`Piste ${b.piste} (Abdeckung ${b.begruendung.abdeckung?.piste ?? '–'} %)`, b.begruendung.piste)
        + teilTabelle(`Tiefschnee ${b.tiefschnee} (Abdeckung ${b.begruendung.abdeckung?.tiefschnee ?? '–'} %)`, b.begruendung.tiefschnee)
        + teilTabelle(`Travel ${b.travel} (Abdeckung ${b.begruendung.abdeckung?.travel ?? '–'} %)`, b.begruendung.travel)
        + teilTabelle(`Anomalie ${b.anomalie ?? 'fehlt'}`, b.begruendung.anomalie) : ''}
      <div class="snow-meta">Score = gewichtetes Mittel der vorhandenen Teile × (0,6 + 0,4 × Abdeckung). Fehlende Teile zählen nicht als 0. Regeln: docs/snow-monitor.md.</div>
      ${d.verlauf.pruefung.length ? `<details><summary>Prognosegüte ECMWF (Prognose vs. spätere Analyse)</summary><table class="snow-tabelle"><tr><th style="text-align:left">Tag</th><th>Vorlauf</th><th>Prognose cm</th><th>Eingetreten cm</th></tr>${d.verlauf.pruefung.slice(-20).map((p) => `<tr><td style="text-align:left">${snowTag(p.datum)}</td><td>${esc(p.horizont_tage)} T</td><td>${snowCm(p.prognose)}</td><td>${snowCm(p.eingetreten)}</td></tr>`).join('')}</table></details>` : ''}
    </div>
    <div class="card" style="margin-top:12px"><h3 style="margin:0 0 6px;font-size:15px">Anreise, Links, Quellen</h3>
      <div>${esc(g.anreise)} · Flughäfen ${esc((g.flughafen || []).join(', ') || '–')} · ca. ${esc(g.reiseStunden)} h ab Tuttlingen</div>
      <div>Gelände: Pisten ${esc(g.piste)}/5 · Freeride ${esc(g.freeride)}/5 · Größe ${esc(g.groesse)}/5 · Infrastruktur ${esc(g.infrastruktur)}/5 · ${g.pistenKm ? `${esc(g.pistenKm)} Pistenkilometer` : g.flaecheAcres ? `${esc(g.flaecheAcres)} acres` : ''}${g.lifte ? ` · ${esc(g.lifte)} Lifte` : ''} · Saison ${esc(g.saison[0])} bis ${esc(g.saison[1])}</div>
      <ul>
        <li><a href="${esc(d.links.offiziell)}" target="_blank" rel="noopener">Offizielle Seite (Schneebericht, Lift- und Pistenstatus, Webcams)</a></li>
        ${d.links.lawine ? `<li><a href="${esc(d.links.lawine)}" target="_blank" rel="noopener">Lawinenwarndienst</a></li>` : ''}
        ${d.links.station ? `<li><a href="${esc(d.links.station)}" target="_blank" rel="noopener">Messstation</a></li>` : ''}
        <li><a href="${esc(d.links.webcams)}" target="_blank" rel="noopener">Webcams suchen</a></li>
      </ul>
      <div class="snow-meta">Quellen: Open-Meteo (ECMWF IFS, NOAA GFS, DWD ICON; CC BY 4.0), ERA5 (Copernicus) für die Klimatologie${z.station ? `, ${esc(z.station.netz.toUpperCase())}-Messnetz` : ''}${k?.lawine?.quelle ? `, ${esc(k.lawine.quelle)}` : ''}. Lift- und Pistenstatus sind nicht maschinenlesbar verfügbar – bitte über den Betreiber prüfen. Stammdaten sind Richtwerte.</div>
    </div></div>`;
  document.getElementById('snowZurueck').addEventListener('click', () => { snowAdresse('gebiet', null); SNOW.unterreiter = 'uebersicht'; snowZeige('uebersicht'); });
}

/* ── Saison ──────────────────────────────────────────────────────────── */

async function snowSaison() {
  const d = await apiFetch('/api/snow/saison');
  const el = document.getElementById('snowInhalt');
  const regionen = Object.keys(SNOW_REGIONEN);
  const reihen = (feld) => regionen.map((r) => ({
    name: SNOW_REGIONEN[r], farbe: `var(--snow-reg-${r})`,
    punkte: d.regionen.filter((x) => x.region === r && x[feld] !== null).map((x) => ({ x: Date.parse(x.tag), y: x[feld] })),
  }));
  const gebiete = [...d.gebiete].map((g) => ({ ...g, verh: g.mittel ? g.summe / g.mittel : null })).sort((a, b) => (b.verh ?? -1) - (a.verh ?? -1));
  el.innerHTML = `
    <div class="snow-raster">
      <div class="card"><h3>Travel Score je Region (Mittel)</h3>${snowLinien(reihen('travel'), { yMax: 100, titel: 'Travel Score je Region' })}</div>
      <div class="card"><h3>Ski Score je Region (Mittel)</h3>${snowLinien(reihen('ski'), { yMax: 100, titel: 'Ski Score je Region' })}</div>
      <div class="card"><h3>Neuschnee 7 Tage je Region (Mittel, cm)</h3>${snowLinien(reihen('n7'), { titel: 'Neuschnee 7 Tage je Region' })}</div>
    </div>
    <div class="card" style="margin-top:12px">
      <h3 style="margin:0 0 6px;font-size:15px">Saison ${esc(d.saison)}: Schneefall bisher gegenüber dem Mittel 2011–2026</h3>
      ${gebiete.length ? `<div style="overflow-x:auto"><table class="snow-tabelle"><tr><th>#</th><th>Skigebiet</th><th>Region</th><th>bis</th><th>Saison bisher cm</th><th>Mittel cm</th><th>Anteil</th></tr>
        ${gebiete.map((g, i) => `<tr class="klickbar" data-snow-gebiet="${esc(g.gebiet)}"><td>${i + 1}</td><td>${esc(snowKurz(g.name))}</td><td>${esc(SNOW_REGIONEN[g.region] || g.region)}</td><td>${snowTag(g.bis)}</td><td>${snowCm(g.summe)}</td><td>${snowCm(g.mittel)}</td><td>${g.verh === null ? '–' : snowScore(Math.round(g.verh * 100)).replace(/>(\d+)</, '>$1 %<')}</td></tr>`).join('')}</table></div>` : '<div class="snow-meta">Noch keine Saisonwerte (benötigt Klimatologie und ERA5-Saisonreihe).</div>'}
      <div class="snow-meta">Quelle beider Spalten: ERA5-Reanalyse (Open-Meteo-Archiv) an der Bezugshöhe, ~6 Tage Verzug. Vergleich nur innerhalb eines Gebiets belastbar. Prognosegüte je Gebiet: Detailansicht.</div>
    </div>`;
  snowDetailLinks(el);
}

/* ── Briefings ───────────────────────────────────────────────────────── */

async function snowBriefings() {
  const el = document.getElementById('snowInhalt');
  const { briefings } = await apiFetch('/api/snow/briefings');
  const gewaehlt = Number(new URLSearchParams(location.search).get('briefing')) || briefings[0]?.id;
  el.innerHTML = `<div class="card"><label class="snow-filter">Snow Briefing <select id="snowBriefWahl">${briefings.map((b) => `<option value="${b.id}"${b.id === gewaehlt ? ' selected' : ''}>${esc(b.titel || '#' + b.id)}${b.art === 'test' ? ' (Test)' : ''} – ${fmtDT(b.erstellt_at)}</option>`).join('')}</select></label><div id="snowBrief">${briefings.length ? '<div class="spinner">Laden…</div>' : '<div class="empty">Noch kein Snow Briefing. Regulär Montag und Donnerstag früh (einstellbar).</div>'}</div></div>`;
  const sel = document.getElementById('snowBriefWahl');
  if (sel) sel.addEventListener('change', () => { snowAdresse('briefing', sel.value); snowBriefingZeigen(Number(sel.value)); });
  if (gewaehlt) await snowBriefingZeigen(gewaehlt);
}

async function snowBriefingZeigen(id) {
  const el = document.getElementById('snowBrief');
  const b = await apiFetch('/api/snow/briefing/' + id);
  const i = b.inhalt;
  const zeile = (z) => `<li data-snow-gebiet="${esc(z.id)}" style="cursor:pointer">${esc(snowKurz(z.name))} (${esc(z.land)}) – 72 h ${snowCm(z.n72)} · 7 T ${snowCm(z.n7)} · Prognose 7 T <i>${snowCm(z.f7)}</i> cm · HS ${snowCm(z.schneehoehe)} · Ski ${esc(z.ski)} · Travel ${esc(z.travel)}${z.anomalie !== null ? ` · Anomalie ${esc(z.anomalie)}` : ''}</li>`;
  const liste = (xs) => xs.length ? `<ul>${xs.map(zeile).join('')}</ul>` : '<div class="snow-meta">keine</div>';
  el.innerHTML = `<div class="snow-briefing">
    <h2 style="font-size:18px;margin:12px 0 4px">${esc(i.titel)}${b.art === 'test' ? ' – TEST' : ''}</h2>
    <div class="snow-meta">Erstellt ${fmtDT(b.erstellt_at)} · Daten ${fmtDT(i.datenstand.bewertetUm)} · ${esc(i.datenstand.gebiete)} Gebiete mit frischen Daten · Zustellung: ${esc(b.zustellung?.modus || '–')}${b.zustellung?.telegram ? ` · Telegram ${esc(String(b.zustellung.telegram).startsWith('fehler') ? b.zustellung.telegram : fmtDT(b.zustellung.telegram))}` : ''}${b.im_morgenbriefing_at ? ` · im Morgenbriefing ${fmtDT(b.im_morgenbriefing_at)}` : ''}</div>
    ${i.datenstand.quellenAusfall.length ? `<div class="snow-warn">Quellen ausgefallen: ${esc(i.datenstand.quellenAusfall.join(', '))}</div>` : ''}
    ${i.datenstand.veraltet.length ? `<div class="snow-warn">Veraltet: ${esc(i.datenstand.veraltet.slice(0, 8).join(', '))}</div>` : ''}
    <h3>A · Zusammenfassung</h3>
    <div class="snow-option"><b>Empfehlung:</b> ${esc(i.a.empfehlung)}<br><b>Handlungsbedarf:</b> ${esc(i.a.handlungsbedarf)}</div>
    ${i.ki ? `<p><b>Einordnung (KI, nur aus den Zahlen):</b> ${esc(i.ki)}</p>` : ''}
    <div><b>Viel Neuschnee (72 h):</b> ${liste(i.a.schneefall)}</div>
    <div><b>Größere Schneefälle erwartet (7 T):</b> ${liste(i.a.bevorstehend)}</div>
    <h3>B · Grafische Übersicht</h3>
    ${snowBalkenVergleich(i.c)}
    <h3>C · Globale Top 10</h3>${liste(i.c)}
    <h3>D · Regionale Empfehlungen</h3>
    ${Object.entries(i.d).map(([r, xs]) => `<div><b>${esc(SNOW_REGIONEN[r] || r)}</b>${liste(xs)}</div>`).join('')}
    <h3>E · Hidden Gems & Extraordinary Destinations</h3><div class="snow-meta">${esc(i.e.hinweis)}</div>${i.e.zeilen.length ? liste(i.e.zeilen) : ''}
    <h3>F · Konkrete Reiseoptionen</h3>
    ${i.f.length ? i.f.map((o) => `<div class="snow-option"><b>${esc(o.name)} (${esc(o.land)})</b> – Dringlichkeit ${esc(o.dringlichkeit)}<br>
      ${esc(o.grund)}<br>Anreise ${snowTag(o.anreiseTag)} · bester Tag ${snowTag(o.besterTag)} · ${esc(o.fenster)} · Aufenthalt ${esc(o.aufenthalt)}<br>
      Anreise: ${esc(o.anreise)}<br>Eignung: ${esc(o.eignung)}${o.risiken.length ? `<br>Risiken: ${o.risiken.map(esc).join('; ')}` : ''}</div>`).join('') : '<div class="snow-option">Derzeit keine besonders attraktive Reisegelegenheit über der Schwelle. Keine Reise empfohlen.</div>'}
    <h3>G · Veränderungen seit dem letzten Bericht${i.g.seit ? ` (${fmtDT(i.g.seit)})` : ''}</h3>
    ${i.g.seit ? `<ul><li><b>Verbessert:</b> ${esc(i.g.besser.join('; ') || 'keine wesentlichen')}</li><li><b>Verschlechtert:</b> ${esc(i.g.schlechter.join('; ') || 'keine wesentlichen')}</li><li><b>Prognosen vs. eingetreten:</b> ${esc(i.g.prognosen.join('; ') || '–')}</li><li><b>Neue Gelegenheiten:</b> ${esc(i.g.neu.join('; ') || 'keine')}</li></ul>` : '<div class="snow-meta">Erster Bericht – kein Vergleich.</div>'}
    ${i.enso ? `<h3>ENSO (Hintergrund)</h3><div>${esc(i.enso.status || '')}${i.enso.oni ? ` · ONI ${esc(i.enso.oni)}` : ''}</div><div class="snow-meta">${esc(i.enso.synopsis || '')}</div>` : ''}
  </div>`;
  snowDetailLinks(el);
}

/** Abschnitt B: gefallen (Fläche) und erwartet (Ring) je Top-Gebiet als waagerechte Balken. */
function snowBalkenVergleich(zeilen) {
  const xs = zeilen.slice(0, 10);
  if (!xs.length) return '<div class="snow-meta">keine Daten</div>';
  const max = Math.max(20, ...xs.flatMap((z) => [z.n7 ?? 0, z.f7 ?? 0]));
  const B = 640; const zeileH = 22; const L0 = 150; const H = xs.length * zeileH * 2 + 10;
  const W = (v) => ((v ?? 0) / max) * (B - L0 - 50);
  const teile = xs.map((z, i) => {
    const y = 6 + i * zeileH * 2;
    return `<text x="${L0 - 6}" y="${y + 14}" text-anchor="end">${esc(snowKurz(z.name).slice(0, 22))}</text>
      <rect class="balken" x="${L0}" y="${y}" width="${W(z.n7).toFixed(1)}" height="16" rx="2"><title>${esc(z.name)}: 7 T gefallen ${snowCm(z.n7)} cm</title></rect><text x="${L0 + W(z.n7) + 4}" y="${y + 13}">${snowCm(z.n7)}</text>
      <rect class="balken prog" x="${L0}" y="${y + 18}" width="${W(z.f7).toFixed(1)}" height="16" rx="2"><title>${esc(z.name)}: 7 T erwartet ${snowCm(z.f7)} cm</title></rect><text x="${L0 + W(z.f7) + 4}" y="${y + 31}">${snowCm(z.f7)}</text>`;
  }).join('');
  return `<svg class="snow-diagramm" viewBox="0 0 ${B} ${H}" role="img" aria-label="Neuschnee gefallen und erwartet, Top 10">${teile}</svg>
    <div class="snow-legende"><span><i style="background:var(--snow-3);border-radius:2px"></i>gefallen 7 Tage (Modellanalyse)</span><span><i class="ring" style="border-radius:2px"></i>erwartet 7 Tage (Prognose)</span><span>cm</span></div>`;
}

/* ── Einstellungen ───────────────────────────────────────────────────── */

async function snowEinstellungen() {
  const el = document.getElementById('snowInhalt');
  const [{ einstellungen: e, vorgabe }] = await Promise.all([apiFetch('/api/snow/einstellungen'), snowRegionenLaden()]);
  if (!SNOW.daten) { try { SNOW.daten = await apiFetch('/api/snow/uebersicht'); } catch (err) { /* Namen fallen auf Kennungen zurück */ } }
  const namen = Object.fromEntries((SNOW.daten?.gebiete || []).map((g) => [g.id, g.name]));
  const leitRegionen = (SNOW.regionKonfig?.regionen || []).filter((r) => (r.mitglieder || []).length > 1);
  const tage = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const zahl = (id, wert, min, max, schritt = 1) => `<input type="number" id="${id}" value="${esc(wert)}" min="${min}" max="${max}" step="${schritt}">`;
  const t = e.gewichte.travel;
  el.innerHTML = `<form class="card snow-einstellungen" id="snowForm">
    <fieldset><legend>Snow Briefing</legend>
      <label>Berichtstage ${tage.map((n, i) => `<label style="margin:0"><input type="checkbox" name="tag" value="${i + 1}"${e.berichtTage.includes(i + 1) ? ' checked' : ''}> ${n}</label>`).join('')}</label>
      <label>Zustellung <select id="snowZust">${[['briefing', 'im Morgenbriefing von Hans Dampf (Kurzzeile + Dashboard)'], ['telegram', 'eigenes Snow Briefing per Telegram'], ['beide', 'beides'], ['aus', 'aus (nur Dashboard)']].map(([v, n]) => `<option value="${v}"${e.zustellung === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <label><input type="checkbox" id="snowKi"${e.ki ? ' checked' : ''}> KI-Einordnung im Bericht (Anthropic; ohne KI bleibt der Bericht vollständig)</label>
      <div class="snow-meta">Erstellt im Morgenlauf 05:15 Berlin an den Berichtstagen.</div>
    </fieldset>
    <fieldset><legend>Powder Alerts (eigene Telegram-Nachricht)</legend>
      <label><input type="checkbox" id="snowAlAktiv"${e.alarm.aktiv ? ' checked' : ''}> aktiv</label>
      <label>Neuschnee 72 h ab ${zahl('snowA72', e.alarm.neuschnee72Cm, 10, 300)} cm · 7 Tage ab ${zahl('snowA7', e.alarm.neuschnee7Cm, 20, 500)} cm</label>
      <label>Travel Score ab ${zahl('snowATr', e.alarm.travelMin, 30, 100)} (Europa) · ${zahl('snowATrF', e.alarm.travelMinFern, 30, 100)} (Fernreise) · Anomalie ab ${zahl('snowAAn', e.alarm.anomalieMin, 30, 100)}</label>
      <label>Höchstens ${zahl('snowAMax', e.alarm.maxNachrichtenProTag, 0, 10)} Nachrichten je Tag · gleiche Wetterlage frühestens nach ${zahl('snowASperre', e.alarm.sperrTage, 1, 30)} Tagen erneut</label>
    </fieldset>
    <fieldset><legend>Gebiete</legend>
      <label>Bevorzugt (Kennungen, Komma) <input type="text" id="snowBev" value="${esc(e.bevorzugt.join(', '))}"></label>
      <label>Ausgeschlossen <input type="text" id="snowAus" value="${esc(e.ausgeschlossen.join(', '))}"></label>
      <div class="snow-meta">Kennungen siehe Adresse der Detailansicht (z. B. zermatt, niseko). Neue Gebiete: Eintrag in src/modules/snow/stammdaten.json (Agent-Repo).</div>
    </fieldset>
    <fieldset><legend>Gewichtung</legend>
      <label>Anteil Tiefschnee am Snow & Ski Score ${zahl('snowGT', e.gewichte.tiefschneeAnteil, 0, 1, 0.05)} (Rest Piste)</label>
      <label>Travel Score: Ski ${zahl('snowW1', t.ski, 0, 1, 0.01)} Fenster ${zahl('snowW2', t.fenster, 0, 1, 0.01)} Größe ${zahl('snowW3', t.groesse, 0, 1, 0.01)} Erreichbarkeit ${zahl('snowW4', t.erreichbarkeit, 0, 1, 0.01)} Sicherheit ${zahl('snowW5', t.sicherheit, 0, 1, 0.01)} Besonderheit ${zahl('snowW6', t.besonderheit, 0, 1, 0.01)}</label>
      <div class="snow-meta">Vorgabe: Tiefschnee ${vorgabe.gewichte.tiefschneeAnteil}; Travel ${Object.values(vorgabe.gewichte.travel).join(' / ')}. Gewichte werden relativ verrechnet.</div>
    </fieldset>
    <button type="submit" class="btn btn-primary">Speichern</button> <span id="snowGespeichert" class="snow-meta" role="status"></span>
  </form>
  <form class="card snow-einstellungen" id="snowLeitForm" style="margin-top:12px">
    <fieldset><legend>Leitgebiete der Weltkarte</legend>
      <div class="snow-meta">Je Skiregion wird ein Gebiet mit Namen beschriftet, die übrigen erscheinen nummeriert. Vorgabe aus public/js/snow-regionen.json; Regionen mit nur einem Gebiet fehlen hier.</div>
      <div class="snow-leit-wahl">${leitRegionen.map((r) => `<label>${esc(r.name)} <select data-snow-leit-region="${esc(r.id)}">${r.mitglieder.map((id) => `<option value="${esc(id)}"${(SNOW.leitWahl[r.id] || r.leit) === id ? ' selected' : ''}>${esc(snowKurz(namen[id] || id))}${id === r.leit ? ' (Vorgabe)' : ''}</option>`).join('')}</select></label>`).join('')}</div>
    </fieldset>
    <button type="submit" class="btn btn-primary">Leitgebiete speichern</button> <span id="snowLeitGespeichert" class="snow-meta" role="status"></span>
  </form>`;
  const ids = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);
  const n = (id) => Number(document.getElementById(id).value);
  document.getElementById('snowForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const neu = {
      berichtTage: [...document.querySelectorAll('input[name="tag"]:checked')].map((x) => Number(x.value)),
      zustellung: document.getElementById('snowZust').value, ki: document.getElementById('snowKi').checked,
      alarm: { aktiv: document.getElementById('snowAlAktiv').checked, neuschnee72Cm: n('snowA72'), neuschnee7Cm: n('snowA7'), travelMin: n('snowATr'), travelMinFern: n('snowATrF'), anomalieMin: n('snowAAn'), maxNachrichtenProTag: n('snowAMax'), sperrTage: n('snowASperre') },
      bevorzugt: ids(document.getElementById('snowBev').value), ausgeschlossen: ids(document.getElementById('snowAus').value),
      gewichte: { tiefschneeAnteil: n('snowGT'), travel: { ski: n('snowW1'), fenster: n('snowW2'), groesse: n('snowW3'), erreichbarkeit: n('snowW4'), sicherheit: n('snowW5'), besonderheit: n('snowW6') } },
    };
    const status = document.getElementById('snowGespeichert');
    try {
      await snowSchreiben('/api/snow/einstellungen', 'PUT', neu);
      status.textContent = 'Gespeichert ' + new Date().toLocaleTimeString('de-DE') + ' – wirkt ab dem nächsten Lauf.';
    } catch (e) { status.textContent = 'Nicht gespeichert: ' + e.message; }
  });
  document.getElementById('snowLeitForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const leitgebiete = {};
    // nur Abweichungen von der Vorgabe speichern, damit Änderungen der Datei wirksam bleiben
    document.querySelectorAll('[data-snow-leit-region]').forEach((sel) => {
      const r = leitRegionen.find((x) => x.id === sel.dataset.snowLeitRegion);
      if (r && sel.value !== r.leit) leitgebiete[r.id] = sel.value;
    });
    const status = document.getElementById('snowLeitGespeichert');
    try {
      SNOW.leitWahl = (await snowSchreiben('/api/snow/leitgebiete', 'PUT', { leitgebiete })).leitgebiete || {};
      status.textContent = 'Gespeichert ' + new Date().toLocaleTimeString('de-DE') + ' – gilt sofort auf der Karte.';
    } catch (e) { status.textContent = 'Nicht gespeichert: ' + e.message; }
  });
}

/** Schreibende Anfrage mit CSRF; Token erst NACH dem ersten Datenabruf holen (Falle aus CLAUDE.md, Wiki). */
async function snowSchreiben(url, methode, body) {
  const holeToken = async () => (await apiFetch('/api/csrf-refresh')).token;
  if (!SNOW.csrf) SNOW.csrf = await holeToken();
  const senden = (token) => fetch('/dashboard' + url + '?token=' + encodeURIComponent(TOKEN), {
    method: methode, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token }, body: JSON.stringify(body),
  });
  let res = await senden(SNOW.csrf);
  if (res.status === 403) { SNOW.csrf = await holeToken(); res = await senden(SNOW.csrf); }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

/* ── Datenstatus ─────────────────────────────────────────────────────── */

async function snowStatus() {
  const el = document.getElementById('snowInhalt');
  const d = await apiFetch('/api/snow/status');
  el.innerHTML = `
    <div class="card"><h3 style="margin:0 0 6px;font-size:15px">Letzter Erfolg je Quelle</h3>
      <div class="snow-chips">${Object.entries(d.letzteErfolge).map(([q, t]) => `<span class="snow-chip ${(Date.now() - Date.parse(t)) > 36 * 3600e3 ? 'alt' : 'ok'}">${esc(q)}: ${fmtDT(t)}</span>`).join('') || '<span class="snow-meta">noch keine</span>'}</div></div>
    <div class="card" style="margin-top:12px"><h3 style="margin:0 0 6px;font-size:15px">Läufe</h3>
      <div style="overflow-x:auto"><table class="snow-tabelle"><tr><th>#</th><th>Art</th><th>Start</th><th>Ende</th><th>Status</th><th style="text-align:left">Zusammenfassung</th></tr>
      ${d.laeufe.map((l) => `<tr><td>${esc(l.id)}</td><td>${esc(l.art)}</td><td>${fmtDT(l.gestartet_at)}</td><td>${l.beendet_at ? fmtDT(l.beendet_at) : 'läuft'}</td><td>${esc(l.status)}</td><td style="text-align:left;white-space:normal">${esc(l.zusammenfassung || '')}</td></tr>`).join('')}</table></div></div>
    <div class="card" style="margin-top:12px"><h3 style="margin:0 0 6px;font-size:15px">Fehlerprotokoll (letzte 40)</h3>
      ${d.fehler.length ? `<div style="overflow-x:auto"><table class="snow-tabelle"><tr><th>Zeit</th><th>Lauf</th><th>Quelle</th><th>Gebiet</th><th style="text-align:left">Meldung</th></tr>${d.fehler.map((f) => `<tr><td>${fmtDT(f.at)}</td><td>${esc(f.lauf_id ?? '')}</td><td>${esc(f.quelle)}</td><td>${esc(f.gebiet ?? '')}</td><td style="text-align:left;white-space:normal">${esc(f.meldung)}</td></tr>`).join('')}</table></div>` : '<div class="snow-meta">keine Fehler</div>'}</div>`;
}
