// Owner-Freigabe 17.12.2026 23:27: „Nicht zugeordnet mit Knöpfen (zu Vorgang, neuer Vorgang, unwichtig, später), direkt und mit Lernschleife“.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const funktion = (name) => { const a = js.indexOf(`function ${name}`); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

test('jeder Eintrag bekommt die vier Knöpfe mit seinem Element', () => {
  const sekNzKnoepfe = new Function('esc', funktion('sekNzKnoepfe') + '\nreturn sekNzKnoepfe;')(esc);
  const h = sekNzKnoepfe({ element: 'm-1234abcd' });
  for (const a of ['nz-vorgang', 'nz-neu', 'nz-unwichtig', 'nz-spaeter']) assert.match(h, new RegExp(`data-sek-aktion="${a}" data-element="m-1234abcd"`));
  assert.match(h, /id="sekNzP-m-1234abcd"/);
  assert.match(h, />Zu Vorgang …</); assert.match(h, />Neuer Vorgang</); assert.match(h, />Unwichtig</); assert.match(h, />Später</);
});

test('Element-Kennung wird maskiert (keine Einschleusung über Titel/Kennung)', () => {
  const sekNzKnoepfe = new Function('esc', funktion('sekNzKnoepfe') + '\nreturn sekNzKnoepfe;')(esc);
  assert.doesNotMatch(sekNzKnoepfe({ element: '"><script>' }), /<script>/);
});

test('Liste hängt die Knöpfe an jeden Eintrag; seit 25.12.2026 hat jede Mail, auch die gesendete, „Mail öffnen“', () => {
  assert.match(funktion('sekNichtZugeordnetBlock'), /\}\)\(\)\}\$\{sekNzKnoepfe\(x\)\}<\/td>/);
  assert.match(funktion('sekNichtZugeordnetBlock'), /x\.art === 'gesendet';/);
});

test('Spam-Kasten steht ganz unten im Reiter, unter Liste und Erklärung (Owner 25.12.2026)', () => {
  const l = funktion('sekListe');
  const pos = (t) => l.indexOf(t);
  assert.ok(pos('${sekNichtZugeordnetBlock(nz)}') < pos('${sekStichprobeBlock(sp)}'));
  assert.ok(pos('<div id="sekListe">') < pos('${sekSpamBlock(spam)}'));
  assert.ok(pos('SEK_KNOPF_HINWEIS') < pos('${sekSpamBlock(spam)}'));
  assert.equal(l.split('sekSpamBlock(').length - 1, 1);
});

test('fehlende Mail: verständliche Meldung statt Fehlercode', () => {
  assert.match(js, /NICHT_GEFUNDEN: 'Diese Mail ist im Postfach nicht mehr vorhanden/);
  assert.match(funktion('sekOriginal'), /e\.verstaendlich/);
  assert.match(funktion('sekOriginalHolen'), /SEK_ORIGINAL_FEHLER\[j\.code\]/);
});

test('alle Klicks gehen an den Core-Weg /entscheiden bzw. /zuruecknehmen (kein Inbox-Auftrag)', () => {
  for (const a of ['nz-zuordnen', 'nz-neu-ok', 'nz-unwichtig-ok', 'nz-spaeter-ok', 'nz-zurueck', 'nz-entschieden']) assert.match(js, new RegExp(`a === '${a}'`));
  assert.match(funktion('sekNzEntscheiden'), /\/api\/sekretariat\/nicht-zugeordnet\/\$\{encodeURIComponent\(element\)\}\/entscheiden/);
  assert.match(funktion('sekNzZuruecknehmen'), /\/zuruecknehmen/);
  assert.doesNotMatch(funktion('sekNzEntscheiden'), /hans-dampf|inbox/i);
});

test('Entscheidungstexte: Ergebnis wird genau einmal gezeigt', () => {
  const SEK = { nzErgebnis: 'Zugeordnet zu X.' };
  const f = new Function('SEK', 'esc', funktion('sekNzErgebnisEinmal') + '\nreturn sekNzErgebnisEinmal;')(SEK, esc);
  assert.match(f(), /Zugeordnet zu X\./);
  assert.equal(f(), '');
});
