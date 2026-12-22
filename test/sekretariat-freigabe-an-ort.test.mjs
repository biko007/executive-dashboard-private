/* Owner 22.12.2026 08:50: „wenn ich auf Freigabe klicke, kommt … Freigabe bestätigen. Also springt auch an einen falschen Punkt
   runter, weil die Freigabe selber damit aus dem Blick verschwindet.“ Bestätigung an derselben Stelle, Knopftext sagt, was passiert. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf-8');
const funktion = (name) => { const a = js.indexOf(`function ${name}`); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const datum = (iso) => { const [j, m, t] = String(iso).slice(0, 10).split('-'); return `${t}.${m}.${j}`; };
const knopf = new Function('sekDatum', funktion('sekFreigabeKnopfText') + '\nreturn sekFreigabeKnopfText;')(datum);

test('Knopftext sagt, was passiert – kein „Freigabe bestätigen“', () => {
  assert.equal(knopf('d', false, '2026-12-31', false), 'Frist eintragen – wartet bis 31.12.');
  assert.equal(knopf('d', false, null, false), 'Frist eintragen – wartet');
  assert.equal(knopf('a', false, null, false), 'Ablegen und buchen lassen');
  assert.equal(knopf('c', false, null, false), 'Entwurf anlegen lassen');
  assert.equal(knopf('f', false, null, false), 'Zur Kenntnis ablegen');
  assert.equal(knopf('a', true, null, false), 'Erledigt – ohne cc');
  assert.equal(knopf('a', false, null, true), 'Trotzdem freigeben');
  assert.doesNotMatch(js, /'Freigabe bestätigen'/);
});

test('Bestätigung erscheint in der Listenzeile, kein Wechsel in die Detailansicht', () => {
  const a = funktion('sekAktionen');
  assert.match(a, /<div id="sekVorschau-\$\{z\.schritt\.id\}"><\/div>/);
  const f = funktion('sekFreigabeStart');
  assert.match(f, /if \(!document\.getElementById\('sekVorschau-' \+ schritt\)\) await sekDetail\(kurz\);/);
  assert.doesNotMatch(f, /get\('vorgang'\) !== kurz\) await sekDetail/);
});

test('Bestätigungsknopf direkt unter „Sie geben genau das frei“, Ansicht rückt nur so weit wie nötig', () => {
  const f = funktion('sekFreigabeStart');
  const was = f.indexOf('sek-dialog-was');
  const knopfPos = f.indexOf('data-sek-aktion="freigeben-jetzt"');
  const einzelheiten = f.indexOf('Einzelheiten laut Akte');
  assert.ok(was > 0 && knopfPos > was && knopfPos < einzelheiten);
  assert.match(f, /scrollIntoView\(\{ block: 'nearest'/);
  assert.doesNotMatch(f, /sekNachOben\(\)/);
});

test('Art d: Hilfetext sagt, dass der Vorgang bis zur Frist wartet und wiederkommt', () => {
  assert.match(funktion('sekFreigabeStart'), /Danach wartet der Vorgang bis zur Frist und kommt zurück, sobald Post dazu eingeht oder die Frist erreicht ist\./);
});
