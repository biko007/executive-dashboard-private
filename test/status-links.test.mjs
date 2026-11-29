// Owner-Auftrag 29.11.2026: Statusseite live (läuft/gestört/pausiert), Site-Links, Kalenderlink.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const hier = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(hier, '..', 'public/index.html'), 'utf-8');
const funktion = (name) => {
  const start = html.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let tiefe = 0, i = html.indexOf('{', start);
  for (; i < html.length; i++) { if (html[i] === '{') tiefe++; else if (html[i] === '}' && --tiefe === 0) break; }
  return html.slice(start, i + 1);
};

test('Statusseite: kein „unbekannt“/gespeicherter Zustand mehr, Integrationen mit Owner-Aktion', () => {
  assert.doesNotMatch(html, /const svcOrder = \[/);
  assert.doesNotMatch(html, /gespeicherter Zustand „/);
  assert.match(html, /const lzCode = \(s\) => s\.status === 'up' \? 'laeuft' : s\.status === 'paused' \? 'pausiert' : 'gestoert';/);
  assert.match(html, /d\.integrationen \|\| \[\]/);
  assert.match(html, /<strong>Ihre Aktion:<\/strong>/);
  const ds = fs.readFileSync(path.join(hier, '..', 'public/js/datenstand.js'), 'utf-8');
  assert.match(ds, /laeuft: +\{ symbol: '🟢', label: 'läuft'/);
  assert.match(ds, /gestoert: +\{ symbol: '🔴', label: 'gestört'/);
});

test('Automatisierung liest n8n-Zustand aus derselben Statusquelle', () => {
  assert.match(html, /const n8nDienst = \(\(await statusVorab\)\?\.services \|\| \[\]\)\.find\(s => s\.name === 'n8n'\)/);
});

test('SharePoint: Site-Zeile bekommt „Site öffnen“ aus site_url', () => {
  const ctx = {};
  vm.runInNewContext(funktion('spSite') + '; this.f = spSite;', ctx);
  assert.equal(ctx.f({ site_id: 'x', site_name: 'bikolino GmbH', file_count: 3, site_url: 'https://bikolino.sharepoint.com/sites/dms' }).url, 'https://bikolino.sharepoint.com/sites/dms');
  assert.equal(ctx.f({ site_id: 'x', site_name: 'y' }).url, '');
  assert.match(html, /title="Öffnet die Site in SharePoint">Site öffnen ↗<\/a>/);
  assert.doesNotMatch(html, /Der Index enthält keine Site-Adresse/);
});

test('Reisen: Kalenderlink nie leer, Ersatz aus der Termin-Kennung', () => {
  const ctx = {};
  vm.runInNewContext(funktion('reiseKalenderLink') + '; this.f = reiseKalenderLink;', ctx);
  assert.equal(ctx.f({ calendarWebLink: 'https://outlook.office365.com/owa/?itemid=A' }), 'https://outlook.office365.com/owa/?itemid=A');
  assert.equal(ctx.f({ calendarEventId: 'AA/b+c=' }), 'https://outlook.office365.com/owa/?itemid=AA%2Fb%2Bc%3D&exvsurl=1&path=/calendar/item');
  assert.equal(ctx.f({}), '');
  assert.doesNotMatch(html, /calendarWebLink \|\| ''|calendarWebLink\|\|''/);
});
