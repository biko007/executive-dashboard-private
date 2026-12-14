// Umbau Stufe 2 (Owner-Freigabe 14.12.2026 17:40): Statusknöpfe nur bei erlaubtem Übergang. Die Erlaubnis kommt aus der
// Übergangstabelle des Core (`aktionen`); ohne sie (alter Core) gilt die bisherige Statusliste.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const a = js.indexOf('function sekDarf');
const sekDarf = new Function(js.slice(a, js.indexOf('\n}\n', a) + 2) + '\nreturn sekDarf;')();

test('Tabelle verbietet: Knopf fehlt, auch wenn die alte Liste ihn zeigte', () => {
  assert.equal(sekDarf({ aktionen: { ruhend: false } }, 'ruhend', true), false);
  assert.equal(sekDarf({ aktionen: { erledigt: true } }, 'erledigt', true), true);
});
test('Tabelle erlaubt mehr als die alte Liste: kein neuer Knopf (alte Liste bleibt Obergrenze)', () => {
  assert.equal(sekDarf({ aktionen: { wartet: true } }, 'wartet', false), false);
});
test('ohne aktionen (alter Core): bisherige Liste', () => {
  assert.equal(sekDarf({}, 'ruhend', true), true);
  assert.equal(sekDarf(null, 'ruhend', false), false);
});
test('alle Statusknöpfe gehen über sekDarf', () => {
  for (const art of ['liste-ruhend', 'liste-erledigt']) {
    for (const m of js.matchAll(new RegExp(`\\$\\{([^}]*?)\\? \`<button class="btn sek-btn-umriss" data-sek-aktion="${art}"`, 'g'))) assert.match(m[1], /^sekDarf\(z, /);
  }
  for (const art of ['ruhend', 'erledigt', 'aufwecken']) {
    for (const m of js.matchAll(new RegExp(`\\$\\{([^}]*?)\\? \`<button class="btn sek-btn-umriss" data-sek-aktion="ereignis" data-art="${art}"`, 'g'))) assert.match(m[1], /^sekDarf\(d, /);
  }
});
