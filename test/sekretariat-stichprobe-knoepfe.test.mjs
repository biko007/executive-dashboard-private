/* Stichprobe stiller Ablagen (Owner-Screenshot 21.12.2026: „damit kann ich nichts anfangen“): Erklärzeile, alle Fälle mit
   Verdacht zuerst, je Zeile „Richtig abgelegt“ / „Doch wichtig“, Owner-Urteil sichtbar. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf-8');
const teil = js.slice(js.indexOf('const SEK_SP_URTEIL'), js.indexOf('async function sekStichprobeUrteil'));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const block = new Function('esc', 'sekDatum', 'SEK', `${teil}; return sekStichprobeBlock;`)(esc, (d) => String(d).slice(0, 10), {});
const fall = (element, urteil, owner) => ({ element, titel: `T ${element}`, von: 'v', quelle: 'q', datum: '2026-12-15', ablage: 'Vorfilter: Foto', urteil, grund: 'g', ...(owner ? { owner } : {}) });
const sp = { stichproben: [{ woche: '2026-W52', geprueft: 3, grundgesamtheit: 410, relevant: 1, unklar: 1, fehler: 0,
  faelle: [fall('m-1', 'unwichtig'), fall('d-2', 'unklar'), fall('m-3', 'relevant', { urteil: 'wichtig', zeit: 'z', von: 'o' })] }] };

/* Owner 22.12.2026 08:50: nie sehen, solange die KI nichts Verdächtiges findet; sonst eine eingeklappte Hinweiszeile. */
test('ohne Verdacht unsichtbar (auch wenn alle Verdachtsfälle schon beurteilt sind)', () => {
  const ruhig = { stichproben: [{ ...sp.stichproben[0], faelle: [fall('m-1', 'unwichtig'), fall('m-3', 'relevant', { urteil: 'richtig', zeit: 'z', von: 'o' })] }] };
  assert.equal(block(ruhig), '');
  assert.equal(block({ stichproben: [] }), '');
  assert.equal(block(null), '');
});
test('mit Verdacht: eine eingeklappte Hinweiszeile, nur offene Fälle', () => {
  const h = block(sp);
  assert.match(h, /<details class="sek-dkarte sek-nz" id="sek-stichprobe"><summary><b>⚠ 1 still abgelegter Eintrag sollte angesehen werden →<\/b><\/summary>/);
  assert.doesNotMatch(h, / open/);
  assert.match(h, /T d-2/);
  assert.doesNotMatch(h, /T m-1/);   // unwichtig: nicht gezeigt
  assert.doesNotMatch(h, /T m-3/);   // schon beurteilt: nicht gezeigt
  assert.equal((h.match(/data-sek-aktion="sp-urteil" data-urteil="richtig"/g) || []).length, 1);
});
test('Mehrzahl und Reihenfolge: relevant vor unklar', () => {
  const zwei = { stichproben: [{ ...sp.stichproben[0], faelle: [fall('d-2', 'unklar'), fall('m-4', 'relevant')] }] };
  const h = block(zwei);
  assert.match(h, /⚠ 2 still abgelegte Einträge sollten angesehen werden →/);
  assert.ok(h.indexOf('T m-4') < h.indexOf('T d-2'));
});
test('Knopf geht an den Core-Endpunkt', () => {
  assert.match(js, /else if \(a === 'sp-urteil'\) sekStichprobeUrteil\(el\);/);
  assert.match(js, /\/api\/sekretariat\/stichprobe\/\$\{encodeURIComponent\(element\)\}\/urteil/);
});
