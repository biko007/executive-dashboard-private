// Stand im Kopf, Selbstaktualisierung und Titel (Owner 07.12.2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/auffrischen.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
// Ohne document startet nichts; nur die reinen Funktionen werden geladen.
const { auffrischenFaellig, standText, seiteNeuLadenFaellig } = new Function(js + '\nreturn { auffrischenFaellig, standText, seiteNeuLadenFaellig };')();
const MIN = 60_000;
const basis = { jetzt: 100 * MIN, geladenMs: 95 * MIN, neuesteInfoMs: 80 * MIN, letzteAktivitaetMs: 90 * MIN, sichtbar: true, dialogOffen: false, eingabeFokus: false };

test('lädt neu bei neuer Information oder nach 10 min — nur in Ruhe', () => {
  assert.equal(auffrischenFaellig(basis), false);                              // nichts Neues, Abruf 5 min alt
  assert.equal(auffrischenFaellig({ ...basis, neuesteInfoMs: 97 * MIN }), true); // neue Info nach dem Abruf
  assert.equal(auffrischenFaellig({ ...basis, geladenMs: 85 * MIN }), true);     // Abruf 15 min alt
});
test('nie bei offenem Dialog, Eingabefokus, verdeckter Seite oder Tätigkeit', () => {
  const neu = { ...basis, neuesteInfoMs: 97 * MIN };
  assert.equal(auffrischenFaellig({ ...neu, dialogOffen: true }), false);
  assert.equal(auffrischenFaellig({ ...neu, eingabeFokus: true }), false);
  assert.equal(auffrischenFaellig({ ...neu, sichtbar: false }), false);
  assert.equal(auffrischenFaellig({ ...neu, letzteAktivitaetMs: 98 * MIN }), false);
  assert.equal(auffrischenFaellig({ ...neu, geladenMs: null }), false);
});
test('Kopftext: heute nur Uhrzeit, sonst mit Datum (Europe/Berlin)', () => {
  const jetzt = Date.parse('2026-12-07T22:00:00Z');
  assert.equal(standText('2026-12-07T21:04:00Z', jetzt), 'Neues zuletzt 22:04');
  assert.equal(standText('2026-12-06T16:17:00Z', jetzt), 'Neues zuletzt 06.12. 17:17');
  assert.equal(standText(null, jetzt), '');
});
test('Kopf zeigt nur /api/stand; kein Bereich schreibt mehr den Seitenabruf hinein', () => {
  assert.match(html, /id="kopfStand"/);
  assert.doesNotMatch(html, /id="lastUpdate"/);
  for (const f of ['familie', 'pe', 'sekretariat', 'system', 'snow']) {
    const q = fs.readFileSync(new URL(`../public/js/${f}.js`, import.meta.url), 'utf8');
    assert.doesNotMatch(q, /lastUpdate|kopfStand/, f);
  }
  assert.match(server, /app\.get\('\/api\/stand', requireSession/);
  assert.match(server, /max\(imported_at\) FROM banking_transactions/);
  assert.match(server, /FROM conversation_log/);
});
test('eingebunden; Titel „Schaltzentrale JB & Agent Hans Dampf“', () => {
  assert.match(html, /<script defer src="\/dashboard\/js\/auffrischen\.js"><\/script>/);
  assert.match(html, /<title>Schaltzentrale JB &amp; Agent Hans Dampf<\/title>/);
  assert.match(html, /class="kopf-lang">Schaltzentrale JB &amp; Agent Hans Dampf</);
});

test('Auswahlmenüs: einheitliche Schrift, Größe und Pfeil (Owner 07.12.2026)', () => {
  const css = fs.readFileSync(new URL('../public/css/design.css', import.meta.url), 'utf8');
  assert.match(css, /\nselect \{[\s\S]*?font: 500 var\(--fs-15\)\/1\.4 var\(--font\)/);
  assert.match(css, /select\.select, select\.form-select, select\.form-input, select\.filter-select, \.modal select \{[\s\S]*?font: 500 var\(--fs-15\)/);
  assert.doesNotMatch(html, /\.doc-toolbar select \{[^}]*font-size: 13px/);
});

test('neuer Programmstand: ganze Seite neu laden, nur in Ruhe (Owner 09.12.2026)', () => {
  assert.equal(seiteNeuLadenFaellig(basis, 'A', 'A'), false);                                  // gleicher Stand
  assert.equal(seiteNeuLadenFaellig(basis, 'A', 'B'), true);                                   // neu, 10 min ruhig
  assert.equal(seiteNeuLadenFaellig({ ...basis, letzteAktivitaetMs: 98 * MIN }, 'A', 'B'), false);
  assert.equal(seiteNeuLadenFaellig({ ...basis, dialogOffen: true }, 'A', 'B'), false);
  assert.equal(seiteNeuLadenFaellig({ ...basis, eingabeFokus: true }, 'A', 'B'), false);
  assert.equal(seiteNeuLadenFaellig(basis, null, 'B'), false);
  assert.match(server, /oberflaeche: OBERFLAECHE_STAND/);
});
