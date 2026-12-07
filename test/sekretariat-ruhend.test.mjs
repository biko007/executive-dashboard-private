// Ruhende Vorgänge direkt als erledigt markieren (Owner 07.12.2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const js = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public/js/sekretariat.js'), 'utf-8');

test('Detail: „Erledigt“ auch bei ruhend, „Ruhen lassen“ nur bei offen/wartet', () => {
  assert.match(js, /\$\{offen \|\| v\.status === 'ruhend' \? `<button class="btn" data-sek-aktion="ereignis" data-art="erledigt"/);
  assert.match(js, /\$\{offen \? `<button class="btn" data-sek-aktion="ereignis" data-art="ruhend"/);
});

test('Liste: Knopf „Erledigt“ auch für ruhende Vorgänge, nicht für erledigte', () => {
  assert.match(js, /\['offen', 'wartet', 'ruhend'\]\.includes\(z\.status\) \? `<button class="btn" data-sek-aktion="liste-erledigt"/);
});
