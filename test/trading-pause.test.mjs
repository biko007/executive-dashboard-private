// Trading-Pause (Owner-Entscheidung 29.11.2026): Reiter aus über Schalter, Status „pausiert“.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const hier = path.dirname(fileURLToPath(import.meta.url));
const lies = (p) => fs.readFileSync(path.join(hier, '..', p), 'utf-8');
const html = lies('public/index.html');

/* DASHBOARD_TABS aus index.html mit gesetztem bzw. fehlendem Schalter auswerten. */
function tabs(flags) {
  const m = html.match(/const DASHBOARD_TABS = \[[\s\S]*?\]\.filter\([^\n]*\);/);
  assert.ok(m, 'DASHBOARD_TABS mit Filter nicht gefunden');
  const ctx = { window: { DASHBOARD_FLAGS: flags } };
  vm.runInNewContext(m[0].replace('const DASHBOARD_TABS', 'this.T') , ctx);
  return ctx.T.map((t) => t.id);
}

test('Reiter Trading fehlt bei Pause, ist ohne Schalter da', () => {
  assert.ok(!tabs({ tradingPausiert: true }).includes('trading'));
  assert.ok(tabs({ tradingPausiert: false }).includes('trading'));
  assert.ok(tabs(undefined).includes('trading'));
  assert.ok(tabs({ tradingPausiert: true }).includes('status'));
});

test('Schalterdatei wird synchron vor DASHBOARD_TABS geladen', () => {
  const pos = html.indexOf('<script src="/dashboard/js/flags.js"></script>');
  assert.ok(pos > 0 && pos < html.indexOf('const DASHBOARD_TABS'));
});

test('Server: Schalterdatei vor express.static, Trading-API antwortet bei Pause mit Hinweis', () => {
  const s = lies('server.mjs');
  assert.ok(s.indexOf("app.get('/js/flags.js'") < s.indexOf('app.use(express.static('));
  assert.match(s, /String\(ENV\.TRADING_PAUSIERT \?\? process\.env\.TRADING_PAUSIERT/);
  assert.match(s, /app\.use\('\/api\/trading', \(req, res, next\) => \(tradingPausiert\(\) \? res\.status\(503\)/);
  assert.ok(s.indexOf("app.use('/api/trading'") < s.indexOf("app.get('/api/trading/status'"));
});

test('Statusseite und Heute: paused → „pausiert“, kein Befund', () => {
  assert.match(html, /s\.status === 'paused' \? 'pausiert'/);
  assert.match(lies('public/js/datenstand.js'), /pausiert: +\{ symbol: '⏸', label: 'pausiert'/);
  assert.match(lies('public/js/tagesuebersicht.js'), /d\.status !== 'up' && d\.status !== 'paused'/);
});
