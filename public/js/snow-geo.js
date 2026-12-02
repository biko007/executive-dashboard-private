/* Snow Monitor v2 – reine Ableitungen ohne DOM (Owner-Auftrag design-snow-v2a, 02.12.2026).
 *
 * Alles hier rechnet nur aus den Daten von GET /api/snow/uebersicht und der
 * Regionsdatei public/js/snow-regionen.json. Keine Bewertung, kein Netz.
 * Die Tests (test/snow-v2a.test.mjs) laden diese Datei unverändert in eine
 * VM; deshalb nur Funktionsdeklarationen und Konstanten, keine Browser-Globals.
 *
 *   Regionsflächen: konvexe Hülle der Mitglieder, 60 km gepuffert und
 *   gerundet; bei 1–2 Mitgliedern je Mitglied ein Kreis mit 70 km. Rechnung
 *   in einer flachen Abbildung um den Regionsmittelpunkt (km), genau genug
 *   für Flächen von einigen hundert Kilometern.
 */

const SNOW_PUFFER_KM = 60;
const SNOW_KREIS_KM = 70;
/* Klassengrenzen der Schnee-Skala je Werteart (Stufe 0…5). */
const SNOW_SKALA = { cm: [5, 15, 30, 50, 100], hs: [30, 60, 100, 150, 250], score: [40, 55, 65, 75, 85], tag: [1, 5, 10, 20, 30] };

/** Stufe 0…5 der Schnee-Skala; -1 = kein Wert. */
function snowStufe(wert, art) {
  if (wert === null || wert === undefined || Number.isNaN(wert)) return -1;
  const g = SNOW_SKALA[art] || SNOW_SKALA.cm;
  let k = 0;
  for (let i = 0; i < g.length; i++) if (wert >= g[i]) k = i + 1;
  return k;
}

/* ── Geometrie ───────────────────────────────────────────────────────── */

/** Abbildung lat/lon ↔ km um einen Bezugspunkt (gleichabständig, lokal). */
function snowAbbildung(lat0, lon0) {
  const kx = 111.32 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110.57;
  return {
    hin: ([lat, lon]) => [(lon - lon0) * kx, (lat - lat0) * ky],
    zurueck: ([x, y]) => [lat0 + y / ky, lon0 + x / kx],
  };
}

/** Konvexe Hülle (Monotone Chain), gegen den Uhrzeigersinn, ohne Doppelpunkte. */
function snowKonvexeHuelle(punkte) {
  const p = [...new Map(punkte.map((q) => [q[0].toFixed(6) + ',' + q[1].toFixed(6), q])).values()]
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length <= 2) return p;
  const kreuz = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const unten = [];
  for (const q of p) { while (unten.length >= 2 && kreuz(unten[unten.length - 2], unten[unten.length - 1], q) <= 0) unten.pop(); unten.push(q); }
  const oben = [];
  for (const q of [...p].reverse()) { while (oben.length >= 2 && kreuz(oben[oben.length - 2], oben[oben.length - 1], q) <= 0) oben.pop(); oben.push(q); }
  return unten.slice(0, -1).concat(oben.slice(0, -1));
}

/**
 * Puffer um ein konvexes Polygon (gegen den Uhrzeigersinn): jede Kante um r
 * nach außen versetzt, an jeder Ecke ein Kreisbogen (= Minkowski-Summe mit
 * einem Kreis). Ergebnis ist wieder konvex und rund. Ein- und Zweipunkt-
 * Polygone ergeben Kreis bzw. Kapsel.
 */
function snowPuffer(polygon, r, schritteJeVollkreis = 48) {
  const n = polygon.length;
  if (n === 0) return [];
  if (n === 1) {
    const [x, y] = polygon[0];
    return Array.from({ length: schritteJeVollkreis }, (_, i) => {
      const w = (2 * Math.PI * i) / schritteJeVollkreis;
      return [x + r * Math.cos(w), y + r * Math.sin(w)];
    });
  }
  const aussen = (a, b) => { const dx = b[0] - a[0]; const dy = b[1] - a[1]; return Math.atan2(-dx, dy); };
  const ergebnis = [];
  for (let i = 0; i < n; i++) {
    const vor = polygon[(i - 1 + n) % n]; const hier = polygon[i]; const nach = polygon[(i + 1) % n];
    let w0 = aussen(vor, hier); let w1 = aussen(hier, nach);
    while (w1 < w0) w1 += 2 * Math.PI;
    const schritte = Math.max(1, Math.ceil(((w1 - w0) / (2 * Math.PI)) * schritteJeVollkreis));
    for (let s = 0; s <= schritte; s++) {
      const w = w0 + ((w1 - w0) * s) / schritte;
      ergebnis.push([hier[0] + r * Math.cos(w), hier[1] + r * Math.sin(w)]);
    }
  }
  return ergebnis;
}

/**
 * Fläche einer Region als Liste von Ringen [[lat, lon], …]:
 * ≥ 3 Mitglieder → eine gepufferte Hülle; 1–2 Mitglieder → je ein Kreis.
 */
function snowRegionFlaeche(koordinaten) {
  const pk = koordinaten.filter((k) => Number.isFinite(k[0]) && Number.isFinite(k[1]));
  if (!pk.length) return [];
  if (pk.length <= 2) {
    return pk.map((k) => { const a = snowAbbildung(k[0], k[1]); return snowPuffer([[0, 0]], SNOW_KREIS_KM).map(a.zurueck); });
  }
  const lat0 = pk.reduce((s, k) => s + k[0], 0) / pk.length;
  const lon0 = pk.reduce((s, k) => s + k[1], 0) / pk.length;
  const a = snowAbbildung(lat0, lon0);
  const huelle = snowKonvexeHuelle(pk.map(a.hin));
  return [snowPuffer(huelle, SNOW_PUFFER_KM).map(a.zurueck)];
}

/* ── Regionen, Leitgebiet, Nummern ───────────────────────────────────── */

/** Mittelwert, bei ≥ 4 Werten Median; null ohne Werte. */
function snowRegionWert(werte) {
  const a = werte.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((p, q) => p - q);
  if (!a.length) return null;
  if (a.length >= 4) return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
  return a.reduce((s, x) => s + x, 0) / a.length;
}

/** Name für Beschriftungen: ohne Zusatz in Klammern, ohne zweite Hälfte nach „ / " oder „ – ". */
function snowLabelName(name) {
  return String(name || '').split(' (')[0].split(' / ')[0].split(' – ')[0].trim();
}

/**
 * Gebiete zu Skiregionen gruppieren.
 * konfig: { regionen: [{ id, name, leit, mitglieder, alpen? }] }
 * leitWahl: { regionId: gebietId } aus den Einstellungen (Vorrang vor der Datei).
 * Nicht zugeordnete Gebiete werden Einzelregionen ("einzel-<id>").
 * Leitgebiet: Wahl → Vorgabe der Datei → wertstärkstes Mitglied.
 */
function snowRegionenBilden(gebiete, konfig, leitWahl, feld) {
  const nachId = new Map(gebiete.map((g) => [g.id, g]));
  const vergeben = new Set();
  const regionen = [];
  const wert = (g) => (g && typeof g[feld] === 'number' ? g[feld] : null);
  const bauen = (id, name, mitglieder, leitVorgabe, alpen) => {
    if (!mitglieder.length) return;
    const wahl = leitWahl && leitWahl[id];
    let leit = mitglieder.find((g) => g.id === wahl) || mitglieder.find((g) => g.id === leitVorgabe);
    if (!leit) leit = [...mitglieder].sort((a, b) => (wert(b) ?? -1) - (wert(a) ?? -1) || a.name.localeCompare(b.name))[0];
    regionen.push({
      id, name, alpen: !!alpen, leit, mitglieder,
      wert: snowRegionWert(mitglieder.map(wert)),
      nummern: snowNummern(mitglieder, leit, feld),
      flaeche: snowRegionFlaeche(mitglieder.map((g) => [g.lat, g.lon])),
    });
  };
  for (const r of (konfig && konfig.regionen) || []) {
    const mitglieder = (r.mitglieder || []).map((id) => nachId.get(id)).filter(Boolean);
    mitglieder.forEach((g) => vergeben.add(g.id));
    bauen(r.id, r.name, mitglieder, r.leit, r.alpen);
  }
  for (const g of gebiete) if (!vergeben.has(g.id)) bauen('einzel-' + g.id, snowLabelName(g.name), [g], g.id, false);
  return regionen.sort((a, b) => (b.wert ?? -1) - (a.wert ?? -1) || a.name.localeCompare(b.name));
}

/** Nummern 1…n je Region für alle Mitglieder außer dem Leitgebiet, nach Wert absteigend (fehlend zuletzt, dann Name). */
function snowNummern(mitglieder, leit, feld) {
  const w = (g) => (typeof g[feld] === 'number' ? g[feld] : null);
  return mitglieder.filter((g) => g !== leit)
    .sort((a, b) => (w(b) ?? -Infinity) - (w(a) ?? -Infinity) || String(a.name).localeCompare(String(b.name)))
    .map((g, i) => ({ nr: i + 1, gebiet: g }));
}

/**
 * Beschriftungen ohne Überlappung: in Reihenfolge des Regionswerts (stärkste
 * zuerst) setzen, Kollisionen überspringen. Am Weltzoom höchstens maxWelt.
 * kandidaten: [{ id, x, y, breite, hoehe, wert }] in Bildschirm-Pixeln.
 */
function snowLabelAuswahl(kandidaten, weltZoom, maxWelt = 12) {
  const gesetzt = [];
  const sortiert = [...kandidaten].sort((a, b) => (b.wert ?? -1) - (a.wert ?? -1));
  for (const k of sortiert) {
    if (weltZoom && gesetzt.length >= maxWelt) break;
    const kollision = gesetzt.some((g) => k.x < g.x + g.breite + 4 && k.x + k.breite + 4 > g.x && k.y < g.y + g.hoehe + 2 && k.y + k.hoehe + 2 > g.y);
    if (!kollision) gesetzt.push(k);
  }
  return new Set(gesetzt.map((k) => k.id));
}

/* ── Kopf „Schneelage": deterministische Textbausteine ───────────────── */

const snowZahl = (x) => String(Math.round(x));

/**
 * Schlagzeile, zwei Sätze und vier Kennzahlen aus den Daten.
 * gebiete: Zeilen aus /api/snow/uebersicht (nur frische, ≤ 18 h, zählen)
 * regionen: Ergebnis von snowRegionenBilden(…, 'n72')
 */
function snowHeroText(gebiete, regionen, schwellen) {
  const frisch = (gebiete || []).filter((g) => g.alterStunden <= 18);
  const s = schwellen || {};
  const schwelle = (g) => (g.fern ? (s.travelMinFern ?? 78) : (s.travelMin ?? 72));
  const max = (xs, f) => xs.filter((g) => typeof g[f] === 'number').sort((a, b) => b[f] - a[f])[0] || null;
  const regionMax = (r) => max(r.mitglieder.filter((g) => g.alterStunden <= 18), 'n72');

  // stärkste Regionen nach dem höchsten 72-h-Wert eines Mitglieds (ab 10 cm nennenswert)
  const stark = (regionen || []).map((r) => ({ r, g: regionMax(r) })).filter((x) => x.g && x.g.n72 >= 10)
    .sort((a, b) => b.g.n72 - a.g.n72);
  const alpen = frisch.filter((g) => (regionen || []).some((r) => r.alpen && r.mitglieder.includes(g)));
  const alpenMax = max(alpen, 'n72');
  const alpenProg = max(alpen, 'f7');
  const alpenSchnee = alpenMax && alpenMax.n72 >= 10;
  const fern = max(frisch.filter((g) => g.fern), 'travel');
  const bestes = max(frisch, 'travel');
  const chance = frisch.filter((g) => g.travel >= schwelle(g)).sort((a, b) => b.travel - a.travel)[0] || null;

  let schlagzeile;
  const fremd = stark.filter((x) => !x.r.alpen).slice(0, 2).map((x) => x.r.name);
  if (chance) schlagzeile = `Reisegelegenheit: ${snowLabelName(chance.name)} mit Travel Score ${chance.travel}.`;
  else if (alpenSchnee && fremd.length) schlagzeile = `Neuschnee in den Alpen und in ${fremd[0]}.`;
  else if (alpenSchnee) schlagzeile = 'Die Alpen bekommen Neuschnee.';
  else if (fremd.length === 2) schlagzeile = `${fremd[0]} und ${fremd[1]} legen vor, die Alpen warten.`;
  else if (fremd.length === 1) schlagzeile = `${fremd[0]} legt vor, die Alpen warten.`;
  else schlagzeile = 'Ruhige Schneelage weltweit.';

  const saetze = [];
  if (stark.length) {
    const teile = stark.slice(0, 3).map((x, i) => (i === 0
      ? `${x.r.name} meldet ${snowZahl(x.g.n72)} cm in 72 h (${snowLabelName(x.g.name)})`
      : `${x.r.name} ${snowZahl(x.g.n72)} cm`));
    saetze.push(teile.join(', ') + '.');
  } else {
    saetze.push('Nirgends mehr als 10 cm Neuschnee in 72 h.');
  }
  let alpenSatz;
  if (alpenSchnee) alpenSatz = `In den Alpen fallen bis zu ${snowZahl(alpenMax.n72)} cm (${snowLabelName(alpenMax.name)})`;
  else if (alpenProg && alpenProg.f7 >= 15) alpenSatz = `In den Alpen bleibt es vorerst ruhig, bis zu ${snowZahl(alpenProg.f7)} cm sind in 7 Tagen erwartet (${snowLabelName(alpenProg.name)})`;
  else alpenSatz = 'In den Alpen bleibt es trocken';
  let fernSatz = '';
  if (fern) {
    fernSatz = fern.travel >= schwelle(fern)
      ? `${snowLabelName(fern.name)} ist mit Travel Score ${fern.travel} das beste Fernziel und erreicht die Schwelle ${schwelle(fern)}`
      : `${snowLabelName(fern.name)} bleibt mit Travel Score ${fern.travel} das beste Fernziel, erreicht die Schwelle ${schwelle(fern)} aber noch nicht`;
  }
  saetze.push(fernSatz ? `${alpenSatz}; ${fernSatz}.` : `${alpenSatz}.`);

  const regionVon = (g) => ((regionen || []).find((r) => r.mitglieder.includes(g)) || {}).name || '';
  const n72 = max(frisch, 'n72');
  const f7 = max(frisch, 'f7');
  const lawine = frisch.filter((g) => typeof g.lawine === 'number' && g.lawine >= 3).sort((a, b) => b.lawine - a.lawine);
  const kpis = {
    bestes: bestes ? { gebiet: bestes, schwelle: schwelle(bestes), gelegenheit: !!chance && chance === bestes } : null,
    gelegenheit: chance,
    n72: n72 && n72.n72 > 0 ? { gebiet: n72, region: regionVon(n72) } : null,
    f7: f7 && f7.f7 > 0 ? { gebiet: f7, region: regionVon(f7) } : null,
    lawine: { anzahl: lawine.length, hoechste: lawine[0] ? lawine[0].lawine : null, namen: lawine.slice(0, 2).map((g) => snowLabelName(g.name)) },
  };
  return { schlagzeile, saetze, kpis };
}

/* ── Schneewolke ─────────────────────────────────────────────────────── */

/** Quantilgrenzen (20/40/60/80 %) für 5 Schriftstufen. */
function snowWolkeGrenzen(werte) {
  const a = werte.filter((x) => typeof x === 'number' && x > 0).sort((p, q) => p - q);
  if (!a.length) return [];
  const q = (p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
  return [q(0.2), q(0.4), q(0.6), q(0.8)];
}
function snowWolkeStufe(wert, grenzen) {
  let s = 1;
  for (const g of grenzen) if (wert >= g) s++;
  return Math.min(5, s);
}
/**
 * Einträge der Wolke: alle Gebiete mit Prognose 7 T > 0, höchstens max.
 * Reihenfolge „von innen nach außen": die größten stehen in der Mitte.
 */
function snowWolke(gebiete, max) {
  const xs = (gebiete || []).filter((g) => typeof g.f7 === 'number' && g.f7 > 0).sort((a, b) => b.f7 - a.f7 || a.name.localeCompare(b.name));
  const auswahl = typeof max === 'number' ? xs.slice(0, max) : xs;
  const grenzen = snowWolkeGrenzen(auswahl.map((g) => g.f7));
  const links = []; const rechts = [];
  auswahl.forEach((g, i) => (i % 2 ? rechts : links).push({ gebiet: g, stufe: snowWolkeStufe(g.f7, grenzen) }));
  return { grenzen, eintraege: links.reverse().concat(rechts) };
}

/* ── Schneekalender ──────────────────────────────────────────────────── */

/** CSS-Klassen einer Kalenderzelle: Stufe nach cm/Tag, Prognose gestrichelt, fehlend leer. */
function snowKalenderKlasse(zelle) {
  if (!zelle || zelle.wert === null || zelle.wert === undefined) return 'd leer' + (zelle && zelle.prog ? ' p' : '');
  return 'd c' + snowStufe(zelle.wert, 'tag') + (zelle.prog ? ' p' : '');
}
