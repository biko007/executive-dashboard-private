// Selbsttätige Aktualisierung und Titel (Owner 07.12.2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/auffrischen.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
// Ohne document startet nichts; nur die reine Entscheidung wird geladen.
const { auffrischenFaellig } = new Function(js + '\nreturn { auffrischenFaellig };')();
const MIN = 60_000;
const basis = { jetzt: 100 * MIN, standMs: 85 * MIN, letzteAktivitaetMs: 90 * MIN, sichtbar: true, dialogOffen: false, eingabeFokus: false };

test('lädt neu, wenn der Stand ≥ 10 min alt ist und 5 min Ruhe war', () => {
  assert.equal(auffrischenFaellig(basis), true);
});
test('nie bei offenem Dialog, Eingabefokus, verdeckter Seite oder Tätigkeit', () => {
  assert.equal(auffrischenFaellig({ ...basis, dialogOffen: true }), false);
  assert.equal(auffrischenFaellig({ ...basis, eingabeFokus: true }), false);
  assert.equal(auffrischenFaellig({ ...basis, sichtbar: false }), false);
  assert.equal(auffrischenFaellig({ ...basis, letzteAktivitaetMs: 98 * MIN }), false);
  assert.equal(auffrischenFaellig({ ...basis, standMs: 95 * MIN }), false);
  assert.equal(auffrischenFaellig({ ...basis, standMs: null }), false);
});
test('eingebunden; Titel „Schaltzentrale JB & Agent Hans Dampf“', () => {
  assert.match(html, /<script defer src="\/dashboard\/js\/auffrischen\.js"><\/script>/);
  assert.match(html, /<title>Schaltzentrale JB &amp; Agent Hans Dampf<\/title>/);
  assert.match(html, /class="kopf-lang">Schaltzentrale JB &amp; Agent Hans Dampf</);
  assert.doesNotMatch(html, /Executive Dashboard<\/(h1|h2|span|title)>/);
});
