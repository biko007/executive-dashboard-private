// Variante A (Umbau Stufe 7, Owner 14.12.2026): Buchungsvorschlag mit Knopf „Buchen“, Tagesliste mit „Wieder öffnen“.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const fn = (name) => { const a = js.indexOf(name); assert.ok(a >= 0, name); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtDT = (s) => String(s);
const karte = new Function('esc', 'fmtDT', fn('function sekBuchungKarte') + '\nreturn sekBuchungKarte;')(esc, fmtDT);

test('Vorschlag zeigt „Buchen“, gebuchte Buchung „Rückgängig“, offener Grund ohne Vorschlag keinen Knopf', () => {
  const v = { kurz: 'MG24-Koch', kennung: 'v-1' };
  const mitVorschlag = karte({ ...v, buchung: { status: 'offen', zeit: 'x', text: 'Nicht automatisch gebucht: Vorschlag …', vorschlag: { element: 'd-1' } } });
  assert.match(mitVorschlag, /data-sek-aktion="buchung-bestaetigen" data-vorgang="MG24-Koch">Buchen<\/button>/);
  assert.doesNotMatch(mitVorschlag, /buchung-rueckgaengig/);
  const gebucht = karte({ ...v, buchung: { status: 'gebucht', zeit: 'x', text: '✓', buchungId: 7, betrag: 10 } });
  assert.match(gebucht, /buchung-rueckgaengig/);
  assert.doesNotMatch(gebucht, /buchung-bestaetigen/);
  assert.doesNotMatch(karte({ ...v, buchung: { status: 'offen', zeit: 'x', text: 'Rechnungsnummer fehlt' } }), /<button/);
});

test('Knopf ist verdrahtet und ruft die Bestätigungsroute', () => {
  assert.match(js, /else if \(a === 'buchung-bestaetigen'\) sekBuchungBestaetigen\(el\);/);
  assert.match(fn('async function sekBuchungBestaetigen'), /\/api\/sekretariat\/vorgaenge\/\$\{encodeURIComponent\(kurz\)\}\/buchung-bestaetigen/);
});

test('Tagesliste: automatische Abschlüsse mit „Wieder öffnen“ (Ereignis aufwecken)', () => {
  const f = fn('async function sekAutoBuchungen');
  assert.match(f, /Automatisch geschlossen/);
  assert.match(f, /data-sek-aktion="ereignis" data-art="aufwecken"/);
  assert.match(f, /d\.schluesse \|\| \[\]/);
});
