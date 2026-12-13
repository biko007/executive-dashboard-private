// Feld „Hans Dampf“ oben im Sekretariat (Owner 13.12.2026): statische Prüfung des Schreibwegs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf-8');
const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf-8');

test('Übergabe nur über sekSchreiben (Sitzung + CSRF), nicht über fetch direkt', () => {
  assert.match(js, /sekSchreiben\('\/api\/sekretariat\/hans-dampf', \{ text \}\)/);
  assert.match(server, /app\.post\('\/api\/sekretariat\/\*', requireSession, requireCsrf, proxyToCore\)/);
});

test('Entwurfstext wird beim Neuzeichnen escaped', () => {
  assert.match(js, /\$\{esc\(SEK\.hdText \|\| ''\)\}<\/textarea>/);
  assert.match(js, /\$\{esc\(SEK\.hdStand \|\| ''\)\}/);
});

test('Feld sitzt in der Unternavigation des Sekretariats, eingeklappt als Standard', () => {
  assert.match(js, /data-sek-aktion="hansdampf"/);
  assert.match(js, /SEK\.hdOffen \? '' : ' hidden'/);
});
