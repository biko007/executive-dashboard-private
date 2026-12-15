// Reiter „Liquidität“ (Owner 13.12.2026): fällige und in Kürze fällige Zahlungen, sortierbar und je Konto gruppiert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/liquiditaet.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f = new Function('esc', js + '\nreturn { liqZeilen, liqTabelle, LIQ_TAGE, liqKontoName };')(esc);

const zeile = (vorgang, faellig, betrag, konto, extra = {}) => ({ vorgang, kurz: vorgang, titel: vorgang, objekt: 'MG24', art: 'ueberweisen', betrag, empfaenger: 'E ' + vorgang,
  faellig, ueberfaellig: !!faellig && faellig < '2026-12-13', konto, zweck: null, frage: null, ...extra });
const d = {
  stand: '2026-12-13',
  ueberweisen: [zeile('a', '2026-12-08', 274.81, null), zeile('b', '2026-12-16', 531.63, '9268', { kontoVermutet: true }), zeile('c', '2027-02-01', 100, '9268')],
  abbuchung: [zeile('d', '2026-12-17', 85.45, '0028', { art: 'lastschrift' })],
  unklar: [zeile('e', '2026-12-20', 1251, null, { unklar: true, frage: 'Verein oder privat?' }), zeile('f', null, null, null, { art: 'erstattung' })],
  eingang: [], konten: [{ konto: '…9268', name: 'Mietkonto', summe: 631.63, saldo: 500, stand: '2026-12-10' }],
};

test('Zeitraum „kurz“: fällig + 14 Tage; unklare Überweisungen nur mit Betrag; „alle“ zeigt auch spätere', () => {
  assert.equal(f.LIQ_TAGE, 14);
  assert.deepEqual(f.liqZeilen(d, 'kurz', 14).map((z) => z.vorgang).sort(), ['a', 'b', 'd', 'e']);
  assert.deepEqual(f.liqZeilen(d, 'alle', 14).map((z) => z.vorgang).sort(), ['a', 'b', 'c', 'd', 'e']);
});

test('gruppiert: Kopf je Konto mit Summe, Kontostand und Warnung; „Konto offen“ zuletzt; vermutet markiert', () => {
  const h = f.liqTabelle(f.liqZeilen(d, 'kurz', 14), { sort: 'faellig', ab: true, gruppiert: true }, d.konten);
  const i0028 = h.indexOf('…0028'), i9268 = h.indexOf('<b>Mietkonto'), offen = h.indexOf('Konto offen');
  assert.ok(i0028 > 0 && i9268 > i0028 && offen > i9268, 'Reihenfolge der Gruppen');
  assert.match(h, /<b>Mietkonto<\/b> · 1 Zahlung · <b>531,63 €<\/b> · Kontostand 500,00 € \(10\.12\.2026\) · <span class="sek-spaet">⚠️ reicht nicht<\/span>/);
  assert.match(h, /<td>Mietkonto <span class="wiki-meta">vermutet<\/span>/);
  assert.match(h, /⚠ unklar: Verein oder privat\?/);
  assert.match(h, /href="\/dashboard\/\?tab=sekretariat&amp;vorgang=a"/);
});

test('ungruppiert sortiert nach Betrag absteigend; Spaltenköpfe sind Sortierknöpfe', () => {
  const h = f.liqTabelle(f.liqZeilen(d, 'kurz', 14), { sort: 'betrag', ab: false, gruppiert: false }, d.konten);
  const pos = ['1.251,00', '531,63', '274,81', '85,45'].map((b) => h.indexOf(b + ' €'));
  assert.deepEqual([...pos].sort((x, y) => x - y), pos);
  for (const k of ['faellig', 'konto', 'empfaenger', 'objekt', 'art', 'betrag']) assert.match(h, new RegExp(`data-liq-sort="${k}"`));
  assert.match(h, /Betrag ▼/);
});

test('Reiter verdrahtet, nur lesend (kein Schreibaufruf)', () => {
  assert.match(html, /\{ id: 'liquiditaet', label: 'Liquidität'/);
  assert.match(html, /liquiditaet: loadLiquiditaet/);
  assert.match(html, /<script defer src="\/dashboard\/js\/liquiditaet\.js"><\/script>/);
  assert.match(js, /apiFetch\('\/api\/sekretariat\/zahlungen'\)/);
  assert.doesNotMatch(js, /sekSchreiben|method:\s*'POST'|fetch\([^)]*POST/);
});

test('Kontoname statt „…Endziffern“ (Owner 15.12.2026): Kopf voller Name, Spalte kurz, ohne Namen „…0028“', () => {
  const konten = [{ konto: '…9268', name: 'KSK · JB · Miete & Privat · 9268', summe: 0, saldo: null, stand: null }];
  assert.equal(f.liqKontoName('9268', konten, false), 'KSK · JB · Miete & Privat · 9268');
  assert.equal(f.liqKontoName('9268', konten, true), 'Miete & Privat · 9268');
  assert.equal(f.liqKontoName('0028', konten, true), '…0028');
  const h = f.liqTabelle(f.liqZeilen({ ...d, konten }, 'kurz', 14), { sort: 'faellig', ab: true, gruppiert: true }, konten);
  assert.match(h, /<b>KSK · JB · Miete &amp; Privat · 9268<\/b>/);
  assert.ok(!h.includes('…9268'), 'keine doppelte Endziffer');
  assert.match(h, /<td>Miete &amp; Privat · 9268 <span class="wiki-meta">vermutet<\/span>/);
});

test('Bankzeilen (Owner 15.12.2026): wiederkehrend und Kartenabrechnung ohne Vorgang, Frist-Kennzeichen', () => {
  const bank = [
    { vorgang: '', kurz: null, titel: 'wiederkehrend', objekt: null, art: 'lastschrift', betrag: 1762.97, empfaenger: 'AOK Baden-Wuerttemberg', faellig: '2026-12-26', ueberfaellig: false, konto: '4305', zweck: 'wiederkehrend, 4 Monate', frage: null, ausBank: 'wiederkehrend' },
    { vorgang: '', kurz: null, titel: 'Kartenabrechnung', objekt: null, art: 'karte', betrag: 8667.87, empfaenger: 'Kartenabrechnung Visa', faellig: '2027-01-04', ueberfaellig: false, konto: '0001', zweck: 'ca.', frage: null, ausBank: 'karte' },
  ];
  const dd = { ...d, wiederkehrend: bank, abbuchung: [zeile('d', '2026-12-17', 85.45, '0028', { art: 'lastschrift', faelligAusFrist: true })] };
  assert.deepEqual(f.liqZeilen(dd, 'kurz', 14).map((z) => z.empfaenger).filter((e) => !e.startsWith('E ')), ['AOK Baden-Wuerttemberg']);
  const h = f.liqTabelle(f.liqZeilen(dd, 'alle', 14), { sort: 'faellig', ab: true, gruppiert: false }, []);
  assert.match(h, /<td>wiederkehrend<\/td>/);
  assert.match(h, /<td>Kartenabrechnung<\/td>/);
  assert.match(h, /<span class="wiki-meta">aus Bank<\/span>/);
  assert.match(h, /17\.12\.2026 <span class="wiki-meta">Frist<\/span>/);
});
