// Aktions-Links der Snow-Detailseiten (Owner-Auftrag design-snow-links, 02.12.2026):
// nie eine Suchmaschine, jede Kennung existiert, ohne URL kein Chip, kein Such-Fallback im Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { urlZulaessig, istSuchmaschine, bewerten, LINK_TYPEN, QUELLEN, USER_AGENT } from '../scripts/snow-links-pruefen.mjs';
import { KACHEL_USER_AGENT } from '../snow-darstellung.mjs';

const hier = path.dirname(fileURLToPath(import.meta.url));
const lies = (p) => fs.readFileSync(path.join(hier, '..', p), 'utf-8');
const links = JSON.parse(lies('public/js/snow-links.json'));
const regionen = JSON.parse(lies('public/js/snow-regionen.json'));
const ctx = { URL };
vm.runInNewContext(lies('public/js/snow-geo.js') + '\nthis.geo = { snowAktionsLinks, snowLinkZulaessig };', ctx);
const G = ctx.geo;
const alleIds = new Set(regionen.regionen.flatMap((r) => r.mitglieder));

test('snow-links.json: jede Kennung ist ein aktives Gebiet, alle 107 sind eingetragen', () => {
  assert.equal(alleIds.size, 107);
  for (const id of Object.keys(links.gebiete)) assert.ok(alleIds.has(id), `unbekannte Kennung ${id}`);
  for (const id of alleIds) assert.ok(links.gebiete[id], `Gebiet ${id} fehlt in snow-links.json`);
});

test('snow-links.json: jede URL ist http(s), keine Suchmaschine, keine Suchanfrage; Quelle und Prüfdatum gesetzt', () => {
  let n = 0;
  for (const [id, g] of Object.entries(links.gebiete)) {
    for (const art of LINK_TYPEN) {
      if (!g[art]) continue;
      n++;
      const { url, quelle, geprueft } = g[art];
      assert.ok(urlZulaessig(url), `${id}.${art}: ${url}`);
      assert.ok(G.snowLinkZulaessig(url), `${id}.${art} im Browser abgelehnt: ${url}`);
      assert.ok(!/utm_|fbclid|gclid/i.test(url), `${id}.${art}: Tracking-Parameter`);
      assert.ok(QUELLEN.includes(quelle), `${id}.${art}: Quelle ${quelle}`);
      assert.match(geprueft, /^\d{4}-\d{2}-\d{2}$/, `${id}.${art}: Prüfdatum`);
    }
    for (const k of Object.keys(g)) assert.ok([...LINK_TYPEN, 'stichworte'].includes(k), `${id}: unbekanntes Feld ${k}`);
  }
  assert.ok(n > 200, `nur ${n} Links eingetragen`);
});

test('Suchmaschinen und Site-Suchen werden erkannt', () => {
  for (const u of ['https://www.google.com/search?q=x', 'https://duckduckgo.com/?q=x', 'https://www.bing.com/search?q=x', 'https://www.ecosia.org/search?q=x', 'https://google.de/maps', 'https://www.bergfex.at/suche/?q=x', 'https://example.org/search/whistler', 'javascript:alert(1)', 'ftp://x.org/a']) {
    assert.ok(!urlZulaessig(u), u);
    assert.ok(!G.snowLinkZulaessig(u), u);
  }
  assert.ok(istSuchmaschine('https://www.google.com/x'));
  assert.ok(!istSuchmaschine('https://www.whistlerblackcomb.com/'));
  assert.ok(urlZulaessig('https://www.bergfex.ch/zermatt/schneebericht/'));
});

test('Chips: ohne URL kein Chip, Reihenfolge fest, Such-URL wird nie zum Chip', () => {
  assert.equal(G.snowAktionsLinks(undefined).length, 0);
  assert.equal(G.snowAktionsLinks({}).length, 0);
  const e = {
    lawinen: { url: 'https://lawinen.report/', quelle: 'regional' },
    schneebericht: { url: 'https://www.bergfex.ch/zermatt/schneebericht/', quelle: 'portal' },
    webcams: { url: 'https://www.google.com/search?q=zermatt+webcam', quelle: 'portal' },
    pistenplan: { quelle: 'offiziell' },
  };
  const chips = G.snowAktionsLinks(e);
  assert.deepEqual(Array.from(chips, (c) => c.text), ['Schneebericht', 'Lawinen']);
});

test('Kein Such-Fallback mehr im Code der Snow-Seiten', () => {
  const muster = /google\.|duckduckgo|bing\.com|search\?q/i;
  for (const datei of ['public/js/snow.js', 'public/js/snow-geo.js', 'public/js/snow-links.json', 'snow-darstellung.mjs', 'server.mjs']) {
    const zeilen = lies(datei).split('\n').filter((z) => muster.test(z) && !/^\s*(\/\/|\*|\/\*)/.test(z));
    // server.mjs: nur die eigenen Such-APIs von Wiki und SharePoint – keine Suchmaschine
    const fremd = zeilen.filter((z) => !/\/api\/(wiki|sharepoint)\/search\?q=/.test(z) && !/SUCHMASCHINEN/.test(z));
    assert.deepEqual(fremd, [], datei);
  }
});

test('Prüfskript: Bewertung einer Antwort', () => {
  const g = { stichworte: ['zermatt', 'matterhorn'], lat: 45.975, lon: 7.715 };
  const html = (t) => ({ status: 200, typ: 'text/html; charset=utf-8', text: `<html><title>${t}</title><body>${t}</body></html>` });
  const u = 'https://www.bergfex.ch/zermatt/schneebericht/';
  assert.equal(bewerten('schneebericht', u, { ...html('Zermatt Schneebericht'), endUrl: u }, g).ergebnis, 'ok');
  assert.equal(bewerten('schneebericht', u, { ...html('Zermatt Schneebericht'), endUrl: 'https://www.bergfex.ch/zermatt/schneebericht/aktuell/' }, g).ergebnis, 'weiterleitung');
  assert.equal(bewerten('schneebericht', u, { ...html('Zermatt Schneebericht'), endUrl: 'https://www.bergfex.ch/zermatt/' }, g).ergebnis, 'fehler', 'Weiterleitung auf die Gebietsübersicht');
  assert.equal(bewerten('schneebericht', u, { ...html('Startseite'), endUrl: u }, g).ergebnis, 'fehler', 'Name fehlt');
  assert.equal(bewerten('webcams', u, { ...html('Zermatt Hotels'), endUrl: u }, g).ergebnis, 'fehler', 'kein Webcam-Begriff');
  assert.equal(bewerten('schneebericht', u, { ...html('Zermatt Schnee'), status: 404, endUrl: u }, g).ergebnis, 'fehler');
  assert.equal(bewerten('schneebericht', u, { ...html('Zermatt Schnee'), endUrl: 'https://www.google.com/search?q=zermatt' }, g).ergebnis, 'fehler');
  assert.equal(bewerten('webcams', u, { ...html('Zermatt Webcam'), endUrl: 'https://apps.apple.com/app/x' }, g).ergebnis, 'fehler');
  assert.equal(bewerten('webcams', u, { ...html('Zermatt Webcam'), endUrl: 'https://www.bergfex.ch/login/' }, g).ergebnis, 'fehler');
  assert.equal(bewerten('lawinen', 'https://whiterisk.ch/de/conditions', { ...html('Lawinenbulletin'), endUrl: 'https://whiterisk.ch/de/conditions' }, g).ergebnis, 'ok');
  assert.equal(bewerten('schneebericht', u, { ...html('x'), typ: 'image/png', endUrl: u }, g).ergebnis, 'fehler');
  const osm = 'https://www.opensnowmap.org/?zoom=13&lat=45.975&lon=7.715';
  assert.equal(bewerten('pistenplan', osm, { ...html('OpenSnowMap'), endUrl: osm }, g).ergebnis, 'ok');
  const weit = 'https://www.opensnowmap.org/?zoom=13&lat=46.5&lon=7.715';
  assert.equal(bewerten('pistenplan', weit, { ...html('OpenSnowMap'), endUrl: weit }, g).ergebnis, 'fehler', '58 km daneben');
  assert.equal(bewerten('pistenplan', 'https://x.ch/plan-zermatt.pdf', { status: 200, typ: 'application/pdf', text: '%PDF', endUrl: 'https://x.ch/plan-zermatt.pdf' }, g).ergebnis, 'ok');
});

test('Prüfskript nutzt den Absender des Kachel-Proxys', () => {
  assert.equal(USER_AGENT, KACHEL_USER_AGENT);
});

test('Prüfskript: Weiterleitung auf die Gebietsübersicht oder ohne Teilregion ist ein Fehler', () => {
  const g = { stichworte: ['amirsoy'], lat: 41.5, lon: 70.1 };
  const a = { status: 200, typ: 'text/html', text: '<title>Amirsoy webcams snow</title>' };
  const u = 'https://www.skiresort.info/ski-resort/amirsoy-mountain-resort/webcams/';
  assert.equal(bewerten('webcams', u, { ...a, endUrl: 'https://www.skiresort.com/en/ski-resort/amirsoy-mountain-resort/' }, g).ergebnis, 'fehler');
  assert.equal(bewerten('webcams', u, { ...a, endUrl: 'https://www.skiresort.com/en/ski-resort/amirsoy-mountain-resort/webcams/' }, g).ergebnis, 'weiterleitung');
  const l = { status: 200, typ: 'text/html', text: '<title>Avalanche forecast</title>' };
  const nw = 'https://nwac.us/avalanche-forecast/#/west-slopes-north';
  assert.equal(bewerten('lawinen', nw, { ...l, endUrl: 'https://nwac.us/forecasts/avalanche' }, g).ergebnis, 'fehler');
  const sac = 'https://www.sierraavalanchecenter.org/forecasts#/central-sierra-nevada';
  assert.equal(bewerten('lawinen', sac, { ...l, endUrl: 'https://www.sierraavalanchecenter.org/forecasts/avalanche/central-sierra-nevada' }, g).ergebnis, 'weiterleitung');
});

/* ── Betreiber, Tourismus, Bewertungsportale (Owner 07.12.2026) ── */
test('Betreiber-Link am Titel, neue Chips in fester Reihenfolge, ohne URL nichts', () => {
  const ctx2 = { URL };
  vm.runInNewContext(lies('public/js/snow-geo.js') + '\nthis.geo = { snowAktionsLinks, snowBetreiberLink };', ctx2);
  const H = ctx2.geo;
  assert.equal(H.snowBetreiberLink(undefined), null);
  assert.equal(H.snowBetreiberLink({ betreiber: { url: 'https://www.google.com/search?q=zermatt+ticket' } }), null, 'Suche nie als Titel-Link');
  assert.equal(H.snowBetreiberLink({ betreiber: { url: 'https://www.matterhornparadise.ch/' } }), 'https://www.matterhornparadise.ch/');
  const e = {
    bergfex: { url: 'https://www.bergfex.ch/zermatt/', quelle: 'portal' },
    schneebericht: { url: 'https://www.bergfex.ch/zermatt/schneebericht/', quelle: 'portal' },
    skiresort: { url: 'https://www.skiresort.de/skigebiet/zermatt/testbericht/', quelle: 'portal' },
    tourismus: { url: 'https://www.zermatt.ch/', quelle: 'regional' },
    betreiber: { url: 'https://www.matterhornparadise.ch/', quelle: 'offiziell' },
  };
  assert.deepEqual(Array.from(H.snowAktionsLinks(e), (c) => c.text), ['Schneebericht', 'Tourismus', 'skiresort.info', 'bergfex']);
  const js = lies('public/js/snow.js');
  assert.match(js, /snowBetreiberLink\(linkEintrag\)/);
  assert.match(js, /<h2>\$\{titel\}<\/h2>/);
});

test('Prüfskript: Betreiber, Tourismus und Portale brauchen den Gebietsnamen, bergfex-403 ist ungeprüft statt Fehler', () => {
  const g = { stichworte: ['zermatt', 'matterhorn'], lat: 45.975, lon: 7.715 };
  const html = (t, u) => ({ status: 200, typ: 'text/html', text: `<title>${t}</title>`, endUrl: u });
  const b = 'https://www.matterhornparadise.ch/';
  assert.equal(bewerten('betreiber', b, html('Matterhorn Glacier Paradise Tickets', b), g).ergebnis, 'ok');
  assert.equal(bewerten('betreiber', b, html('Glacier Paradise Hotel', b), g).ergebnis, 'fehler', 'Name fehlt');
  const s = 'https://www.skiresort.de/skigebiet/zermatt/testbericht/';
  assert.equal(bewerten('skiresort', s, html('Testbericht Zermatt', s), g).ergebnis, 'ok');
  const t = 'https://www.zermatt.ch/';
  assert.equal(bewerten('tourismus', t, html('Startseite Ferienort', t), g).ergebnis, 'fehler', 'Name fehlt');
  const bf = 'https://www.bergfex.at/soelden/';
  assert.equal(bewerten('bergfex', bf, { status: 403, typ: 'text/html', text: '', endUrl: bf }, g).ergebnis, 'ungeprueft');
  assert.equal(bewerten('skiresort', s, { status: 403, typ: 'text/html', text: '', endUrl: s }, g).ergebnis, 'fehler', '403 nur bei bergfex toleriert');
});

test('Detailkopf: Links in zwei Reihen, die ersten vier oben, der Rest unten (Owner 26.12.2026)', () => {
  const ctx3 = { URL };
  vm.runInNewContext(lies('public/js/snow-geo.js') + '\nthis.geo = { snowLinkReihen };', ctx3);
  const R = (xs) => JSON.parse(JSON.stringify(ctx3.geo.snowLinkReihen(xs)));
  assert.deepEqual(R(['a', 'b', 'c', 'd', 'e', 'f', 'g']), [['a', 'b', 'c', 'd'], ['e', 'f', 'g']]);
  assert.deepEqual(R(['a', '', 'b', 'c', 'd', 'e']), [['a', 'b', 'c', 'd'], ['e']], 'leere Einträge (ungeprüfte Links) zählen nicht');
  assert.deepEqual(R(['a', 'b', 'c']), [['a', 'b', 'c']]);
  assert.deepEqual(R(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']), [['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h']]);
  assert.deepEqual(R([]), []);
});
