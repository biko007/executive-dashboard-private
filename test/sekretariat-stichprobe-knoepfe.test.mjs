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

test('Erklärzeile über der Tabelle', () => {
  assert.match(block(sp), /Wöchentliche Kontrolle: Die KI prüft zufällig ausgewählte still abgelegte Einträge nach\. „Relevant“ = wurde zu Unrecht abgelegt\./);
});
test('alle Fälle, Verdacht zuerst', () => {
  const h = block(sp);
  assert.ok(h.indexOf('T m-3') < h.indexOf('T d-2') && h.indexOf('T d-2') < h.indexOf('T m-1'));
});
test('Knöpfe je offener Zeile, Owner-Urteil statt Knöpfen', () => {
  const h = block(sp);
  assert.equal((h.match(/data-sek-aktion="sp-urteil" data-urteil="richtig"/g) || []).length, 2);
  assert.equal((h.match(/data-urteil="wichtig"/g) || []).length, 2);
  assert.match(h, /Doch wichtig – steht jetzt unter „Nicht zugeordnet“/);
});
test('Zähler: offene Verdachtsfälle ohne Owner-Urteil', () => {
  assert.match(block(sp), /<span class="sek-zahl">1<\/span>/);
});
test('Knopf geht an den Core-Endpunkt', () => {
  assert.match(js, /else if \(a === 'sp-urteil'\) sekStichprobeUrteil\(el\);/);
  assert.match(js, /\/api\/sekretariat\/stichprobe\/\$\{encodeURIComponent\(element\)\}\/urteil/);
});
