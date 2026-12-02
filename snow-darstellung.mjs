/* Snow Monitor v2 (Owner-Auftrag design-snow-v2a, 02.12.2026) — zwei kleine
 * Dashboard-Endpunkte für die Darstellung. Bewertung, Scores und Datenerhebung
 * bleiben im Core (modules/snow); hier wird nur gelesen bzw. eine reine
 * Darstellungswahl gespeichert.
 *
 *   GET /api/snow/kalender?tage=14&bis=YYYY-MM-DD&gebiete=a,b,c
 *       Neuschnee je Tag und Gebiet für den Schneekalender. Vergangene Tage aus
 *       der ECMWF-Modellanalyse (dieselbe Quelle wie „Neuschnee je Tag" in der
 *       Detailansicht), ab heute der Median der Modelle aus dem jüngsten Lauf.
 *       Nur SELECT; keine eigene Tabelle.
 *
 *   GET|PUT /api/snow/leitgebiete
 *       Welches Mitglied je Skiregion auf der Karte beschriftet wird. Der Core
 *       verwirft unbekannte Felder seiner Einstellungen (normiere), deshalb liegt
 *       diese reine Darstellungswahl neben dessen Datei im selben Ordner:
 *       artifacts/personal/snow/dashboard-leitgebiete.json.
 */
import fs from 'node:fs';
import path from 'node:path';

const ID = /^[a-z0-9-]{2,40}$/;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
/* Quelle der Analysewerte, wie in der Detailansicht (snow.js, „Neuschnee je Tag"). */
export const ANALYSE_QUELLE = 'om:ecmwf_ifs025';

/** Kalendertag in Europe/Berlin (die Läufe 05:15/17:15 rechnen in Berliner Tagen). */
export function berlinDatum(jetzt = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(jetzt);
}

export function tagePlus(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Zeitraum des Kalenders. Vorgabe: 7 Tage Analyse zurück, heute und 6 Tage
 * Prognose voraus (14 Spalten). `bis` verschiebt das Fenster nach hinten
 * (Blättern in 7-Tage-Schritten); nach vorn nie über die Vorgabe hinaus,
 * weil es dort keine Prognose mehr gibt.
 */
export function kalenderZeitraum({ tage, bis } = {}, heute) {
  const n = Math.min(28, Math.max(7, Number.isInteger(Number(tage)) ? Number(tage) : 14));
  const vorgabeBis = tagePlus(heute, Math.floor(n / 2) - 1);
  const ende = DATUM.test(bis || '') && bis < vorgabeBis ? bis : vorgabeBis;
  const von = tagePlus(ende, -(n - 1));
  const liste = [];
  for (let i = 0; i < n; i++) liste.push(tagePlus(von, i));
  return { von, bis: ende, tage: liste, vorgabeBis };
}

export function median(xs) {
  const a = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((p, q) => p - q);
  if (!a.length) return null;
  return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
}

/**
 * Zellen aus den Datenbankzeilen: Analyse für Tage vor heute, Prognose-Median
 * ab heute. Fehlt ein Wert, bleibt die Zelle leer (null) — nie 0.
 */
export function kalenderZellen(zeitraum, heute, gebiete, analyse, prognose) {
  const ergebnis = {};
  for (const id of gebiete) ergebnis[id] = {};
  for (const r of analyse) {
    if (r.datum < heute && ergebnis[r.gebiet] && zeitraum.tage.includes(r.datum)) {
      ergebnis[r.gebiet][r.datum] = { wert: r.neuschnee_cm === null ? null : Math.round(r.neuschnee_cm * 10) / 10, prog: false };
    }
  }
  const progJe = {};
  for (const r of prognose) {
    if (r.datum >= heute && ergebnis[r.gebiet] && zeitraum.tage.includes(r.datum)) ((progJe[r.gebiet] ||= {})[r.datum] ||= []).push(r.neuschnee_cm);
  }
  for (const [g, tage] of Object.entries(progJe)) {
    for (const [datum, werte] of Object.entries(tage)) {
      const m = median(werte);
      ergebnis[g][datum] = { wert: m === null ? null : Math.round(m * 10) / 10, prog: true };
    }
  }
  return ergebnis;
}

export function gebieteAusAnfrage(text) {
  return [...new Set(String(text || '').split(',').map((s) => s.trim()).filter((s) => ID.test(s)))].slice(0, 40);
}

export async function kalenderLesen(pool, anfrage, jetzt = new Date()) {
  const heute = berlinDatum(jetzt);
  const zeitraum = kalenderZeitraum(anfrage, heute);
  const gebiete = gebieteAusAnfrage(anfrage.gebiete);
  if (!gebiete.length) return { heute, ...zeitraum, aeltestes: null, zellen: {} };
  const [analyse, prognose, aelteste] = await Promise.all([
    pool.query(`SELECT gebiet, to_char(datum,'YYYY-MM-DD') AS datum, neuschnee_cm::float AS neuschnee_cm
                  FROM snow_beobachtung WHERE quelle=$1 AND gebiet = ANY($2) AND datum BETWEEN $3::date AND $4::date`,
    [ANALYSE_QUELLE, gebiete, zeitraum.von, zeitraum.bis]),
    /* jüngster Lauf je Gebiet, wie gebietVerlauf() im Core */
    pool.query(`SELECT p.gebiet, to_char(p.ziel_datum,'YYYY-MM-DD') AS datum, p.neuschnee_cm::float AS neuschnee_cm
                  FROM snow_prognose p
                  JOIN (SELECT gebiet, MAX(lauf_id) AS lauf FROM snow_prognose WHERE gebiet = ANY($1) GROUP BY gebiet) j
                    ON j.gebiet = p.gebiet AND j.lauf = p.lauf_id
                 WHERE p.ziel_datum BETWEEN $2::date AND $3::date`,
    [gebiete, zeitraum.von, zeitraum.bis]),
    pool.query(`SELECT to_char(MIN(datum),'YYYY-MM-DD') AS d FROM snow_beobachtung WHERE quelle=$1 AND gebiet = ANY($2)`, [ANALYSE_QUELLE, gebiete]),
  ]);
  return {
    heute, ...zeitraum, aeltestes: aelteste.rows[0]?.d ?? null,
    zellen: kalenderZellen(zeitraum, heute, gebiete, analyse.rows, prognose.rows),
  };
}

/* ── Leitgebiete ─────────────────────────────────────────────────────────── */

export function leitgebieteNormieren(eingabe) {
  const aus = {};
  const quelle = eingabe && typeof eingabe === 'object' ? eingabe : {};
  for (const [region, gebiet] of Object.entries(quelle)) {
    if (ID.test(region) && typeof gebiet === 'string' && ID.test(gebiet)) aus[region] = gebiet;
    if (Object.keys(aus).length >= 200) break;
  }
  return aus;
}

export function leitgebieteLesen(datei) {
  try { return leitgebieteNormieren(JSON.parse(fs.readFileSync(datei, 'utf-8'))); } catch { return {}; }
}

/** Atomar schreiben (temporäre Datei + rename), wie die Core-Einstellungen. */
export function leitgebieteSchreiben(datei, eingabe) {
  const wert = leitgebieteNormieren(eingabe);
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  const tmp = datei + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(wert, null, 2) + '\n');
  fs.renameSync(tmp, datei);
  return wert;
}

/* ── Skifenster (v2b, Detailseite) ───────────────────────────────────────
 * Klasse je Tag aus dem Median der Modelle an der Bezugshöhe:
 *   schnee: ≥ 5 cm Neuschnee am Tag (ohne Regen) – hat Vorrang, auch bei Wind
 *   nein:   Böen ≥ 60 km/h, Tmax > +3 °C oder Regen
 *   gut:    Vortag ≥ 5 cm oder 72 h ≥ 15 cm, dazu Böen < 45 und Bewölkung < 60 %
 *   ok:     alles andere
 * Regen = mindestens 2 mm Niederschlag bei Tmax > +1 °C (Schnee fällt dann
 * an der Bezugshöhe kaum noch). Ab Tag 8 ist es Trend (gedämpft dargestellt).
 */
export function skifensterKlasse(tag, vortag, summe72) {
  const n = tag.neuschnee ?? 0;
  const regen = (tag.niederschlag ?? 0) >= 2 && (tag.tmax ?? -99) > 1;
  if (n >= 5 && !regen) return 'schnee';
  if ((tag.boeen ?? 0) >= 60 || (tag.tmax ?? -99) > 3 || regen) return 'nein';
  const frisch = (vortag ?? 0) >= 5 || (summe72 ?? 0) >= 15;
  if (frisch && (tag.boeen ?? 0) < 45 && (tag.bewoelkung ?? 100) < 60) return 'gut';
  return 'ok';
}

/** Band über bis zu 14 Tage. tage: [{ datum, neuschnee, niederschlag, tmax, boeen, bewoelkung }] aufsteigend;
    vorher: Neuschnee der zwei Tage vor dem ersten Tag (Analyse), für Vortag und 72 h. */
export function skifensterBand(tage, vorher = []) {
  const reihe = [...vorher.map((v) => v ?? 0), ...tage.map((t) => t.neuschnee ?? 0)];
  const v = vorher.length;
  return tage.slice(0, 14).map((t, i) => ({
    ...t,
    klasse: skifensterKlasse(t, reihe[v + i - 1], (reihe[v + i] ?? 0) + (reihe[v + i - 1] ?? 0) + (reihe[v + i - 2] ?? 0)),
    trend: i >= 7,
  }));
}

export async function skifensterLesen(pool, gebiet, jetzt = new Date()) {
  if (!ID.test(gebiet)) return null;
  const heute = berlinDatum(jetzt);
  const [prog, ana] = await Promise.all([
    pool.query(`SELECT to_char(p.ziel_datum,'YYYY-MM-DD') AS datum, p.neuschnee_cm::float AS neuschnee, p.niederschlag_mm::float AS niederschlag,
                       p.temp_max::float AS tmax, p.boeen_max_kmh::float AS boeen, p.bewoelkung_tag::float AS bewoelkung, p.nullgrad_m::float AS nullgrad
                  FROM snow_prognose p WHERE p.gebiet=$1 AND p.lauf_id=(SELECT MAX(lauf_id) FROM snow_prognose WHERE gebiet=$1)
                   AND p.ziel_datum >= $2::date ORDER BY p.ziel_datum`, [gebiet, heute]),
    pool.query(`SELECT to_char(datum,'YYYY-MM-DD') AS datum, neuschnee_cm::float AS neuschnee FROM snow_beobachtung
                 WHERE gebiet=$1 AND quelle=$2 AND datum BETWEEN ($3::date - 2) AND ($3::date - 1) ORDER BY datum`, [gebiet, ANALYSE_QUELLE, heute]),
  ]);
  const je = new Map();
  for (const r of prog.rows) { if (!je.has(r.datum)) je.set(r.datum, []); je.get(r.datum).push(r); }
  const tage = [...je.entries()].slice(0, 14).map(([datum, xs]) => {
    const m = (f) => { const w = median(xs.map((x) => x[f])); return w === null ? null : Math.round(w * 10) / 10; };
    return { datum, neuschnee: m('neuschnee'), niederschlag: m('niederschlag'), tmax: m('tmax'), boeen: m('boeen'), bewoelkung: m('bewoelkung'), nullgrad: m('nullgrad') };
  });
  const vorher = [tagePlus(heute, -2), tagePlus(heute, -1)].map((d) => ana.rows.find((r) => r.datum === d)?.neuschnee ?? null);
  return { heute, tage: skifensterAuffuellen(skifensterBand(tage, vorher), heute) };
}

/** Immer 14 Tage ab heute: Tage ohne Prognose (Lauf endet früher) als „leer", nie als 0. */
export function skifensterAuffuellen(band, heute) {
  return Array.from({ length: 14 }, (_, i) => {
    const datum = tagePlus(heute, i);
    return band.find((t) => t.datum === datum) || { datum, klasse: 'leer', trend: i >= 7 };
  });
}

/* ── Rangwanderung (Saison) ──────────────────────────────────────────── */

/** Travel Score je Gebiet und Tag (letzte Bewertung des Tages, Berliner Tag), 28 Tage. */
export async function rangverlaufLesen(pool) {
  const r = await pool.query(`
    SELECT DISTINCT ON (gebiet, tag) gebiet, tag, travel FROM (
      SELECT gebiet, to_char(berechnet_at AT TIME ZONE 'Europe/Berlin','YYYY-MM-DD') AS tag, travel_score AS travel, berechnet_at
        FROM snow_bewertung WHERE berechnet_at > NOW() - interval '28 days') x
    ORDER BY gebiet, tag, berechnet_at DESC`);
  const tage = [...new Set(r.rows.map((x) => x.tag))].sort();
  return { tage, werte: r.rows.map((x) => ({ gebiet: x.gebiet, tag: x.tag, travel: x.travel })) };
}

/** Top n je Tag nach Travel Score → Rang je Gebiet und Tag (1 = bester), nur Gebiete, die am letzten Tag in der Top n sind. */
export function rangwanderung(verlauf, n = 10) {
  const jeTag = new Map();
  for (const w of verlauf.werte) { if (!jeTag.has(w.tag)) jeTag.set(w.tag, []); jeTag.get(w.tag).push(w); }
  const raenge = {};
  for (const tag of verlauf.tage) {
    const xs = (jeTag.get(tag) || []).filter((w) => typeof w.travel === 'number').sort((a, b) => b.travel - a.travel || a.gebiet.localeCompare(b.gebiet));
    xs.forEach((w, i) => { (raenge[w.gebiet] ||= {})[tag] = i + 1; });
  }
  const letzter = verlauf.tage[verlauf.tage.length - 1];
  const top = Object.keys(raenge).filter((g) => raenge[g][letzter] <= n).sort((a, b) => raenge[a][letzter] - raenge[b][letzter]);
  return { tage: verlauf.tage, linien: top.map((g) => ({ gebiet: g, raenge: verlauf.tage.map((t) => raenge[g][t] ?? null) })) };
}

/* ── Kachel-Proxy für die Pistenkarte ────────────────────────────────────
 * Der Browser lädt Kacheln nur von uns (CSP img-src 'self'). Grenzen:
 *   - Ebenen osm (OpenStreetMap) und pisten (OpenSnowMap), Zoom 11–15
 *   - nur Kacheln, die ein 0,6°-Rechteck (± 0,3°) um ein bekanntes Gebiet schneiden
 *   - Plattencache 14 Tage, höchstens 4 gleichzeitige Abrufe nach außen
 *   - Fehler beim Abruf → 1-px-transparente Kachel (die Karte bleibt benutzbar)
 * Nutzungsregeln der Kachelserver: eindeutiger User-Agent mit Kontakt, Cache,
 * keine Massenabrufe (tile.openstreetmap.org Tile Usage Policy).
 */
export const KACHEL_QUELLEN = {
  osm: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  pisten: (z, x, y) => `https://tiles.opensnowmap.org/pistes/${z}/${x}/${y}.png`,
  // Geländekarte mit Relief und Höhenlinien – wirkt im Gebirge wie eine Wanderkarte statt Straßenkarte (seit 02.12.2026 Grundkarte der Pistenkarte)
  topo: (z, x, y) => `https://${'abc'[(x + y) % 3]}.tile.opentopomap.org/${z}/${x}/${y}.png`,
};
export const KACHEL_USER_AGENT = 'bikosoc-dashboard (kontakt: data@bikolino.com)';
export const KACHEL_MAX_ALTER_MS = 14 * 86400e3;
export const LEERE_KACHEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** Grenzen einer Kachel in Grad (Web-Mercator). */
export function kachelGrenzen(z, x, y) {
  const n = 2 ** z;
  const lon = (k) => (k / n) * 360 - 180;
  const lat = (k) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * k) / n))) * 180) / Math.PI;
  return { west: lon(x), ost: lon(x + 1), nord: lat(y), sued: lat(y + 1) };
}

/** Darf diese Kachel geholt werden? gebiete: [{ lat, lon }]. */
export function kachelErlaubt(ebene, z, x, y, gebiete) {
  if (!KACHEL_QUELLEN[ebene]) return false;
  if (![z, x, y].every(Number.isInteger) || z < 11 || z > 15) return false;
  const n = 2 ** z;
  if (x < 0 || y < 0 || x >= n || y >= n) return false;
  const k = kachelGrenzen(z, x, y);
  return gebiete.some((g) => Number.isFinite(g.lat) && Number.isFinite(g.lon)
    && k.ost >= g.lon - 0.3 && k.west <= g.lon + 0.3 && k.nord >= g.lat - 0.3 && k.sued <= g.lat + 0.3);
}

/** Einfache Begrenzung gleichzeitiger Abrufe. */
export function begrenzer(max) {
  let laufend = 0; const warte = [];
  const weiter = () => { if (laufend < max && warte.length) { laufend++; warte.shift()(); } };
  return async (f) => {
    await new Promise((r) => { warte.push(r); weiter(); });
    try { return await f(); } finally { laufend--; weiter(); }
  };
}

export const kachelStatistik = { anfragen: 0, cache: 0, netz: 0, fehler: 0, abgelehnt: 0, netzMs: 0 };

/**
 * Kachel liefern: aus dem Cache, sonst vom Kachelserver (und dann cachen).
 * holen: (url, headers) → Promise<{ ok, status, buffer }> – austauschbar für Tests.
 */
export function kachelDienst({ ordner, holen, max = 4, jetzt = () => Date.now() }) {
  const begrenzt = begrenzer(max);
  return async function kachel(ebene, z, x, y) {
    kachelStatistik.anfragen++;
    const datei = path.join(ordner, ebene, String(z), String(x), `${y}.png`);
    try {
      const st = fs.statSync(datei);
      if (jetzt() - st.mtimeMs < KACHEL_MAX_ALTER_MS) { kachelStatistik.cache++; return { quelle: 'cache', buffer: fs.readFileSync(datei) }; }
    } catch { /* nicht im Cache */ }
    const start = Date.now();
    try {
      const r = await begrenzt(() => holen(KACHEL_QUELLEN[ebene](z, x, y), { 'User-Agent': KACHEL_USER_AGENT }));
      kachelStatistik.netzMs += Date.now() - start;
      if (!r.ok || !r.buffer || !r.buffer.length) throw new Error('HTTP ' + r.status);
      fs.mkdirSync(path.dirname(datei), { recursive: true });
      fs.writeFileSync(datei + '.tmp', r.buffer);
      fs.renameSync(datei + '.tmp', datei);
      kachelStatistik.netz++;
      return { quelle: 'netz', buffer: r.buffer };
    } catch (e) {
      kachelStatistik.fehler++;
      return { quelle: 'fehler', buffer: LEERE_KACHEL, fehler: String(e?.message || e).slice(0, 80) };
    }
  };
}

/** Standard-Abruf mit fetch (Node ≥ 18), 10 s Zeitlimit. */
export async function holenMitFetch(url, headers) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  return { ok: r.ok, status: r.status, buffer: r.ok ? Buffer.from(await r.arrayBuffer()) : null };
}
