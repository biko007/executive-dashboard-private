// Owner 21.12.2026 19:26: „ich speichere und es passiert nichts weiter“ und „manchmal springt das mitten in den
// nächsten Vorgang, anstatt immer auf den Anfang des Vorgangs“. Bestätigung oben, Hilfetext aktuell, Ansicht oben.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const funktion = (name) => { const a = js.indexOf(`function ${name}`); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

test('Bestätigung oben: Text mit Uhrzeit und Knopf „Nächster Vorgang →“ zum selben Vorgang', () => {
  const f = new Function('esc', funktion('sekAnweisungMeldung') + funktion('sekAnweisungBestaetigung') + '\nreturn sekAnweisungBestaetigung;')(esc);
  const h = f('Privat-Anschaffung-MacMini', { ok: true, auftrag: { uhrzeit: '19:22' } });
  assert.match(h, /✓ An cc übergeben 19:22 – Sie können weiterarbeiten/);
  assert.match(h, /data-sek-aktion="naechster" data-vorgang="Privat-Anschaffung-MacMini">Nächster Vorgang →<\/button>/);
  assert.match(f('X', { ok: true }), /kein Auftrag an cc/);
});

test('Detailseite hat den Platz für die Bestätigung direkt unter „Zur Liste“, vor dem Vorgangskopf', () => {
  const d = funktion('sekDetail');
  const zurueck = d.indexOf('id="sekKopfMeldung"'), platz = d.indexOf('id="sekKopfBestaetigung"'), kopf = d.indexOf('sek-detailkopf');
  assert.ok(zurueck > 0 && platz > zurueck && kopf > platz);
  assert.match(funktion('sekEreignis'), /sekKopfBestaetigung[\s\S]*sekAnweisungBestaetigung\(kurz, r\)/);
});

test('Hilfetext unter „Ihre Notiz“: kein „erst mit Freigeben“ mehr, sofortiger Auftrag, kurz', () => {
  const a = js.indexOf('<p class="sek-erklaerung"><b>Kommentar:</b>');
  const hilfe = js.slice(a, js.indexOf('</p>', a));
  assert.doesNotMatch(hilfe, /erst mit „Freigeben“/);
  assert.match(hilfe, /geht beim Speichern sofort als Auftrag an cc/);
  assert.ok(hilfe.replace(/<[^>]+>|\$\{[^}]+\}/g, '').length < 500, 'Hilfetext soll kurz bleiben');
});

test('Sprung: jedes Neuzeichnen des Vorgangs löst den Fokus und stellt die Ansicht nach oben (auch im Fehlerfall)', async () => {
  const d = funktion('sekDetail');
  assert.equal((d.match(/sekNachOben\(\)/g) || []).length, 2);
  assert.ok(d.lastIndexOf('sekNachOben()') > d.lastIndexOf('c.innerHTML ='), 'erst zeichnen, dann nach oben');
  const aufrufe = [];
  const feld = { blur() { aufrufe.push('blur'); } };
  const ctx = vm.createContext({
    document: { activeElement: feld, body: {} },
    window: { scrollTo: (x, y) => aufrufe.push(['scroll', x, y]) },
    requestAnimationFrame: (cb) => { aufrufe.push('raf'); cb(); },
  });
  vm.runInContext(funktion('sekNachOben'), ctx);
  ctx.sekNachOben();
  assert.deepEqual(aufrufe, ['blur', ['scroll', 0, 0], 'raf', ['scroll', 0, 0]]);
});

test('„Zur Liste“ steht ebenfalls oben', () => {
  assert.match(js, /a === 'zurueck'\) sekListe\(\)\.then\(sekNachOben\)/);
});
