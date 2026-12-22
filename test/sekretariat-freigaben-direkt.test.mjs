// Owner-Freigabe 17.12.2026 19:32: „Freigegeben, bauen – Einfache Freigaben direkt ausführen, cc nur für echte Arbeitsschritte (…)“.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const funktion = (name) => { const a = js.indexOf(`function ${name}`); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

test('Vorschau: direkter Abschluss wird angesagt, ohne Auftrag an cc; Knopf „Erledigt – ohne cc“ (Owner 22.12.2026)', () => {
  const f = funktion('sekFreigabeStart');
  assert.match(f, /Sofort erledigt – ohne cc/);
  assert.match(f, /direkt \? '' : `<details><summary>Auftrag an cc ansehen/);
  assert.match(f, /sekFreigabeKnopfText\(i\.vorschlag, direkt, fristDatum, sekPflichtFehlt\(p\.pflicht\)\)/);
  assert.doesNotMatch(f, /Freigabe bestätigen/);
});

test('„Es fehlt: …“ nur bei einfachem Schritt mit Lücke, maskiert', () => {
  const h = new Function('esc', funktion('sekDirektHinweis') + '\nreturn sekDirektHinweis;')(esc);
  assert.equal(h(null), '');
  assert.equal(h({ regel: null, moeglich: false, fehlt: [] }), '');
  assert.equal(h({ regel: 'abschluss-vorschlag', moeglich: true, fehlt: [] }), '');
  const t = h({ regel: 'ergebnis-ohne-rest', moeglich: false, fehlt: ['Zahlung nicht belegt (Lastschrift 8,99 €)', '<b>x'] });
  assert.match(t, /Es fehlt: Zahlung nicht belegt \(Lastschrift 8,99 €\), &lt;b&gt;x – darum geht die Freigabe an cc/);
});

test('nach direkter Freigabe: Meldung „direkt, ohne cc“ und Knopf „Wieder öffnen“ (Ereignis aufwecken)', () => {
  assert.match(funktion('sekFreigabeJetzt'), /if \(r\.direkt\) \{[\s\S]*erledigt – direkt, ohne cc[\s\S]*sekWiederOeffnenKnopf\(v\.kurz\)/);
  const knopf = funktion('sekWiederOeffnenKnopf');
  assert.match(knopf, /b\.dataset\.sekAktion = 'ereignis'/);
  assert.match(knopf, /b\.dataset\.art = 'aufwecken'/);
  assert.match(knopf, /textContent = 'Wieder öffnen'/);
});
