// Fristen (Owner 11.12.2026 10:42): Kalender nur per Häkchen, Anzeige „Frist & Erinnerungen“, Wiedervorlage/Ruhen klar getrennt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const fn = (name) => { const a = js.indexOf(name); return js.slice(a, js.indexOf('\n}\n', a) + 2); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sekDatum = new Function(fn('function sekDatum') + '\nreturn sekDatum;')();
const fristInfo = new Function('esc', 'sekDatum', fn('function sekFristZeile') + '\n' + fn('function sekFristInfo') + '\nreturn sekFristInfo;')(esc, sekDatum);

const beispiel = { fristen: [], ruhen: null, akte: { datum: '2027-02-01', hinweis: 'Frist laut Akte, noch nicht angelegt.',
  beiFreigabe: { datum: '2027-02-01', was: 'Frist', wo: 'im Vorgang (bikosoc); kein Kalendereintrag', danach: 'Danach überfällig.',
    erinnerungen: [{ datum: '2027-01-18', was: 'Vorwarnung einmal im Morgenbriefing (Telegram), 14 Tage vorher', vorbei: false },
      { datum: '2027-01-30', was: '„⚡ Jetzt handeln“ ab 2 Tagen vorher', vorbei: false }] } } };

test('Freigabefenster (v-835d99df): Fristdatum, Ort, Erinnerungen mit Datum, danach', () => {
  const h = fristInfo(beispiel, true);
  assert.match(h, /Frist &amp; Erinnerungen|Frist & Erinnerungen/);
  assert.match(h, /noch nicht angelegt/);
  assert.match(h, /<b>01\.02\.2027<\/b> – Frist/);
  assert.match(h, /Angelegt im Vorgang \(bikosoc\); kein Kalendereintrag/);
  assert.match(h, /18\.01\.2027: Vorwarnung einmal im Morgenbriefing/);
  assert.match(h, /30\.01\.2027: „⚡ Jetzt handeln“/);
  assert.match(h, /Danach überfällig/);
  /* Am Vorgang selbst ohne „Nach der Freigabe“-Vorschau */
  assert.doesNotMatch(fristInfo(beispiel, false), /Nach der Freigabe/);
  assert.equal(fristInfo({ fristen: [], akte: null, ruhen: null }, false), '');
});

test('Häkchen im Freigabefenster: holt neue Vorschau mit { kalender: true }, Standard aus', () => {
  const start = fn('async function sekFreigabeStart');
  assert.match(start, /opt && opt\.kalender \? \{ kalender: true \} : \{\}/);
  assert.match(start, /p\.kalenderMoeglich \?/);
  assert.match(start, /id="sekKalenderFreigabe"[^>]*\$\{p\.kalender \? ' checked' : ''\}/);
  assert.match(js, /ev\.target\.id === 'sekKalenderFreigabe'\) \{\n\s+sekFreigabeStart\(ev\.target\.dataset\.vorgang, Number\(ev\.target\.dataset\.schritt\), \{ kalender: ev\.target\.checked \}\);/);
});

test('Wiedervorlage/Ruhen/Wartet: Häkchen geht nur bei diesen Arten mit', () => {
  const e = fn('async function sekEreignis');
  assert.match(e, /\(art === 'wiedervorlage' \|\| art === 'ruhend' \|\| art === 'wartet'\) && !!\(document\.getElementById\('sekKalender'\)/);
  assert.match(e, /\.\.\.\(kalender \? \{ kalender: true \} : \{\}\)/);
  assert.match(js, /<input type="checkbox" id="sekKalender"> auch im M365-Kalender/);
  /* Hilfetext gekürzt (Owner 21.12.2026): „Ruhen lassen“ erklärt der gemeinsame Knopfhinweis am Ende desselben Absatzes. */
  assert.match(js, /<b>Ruhen lassen:<\/b> aus „Für Sie“ nehmen/);
  assert.match(js, /<b>Kalender<\/b> nur mit Häkchen\.\s*\$\{SEK_KNOPF_HINWEIS\}<\/p>/);
});

// „wartet“ mit Termin (Owner 11.12.2026 10:49): eigene Liste, Knopf „Wartet…“, Anzeige worauf/Termin.
test('Wartet: eigene Liste nach „In Arbeit“, Deeplink, Knopf und Pflichtangaben', () => {
  assert.match(js, /\['in-arbeit', 'In Arbeit'\], \['wartet', 'Wartet'\]/);
  assert.match(fn('function sekBereichAusAdresse'), /SEK_ANSICHTEN\.some\(\(\[id\]\) => id === liste\)\) SEK\.ansicht = liste/);
  assert.match(js, /data-art="wartet"[^>]*>Wartet…<\/button>/);   // seit 14.12.: öffnet den eigenen Kasten (sekretariat-wartet-knopf.test.mjs)
  const e = fn('async function sekEreignis');
  assert.match(e, /art === 'wartet' && \(text\.trim\(\)\.length < 5 \|\| !datum\)/);
  assert.match(fn('function sekKarte(z)'), /⏳ Wartet auf \$\{esc\(z\.warten\.worauf\)\} – Termin \$\{esc\(sekDatum\(z\.warten\.termin\)\)\}/);
  assert.match(fristInfo({ fristen: [], akte: null, ruhen: null, warten: 'Wartet auf „Tesla“ – Termin 22.12.2026.' }, false), /Wartet auf „Tesla“/);
});
