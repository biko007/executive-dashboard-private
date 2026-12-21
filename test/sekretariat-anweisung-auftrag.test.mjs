// Owner-Freigabe 18.12.2026 07:58: „Anweisung im Vorgang geht immer sofort als Auftrag an cc, Ergebnis kommt zur Freigabe zurück (in jedem Status)“.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const funktion = (name) => { const a = js.indexOf(`function ${name}`); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

test('Meldung nach der Anweisung: „Auftrag an cc übergeben HH:MM“, kein Freigabeklick mehr', () => {
  const f = new Function(funktion('sekAnweisungMeldung') + '\nreturn sekAnweisungMeldung;')();
  assert.match(f({ ok: true, auftrag: { uhrzeit: '07:49' } }), /^✓ An cc übergeben 07:49 – Sie können weiterarbeiten, das Ergebnis kommt hier zur Freigabe zurück\.$/);
  assert.match(f({ ok: true, status: 'abgelegt' }), /kein Auftrag an cc/);
  const ereignis = funktion('sekEreignis');
  assert.doesNotMatch(ereignis, /sekFreigabeStart/);
  assert.match(ereignis, /sekAnweisungMeldung\(r\)/);
});

test('Spur im Vorgang: „Auftrag an cc übergeben … → in Arbeit“, Warnung bei > 60 Min', () => {
  const f = new Function('esc', funktion('sekInArbeitZeile') + '\nreturn sekInArbeitZeile;')(esc);
  const d = { schritte: [{ id: 7, status: 'uebergeben', updated_at: '2026-12-18T06:49:00Z' }],
    zeitleiste: [{ typ: 'ereignis', art: 'uebergabe', schritt: 7, zeit: '2026-12-18T06:49:00Z' }] };
  const h = f(d);
  assert.match(h, /Auftrag an cc übergeben 18\.12\. 07:49<\/b> → in Arbeit/);
  assert.doesNotMatch(h, /⚠️/);
  assert.match(f({ ...d, ccWarnung: { minuten: 75, text: 'Auftrag an cc seit 75 Min ohne Ergebnis' } }), /⚠️ Auftrag an cc seit 75 Min ohne Ergebnis/);
  assert.equal(f({ schritte: [{ id: 1, status: 'pruefen' }], zeitleiste: [] }), '');
});

test('Marke: hängender Auftrag wird gold mit Warnung statt „In Arbeit (cc)“', () => {
  const a = js.indexOf('function sekTon(');
  const sekTon = new Function('sekDatum', 'SEK_STATUS', js.slice(a, js.indexOf('\n}\n', a) + 2) + '\nreturn sekTon;')((x) => x, {});
  assert.deepEqual(sekTon({ status: 'freigegeben', schritt: { status: 'uebergeben' } }), { ton: 'neutral', text: 'In Arbeit (cc)' });
  assert.deepEqual(sekTon({ status: 'freigegeben', schritt: { status: 'uebergeben' }, ccWarnung: { text: 'Auftrag an cc seit 2 Std ohne Ergebnis' } }),
    { ton: 'gold', text: '⚠️ Auftrag an cc seit 2 Std ohne Ergebnis' });
});

test('Ergebnis zur Freigabe: „Passt – erledigt“ und „Ändern…“ (Ändern springt zur Anweisung)', () => {
  const k = funktion('sekSchrittKasten');
  assert.match(k, /data-sek-aktion="ereignis" data-art="erledigt"[^>]*>Passt – erledigt</);
  assert.match(k, /data-sek-aktion="aendern"[^>]*>Ändern…</);
  assert.match(k, /\$\{inArbeit\}/);
  assert.match(js, /a === 'aendern'\) \{\s*\/\*[^*]*\*\/\s*SEK\.notizArt = 'anweisung'/);
});
