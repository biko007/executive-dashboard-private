// „Wartet…“ auch auf den Karten der Liste (Owner 29.12.2026, Telegram 78f0ad89: „Knopf ‚Wartet…‘ auch auf den Karten in der
// Liste ‚Freigabe nötig‘ einbauen, neben ‚Ruhen lassen‘ und ‚Erledigt‘“). Derselbe Kasten und dieselbe Logik wie auf der
// Detailseite (sekWartenBox/sekWartenSetzen); nach dem Setzen lädt die Liste neu, die Karte verlässt „Freigabe nötig“.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const fn = (name) => { const a = js.indexOf(name); assert.ok(a >= 0, name); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sekDatum = new Function(fn('function sekDatum') + '\nreturn sekDatum;')();

test('Karte: „Wartet…“ links neben „Ruhen lassen“ und „Erledigt“, gleicher Umriss-Stil', () => {
  const sekAktionen = new Function('esc', 'sekDarf', 'sekFreigabeFolge', fn('function sekAktionen') + '\nreturn sekAktionen;')(
    esc, (z, art, sonst) => sonst, () => 'Folge');
  const html = sekAktionen({ kurz: 'MG24-Wasser', status: 'offen', schritt: { id: 7, art: 'freigabe', status: 'offen' }, vorschlag: 'c' });
  const w = html.indexOf('>Wartet…<'); const r = html.indexOf('>Ruhen lassen<'); const e = html.indexOf('>Erledigt<');
  assert.ok(w > 0 && w < r && r < e, 'Reihenfolge Wartet… · Ruhen lassen · Erledigt');
  assert.match(html, /<button class="btn sek-btn-umriss" data-sek-aktion="wartet-karte" data-vorgang="MG24-Wasser"[^>]*>Wartet…<\/button>/);
  // Schon wartend oder ruhend: kein „Wartet…“.
  assert.doesNotMatch(sekAktionen({ kurz: 'X', status: 'wartet' }), /Wartet…/);
  assert.doesNotMatch(sekAktionen({ kurz: 'X', status: 'ruhend' }), /Wartet…/);
});

function aufbau(apiAntwort) {
  const el = {}; const posts = []; const meld = { sekListeMeldung: {} };
  let listeGeladen = 0; let detail = 0;
  const document = { getElementById: (id) => el[id] || meld[id] || null };
  const knopf = (kurz) => {
    const zeile = { insertAdjacentHTML(pos, html) {
      assert.equal(pos, 'afterend');
      const v = (id) => (html.match(new RegExp(`id="${id}"[^>]*value="([^"]*)"`)) || html.match(new RegExp(`value="([^"]*)"[^>]*id="${id}"`)) || [])[1];
      el.sekWartenBox = { html, hidden: true, dataset: {}, remove() { delete el.sekWartenBox; } };
      el.sekWartenWorauf = { value: v('sekWartenWorauf') || '', focus() { this.fokus = true; } };
      el.sekWartenTermin = { value: (html.match(/id="sekWartenTermin"[^>]*value="([^"]*)"/) || [])[1] || '', focus() {} };
      el.sekWartenKalender = { checked: false }; el.sekWartenMeldung = {};
    } };
    return { dataset: { vorgang: kurz }, disabled: false, closest: () => ({ querySelector: () => zeile }) };
  };
  const f = new Function('document', 'apiFetch', 'sekSchreiben', 'sekListe', 'sekDetail', 'sekWeiterNachAktion', 'sekHeute', 'sekDatum', 'esc', 'netzFehlerText',
    [fn('function sekWartenVorschlag'), fn('function sekWartenBox'), fn('function sekWartenOeffnen'), fn('async function sekWartenSetzen'), fn('async function sekWartenKarte')].join('\n')
    + '\nreturn { sekWartenKarte, sekWartenSetzen };')(
    document, async () => apiAntwort, async (url, body) => { posts.push({ url, body }); return { ok: true }; },
    async () => { listeGeladen++; }, async () => { detail++; }, async () => { throw new Error('nicht auf der Karte'); },
    () => '2026-12-29', sekDatum, esc, (e) => e.message);
  return { el, posts, meld, knopf, ...f, get listeGeladen() { return listeGeladen; }, get detail() { return detail; } };
}

test('Klick auf der Karte: Kasten an der Karte, vorbelegt aus der Lastschrift; Setzen lädt die Liste neu', async () => {
  const t = aufbau({ vorgang: { kurz: 'Privat-ZischFrisch', status: 'offen', zahlungsplan: { art: 'lastschrift', empfaenger: 'Zisch-Frisch', faellig: '2027-01-05' } }, wartegrund: null });
  await t.sekWartenKarte(t.knopf('Privat-ZischFrisch'));
  assert.equal(t.detail, 0, 'kein Sprung auf die Detailseite');
  assert.equal(t.el.sekWartenBox.hidden, false);
  assert.equal(t.el.sekWartenBox.dataset.karte, 'Privat-ZischFrisch');
  assert.equal(t.el.sekWartenWorauf.value, 'Lastschrift Zisch-Frisch');
  assert.equal(t.el.sekWartenTermin.value, '2027-01-05');
  await t.sekWartenSetzen('Privat-ZischFrisch');
  assert.deepEqual(t.posts, [{ url: '/api/sekretariat/vorgaenge/Privat-ZischFrisch/ereignis', body: { art: 'wartet', text: 'Lastschrift Zisch-Frisch', datum: '2027-01-05' } }]);
  assert.equal(t.listeGeladen, 1);
  assert.match(t.meld.sekListeMeldung.textContent, /Privat-ZischFrisch wartet: Lastschrift Zisch-Frisch bis 05\.01\.2027/);
});

test('zweiter Klick auf denselben Knopf schließt den Kasten; ein anderer Vorgang ersetzt ihn', async () => {
  const t = aufbau({ vorgang: { kurz: 'A', status: 'offen' } });
  await t.sekWartenKarte(t.knopf('A'));
  assert.ok(t.el.sekWartenBox);
  await t.sekWartenKarte(t.knopf('A'));
  assert.equal(t.el.sekWartenBox, undefined);
  await t.sekWartenKarte(t.knopf('A'));
  await t.sekWartenKarte(t.knopf('B'));
  assert.equal(t.el.sekWartenBox.dataset.karte, 'B');
});
