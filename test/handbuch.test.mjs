import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderHandbuch, anker, ladeHandbuch, HANDBUCH_PFAD } from '../handbuch.mjs';

const hier = path.dirname(fileURLToPath(import.meta.url));

test('Mermaid-Blöcke bleiben Text (escapt) und werden nicht zu HTML', () => {
  const r = renderHandbuch('# T\n\n```mermaid\nflowchart TB\n  a["<b>x</b>"] --> b\n```\n\nText');
  assert.equal(r.mermaid, 1);
  assert.match(r.html, /<pre class="mermaid-quelle" data-nr="0">flowchart TB\n {2}a\[&quot;&lt;b&gt;x&lt;\/b&gt;&quot;\] --&gt; b<\/pre>/);
  assert.doesNotMatch(r.html, /MERMAIDPLATZHALTER/);
});

test('Skript, Event-Handler und javascript:-Links fallen weg', () => {
  const r = renderHandbuch('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1)) <span onclick="x">t</span>');
  assert.doesNotMatch(r.html, /<script|onerror|onclick|javascript:/i);
});

test('Inhaltsverzeichnis aus h2/h3 mit stabilen, eindeutigen Ankern', () => {
  const r = renderHandbuch('## 1. Zweck und Grenzen\n\n### 3.1 Dauerdienste\n\n## Übersicht\n\n## Übersicht');
  assert.deepEqual(r.toc.map((t) => [t.ebene, t.id]), [[2, '1-zweck-und-grenzen'], [3, '3-1-dauerdienste'], [2, 'uebersicht'], [2, 'uebersicht-2']]);
  assert.match(r.html, /<h2 id="1-zweck-und-grenzen">/);
  assert.equal(anker('A & B'), 'a-b');
});

test('Tabellen werden gerendert', () => {
  const r = renderHandbuch('| a | b |\n|---|---|\n| 1 | 2 |');
  assert.match(r.html, /<table>[\s\S]*<td>1<\/td>/);
});

test('das echte Handbuch rendert: vier Schaubilder, Kapitel 1–8 im Inhaltsverzeichnis', { skip: !fs.existsSync(HANDBUCH_PFAD) }, () => {
  const r = ladeHandbuch();
  /* Seit 14.12.2026 vier: Übergangstabelle Vorgangsstatus (Handbuch 4.2a, Umbauplan Stufe 1) — wie systemhandbuch.test.ts im executive-agent. */
  assert.equal(r.mermaid, 4);
  assert.ok(r.toc.filter((t) => t.ebene === 2).length >= 9);
  assert.match(r.titel, /Systemhandbuch/);
});

test('Frontend: kein CDN, kein Inline-Skript, Mermaid lokal, strict', () => {
  const js = fs.readFileSync(path.join(hier, '..', 'public/js/system.js'), 'utf-8');
  assert.match(js, /\/dashboard\/vendor\/mermaid\.min\.js/);
  assert.match(js, /securityLevel: 'strict'/);
  assert.doesNotMatch(js, /https?:\/\/(cdn|unpkg|jsdelivr)/i);
  assert.ok(fs.existsSync(path.join(hier, '..', 'public/vendor/mermaid.min.js')));
  const html = fs.readFileSync(path.join(hier, '..', 'public/index.html'), 'utf-8');
  assert.match(html, /<script defer src="\/dashboard\/js\/system\.js"><\/script>/);
  assert.match(html, /\{ id: 'system',\s+label: 'System'/);
});
