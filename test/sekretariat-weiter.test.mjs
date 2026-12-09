// Owner 08.12.2026: Nach „Erledigt“, „Ruhen lassen“ und „Freigabe bestätigen“ springt die Detailansicht
// zum nächsten Vorgang — nur bei diesen drei Aktionen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const js = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public/js/sekretariat.js'), 'utf-8');

/** sekretariat.js in einer Sandbox; Liste A, B, C; nach dem Schreiben fehlt der bearbeitete Vorgang in der Liste. */
function sandbox() {
  const aufrufe = [];
  const meldung = { textContent: '' };
  let liste = ['A', 'B', 'C'];
  const ctx = vm.createContext({
    window: { scrollTo() {}, addEventListener() {}, location: { search: '' } },
    document: { getElementById: (id) => (id === 'sekKopfMeldung' || id === 'sekMeldung' ? meldung : null), querySelector: () => null, addEventListener() {} },
    URLSearchParams, console,
    apiFetch: async () => ({ vorgaenge: liste.map((k) => ({ kurz: k })) }),
    esc: (s) => String(s ?? ''),
  });
  vm.runInContext(js, ctx);
  ctx.sekSchreiben = async (url) => { aufrufe.push(['schreiben', url]); liste = liste.filter((k) => !url.includes(`/vorgaenge/${k}/`)); return { auftrag: 'X-1' }; };
  ctx.sekDetail = async (k) => { aufrufe.push(['detail', k]); };
  ctx.sekListe = async () => { aufrufe.push(['liste']); };
  vm.runInContext("SEK.daten = { vorgaenge: [{ kurz: 'A' }, { kurz: 'B' }, { kurz: 'C' }] }; SEK.ansicht = 'fuer-sie';", ctx);
  return { ctx, aufrufe, meldung };
}

for (const art of ['erledigt', 'ruhend']) {
  test(`„${art}“ in der Detailansicht → nächster Vorgang`, async () => {
    const { ctx, aufrufe, meldung } = sandbox();
    await ctx.sekEreignis('A', art);
    assert.deepEqual(aufrufe.at(-1), ['detail', 'B']);
    assert.match(meldung.textContent, /weiter mit dem nächsten Vorgang/);
  });
}

test('Freigabe bestätigen → nächster Vorgang', async () => {
  const { ctx, aufrufe } = sandbox();
  vm.runInContext("SEK.vorschau = { kurz: 'B', schritt: 3, body: {}, token: 't' };", ctx);
  await ctx.sekFreigabeJetzt({ disabled: false });
  assert.deepEqual(aufrufe.at(-1), ['detail', 'C']);
});

test('letzter Vorgang → zurück zur Liste', async () => {
  const { ctx, aufrufe, meldung } = sandbox();
  await ctx.sekEreignis('C', 'erledigt');
  assert.deepEqual(aufrufe.at(-1), ['liste']);
  assert.match(meldung.textContent, /letzte Vorgang/);
});

test('Wiedervorlage und Wieder öffnen bleiben beim Vorgang', async () => {
  const { ctx, aufrufe } = sandbox();
  await ctx.sekEreignis('A', 'aufwecken');
  assert.deepEqual(aufrufe.at(-1), ['detail', 'A']);
});

// Owner 09.12.2026 (Starlink abc-raum): Karte zeigt die Kurzfassung, nicht den ausführlichen Schritt.
test('Karte mit Kurzfassung: eine Zeile, keine Nummern aus dem nächsten Schritt', () => {
  const { ctx } = sandbox();
  ctx.z = { kurz: 'ABC-Starlink', kennung: 'v-1', titel: 'abc-raum Starlink', vorschlag: 'a', status: 'offen',
    naechsterSchritt: 'Beleg INV-DF-DEU-5511205 ablegen; Buchungsvorschlag: abc-raum, 50,00 € brutto (42,02 € netto), Konto ACC-3761941',
    kurzfassung: 'Beleg buchen: abc-raum, Internet (Starlink), 50,00 € brutto', schritt: { id: 7, art: 'freigabe', status: 'offen' }, bezuege: [] };
  const html = vm.runInContext('sekKarte(z)', ctx);
  assert.match(html, /Beleg buchen: abc-raum, Internet \(Starlink\), 50,00 € brutto/);
  assert.doesNotMatch(html, /ACC-3761941|INV-DF|42,02/);
  assert.match(html, /Freigeben/);
});
