// Sekretariat v1 (Owner-Auftrag 08.12.2026, Prototyp freigegeben): Gruppen, Frist, Kontext, Clamp, Erklärung, Deeplinks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/css/sekretariat.css', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
/* Reine Hilfen: Kopf der Datei bis zur ersten Netzfunktion, dazu die Akten-Abschnitte. */
const kopf = js.slice(js.indexOf('const SEK = {'), js.indexOf('/** Schreibende Anfrage'));
const akten = js.slice(js.indexOf('function sekAktenAbschnitte'), js.indexOf('async function sekAkten()'));
const lauf = js.slice(js.indexOf('function sekLaufStandText'), js.indexOf('async function sekLaufStandZeigen'));
const h = new Function(kopf + akten + lauf + `
  return { sekGruppe, sekTon, sekFristText, sekWarteText, sekTitel, sekKontext, sekBezugKurz, sekBuchungTeilen,
    sekSegmente, sekBereichAusAdresse, sekVerlaufQuelle, sekAktenAbschnitte, sekLaufStandText, sekHeute };`)();
const fn = (name) => { const a = js.indexOf(name); return js.slice(a, js.indexOf('\n}\n', a)); };

const ontrack = { kurz: 'Privat-Datenrettung-Ontrack', titel: 'privat Ontrack Datenrettung 6744094 Diagnose abgeschlossen', objekt: 'privat',
  status: 'freigegeben', vorschlag: 'c', vorschlagText: 'Antwortentwurf', absender: 'A', schritt: { id: 8, art: 'freigabe', status: 'pruefen' },
  bezuege: [{ art: 'thema', titel: 'Klaus Bickel (mein verstorbener Vater)' }], frist: '2026-12-07', fristAbgelaufen: null };
const burgwald = { vorschlag: 'f', status: 'freigegeben', schritt: { id: 11, art: 'freigabe', status: 'pruefen' } };
const helvetia = { vorschlag: 'c', status: 'offen', schritt: { id: 27, art: 'freigabe', status: 'offen' } };
const vohrer = { vorschlag: 'c', status: 'wartet', schritt: { id: 30, art: 'freigabe', status: 'pruefen' } };

test('Gruppen „Für Sie“: Art „nur zur Kenntnis“ schlägt Status; Freigabe; Rest = Ergebnis prüfen', () => {
  assert.equal(h.sekGruppe(burgwald), 'kenntnis');           // trägt zugleich „Ergebnis prüfen“ – die Art entscheidet
  assert.equal(h.sekGruppe(helvetia), 'freigabe');
  assert.equal(h.sekGruppe(ontrack), 'pruefen');
  assert.equal(h.sekGruppe(vohrer), 'pruefen');               // Antwort abwarten
  assert.equal(h.sekGruppe({ vorschlag: 'f', schritt: { art: 'freigabe', status: 'offen' } }), 'kenntnis');
  assert.equal(h.sekTon(burgwald).ton, 'sand');
  assert.equal(h.sekTon(helvetia).text, 'Wartet auf Ihre Freigabe');
  assert.equal(h.sekTon(ontrack).ton, 'blau');
  assert.match(js, /const SEK_GRUPPEN = \[\n\s+\['freigabe', 'Freigabe nötig', 'gold'\],\n\s+\['pruefen', 'Ergebnis prüfen', 'blau'\],\n\s+\['kenntnis', 'Zur Kenntnis', 'sand'\],/);
  assert.match(fn('function sekGruppenHtml'), /if \(!liste\.length\) return '';/);   // leere Gruppen entfallen
  assert.match(fn('async function sekListe'), /SEK\.ansicht === 'fuer-sie' \? sekGruppenHtml\(d\.vorgaenge\)/);   // nur „Für Sie“ gruppiert
});

test('Relative Frist: heute, morgen, in n Tagen, gestern/seit n Tagen überfällig, weit weg, ohne Frist', () => {
  const heute = '2026-12-08';
  assert.deepEqual(h.sekFristText({ frist: '2026-12-31' }, heute), { text: 'Frist 31.12. · in 23 Tagen', spaet: false });
  assert.deepEqual(h.sekFristText({ frist: '2026-12-08' }, heute), { text: 'Frist 08.12. · heute', spaet: false });
  assert.deepEqual(h.sekFristText({ frist: '2026-12-09' }, heute), { text: 'Frist 09.12. · morgen', spaet: false });
  assert.deepEqual(h.sekFristText({ frist: '2026-12-07' }, heute), { text: 'Frist 07.12. · seit gestern überfällig', spaet: true });
  assert.deepEqual(h.sekFristText({ frist: null, fristAbgelaufen: '2026-11-03' }, heute), { text: 'Frist 03.11. · seit 35 Tagen überfällig', spaet: true });
  assert.deepEqual(h.sekFristText({ frist: '2027-05-01' }, heute), { text: 'Frist 01.05.2027', spaet: false });
  assert.deepEqual(h.sekFristText({ frist: null, fristAbgelaufen: null }, heute), { text: 'Keine Frist', spaet: false });
  assert.equal(h.sekWarteText(0), 'seit heute unverändert');
  assert.equal(h.sekWarteText(1), 'seit 1 Tag unverändert');
  assert.equal(h.sekWarteText(3), 'seit 3 Tagen unverändert');
  assert.equal(h.sekHeute(Date.parse('2026-12-07T23:30:00Z')), '2026-12-08');   // Berlin, nicht UTC
});

test('Statusfilter: Einträge mit 0 entfallen, die gewählte Ansicht bleibt; Reihenfolge wie Vorgabe', () => {
  const z = { 'fuer-sie': 6, 'in-arbeit': 0, weitere: 176, kenntnis: 2, ruhend: 9, erledigt: 100, alle: 293 };
  assert.deepEqual(h.sekSegmente(z, 'fuer-sie').map((s) => s.text), ['Für Sie', 'Weitere offen', 'Kenntnis', 'Ruhend (Wiedervorlage)', 'Erledigt', 'Alle']);
  assert.ok(h.sekSegmente({ ...z, 'in-arbeit': 1 }, 'fuer-sie').some((s) => s.id === 'in-arbeit'));   // erscheint bei > 0 wieder
  assert.ok(h.sekSegmente({ ...z, kenntnis: 0 }, 'kenntnis').some((s) => s.id === 'kenntnis'));
});

test('Kontextzeile ohne Typ-Präfix und Versalien; Titel ohne Objekt-/„privat“-Präfix', () => {
  assert.deepEqual(h.sekKontext(ontrack).map((t) => t.text), ['Privat', 'Klaus Bickel', 'Antwortentwurf als Jürgen Bickel', 'Privat-Datenrettung-Ontrack']);
  assert.ok(h.sekKontext(ontrack).at(-1).kennung);
  assert.ok(!h.sekKontext(ontrack).some((t) => /^(Thema|Objekt|Fahrzeug|Vertrag):/i.test(t.text)));
  assert.equal(h.sekBezugKurz('Mercedes-Benz G 580 G-Klasse (TUT-ZZ 70E)'), 'Mercedes-Benz G 580 G-Klasse');
  assert.equal(h.sekTitel(ontrack), 'Ontrack Datenrettung 6744094 Diagnose abgeschlossen');
  assert.equal(h.sekTitel({ titel: 'N24 Vohrer/Helvetia Wohngebäude-Versicherung Beitrag 2025', objekt: 'N24' }), 'Vohrer/Helvetia Wohngebäude-Versicherung Beitrag 2025');
  assert.equal(h.sekTitel({ titel: 'privat Vontobel Ski-Event Lenzerheide März 2027', objekt: null }), 'Vontobel Ski-Event Lenzerheide März 2027');
  assert.equal(h.sekTitel({ titel: 'Heizöl Rechnung Thomas Hilliger', objekt: 'S28', kurz: 'x' }), 'Heizöl Rechnung Thomas Hilliger');
  assert.doesNotMatch(css, /text-transform:\s*uppercase/);
  assert.doesNotMatch(fn('function sekKarte('), /SEK_BEZUG_ART\[b\.art\] \|\| b\.art\)\}: /);
});

test('Schritt auf zwei Zeilen begrenzt, „mehr“ klappt in der Karte auf; Buchungsvorschlag als eigene Zeile', () => {
  assert.match(css, /\.sek-clamp \{[^}]*-webkit-line-clamp: 2/);
  assert.match(css, /\.sek-schritt\.offen \.sek-clamp \{[^}]*-webkit-line-clamp: unset/);
  assert.match(fn('function sekKarte('), /<b>Nächster Schritt \(cc\):<\/b>/);
  assert.match(fn('function sekKarte('), /data-sek-aktion="mehr" hidden>mehr<\/button>/);
  assert.match(js, /else if \(a === 'mehr'\) sekMehrUmschalten\(el\);/);
  assert.match(fn('function sekMehrUmschalten'), /classList\.toggle\('offen'\)/);   // kein Seitenwechsel
  const b = h.sekBuchungTeilen({ vorschlag: 'a', naechsterSchritt: 'Beleg ablegen: SharePoint X. Buchungsvorschlag: MG24, Heizung/Pellets, 1.931,01 € brutto, Zahlung bis 2026-11-03.' });
  assert.equal(b.schritt, 'Beleg ablegen: SharePoint X');
  assert.equal(b.buchung, 'MG24, Heizung/Pellets, 1.931,01 € brutto, Zahlung bis 2026-11-03.');
  assert.deepEqual(h.sekBuchungTeilen({ vorschlag: 'c', naechsterSchritt: 'Buchungsvorschlag: nicht teilen' }), { schritt: 'Buchungsvorschlag: nicht teilen', buchung: '' });
});

test('Knopf-Erklärung genau einmal je Ansicht (Listenende, Detail unter der Notiz), nie je Karte', () => {
  assert.equal((fn('async function sekListe').match(/\$\{SEK_KNOPF_HINWEIS\}/g) || []).length, 1);
  assert.equal((fn('async function sekDetail').match(/\$\{SEK_KNOPF_HINWEIS\}/g) || []).length, 1);
  for (const f of ['function sekKarte(', 'function sekEinzeiler', 'function sekAktionen', 'function sekGruppenHtml']) assert.doesNotMatch(fn(f), /SEK_KNOPF_HINWEIS/, f);
  assert.match(fn('async function sekListe'), /<p class="sek-erklaerung">\$\{SEK_KNOPF_HINWEIS\}<\/p>/);
  // „Gelesen“ gibt es in der API nicht (Core kennt nur erledigt mit Abschlussvermerk) — der Knopf heißt „Erledigt“.
  assert.doesNotMatch(js, />Gelesen</);
  assert.match(fn('function sekEinzeiler'), /data-sek-aktion="liste-erledigt"[^>]*>Erledigt</);
});

test('Deeplinks: alte (&vorgang, &akte, &akten=) und neue (&ansicht=akten|automatik) Adressen', () => {
  const p = (s) => h.sekBereichAusAdresse(new URLSearchParams(s));
  assert.deepEqual(p('tab=sekretariat&vorgang=Privat-Datenrettung-Ontrack'), { bereich: 'detail', vorgang: 'Privat-Datenrettung-Ontrack' });
  assert.deepEqual(p('tab=sekretariat&akte=objekt:n24'), { bereich: 'akte', akte: 'objekt:n24' });
  assert.deepEqual(p('tab=sekretariat&akten='), { bereich: 'akten' });
  assert.deepEqual(p('tab=sekretariat&ansicht=akten'), { bereich: 'akten' });
  assert.deepEqual(p('tab=sekretariat&ansicht=automatik'), { bereich: 'automatik' });
  assert.deepEqual(p('tab=sekretariat&ansicht=privat'), { bereich: 'privat' });
  assert.deepEqual(p('tab=sekretariat'), { bereich: 'vorgaenge' });
  assert.match(fn('function sekAdresse'), /url\.searchParams\.set\('ansicht', bereich\)/);
});

test('Kopf: „Letzter Suchlauf“ im Sekretariat; „Konten abrufen“ nur unter „Automatisch gebucht“; Stilvorlage eingebunden', () => {
  assert.equal(h.sekLaufStandText({ letztesEnde: new Date().toISOString(), ergebnis: 'success' }).slice(0, 16), 'Letzter Suchlauf');
  assert.doesNotMatch(js, /Zuletzt durchsucht/);
  assert.doesNotMatch(fn('async function sekListe'), /data-sek-aktion="konten"/);
  assert.match(fn('async function sekAutoBuchungen'), /data-sek-aktion="konten"/);
  assert.match(html, /<link rel="stylesheet" href="\/dashboard\/css\/sekretariat\.css">/);
});

test('Verlauf: Quelle für Punktfarbe; Akten: Einheiten unter Objekten, 0er bleiben (ausgegraut)', () => {
  assert.equal(h.sekVerlaufQuelle({ typ: 'ereignis', akteur: 'cc', kanal: 'agent' }), 'cc');
  assert.equal(h.sekVerlaufQuelle({ typ: 'ereignis', akteur: 'dashboard:biko', kanal: 'dashboard' }), 'sie');
  assert.equal(h.sekVerlaufQuelle({ typ: 'ereignis', akteur: 'sekretariat', kanal: 'system' }), 'system');
  assert.equal(h.sekVerlaufQuelle({ typ: 'element' }), 'mail');
  const a = h.sekAktenAbschnitte([
    { id: 'objekt:n24', art: 'objekt', titel: 'N24', anzahl: 5 }, { id: 'einheit:n24-w1', art: 'einheit', titel: 'N24 W1', oberbezug: 'objekt:n24', anzahl: 0 },
    { id: 'firma:x', art: 'firma', titel: 'X', anzahl: 0 }]);
  assert.deepEqual(a.map((x) => x.art), ['objekt', 'firma']);
  assert.equal(a[0].unter[0].einheiten[0].titel, 'N24 W1');
  assert.equal(a[1].liste.length, 1);                              // Firma mit 0 bleibt
  assert.match(fn('function sekAktenChip'), /sek-leer/);
  assert.match(css, /\.sek-akten-chip\.sek-leer \{/);
});
