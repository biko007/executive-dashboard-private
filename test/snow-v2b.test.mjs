// Snow Monitor v2, Teil B (Owner-Auftrag design-snow-v2b, 02.12.2026):
// Skifenster-Regel, Bergprofil-Geometrie, Kachel-Proxy-Grenzen und Cache,
// Abweichungsgrafik, Kurznamen, Label-Pflichtliste und Versatz, Zoompuffer, Rangwanderung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { skifensterKlasse, skifensterBand, skifensterAuffuellen, kachelErlaubt, kachelGrenzen, kachelDienst, kachelStatistik, LEERE_KACHEL, KACHEL_USER_AGENT, begrenzer, rangwanderung } from '../snow-darstellung.mjs';

const hier = path.dirname(fileURLToPath(import.meta.url));
const ctx = {};
vm.runInNewContext(fs.readFileSync(path.join(hier, '..', 'public/js/snow-geo.js'), 'utf-8')
  + '\nthis.geo = { snowBergprofil, snowAbweichung, snowKurzName, snowLabelPlatzierung, SNOW_LABEL_PFLICHT, snowZoomStufe, SNOW_PUFFER_STUFEN, snowRegionFlaeche, snowHash };', ctx);
const G = ctx.geo;
const konfig = JSON.parse(fs.readFileSync(path.join(hier, '..', 'public/js/snow-regionen.json'), 'utf-8'));
const km = (a, b) => {
  const r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

/* ── Skifenster: 6 Fälle ── */
const tag = (w) => ({ neuschnee: 0, niederschlag: 0, tmax: -5, boeen: 20, bewoelkung: 30, ...w });
test('Skifenster 1: ≥ 5 cm Neuschnee = schnee, auch bei Sturm', () => {
  assert.equal(skifensterKlasse(tag({ neuschnee: 10, niederschlag: 9, boeen: 68 }), 0, 10), 'schnee');
});
test('Skifenster 2: Böen ≥ 60 = nein', () => {
  assert.equal(skifensterKlasse(tag({ boeen: 60 }), 8, 20), 'nein');
});
test('Skifenster 3: mild (Tmax > +3 °C) = nein', () => {
  assert.equal(skifensterKlasse(tag({ tmax: 3.5 }), 0, 0), 'nein');
});
test('Skifenster 4: Regen (≥ 2 mm bei Tmax > +1 °C) = nein, auch mit etwas Neuschnee', () => {
  assert.equal(skifensterKlasse(tag({ neuschnee: 6, niederschlag: 12, tmax: 2 }), 0, 0), 'nein');
});
test('Skifenster 5: gut nach Schneefall (Vortag ≥ 5 cm oder 72 h ≥ 15 cm), ruhig und klar', () => {
  assert.equal(skifensterKlasse(tag({}), 5, 5), 'gut');
  assert.equal(skifensterKlasse(tag({}), 2, 15), 'gut');
  assert.equal(skifensterKlasse(tag({ boeen: 45 }), 8, 20), 'ok', 'Böen 45 nicht mehr gut');
  assert.equal(skifensterKlasse(tag({ bewoelkung: 60 }), 8, 20), 'ok', 'Bewölkung 60 % nicht mehr gut');
});
test('Skifenster 6: Band über 14 Tage, Vortag aus der Analyse, Trend ab Tag 8', () => {
  const tage = Array.from({ length: 16 }, (_, i) => tag({ datum: `2026-12-${String(i + 2).padStart(2, '0')}`, neuschnee: i === 1 ? 10 : 0 }));
  const band = skifensterBand(tage, [0, 6]);
  assert.equal(band.length, 14);
  assert.equal(band[0].klasse, 'gut', 'Vortag (Analyse) 6 cm');
  assert.equal(band[1].klasse, 'schnee');
  assert.equal(band[2].klasse, 'gut', 'Tag nach 10 cm');
  assert.equal(band[3].klasse, 'ok', 'zwei Tage nach 10 cm: Vortag 0, 72 h nur 10 cm');
  assert.ok(!band[6].trend && band[7].trend && band[13].trend, 'Trend ab Tag 8');
  const kurz = skifensterAuffuellen(skifensterBand(tage.slice(0, 13), [0, 6]), '2026-12-02');
  assert.equal(kurz.length, 14, 'immer 14 Zellen');
  assert.deepEqual({ ...kurz[13] }, { datum: '2026-12-15', klasse: 'leer', trend: true }, 'fehlender Tag leer, nie 0');
});

/* ── Bergprofil ── */
test('Bergprofil: Gipfel ist der höchste Punkt, je Name eigener Kamm, Schneegrenze und Marker im Bild', () => {
  for (const name of ['Heavenly', 'Zermatt / Matterhorn Ski Paradise', 'Niseko United', 'Alta']) {
    const g = G.snowBergprofil({ name, tal: 1998, berg: 3060, bezug: 2741, nullgrad: 2600, schneefallgrenze: 2300, station: { hoehe: 2603 }, lifte: 28 });
    const minY = Math.min(...g.punkte.map((p) => p[1]));
    assert.equal(g.gipfel[1], minY, name + ': Gipfel höchster Punkt');
    assert.equal(g.punkte.filter((p) => p[1] === minY).length, 1, 'nur ein Gipfel');
    for (const [x, y] of [g.bezug, g.station, ...g.punkte]) assert.ok(x >= 0 && x <= g.breite && y >= 0 && y <= g.hoehe, `${name}: Punkt im Bild ${x},${y}`);
    assert.ok(g.schneeY > g.nullY && Math.abs(g.schneeY - g.y(2300)) < 1e-9, 'Schneegrenze = Nullgrad − 300 m, unterhalb der Nullgradlinie');
    assert.equal(g.lifte.length, 8, 'höchstens 8 Lifte');
    assert.ok(g.linien.every((l) => l.hoehe % 500 === 0) && g.linien.some((l) => l.hoehe === 2500));
  }
  const a = G.snowBergprofil({ name: 'Heavenly', tal: 1998, berg: 3060 });
  const b = G.snowBergprofil({ name: 'Heavenly', tal: 1998, berg: 3060 });
  const c = G.snowBergprofil({ name: 'Vail', tal: 1998, berg: 3060 });
  assert.deepEqual(JSON.parse(JSON.stringify(a.punkte)), JSON.parse(JSON.stringify(b.punkte)), 'deterministisch');
  assert.notDeepEqual(JSON.parse(JSON.stringify(a.punkte)), JSON.parse(JSON.stringify(c.punkte)), 'eigener Kamm je Gebiet');
  assert.equal(a.schneeY, null); assert.equal(a.nullY, null); assert.equal(a.lifte.length, 0);
  assert.equal(G.snowBergprofil({ name: 'x', tal: 2000, berg: 1500 }), null, 'unplausibel → entfällt');
  assert.equal(G.snowBergprofil({ name: 'x' }), null);
  const schmal = G.snowBergprofil({ name: 'Heavenly', tal: 1998, berg: 3060, breite: 326, hoehe: 250, bezug: 2741 });
  assert.ok(schmal.rechts <= 326 && schmal.bezug[0] <= 326, 'schmale Breite');
});

/* ── Kachel-Proxy ── */
const GEBIETE = [{ lat: 38.935, lon: -119.905 }, { lat: 45.975, lon: 7.715 }];
const kachelVon = (lat, lon, z) => {
  const n = 2 ** z; const r = (lat * Math.PI) / 180;
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
};
test('Kachel-Proxy: nur osm/pisten, Zoom 11–15, nur im 0,6°-Rechteck um ein Gebiet', () => {
  const [x, y] = kachelVon(38.935, -119.905, 13);
  assert.ok(kachelErlaubt('osm', 13, x, y, GEBIETE));
  assert.ok(kachelErlaubt('pisten', 13, x, y, GEBIETE));
  assert.ok(kachelErlaubt('topo', 13, x, y, GEBIETE));
  assert.ok(!kachelErlaubt('satellit', 13, x, y, GEBIETE), 'unbekannte Ebene');
  assert.ok(!kachelErlaubt('osm', 10, ...kachelVon(38.935, -119.905, 10), GEBIETE), 'Zoom 10');
  assert.ok(!kachelErlaubt('osm', 16, ...kachelVon(38.935, -119.905, 16), GEBIETE), 'Zoom 16');
  const [bx, by] = kachelVon(52.52, 13.40, 13);
  assert.ok(!kachelErlaubt('osm', 13, bx, by, GEBIETE), 'Berlin: kein Skigebiet');
  const [rx, ry] = kachelVon(38.935 + 0.45, -119.905, 13);
  assert.ok(!kachelErlaubt('osm', 13, rx, ry, GEBIETE), '0,45° nördlich: außerhalb');
  assert.ok(kachelErlaubt('osm', 13, ...kachelVon(38.935 + 0.25, -119.905 - 0.25, 13), GEBIETE), '0,25° daneben: innerhalb');
  assert.ok(!kachelErlaubt('osm', 13, -1, 0, GEBIETE) && !kachelErlaubt('osm', 13, 2 ** 13, 0, GEBIETE) && !kachelErlaubt('osm', 13.5, x, y, GEBIETE));
  const k = kachelGrenzen(1, 0, 0);
  assert.equal(k.west, -180); assert.equal(k.ost, 0); assert.ok(k.nord > 85 && k.sued === 0);
});

test('Kachel-Dienst: holt einmal, dann aus dem Cache; Fehler → transparente Kachel; User-Agent mit Kontakt', async () => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-kachel-'));
  const aufrufe = [];
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  /* Echte Uhr als Start: das Cachealter misst der Dienst an der Dateizeit (mtime), ein fester
     Starttag lief deshalb ab dem 05.12.2026 nicht mehr unter 14 Tage (Befund 05.12.2026). */
  let jetzt = Date.now();
  const dienst = kachelDienst({ ordner, holen: async (url, headers) => { aufrufe.push([url, headers]); return { ok: true, status: 200, buffer: png }; }, jetzt: () => jetzt });
  const a = await dienst('osm', 13, 1352, 3157);
  const b = await dienst('osm', 13, 1352, 3157);
  assert.equal(a.quelle, 'netz'); assert.equal(b.quelle, 'cache');
  assert.equal(aufrufe.length, 1);
  assert.equal(aufrufe[0][0], 'https://tile.openstreetmap.org/13/1352/3157.png');
  assert.equal(aufrufe[0][1]['User-Agent'], KACHEL_USER_AGENT);
  assert.match(KACHEL_USER_AGENT, /kontakt: data@bikolino\.com/);
  jetzt += 15 * 86400e3;
  assert.equal((await dienst('osm', 13, 1352, 3157)).quelle, 'netz', 'nach 14 Tagen neu');
  const kaputt = kachelDienst({ ordner, holen: async () => ({ ok: false, status: 503, buffer: null }) });
  const f = await kaputt('pisten', 13, 1, 1);
  assert.equal(f.quelle, 'fehler'); assert.ok(f.buffer.equals(LEERE_KACHEL));
  assert.ok(!fs.existsSync(path.join(ordner, 'pisten', '13', '1', '1.png')), 'Fehler wird nicht gecacht');
  assert.ok(kachelStatistik.anfragen >= 4);
});

test('Begrenzer: höchstens 4 gleichzeitige Abrufe', async () => {
  const b = begrenzer(4); let laufend = 0; let spitze = 0;
  await Promise.all(Array.from({ length: 12 }, () => b(async () => { laufend++; spitze = Math.max(spitze, laufend); await new Promise((r) => setTimeout(r, 5)); laufend--; })));
  assert.equal(spitze, 4);
});

/* ── Saison ── */
test('Abweichungsgrafik: Anteil in %, absteigend, Top 15 + Flop 15, Regionsfilter', () => {
  const gebiete = Array.from({ length: 40 }, (_, i) => ({ gebiet: 'g' + i, name: 'G' + i, region: i % 2 ? 'europa' : 'japan', summe: 10 + i * 5, mittel: 100 }));
  gebiete.push({ gebiet: 'ohne', name: 'Ohne', region: 'europa', summe: 50, mittel: null });
  const xs = G.snowAbweichung(gebiete, 'auswahl');
  assert.equal(xs.length, 30);
  assert.equal(xs[0].gebiet, 'g39'); assert.equal(xs[0].anteil, 205);
  assert.equal(xs[29].gebiet, 'g0'); assert.equal(xs[29].anteil, 10);
  assert.ok(xs.every((x, i) => i === 0 || xs[i - 1].anteil >= x.anteil));
  assert.equal(G.snowAbweichung(gebiete, 'alle').length, 40, 'ohne Mittel fällt weg');
  assert.ok(G.snowAbweichung(gebiete, 'alle', 'japan').every((x) => x.region === 'japan'));
});

test('Rangwanderung: Rang je Tag, Linien der heutigen Top n', () => {
  const v = { tage: ['2026-12-01', '2026-12-02'], werte: [
    { gebiet: 'a', tag: '2026-12-01', travel: 50 }, { gebiet: 'b', tag: '2026-12-01', travel: 70 }, { gebiet: 'c', tag: '2026-12-01', travel: 60 },
    { gebiet: 'a', tag: '2026-12-02', travel: 80 }, { gebiet: 'b', tag: '2026-12-02', travel: 65 }, { gebiet: 'c', tag: '2026-12-02', travel: 40 }] };
  const r = rangwanderung(v, 2);
  assert.deepEqual(r.linien.map((l) => l.gebiet), ['a', 'b']);
  assert.deepEqual(r.linien[0].raenge, [3, 1]);
  assert.deepEqual(r.linien[1].raenge, [1, 2]);
});

/* ── Karte ── */
test('Kurznamen: Feld „kurz" der Regionsdatei, sonst Name ohne Zusätze', () => {
  const k = konfig.kurz;
  for (const [id, erwartet] of [['revelstoke', 'Revelstoke'], ['garmisch-zugspitze', 'Garmisch'], ['niseko', 'Niseko'], ['hakuba', 'Hakuba'], ['cervinia', 'Cervinia'], ['arlberg', 'St. Anton'], ['akureyri', 'Akureyri']]) {
    assert.equal(G.snowKurzName({ id, name: 'egal (x)' }, k), erwartet);
  }
  assert.equal(G.snowKurzName({ id: 'vail', name: 'Vail' }, k), 'Vail');
  assert.equal(G.snowKurzName({ id: 'neu', name: 'Neu Ort (Land) / Zweit' }, k), 'Neu Ort');
  const ids = konfig.regionen.flatMap((r) => r.mitglieder);
  assert.ok(Object.keys(k).every((id) => ids.includes(id)), 'nur bekannte Gebiete');
});

test('Label-Pflichtliste: im Weltzoom immer beschriftet, auch bei niedrigem Wert und Überlappung', () => {
  assert.deepEqual([...G.SNOW_LABEL_PFLICHT], ['whistler', 'heavenly', 'lake-louise', 'zermatt', 'andermatt', 'arlberg', 'niseko', 'chamonix']);
  const k = (id, x, y, wert) => ({ id: 'r-' + id, gebiet: id, x, y, breite: 90, hoehe: 20, wert });
  const kandidaten = Array.from({ length: 20 }, (_, i) => k('stark' + i, 50 + i * 60, 60 + (i % 3) * 30, 100 - i))
    .concat(G.SNOW_LABEL_PFLICHT.map((id, i) => k(id, 60 + i * 120, 70, 0)));
  const p = G.snowLabelPlatzierung(kandidaten, 'welt', { x: 1400, y: 600 }, 12);
  for (const id of G.SNOW_LABEL_PFLICHT) assert.ok(p.has('r-' + id), id);
  assert.ok([...p.keys()].filter((x) => !G.SNOW_LABEL_PFLICHT.includes(x.slice(2))).length <= 12);
});

test('Labels im Kontinentzoom: alle, Kollision durch Versatz rechts → links → oben', () => {
  const k = (id, x, y, wert) => ({ id, gebiet: id, x, y, breite: 80, hoehe: 20, wert });
  // d stärker → rechts; e am rechten Rand → links; c rechts von d verdeckt, links außerhalb → oben
  const p = G.snowLabelPlatzierung([k('d', 140, 100, 5), k('e', 350, 100, 3), k('c', 60, 100, 1)], 'kontinent', { x: 400, y: 300 });
  assert.equal(p.size, 3, 'keines weggelassen');
  assert.deepEqual([p.get('d'), p.get('e'), p.get('c')], ['r', 'l', 'o']);
  const eng = G.snowLabelPlatzierung(Array.from({ length: 8 }, (_, i) => k('x' + i, 200, 150, i)), 'kontinent', { x: 400, y: 300 });
  assert.equal(eng.size, 8, 'auch ohne freien Platz beschriftet');
  const rand = G.snowLabelPlatzierung([k('rand', 780, 200, 1)], 'kontinent', { x: 800, y: 500 });
  assert.equal(rand.get('rand'), 'l', 'am rechten Rand nach links');
});

test('Zoompuffer: Welt 350 km, Kontinent 160 km, Region 60 km', () => {
  assert.equal(G.snowZoomStufe(360), 'welt'); assert.equal(G.snowZoomStufe(55), 'kontinent'); assert.equal(G.snowZoomStufe(12), 'region');
  assert.deepEqual({ ...G.SNOW_PUFFER_STUFEN }, { welt: 350, kontinent: 160, region: 60 });
  const tahoe = [[38.935, -119.905], [39.195, -120.245], [37.635, -119.03]];
  const f = G.snowRegionFlaeche(tahoe, 350);
  for (const p of tahoe) assert.ok(Math.min(...f[0].map((q) => km(p, q))) >= 340);
  const kreis = G.snowRegionFlaeche([[50, 10]], 350);
  assert.ok(Math.abs(km([50, 10], kreis[0][0]) - 350) < 5, 'Einzelgebiet: Kreis wächst mit');
});

/* ── Heimat und Andermatt (Owner 07.12.2026) ── */
test('Heimat: Filter über Land DE/AT/CH/FR/IT, Ausschnitt vorhanden, Island/Norwegen nicht enthalten', () => {
  const js = fs.readFileSync(path.join(hier, '..', 'public/js/snow.js'), 'utf-8');
  const c = {};
  const kopf = js.slice(js.indexOf('const SNOW_REGIONEN'), js.indexOf('/* Kontinent-/Regionszoom'));
  vm.runInNewContext(kopf + '\nthis.r = { SNOW_REGIONEN, SNOW_HEIMAT_LAENDER, SNOW_AUSSCHNITTE };', c);
  assert.ok(c.r.SNOW_REGIONEN.heimat.startsWith('Heimat'));
  assert.deepEqual([...c.r.SNOW_HEIMAT_LAENDER].sort(), ['AT', 'CH', 'DE', 'FR', 'IT']);
  const stamm = JSON.parse(fs.readFileSync(path.join(hier, '..', '..', 'executive-agent/src/modules/snow/stammdaten.json'), 'utf-8')).gebiete;
  const heimat = stamm.filter((g) => c.r.SNOW_HEIMAT_LAENDER.includes(g.land));
  for (const id of ['zermatt', 'andermatt', 'feldberg', 'chamonix', 'cervinia', 'arlberg']) assert.ok(heimat.some((g) => g.id === id), id);
  for (const land of ['IS', 'NO', 'SE', 'ES', 'AD']) assert.ok(!heimat.some((g) => g.land === land), land);
  const [[s, w], [n, o]] = c.r.SNOW_AUSSCHNITTE.Heimat;
  for (const g of heimat) assert.ok(g.lat >= s && g.lat <= n + 0.4 && g.lon >= w && g.lon <= o, `${g.id} außerhalb Ausschnitt Heimat`);
  assert.match(js, /f\.region === 'heimat' \? SNOW_HEIMAT_LAENDER\.includes\(g\.land\)/);
});
test('Andermatt: eigenes Leitgebiet (Gotthard), Zermatt bleibt Leitgebiet Wallis und Pflichtlabel', () => {
  assert.equal(konfig.regionen.find((r) => r.id === 'gotthard')?.leit, 'andermatt');
  assert.equal(konfig.regionen.find((r) => r.id === 'wallis')?.leit, 'zermatt');
  assert.ok(G.SNOW_LABEL_PFLICHT.includes('zermatt'));
  assert.ok(!konfig.regionen.find((r) => r.id === 'zentralschweiz').mitglieder.includes('andermatt'));
});
