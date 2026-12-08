// Tab-Symbol und App-Icons (Owner-Auftrag 08.12.2026): link-Tags, Dateien, Maße, keine fremden Hosts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
const datei = (name) => new URL(`../public/img/icon/${name}`, import.meta.url);
const kopf = html.slice(0, html.indexOf('</head>'));

/** Breite und Höhe aus dem IHDR-Block einer PNG-Datei (Bytes 16–23). */
function pngMasse(buf) {
  assert.equal(buf.subarray(1, 4).toString('latin1'), 'PNG', 'keine PNG-Datei');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

test('Kopf enthält Tab-Symbol, PNG-Symbol, apple-touch-icon und theme-color', () => {
  assert.match(kopf, /<link rel="icon" href="\/dashboard\/img\/icon\/favicon\.ico\?v=1" sizes="any">/);
  assert.match(kopf, /<link rel="icon" type="image\/png" sizes="32x32" href="\/dashboard\/img\/icon\/icon-32\.png\?v=1">/);
  assert.match(kopf, /<link rel="apple-touch-icon" href="\/dashboard\/img\/icon\/apple-touch-icon\.png\?v=1">/);
  assert.match(kopf, /<meta name="theme-color" content="#1D2B45">/);
});

test('Symbol-Links zeigen nur auf den eigenen Server', () => {
  const links = [...kopf.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(links.length >= 3);
  for (const href of links) assert.ok(href.startsWith('/dashboard/'), `fremder Host: ${href}`);
});

test('PNG-Dateien haben die erwarteten Maße', () => {
  for (const [name, n] of [['icon-32.png', 32], ['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
    assert.deepEqual(pngMasse(fs.readFileSync(datei(name))), [n, n], name);
  }
});

test('apple-touch-icon ist deckend (Farbtyp RGB ohne Alpha)', () => {
  assert.equal(fs.readFileSync(datei('apple-touch-icon.png'))[25], 2);
});

test('favicon.ico bündelt 16/32/48 und ist höchstens 50 KB groß', () => {
  const ico = fs.readFileSync(datei('favicon.ico'));
  assert.ok(ico.length <= 50 * 1024, `${ico.length} Bytes`);
  assert.equal(ico.readUInt16LE(2), 1, 'kein ICO-Typ');
  const anzahl = ico.readUInt16LE(4);
  const groessen = Array.from({ length: anzahl }, (_, i) => ico[6 + 16 * i]).sort((a, b) => a - b);
  assert.deepEqual(groessen, [16, 32, 48]);
  for (let i = 0; i < anzahl; i++) {
    const n = ico[6 + 16 * i], start = ico.readUInt32LE(6 + 16 * i + 12);
    assert.deepEqual(pngMasse(ico.subarray(start)), [n, n]);
  }
});

test('Monogramm-SVG ist eigenständig (keine externen Verweise)', () => {
  const svg = fs.readFileSync(datei('icon.svg'), 'utf8');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(svg, /href=|url\(|<text/);
});

test('Server liefert /favicon.ico vor den statischen Dateien aus', () => {
  const route = server.indexOf("app.get('/favicon.ico'");
  assert.ok(route > 0 && route < server.indexOf("app.use(express.static("));
});
