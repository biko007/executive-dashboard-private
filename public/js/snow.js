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
const SNOW_REGIONEN = { heimat: 'Heimat (DE, AT, CH, FR, IT)', europa: 'Europa', nordamerika: 'Nordamerika', japan: 'Japan', international: 'Weitere Regionen' };
/* „Heimat" (Owner 07.12.2026): mit dem Auto erreichbar – Filter über das Land, nicht über g.region. */
const SNOW_HEIMAT_LAENDER = ['DE', 'AT', 'CH', 'FR', 'IT'];
const SNOW_AUSSCHNITTE = {
  Welt: [[-50, -170], [72, 180]], Heimat: [[44.5, 5.6], [48.2, 14.0]], Alpen: [[43.8, 4.5], [48.2, 16.5]], Europa: [[36, -20], [70, 32]],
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
  return (SNOW.daten?.gebiete || []).filter((g) => (!f.region || (f.region === 'heimat' ? SNOW_HEIMAT_LAENDER.includes(g.land) : g.region === f.region)) && (!f.land || g.land === f.land)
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
  // Geprüfte Aktions-Links je Gebiet (scripts/snow-links-pruefen.mjs); fehlt die Datei, entfallen die Chips
  if (!SNOW.linkKonfig) {
    try { SNOW.linkKonfig = await (await fetch('/dashboard/js/snow-links.json')).json(); } catch (e) { SNOW.linkKonfig = { gebiete: {} }; }
  }
  try { SNOW.leitWahl = (await apiFetch('/api/snow/leitgebiete')).leitgebiete || {}; } catch (e) { SNOW.leitWahl = {}; }
}

function snowRegionName(g) {
  const r = (SNOW.regionKonfig?.regionen || []).find((x) => (x.mitglieder || []).includes(g.id));
  return r ? r.name : (SNOW_REGIONEN[g.region] || g.region);
}

async function snowUebersicht() {
  /* Saison für den Kopf (Alpen über/unter dem Mittel); fehlt sie, bleibt der Kopf wie bisher. */
  const [d, saison] = await Promise.all([apiFetch('/api/snow/uebersicht'), apiFetch('/api/snow/saison').catch(() => null), snowRegionenLaden()]);
  SNOW.daten = d;
  if (saison) SNOW.saisonDaten = saison;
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
  const t = snowHeroText(d.gebiete, regionen, d.schwellen, SNOW.saisonDaten);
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
  document.getElementById('snowFRegion').addEventListener('change', (e) => {
    SNOW.filter.region = e.target.value;
    neu();
    /* Heimat: Karte gleich auf den Ausschnitt Heimat stellen */
    if (e.target.value === 'heimat') document.querySelector('[data-snow-ausschnitt="Heimat"]')?.click();
  });
  document.getElementById('snowFLand').addEventListener('change', (e) => { SNOW.filter.land = e.target.value; neu(); });
  document.getElementById('snowFKat').addEventListener('change', (e) => { SNOW.filter.kategorie = e.target.value; neu(); });
  document.getElementById('snowFSki').addEventListener('change', (e) => { SNOW.filter.minSki = Number(e.target.value) || 0; neu(); });
  document.querySelectorAll('[data-snow-ausschnitt]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-snow-ausschnitt]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    /* Telefon: Nordamerika ohne Alaska, sonst bleibt für die Rockies und die Sierra kaum Fläche */
    const telefon = matchMedia('(max-width: 640px)').matches;
    const name = b.dataset.snowAusschnitt;
    SNOW.ausschnitt = name;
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
  karte.on('dragstart', () => { SNOW.ausschnitt = null; });
  snowKarteZeichnen();
}

function snowWertMitEinheit(wert, art) {
  if (wert === null || wert === undefined) return '–';
  return art === 'score' ? String(Math.round(wert)) : `${Math.round(wert)} cm`;
}

/** Aktuelle Zoomstufe (welt | kontinent | region) aus der sichtbaren Längenspanne. */
function snowKarteStufe() {
  const b = SNOW.karte.getBounds();
  return snowZoomStufe(b.getEast() - b.getWest());
}

/** Regionsflächen, Leitgebiet-Beschriftung und Nummernpunkte für die gewählte Ansicht. */
function snowKarteZeichnen() {
  if (!SNOW.karte) return;
  const a = SNOW_ANSICHTEN[SNOW.ansicht];
  if (SNOW.schicht) SNOW.karte.removeLayer(SNOW.schicht);
  const gruppe = L.layerGroup();
  /* v2b: Puffer nach Zoomstufe (Welt 350 km, Kontinent 160 km, Region 60 km) */
  SNOW.pufferStufe = snowKarteStufe();
  const regionen = snowRegionenBilden(snowGefiltert(), SNOW.regionKonfig, SNOW.leitWahl, a.feld, SNOW_PUFFER_STUFEN[SNOW.pufferStufe]);
  SNOW.regionen = regionen;
  SNOW.marker = [];
  const kurz = SNOW.regionKonfig?.kurz || {};
  /* Flächen dürfen sich überlappen: schwächere zuerst (unten), stärkere darüber */
  for (const r of [...regionen].reverse()) {
    if (!r.flaeche.length) continue;
    const k = snowStufe(r.wert, a.art);
    /* Fläche ohne Randlinie (ein breiter Rand ergab „Zielscheiben"); weich durch den Filter.
       Prognose: zusätzlich gestrichelte Kontur. */
    const flaeche = L.polygon(r.flaeche, { className: `snow-flaeche k${k}${a.prog ? ' prog' : ''}`, stroke: false, smoothFactor: 1.5 });
    if (a.prog) gruppe.addLayer(L.polygon(r.flaeche, { className: `snow-kontur k${k}`, weight: 2, dashArray: '6 4', fill: false, interactive: false }));
    flaeche.bindTooltip(`<b>${esc(r.name)}</b><br>${esc(a.label)}: ${esc(snowWertMitEinheit(r.wert, a.art))}${r.mitglieder.length >= 4 ? ' (Median)' : r.mitglieder.length > 1 ? ' (Mittel)' : ''}`, { sticky: true });
    flaeche.on('click', () => SNOW.karte.fitBounds(flaeche.getBounds(), { maxZoom: 7, padding: [20, 20] }));
    /* Weichzeichner als SVG-Attribut: url(#…) in snow.css würde relativ zur CSS-Datei aufgelöst
       und fände den Filter nicht – der Pfad bliebe dann unsichtbar. */
    flaeche.on('add', () => flaeche.getElement()?.setAttribute('filter', 'url(#snowWeich)'));
    gruppe.addLayer(flaeche);
  }
  for (const r of regionen) {
    const l = r.leit;
    /* Punkt = Anker; die Beschriftung liegt absolut daneben (Seite r/l/o, snowLabelPlatzierung) */
    const leitIcon = L.divIcon({
      className: 'snow-leit-pin', iconSize: [14, 14], iconAnchor: [7, 7],
      html: `<span class="snow-leit seite-r" data-snow-nr="${esc(r.id)}:L"><i></i><span class="t">${esc(snowKurzName(l, kurz))} <b>${esc(snowWertMitEinheit(l[a.feld], a.art))}</b></span></span>`,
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

/* Nach jeder Bewegung: bei Wechsel der Zoomstufe Flächen neu (anderer Puffer);
   Beschriftungen platzieren (Kontinent/Region: alle, Welt: 12 + Pflichtliste),
   Nummern erst ab Kontinentzoom, Nummernliste für den sichtbaren Ausschnitt. */
function snowKarteNachBewegung() {
  const karte = SNOW.karte;
  if (!karte || !SNOW.marker.length) return;
  const stufe = snowKarteStufe();
  if (stufe !== SNOW.pufferStufe) { snowKarteZeichnen(); return; }
  const groesse = karte.getSize();
  const bounds = karte.getBounds();
  const weltZoom = stufe === 'welt';
  karte.getContainer().classList.toggle('nummern-aus', weltZoom);
  const kandidaten = [];
  for (const m of SNOW.marker) {
    if (!m.leit) continue;
    const p = karte.latLngToContainerPoint(m.marker.getLatLng());
    if (p.x < 0 || p.y < 0 || p.x > groesse.x || p.y > groesse.y) continue;
    const t = m.marker.getElement()?.querySelector('.t');
    kandidaten.push({ id: m.region.id, gebiet: m.region.leit.id, x: p.x, y: p.y, breite: (t ? t.offsetWidth : 90) + 2, hoehe: 20,
      wert: m.region.wert ?? m.region.leit[SNOW_ANSICHTEN[SNOW.ansicht].feld] });
  }
  const platz = snowLabelPlatzierung(kandidaten, stufe, groesse, 12);
  for (const m of SNOW.marker) {
    if (!m.leit) continue;
    const el = m.marker.getElement()?.querySelector('.snow-leit');
    if (!el) continue;
    const seite = platz.get(m.region.id);
    el.classList.toggle('ohne-text', !seite);
    el.classList.remove('seite-r', 'seite-l', 'seite-o', 'seite-u', 'seite-ro', 'seite-ru', 'seite-lo', 'seite-lu');
    el.classList.add('seite-' + (seite || 'r'));
  }
  snowNummernListe(bounds, weltZoom, platz);
}

function snowNummernListe(bounds, weltZoom, beschriftet) {
  const ziel = document.getElementById('snowNummern');
  if (!ziel) return;
  const a = SNOW_ANSICHTEN[SNOW.ansicht];
  const sichtbar = (g) => bounds.contains([g.lat, g.lon]);
  const eintrag = (schluessel, marke, g, klasse, hinweis) => `<button type="button" class="snow-nr-eintrag" data-snow-gebiet="${esc(g.id)}" data-snow-nr="${esc(schluessel)}"><b class="${klasse}">${marke}</b><span>${esc(snowKurz(g.name))}${hinweis ? ` <small>${esc(hinweis)}</small>` : ''}</span><span class="w">${esc(snowWertMitEinheit(g[a.feld], a.art))}</span></button>`;
  let html = '';
  let anzahl = 0;
  const telefon = matchMedia('(max-width: 640px)').matches;
  const kurzListe = telefon ? 10 : 20;
  const grenze = SNOW.nrAlle ? Infinity : kurzListe;
  /* Telefon „Nordamerika": Alaska liegt außerhalb des Ausschnitts, bleibt aber in der Liste */
  const nominal = SNOW.ausschnitt && SNOW_AUSSCHNITTE[SNOW.ausschnitt] ? L.latLngBounds(SNOW_AUSSCHNITTE[SNOW.ausschnitt]) : null;
  const aussen = [];
  for (const r of SNOW.regionen) {
    if (weltZoom) {
      if (!beschriftet.has(r.id) || !sichtbar(r.leit)) continue;
      html += eintrag(`${r.id}:L`, '●', r.leit, 'leit');
      anzahl++;
      continue;
    }
    const nummern = r.nummern.filter((n) => sichtbar(n.gebiet));
    if (!sichtbar(r.leit) && !nummern.length) {
      if (telefon && nominal && nominal.contains([r.leit.lat, r.leit.lon])) aussen.push(r);
      continue;
    }
    if (anzahl >= grenze) { anzahl += 1 + nummern.length; continue; }
    html += `<div class="snow-nr-region">${esc(r.name)} <span>${esc(snowWertMitEinheit(r.wert, a.art))}</span></div>`;
    html += eintrag(`${r.id}:L`, '●', r.leit, 'leit');
    html += nummern.map((n) => eintrag(`${r.id}:${n.nr}`, n.nr, n.gebiet, '')).join('');
    anzahl += 1 + nummern.length;
  }
  for (const r of aussen) {
    html += `<div class="snow-nr-region">${esc(r.name)} <span>außerhalb des Ausschnitts</span></div>`;
    html += eintrag(`${r.id}:L`, '●', r.leit, 'leit', 'außerhalb des Ausschnitts');
    html += r.nummern.map((n) => eintrag(`${r.id}:${n.nr}`, n.nr, n.gebiet, '')).join('');
  }
  ziel.innerHTML = anzahl || aussen.length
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

/* ── Diagramme (SVG in tatsächlicher Breite, eine Achse, Hover über <title>) ──
   v2b: Die Diagramme werden erst nach dem Einsetzen gezeichnet, mit der gemessenen
   Breite des Platzhalters als viewBox-Breite. So bleibt die Schrift 11 px groß,
   statt auf dem Telefon mit dem ganzen Bild auf 5 px zu schrumpfen. */

const SNOW_DIAGRAMM_HOEHE = 220;
const snowDiagramme = new Map();
let snowDiagrammNr = 0;

/** Platzhalter für ein Diagramm; bauen(breite) liefert das SVG, nachdem die Breite bekannt ist. */
function snowDiagramm(bauen) {
  const id = 'snowDia' + (++snowDiagrammNr);
  snowDiagramme.set(id, bauen);
  return `<div class="snow-dia" id="${id}"></div>`;
}
function snowDiagrammeZeichnen(wurzel) {
  (wurzel || document).querySelectorAll('.snow-dia').forEach((el) => {
    const bauen = snowDiagramme.get(el.id);
    if (!bauen) return;
    el.innerHTML = bauen(Math.max(260, Math.round(el.clientWidth || 600)));
    snowDiagramme.delete(el.id);
  });
}

const snowLegendeChips = (eintraege) => `<div class="snow-legende-chips">${eintraege.map(([muster, text]) => `<span class="snow-lchip"><i class="${muster}"></i>${text}</span>`).join('')}</div>`;

function snowLinien(reihen, opt) {
  const alle = reihen.flatMap((r) => r.punkte);
  if (!alle.length) return '<div class="snow-meta">noch keine Verlaufsdaten</div>';
  return snowDiagramm((B) => {
    /* Endbeschriftung nur bei einer Reihe; bei mehreren steht die Legende als Chips darunter */
    const ende = reihen.length === 1 && B >= 420;
    const H = SNOW_DIAGRAMM_HOEHE; const R = { l: 34, r: ende ? 76 : 14, o: 12, u: 24 };
    const xs = alle.map((p) => p.x); const x0 = Math.min(...xs); const x1 = Math.max(...xs) || x0 + 1;
    const yMax = opt.yMax ?? Math.max(10, ...alle.map((p) => p.y));
    const X = (x) => R.l + ((x - x0) / Math.max(1, x1 - x0)) * (B - R.l - R.r);
    const Y = (y) => H - R.u - (y / yMax) * (H - R.o - R.u);
    const raster = [0, 0.5, 1].map((f) => `<line class="raster" x1="${R.l}" x2="${B - R.r}" y1="${Y(f * yMax)}" y2="${Y(f * yMax)}"/><text x="${R.l - 4}" y="${Y(f * yMax) + 4}" text-anchor="end">${Math.round(f * yMax)}</text>`).join('');
    const linien = reihen.map((r) => {
      if (!r.punkte.length) return '';
      const d = r.punkte.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
      const letzt = r.punkte[r.punkte.length - 1];
      const punkte = r.punkte.map((p) => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="6" fill="transparent"><title>${esc(r.name)} ${new Date(p.x).toLocaleDateString('de-DE')}: ${Math.round(p.y)}</title></circle>`).join('');
      return `<path class="linie" d="${d}" style="stroke:${r.farbe}"/>${punkte}${ende ? `<text x="${X(letzt.x) + 6}" y="${Y(letzt.y) + 4}">${esc(r.name)}</text>` : ''}`;
    }).join('');
    const t0 = new Date(x0).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
    const t1 = new Date(x1).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
    return `<svg class="snow-diagramm" viewBox="0 0 ${B} ${H}" width="${B}" height="${H}" role="img" aria-label="${esc(opt.titel || 'Verlauf')}">${raster}<line class="achse" x1="${R.l}" x2="${B - R.r}" y1="${Y(0)}" y2="${Y(0)}"/>${linien}<text x="${R.l}" y="${H - 6}">${t0}</text><text x="${B - R.r}" y="${H - 6}" text-anchor="end">${t1}</text></svg>`;
  }) + (reihen.length > 1 ? snowLegendeChips(reihen.map((r) => [`snow-lstrich" style="background:${r.farbe}`, esc(r.name)])) : '');
}

/** Tagesbalken: Vergangenheit gefüllt (Modellanalyse), Zukunft gestrichelt (Prognose). */
function snowBalken(tage, heute) {
  if (!tage.length) return '<div class="snow-meta">keine Tageswerte</div>';
  return snowDiagramm((B) => {
    const H = SNOW_DIAGRAMM_HOEHE; const R = { l: 34, r: 8, o: 12, u: 24 };
    const max = Math.max(10, ...tage.map((t) => t.wert ?? 0));
    const breite = (B - R.l - R.r) / tage.length;
    const Y = (y) => H - R.u - (y / max) * (H - R.o - R.u);
    const jede = Math.ceil(tage.length / Math.max(3, Math.floor(B / 70)));
    const balken = tage.map((t, i) => {
      const x = R.l + i * breite + 1;
      const prog = t.datum >= heute;
      const h = t.wert === null ? 0 : Math.max(0, Y(0) - Y(t.wert));
      const beschr = i % jede === 0 ? `<text x="${x + breite / 2}" y="${H - 6}" text-anchor="middle">${snowTag(t.datum)}</text>` : '';
      return `<rect class="balken${prog ? ' prog' : ''}" x="${x.toFixed(1)}" y="${(Y(0) - h).toFixed(1)}" width="${Math.max(1, breite - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="2"><title>${snowTag(t.datum)} ${prog ? 'Prognose' : 'Modellanalyse'}: ${t.wert === null ? 'fehlt' : Math.round(t.wert) + ' cm'}</title></rect>${beschr}`;
    }).join('');
    const raster = [0, 0.5, 1].map((f) => `<line class="raster" x1="${R.l}" x2="${B - R.r}" y1="${Y(f * max)}" y2="${Y(f * max)}"/><text x="${R.l - 4}" y="${Y(f * max) + 4}" text-anchor="end">${Math.round(f * max)}</text>`).join('');
    return `<svg class="snow-diagramm" viewBox="0 0 ${B} ${H}" width="${B}" height="${H}" role="img" aria-label="Neuschnee je Tag in cm">${raster}${balken}</svg>`;
  }) + snowLegendeChips([['snow-lbalken', 'Neuschnee (Modellanalyse)'], ['snow-lbalken prog', 'Prognose (Median der Modelle)'], ['', 'cm je Tag']]);
}

/* ── Detailansicht (v2b, Prototyp „DETAIL") ──────────────────────────── */

const snowMedian = (xs) => { const a = xs.filter((x) => x !== null && x !== undefined).sort((p, q) => p - q); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; };
const snowSicher = (url) => (/^https?:\/\//i.test(String(url || '')) ? String(url) : null);

/** Score-Karte mit Ring = Score/100 (SVG-Kreisbogen). */
function snowScoreKarte(klasse, icon, titel, wert, unter) {
  const r = 30; const u = 2 * Math.PI * r;
  const anteil = typeof wert === 'number' ? Math.max(0, Math.min(1, wert / 100)) : 0;
  return `<div class="snow-sc ${klasse}">
    <svg class="snow-ring" viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="${r}" class="spur"/><circle cx="40" cy="40" r="${r}" class="bogen" stroke-dasharray="${(u * anteil).toFixed(1)} ${u.toFixed(1)}" transform="rotate(-90 40 40)"/></svg>
    <small>${snowIcon(icon)} ${titel}</small><b>${snowWertText(wert)}</b><span>${unter}</span></div>`;
}

const snowAmpel = (wert, gut = 80, mittel = 50) => (typeof wert !== 'number' ? '' : wert >= gut ? 'chip-ok' : wert >= mittel ? 'chip-warn' : 'chip-err');

/** Bergprofil als SVG (Geometrie: snowBergprofil in snow-geo.js). */
function snowBergSvg(p, B) {
  const H = B < 520 ? 250 : 300;
  const geo = snowBergprofil({ ...p, breite: B, hoehe: H });
  if (!geo) return '';
  const schmal = B < 520;
  const pfad = geo.punkte.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join('') + `L${geo.punkte[geo.punkte.length - 1][0]},${geo.boden}L${geo.punkte[0][0]},${geo.boden}Z`;
  const text = (x, y, inhalt, klasse, anker) => {
    const rechtsBuendig = anker === 'end' || (anker !== 'start' && x > B * 0.62);
    return `<text class="${klasse}" x="${(rechtsBuendig ? x - 10 : x + 10).toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${rechtsBuendig ? 'end' : 'start'}">${inhalt}</text>`;
  };
  const linien = geo.linien.map((l) => `<line class="hl" x1="${geo.links}" x2="${geo.rechts}" y1="${l.y.toFixed(1)}" y2="${l.y.toFixed(1)}"/><text class="hl-t" x="${geo.links - 6}" y="${(l.y + 4).toFixed(1)}" text-anchor="end">${l.hoehe}</text>`).join('');
  const lifte = geo.lifte.map(([x1, y1, x2, y2]) => `<line class="lift" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/><circle class="lift-p" cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="2.5"/>`).join('');
  const schnee = geo.schneeY !== null ? `<clipPath id="snowBergClip"><rect x="0" y="0" width="${B}" height="${geo.schneeY.toFixed(1)}"/></clipPath><path d="${pfad}" class="schnee" clip-path="url(#snowBergClip)"/>` : '';
  const nullg = geo.nullY !== null ? `<line class="nullgrad" x1="${geo.links}" x2="${geo.rechts}" y1="${geo.nullY.toFixed(1)}" y2="${geo.nullY.toFixed(1)}"/>${text(geo.rechts, geo.nullY - 8, `Nullgrad ${esc(p.nullgrad)} m`, 'nullgrad-t', 'end')}` : '';
  const bezug = geo.bezug ? `<circle class="m-bezug" cx="${geo.bezug[0].toFixed(1)}" cy="${geo.bezug[1].toFixed(1)}" r="5"/>${text(geo.bezug[0], geo.bezug[1], schmal ? `${esc(p.bezug)} m · ${snowCm(p.modellHs)} cm` : `Bezugshöhe ${esc(p.bezug)} m · Modell ${snowCm(p.modellHs)} cm`, 'm-bezug-t')}` : '';
  const station = geo.station && p.station ? `<circle class="m-station" cx="${geo.station[0].toFixed(1)}" cy="${geo.station[1].toFixed(1)}" r="5"/>${text(geo.station[0], geo.station[1] + 16, schmal ? `Station ${snowCm(p.station.hs)} cm` : `${esc(p.station.netz)} ${esc(p.station.name)} ${esc(p.station.hoehe)} m · ${snowCm(p.station.hs)} cm · ${esc(String(p.station.km).replace('.', ','))} km`, 'm-station-t')}` : '';
  return `<svg class="snow-berg-svg" viewBox="0 0 ${B} ${H}" width="${B}" height="${H}" role="img" aria-label="Bergprofil ${esc(p.name)}">
    <defs><linearGradient id="snowBergFels" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="fels-o"/><stop offset="1" class="fels-u"/></linearGradient>
      <linearGradient id="snowBergSchnee" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="schnee-o"/><stop offset="1" class="schnee-u"/></linearGradient></defs>
    ${linien}<path d="${pfad}" class="fels"/>${schnee}${lifte}${nullg}${bezug}${station}
    <text class="gipfel-t" x="${geo.gipfel[0].toFixed(1)}" y="${(geo.gipfel[1] - 10).toFixed(1)}" text-anchor="middle">Gipfel ${esc(p.berg)} m</text>
    <text class="tal-t" x="${geo.links + 4}" y="${geo.boden + 18}">Tal ${esc(p.tal)} m</text></svg>`;
}

/** Skifenster-Band (Regel serverseitig, snow-darstellung.mjs). */
function snowFensterBand(d) {
  if (!d || !d.tage || !d.tage.length) return '<div class="snow-meta">Keine Prognose für das Skifenster.</div>';
  const wt = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('de-DE', { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
  const grad = (x) => (x === null || x === undefined ? '–' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(Math.round(x))}°`);
  const zelle = (t) => {
    let haupt; let unter;
    if (t.klasse === 'leer') return `<div class="leer${t.datum === d.heute ? ' heute' : ''}" title="${snowTag(t.datum)}: keine Prognose im jüngsten Lauf"><small>${wt(t.datum)}</small><b>${t.datum.slice(8, 10)}.</b>–<small>keine Daten</small></div>`;
    if (t.klasse === 'schnee') { haupt = `${snowCm(t.neuschnee)} cm`; unter = 'Schneefall'; }
    else if (t.klasse === 'gut') { haupt = 'gut'; unter = `${grad(t.tmax)} · ${snowCm(t.bewoelkung)} %`; }
    else if (t.klasse === 'nein') {
      haupt = (t.boeen ?? 0) >= 60 ? 'Sturm' : (t.tmax ?? -99) > 3 ? 'mild' : 'Regen';
      unter = (t.boeen ?? 0) >= 60 ? `Böen ${snowCm(t.boeen)}` : grad(t.tmax);
    } else { haupt = 'ok'; unter = (t.boeen ?? 0) >= 30 ? `Böen ${snowCm(t.boeen)}` : grad(t.tmax); }
    if (t.trend) unter = 'Trend';
    const titel = `${snowTag(t.datum)}: Neuschnee ${snowCm(t.neuschnee)} cm · Tmax ${grad(t.tmax)} · Böen ${snowCm(t.boeen)} km/h · Bewölkung ${snowCm(t.bewoelkung)} % · Niederschlag ${snowCm(t.niederschlag)} mm${t.trend ? ' · Trend (Tag 8–14)' : ''}`;
    return `<div class="${t.klasse}${t.trend ? ' trend' : ''}${t.datum === d.heute ? ' heute' : ''}" title="${esc(titel)}"><small>${wt(t.datum)}</small><b>${t.datum.slice(8, 10)}.</b>${haupt}<small>${unter}</small></div>`;
  };
  return `<div class="snow-fenster-scroll"><div class="snow-fenster">${d.tage.map(zelle).join('')}</div></div>
    ${snowLegendeChips([['snow-lf schnee', 'Schneefall ≥ 5 cm'], ['snow-lf gut', 'gut: frisch, ruhig, klar'], ['snow-lf ok', 'ok'], ['snow-lf nein', 'Sturm ≥ 60, mild > +3°, Regen'], ['snow-lf heute', 'heute']])}`;
}

/** Pistenkarte: Leaflet mit Kacheln über den eigenen Proxy (OSM + OpenSnowMap). */
function snowPistenkarteAufbauen(g) {
  const el = document.getElementById('snowPistenkarte');
  if (!el || typeof L === 'undefined' || !Number.isFinite(g.lat)) return;
  if (SNOW.detailKarte) { SNOW.detailKarte.remove(); SNOW.detailKarte = null; }
  const rahmen = L.latLngBounds([g.lat - 0.3, g.lon - 0.3], [g.lat + 0.3, g.lon + 0.3]);
  const karte = L.map(el, { center: [g.lat, g.lon], zoom: 13, minZoom: 11, maxZoom: 15, maxBounds: rahmen, maxBoundsViscosity: 1, attributionControl: true });
  karte.attributionControl.setPrefix(false);
  const url = (ebene) => `/dashboard/api/snow/kacheln/${ebene}/{z}/{x}/{y}.png?token=${encodeURIComponent(TOKEN)}`;
  // Grundkarte: OpenTopoMap (Relief, Höhenlinien). Die bemalten Panorama-Pistenpläne der Betreiber sind urheberrechtlich geschützt und werden nur verlinkt.
  L.tileLayer(url('topo'), { minZoom: 11, maxZoom: 15, bounds: rahmen, attribution: 'Kartendaten © OpenStreetMap-Mitwirkende, SRTM · Darstellung © OpenTopoMap (CC BY-SA)' }).addTo(karte);
  const pisten = L.tileLayer(url('pisten'), { minZoom: 11, maxZoom: 15, bounds: rahmen, attribution: 'Pisten: OpenSnowMap.org (CC BY-SA)' }).addTo(karte);
  L.circleMarker([g.lat, g.lon], { radius: 6, className: 'snow-pk-punkt' }).bindTooltip(esc(snowKurz(g.name))).addTo(karte);
  SNOW.detailKarte = karte;
  const knopfPisten = document.getElementById('snowPistenAn');
  knopfPisten?.addEventListener('click', () => {
    const an = knopfPisten.getAttribute('aria-pressed') === 'true';
    if (an) karte.removeLayer(pisten); else pisten.addTo(karte);
    knopfPisten.setAttribute('aria-pressed', String(!an));
    knopfPisten.textContent = an ? 'Pisten aus' : 'Pisten ein';
  });
  const knopfVoll = document.getElementById('snowPistenVoll');
  knopfVoll?.addEventListener('click', () => {
    const block = document.getElementById('snowPistenBlock');
    const voll = block.classList.toggle('vollbild');
    knopfVoll.textContent = voll ? 'Vollbild schließen' : 'Vollbild';
    knopfVoll.setAttribute('aria-pressed', String(voll));
    setTimeout(() => karte.invalidateSize(), 50);
  });
}

async function snowDetail(id) {
  snowAdresse('gebiet', id);
  if (SNOW.karte) { SNOW.karte.remove(); SNOW.karte = null; SNOW.schicht = null; }
  const c = document.getElementById('content');
  c.innerHTML = '<div class="spinner">Laden…</div>';
  let d; let fenster = null;
  try {
    [d, fenster] = await Promise.all([
      apiFetch('/api/snow/gebiet/' + encodeURIComponent(id)),
      apiFetch('/api/snow/skifenster/' + encodeURIComponent(id)).catch(() => null),
      SNOW.regionKonfig && SNOW.linkKonfig ? null : snowRegionenLaden(),
    ]);
  } catch (e) { c.innerHTML = '<div class="empty">Gebiet nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>'; return; }
  const g = d.gebiet; const b = d.bewertung; const k = b?.kennzahlen; const z = d.zuordnung || {};
  const heute = fenster?.heute || k?.datum || new Date().toISOString().slice(0, 10);
  // Tageswerte: Vergangenheit aus ECMWF-Analyse, Zukunft Median aus dem jüngsten Lauf
  const vergangen = d.verlauf.beobachtungen.filter((x) => x.quelle === 'om:ecmwf_ifs025' && x.datum < heute).slice(-14).map((x) => ({ datum: x.datum, wert: x.neuschnee_cm }));
  const progJeTag = {};
  for (const p of d.verlauf.prognosen) (progJeTag[p.datum] ||= []).push(p);
  const progTage = Object.keys(progJeTag).sort().filter((t) => t >= heute).slice(0, 14);
  const zukunft = progTage.map((datum) => ({ datum, wert: snowMedian(progJeTag[datum].map((p) => p.neuschnee_cm)) }));
  const verlauf = d.verlauf.bewertungen.map((x) => ({ x: Date.parse(x.berechnet_at), ski: x.ski_score, travel: x.travel_score }));
  const hsReihen = {};
  for (const x of d.verlauf.beobachtungen) if (x.schneehoehe_cm !== null) (hsReihen[x.quelle] ||= []).push({ x: Date.parse(x.datum), y: x.schneehoehe_cm });
  const hsNamen = Object.keys(hsReihen).filter((q) => !q.startsWith('om:') || q === 'om:ecmwf_ifs025');

  /* Region, Leitgebiet (Wahl in den Einstellungen vor der Regionsdatei) */
  const region = (SNOW.regionKonfig?.regionen || []).find((r) => (r.mitglieder || []).includes(g.id));
  const istLeit = region && ((SNOW.leitWahl || {})[region.id] || region.leit) === g.id && region.mitglieder.length > 1;
  const bezug = d.hoeheBezug;
  const nullgradHeute = progJeTag[heute] ? snowMedian(progJeTag[heute].map((p) => p.nullgrad_m)) : null;
  const nullgrad = nullgradHeute === null ? null : Math.round(nullgradHeute / 10) * 10;
  const hsMess = k?.messung?.schneehoehe ?? null;
  const hsModell = k?.modell?.schneehoehe ?? null;
  const lawine = k?.lawine?.stufe;

  const link = (url, text) => (snowSicher(url) ? `<a class="chip chip-act" href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>` : '');
  // Aktions-Links nur aus snow-links.json (geprüft, direkt). Die Links des Core (d.links) werden bis auf die
  // Messstation nicht mehr verwendet, weil sie teils auf eine Websuche zeigen (Owner-Auftrag 02.12.2026).
  const linkEintrag = SNOW.linkKonfig?.gebiete?.[g.id];
  const aktionsLinks = snowAktionsLinks(linkEintrag);
  const planLink = aktionsLinks.find((x) => x.feld === 'pistenplan');
  /* Zwei Zeilen (Owner 07.12.2026): oben die Lage am Berg, unten Reiseinfo und Bewertungsportale – hält den Kopf niedrig. */
  const INFO_FELDER = ['tourismus', 'skiresort', 'bergfex'];
  const zeileLage = [...aktionsLinks.filter((x) => !INFO_FELDER.includes(x.feld)).map((x) => link(x.url, x.text)), link(d.links.station, 'Messstation')].join('');
  const zeileInfo = aktionsLinks.filter((x) => INFO_FELDER.includes(x.feld)).map((x) => link(x.url, x.text)).join('');
  const aktionen = [zeileLage, zeileInfo].filter(Boolean).map((z) => `<div class="snow-d-zeile">${z}</div>`).join('');
  // Titel führt zum Liftbetreiber (Tickets), Owner 07.12.2026; ohne geprüften Link bleibt er reiner Text
  const betreiber = snowBetreiberLink(linkEintrag);
  const titel = betreiber ? `<a class="snow-d-titel" href="${esc(betreiber)}" target="_blank" rel="noopener" title="Liftbetreiber: Tickets und Skipass">${esc(g.name)}</a>` : esc(g.name);
  const chips = b ? [
    `<span class="chip ${snowAmpel(b.datenqualitaet)}">Datenqualität ${esc(b.datenqualitaet)}</span>`,
    `<span class="chip ${snowAmpel(b.sicherheit, 70, 50)}">Prognosesicherheit ${esc(b.sicherheit ?? '–')}</span>`,
    `<span class="chip ${typeof lawine !== 'number' ? '' : lawine >= 3 ? 'chip-err' : lawine === 2 ? 'chip-warn' : 'chip-ok'}">Lawinenstufe ${esc(lawine ?? '–')}${k?.lawine?.region ? ` · ${esc(k.lawine.region)}` : ''}</span>`,
    `<span class="chip">Bewertet ${fmtDT(b.berechnet_at)}${b.alterStunden > 18 ? ' · veraltet' : ''}</span>`,
  ].join('') : '';
  const meta = [region ? region.name : (SNOW_REGIONEN[g.region] || g.region), g.land, istLeit ? `Leitgebiet ${region.name}` : null,
    g.kategorie === 'hidden_gem' ? 'Hidden Gem' : null, `${g.tal}–${g.berg} m`, `Bezugshöhe ${bezug} m`].filter(Boolean).map(esc).join(' · ');

  const nullKachel = nullgrad === null
    ? '<div class="snow-wt"><small>' + snowIcon('thermometer') + ' Nullgradgrenze</small><b>–</b><span>keine Prognose für heute</span></div>'
    : `<div class="snow-wt${nullgrad > bezug ? ' warn' : ''}"><small>${snowIcon('thermometer')} Nullgradgrenze</small><b>${nullgrad === 0 ? 'am Boden' : `${nullgrad} m`}</b><span>heute · ${nullgrad > bezug ? 'über' : 'unter'} der Bezugshöhe ${esc(bezug)} m</span></div>`;
  const fensterB = b?.begruendung?.fenster;
  const werte = b ? `<div class="snow-werte">
      <div class="snow-wt"><small>${snowIcon('cloud-snow')} Neuschnee</small><b>${snowCm(k.modell.n24)} · ${snowCm(k.modell.n72)} · ${snowCm(k.modell.n7)}</b><span>24 h · 72 h · 7 T, cm</span></div>
      <div class="snow-wt prog"><small>${snowIcon('snowflake')} Prognose</small><b>${snowCm(k.modell.f24)} · ${snowCm(k.modell.f72)} · ${snowCm(k.modell.f7)}</b><span>24 h · 3 T · 7 T, cm</span></div>
      <div class="snow-wt"><small>${snowIcon('mountain')} Schneehöhe</small><b>${snowCm(hsMess ?? hsModell)} cm</b><span>${hsMess !== null ? `gemessen${hsModell !== null ? ` · Modell ${snowCm(hsModell)} cm` : ''}` : hsModell !== null ? 'nur modelliert' : 'fehlt'}</span></div>
      ${nullKachel}
      <div class="snow-wt"><small>${snowIcon('calendar')} Bestes Skifenster</small><b>${snowTag(fensterB?.besterTag)}</b><span>Anreise ${snowTag(fensterB?.anreiseTag)} · ${esc(fensterB?.guteTage ?? 0)} gute Tage</span></div>
    </div>` : '';

  /* Bergprofil: Schneefallgrenze = Nullgrad − 300 m; ohne Nullgrad Schnee bis ins Tal, wenn Schneehöhe > 0 */
  const schneefallgrenze = nullgrad !== null ? nullgrad - 300 : ((hsMess ?? hsModell ?? 0) > 0 ? g.tal : null);
  const berg = { name: g.name, tal: g.tal, berg: g.berg, bezug, nullgrad, schneefallgrenze, modellHs: hsModell, lifte: g.lifte,
    station: z.station ? { name: z.station.name, hoehe: z.station.hoehe, km: z.station.km, netz: String(z.station.netz || '').toUpperCase(), hs: hsMess } : null };
  const bergFuss = [g.lifte ? `${g.lifte} Lifte` : null, g.pistenKm ? `${g.pistenKm} Pistenkilometer` : g.flaecheAcres ? `${g.flaecheAcres} acres` : null,
    g.saison ? `Saison ${g.saison[0].split('-').reverse().join('.')}.–${g.saison[1].split('-').reverse().join('.')}.` : null].filter(Boolean).join(' · ');
  const bergBlock = Number.isFinite(g.tal) && Number.isFinite(g.berg) && g.berg > g.tal
    ? `<div class="snow-berg">${snowDiagramm((B) => snowBergSvg(berg, B))}
        <div class="snow-berg-fuss"><span><i class="nullgrad"></i>Nullgradgrenze heute</span><span><i class="bezug"></i>Bezugshöhe (Modell)</span>${z.station ? '<span><i class="station"></i>Messstation</span>' : ''}<span class="rechts">${esc(bergFuss)}</span></div></div>` : '';

  const modellReihe = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless'];
  const progZeilen = progTage.map((datum) => {
    const zeilen = progJeTag[datum];
    const m = (f) => snowMedian(zeilen.map((p) => p[f]));
    const boe = m('boeen_max_kmh'); const ng = m('nullgrad_m');
    const chipsModell = modellReihe.map((mo) => { const p = zeilen.find((x) => x.modell === mo); return `<span title="${esc(d.modellNamen[mo] || mo)}">${snowZelle(p ? p.neuschnee_cm : null, 'tag')}</span>`; }).join(' ');
    const wt = new Date(datum + 'T12:00:00Z').toLocaleDateString('de-DE', { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
    return `<tr${datum === heute ? ' class="heute"' : ''}><th scope="row">${wt} ${snowTag(datum)}</th><td>${chipsModell}</td><td class="c">${snowCm(m('temp_min'))} / ${snowCm(m('temp_max'))}</td>
      <td class="c${ng !== null && ng > bezug ? ' warm' : ''}">${ng === 0 ? 'am Boden' : ng === null ? '–' : `${snowCm(ng)} m`}</td><td class="c${boe !== null && boe >= 60 ? ' boe' : ''}">${snowCm(boe)}</td><td class="c">${snowCm(m('bewoelkung_tag'))} %</td></tr>`;
  }).join('');

  const teilTabelle = (titel, teile) => teile ? `<h4>${esc(titel)}</h4><div class="snow-tab-scroll"><table class="snow-tabelle"><tr><th style="text-align:left">Teil</th><th>Gewicht</th><th>Wert</th><th style="text-align:left">Grundlage</th></tr>${Object.entries(teile).map(([n, t]) => `<tr><td style="text-align:left">${esc(n)}</td><td>${esc(typeof t.gewicht === 'number' ? Math.round(t.gewicht * 100) / 100 : t.gewicht)}</td><td>${t.wert === null ? 'fehlt' : Math.round(t.wert * 100)}</td><td style="text-align:left;white-space:normal">${esc(t.text)}</td></tr>`).join('')}</table></div>` : '';
  const balken5 = (name, wert) => `<span class="snow-gel"><span>${esc(name)}</span><i>${[1, 2, 3, 4, 5].map((s) => `<u class="${s <= (wert || 0) ? 'an' : ''}"></u>`).join('')}</i><b>${esc(wert ?? '–')}/5</b></span>`;
  // Gleiche Quelle wie der Chip „Pistenplan“; nur ein Betreiberplan heißt „offiziell“
  const planFuss = !planLink ? '' : planLink.quelle === 'offiziell'
    ? ` · <a href="${esc(planLink.url)}" target="_blank" rel="noopener">Offizieller Pistenplan ↗</a> (© Betreiber)`
    : ` · <a href="${esc(planLink.url)}" target="_blank" rel="noopener">Pistenplan ↗</a> (${esc(new URL(planLink.url).hostname.replace(/^www\./, ''))})`;

  c.innerHTML = `<div class="snow-seite snow-detail">
    <div class="card">
      <button type="button" class="btn btn-ghost" id="snowZurueck">← Übersicht</button>
      <div class="snow-d-kopf">
        <div><h2>${titel}</h2><div class="snow-meta">${meta}</div><div class="snow-d-chips">${chips}</div></div>
        <div class="snow-d-aktionen">${aktionen}</div>
      </div>
      ${b ? '' : '<div class="snow-warn">Noch keine Bewertung.</div>'}
      ${b ? `<div class="snow-scores">
        ${snowScoreKarte('ski', 'mountain-snow', 'Snow &amp; Ski', b.ski, `Piste ${snowWertText(b.piste)} · Tiefschnee ${snowWertText(b.tiefschnee)}`)}
        ${snowScoreKarte('travel', 'plane', 'Travel Opportunity', b.travel, `${b.fern ? 'Fernreise' : 'Europa'} · Schwelle ${esc(b.fern ? (SNOW.daten?.schwellen?.travelMinFern ?? 78) : (SNOW.daten?.schwellen?.travelMin ?? 72))}`)}
        ${snowScoreKarte('anom', 'gem', 'Außergewöhnlichkeit', b.anomalie, 'Anomalie gegenüber dem Mittel')}
      </div>${werte}` : ''}
      ${b && (b.deckel.length || b.hinweise.length) ? `<div class="snow-hinweis">${[...b.deckel, ...b.hinweise].map((x) => `• ${esc(x)}`).join('<br>')}</div>` : ''}
      ${bergBlock}
      <h3 class="snow-d-h">${snowIcon('calendar')} Skifenster · 14 Tage</h3>
      ${snowFensterBand(fenster)}
    </div>
    <div class="card" id="snowPistenBlock">
      <div class="snow-karte-kopf"><h3 class="snow-h2">${snowIcon('map')} Pistenkarte</h3>
        <div class="snow-pillen"><button type="button" class="snow-pille" id="snowPistenAn" aria-pressed="true">Pisten ein</button><button type="button" class="snow-pille" id="snowPistenVoll" aria-pressed="false">Vollbild</button></div></div>
      <div id="snowPistenkarte" class="snow-pistenkarte" role="region" aria-label="Pistenkarte ${esc(snowKurz(g.name))}"></div>
      <div class="snow-meta snow-pk-fuss">Kartendaten © OpenStreetMap-Mitwirkende, SRTM · Darstellung © OpenTopoMap (CC BY-SA) · Pisten: OpenSnowMap.org (CC BY-SA)${planFuss}</div>
    </div>
    <div class="snow-raster snow-d-dia">
      <div class="card"><h3>Neuschnee je Tag</h3>${snowBalken([...vergangen, ...zukunft], heute)}</div>
      <div class="card"><h3>Bewertungsverlauf</h3>${snowLinien([
        { name: 'Ski', farbe: 'var(--snow-4)', punkte: verlauf.map((v) => ({ x: v.x, y: v.ski })) },
        { name: 'Travel', farbe: 'var(--on-ice-weak)', punkte: verlauf.map((v) => ({ x: v.x, y: v.travel })) }], { yMax: 100, titel: 'Ski und Travel Score' })}</div>
      <div class="card"><h3>Schneehöhe (cm)</h3>${snowLinien(hsNamen.map((q, i) => ({ name: q.startsWith('om:') ? 'Modell ECMWF' : `Messung ${q.split(':')[0].toUpperCase()}`, farbe: ['var(--snow-4)', 'var(--navy)', 'var(--snow-2)'][i % 3], punkte: hsReihen[q].sort((a, b2) => a.x - b2.x) })), { titel: 'Schneehöhe' })}
        <div class="snow-meta">${z.station ? `Messstation ${esc(z.station.name)} (${esc(z.station.hoehe)} m, ${esc(z.station.km)} km entfernt, Netz ${esc(String(z.station.netz).toUpperCase())})` : 'Keine Messstation im Umkreis – Schneehöhe nur modelliert.'}</div></div>
    </div>
    <div class="card"><h3 class="snow-h2">${snowIcon('cloud-snow')} Prognose 14 Tage · jüngster Lauf</h3>
      <div class="snow-tab-scroll snow-prog-scroll"><table class="snow-tabelle snow-prog"><thead><tr><th scope="col">Tag</th><th scope="col">Neuschnee ECMWF · GFS · ICON</th><th scope="col">Temp. min / max</th><th scope="col">Nullgrad</th><th scope="col">Böen</th><th scope="col">Wolken</th></tr></thead>
      <tbody>${progZeilen || '<tr><td colspan="6">keine Prognose</td></tr>'}</tbody></table></div>
      <div class="snow-meta">Werte an ${esc(bezug)} m · cm, °C, km/h · Tage 8–14 sind Trend · Spannweite der Modelle = Unsicherheit · Böen ≥ 60 rot, Nullgrad über der Bezugshöhe gold.</div>
    </div>
    <details class="card snow-nachvollzug"><summary><h3 class="snow-h2">${snowIcon('info')} Nachvollziehbarkeit der Bewertung</h3></summary>
      ${b ? teilTabelle(`Piste ${b.piste} (Abdeckung ${b.begruendung.abdeckung?.piste ?? '–'} %)`, b.begruendung.piste)
        + teilTabelle(`Tiefschnee ${b.tiefschnee} (Abdeckung ${b.begruendung.abdeckung?.tiefschnee ?? '–'} %)`, b.begruendung.tiefschnee)
        + teilTabelle(`Travel ${b.travel} (Abdeckung ${b.begruendung.abdeckung?.travel ?? '–'} %)`, b.begruendung.travel)
        + teilTabelle(`Anomalie ${b.anomalie ?? 'fehlt'}`, b.begruendung.anomalie) : ''}
      <div class="snow-meta">Score = gewichtetes Mittel der vorhandenen Teile × (0,6 + 0,4 × Abdeckung). Fehlende Teile zählen nicht als 0. Regeln: docs/snow-monitor.md.</div>
      ${d.verlauf.pruefung.length ? `<h4>Prognosegüte ECMWF (Prognose vs. spätere Analyse)</h4><div class="snow-tab-scroll"><table class="snow-tabelle"><tr><th style="text-align:left">Tag</th><th>Vorlauf</th><th>Prognose cm</th><th>Eingetreten cm</th></tr>${d.verlauf.pruefung.slice(-20).map((p) => `<tr><td style="text-align:left">${snowTag(p.datum)}</td><td>${esc(p.horizont_tage)} T</td><td>${snowCm(p.prognose)}</td><td>${snowCm(p.eingetreten)}</td></tr>`).join('')}</table></div>` : ''}
    </details>
    <div class="snow-raster snow-d-info">
      <div class="card"><h3 class="snow-h2">${snowIcon('plane')} Anreise</h3>
        <div class="snow-anreise">${esc(g.anreise || '–')}</div>
        <div class="snow-meta">Flughäfen ${esc((g.flughafen || []).join(', ') || '–')} · ca. ${esc(g.reiseStunden ?? '–')} h ab Tuttlingen</div></div>
      <div class="card"><h3 class="snow-h2">${snowIcon('mountain')} Gelände</h3>
        <div class="snow-gelaende">${balken5('Pisten', g.piste)}${balken5('Freeride', g.freeride)}${balken5('Größe', g.groesse)}${balken5('Infrastruktur', g.infrastruktur)}</div>
        <div class="snow-meta">${esc(bergFuss)}</div></div>
    </div>
    <div class="snow-quellen">Quellen: Open-Meteo (ECMWF IFS, NOAA GFS, DWD ICON; CC BY 4.0), ERA5 (Copernicus) für die Klimatologie${z.station ? `, ${esc(String(z.station.netz).toUpperCase())}-Messnetz` : ''}${k?.lawine?.quelle ? `, ${esc(k.lawine.quelle)}` : ''}; Karte © OpenStreetMap-Mitwirkende und OpenTopoMap, Pisten OpenSnowMap.org (CC BY-SA); offizielle Pistenpläne © der jeweiligen Betreiber, nur verlinkt. Lift- und Pistenstatus sind nicht maschinenlesbar verfügbar – bitte beim Betreiber prüfen. Stammdaten und Bergprofil sind Richtwerte; der Kamm ist schematisch.</div>
  </div>`;
  document.getElementById('snowZurueck').addEventListener('click', () => {
    if (SNOW.detailKarte) { SNOW.detailKarte.remove(); SNOW.detailKarte = null; }
    snowAdresse('gebiet', null); SNOW.unterreiter = 'uebersicht'; snowZeige('uebersicht');
  });
  snowDiagrammeZeichnen(c);
  snowPistenkarteAufbauen(g);
}

/* ── Saison (v2b) ────────────────────────────────────────────────────── */

const SNOW_SAISON = { feld: 'travel', modus: 'auswahl', region: '' };

/** Klasse der Abweichung über 100 % in der Schnee-Skala. */
function snowAbweichKlasse(anteil) {
  return anteil >= 300 ? 5 : anteil >= 200 ? 4 : anteil >= 150 ? 3 : anteil >= 125 ? 2 : 1;
}

async function snowSaison() {
  const [d, rang] = await Promise.all([apiFetch('/api/snow/saison'), apiFetch('/api/snow/rangverlauf').catch(() => null)]);
  const el = document.getElementById('snowInhalt');
  SNOW.saisonDaten = d; SNOW.rang = rang;
  el.innerHTML = `<div class="snow-saison">
    <section class="card" id="snowAbweichung"></section>
    <section class="card" id="snowRegionKurven"></section>
    <section class="card" id="snowRang"></section>
  </div>`;
  snowAbweichungZeichnen();
  snowRegionKurvenZeichnen();
  snowRangZeichnen();
}

function snowAbweichungZeichnen() {
  const el = document.getElementById('snowAbweichung');
  const d = SNOW.saisonDaten;
  const s = SNOW_SAISON;
  const xs = snowAbweichung(d.gebiete, s.modus, s.region);
  const max = Math.max(200, ...xs.map((g) => g.anteil));
  const links = 100 / max * 100; // Anteil der Breite für 0–100 %
  const zeile = (g, i) => {
    const ueber = g.anteil >= 100;
    const breite = ueber ? ((g.anteil - 100) / max) * 100 : ((100 - g.anteil) / max) * 100;
    const trenner = s.modus !== 'alle' && i === 15 && xs.length === 30 ? '<div class="snow-abw-trenner">…</div>' : '';
    return `${trenner}<button type="button" class="snow-abw-zeile" data-snow-gebiet="${esc(g.gebiet)}" title="${esc(snowKurz(g.name))}: Saison bisher ${snowCm(g.summe)} cm · Mittel ${snowCm(g.mittel)} cm · ${g.anteil} % (bis ${snowTag(g.bis)})">
      <span class="n">${esc(snowKurz(g.name))}</span>
      <span class="spur" style="--null:${links.toFixed(1)}%"><i class="${ueber ? `ueber s${snowAbweichKlasse(g.anteil)}` : 'unter'}" style="${ueber ? `left:${links.toFixed(1)}%` : `right:${(100 - links).toFixed(1)}%`};width:${breite.toFixed(1)}%"></i></span>
      <span class="w">${g.anteil} %</span></button>`;
  };
  el.innerHTML = `<div class="snow-karte-kopf"><div><h2 class="snow-h2">${snowIcon('snowflake')} Saison ${esc(d.saison)}: Schneefall bisher gegenüber dem Mittel</h2>
      <div class="snow-meta">100 % = Mittel 2011–2026 · rechts mehr Schnee (Schnee-Skala), links weniger (Sand)</div></div>
      <div class="snow-pillen">
        <button type="button" class="snow-pille" data-snow-abw="auswahl" aria-pressed="${s.modus === 'auswahl'}">Top 15 · Flop 15</button>
        <button type="button" class="snow-pille" data-snow-abw="alle" aria-pressed="${s.modus === 'alle'}">alle</button>
        <label class="snow-pille snow-pille-wahl${s.region ? ' an' : ''}">Region <select id="snowAbwRegion"><option value="">alle</option>${Object.entries(SNOW_REGIONEN).map(([k2, v]) => `<option value="${k2}"${s.region === k2 ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      </div></div>
    ${xs.length ? `<div class="snow-abw">${xs.map(zeile).join('')}</div>` : '<div class="snow-meta">Noch keine Saisonwerte (benötigt Klimatologie und ERA5-Saisonreihe).</div>'}
    <div class="snow-meta">Quelle beider Werte: ERA5-Reanalyse (Open-Meteo-Archiv) an der Bezugshöhe, ~6 Tage Verzug. Vergleich nur innerhalb eines Gebiets belastbar.</div>`;
  el.querySelectorAll('[data-snow-abw]').forEach((b) => b.addEventListener('click', () => { s.modus = b.dataset.snowAbw; snowAbweichungZeichnen(); }));
  el.querySelector('#snowAbwRegion').addEventListener('change', (e) => { s.region = e.target.value; snowAbweichungZeichnen(); });
  el.querySelectorAll('[data-snow-gebiet]').forEach((b) => b.addEventListener('click', () => snowDetail(b.dataset.snowGebiet)));
}

function snowRegionKurvenZeichnen() {
  const el = document.getElementById('snowRegionKurven');
  const d = SNOW.saisonDaten;
  const feld = SNOW_SAISON.feld;
  const titel = { travel: 'Travel Score', ski: 'Ski Score', n7: 'Neuschnee 7 Tage (cm)' };
  const reihen = Object.keys(SNOW_REGIONEN).map((r) => ({
    name: SNOW_REGIONEN[r], farbe: `var(--snow-reg-${r})`,
    punkte: d.regionen.filter((x) => x.region === r && x[feld] !== null).map((x) => ({ x: Date.parse(x.tag), y: x[feld] })),
  }));
  el.innerHTML = `<div class="snow-karte-kopf"><div><h2 class="snow-h2">${snowIcon('activity')} Verlauf je Region (Mittel)</h2><div class="snow-meta">Zeitraum wächst mit der Saison</div></div>
    <div class="snow-pillen" role="group" aria-label="Kennzahl">${Object.entries(titel).map(([k2, v]) => `<button type="button" class="snow-pille" data-snow-kurve="${k2}" aria-pressed="${feld === k2}">${esc(v)}</button>`).join('')}</div></div>
    ${snowLinien(reihen, { yMax: feld === 'n7' ? undefined : 100, titel: titel[feld] + ' je Region' })}`;
  el.querySelectorAll('[data-snow-kurve]').forEach((b) => b.addEventListener('click', () => { SNOW_SAISON.feld = b.dataset.snowKurve; snowRegionKurvenZeichnen(); }));
  snowDiagrammeZeichnen(el);
}

function snowRangZeichnen() {
  const el = document.getElementById('snowRang');
  const r = SNOW.rang;
  const kopf = `<h2 class="snow-h2">${snowIcon('trending-up')} Rangwanderung Top 10 · Travel Score, letzte 4 Wochen</h2>`;
  if (!r || !r.tage || r.tage.length < 7) {
    const ab = r && r.tage && r.tage.length ? snowTagePlus(r.tage[0], 6) : null;
    el.innerHTML = kopf + `<div class="snow-meta snow-rang-hinweis">Braucht mindestens 7 Tage Verlauf${r && r.tage ? ` (bisher ${r.tage.length})` : ''} – ${ab ? `ab ${snowTag(ab)}${ab.slice(0, 4)} verfügbar` : 'verfügbar, sobald Bewertungen vorliegen'}.</div>`;
    return;
  }
  const namen = Object.fromEntries((SNOW.daten?.gebiete || []).concat(SNOW.saisonDaten?.gebiete?.map((g) => ({ id: g.gebiet, name: g.name })) || []).map((g) => [g.id, g.name]));
  el.innerHTML = kopf + snowDiagramm((B) => {
    const H = 300; const R = { l: 28, r: B < 520 ? 92 : 150, o: 14, u: 26 };
    const n = r.tage.length;
    const X = (i) => R.l + (i / Math.max(1, n - 1)) * (B - R.l - R.r);
    const Y = (rang) => R.o + ((rang - 1) / 9) * (H - R.o - R.u);
    const raster = [1, 5, 10].map((rg) => `<line class="raster" x1="${R.l}" x2="${B - R.r}" y1="${Y(rg)}" y2="${Y(rg)}"/><text x="${R.l - 6}" y="${Y(rg) + 4}" text-anchor="end">${rg}</text>`).join('');
    const linien = r.linien.map((l, idx) => {
      const pkt = l.raenge.map((rg, i) => (rg && rg <= 10 ? [X(i), Y(rg), rg, r.tage[i]] : null));
      let pfad = ''; let neu = true;
      for (const p of pkt) { if (!p) { neu = true; continue; } pfad += `${neu ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`; neu = false; }
      const ende = pkt.filter(Boolean).pop();
      const name = snowLabelName(namen[l.gebiet] || l.gebiet);
      return `<g class="snow-bump${idx < 3 ? ' vorn' : ''}"><path d="${pfad}"/>${pkt.filter(Boolean).map((p) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4"><title>${esc(name)} ${snowTag(p[3])}: Rang ${p[2]}</title></circle>`).join('')}
        ${ende ? `<text x="${(ende[0] + 8).toFixed(1)}" y="${(ende[1] + 4).toFixed(1)}">${esc(name)}</text>` : ''}</g>`;
    }).join('');
    return `<svg class="snow-diagramm" viewBox="0 0 ${B} ${H}" width="${B}" height="${H}" role="img" aria-label="Rangwanderung Top 10">${raster}${linien}<text x="${R.l}" y="${H - 6}">${snowTag(r.tage[0])}</text><text x="${B - R.r}" y="${H - 6}" text-anchor="end">${snowTag(r.tage[n - 1])}</text></svg>`;
  }) + snowLegendeChips([['snow-lstrich vorn', 'heute Rang 1–3'], ['snow-lstrich', 'Rang 4–10']]);
  snowDiagrammeZeichnen(el);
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
