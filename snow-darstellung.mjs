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
