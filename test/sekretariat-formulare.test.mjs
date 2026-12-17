// Formulare und Aktionsleiste der Sekretariat-Detailseite (Owner-Befund 17.12.2026 am iPhone: „Wora/uf“, Felder nicht bündig).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../public/js/sekretariat.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/css/sekretariat.css', import.meta.url), 'utf8');
const fn = (name) => { const a = js.indexOf(name); assert.ok(a >= 0, name + ' fehlt'); return js.slice(a, js.indexOf('\n}\n', a)); };
const regel = (sel) => { const m = css.match(new RegExp('(^|\\n)' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}')); return m ? m[2] : ''; };

const FORMULARE = ['function sekWartenBox', 'function sekRuhenBox', 'function sekBezugZeile', 'function sekDelegationZeile',
  'async function sekFreigabeStart', 'function sekPflichtHinweis', 'function sekVermerkKarte', 'function sekBuchungKarte', 'function sekZahlungVorschlagKarte'];
const notiz = js.slice(js.indexOf('<h3>Ihre Notiz</h3>'), js.indexOf('<p class="sek-erklaerung">', js.indexOf('<h3>Ihre Notiz</h3>')));
const statusleiste = js.slice(js.indexOf('<div class="sek-d-status">'), js.indexOf('sekWartenBox(kurz, v)'));

test('keine Inline-Stile in den Formularen und Dialogen der Detailseite', () => {
  for (const f of FORMULARE) assert.doesNotMatch(fn(f), /style=/, f);
  assert.ok(notiz.length > 100);
  assert.doesNotMatch(notiz, /style=/, 'Ihre Notiz');
  assert.doesNotMatch(statusleiste, /style=/, 'Aktionsleiste');
});

test('Labels stehen im Raster (sek-f-label, mit for) und brechen nie um (nowrap)', () => {
  for (const f of ['function sekWartenBox', 'function sekRuhenBox', 'function sekBezugZeile']) {
    const h = fn(f);
    assert.doesNotMatch(h, /class="sek-wv"/, f + ': alte Inline-Labels');
    assert.match(h, /class="sek-formular|sek-formular"/, f);
    for (const m of h.matchAll(/<label class="sek-f-label"[^>]*>/g)) assert.match(m[0], /for="sek\w+"/, f);
  }
  assert.match(notiz, /<label class="sek-f-label" for="sekText">/);
  assert.match(notiz, /<label class="sek-f-label" for="sekDatum">Wiedervorlage<\/label>/);
  assert.match(regel('.sek-f-label'), /white-space:\s*nowrap/);
});

test('Raster: unter 640 px Label über Feld, ab 640 px Labelspalte max-content (≥ 96 px) + Feldspalte, Abstand 12 px', () => {
  assert.match(regel('.sek-formular'), /flex-direction:\s*column;\s*gap:\s*12px/);
  const ab640 = css.slice(css.indexOf('@media (min-width: 640px) {\n  .sek-formular'));
  assert.match(ab640, /grid-template-columns:\s*minmax\(96px, max-content\) minmax\(0, 1fr\);\s*gap:\s*12px/);
  assert.match(ab640, /\.sek-f-zeile \{ display: contents; \}/);
  assert.match(regel('.sek-formular .input, .sek-formular .select'), /height:\s*44px/);
});

test('Häkchen: eigene Zeile, 44 px hoch, Häkchen 20 px, Abstand 8 px', () => {
  assert.match(regel('.sek-f-haken'), /min-height:\s*44px/);
  assert.match(regel('.sek-f-haken'), /gap:\s*8px/);
  assert.match(regel('.sek-f-haken input[type="checkbox"]'), /width:\s*20px;\s*height:\s*20px/);
  for (const f of ['function sekWartenBox', 'function sekRuhenBox', 'async function sekFreigabeStart', 'function sekPflichtHinweis']) {
    assert.match(fn(f), /<label class="sek-f-haken">/, f);
  }
});

test('Knopfzeilen: Primärknopf zuerst im Markup und rechts (row-reverse), „Abbrechen“ als Umriss', () => {
  assert.match(regel('.sek-f-knoepfe'), /flex-direction:\s*row-reverse/);
  for (const [f, primaer] of [['function sekWartenBox', 'wartet-setzen'], ['function sekRuhenBox', 'ruhen-setzen'], ['async function sekFreigabeStart', 'freigeben-jetzt']]) {
    const zeile = fn(f).match(/<div class="sek-f-knoepfe">([\s\S]*?)<\/div>/)[1];
    const knoepfe = [...zeile.matchAll(/<button class="([^"]+)" data-sek-aktion="([\w-]+)"/g)];
    assert.equal(knoepfe[0][2], primaer, f);
    assert.match(knoepfe[0][1], /sek-btn-primaer/, f);
    assert.match(knoepfe[1][1], /sek-btn-umriss/, f + ': Abbrechen');
  }
});

test('Aktionsleiste im Kopf: Knöpfe ohne text-overflow/Ellipsis, 44 px, Abstand 8 px, umbrechend', () => {
  assert.doesNotMatch(css, /\.sek-d-status[^{]*\{[^}]*text-overflow:\s*ellipsis/);
  assert.match(regel('.sek-d-status'), /gap:\s*8px;\s*flex-wrap:\s*wrap/);
  assert.match(regel('.sek-d-status .btn'), /min-height:\s*44px/);
  assert.match(regel('.sek-d-status .btn'), /white-space:\s*nowrap/);
  for (const t of ['Wartet…', 'Ruhen lassen…', 'Erledigt', 'Wieder öffnen']) assert.ok(statusleiste.includes('>' + t + '</button>'), t);
});

test('Kästen „Wartet…“/„Ruhen lassen…“ auf --surface-2 mit 16 px Innenabstand, 12 px Abstand, Radius 12; Karten 16 px Abstand', () => {
  const box = regel('.sek-warten-box');
  for (const r of [/background:\s*var\(--surface-2\)/, /border-radius:\s*12px/, /padding:\s*16px/, /margin-top:\s*12px/]) assert.match(box, r);
  assert.match(regel('.sek-dkarte'), /margin-top:\s*16px/);
  /* --muted hat auf --surface-2 nur 4,35:1 – in den Kästen deshalb --text-soft. */
  assert.match(css, /\.sek-warten-box \.sek-f-label, \.sek-warten-box \.sek-f-hilfe \{ color: var\(--text-soft\); \}/);
});

test('keine Schrift unter 12 px in den neuen Bausteinen', () => {
  const neu = css.slice(css.indexOf('/* ── Formularraster'), css.indexOf('.sek-aktionszeile'));
  for (const m of neu.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 12, m[0]);
  for (const m of neu.matchAll(/var\(--fs-(\d+)\)/g)) assert.ok(Number(m[1]) >= 12, m[0]);
});
