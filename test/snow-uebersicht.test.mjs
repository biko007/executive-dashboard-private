// Owner 01.12.2026 08:31: Snow-Übersicht „Ergebnis zuerst“, keine Technik in der Ansicht.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const hier = path.dirname(fileURLToPath(import.meta.url));
const js = fs.readFileSync(path.join(hier, '..', 'public/js/snow.js'), 'utf-8');
const css = fs.readFileSync(path.join(hier, '..', 'public/css/snow.css'), 'utf-8');
const funktion = (name) => {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let tiefe = 0, i = js.indexOf('{', start);
  for (; i < js.length; i++) { if (js[i] === '{') tiefe++; else if (js[i] === '}' && --tiefe === 0) break; }
  return js.slice(start, i + 1);
};
const lade = (...namen) => { const ctx = {}; vm.runInNewContext(namen.map(funktion).join('\n') + `; this.f = {${namen.join(',')}};`, ctx); return ctx.f; };
const uebersicht = funktion('snowUebersicht');

test('Übersicht ohne Quellen-Chips und Lauf-Statuszeile', () => {
  assert.doesNotMatch(uebersicht, /snow-chip/);
  assert.doesNotMatch(uebersicht, /zusammenfassung/);
  assert.doesNotMatch(uebersicht, /Letzter Lauf/);
  assert.match(uebersicht, /Stand \$\{/);
  assert.match(uebersicht, /Datenstatus prüfen/);
  assert.match(funktion('snowStatus'), /snow-chip/, 'Quellen bleiben im Datenstatus');
});

test('Reihenfolge (v2): Schneelage, Karte, Listen, Wolke, Kalender, Top 10, ENSO, Briefing/Stand', () => {
  const pos = (s) => { const i = uebersicht.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(pos('${hero}') < pos('snowKartenblock') && pos('snowKartenblock') < pos('${topKarte}')
    && pos('${topKarte}') < pos('snowSchwerpunkte(d.gebiete)') && pos('snowSchwerpunkte(d.gebiete)') < pos('id="snowWolke"')
    && pos('id="snowWolke"') < pos('id="snowKalender"') && pos('id="snowKalender"') < pos('id="snowRangliste"')
    && pos('${enso}') < pos('${fuss}'));
  // v2: Karte auch auf dem Telefon offen (4:3), nicht mehr eingeklappt
  assert.doesNotMatch(uebersicht, /block\.open = false/);
  assert.match(css, /@media \(max-width: 640px\) \{ \.snow-karte \{ aspect-ratio: 4 \/ 3; \} \}/);
});

test('Kernaussage: Gelegenheit nur über der Schwelle, Fernreise mit eigener Schwelle', () => {
  const { snowGelegenheit } = lade('snowGelegenheit');
  const s = { travelMin: 72, travelMinFern: 78 };
  const g = (id, travel, fern, alter = 2) => ({ id, travel, fern, alterStunden: alter });
  assert.equal(snowGelegenheit([g('whistler', 72, true)], s), null);
  assert.equal(snowGelegenheit([g('zermatt', 72, false), g('niseko', 80, true)], s).id, 'niseko');
  assert.equal(snowGelegenheit([g('alt', 95, false, 30)], s), null, 'veraltete Bewertung zählt nicht');
});

test('Störung nur bei Anlass; ENSO eine Zeile', () => {
  const { snowStoerung, snowEnsoZeile } = lade('snowStoerung', 'snowEnsoZeile');
  const jetzt = Date.parse('2026-12-01T08:00:00Z');
  const d = (status, beendet, veraltet = []) => ({ stand: { letzterLauf: { status, beendet }, veraltet } });
  assert.equal(snowStoerung(d('ok', '2026-12-01T04:20:00Z'), jetzt), null);
  assert.equal(snowStoerung(d('fehler', '2026-12-01T04:20:00Z'), jetzt), 'letzter Lauf fehlgeschlagen');
  assert.equal(snowStoerung(d('ok', '2026-11-30T12:00:00Z'), jetzt), 'letzter Lauf älter als 14 h');
  assert.equal(snowStoerung(d('ok', '2026-12-01T04:20:00Z', ['a', 'b']), jetzt), '2 Gebiete veraltet');
  assert.equal(snowEnsoZeile({ phase: 'el_nino', oniWert: 2.46 }), 'El Niño stark – Hintergrund');
  assert.equal(snowEnsoZeile({ phase: 'la_nina', oniWert: -0.7 }), 'La Niña schwach – Hintergrund');
  assert.equal(snowEnsoZeile(null), null);
});

test('Unterreiter in einer Reihe, auf dem Telefon seitlich scrollbar', () => {
  assert.match(css, /\.snow-unternav \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;/);
  assert.match(js, /knopf\('briefings', 'Briefings'\)/);
});
