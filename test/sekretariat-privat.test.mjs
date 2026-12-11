// Privatausgaben (Owner 10./11.12.2026): Monatstabelle je Kategorie + Burn Rate, Händlerregel nur mit bestehender Kategorie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const fn = (name) => { const a = js.indexOf(name); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tabelle = new Function('esc', fn('function sekPrivatTabelle') + '\nreturn sekPrivatTabelle;')(esc);

test('Tabelle: Monate als Spalten, Ausgaben positiv, Burn-Zeile fett', () => {
  const h = tabelle({ jahr: 2026, monate: ['2026-11', '2026-12'],
    kategorien: [{ kategorie: 'Reisen/Hotels/Flüge', summe: -1500, monate: { '2026-11': -1500 } }, { kategorie: 'Gesundheit/Vorsorge', summe: -40, monate: { '2026-12': -40 } }],
    burn: { summe: -1540, monate: { '2026-11': -1500, '2026-12': -40 } } });
  assert.match(h, /<th style="text-align:right">11<\/th><th style="text-align:right">12<\/th>/);
  assert.match(h, /Reisen\/Hotels\/Flüge<\/td><td style="text-align:right">1\.500<\/td><td style="text-align:right"><\/td>/);
  assert.match(h, /font-weight:600"><td>Burn Rate \(privat\)<\/td><td style="text-align:right">1\.500<\/td><td style="text-align:right">40<\/td><td style="text-align:right">1\.540<\/td>/);
});

test('Unterreiter, Deeplink und Regel-Knopf verdrahtet', () => {
  assert.match(js, /\['privat', 'Privatausgaben'\]/);
  assert.match(js, /else if \(a === 'privat-regel'\) sekPrivatRegel\(el\);/);
  assert.match(fn('async function sekPrivatRegel'), /sekSchreiben\('\/api\/sekretariat\/privatausgaben\/regel', \{ haendler: knopf\.dataset\.haendler, kategorie: feld\.value \}\)/);
  /* Auswahl nur aus d.auswahl (bestehende Kategorien des Regelwerks) – kein freies Textfeld für neue Kategorien. */
  assert.match(fn('async function sekPrivat('), /d\.auswahl\.map/);
  assert.doesNotMatch(fn('async function sekPrivat('), /window\.prompt/);
});
