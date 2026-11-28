/* Tab „System" – Systemhandbuch bikosoc (Owner-Auftrag 28.11.2026 23:45).
 *
 * Nur lesen. Der Server liefert das Handbuch fertig gerendert und saniert
 * (handbuch.mjs); die Schaubilder kommen als Mermaid-Text in
 * <pre class="mermaid-quelle"> und werden hier mit der LOKAL ausgelieferten
 * Bibliothek /dashboard/vendor/mermaid.min.js gezeichnet – kein CDN, kein
 * Inline-Skript, kein Alpine (wie wiki.js). Die Bibliothek (3,5 MB) wird erst
 * beim ersten Öffnen des Tabs geladen.
 */

let systemMermaidLaden = null;

function systemMermaidBereit() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (systemMermaidLaden) return systemMermaidLaden;
  systemMermaidLaden = new Promise((ok, fehler) => {
    const s = document.createElement('script');
    s.src = '/dashboard/vendor/mermaid.min.js';
    s.onload = () => {
      /* strict: kein HTML in Beschriftungen, keine Klick-Skripte aus dem Diagrammtext. */
      window.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral', flowchart: { htmlLabels: false } });
      ok(window.mermaid);
    };
    s.onerror = () => { systemMermaidLaden = null; fehler(new Error('Mermaid nicht ladbar')); };
    document.head.appendChild(s);
  });
  return systemMermaidLaden;
}

async function systemDiagrammeZeichnen(wurzel) {
  const bloecke = [...wurzel.querySelectorAll('pre.mermaid-quelle')];
  if (!bloecke.length) return;
  let mermaid;
  try { mermaid = await systemMermaidBereit(); } catch (e) {
    bloecke.forEach((b) => b.insertAdjacentHTML('beforebegin', '<div class="system-hinweis">Schaubild nicht darstellbar – Mermaid-Text darunter.</div>'));
    return;
  }
  for (const [i, b] of bloecke.entries()) {
    try {
      const { svg } = await mermaid.render(`system-diagramm-${i}-${Date.now()}`, b.textContent);
      const ziel = document.createElement('div');
      ziel.className = 'system-diagramm';
      ziel.innerHTML = svg;
      b.replaceWith(ziel);
    } catch (e) {
      b.insertAdjacentHTML('beforebegin', '<div class="system-hinweis">Schaubild fehlerhaft – Mermaid-Text darunter.</div>');
    }
  }
}

async function loadSystem() {
  const container = document.getElementById('content');
  let d;
  try {
    d = await apiFetch('/api/system/handbuch');
  } catch (e) {
    container.innerHTML = '<div class="empty">Systemhandbuch nicht erreichbar: ' + esc(netzFehlerText(e)) + '</div>';
    return;
  }
  const toc = (d.toc || []).map((t) =>
    `<li class="system-toc-${t.ebene}"><a href="#${esc(t.id)}" data-system-anker="${esc(t.id)}">${esc(t.text)}</a></li>`).join('');
  const stand = d.stand ? new Date(d.stand).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '–';
  container.innerHTML = `
    <div class="system-seite">
      <nav class="system-toc card" aria-label="Inhalt">
        <div class="system-toc-titel">Inhalt</div>
        <ul>${toc}</ul>
      </nav>
      <article class="system-inhalt card">
        <div class="wiki-meta">Quelle: executive-agent/docs/SYSTEMHANDBUCH.md · Stand der Datei ${esc(stand)} · nur lesen</div>
        <div id="systemBody" class="wiki-body system-body">${d.html || ''}</div>
      </article>
    </div>`;
  /* Sprungmarken ohne Neuladen: ?tab=system bleibt in der Adresse. */
  container.querySelectorAll('[data-system-anker]').forEach((a) => a.addEventListener('click', (ev) => {
    ev.preventDefault();
    const ziel = document.getElementById(a.getAttribute('data-system-anker'));
    if (ziel) ziel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  const lu = document.getElementById('lastUpdate');
  if (lu) lu.textContent = 'Stand ' + stand;
  systemDiagrammeZeichnen(document.getElementById('systemBody'));
}
