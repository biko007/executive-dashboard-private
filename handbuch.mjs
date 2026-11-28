/**
 * Systemhandbuch für den Dashboard-Tab „System" (Owner-Auftrag 28.11.2026 23:45).
 *
 * Quelle: executive-agent/docs/SYSTEMHANDBUCH.md (Repo, versioniert). Nur lesen.
 * Markdown → HTML serverseitig mit marked, saniert mit sanitize-html (Erlaubnisliste
 * wie im Wiki). Mermaid-Blöcke werden NICHT als HTML gerendert, sondern als
 * escapter Text in <pre class="mermaid-quelle"> ausgeliefert; die Zeichnung
 * übernimmt der Browser mit der lokal ausgelieferten Mermaid-Bibliothek.
 * Überschriften h2/h3 bekommen eine stabile id für das Inhaltsverzeichnis.
 */
import fs from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';

export const HANDBUCH_PFAD = path.join(process.env.HOME || '/root',
  '.openclaw/workspace/.openclaw/extensions/executive-agent/docs/SYSTEMHANDBUCH.md');

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Stabile Anker aus dem Überschriftentext (Umlaute ausgeschrieben). */
export function anker(text, vergeben = new Set()) {
  let a = String(text).toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'abschnitt';
  const basis = a; let n = 2;
  while (vergeben.has(a)) a = `${basis}-${n++}`;
  vergeben.add(a);
  return a;
}

/** Markdown → { html, toc, mermaid } — rein, ohne Dateizugriff. */
export function renderHandbuch(markdown) {
  const mermaid = [];
  /* Mermaid-Blöcke vorher herausnehmen; ein Platzhalter-Absatz hält ihre Stelle. */
  const ohne = String(markdown ?? '').replace(/```mermaid\s*\n([\s\S]*?)```/g, (_m, code) => {
    mermaid.push(code.trimEnd());
    return `\n\nMERMAIDPLATZHALTER${mermaid.length - 1}\n\n`;
  });
  const roh = marked.parse(ohne, { gfm: true, breaks: false });
  let html = sanitizeHtml(roh, {
    allowedTags: ['h1', 'h2', 'h3', 'h4', 'p', 'br', 'hr', 'strong', 'em', 'del', 'code', 'pre', 'blockquote',
      'ul', 'ol', 'li', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    allowedAttributes: { a: ['href', 'title'], td: ['align'], th: ['align'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
  });
  /* Anker und Inhaltsverzeichnis aus h2/h3 (nach dem Sanieren, eigene Attribute). */
  const toc = [];
  const vergeben = new Set();
  html = html.replace(/<h([23])>([\s\S]*?)<\/h\1>/g, (_m, ebene, inhalt) => {
    const id = anker(inhalt, vergeben);
    toc.push({ ebene: Number(ebene), id, text: inhalt.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'") });
    return `<h${ebene} id="${id}">${inhalt}</h${ebene}>`;
  });
  /* Platzhalter durch den escapten Mermaid-Text ersetzen. */
  html = html.replace(/<p>MERMAIDPLATZHALTER(\d+)<\/p>/g, (_m, i) =>
    `<pre class="mermaid-quelle" data-nr="${Number(i)}">${esc(mermaid[Number(i)] ?? '')}</pre>`);
  return { html, toc, mermaid: mermaid.length };
}

/** Datei lesen und rendern; Stand = Änderungszeit der Datei. */
export function ladeHandbuch(pfad = HANDBUCH_PFAD) {
  const st = fs.statSync(pfad);
  const md = fs.readFileSync(pfad, 'utf-8');
  const titel = (md.match(/^#\s+(.+)$/m) ?? [])[1] ?? 'Systemhandbuch';
  return { titel, stand: st.mtime.toISOString(), groesse: st.size, ...renderHandbuch(md) };
}
