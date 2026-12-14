// Übersicht Sekretariat (Owner 08.12.2026): Absender ausgeschrieben, Freigabe-Folge, Bezüge, kein Doppeltitel, Filterleiste.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/css/design.css', import.meta.url), 'utf8');
const hilfen = js.slice(js.indexOf('function sekAbsenderText'), js.indexOf('function sekDatum'));
const { sekAbsenderText, sekFreigabeFolge, sekFastGleich } = new Function(hilfen + '\nreturn { sekAbsenderText, sekFreigabeFolge, sekFastGleich };')();

test('Absender ausgeschrieben', () => {
  assert.equal(sekAbsenderText('A'), 'als Jürgen Bickel');
  assert.equal(sekAbsenderText('B'), 'als Hans Dampf (Agent)');
  assert.match(sekAbsenderText('B (Postfach fehlt)'), /Ihrem Postfach/);
  assert.doesNotMatch(js, /' · Absender ' \+ esc/);
});
test('Freigabe sagt, was passiert; cc kurz in Klammern', () => {
  assert.equal(sekFreigabeFolge('c', 'A'), 'Mailentwurf wird angelegt als Jürgen Bickel – senden Sie selbst');
  assert.equal(sekFreigabeFolge('a'), 'Beleg wird abgelegt und gebucht (cc)');
  assert.doesNotMatch(js, /Auftrag an cc freigeben \(Mailentwurf\)/);
});
test('Kurzbezeichnung und fast gleicher Titel nur einmal', () => {
  assert.equal(sekFastGleich('MG24-EWaermeG-Erfuellungsnachweis', 'MG24 EWärmeG-Erfüllungsnachweis'), true);
  assert.equal(sekFastGleich('L19-Kabel-Vodafone', 'Rechnung Kd-Nr. 402 897 201'), false);
});
test('Übersicht zeigt Objekt und Bezüge; Filterleiste rund wie die Pillen', () => {
  assert.match(js, /z\.bezuege \|\| \[\]/);
  assert.match(js, /class="filterleiste sek-filterfeld"/);
  assert.match(css, /\.filterleiste select, \.filterleiste input, \.filterleiste-feld \{[\s\S]*?border-radius: var\(--r-chip\)/);
});

test('Übersicht: „Ruhen lassen“ für offene/wartende Vorgänge (Owner 08.12.2026)', () => {
  assert.match(js, /data-sek-aktion="liste-ruhend"/);
  assert.match(js, /a === 'liste-ruhend'\) sekListeErledigt\(el, 'ruhend'\)/);
  /* Punkt 1 (Owner 10.12.2026): Ruhen aus der Übersicht fragt Bedingung und Wiedervorlage ab und schickt beide mit. */
  assert.match(js, /window\.prompt\(`\$\{kurz\} ruhen lassen – worauf wird gewartet\?/);
  assert.match(js, /\{ art, text, datum: datum \|\| undefined \}/);
});
test('„Ruhen lassen“/„Erledigt“ auch bei freigegeben (Kenntnis mit „Ergebnis prüfen“)', () => {
  assert.match(js, /sekDarf\(z, 'ruhend', \['offen', 'wartet', 'freigegeben'\]\.includes\(z\.status\)\) \? `<button class="btn sek-btn-umriss" data-sek-aktion="liste-ruhend"/);
  assert.match(js, /sekDarf\(z, 'erledigt', \['offen', 'wartet', 'ruhend', 'freigegeben'\]\.includes\(z\.status\)\) \? `<button class="btn sek-btn-umriss" data-sek-aktion="liste-erledigt"/);
});
test('Hinweis unter den Knöpfen; Notizfeld und Eingaben in Seitenschrift (Owner 08.12.2026)', () => {
  assert.match(js, /const SEK_KNOPF_HINWEIS = '<b>Ruhen lassen:<\/b>/);
  assert.match(js, /<textarea id="sekText" class="textarea"/);
  assert.match(css, /textarea, input:where\(\[type=text\], \[type=date\][^{]*\{[\s\S]*?font: 500 var\(--fs-15\)\/1\.4 var\(--font\)/);
});

test('Erklärung einmal je Seite, nicht je Karte; Ansichten mit 0 ausgeblendet (08.12.2026)', () => {
  assert.equal((js.match(/\$\{SEK_KNOPF_HINWEIS\}/g) || []).length, 2); // Listenende + Detailansicht (Sekretariat v1)
  assert.match(js, /SEK_ANSICHTEN\.filter\(\(\[id\]\) => id === aktuell \|\| \(zaehler\[id\] \?\? 0\) > 0\)/);
  assert.doesNotMatch(js, /senden tun Sie/);
});

test('Einzeiler „Zur Kenntnis“ hat „Ruhen lassen“ (Owner 08.12.2026)', () => {
  const f = js.slice(js.indexOf('function sekEinzeiler'), js.indexOf('function', js.indexOf('function sekEinzeiler') + 10));
  assert.match(f, /data-sek-aktion="liste-ruhend"/);
  assert.match(f, /data-sek-aktion="liste-erledigt"/);
});

test('Zahlungen: Bewegungen ohne Vorgang mit Zuordnen und „Ohne Vorgang“ (Punkt 2, Owner 10.12.2026)', () => {
  assert.match(js, /apiFetch\('\/api\/sekretariat\/bewegungen'\)/);
  assert.match(js, /data-sek-aktion="bew-vorgang"/);
  assert.match(js, /data-sek-aktion="bew-ohne"/);
  assert.match(js, /a === 'bew-ohne'\) sekBewegungZuordnen\(el, 'ohne'\)/);
  assert.match(js, /\/api\/sekretariat\/bewegungen\/\$\{id\}\/zuordnen/);
});

test('Zahlungen: Zahlungsquellen mit Status, abgedeckt bis und Anleitung (Punkt 3, Owner 10.12.2026)', () => {
  assert.match(js, /apiFetch\('\/api\/banking\/quellen'\)/);
  assert.match(js, /function sekQuellenBlock\(q\)/);
  assert.match(js, /faellig: '⏰ fällig'/);
  assert.match(js, /<summary>Anleitung<\/summary>/);
  assert.match(js, /\$\{sekQuellenBlock\(quellen\)\}/);
});

test('Freigabe: fehlende Pflichtdaten sichtbar, Knopf erst nach Bestätigung (Punkt 4, Owner 10.12.2026)', () => {
  assert.match(js, /function sekPflichtHinweis\(pflicht\)/);
  assert.match(js, /Pflichtdaten fehlen/);
  assert.match(js, /data-sek-aktion="freigeben-jetzt"\$\{sekPflichtFehlt\(p\.pflicht\) \? ' disabled' : ''\}/);
  assert.match(js, /ev\.target\.id !== 'sekPflichtOk'/);
  assert.match(js, /k\.disabled = !ev\.target\.checked/);
});
