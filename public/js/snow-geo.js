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
function snowRegionFlaeche(koordinaten, pufferKm = SNOW_PUFFER_KM) {
  const pk = koordinaten.filter((k) => Number.isFinite(k[0]) && Number.isFinite(k[1]));
  if (!pk.length) return [];
  /* Kreisradius wächst mit dem Puffer (v2b: Welt 350 km), nie unter 70 km */
  const kreis = Math.max(SNOW_KREIS_KM, pufferKm);
  if (pk.length <= 2) {
    return pk.map((k) => { const a = snowAbbildung(k[0], k[1]); return snowPuffer([[0, 0]], kreis).map(a.zurueck); });
  }
  const lat0 = pk.reduce((s, k) => s + k[0], 0) / pk.length;
  const lon0 = pk.reduce((s, k) => s + k[1], 0) / pk.length;
  const a = snowAbbildung(lat0, lon0);
  const huelle = snowKonvexeHuelle(pk.map(a.hin));
  return [snowPuffer(huelle, pufferKm).map(a.zurueck)];
}

/* v2b (02.12.2026): Puffer nach Zoomstufe, damit Regionen als Flächen lesbar sind.
   Stufe aus der sichtbaren Längenspanne: > 100° Welt, > 25° Kontinent, sonst Region. */
const SNOW_PUFFER_STUFEN = { welt: 350, kontinent: 160, region: 60 };
function snowZoomStufe(spanneGrad) {
  return spanneGrad > 100 ? 'welt' : spanneGrad > 25 ? 'kontinent' : 'region';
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
function snowRegionenBilden(gebiete, konfig, leitWahl, feld, pufferKm = SNOW_PUFFER_KM) {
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
      flaeche: snowRegionFlaeche(mitglieder.map((g) => [g.lat, g.lon]), pufferKm),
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

/* Leitgebiete, die im Weltzoom immer beschriftet werden (Owner 02.12.2026; Andermatt ab 07.12.2026). */
const SNOW_LABEL_PFLICHT = ['whistler', 'heavenly', 'lake-louise', 'zermatt', 'andermatt', 'arlberg', 'niseko', 'chamonix'];

/** Kurzname für Kartenlabels: Feld „kurz" der Regionsdatei, sonst Name ohne Zusätze. */
function snowKurzName(g, kurz) {
  return (kurz && g && kurz[g.id]) || snowLabelName(g && g.name);
}

/**
 * Beschriftungen platzieren (v2b). Kollisionen werden durch Versatz gelöst –
 * rechts, sonst links, sonst oben – nicht durch Weglassen:
 *   - Kontinent- und Regionszoom: alle Leitgebiete im Bild
 *   - Weltzoom: die maxWelt wertstärksten plus immer die Pflichtliste;
 *     findet ein Nicht-Pflicht-Label keinen freien Platz, entfällt es
 * kandidaten: [{ id, gebiet, x, y, breite, hoehe, wert }] – x/y = Punktmitte in Pixeln.
 * Ergebnis: Map id → 'r' | 'l' | 'o' | 'u' | 'ro' | 'ru' | 'lo' | 'lu'.
 */
function snowLabelPlatzierung(kandidaten, stufe, groesse, maxWelt = 12, pflicht = SNOW_LABEL_PFLICHT) {
  const istPflicht = (k) => pflicht.includes(k.gebiet);
  const welt = stufe === 'welt';
  const sortiert = [...kandidaten].sort((a, b) => (istPflicht(b) - istPflicht(a)) || ((b.wert ?? -1) - (a.wert ?? -1)) || String(a.id).localeCompare(String(b.id)));
  /* Reihenfolge der Ausweichstellen: rechts, links, oben (Auftrag), dann unten und schräg
     (rechts/links je eine Zeile höher oder tiefer), erst danach darf ein Pflichtlabel überlappen. */
  const SEITEN = ['r', 'l', 'o', 'u', 'ro', 'ru', 'lo', 'lu'];
  const box = (k, seite) => {
    const mitte = k.y - k.hoehe / 2;
    switch (seite) {
      case 'r': return { x: k.x + 10, y: mitte };
      case 'l': return { x: k.x - 10 - k.breite, y: mitte };
      case 'o': return { x: k.x - k.breite / 2, y: k.y - 12 - k.hoehe };
      case 'u': return { x: k.x - k.breite / 2, y: k.y + 12 };
      case 'ro': return { x: k.x + 10, y: mitte - 22 };
      case 'ru': return { x: k.x + 10, y: mitte + 22 };
      case 'lo': return { x: k.x - 10 - k.breite, y: mitte - 22 };
      default: return { x: k.x - 10 - k.breite, y: mitte + 22 };
    }
  };
  const innen = (b, k) => !groesse || (b.x >= 0 && b.y >= 0 && b.x + k.breite <= groesse.x && b.y + k.hoehe <= groesse.y);
  const belegt = [];
  const frei = (b, k) => !belegt.some((o) => b.x < o.x + o.breite + 4 && b.x + k.breite + 4 > o.x && b.y < o.y + o.hoehe + 2 && b.y + k.hoehe + 2 > o.y);
  const ergebnis = new Map();
  let weltAnzahl = 0;
  for (const k of sortiert) {
    const muss = !welt || istPflicht(k);
    if (welt && !muss && weltAnzahl >= maxWelt) continue;
    let seite = SEITEN.find((s) => { const b = box(k, s); return innen(b, k) && frei(b, k); });
    if (!seite && muss) seite = SEITEN.find((s) => innen(box(k, s), k)) || 'r';
    if (!seite) continue;
    const b = box(k, seite);
    belegt.push({ ...b, breite: k.breite, hoehe: k.hoehe });
    ergebnis.set(k.id, seite);
    if (welt && !istPflicht(k)) weltAnzahl++;
  }
  return ergebnis;
}

/* ── Bergprofil (Detailseite) ────────────────────────────────────────── */

/** FNV-1a-Hash eines Namens → Startwert des Zufallsgenerators (deterministisch je Gebiet). */
function snowHash(text) {
  let h = 2166136261;
  for (const c of String(text)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function snowZufall(start) {
  let a = start >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Geometrie des Bergprofils im Bild 960 × 300 (Prototyp). Kamm aus Tal- und
 * Gipfelhöhe, Form je Gebiet aus dem Namen; der Gipfel ist immer der höchste Punkt.
 * p: { name, tal, berg, schneefallgrenze?, nullgrad?, bezug?, station?: { hoehe }, lifte? }
 * Ergebnis null, wenn Tal/Gipfel fehlen oder unplausibel sind.
 */
function snowBergprofil(p) {
  const tal = Number(p && p.tal); const berg = Number(p && p.berg);
  if (!Number.isFinite(tal) || !Number.isFinite(berg) || berg <= tal) return null;
  /* Bildgröße: Vorgabe 960 × 300 (Prototyp); die Detailseite übergibt die gemessene Breite */
  const B = Number(p.breite) || 960; const H = Number(p.hoehe) || 300;
  const L0 = B < 520 ? 44 : 60; const R0 = B - (B < 520 ? 14 : 60); const OBEN = 40; const UNTEN = H - 38;
  const d = berg - tal;
  const lo = tal - d * 0.08; const hi = berg + d * 0.1;
  const y = (h) => UNTEN - ((h - lo) / (hi - lo)) * (UNTEN - OBEN);
  const z = snowZufall(snowHash(p.name || ''));
  const N = 11;
  const spitze = 3 + Math.floor(z() * 5); // Index 3…7
  const hoehen = [];
  for (let i = 0; i < N; i++) {
    if (i === 0 || i === N - 1) { hoehen.push(tal); continue; }
    if (i === spitze) { hoehen.push(berg); continue; }
    const abstand = Math.abs(i - spitze) / (N - 1);
    const h = tal + d * Math.min(0.93, (0.5 + 0.45 * z()) * (1 - abstand * 0.75));
    hoehen.push(Math.max(tal + d * 0.15, h));
  }
  const punkte = hoehen.map((h, i) => [L0 + ((R0 - L0) * i) / (N - 1), y(h)]);
  /* Ort auf dem Kamm in gegebener Höhe: links bzw. rechts vom Gipfel interpoliert */
  const amKamm = (h, rechts) => {
    const hz = Math.min(berg, Math.max(tal, h));
    const idx = rechts ? [...Array(N - spitze).keys()].map((k) => spitze + k) : [...Array(spitze + 1).keys()].reverse();
    for (let k = 0; k < idx.length - 1; k++) {
      const a = idx[k]; const b = idx[k + 1];
      const ha = hoehen[a]; const hb = hoehen[b];
      if ((hz <= ha && hz >= hb) || (hz >= ha && hz <= hb)) {
        const t = ha === hb ? 0 : (hz - ha) / (hb - ha);
        return [punkte[a][0] + (punkte[b][0] - punkte[a][0]) * t, y(hz)];
      }
    }
    return [punkte[spitze][0], y(hz)];
  };
  const linien = [];
  for (let h = Math.ceil(lo / 500) * 500; h <= hi; h += 500) linien.push({ hoehe: h, y: y(h) });
  const imBild = (v) => (Number.isFinite(v) ? Math.min(UNTEN, Math.max(OBEN - 20, v)) : null);
  const sg = Number(p.schneefallgrenze);
  const ng = Number(p.nullgrad);
  const anzahl = Math.max(0, Math.min(8, Number(p.lifte) || 0));
  const lifte = [];
  for (let i = 0; i < anzahl; i++) {
    const rechts = i % 2 === 1;
    const ziel = amKamm(tal + d * (0.55 + 0.4 * z()), rechts);
    const fuss = [Math.max(L0 + 30, Math.min(R0 - 30, ziel[0] + (rechts ? 1 : -1) * (40 + 80 * z()))), y(tal + d * 0.08 * z())];
    lifte.push([fuss[0], fuss[1], ziel[0], ziel[1]]);
  }
  return {
    breite: B, hoehe: H, links: L0, rechts: R0, boden: UNTEN, punkte, gipfel: punkte[spitze], linien,
    schneeY: Number.isFinite(sg) && p.schneefallgrenze !== null && p.schneefallgrenze !== undefined ? imBild(y(sg)) : null,
    nullY: Number.isFinite(ng) && p.nullgrad !== null && p.nullgrad !== undefined ? imBild(y(ng)) : null,
    bezug: Number.isFinite(Number(p.bezug)) && p.bezug ? amKamm(Number(p.bezug), false) : null,
    station: p.station && Number.isFinite(Number(p.station.hoehe)) ? amKamm(Number(p.station.hoehe), true) : null,
    lifte, y,
  };
}

/* ── Saison ──────────────────────────────────────────────────────────── */

/**
 * Abweichung Saison bisher gegenüber Mittel je Gebiet, Anteil in % (100 = Mittel).
 * modus 'auswahl': die 15 stärksten und die 15 schwächsten; 'alle': alle, absteigend.
 */
function snowAbweichung(gebiete, modus, region) {
  const xs = (gebiete || []).filter((g) => typeof g.summe === 'number' && typeof g.mittel === 'number' && g.mittel > 0 && (!region || g.region === region))
    .map((g) => ({ ...g, anteil: Math.round((g.summe / g.mittel) * 100) }))
    .sort((a, b) => b.anteil - a.anteil || String(a.name).localeCompare(String(b.name)));
  if (modus === 'alle' || xs.length <= 30) return xs;
  return xs.slice(0, 15).concat(xs.slice(-15));
}

/* ── Kopf „Schneelage": deterministische Textbausteine ───────────────── */

const snowZahl = (x) => String(Math.round(x));

/**
 * Saison bisher je Alpenregion gegenüber dem Mittel (Owner 05.12.2026: „die Alpen warten“
 * stimmt nur teilweise – die Westalpen haben mehr Schnee als üblich). Je Region der Median
 * der Gebietsanteile (100 = Mittel), damit ein einzelnes Gebiet die Region nicht kippt.
 * saison: Antwort von /api/snow/saison ({ gebiete: [{ gebiet, summe, mittel, bis }] }).
 * Ergebnis absteigend nach Anteil; über = ≥ 115 %, unter = ≤ 85 %.
 */
function snowSaisonAlpen(regionen, saison) {
  const werte = new Map(((saison && saison.gebiete) || [])
    .filter((g) => typeof g.summe === 'number' && typeof g.mittel === 'number' && g.mittel > 0)
    .map((g) => [g.gebiet, { anteil: (g.summe / g.mittel) * 100, bis: g.bis || null }]));
  let bis = null;
  const liste = [];
  for (const r of (regionen || []).filter((x) => x.alpen)) {
    const xs = r.mitglieder.map((g) => werte.get(g.id)).filter(Boolean);
    if (!xs.length) continue;
    const sortiert = xs.map((x) => x.anteil).sort((a, b) => a - b);
    const mitte = Math.floor(sortiert.length / 2);
    const median = sortiert.length % 2 ? sortiert[mitte] : (sortiert[mitte - 1] + sortiert[mitte]) / 2;
    liste.push({ name: r.name, anteil: Math.round(median), gebiete: xs.length });
    for (const x of xs) if (x.bis && (!bis || x.bis > bis)) bis = x.bis;
  }
  liste.sort((a, b) => b.anteil - a.anteil || String(a.name).localeCompare(String(b.name)));
  return { liste, ueber: liste.filter((x) => x.anteil >= 115), unter: liste.filter((x) => x.anteil <= 85).reverse(), bis };
}

/**
 * Schlagzeile, Sätze und vier Kennzahlen aus den Daten.
 * gebiete: Zeilen aus /api/snow/uebersicht (nur frische, ≤ 18 h, zählen)
 * regionen: Ergebnis von snowRegionenBilden(…, 'n72')
 * saison: optional /api/snow/saison – ergänzt die Saisonlage der Alpen
 */
function snowHeroText(gebiete, regionen, schwellen, saison) {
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
  const fremdText = fremd.length === 2 ? `${fremd[0]} und ${fremd[1]}` : fremd[0];
  /* Ohne Neuschnee in den Alpen entscheidet die Saison bisher, ob „die Alpen warten“ stimmt:
     Liegt eine Alpenregion deutlich über dem Mittel, wird sie genannt statt „warten“. */
  const sa = snowSaisonAlpen(regionen, saison);
  // Für die Schlagzeile zählt eine Region mit mindestens zwei Gebieten; ein Einzelgebiet ist zu dünn belegt
  const vorn = sa.ueber.find((x) => x.gebiete >= 2) || null;
  if (chance) schlagzeile = `Reisegelegenheit: ${snowLabelName(chance.name)} mit Travel Score ${chance.travel}.`;
  else if (alpenSchnee && fremd.length) schlagzeile = `Neuschnee in den Alpen und in ${fremd[0]}.`;
  else if (alpenSchnee) schlagzeile = 'Die Alpen bekommen Neuschnee.';
  else if (fremd.length && vorn) schlagzeile = `${fremdText} ${fremd.length === 2 ? 'legen' : 'legt'} nach; ${vorn.name} bei ${vorn.anteil} % des üblichen Schnees.`;
  else if (fremd.length) schlagzeile = `${fremdText} ${fremd.length === 2 ? 'legen' : 'legt'} vor, die Alpen warten.`;
  else if (vorn) schlagzeile = `Ruhige Schneelage; ${vorn.name} bei ${vorn.anteil} % des üblichen Schnees.`;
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
  // Saisonsatz: die zwei stärksten und die zwei schwächsten Alpenregionen, nur wenn deutlich abweichend
  if (sa.ueber.length || sa.unter.length) {
    const nenn = (xs) => xs.slice(0, 2).map((x) => `${x.name} ${x.anteil} %`).join(', ');
    const teile = [];
    if (sa.ueber.length) teile.push(`über dem Mittel ${nenn(sa.ueber)}`);
    if (sa.unter.length) teile.push(`darunter ${nenn(sa.unter)}`);
    const stand = sa.bis ? ` (bis ${sa.bis.slice(8, 10)}.${sa.bis.slice(5, 7)}.)` : '';
    saetze.push(`Saison bisher in den Alpen${stand}: ${teile.join('; ')}.`);
  }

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

/* ── Aktions-Links der Detailseite (Owner-Auftrag design-snow-links, 02.12.2026) ── */

/** Suchmaschinen: ein Link dorthin wird nie gezeigt, auch wenn er in einer Datei stünde. */
const SNOW_SUCHMASCHINEN = /(^|\.)(google|duckduckgo|bing|ecosia|yahoo|yandex|baidu|startpage|qwant)\.|(^|\.)search\.brave\./i;

/** Nur echte Navigationsziele: http(s), keine Suchmaschine, keine Suchanfrage. */
function snowLinkZulaessig(url) {
  if (typeof url !== 'string' || !/^https?:\/\/[^\s"'<>]+$/i.test(url)) return false;
  let u;
  try { u = new URL(url); } catch (e) { return false; }
  if (SNOW_SUCHMASCHINEN.test(u.hostname)) return false;
  if (/\/(search|suche|recherche)(\/|$)/i.test(u.pathname)) return false;
  return !['q', 's', 'query', 'search', 'suche'].some((p) => u.searchParams.has(p));
}

/**
 * Die vier Aktions-Chips eines Gebiets aus snow-links.json, in fester Reihenfolge.
 * Ohne geprüfte URL entfällt der Chip still – es gibt bewusst keinen Ausweichlink auf eine Suche.
 */
function snowAktionsLinks(eintrag) {
  /* Ab 07.12.2026 zusätzlich Tourismus und die Bewertungsportale; der Liftbetreiber hängt am Titel (snowBetreiberLink). */
  const typen = [['schneebericht', 'Schneebericht'], ['pistenplan', 'Pistenplan'], ['webcams', 'Webcams'], ['lawinen', 'Lawinen'],
    ['tourismus', 'Tourismus'], ['skiresort', 'skiresort.info'], ['bergfex', 'bergfex']];
  return typen
    .filter(([feld]) => eintrag && eintrag[feld] && snowLinkZulaessig(eintrag[feld].url))
    .map(([feld, text]) => ({ feld, text, url: eintrag[feld].url, quelle: eintrag[feld].quelle }));
}

/** Reihen der Aktions-Links im Kopf der Detailseite (Owner 26.12.2026): oben die ersten vier, darunter der Rest,
 *  Reihenfolge unverändert. Leere Einträge entfallen; ohne Links keine Reihe. */
function snowLinkReihen(chips) {
  const alle = (chips || []).filter(Boolean);
  return [alle.slice(0, 4), alle.slice(4)].filter((r) => r.length);
}

/** Liftbetreiber mit Ticketverkauf (Owner 07.12.2026): Ziel des Titels der Detailseite, sonst null. */
function snowBetreiberLink(eintrag) {
  const b = eintrag && eintrag.betreiber;
  return b && snowLinkZulaessig(b.url) ? b.url : null;
}
