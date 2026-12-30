// Reiter „Mein Jahr“ (Owner 30.12.2026): jede Zahl mit Quelle, ohne Quelle „noch keine Quelle“, Tage antippbar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/mein-jahr.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f = new Function('esc', js + '\nreturn { mjKachel, mjBand, mjOffenZeilen, mjSpalten, MJ_ORT };')(esc);

test('Reiter steht unter „Mehr“ (nach den ersten acht) und vor Liquidität; Lader und Dateien eingebunden', () => {
  const ids = [...html.matchAll(/\{ id: '([a-z-]+)',/g)].map((m) => m[1]);
  const i = ids.indexOf('mein-jahr');
  assert.ok(i >= 8, 'nicht unter den direkten Reitern');
  assert.equal(ids[ids.length - 1], 'liquiditaet');
  assert.match(html, /'mein-jahr': loadMeinJahr/);
  assert.match(html, /js\/mein-jahr\.js/);
  assert.match(html, /css\/mein-jahr\.css/);
});

test('Proxy: Lesen mit Sitzung, Schreiben zusätzlich mit CSRF', () => {
  assert.match(server, /app\.get\('\/api\/mein-jahr', requireSession, proxyToCore\)/);
  assert.match(server, /app\.post\('\/api\/mein-jahr\/tage', requireSession, requireCsrf, proxyToCore\)/);
});

test('Kachel ohne Quelle zeigt „noch keine Quelle“ und was nötig ist', () => {
  const h = f.mjKachel({ id: 'm', titel: 'Motorstunden', wert: null, quelle: 'noch keine Quelle', verlaesslich: null, fehlt: 'Betriebsstundenzähler' });
  assert.match(h, /noch keine Quelle/);
  assert.match(h, /wert-fehlt/);
  assert.match(h, /Nötig:<\/b> Betriebsstundenzähler/);
});

test('Kachel mit Wert nennt Quelle, Verlässlichkeit und Liste; Fremdtext maskiert', () => {
  const h = f.mjKachel({ id: 'k', titel: 'Tage je Land', wert: '3 Länder', quelle: 'Standort <iPhone>', verlaesslich: 'hoch', liste: [{ name: 'Schweiz', wert: '35 Tage' }] });
  assert.match(h, /Quelle:<\/b> Standort &lt;iPhone&gt;/);
  assert.match(h, /chip-ok/);
  assert.match(h, /1 Einträge/);
  assert.doesNotMatch(h, /<iPhone>/);
});

test('Jahresband: eine Zelle je Tag mit Ort-Farbe, Eingabe markiert, antippbar', () => {
  const tage = [{ datum: '2026-01-01', ort: 'offen', korrigiert: false }, { datum: '2026-01-02', ort: 'boot', korrigiert: true }, { datum: '2026-02-01', ort: 'reise', korrigiert: false }];
  const h = f.mjBand({ jahr: 2026, heute: '2026-02-01', tage });
  assert.equal((h.match(/data-mj-tag=/g) || []).length, 3);
  assert.match(h, /mj-zelle mj-boot mj-kor/);
  assert.match(h, /mj-reise mj-heute/);
});

test('offene Tage werden zu Zeiträumen zusammengefasst, Hinweis sichtbar', () => {
  const h = f.mjOffenZeilen([
    { datum: '2026-01-01', quelle: 'keine Standortpunkte', hinweise: ['Kartenumsatz Dubai'] },
    { datum: '2026-01-02', quelle: 'keine Standortpunkte', hinweise: [] },
    { datum: '2026-01-05', quelle: 'keine Standortpunkte', hinweise: [] },
  ]);
  assert.match(h, /01\.01\.2026 – 02\.01\.2026 \(2 Tage\)/);
  assert.match(h, /Kartenumsatz Dubai/);
  assert.match(h, /data-mj-tag="2026-01-05"/);
});

test('Spalten je Bereich ohne Lücke am Zeilenende', () => {
  for (const n of [1, 2, 3, 4, 5, 6, 8, 9, 12]) {
    const sp = f.mjSpalten(n);
    assert.equal(n % sp, 0, `${n} Kacheln in ${sp} Spalten`);
  }
});
