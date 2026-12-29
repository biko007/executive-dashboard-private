// Pflichtangaben und „nicht zugeordnet“ in der Übersicht (Owner-Freigabe 17.12.2026 10:06 „Freigegeben, bauen – Erkennung
// reparieren (Gesendet, p7m, Scans, Werbung) und Pflichtangaben in der Übersicht“). Owner-Befund 09:57: „Sollte ich jetzt nicht
// den fehlenden Beleg bereits in der Übersicht sehen?“ Die Daten liefert der Core (`fehlt`, /api/sekretariat/nicht-zugeordnet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const fn = (name) => { const a = js.indexOf(name); assert.ok(a >= 0, name); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sekDatum = new Function(fn('function sekDatum') + '\nreturn sekDatum;')();
const nzArt = js.slice(js.indexOf('const SEK_NZ_ART'), js.indexOf('\n', js.indexOf('const SEK_NZ_ART')));
/* Seit 17.12.2026 (Knöpfe „Nicht zugeordnet“) braucht der Kasten auch die Knopfleiste und die Ergebniszeile. */
const h = new Function('esc', 'sekDatum', 'SEK', [nzArt, fn('function sekFehltZeile'), fn('function sekNichtZugeordnetBlock'), fn('function sekNzKnoepfe'), fn('function sekNzErgebnisEinmal')].join('\n')
  + '\nreturn { sekFehltZeile, sekNichtZugeordnetBlock };')(esc, sekDatum, {});

test('Karte und Detail zeigen „Es fehlt: …“ oben, unter dem Wartegrund und vor dem Titel', () => {
  const html = h.sekFehltZeile({ status: 'offen', fehlt: ['Beleg/Rechnung', 'Bankumsatz/Gegenkonto'] });
  assert.match(html, /⚠️ Es fehlt: Beleg\/Rechnung, Bankumsatz\/Gegenkonto/);
  assert.match(fn('function sekKarte('), /sekWartegrundZeile\(z, false\)\}\s*\$\{sekFehltZeile\(z\)\}\s*<h3/);
  assert.match(js, /sekWartegrundZeile\(v, false\)\}\s*\$\{sekFehltZeile\(v\)\}\s*<h2/);
  assert.match(js, /v\.fehlt = d\.fehlt \|\| \[\];/);
});

test('nichts fehlt, oder Vorgang wartet/ruht/erledigt: keine Zeile', () => {
  assert.equal(h.sekFehltZeile({ status: 'offen', fehlt: [] }), '');
  assert.equal(h.sekFehltZeile({ status: 'offen' }), '');
  for (const status of ['wartet', 'ruhend', 'erledigt']) assert.equal(h.sekFehltZeile({ status, fehlt: ['Betrag'] }), '');
});

test('„Nicht zugeordnet“: Kasten nur mit Einträgen, gesendete Mails mit Mail-Vorschau (seit 25.12.2026), Titel escaped', () => {
  assert.equal(h.sekNichtZugeordnetBlock(null), '');
  assert.equal(h.sekNichtZugeordnetBlock({ eintraege: [] }), '');
  const html = h.sekNichtZugeordnetBlock({ eintraege: [
    { art: 'gesendet', element: 'm-cbadef8c', zeit: '2026-12-17T07:56:00Z', titel: 'Widerruf Bestellung #122677524', wo: 'juergen.bickel@ an info@x.de', grund: 'ohne Vorgang' },
    { art: 'dokument', element: 'd-1', zeit: '2026-12-17T07:35:00Z', titel: 'Scan <b>', wo: 'sharepoint /Scans', grund: 'ohne Bewertung' },
  ] });
  assert.match(html, /❓ Nicht zugeordnet<\/b> <span class="sek-zahl">2<\/span>/);
  assert.match(html, /📤 gesendet/);
  assert.match(html, /Scan &lt;b&gt;/);
  assert.equal((html.match(/data-sek-aktion="original"/g) || []).length, 2);
  assert.match(html, /data-element="m-cbadef8c" data-typ="mail"/);
  assert.match(html, /data-element="d-1" data-typ="dokument"/);
});
