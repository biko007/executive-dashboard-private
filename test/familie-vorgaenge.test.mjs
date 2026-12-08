// Owner-Auftrag 08.12.2026: GMX-Postfach der Eltern — Familien-Vorgänge (Mandant „familie“) im Reiter Familie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const hier = path.dirname(fileURLToPath(import.meta.url));
const js = fs.readFileSync(path.join(hier, '..', 'public/js/familie.js'), 'utf-8');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ctx = vm.createContext({ esc, document: {}, apiFetch: async () => ({}) });
vm.runInContext(js, ctx);

test('Familie: Vorgänge der Eltern kommen aus dem Sekretariat mit Mandant familie', () => {
  assert.match(js, /\/api\/sekretariat\/vorgaenge\?ansicht=alle&mandant=familie/);
  assert.match(js, /\$\{famVorgaengeKarte\(vorgaenge\)\}/);
});

test('Familie: offene oben, erledigte eingeklappt, Link auf den Vorgang', () => {
  const html = ctx.famVorgaengeKarte([
    { kennung: 'v-1', kurz: 'Familie-Klaus-Umschreibung-Volksbank', titel: 'Familie Klaus Bickel: Kontoumschreibung', status: 'wartet', frist: '2026-12-15' },
    { kennung: 'v-2', kurz: 'Privat-NachlassKlausBickel-WGV', titel: 'Nachlass <WGV>', status: 'erledigt', frist: null },
  ]);
  assert.match(html, /Vorgänge der Eltern/);
  assert.match(html, /\?tab=sekretariat&vorgang=Familie-Klaus-Umschreibung-Volksbank/);
  assert.match(html, /Frist 15\.12\.2026/);
  assert.match(html, /<summary>Erledigt \(1\)<\/summary>/);
  assert.match(html, /Nachlass &lt;WGV&gt;/);
  assert.match(html, /nie in Buchhaltung oder Owner-Summen/);
});

test('Familie: Sekretariat nicht erreichbar wird gesagt, nicht verschwiegen', () => {
  assert.match(ctx.famVorgaengeKarte(null), /Sekretariat nicht erreichbar/);
  assert.match(ctx.famVorgaengeKarte([]), /Keine offenen Vorgänge/);
});
