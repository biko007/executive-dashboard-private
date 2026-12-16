// Ruhende Vorgänge direkt als erledigt markieren (Owner 07.12.2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const js = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public/js/sekretariat.js'), 'utf-8');

// Owner 08.12.2026: zusätzlich bei „freigegeben“ (Kenntnis-Vorgang mit „Ergebnis prüfen“ blieb sonst oben in „Für Sie“).
test('Detail: „Erledigt“ auch bei ruhend/freigegeben, „Ruhen lassen“ bei offen/wartet/freigegeben', () => {
  assert.match(js, /\$\{sekDarf\(d, 'erledigt', offen \|\| \['ruhend', 'freigegeben'\]\.includes\(v\.status\)\) \? `<button class="btn sek-btn-umriss" data-sek-aktion="ereignis" data-art="erledigt"/);
  assert.match(js, /\$\{sekDarf\(d, 'ruhend', offen \|\| v\.status === 'freigegeben'\) \? `<button class="btn sek-btn-umriss" data-sek-aktion="ruhen-oeffnen" data-art="ruhend"/);
});

test('Liste: Knopf „Erledigt“ auch für ruhende Vorgänge, nicht für erledigte', () => {
  assert.match(js, /sekDarf\(z, 'erledigt', \['offen', 'wartet', 'ruhend', 'freigegeben'\]\.includes\(z\.status\)\) \? `<button class="btn sek-btn-umriss" data-sek-aktion="liste-erledigt"/);
  assert.doesNotMatch(js, /'erledigt'\]\.includes\(z\.status\)\)? \? `<button class="btn[^"]*" data-sek-aktion="liste-erledigt"/);
});

test('Akte zeigt Belege mit Öffnen-Knopf; wieder geöffneter Vorgang zeigt den Vermerk nur als früheren', () => {
  assert.match(js, /function sekAkteBelege\(belege\)/);
  assert.match(js, /\$\{sekAkteBelege\(e\.belege\)\}/);
  assert.match(js, /if \(v\.status !== 'erledigt'\) \{\n\s+const w = v\.wiedereroeffnet;/);
  assert.match(js, /Früherer Abschlussvermerk/);
});

test('Belegautomatik: Beleg-Karte im Detail, Rückgängig-Knopf und Liste „Automatisch gebucht“', () => {
  assert.match(js, /\$\{sekBuchungKarte\(v\)\}/);
  assert.match(js, /data-sek-aktion="buchung-rueckgaengig"/);
  assert.match(js, /\/api\/sekretariat\/buchungen\/\$\{id\}\/rueckgaengig/);
  assert.match(js, /\['automatik', 'Automatisch gebucht'\]/);   // Sekretariat v1: eigener Unterreiter
  assert.match(js, /\/api\/sekretariat\/buchungen-auto/);
  assert.match(js, /confirm\(`Automatische Buchung/);   // Zurücknehmen nur nach Rückfrage
});

test('KI-Kostenart sichtbar: Liste „Automatisch gebucht“ und NK-Vorschau', () => {
  assert.match(js, /b\.herkunft === 'pruefen'/);
  assert.match(js, /Kostenart prüfen/);
  const nk = fs.readFileSync(new URL('../public/js/assets-abrechnung.js', import.meta.url), 'utf8');
  assert.match(nk, /b\.herkunft === 'pruefen'/);
  assert.match(nk, /\(Kostenart KI\)/);
});

test('Detail: Statusknöpfe im Kopf (sek-d-status) vor dem Ende der Kopfkarte, nicht in der Notizzeile (Owner 08.12.2026)', () => {
  const kopf = js.indexOf('<div class="sek-d-status">');
  const ende = js.indexOf('</article>', kopf);
  const notiz = js.indexOf('<div class="sek-notizzeile">');
  assert.ok(kopf > 0 && kopf < ende && ende < notiz);
  assert.ok(js.slice(kopf, ende).includes('data-art="erledigt"'));
  assert.ok(!js.slice(notiz, notiz + 1200).includes('data-art="erledigt"'));
});
