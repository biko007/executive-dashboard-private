// Wartegrund sichtbar + „Wartet…“ vorausgefüllt (Owner-Freigabe 17.12.2026 08:18 „Freigegeben, bauen – Wartegrund sichtbar und
// Wartet-Datum vorschlagen“). Owner-Befund: „Hier in der Übersicht sehe ich eigentlich nicht, was das Problem ist.“
// Beispiel v-f111c419 Porsche Connect; die Daten liefert der Core (sekretariat/wartegrund.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const fn = (name) => { const a = js.indexOf(name); assert.ok(a >= 0, name); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sekDatum = new Function(fn('function sekDatum') + '\nreturn sekDatum;')();
const sekHeute = () => '2026-12-17';
const sekDarf = (z, art, sonst) => sonst;
const h = new Function('esc', 'sekDatum', 'sekHeute', 'sekDarf',
  [fn('function sekWartegrundZeile'), fn('function sekWartenVorschlag'), fn('function sekWartenBox')].join('\n')
  + '\nreturn { sekWartegrundZeile, sekWartenVorschlag, sekWartenBox };')(esc, sekDatum, sekHeute, sekDarf);

const wg = { worauf: 'Kartenbelastung 13,19 € Porsche Connect Store', erwartet: '2026-12-17', termin: '2026-12-18',
  quelle: 'monatlich laut Zahlungsverlauf, zuletzt 17.11.2026, Revolut · JB · Privat',
  text: 'Wartet auf: Kartenbelastung 13,19 € Porsche Connect Store – erwartet 17.12.2026 (monatlich laut Zahlungsverlauf, zuletzt 17.11.2026, Revolut · JB · Privat)' };
const porsche = { kurz: 'Privat-Abo-PorscheConnect-911Turbo', kennung: 'v-f111c419', status: 'offen', wartegrund: wg };

test('Karte zeigt den Grund oben, mit Vorschlag und Knopf „Wartet…“', () => {
  const html = h.sekWartegrundZeile(porsche, true);
  assert.match(html, /⏳ Wartet auf: Kartenbelastung 13,19 € Porsche Connect Store – erwartet 17\.12\.2026/);
  assert.match(html, /Vorschlag: wartet bis 18\.12\.2026/);
  assert.match(html, /data-sek-aktion="wartet-karte" data-vorgang="Privat-Abo-PorscheConnect-911Turbo">Wartet…<\/button>/);
  // Die Zeile steht direkt unter dem Kartenkopf, vor dem Titel.
  // Seit 17.12.2026 folgt darunter „Es fehlt: …“ (sekretariat-pflichtangaben.test.mjs), weiterhin vor dem Titel.
  assert.match(fn('function sekKarte('), /\$\{sekKartenKopf\(z\)\}\s*\$\{sekWartegrundZeile\(z, true\)\}\s*\$\{sekFehltZeile\(z\)\}\s*<h3/);
});

test('ohne Wartegrund, oder schon wartend/ruhend: keine Zeile', () => {
  assert.equal(h.sekWartegrundZeile({ status: 'offen', wartegrund: null }, true), '');
  assert.equal(h.sekWartegrundZeile({ ...porsche, status: 'wartet' }, true), '');
  assert.equal(h.sekWartegrundZeile({ ...porsche, status: 'ruhend' }, true), '');
});

test('„Wartet…“ ist mit Grund und Datum (1 Tag nach Fälligkeit) vorausgefüllt – der Owner bestätigt nur', () => {
  const box = h.sekWartenBox(porsche.kurz, porsche);
  assert.match(box, /id="sekWartenWorauf"[^>]*value="Kartenbelastung 13,19 € Porsche Connect Store"/);
  assert.match(box, /id="sekWartenTermin" min="2026-12-18" value="2026-12-18"/);
  assert.match(box, /Datum = 1 Tag nach 17\.12\.2026 \(monatlich laut Zahlungsverlauf/);
});

test('ohne Quelle für den Termin bleibt das Datum leer und der Grund steht da', () => {
  const ohne = { ...porsche, wartegrund: { ...wg, erwartet: null, termin: null, quelle: 'weder Fälligkeit im Beleg noch regelmäßige Belastung im Zahlungsverlauf' } };
  const box = h.sekWartenBox(ohne.kurz, ohne);
  assert.match(box, /id="sekWartenTermin" min="2026-12-18" value=""/);
  assert.match(box, /Kein Datum vorgeschlagen: weder Fälligkeit im Beleg/);
});

test('bestehendes Warten und Lastschrift-Vorschlag bleiben wie bisher', () => {
  assert.deepEqual(h.sekWartenVorschlag({ warten: { worauf: 'Antwort Vohrer', termin: '2026-12-22' } }), { worauf: 'Antwort Vohrer', termin: '2026-12-22' });
  assert.deepEqual(h.sekWartenVorschlag({ zahlungsplan: { art: 'lastschrift', empfaenger: 'Zisch-Frisch', faellig: '2026-12-22' } }), { worauf: 'Lastschrift Zisch-Frisch', termin: '2026-12-22' });
});

test('Kartenknopf öffnet das Detail mit offenem Kasten; Detail zeigt den Grund und reicht ihn in den Kasten', () => {
  assert.match(js, /else if \(a === 'wartet-karte'\) sekDetail\(el\.dataset\.vorgang\)\.then\(\(\) => sekWartenOeffnen\(\)\);/);
  assert.match(fn('async function sekDetail('), /const v = Object\.assign\(\{\}, d\.vorgang, \{ wartegrund: d\.wartegrund \|\| null \}\);/);
  assert.match(fn('async function sekDetail('), /\$\{sekWartegrundZeile\(v, false\)\}\s*\$\{sekFehltZeile\(v\)\}\s*<h2 class="sek-d-titel">/);
  assert.match(fn('async function sekDetail('), /sekWartenBox\(kurz, v\)/);
});
