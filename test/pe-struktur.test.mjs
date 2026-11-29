import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pruefeStruktur, mermaidAusStruktur, tabelleAusStruktur, mermaidText } from '../pe-struktur.mjs';

const hier = path.dirname(fileURLToPath(import.meta.url));
/* Fixture = die freigegebene Struktur vom 29.11.2026 (Kopie der Ablage). */
const struktur = JSON.parse(fs.readFileSync(path.join(hier, 'fixtures', 'beteiligungsstruktur.json'), 'utf8'));

test('freigegebene Struktur ist gültig', () => {
  assert.deepEqual(pruefeStruktur(struktur), { ok: true, fehler: [] });
});

test('altes Listenformat und kaputte Verweise werden erkannt', () => {
  assert.equal(pruefeStruktur([]).ok, false);
  assert.equal(pruefeStruktur(null).ok, false);
  const kaputt = structuredClone(struktur);
  kaputt.beteiligungen.push({ id: 'x', von: 'gibtsnicht', an: 'bikolino', status: 'aktiv', quote_text: '1 %' });
  const r = pruefeStruktur(kaputt);
  assert.equal(r.ok, false);
  assert.match(r.fehler.join(' '), /unbekannter Halter „gibtsnicht“/);
  const gleich = structuredClone(struktur);
  gleich.mandanten.push({ id: 'bs_baukult', name: 'Doppel', typ: 'gesellschaft' });
  assert.match(pruefeStruktur(gleich).fehler.join(' '), /ergeben denselben Knoten/);
});

test('Organigramm: Owner → Holding → Töchter, B&S gestrichelt, Forderung 700.000 €', () => {
  const m = mermaidAusStruktur(struktur);
  assert.match(m, /^flowchart TB/);
  assert.match(m, /n_owner -->\|"100 % \(25\.000 €\)"\| n_saengerheim/);
  assert.match(m, /n_saengerheim -->\|"100 % \(Anteil Nr\. 1, 25\.000 €\)"\| n_bikolino/);
  assert.match(m, /n_saengerheim -->\|"100 %"\| n_laperla/);
  /* TobaGrown: B und A in einer Kante */
  assert.match(m, /n_saengerheim -->\|"B: 51,3 % \(lt\. Owner; Vertrag 50 %, letzte Ausgabe nicht voll gezeichnet\) \/ A: 50 %"\| n_tobagrown/);
  assert.match(m, /n_jl -->\|"A: 50 %"\| n_tobagrown/);
  assert.match(m, /n_saengerheim -\.->\|"ehemals 50 % bis 14\.02\.2023"\| n_bs_baukult/);
  assert.match(m, /n_saengerheim -\.->\|"Darlehen offen 700\.000 €"\| n_ms/);
  /* ausdrücklich nicht im Bild (Owner 29.11.2026, Frage 6) */
  assert.doesNotMatch(m, /Bronnen|Heuberg/);
});

test('Beschriftungen können das Mermaid-Format nicht aufbrechen', () => {
  assert.equal(mermaidText('a "b" <c>\nd & e'), 'a #quot;b#quot; c d #amp; e');
});

test('Tabelle je Gesellschaft mit Gesellschaftern und Quote', () => {
  const t = tabelleAusStruktur(struktur);
  assert.deepEqual(t.map((g) => g.id), ['saengerheim', 'bikolino', 'laperla', 'tobagrown', 'bs-baukult']);
  const toba = t.find((g) => g.id === 'tobagrown');
  assert.equal(toba.gesellschafter.length, 3);
  assert.equal(t.find((g) => g.id === 'saengerheim').gesellschafter[0].name, 'Jürgen Bickel');
  assert.equal(t.find((g) => g.id === 'bs-baukult').status, 'ehemalig');
});
