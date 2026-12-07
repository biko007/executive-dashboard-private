// Snow Monitor v2, Teil A (Owner-Auftrag design-snow-v2a, 02.12.2026):
// Regionsbildung, Hülle/Puffer, Leitgebiet, Nummern, Beschriftungsauswahl,
// Kopf-Textbausteine, Quantilstufen der Wolke, Kalenderzellen, Kalenderzeitraum,
// Leitgebiet-Datei, Kontrastpaare.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { kalenderZeitraum, kalenderZellen, gebieteAusAnfrage, median, leitgebieteNormieren, leitgebieteSchreiben, leitgebieteLesen, berlinDatum } from '../snow-darstellung.mjs';

const hier = path.dirname(fileURLToPath(import.meta.url));
const geoJs = fs.readFileSync(path.join(hier, '..', 'public/js/snow-geo.js'), 'utf-8');
const konfig = JSON.parse(fs.readFileSync(path.join(hier, '..', 'public/js/snow-regionen.json'), 'utf-8'));
const ctx = {};
vm.runInNewContext(geoJs + '\nthis.geo = { snowStufe, snowKonvexeHuelle, snowPuffer, snowRegionFlaeche, snowRegionWert, snowRegionenBilden, snowNummern, snowLabelPlatzierung, snowLabelName, snowHeroText, snowWolke, snowWolkeGrenzen, snowWolkeStufe, snowKalenderKlasse, snowAbbildung, SNOW_SKALA };', ctx);
const G = ctx.geo;

const km = (a, b) => {
  const R = 6371; const r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const gebiet = (id, lat, lon, werte = {}) => ({ id, name: id, land: 'XX', region: 'nordamerika', lat, lon, alterStunden: 2, travel: 50, ...werte });

test('Konvexe Hülle: innerer Punkt fällt weg, Reihenfolge gegen den Uhrzeigersinn', () => {
  const h = G.snowKonvexeHuelle([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5], [0, 0]]);
  assert.equal(h.length, 4);
  assert.ok(!h.some((p) => p[0] === 5 && p[1] === 5));
  let flaeche = 0;
  for (let i = 0; i < h.length; i++) { const [x1, y1] = h[i]; const [x2, y2] = h[(i + 1) % h.length]; flaeche += x1 * y2 - x2 * y1; }
  assert.ok(flaeche > 0, 'gegen den Uhrzeigersinn');
});

test('Puffer: jeder Randpunkt liegt genau r vom Polygon entfernt, rund und konvex', () => {
  const quadrat = [[0, 0], [100, 0], [100, 100], [0, 100]];
  const p = G.snowPuffer(quadrat, 60);
  assert.ok(p.length > 40);
  for (const [x, y] of p) {
    const dx = Math.max(0 - x, 0, x - 100); const dy = Math.max(0 - y, 0, y - 100);
    assert.ok(Math.abs(Math.hypot(dx, dy) - 60) < 1e-6, `Abstand ${Math.hypot(dx, dy)}`);
  }
  const kreis = G.snowPuffer([[0, 0]], 70);
  for (const [x, y] of kreis) assert.ok(Math.abs(Math.hypot(x, y) - 70) < 1e-9);
});

test('Regionsfläche: ≥ 3 Mitglieder = Hülle +60 km, 1–2 Mitglieder = je ein Kreis 70 km', () => {
  const tahoe = [[38.935, -119.905], [39.195, -120.245], [39.265, -120.125], [38.685, -120.065], [37.635, -119.03]];
  const f = G.snowRegionFlaeche(tahoe);
  assert.equal(f.length, 1, 'ein Ring');
  // jeder Mitgliedspunkt liegt innerhalb, der nächste Randpunkt mindestens ~60 km entfernt
  for (const p of tahoe) {
    const naechster = Math.min(...f[0].map((q) => km(p, q)));
    assert.ok(naechster >= 58, `Mitglied ${p} nur ${naechster.toFixed(1)} km vom Rand`);
  }
  const zwei = G.snowRegionFlaeche([[40.96, 115.45], [47.83, 88.14]]);
  assert.equal(zwei.length, 2, 'zwei weit entfernte Gebiete: zwei Kreise statt einer Riesenfläche');
  for (const q of zwei[0]) assert.ok(Math.abs(km([40.96, 115.45], q) - 70) < 2.5);
  assert.equal(G.snowRegionFlaeche([]).length, 0);
});

test('Regionsdatei: Pflicht-Regionen mit Leitgebiet, Leitgebiet ist Mitglied, keine Doppelzuordnung', () => {
  const pflicht = { 'kanadische-rockies': 'lake-louise', 'sierra-nevada': 'heavenly', wasatch: 'park-city', colorado: 'vail', 'nord-rockies': 'jackson-hole', 'new-mexico': 'taos', hokkaido: 'niseko', honshu: 'hakuba', 'westalpen-fr': 'chamonix', wallis: 'zermatt', zentralschweiz: 'engelberg', gotthard: 'andermatt', graubuenden: 'st-moritz', 'tirol-arlberg': 'arlberg', salzburg: 'obertauern', dolomiten: 'cortina', 'bayern-allgaeu': 'garmisch-zugspitze', pyrenaeen: 'baqueira', skandinavien: 'are', island: 'akureyri', 'karpaten-tatra': 'zakopane', balkan: 'bansko', tuerkei: 'palandoken', kaukasus: 'gudauri', zentralasien: 'shymbulak', 'altai-china': 'chongli-thaiwoo', himalaya: 'gulmarg', korea: 'yongpyong', alaska: 'alyeska', 'kuestengebirge-bc': 'whistler', cascades: 'mount-baker' };
  for (const [id, leit] of Object.entries(pflicht)) assert.equal(konfig.regionen.find((r) => r.id === id)?.leit, leit, id);
  const alle = konfig.regionen.flatMap((r) => r.mitglieder);
  assert.equal(new Set(alle).size, alle.length, 'kein Gebiet in zwei Regionen');
  for (const r of konfig.regionen) assert.ok(r.mitglieder.includes(r.leit), r.id);
});

test('Regionsbildung: Zuordnung, Einzelregion, Wert = Mittel bzw. Median ab 4 Mitgliedern', () => {
  const k = { regionen: [{ id: 'sierra', name: 'Sierra', leit: 'heavenly', mitglieder: ['heavenly', 'palisades', 'northstar', 'kirkwood', 'fehlt-in-daten'] },
    { id: 'zwei', name: 'Zwei', leit: 'a', mitglieder: ['a', 'b'] }] };
  const daten = [gebiet('heavenly', 38.9, -119.9, { n72: 4 }), gebiet('palisades', 39.2, -120.2, { n72: 12 }), gebiet('northstar', 39.3, -120.1, { n72: 10 }),
    gebiet('kirkwood', 38.7, -120.1, { n72: 100 }), gebiet('a', 10, 10, { n72: 2 }), gebiet('b', 11, 11, { n72: 4 }), gebiet('solo', 50, 50, { n72: 7 })];
  const r = G.snowRegionenBilden(daten, k, {}, 'n72');
  assert.equal(r.length, 3);
  const sierra = r.find((x) => x.id === 'sierra');
  assert.equal(sierra.mitglieder.length, 4);
  assert.equal(sierra.wert, 11, 'Median von 4, 10, 12, 100');
  assert.equal(r.find((x) => x.id === 'zwei').wert, 3, 'Mittel bei < 4');
  const solo = r.find((x) => x.id === 'einzel-solo');
  assert.ok(solo && solo.leit.id === 'solo' && solo.nummern.length === 0, 'nicht zugeordnet → Einzelregion');
  assert.equal(r[0].id, 'sierra', 'nach Regionswert absteigend');
  assert.equal(G.snowRegionWert([null, undefined]), null);
});

test('Leitgebiet: Einstellung vor Datei, unbekannte Wahl fällt auf Datei, ohne Vorgabe das wertstärkste', () => {
  const k = { regionen: [{ id: 'r', name: 'R', leit: 'x', mitglieder: ['x', 'y', 'z'] }, { id: 'q', name: 'Q', leit: 'fehlt', mitglieder: ['p1', 'p2'] }] };
  const d = [gebiet('x', 1, 1, { n72: 1 }), gebiet('y', 1.1, 1.1, { n72: 9 }), gebiet('z', 1.2, 1.2, { n72: 5 }), gebiet('p1', 5, 5, { n72: 2 }), gebiet('p2', 5.1, 5.1, { n72: 8 })];
  const leit = (wahl) => Object.fromEntries(G.snowRegionenBilden(d, k, wahl, 'n72').map((r) => [r.id, r.leit.id]));
  assert.deepEqual(leit({}), { r: 'x', q: 'p2' });
  assert.deepEqual(leit({ r: 'z' }), { r: 'z', q: 'p2' });
  assert.deepEqual(leit({ r: 'nicht-mitglied' }), { r: 'x', q: 'p2' });
});

test('Nummern je Region 1…n nach Wert absteigend, Leitgebiet ohne Nummer, fehlende Werte zuletzt', () => {
  const m = [gebiet('leit', 0, 0, { n72: 50 }), gebiet('b', 0, 0, { n72: 3 }), gebiet('c', 0, 0, { n72: null }), gebiet('d', 0, 0, { n72: 18 }), gebiet('a', 0, 0, { n72: 3 })];
  const n = G.snowNummern(m, m[0], 'n72');
  assert.deepEqual(n.map((x) => `${x.nr}:${x.gebiet.id}`), ['1:d', '2:a', '3:b', '4:c']);
});

test('Beschriftung (seit v2b Versatz statt Weglassen): Weltzoom höchstens 12 ohne Pflichtliste', () => {
  const k = (id, x, y, wert) => ({ id, gebiet: id, x, y, breite: 80, hoehe: 20, wert });
  const viele = Array.from({ length: 30 }, (_, i) => k('r' + i, i * 200, 100, i));
  const welt = G.snowLabelPlatzierung(viele, 'welt', null, 12, []);
  assert.equal(welt.size, 12);
  assert.ok(welt.has('r29') && !welt.has('r0'));
  assert.equal(G.snowLabelPlatzierung(viele, 'kontinent', null).size, 30, 'beim Hineinzoomen alle');
});

test('Labelname: ohne Klammer, ohne zweite Hälfte', () => {
  assert.equal(G.snowLabelName('St. Anton / Lech / Zürs (Ski Arlberg)'), 'St. Anton');
  assert.equal(G.snowLabelName('Dolomiti Superski – Arabba/Marmolada (Sellaronda)'), 'Dolomiti Superski');
  assert.equal(G.snowLabelName('Heavenly'), 'Heavenly');
});

/* Kopf „Schneelage": drei Datenlagen */
const KONF = { regionen: [
  { id: 'hokkaido', name: 'Hokkaido', leit: 'niseko', mitglieder: ['niseko', 'asahidake'] },
  { id: 'sierra', name: 'Sierra Nevada / Tahoe', leit: 'heavenly', mitglieder: ['heavenly', 'mammoth'] },
  { id: 'wallis', name: 'Wallis', leit: 'zermatt', alpen: true, mitglieder: ['zermatt'] },
  { id: 'bc', name: 'Küstengebirge BC', leit: 'whistler', mitglieder: ['whistler'] },
] };
const SCHWELLEN = { travelMin: 72, travelMinFern: 78 };
const hero = (daten) => G.snowHeroText(daten, G.snowRegionenBilden(daten, KONF, {}, 'n72'), SCHWELLEN);

test('Kopf, Lage 1: Fernziele legen vor, Alpen trocken, keine Gelegenheit, Lawine ≥ 3', () => {
  const d = [
    gebiet('niseko', 42.8, 140.6, { name: 'Niseko United', fern: true, n72: 12, f7: 20, travel: 60 }),
    gebiet('asahidake', 43.6, 142.8, { name: 'Asahidake', fern: true, n72: 27, f7: 30, travel: 55 }),
    gebiet('heavenly', 38.9, -119.9, { name: 'Heavenly', fern: true, n72: 4, f7: 8, travel: 47 }),
    gebiet('mammoth', 37.6, -119.0, { name: 'Mammoth Mountain', fern: true, n72: 15, f7: 10, travel: 50 }),
    gebiet('whistler', 50.0, -122.9, { name: 'Whistler Blackcomb', fern: true, n72: 10, f7: 62, travel: 72, lawine: 3 }),
    gebiet('zermatt', 45.9, 7.7, { name: 'Zermatt / Matterhorn', fern: false, n72: 0, f7: 8, travel: 69, lawine: 2 }),
  ];
  const t = hero(d);
  assert.equal(t.schlagzeile, 'Hokkaido und Sierra Nevada / Tahoe legen vor, die Alpen warten.');
  assert.equal(t.saetze[0], 'Hokkaido meldet 27 cm in 72 h (Asahidake), Sierra Nevada / Tahoe 15 cm, Küstengebirge BC 10 cm.');
  assert.equal(t.saetze[1], 'In den Alpen bleibt es trocken; Whistler Blackcomb bleibt mit Travel Score 72 das beste Fernziel, erreicht die Schwelle 78 aber noch nicht.');
  assert.equal(t.kpis.bestes.gebiet.id, 'whistler');
  assert.equal(t.kpis.bestes.schwelle, 78);
  assert.equal(t.kpis.gelegenheit, null);
  assert.equal(t.kpis.n72.gebiet.id, 'asahidake');
  assert.equal(t.kpis.n72.region, 'Hokkaido');
  assert.equal(t.kpis.f7.gebiet.id, 'whistler');
  assert.deepEqual({ ...t.kpis.lawine, namen: [...t.kpis.lawine.namen] }, { anzahl: 1, hoechste: 3, namen: ['Whistler Blackcomb'] });
});

test('Kopf, Saison: Westalpen über dem Mittel ersetzen „die Alpen warten“ (Owner 05.12.2026)', () => {
  const konf = { regionen: [...KONF.regionen,
    { id: 'westalpen', name: 'Westalpen Frankreich', leit: 'chamonix', alpen: true, mitglieder: ['chamonix', 'alpe'] },
    { id: 'salzburg', name: 'Salzburg / Ski amadé', leit: 'flachau', alpen: true, mitglieder: ['flachau'] }] };
  const d = [
    gebiet('asahidake', 43.6, 142.8, { name: 'Asahidake', fern: true, n72: 27, f7: 30, travel: 55 }),
    gebiet('zermatt', 45.9, 7.7, { name: 'Zermatt / Matterhorn', fern: false, n72: 0, f7: 8, travel: 60 }),
    gebiet('chamonix', 45.9, 6.9, { name: 'Chamonix', fern: false, n72: 0, f7: 5, travel: 60 }),
    gebiet('alpe', 45.1, 6.1, { name: "Alpe d'Huez", fern: false, n72: 0, f7: 5, travel: 60 }),
    gebiet('flachau', 47.3, 13.4, { name: 'Flachau', fern: false, n72: 0, f7: 5, travel: 40 }),
  ];
  const saison = { gebiete: [
    { gebiet: 'chamonix', summe: 159, mittel: 100, bis: '2026-11-29' }, { gebiet: 'alpe', summe: 206, mittel: 100, bis: '2026-11-29' },
    { gebiet: 'zermatt', summe: 87, mittel: 100, bis: '2026-11-29' }, { gebiet: 'flachau', summe: 40, mittel: 100, bis: '2026-11-29' },
    { gebiet: 'asahidake', summe: 50, mittel: 0 },
  ] };
  const t = G.snowHeroText(d, G.snowRegionenBilden(d, konf, {}, 'n72'), SCHWELLEN, saison);
  assert.equal(t.schlagzeile, 'Hokkaido legt nach; Westalpen Frankreich bei 183 % des üblichen Schnees.');
  // Wallis (87 %) liegt im Normalbereich 86–114 % und wird nicht genannt
  assert.equal(t.saetze[2], 'Saison bisher in den Alpen (bis 29.11.): über dem Mittel Westalpen Frankreich 183 %; darunter Salzburg / Ski amadé 40 %.');
  // ohne Saisondaten bleibt der bisherige Kopf
  assert.equal(G.snowHeroText(d, G.snowRegionenBilden(d, konf, {}, 'n72'), SCHWELLEN).schlagzeile, 'Hokkaido legt vor, die Alpen warten.');
  // Alpen insgesamt unter dem Mittel: „warten“ bleibt richtig
  const schwach = { gebiete: saison.gebiete.map((g) => ({ ...g, summe: Math.min(g.summe, 80) })) };
  assert.equal(G.snowHeroText(d, G.snowRegionenBilden(d, konf, {}, 'n72'), SCHWELLEN, schwach).schlagzeile, 'Hokkaido legt vor, die Alpen warten.');
});

test('Kopf, Lage 2: Neuschnee in den Alpen, Reisegelegenheit, keine Lawine ≥ 3 → ruhig', () => {
  const d = [
    gebiet('zermatt', 45.9, 7.7, { name: 'Zermatt / Matterhorn', fern: false, n72: 45, f7: 30, travel: 81, lawine: 2 }),
    gebiet('niseko', 42.8, 140.6, { name: 'Niseko United', fern: true, n72: 3, f7: 5, travel: 60, lawine: null }),
    gebiet('alt', 1, 1, { name: 'Veraltet', fern: false, n72: 200, f7: 0, travel: 99, lawine: 5, alterStunden: 40 }),
  ];
  const t = hero(d);
  assert.equal(t.schlagzeile, 'Reisegelegenheit: Zermatt mit Travel Score 81.');
  assert.match(t.saetze[1], /^In den Alpen fallen bis zu 45 cm \(Zermatt\); Niseko United bleibt mit Travel Score 60 das beste Fernziel/);
  assert.equal(t.kpis.gelegenheit.id, 'zermatt');
  assert.ok(t.kpis.bestes.gelegenheit);
  assert.equal(t.kpis.lawine.anzahl, 0, 'keine Lawine ≥ 3 (veraltete Daten zählen nicht)');
  assert.equal(t.kpis.n72.gebiet.id, 'zermatt');
});

test('Kopf, Lage 3: alles ruhig – keine Region ≥ 10 cm, Alpen mit Prognose', () => {
  const d = [
    gebiet('zermatt', 45.9, 7.7, { name: 'Zermatt', fern: false, n72: 2, f7: 25, travel: 40 }),
    gebiet('heavenly', 38.9, -119.9, { name: 'Heavenly', fern: true, n72: 0, f7: 0, travel: 30 }),
  ];
  const t = hero(d);
  assert.equal(t.schlagzeile, 'Ruhige Schneelage weltweit.');
  assert.equal(t.saetze[0], 'Nirgends mehr als 10 cm Neuschnee in 72 h.');
  assert.equal(t.saetze[1], 'In den Alpen bleibt es vorerst ruhig, bis zu 25 cm sind in 7 Tagen erwartet (Zermatt); Heavenly bleibt mit Travel Score 30 das beste Fernziel, erreicht die Schwelle 78 aber noch nicht.');
  assert.equal(t.kpis.lawine.anzahl, 0);
  assert.equal(G.snowHeroText([], [], SCHWELLEN).schlagzeile, 'Ruhige Schneelage weltweit.');
});

test('Schneewolke: Quantilstufen 1–5, nur Prognose > 0, Höchstzahl, größte in der Mitte', () => {
  const xs = Array.from({ length: 10 }, (_, i) => gebiet('g' + i, 0, 0, { name: 'G' + i, f7: (i + 1) * 10 }));
  xs.push(gebiet('null', 0, 0, { f7: 0 }), gebiet('fehlt', 0, 0, { f7: null }));
  const w = G.snowWolke(xs);
  assert.equal(w.eintraege.length, 10);
  assert.deepEqual([...w.grenzen], [30, 50, 70, 90]);
  const stufe = Object.fromEntries(w.eintraege.map((e) => [e.gebiet.id, e.stufe]));
  assert.equal(stufe.g0, 1); assert.equal(stufe.g1, 1); assert.equal(stufe.g2, 2); assert.equal(stufe.g9, 5);
  const mitte = w.eintraege.findIndex((e) => e.gebiet.id === 'g9');
  assert.ok(mitte >= 3 && mitte <= 6, 'größter Eintrag in der Mitte');
  assert.equal(G.snowWolke(xs, 4).eintraege.length, 4, 'mobil begrenzt');
  assert.equal(G.snowWolkeStufe(1000, [1, 2, 3, 4]), 5);
  assert.deepEqual([...G.snowWolkeGrenzen([])], []);
});

test('Kalenderzellen: Stufe nach cm/Tag, Prognose gestrichelt, fehlend leer (nie 0)', () => {
  assert.equal(G.snowKalenderKlasse({ wert: 0, prog: false }), 'd c0');
  assert.equal(G.snowKalenderKlasse({ wert: 1, prog: false }), 'd c1');
  assert.equal(G.snowKalenderKlasse({ wert: 12, prog: true }), 'd c3 p');
  assert.equal(G.snowKalenderKlasse({ wert: 30, prog: false }), 'd c5');
  assert.equal(G.snowKalenderKlasse({ wert: null, prog: true }), 'd leer p');
  assert.equal(G.snowKalenderKlasse(undefined), 'd leer');
});

test('Schnee-Skala: 6 Stufen je Werteart, fehlender Wert -1', () => {
  assert.equal(G.snowStufe(4.9, 'cm'), 0); assert.equal(G.snowStufe(5, 'cm'), 1); assert.equal(G.snowStufe(100, 'cm'), 5);
  assert.equal(G.snowStufe(72, 'score'), 3); assert.equal(G.snowStufe(85, 'score'), 5); assert.equal(G.snowStufe(null, 'score'), -1);
});

test('Kalenderzeitraum: 7 Tage zurück, heute + 6 voraus, blättern nur zurück', () => {
  const z = kalenderZeitraum({}, '2026-12-02');
  assert.equal(z.tage.length, 14);
  assert.equal(z.von, '2026-11-25'); assert.equal(z.bis, '2026-12-08');
  const zurueck = kalenderZeitraum({ bis: '2026-12-01' }, '2026-12-02');
  assert.equal(zurueck.von, '2026-11-18'); assert.equal(zurueck.bis, '2026-12-01');
  assert.equal(kalenderZeitraum({ bis: '2027-01-01' }, '2026-12-02').bis, '2026-12-08', 'nicht über die Prognose hinaus');
  assert.equal(kalenderZeitraum({ bis: 'x; drop' }, '2026-12-02').bis, '2026-12-08');
  assert.equal(kalenderZeitraum({ tage: '999' }, '2026-12-02').tage.length, 28);
  assert.equal(berlinDatum(new Date('2026-12-01T23:30:00Z')), '2026-12-02', 'Berliner Kalendertag');
});

test('Kalender: Analyse vor heute, Prognose-Median ab heute, Eingaben geprüft', () => {
  const z = kalenderZeitraum({}, '2026-12-02');
  const zellen = kalenderZellen(z, '2026-12-02', ['niseko', 'zermatt'],
    [{ gebiet: 'niseko', datum: '2026-11-30', neuschnee_cm: 7.26 }, { gebiet: 'niseko', datum: '2026-12-02', neuschnee_cm: 99 }, { gebiet: 'fremd', datum: '2026-11-30', neuschnee_cm: 5 }],
    [{ gebiet: 'niseko', datum: '2026-12-03', neuschnee_cm: 10 }, { gebiet: 'niseko', datum: '2026-12-03', neuschnee_cm: 2 }, { gebiet: 'niseko', datum: '2026-12-03', neuschnee_cm: 6 },
      { gebiet: 'zermatt', datum: '2026-12-02', neuschnee_cm: null }, { gebiet: 'niseko', datum: '2026-11-30', neuschnee_cm: 50 }]);
  assert.deepEqual(zellen.niseko['2026-11-30'], { wert: 7.3, prog: false }, 'Vergangenheit bleibt Analyse');
  assert.deepEqual(zellen.niseko['2026-12-03'], { wert: 6, prog: true }, 'Median aus ECMWF/GFS/ICON');
  assert.equal(zellen.niseko['2026-12-02'], undefined, 'heute zählt als Prognose, keine Analyse für heute');
  assert.deepEqual(zellen.zermatt['2026-12-02'], { wert: null, prog: true });
  assert.equal(zellen.fremd, undefined);
  assert.deepEqual(gebieteAusAnfrage("niseko,zermatt,niseko,'; DROP TABLE x;--,A"), ['niseko', 'zermatt']);
  assert.equal(median([3, null, 1, 2]), 2);
});

test('Leitgebiet-Datei: nur gültige Kennungen, atomar geschrieben, Lesefehler = leer', () => {
  assert.deepEqual(leitgebieteNormieren({ 'sierra-nevada': 'mammoth', 'böse<': 'x', ok: 42, colorado: '../etc' }), { 'sierra-nevada': 'mammoth' });
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-leit-'));
  const datei = path.join(ordner, 'unter', 'dashboard-leitgebiete.json');
  assert.deepEqual(leitgebieteLesen(datei), {});
  leitgebieteSchreiben(datei, { hokkaido: 'kiroro' });
  assert.deepEqual(leitgebieteLesen(datei), { hokkaido: 'kiroro' });
  assert.ok(!fs.existsSync(datei + '.tmp'));
  fs.writeFileSync(datei, '{kaputt');
  assert.deepEqual(leitgebieteLesen(datei), {});
});

test('Kontrastpaare der Schnee-Skala und Akzente (kontrast-pruefen.mjs, alle Text-Paare ≥ 4,5:1)', () => {
  const aus = execFileSync(process.execPath, [path.join(hier, 'e2e/kontrast-pruefen.mjs')], { encoding: 'utf-8' });
  for (const paar of ['--navy auf --snow-0', '--navy auf --snow-3', 'weiß auf --snow-4', 'weiß auf --snow-5', '--on-ice-weak auf --ice-weak', '--on-plum-weak auf --plum-weak']) {
    const zeile = aus.split('\n').find((z) => z.includes(paar));
    assert.ok(zeile && zeile.startsWith('ok'), paar + ': ' + zeile);
  }
});

test('Keine Emojis mehr in snow.js; Icons aus dem Lucide-Sprite vorhanden', () => {
  const js = fs.readFileSync(path.join(hier, '..', 'public/js/snow.js'), 'utf-8');
  assert.doesNotMatch(js, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}]/u);
  const sprite = fs.readFileSync(path.join(hier, '..', 'public/vendor/icons.svg'), 'utf-8');
  for (const n of ['snowflake', 'mountain', 'mountain-snow', 'plane', 'thermometer', 'wind', 'cloud-snow', 'map-pin', 'gem', 'info']) assert.match(sprite, new RegExp(`<symbol id="${n}"`), n);
});
