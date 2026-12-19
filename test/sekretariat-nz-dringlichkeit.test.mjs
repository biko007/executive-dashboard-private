/* Rückstand-KI (Owner-Freigabe 19.12.2026 06:54): Dringlichkeit echt offener Fälle in „Nicht zugeordnet“. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf-8');

test('Dringlichkeit 1–3 hat eine Anzeige', () => {
  assert.match(js, /SEK_NZ_DRINGLICH = \{ 1: '🔴 heute', 2: '🟠 diese Woche', 3: '🟡 später' \}/);
});
test('Zeile zeigt die Dringlichkeit nur, wenn der Core sie liefert', () => {
  assert.match(js, /x\.dringlichkeit \? `<b>\$\{SEK_NZ_DRINGLICH\[x\.dringlichkeit\] \|\| ''\}<\/b><br>` : ''/);
});
