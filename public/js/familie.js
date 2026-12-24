/* Reiter „Familie“ – Volksbank-Konten der Familie (Owner-Auftrag 29.11.2026 18:13).
 *
 * Nur lesen. Daten und Logik liegen im Core (modules/familie, GET /api/familie), das
 * Dashboard reicht über proxyToCore durch. Bewusst getrennt von „Banking“: Nichts hier
 * zählt in Burn, Liquidität, Privatausgaben oder Monatsabschluss des Owners.
 * IBANs nur mit Endziffern. Ohne Alpine, im Stil der übrigen Reiter (esc, apiFetch).
 */

function famEuro(n) {
  if (n === null || n === undefined) return '–';
  return Number(n).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

function famDatum(iso) {
  if (!iso) return '–';
  const [j, m, t] = String(iso).slice(0, 10).split('-');
  return t && m && j ? esc(`${t}.${m}.${j}`) : esc(iso);
}

const FAM_QUELLE = { fints: 'FinTS (Abruf nach „Bank verbinden“)', manuell: 'manuell / Online-Banking', 'jb-konto': 'Konto des Owners – nur Ansicht' };

function famMonatAuswahl(aktuell) {
  const opts = [];
  const d = new Date();
  for (let i = 0; i < 12; i++) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7);
    opts.push(`<option value="${m}"${m === aktuell ? ' selected' : ''}>${m.slice(5, 7)}/${m.slice(0, 4)}</option>`);
  }
  return `<select id="famMonat" aria-label="Monat">${opts.join('')}</select>`;
}

function famPersonKarte(p) {
  const zeilen = p.konten.map((k) => `
      <tr>
        <td style="white-space:normal">${esc(k.bezeichnung)} <span style="color:var(--muted)"${k.iban ? ' title="' + esc(k.iban) + '"' : ''}>…${esc(k.endziffern)}</span>
          <div style="font-size:12px;color:var(--muted)">${esc(FAM_QUELLE[k.quelle] || k.quelle)}${k.hinweis ? ' · ' + esc(k.hinweis) : ''}</div></td>
        <td style="text-align:right;white-space:nowrap">${famEuro(k.saldo)}<div style="font-size:12px;color:var(--muted)">${famDatum(k.saldoDatum)}</div></td>
        <td style="text-align:right;white-space:nowrap">${k.anzahl ? famEuro(k.eingaenge) : '–'}</td>
        <td style="text-align:right;white-space:nowrap">${k.anzahl ? famEuro(k.ausgaenge) : '–'}</td>
      </tr>`).join('');
  const dauer = p.konten.flatMap((k) => (k.dauerposten || []).map((d) => `<li>${esc(d.text)}: <b>${famEuro(d.betrag)}</b> <span style="color:var(--muted)">(${esc(d.rhythmus)}, …${esc(k.endziffern)})</span></li>`)).join('');
  const auff = p.auffaellig.length ? `<div class="system-hinweis" style="color:var(--danger, #b42318)">⚠️ ${p.auffaellig.map(esc).join(' · ')}</div>` : '';
  return `
    <div class="card" style="padding:16px">
      <h3 style="font-size:15px;margin:0 0 4px">${esc(p.person.name)} <span style="color:var(--muted);font-weight:400">· ${esc(p.person.rolle)}</span></h3>
      <div class="wiki-meta">${esc(p.person.status)}</div>
      <div style="margin:8px 0"><b>Summe ${famEuro(p.saldo)}</b> · Veränderung im Monat ${famEuro(p.veraenderung)}</div>
      ${auff}
      <div style="overflow-x:auto"><table class="data-table" style="width:100%">
        <tr><th style="text-align:left">Konto</th><th style="text-align:right">Saldo</th><th style="text-align:right">Eingänge</th><th style="text-align:right">Ausgänge</th></tr>
        ${zeilen}
      </table></div>
      ${dauer ? `<details style="margin-top:8px"><summary>Dauerposten</summary><ul style="margin:6px 0;padding-left:20px">${dauer}</ul></details>` : ''}
    </div>`;
}

/* Vorgänge der Eltern (GMX-Postfach klaus.bickel@/waltraud.bickel@, Owner 08.12.2026): Sekretariat-Vorgänge
   mit Mandant „familie“. Offene zuerst, erledigte eingeklappt; Klick öffnet den Vorgang im Sekretariat. */
const FAM_STATUS = { offen: 'offen', wartet: 'wartet', freigegeben: 'freigegeben', ruhend: 'ruhend', erledigt: 'erledigt', abgelegt: 'abgelegt' };

function famVorgangZeile(z) {
  const link = `?tab=sekretariat&vorgang=${encodeURIComponent(z.kurz || z.kennung)}`;
  const frist = z.frist || z.fristAbgelaufen;
  return `<li style="margin:4px 0"><a href="${link}" onclick="event.preventDefault();history.pushState({tab:'sekretariat'},'',this.getAttribute('href'));showTab('sekretariat',{verlauf:false})">${esc(z.titel)}</a>
    <span style="color:var(--muted)">· ${esc(FAM_STATUS[z.status] || z.status)}${frist ? ' · Frist ' + famDatum(frist) : ''}</span></li>`;
}

function famVorgaengeKarte(liste) {
  if (liste === null) return '<div class="card" style="padding:16px"><b>Vorgänge der Eltern</b><div class="system-hinweis">Sekretariat nicht erreichbar.</div></div>';
  const offen = liste.filter((z) => !['erledigt', 'abgelegt'].includes(z.status));
  const zu = liste.filter((z) => ['erledigt', 'abgelegt'].includes(z.status));
  return `
    <div class="card" style="padding:16px">
      <h3 style="font-size:15px;margin:0 0 4px">Vorgänge der Eltern <span style="color:var(--muted);font-weight:400">· Klaus Bickel †, Waltraud Bickel</span></h3>
      <div class="wiki-meta">aus dem GMX-Postfach und dem Sekretariat · nie in Buchhaltung oder Owner-Summen</div>
      ${offen.length ? `<ul style="margin:8px 0;padding-left:20px">${offen.map(famVorgangZeile).join('')}</ul>` : '<div class="system-hinweis">Keine offenen Vorgänge.</div>'}
      ${zu.length ? `<details><summary>Erledigt (${zu.length})</summary><ul style="margin:6px 0;padding-left:20px">${zu.map(famVorgangZeile).join('')}</ul></details>` : ''}
    </div>`;
}

async function famVorgaenge() {
  try {
    const d = await apiFetch('/api/sekretariat/vorgaenge?ansicht=alle&mandant=familie');
    return d.vorgaenge || [];
  } catch { return null; }
}

async function loadFamilie(monat) {
  const c = document.getElementById('content');
  let d;
  try {
    d = await apiFetch('/api/familie' + (monat ? '?monat=' + encodeURIComponent(monat) : ''));
  } catch (e) {
    c.innerHTML = '<div class="empty">Bereich Familie nicht erreichbar: ' + esc(netzFehlerText(e)) + '</div>';
    return;
  }
  if (d.zustand !== 'daten') {
    c.innerHTML = '<div class="empty">Der Bereich Familie ist noch nicht eingerichtet.</div>';
    return;
  }
  const vorgaenge = await famVorgaenge();
  c.innerHTML = `
    ${famVorgaengeKarte(vorgaenge)}
    <div class="card" style="padding:16px">
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <b>Familie – Volksbank</b> ${famMonatAuswahl(d.monat)}
        <span class="wiki-meta">Stammdaten ${famDatum(d.stand)} · nur lesen</span>
      </div>
      <div class="system-hinweis">${esc(d.regel)}</div>
    </div>
    ${(d.uebersicht || []).map(famPersonKarte).join('')}`;
  const sel = document.getElementById('famMonat');
  if (sel) sel.addEventListener('change', () => loadFamilie(sel.value));
  stamp();
}
