// „Ruhen lassen…“ setzt den Status in einem Schritt (Owner 16.12.2026 21:4x: „Wenn man auf ruhend klickt springt der cursor
// automatisch in die Kommentare. Den gibt man dann ab und speichert. Aber damit will man eigentlich das ruhend speichern.“).
// Befund v-8e724a8d: gespeichert wurde ein Kommentar, der eine zweite Freigabe auslöste. Klickweg mit nachgebautem DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const fn = (name) => { const a = js.indexOf(name); assert.ok(a >= 0, name); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function aufbau(felder) {
  const el = {};
  for (const [id, wert] of Object.entries(felder)) el[id] = { ...wert, focus() { this.fokus = true; } };
  const document = { getElementById: (id) => el[id] || null };
  const posts = []; const weiter = [];
  const sekSchreiben = async (url, body) => { posts.push({ url, body }); return { ok: true, status: 'ruhend' }; };
  const sekWeiterNachAktion = async (kurz, meldung) => { weiter.push({ kurz, meldung }); };
  const sekHeute = () => '2026-12-16';
  const sekDatum = new Function(fn('function sekDatum') + '\nreturn sekDatum;')();
  const f = new Function('document', 'sekSchreiben', 'sekWeiterNachAktion', 'sekHeute', 'sekDatum', 'esc',
    [fn('function sekRuhenBox'), fn('function sekRuhenOeffnen'), fn('async function sekRuhenSetzen')].join('\n')
    + '\nreturn { sekRuhenBox, sekRuhenOeffnen, sekRuhenSetzen };');
  return { el, posts, weiter, ...f(document, sekSchreiben, sekWeiterNachAktion, sekHeute, sekDatum, esc) };
}

test('Knopf öffnet den eigenen Kasten am Knopf, nicht das Notizfeld', () => {
  assert.match(js, /data-sek-aktion="ruhen-oeffnen" data-art="ruhend"[^>]*>Ruhen lassen…<\/button>/);
  assert.match(js, /else if \(a === 'ruhen-oeffnen'\) sekRuhenOeffnen\(\);/);
  assert.match(js, /else if \(a === 'ruhen-setzen'\) sekRuhenSetzen\(el\.dataset\.vorgang\);/);
  const kopf = js.indexOf('<div class="sek-d-status">'); const box = js.indexOf('sekRuhenBox(kurz)'); const notiz = js.indexOf('<h3>Ihre Notiz</h3>');
  assert.ok(kopf > 0 && kopf < box && box < notiz, 'Kasten zwischen Statusknöpfen und „Ihre Notiz“');
  const t = aufbau({ sekRuhenBox: { hidden: true }, sekRuhenBedingung: { value: '' }, sekText: { value: '' } });
  t.sekRuhenOeffnen();
  assert.equal(t.el.sekRuhenBox.hidden, false);
  assert.equal(t.el.sekRuhenBedingung.fokus, true);
  assert.equal(t.el.sekText.fokus, undefined, 'Cursor springt nicht ins Notizfeld');
});

test('schon getippter Notiztext wird als Begründung übernommen', () => {
  const t = aufbau({ sekRuhenBox: { hidden: true }, sekRuhenBedingung: { value: '' }, sekText: { value: ' Januarmiete abwarten ' } });
  t.sekRuhenOeffnen();
  assert.equal(t.el.sekRuhenBedingung.value, 'Januarmiete abwarten');
});

test('Klick „Ruhen lassen“ → genau ein Aufruf art „ruhend“, kein Kommentar', async () => {
  const t = aufbau({ sekRuhenBedingung: { value: ' Januarmiete Rettenbacher abwarten ' }, sekRuhenDatum: { value: '2027-01-08' },
    sekRuhenKalender: { checked: false }, sekRuhenMeldung: {}, sekText: { value: 'Januarmiete Rettenbacher abwarten' } });
  await t.sekRuhenSetzen('L19-NK2025-W2-Rettenbacher');
  assert.deepEqual(t.posts, [{ url: '/api/sekretariat/vorgaenge/L19-NK2025-W2-Rettenbacher/ereignis', body: { art: 'ruhend', text: 'Januarmiete Rettenbacher abwarten', datum: '2027-01-08' } }]);
  assert.match(t.weiter[0].meldung, /ruht bis 08\.01\.2027/);
  assert.equal(t.el.sekText.value, '', 'übernommener Notiztext wird geleert, damit er nicht noch als Kommentar gespeichert wird');
});

test('ohne Begründung oder Datum: kein Aufruf, Hinweis im Kasten selbst', async () => {
  const t = aufbau({ sekRuhenBedingung: { value: 'ab' }, sekRuhenDatum: { value: '2027-01-08' }, sekRuhenMeldung: {} });
  await t.sekRuhenSetzen('X');
  assert.equal(t.posts.length, 0);
  assert.match(t.el.sekRuhenMeldung.textContent, /worauf gewartet wird/);
  const t2 = aufbau({ sekRuhenBedingung: { value: 'Januarmiete abwarten' }, sekRuhenDatum: { value: '' }, sekRuhenMeldung: {} });
  await t2.sekRuhenSetzen('X');
  assert.equal(t2.posts.length, 0);
  assert.equal(t2.el.sekRuhenDatum.fokus, true);
});

test('Kasten: Datum frühestens morgen', () => {
  const t = aufbau({});
  assert.match(t.sekRuhenBox('K'), /id="sekRuhenDatum" min="2026-12-17"/);
});
