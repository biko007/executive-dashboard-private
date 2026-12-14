// „Wartet…“ setzt den Status in einem Schritt (Owner 14.12.2026 10:21: „Wenn ich auf ‚Wartet …‘ klicke, springt er runter zu
// ‚Ihr Notizen‘ … ‚Wartet‘ ändert keinen Status.“). Spielt den Klickweg mit nachgebautem DOM durch.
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
  const sekSchreiben = async (url, body) => { posts.push({ url, body }); return { ok: true }; };
  const sekWeiterNachAktion = async (kurz, meldung) => { weiter.push({ kurz, meldung }); };
  const sekHeute = () => '2026-12-14';
  const sekDatum = new Function(fn('function sekDatum') + '\nreturn sekDatum;')();
  const f = new Function('document', 'sekSchreiben', 'sekWeiterNachAktion', 'sekHeute', 'sekDatum', 'esc',
    [fn('function sekWartenVorschlag'), fn('function sekWartenBox'), fn('function sekWartenOeffnen'), fn('async function sekWartenSetzen'), fn('function sekTon')].join('\n')
    + '\nreturn { sekWartenVorschlag, sekWartenBox, sekWartenOeffnen, sekWartenSetzen, sekTon };');
  return { el, posts, weiter, ...f(document, sekSchreiben, sekWeiterNachAktion, sekHeute, sekDatum, esc) };
}

test('Knopf öffnet den eigenen Kasten am Knopf, nicht das Notizfeld', () => {
  assert.match(js, /data-sek-aktion="wartet-oeffnen" data-art="wartet"[^>]*>Wartet…<\/button>/);
  assert.match(js, /else if \(a === 'wartet-oeffnen'\) sekWartenOeffnen\(\);/);
  assert.match(js, /else if \(a === 'wartet-setzen'\) sekWartenSetzen\(el\.dataset\.vorgang\);/);
  /* Der Kasten steht in der Kopfkarte direkt unter den Statusknöpfen, vor „Ihre Notiz“. */
  const kopf = js.indexOf('<div class="sek-d-status">'); const box = js.indexOf('sekWartenBox(kurz, v)'); const notiz = js.indexOf('<h3>Ihre Notiz</h3>');
  assert.ok(kopf > 0 && kopf < box && box < notiz);
  const t = aufbau({ sekWartenBox: { hidden: true }, sekWartenWorauf: { value: '' } });
  t.sekWartenOeffnen();
  assert.equal(t.el.sekWartenBox.hidden, false);
  assert.equal(t.el.sekWartenWorauf.fokus, true);
});

test('Klick „Auf wartet setzen“ → ein Aufruf art „wartet“ mit worauf und Termin (v-1e1a727f)', async () => {
  const t = aufbau({ sekWartenWorauf: { value: ' Lastschrift Zisch-Frisch ' }, sekWartenTermin: { value: '2026-12-17' }, sekWartenKalender: { checked: false }, sekWartenMeldung: {} });
  await t.sekWartenSetzen('Privat-Getraenkerechnung-ZischFrisch');
  assert.deepEqual(t.posts, [{ url: '/api/sekretariat/vorgaenge/Privat-Getraenkerechnung-ZischFrisch/ereignis', body: { art: 'wartet', text: 'Lastschrift Zisch-Frisch', datum: '2026-12-17' } }]);
  assert.match(t.weiter[0].meldung, /wartet: Lastschrift Zisch-Frisch bis 17\.12\.2026/);
});

test('ohne Worauf oder Termin: kein Aufruf, Hinweis im Kasten selbst', async () => {
  const t = aufbau({ sekWartenWorauf: { value: 'ab' }, sekWartenTermin: { value: '2026-12-17' }, sekWartenMeldung: {} });
  await t.sekWartenSetzen('X');
  assert.equal(t.posts.length, 0);
  assert.match(t.el.sekWartenMeldung.textContent, /worauf gewartet wird/);
  const t2 = aufbau({ sekWartenWorauf: { value: 'Lastschrift Zisch-Frisch' }, sekWartenTermin: { value: '' }, sekWartenMeldung: {} });
  await t2.sekWartenSetzen('X');
  assert.equal(t2.posts.length, 0);
  assert.equal(t2.el.sekWartenTermin.fokus, true);
});

test('Vorbelegung aus angekündigter Lastschrift; Statusmarke „Wartet: … bis …“ statt „Wartet auf Ihre Freigabe“', () => {
  const t = aufbau({});
  assert.deepEqual(t.sekWartenVorschlag({ zahlungsplan: { art: 'lastschrift', empfaenger: 'Zisch-Frisch', faellig: '2026-12-17' } }), { worauf: 'Lastschrift Zisch-Frisch', termin: '2026-12-17' });
  assert.match(t.sekWartenBox('K', { zahlungsplan: { art: 'lastschrift', empfaenger: 'Zisch-Frisch', faellig: '2026-12-17' } }), /value="Lastschrift Zisch-Frisch"[\s\S]*min="2026-12-15" value="2026-12-17"/);
  const marke = t.sekTon({ status: 'wartet', warten: { worauf: 'Lastschrift Zisch-Frisch', termin: '2026-12-17' }, schritt: { art: 'freigabe', status: 'offen' }, vorschlag: 'a' });
  assert.equal(marke.text, 'Wartet: Lastschrift Zisch-Frisch bis 17.12.2026');
  assert.equal(t.sekTon({ status: 'offen', schritt: { art: 'freigabe', status: 'offen' }, vorschlag: 'a' }).text, 'Wartet auf Ihre Freigabe');
});
