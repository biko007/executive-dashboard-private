/* Reiter „Private Equity“ – Beteiligungsstruktur (Owner-Freigabe 29.11.2026 16:12).
 *
 * Nur lesen. Der Server liefert die geprüfte Ablage investments.json samt
 * fertigem Mermaid-Text (pe-struktur.mjs). Gezeichnet wird mit derselben lokal
 * ausgelieferten Mermaid-Bibliothek wie im Reiter System
 * (systemDiagrammeZeichnen aus system.js – wird vorher geladen). Je
 * Gesellschaft eine Tabelle mit zwei Spalten, damit sie auf dem Telefon ohne
 * seitliches Scrollen lesbar bleibt. Gepflegt wird per Freigabe, deshalb gibt es
 * hier keine Knöpfe zum Anlegen oder Ändern.
 */

function peEuro(n) {
  if (n === null || n === undefined || n === '') return '–';
  return Number(n).toLocaleString('de-DE', { maximumFractionDigits: 0 }) + ' €';
}

function peDatum(iso) {
  if (!iso) return '–';
  const [j, m, t] = String(iso).slice(0, 10).split('-');
  return t && m && j ? esc(`${t}.${m}.${j}`) : esc(iso);
}

function peZeile(label, wert) {
  /* data-table hält Zellen sonst einzeilig — lange Quellen und Hinweise würden rechts abgeschnitten. */
  return `<tr><th style="text-align:left;width:30%;vertical-align:top">${esc(label)}</th><td style="white-space:normal;overflow-wrap:anywhere">${wert}</td></tr>`;
}

function peGesellschaftKarte(g) {
  const gesellschafter = g.gesellschafter.length
    ? g.gesellschafter.map((x) => `${esc(x.name)}: ${esc(x.quote)}${x.status === 'ehemalig' ? ' <span style="color:var(--muted)">(ehemalig)</span>' : ''}`).join('<br>')
    : '–';
  return `
    <div class="card" style="padding:16px">
      <h3 style="font-size:15px;margin:0 0 8px">${esc(g.name)}${g.status === 'ehemalig' ? ' <span style="color:var(--muted);font-weight:400">· ehemalig</span>' : ''}</h3>
      <table class="data-table" style="width:100%;table-layout:fixed">
        ${peZeile('Rechtsform', esc(g.rechtsform || '–'))}
        ${peZeile('Sitz', esc(g.sitz || '–'))}
        ${peZeile('Register', esc(g.register || '–'))}
        ${peZeile('Geschäftsführer', esc(g.geschaeftsfuehrer || '–'))}
        ${peZeile('Stammkapital', peEuro(g.stammkapital_eur))}
        ${peZeile('Gesellschafter · Quote', gesellschafter)}
        ${g.hinweis ? peZeile('Hinweis', esc(g.hinweis)) : ''}
        ${peZeile('Stand', peDatum(g.stand))}
        ${peZeile('Quelle', `<span style="font-size:12px">${esc(g.quelle || '–')}</span>`)}
      </table>
    </div>`;
}

async function loadPrivateEquity() {
  const c = document.getElementById('content');
  let d;
  try {
    d = await apiFetch('/api/pe');
  } catch (e) {
    c.innerHTML = '<div class="empty">Beteiligungsstruktur nicht erreichbar: ' + esc(netzFehlerText(e)) + '</div>';
    return;
  }
  if (d.zustand !== 'daten') {
    const text = {
      nicht_eingerichtet: 'Für die Beteiligungsstruktur ist noch keine Ablage angelegt (' + esc(d.ablage) + ').',
      altes_format: 'Die Ablage ' + esc(d.ablage) + ' hat noch das alte Listenformat. Die Beteiligungsstruktur wird per Freigabe eingespielt.',
      fehler: 'Die Ablage ' + esc(d.ablage) + ' ist fehlerhaft: ' + esc(d.grund || 'unbekannt'),
    }[d.zustand] || 'Unbekannter Zustand der Ablage.';
    c.innerHTML = '<div class="empty">' + text + '</div>';
    return;
  }
  const s = d.struktur;
  const stand = d.stand ? new Date(d.stand).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '–';
  const forderungen = (s.forderungen || []).map((f) => `
      <tr><td style="white-space:normal">${esc(f.text)}</td><td style="white-space:nowrap">${peEuro(f.betrag_eur)}</td><td>${esc(f.status || '–')}</td>
      <td style="font-size:12px;white-space:normal;overflow-wrap:anywhere">${esc(f.quelle || '')}${f.historie ? '<br><span style="color:var(--muted)">Historie: ' + esc(f.historie) + '</span>' : ''}</td></tr>`).join('');
  const offen = (s.offene_punkte || []).map((o) =>
    `<li>${esc(o.text)} – <b>fällig ${peDatum(o.faellig)}</b>${o.frist ? ' <span style="color:var(--muted)">(' + esc(o.frist) + ')</span>' : ''}</li>`).join('');
  c.innerHTML = `
    <div class="card" style="padding:16px">
      <div class="wiki-meta">Beteiligungsstruktur · Stand der Daten ${peDatum(s.stand)} · Datei ${esc(stand)} · nur lesen, Pflege per Freigabe</div>
      <div id="peSchaubild"><pre class="mermaid-quelle">${esc(d.mermaid)}</pre></div>
      <div class="system-hinweis">Durchgezogen: aktive Beteiligung · gestrichelt: ehemalig bzw. Forderung</div>
    </div>
    ${(d.tabelle || []).map(peGesellschaftKarte).join('')}
    ${forderungen ? `
    <div class="card" style="padding:16px">
      <h3 style="font-size:15px;margin:0 0 8px">Forderungen der Holding</h3>
      <div style="overflow-x:auto"><table class="data-table" style="width:100%">
        <tr><th style="text-align:left">Posten</th><th style="text-align:left">Betrag</th><th style="text-align:left">Status</th><th style="text-align:left">Quelle</th></tr>
        ${forderungen}
      </table></div>
    </div>` : ''}
    ${offen ? `
    <div class="card" style="padding:16px">
      <h3 style="font-size:15px;margin:0 0 8px">Offene Punkte</h3>
      <ul style="margin:0;padding-left:20px">${offen}</ul>
    </div>` : ''}`;
  const lu = document.getElementById('lastUpdate');
  if (lu) lu.textContent = 'Stand: ' + stand;
  /* Zeichnen wie im Reiter System; scheitert Mermaid, bleibt der Text sichtbar. */
  if (typeof systemDiagrammeZeichnen === 'function') await systemDiagrammeZeichnen(document.getElementById('peSchaubild'));
}
