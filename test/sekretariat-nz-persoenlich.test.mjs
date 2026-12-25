// Owner 19.12.2026 06:27: „Und bei dem oberen greetingseintrag kann man nicht mal eine rückmeldung geben“ —
// Teil der Freigabe 17.12.2026 23:27 „Nicht zugeordnet mit Knöpfen (…), direkt und mit Lernschleife“.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const funktion = (name) => { const a = js.indexOf(`function ${name}`); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

test('fünf Knöpfe je Eintrag, darunter „Persönlich“', () => {
  const sekNzKnoepfe = new Function('esc', funktion('sekNzKnoepfe') + '\nreturn sekNzKnoepfe;')(esc);
  const h = sekNzKnoepfe({ element: 'm-43b537b1', art: 'gesendet' });
  for (const a of ['nz-vorgang', 'nz-neu', 'nz-unwichtig', 'nz-persoenlich', 'nz-spaeter']) assert.match(h, new RegExp(`data-sek-aktion="${a}" data-element="m-43b537b1"`));
  assert.match(h, />Persönlich</);
});

test('gesendete Einträge bekommen die Knöpfe', () => {
  const block = new Function('esc', 'SEK', 'SEK_NZ_ART', 'sekDatum', 'sekNzErgebnisEinmal', 'sekNzKnoepfe',
    funktion('sekNichtZugeordnetBlock') + '\nreturn sekNichtZugeordnetBlock;');
  const knoepfe = new Function('esc', funktion('sekNzKnoepfe') + '\nreturn sekNzKnoepfe;')(esc);
  const h = block(esc, {}, { gesendet: '📤 gesendet' }, (x) => x, () => '', knoepfe)({ eintraege: [
    { art: 'gesendet', element: 'm-43b537b1', zeit: '2026-12-18T09:00:00Z', titel: 'Re: Greetings', wo: 'Yahoo an freund@example.org', grund: 'gesendete Mail ohne erkennbaren Vorgang' }] });
  assert.match(h, /data-sek-aktion="nz-persoenlich" data-element="m-43b537b1"/);
  assert.match(h, /data-sek-aktion="nz-vorgang" data-element="m-43b537b1"/);
  /* seit 25.12.2026 mit Mail-Vorschau (dieselbe Ansicht wie im Vorgang) */
  assert.match(h, /data-sek-aktion="original" data-element="m-43b537b1" data-typ="mail" data-ziel="sekNz-m-43b537b1">Mail öffnen</);
});

test('„Persönlich“ sendet art persoenlich an den Core-Weg; Ergebnis nennt den privaten Kontakt', () => {
  assert.match(js, /a === 'nz-persoenlich-ok'\) sekNzEntscheiden\(el, \{ art: 'persoenlich'/);
  assert.match(funktion('sekNzOeffnen'), /art === 'persoenlich'/);
  assert.match(funktion('sekNzEntscheiden'), /r\.art === 'persoenlich' \? `Persönlich – still abgelegt/);
  assert.match(funktion('sekNzEntschiedenZeigen'), /x\.art === 'persoenlich'/);
});
