/* Reiter „Sekretariat“ – Vorgänge bearbeiten und freigeben (Owner-Entscheidung 03.12.2026, Pilot).
 *
 * Daten und Logik im Core (modules/sekretariat, /api/sekretariat/*), das Dashboard reicht
 * über proxyToCore durch (Sitzung, bei Änderungen zusätzlich CSRF).
 *
 * Freigabe in zwei Schritten: „Freigeben“ holt die Vorschau (genau der Inhalt, auf den die
 * Freigabe gebunden wird, und der Auftragstext an cc); erst „Freigabe bestätigen“ löst ein. Die
 * Kennung gilt einmal und nur für diesen Stand — ändert sich der Vorgang dazwischen, lehnt der
 * Core ab und die Ansicht lädt neu.
 *
 * Inhalte aus Mails und KI-Zusammenfassungen sind Fremdtext: nur über esc() und nur in Text
 * oder doppelt gequoteten Attributen; Aktionen über data-Attribute und einen Delegations-
 * Handler, keine Inline-Handler mit Werten. Ohne Alpine, im Stil der übrigen Reiter.
 */

const SEK = { ansicht: 'fuer-sie', filter: {}, csrf: '', daten: null };

const SEK_ANSICHTEN = [
  ['fuer-sie', 'Für Sie'], ['in-arbeit', 'In Arbeit'], ['weitere', 'Weitere offen'], ['kenntnis', 'Kenntnis'],
  ['ruhend', 'Ruhend'], ['erledigt', 'Erledigt'], ['alle', 'Alle'],
];
const SEK_STATUS = { offen: 'offen', wartet: 'wartet', ruhend: 'ruhend', freigegeben: 'freigegeben – cc arbeitet', erledigt: 'erledigt', abgelegt: 'abgelegt' };
const SEK_SCHRITT = { offen: 'wartet auf Ihre Freigabe', freigegeben: 'freigegeben', uebergeben: 'an cc übergeben', pruefen: 'Ergebnis prüfen', erledigt: 'erledigt', abgelehnt: 'abgelehnt', erloschen: 'erloschen' };
const SEK_EREIGNIS = { kommentar: 'Kommentar', anweisung: 'Anweisung', entscheidung: 'Entscheidung', freigabe: 'Freigabe', ablehnung: 'Ablehnung',
  uebergabe: 'Übergabe an cc', ergebnis: 'Ergebnis', abschluss: 'Abschluss', besprochen: 'Besprochen', statuswechsel: 'Statuswechsel', wiedervorlage: 'Wiedervorlage' };
const SEK_FEHLER = {
  STALE_ENTITY: 'Der Vorgang hat sich seit der Vorschau geändert. Bitte den neuen Stand ansehen und erneut freigeben.',
  BODY_CHANGED: 'Der Inhalt hat sich seit der Vorschau geändert. Bitte erneut ansehen.',
  TOKEN_USED: 'Diese Freigabe wurde bereits eingelöst.',
  TOKEN_EXPIRED: 'Die Vorschau ist abgelaufen (5 Minuten). Bitte erneut ansehen.',
  TOKEN_SUPERSEDED: 'Die Vorschau wurde durch eine neuere ersetzt. Bitte erneut ansehen.',
  SCHRITT_NICHT_OFFEN: 'Dieser Schritt ist nicht mehr offen.',
  AKTE_FEHLT: 'Die Vorgangsakte ist noch nicht in der Datenbank (Übernahme ausstehend).',
};

function sekDatum(iso) {
  if (!iso) return '–';
  const [j, m, t] = String(iso).slice(0, 10).split('-');
  return t && m && j ? `${t}.${m}.${j}` : String(iso);
}
function sekEuro(n) {
  return n === null || n === undefined ? '' : Number(n).toLocaleString('de-DE', { maximumFractionDigits: 0 }) + ' €';
}
function sekHeute() { return new Date().toISOString().slice(0, 10); }

/** Schreibende Anfrage mit CSRF (Token erst nach dem ersten Datenabruf holen, wie snow.js). */
async function sekSchreiben(url, body, extraHeader) {
  const holeToken = async () => (await apiFetch('/api/csrf-refresh')).token;
  if (!SEK.csrf) SEK.csrf = await holeToken();
  const senden = (token) => fetch('/dashboard' + url + '?token=' + encodeURIComponent(TOKEN), {
    method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', 'X-CSRF-Token': token }, extraHeader || {}),
    body: JSON.stringify(body || {}),
  });
  let res = await senden(SEK.csrf);
  if (res.status === 403) {
    const probe = await res.clone().json().catch(() => ({}));
    /* Nur ein CSRF-Fehler wird mit frischem Token wiederholt — ein abgewiesener Freigabe-Token nie. */
    if (!probe.code) { SEK.csrf = await holeToken(); res = await senden(SEK.csrf); }
  }
  if (res.status === 401) { logout(); throw new Error('401'); }
  const daten = await res.json().catch(() => ({}));
  if (!res.ok) {
    const text = typeof daten.error === 'object' && daten.error ? daten.error.message : daten.error;   // CSRF-Fehler sind verschachtelt
    const e = new Error(SEK_FEHLER[daten.code] || text || ('HTTP ' + res.status));
    e.code = daten.code;
    throw e;
  }
  return daten;
}

function sekAdresse(vorgang) {
  const url = new URL(window.location.href);
  url.searchParams.set('tab', 'sekretariat');
  url.searchParams.delete('token');
  if (vorgang) url.searchParams.set('vorgang', vorgang); else url.searchParams.delete('vorgang');
  history.replaceState({ tab: 'sekretariat' }, '', url.pathname + url.search);
}

async function loadSekretariat() {
  const v = new URLSearchParams(location.search).get('vorgang');
  if (v) return sekDetail(v);
  return sekListe();
}

// ── Liste ────────────────────────────────────────────────────────────────

function sekFilterleiste(d) {
  const f = SEK.filter;
  const opt = (werte, aktuell, leer) => `<option value="">${leer}</option>` + werte.map((w) => {
    const wert = typeof w === 'string' ? w : w.wert;
    const text = typeof w === 'string' ? w : `${w.wert}) ${w.text}`;
    return `<option value="${esc(wert)}"${wert === aktuell ? ' selected' : ''}>${esc(text)}</option>`;
  }).join('');
  return `
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <select data-sek-filter="objekt" aria-label="Objekt">${opt(d.filterwerte.objekte, f.objekt, 'alle Objekte')}</select>
      <select data-sek-filter="mandant" aria-label="Mandant">${opt(d.filterwerte.mandanten, f.mandant, 'alle Mandanten')}</select>
      <select data-sek-filter="vorschlag" aria-label="Art">${opt(d.filterwerte.vorschlaege, f.vorschlag, 'alle Arten')}</select>
      <label style="font-size:13px">Frist bis <input type="date" data-sek-filter="frist_bis" value="${esc(f.frist_bis || '')}"></label>
      <select data-sek-filter="wartetage" aria-label="Wartezeit">
        ${[['', 'jede Wartezeit'], ['7', '≥ 7 Tage'], ['14', '≥ 14 Tage'], ['30', '≥ 30 Tage']]
          .map(([w, t]) => `<option value="${w}"${String(f.wartetage || '') === w ? ' selected' : ''}>${t}</option>`).join('')}
      </select>
      <input type="search" data-sek-filter="q" placeholder="Suche" value="${esc(f.q || '')}" style="min-width:140px">
    </div>`;
}

function sekZeile(z) {
  const frist = z.frist ? `<span>Frist ${esc(sekDatum(z.frist))}</span>`
    : z.fristAbgelaufen ? `<span style="color:var(--danger,#b42318)">Frist abgelaufen ${esc(sekDatum(z.fristAbgelaufen))}</span>` : '';
  const schritt = z.schritt ? `<span class="badge">${esc(SEK_SCHRITT[z.schritt.status] || z.schritt.status)}</span>` : '';
  const freigabe = z.schritt && z.schritt.status === 'offen' && z.schritt.art === 'freigabe'
    ? `<button class="btn btn-primary" data-sek-aktion="freigeben-start" data-vorgang="${esc(z.kurz || z.kennung)}" data-schritt="${z.schritt.id}">Freigeben</button>` : '';
  return `
    <div class="card" style="padding:12px 14px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <a href="#" data-sek-aktion="oeffnen" data-vorgang="${esc(z.kurz || z.kennung)}" style="font-weight:600">${esc(z.kurz || z.kennung)}</a>
        <span class="wiki-meta">${esc(z.vorschlag)}) ${esc(z.vorschlagText)}${z.absender ? ' · Absender ' + esc(z.absender) : ''}</span>
      </div>
      <div style="margin:2px 0 6px">${esc(z.titel)}</div>
      <div class="wiki-meta" style="display:flex;gap:10px;flex-wrap:wrap">
        ${frist}${z.betrag ? `<span>${esc(sekEuro(z.betrag))}</span>` : ''}<span>seit ${z.wartetage} Tagen unverändert</span>${schritt}
      </div>
      <div style="margin-top:6px;font-size:13px;white-space:pre-wrap">${esc(String(z.naechsterSchritt || '').slice(0, 280))}${String(z.naechsterSchritt || '').length > 280 ? '…' : ''}</div>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        ${freigabe}
        ${['offen', 'wartet'].includes(z.status) ? `<button class="btn" data-sek-aktion="liste-erledigt" data-vorgang="${esc(z.kurz || z.kennung)}" title="Aus der Übersicht nehmen; unter „Erledigt“ jederzeit wieder zu öffnen">Erledigt</button>` : ''}
      </div>
    </div>`;
}

async function sekListe() {
  sekAdresse(null);
  const c = document.getElementById('content');
  const q = new URLSearchParams({ ansicht: SEK.ansicht });
  for (const [k, w] of Object.entries(SEK.filter)) if (w) q.set(k, w);
  let d;
  try { d = await apiFetch('/api/sekretariat/vorgaenge?' + q.toString()); }
  catch (e) {
    c.innerHTML = '<div class="empty">Sekretariat nicht erreichbar: ' + esc(e.message === 'HTTP 503' ? SEK_FEHLER.AKTE_FEHLT : netzFehlerText(e)) + '</div>';
    return;
  }
  SEK.daten = d;
  const pillen = SEK_ANSICHTEN.map(([id, text]) =>
    `<button class="nav-pill${id === SEK.ansicht ? ' active' : ''}" data-sek-aktion="ansicht" data-ansicht="${id}">${text} <b>${d.zaehler[id] ?? 0}</b></button>`).join('');
  c.innerHTML = `
    <div class="card" style="padding:14px 16px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
        <button class="btn btn-primary" data-sek-aktion="aktualisieren" title="Alle Postfächer und Ablagen jetzt durchsuchen (sonst stündlich um :07)">↻ Aktualisieren</button>
        <button class="btn" data-sek-aktion="konten" title="Zum Banking: „Abgleich jetzt…“ je Bank (mit pushTAN)">Konten abrufen →</button>
        <span id="sekAktualisierenStand" class="wiki-meta" role="status"></span>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">${pillen}</div>
      ${sekFilterleiste(d)}
      <div class="system-hinweis" style="margin-top:8px">Sortiert nach Dringlichkeit: abgelaufene Frist, nächste Frist, Betrag, Wartezeit.
        Freigaben gelten einmal und nur für den gezeigten Stand; Mails werden nur als Entwurf angelegt.</div>
    </div>
    <div id="sekListeMeldung" class="wiki-meta" role="status" style="margin:4px 2px"></div>
    <div id="sekListe">${d.vorgaenge.length ? d.vorgaenge.map(sekZeile).join('') : '<div class="empty">Keine Vorgänge in dieser Ansicht.</div>'}</div>`;
  const lu = document.getElementById('lastUpdate');
  if (lu) lu.textContent = 'Stand: ' + new Date().toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  sekLaufStandZeigen();
}

/* Owner 03.12.2026: „Erledigt“ direkt in der Übersicht — für Dinge, die nicht hier behandelt
   werden sollen. Gleicher Weg wie im Detail (Ereignis „erledigt“, Verlauf + Audit), umkehrbar
   über Ansicht „Erledigt“ → Titel anklicken → „Wieder öffnen“. */
async function sekListeErledigt(knopf) {
  const kurz = knopf.dataset.vorgang;
  knopf.disabled = true;
  try {
    await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/ereignis`, { art: 'erledigt', text: 'in der Übersicht als erledigt markiert' });
    await sekListe();
    const m = document.getElementById('sekListeMeldung');
    if (m) m.textContent = `${kurz} ist erledigt. Rückgängig: Ansicht „Erledigt“ → Titel anklicken → „Wieder öffnen“.`;
  } catch (e) {
    knopf.disabled = false;
    const m = document.getElementById('sekListeMeldung');
    if (m) m.textContent = `${kurz}: nicht gespeichert – ${e.message}`;
  }
}

/* Owner 03.12.2026: „Aktualisieren“ startet den Stundenlauf sofort (alle Postfächer und
   Ablagen, nur lesend) und lädt die Liste neu, sobald er fertig ist. Banken nicht: dafür
   „Konten abrufen →“ (Banking, Abgleich je Bank mit pushTAN). */
function sekLaufStandText(s) {
  return s && s.letztesEnde ? 'Zuletzt durchsucht: ' + fmtDT(s.letztesEnde) + (s.ergebnis && s.ergebnis !== 'success' ? ' (mit Fehler)' : '') : '';
}
async function sekLaufStandZeigen() {
  const z = document.getElementById('sekAktualisierenStand');
  if (!z || SEK.aktualisiertLaeuft) return;
  try { z.textContent = sekLaufStandText(await apiFetch('/api/sekretariat/aktualisieren')); } catch { /* nur Anzeige */ }
}
async function sekAktualisieren(knopf) {
  const z = document.getElementById('sekAktualisierenStand');
  knopf.disabled = true;
  SEK.aktualisiertLaeuft = true;
  let r;
  try { r = await sekSchreiben('/api/sekretariat/aktualisieren', {}); }
  catch (e) { SEK.aktualisiertLaeuft = false; knopf.disabled = false; if (z) z.textContent = 'Nicht gestartet: ' + e.message; return; }
  if (!r.gestartet && r.grund === 'gerade gelaufen') {
    SEK.aktualisiertLaeuft = false; knopf.disabled = false;
    if (z) z.textContent = 'Eben erst durchsucht (' + fmtDT(r.letzterStart) + ') – Liste ist aktuell.';
    await sekListe();
    return;
  }
  const start = Date.now();
  if (z) z.textContent = 'Postfächer und Ablagen werden durchsucht … (meist unter einer Minute)';
  for (let i = 0; i < 60; i++) {   // höchstens 5 Minuten
    await new Promise((ok) => setTimeout(ok, 5000));
    let s;
    try { s = await apiFetch('/api/sekretariat/aktualisieren'); } catch { continue; }
    if (!s.laeuft) {
      SEK.aktualisiertLaeuft = false;
      await sekListe();
      const z2 = document.getElementById('sekAktualisierenStand');
      if (z2) z2.textContent = (s.ergebnis === 'success' ? 'Aktualisiert: ' : 'Lauf mit Fehler beendet: ') + fmtDT(s.letztesEnde || new Date().toISOString())
        + ' (' + Math.round((Date.now() - start) / 1000) + ' s)';
      return;
    }
  }
  SEK.aktualisiertLaeuft = false; knopf.disabled = false;
  if (z) z.textContent = 'Der Lauf dauert länger als üblich – die Liste wird mit dem nächsten Öffnen aktuell.';
}

// ── Detail ───────────────────────────────────────────────────────────────

function sekZeitleiste(z) {
  if (z.typ === 'element') {
    return `<li><span class="wiki-meta">${esc(fmtDT(z.zeit))} · ${esc(z.quelle)} · ${esc(z.von || '')}</span><br>
      <b>${esc(z.titel)}</b>${z.vorschlag ? ` <span class="wiki-meta">(${esc(z.vorschlag)})</span>` : ''}
      ${z.erwartet ? `<div style="font-size:13px">Erwartet: ${esc(z.erwartet)}${z.bis ? ' bis ' + esc(sekDatum(z.bis)) : ''}</div>` : ''}</li>`;
  }
  return `<li><span class="wiki-meta">${esc(fmtDT(z.zeit))} · ${esc(z.kanal)} · ${esc(z.akteur)}</span><br>
    <b>${esc(SEK_EREIGNIS[z.art] || z.art)}</b>${z.text ? ': <span style="white-space:pre-wrap">' + esc(z.text) + '</span>' : ''}
    ${z.auftragNr ? `<div class="wiki-meta">Auftrag ${esc(z.auftragNr)}</div>` : ''}</li>`;
}

function sekSchrittKarte(kurz, s, anweisungen = []) {
  const offen = s.status === 'offen' && s.art === 'freigabe';
  return `
    <div class="card" style="padding:12px 14px;border-left:3px solid ${offen ? 'var(--accent,#2563eb)' : 'var(--border,#ddd)'}">
      <div><b>Schritt ${s.id}: ${s.art === 'freigabe' ? 'Auftrag an cc freigeben (Mailentwurf)' : esc(s.art)}</b>
        <span class="badge">${esc(SEK_SCHRITT[s.status] || s.status)}</span></div>
      ${offen ? `<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        <button class="btn btn-primary" data-sek-aktion="freigeben-start" data-vorgang="${esc(kurz)}" data-schritt="${s.id}">Freigeben</button>
        <button class="btn" data-sek-aktion="ablehnen" data-vorgang="${esc(kurz)}" data-schritt="${s.id}">Ablehnen…</button></div>
        ${anweisungen.length ? `<div class="system-hinweis" style="margin-top:8px">Ihre Anweisung ${anweisungen.map((a) => '„' + esc(a) + '“').join(', ')} geht mit in den Auftrag und hat Vorrang vor „Nächster Schritt“. Den Absender (bei Kündigung/Vertrag A) und den genauen Auftrag zeigt „Freigeben“.</div>` : ''}
        <div id="sekVorschau-${s.id}"></div>` : ''}
    </div>`;
}

async function sekDetail(schluessel) {
  sekAdresse(schluessel);
  const c = document.getElementById('content');
  let d;
  try { d = await apiFetch('/api/sekretariat/vorgaenge/' + encodeURIComponent(schluessel)); }
  catch (e) {
    c.innerHTML = '<div class="empty">Vorgang nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>' +
      '<button class="btn" data-sek-aktion="zurueck">Zur Liste</button>';
    return;
  }
  const v = d.vorgang;
  const kurz = v.kurz || v.kennung;
  const docs = (d.dokumente || []).map((x) => {
    const href = x.spWebUrl || '';
    return `<li>${href.startsWith('https://') ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(x.label || x.spName || 'Dokument')}</a>` : esc(x.label || x.localName || 'Dokument')}</li>`;
  }).join('');
  const offen = ['offen', 'wartet'].includes(v.status);
  c.innerHTML = `
    <div style="margin-bottom:8px;display:flex;gap:8px"><button class="btn" data-sek-aktion="zurueck">← Zur Liste</button>
      <button class="btn" data-sek-aktion="naechster" data-vorgang="${esc(kurz)}" title="Nächster Vorgang in der Reihenfolge der Liste">Nächster Vorgang →</button></div>
    <div class="card" style="padding:16px">
      <h3 style="font-size:16px;margin:0 0 4px">${esc(kurz)} <span class="badge">${esc(SEK_STATUS[v.status] || v.status)}</span></h3>
      <div>${esc(v.titel)}</div>
      <div class="wiki-meta" style="margin-top:4px">${esc(v.objekt || (v.mandant ? 'Mandant ' + v.mandant : 'ohne Objekt'))} · ${esc(v.vorschlag)}) ${esc(v.vorschlagText)}
        ${v.absender ? ' · Absender ' + esc(v.absender) : ''} · Frist ${esc(sekDatum(v.frist || v.fristAbgelaufen))} · Kennung ${esc(v.kennung)}</div>
      ${v.verweis ? `<div class="system-hinweis">Verweis: ${esc(v.verweis)}</div>` : ''}
      <div style="margin-top:10px"><b>Nächster Schritt</b><div style="white-space:pre-wrap;font-size:14px">${esc(v.naechsterSchritt)}</div></div>
    </div>
    ${d.schritte.filter((s) => s.status !== 'erloschen').map((s) => sekSchrittKarte(kurz, s, (d.zeitleiste || []).filter((z) => z.typ === 'ereignis' && z.art === 'anweisung' && z.text).map((z) => z.text))).join('')}
    <div class="card" style="padding:14px 16px">
      <b>Ihre Notiz</b>
      <textarea id="sekText" rows="3" style="width:100%;margin-top:6px" placeholder="Kommentar (nur Notiz) oder Anweisung an cc (z. B. „Vertrag kündigen“) — eine Anweisung wird erst mit „Freigeben“ und „Freigabe bestätigen“ ausgeführt"></textarea>
      <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;align-items:center">
        <button class="btn" data-sek-aktion="ereignis" data-art="kommentar" data-vorgang="${esc(kurz)}">Kommentar</button>
        <button class="btn" data-sek-aktion="ereignis" data-art="anweisung" data-vorgang="${esc(kurz)}" title="Geht in den Auftrag an cc">Anweisung</button>
        <span style="flex:1"></span>
        <input type="date" id="sekDatum" min="${sekHeute()}" aria-label="Wiedervorlage">
        <button class="btn" data-sek-aktion="ereignis" data-art="wiedervorlage" data-vorgang="${esc(kurz)}">Wiedervorlage</button>
      </div>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        ${offen ? `<button class="btn" data-sek-aktion="ereignis" data-art="erledigt" data-vorgang="${esc(kurz)}">Erledigt</button>
                   <button class="btn" data-sek-aktion="ereignis" data-art="ruhend" data-vorgang="${esc(kurz)}">Ruhen lassen</button>` : ''}
        ${['ruhend', 'erledigt'].includes(v.status) ? `<button class="btn" data-sek-aktion="ereignis" data-art="aufwecken" data-vorgang="${esc(kurz)}">Wieder öffnen</button>` : ''}
      </div>
      <div id="sekMeldung" class="wiki-meta" role="status" style="margin-top:6px"></div>
    </div>
    ${docs ? `<div class="card" style="padding:14px 16px"><b>Dokumente</b><ul style="margin:6px 0;padding-left:20px">${docs}</ul></div>` : ''}
    <div class="card" style="padding:14px 16px"><b>Verlauf</b>
      <ul style="margin:6px 0;padding-left:18px;display:flex;flex-direction:column;gap:8px">${d.zeitleiste.map(sekZeitleiste).join('')}</ul></div>`;
}

/* Owner 03.12.2026: „Nächster Vorgang →“ neben „Zur Liste“. Reihenfolge = aktuelle Liste
   (Ansicht, Filter, Dringlichkeit). Die Liste wird frisch geholt, damit ein eben erledigter
   Vorgang nicht mehr mitzählt; steht der aktuelle nicht (mehr) darin, geht es zum ersten. */
async function sekNaechster(knopf) {
  const kurz = knopf.dataset.vorgang;
  knopf.disabled = true;
  const vorher = (SEK.daten?.vorgaenge || []).map((z) => z.kurz || z.kennung);
  const q = new URLSearchParams({ ansicht: SEK.ansicht });
  for (const [k, w] of Object.entries(SEK.filter)) if (w) q.set(k, w);
  let liste;
  try { SEK.daten = await apiFetch('/api/sekretariat/vorgaenge?' + q.toString()); liste = SEK.daten.vorgaenge.map((z) => z.kurz || z.kennung); }
  catch (e) { knopf.disabled = false; knopf.textContent = 'Nächster Vorgang → (Liste nicht abrufbar)'; return; }
  let i = liste.indexOf(kurz);
  let ziel = i >= 0 ? liste[i + 1] : null;
  if (i < 0) {   // aktueller Vorgang ist nicht mehr in der Liste (z. B. erledigt): Nachfolger aus der alten Reihenfolge
    const alt = vorher.indexOf(kurz);
    ziel = alt >= 0 ? vorher.slice(alt + 1).find((k) => liste.includes(k)) : liste[0];
  }
  if (!ziel) { knopf.textContent = 'Letzter Vorgang dieser Ansicht'; return; }   // bleibt gesperrt
  window.scrollTo(0, 0);
  await sekDetail(ziel);
}

// ── Freigabe ─────────────────────────────────────────────────────────────

async function sekFreigabeStart(kurz, schritt) {
  if (new URLSearchParams(location.search).get('vorgang') !== kurz) await sekDetail(kurz);
  const ziel = document.getElementById('sekVorschau-' + schritt);
  if (!ziel) return;
  ziel.innerHTML = '<div class="spinner">Vorschau…</div>';
  let p;
  try { p = await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/schritte/${schritt}/vorschau`, {}); }
  catch (e) { ziel.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; return; }
  SEK.vorschau = { kurz, schritt, token: p.token, body: p.body };
  const i = p.inhalt || {};
  ziel.innerHTML = `
    <div style="margin-top:10px;padding:10px;border:1px solid var(--border,#ddd);border-radius:8px">
      <b>Sie geben genau das frei:</b>
      <div style="font-size:14px;margin-top:4px">Mailentwurf zu <b>${esc(i.kurz || i.vorgang)}</b> · Absender ${esc(p.absender || i.absender || 'B')}</div>
      ${(p.hinweise || []).length ? `<div style="margin:6px 0"><b>Ihre Anweisung${p.hinweise.length > 1 ? 'en' : ''}:</b><ul style="margin:2px 0;padding-left:20px">${p.hinweise.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></div>` : ''}
      <div style="white-space:pre-wrap;font-size:14px;margin:6px 0"><span class="wiki-meta">Laut Akte:</span> ${esc(i.naechsterSchritt)}</div>
      <details><summary>Auftrag an cc ansehen</summary><pre style="white-space:pre-wrap;font-size:12px">${esc(p.auftrag)}</pre></details>
      <div class="wiki-meta">Gültig bis ${esc(fmtTime(p.expires_at))} Uhr, einmal. Es wird nur ein Entwurf angelegt, nichts gesendet.</div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <button class="btn btn-primary" data-sek-aktion="freigeben-jetzt">Freigabe bestätigen</button>
        <button class="btn" data-sek-aktion="freigeben-abbrechen" data-schritt="${schritt}">Abbrechen</button>
      </div>
    </div>`;
}

async function sekFreigabeJetzt(knopf) {
  const v = SEK.vorschau;
  if (!v) return;
  knopf.disabled = true;   // gegen Doppelklick; der Core weist einen zweiten ohnehin ab
  const ziel = document.getElementById('sekVorschau-' + v.schritt);
  try {
    const r = await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(v.kurz)}/schritte/${v.schritt}/freigeben`, v.body, { 'X-Approval-Token': v.token });
    SEK.vorschau = null;
    await sekDetail(v.kurz);
    const m = document.getElementById('sekMeldung');
    if (m) m.textContent = `Freigegeben. Auftrag ${r.auftrag} ist bei cc; das Ergebnis erscheint hier als „Ergebnis prüfen“.`;
  } catch (e) {
    SEK.vorschau = null;
    if (ziel) ziel.innerHTML = '<div class="empty" style="color:var(--danger,#b42318)">' + esc(e.message) + '</div>';
    if (['STALE_ENTITY', 'BODY_CHANGED', 'SCHRITT_NICHT_OFFEN', 'TOKEN_USED'].includes(e.code)) {
      setTimeout(() => sekDetail(v.kurz).then(() => {
        const m = document.getElementById('sekMeldung');
        if (m) m.textContent = e.message;
      }), 1200);
    }
  }
}

// ── Ereignisse ───────────────────────────────────────────────────────────

async function sekEreignis(kurz, art) {
  const text = (document.getElementById('sekText') || {}).value || '';
  const datum = (document.getElementById('sekDatum') || {}).value || '';
  const m = document.getElementById('sekMeldung');
  if ((art === 'kommentar' || art === 'anweisung') && !text.trim()) { if (m) m.textContent = 'Bitte zuerst einen Text eingeben.'; return; }
  if (art === 'wiedervorlage' && !datum) { if (m) m.textContent = 'Bitte ein Datum für die Wiedervorlage wählen.'; return; }
  try {
    await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/ereignis`, { art, text, datum: datum || undefined });
    await sekDetail(kurz);
    /* Owner-Befund 03.12.2026 (Vodafone): Eine Anweisung allein löst nichts aus. Ist ein
       Freigabeschritt offen, gleich die Vorschau öffnen — erst „Freigabe bestätigen“ schickt den Auftrag. */
    if (art === 'anweisung') {
      const knopf = document.querySelector('[data-sek-aktion="freigeben-start"]');
      const m2 = document.getElementById('sekMeldung');
      if (knopf) {
        await sekFreigabeStart(kurz, Number(knopf.dataset.schritt));
        if (m2) m2.textContent = 'Anweisung gespeichert. Ausgeführt wird sie erst mit „Freigabe bestätigen“ (oben, im blauen Kasten); dann wechselt der Vorgang nach „In Arbeit“.';
        document.getElementById('sekVorschau-' + knopf.dataset.schritt)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (m2) m2.textContent = 'Anweisung gespeichert.';
    }
  } catch (e) { if (m) m.textContent = 'Nicht gespeichert: ' + e.message; }
}

async function sekAblehnen(kurz, schritt) {
  const grund = (document.getElementById('sekText') || {}).value || '';
  const m = document.getElementById('sekMeldung');
  if (!grund.trim()) { if (m) m.textContent = 'Zum Ablehnen bitte im Notizfeld kurz begründen.'; document.getElementById('sekText')?.focus(); return; }
  try {
    await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/schritte/${schritt}/ablehnen`, { grund });
    await sekDetail(kurz);
  } catch (e) { if (m) m.textContent = 'Nicht gespeichert: ' + e.message; }
}

// ── Ein Handler für alle Aktionen (Delegation) ──────────────────────────

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-sek-aktion]');
  if (!el || typeof currentTab === 'undefined' || currentTab !== 'sekretariat') return;
  ev.preventDefault();
  const a = el.dataset.sekAktion;
  if (a === 'ansicht') { SEK.ansicht = el.dataset.ansicht; sekListe(); }
  else if (a === 'oeffnen') sekDetail(el.dataset.vorgang);
  else if (a === 'zurueck') sekListe();
  else if (a === 'naechster') sekNaechster(el);
  else if (a === 'aktualisieren') sekAktualisieren(el);
  else if (a === 'konten') showTab('banking');
  else if (a === 'freigeben-start') sekFreigabeStart(el.dataset.vorgang, Number(el.dataset.schritt));
  else if (a === 'freigeben-jetzt') sekFreigabeJetzt(el);
  else if (a === 'freigeben-abbrechen') { SEK.vorschau = null; const z = document.getElementById('sekVorschau-' + el.dataset.schritt); if (z) z.innerHTML = ''; }
  else if (a === 'ablehnen') sekAblehnen(el.dataset.vorgang, Number(el.dataset.schritt));
  else if (a === 'ereignis') sekEreignis(el.dataset.vorgang, el.dataset.art);
  else if (a === 'liste-erledigt') sekListeErledigt(el);
});

let sekSuchTimer = null;
document.addEventListener('change', (ev) => {
  const el = ev.target.closest('[data-sek-filter]');
  if (!el || currentTab !== 'sekretariat') return;
  SEK.filter[el.dataset.sekFilter] = el.value;
  sekListe();
});
document.addEventListener('input', (ev) => {
  const el = ev.target.closest('[data-sek-filter="q"]');
  if (!el || currentTab !== 'sekretariat') return;
  clearTimeout(sekSuchTimer);
  sekSuchTimer = setTimeout(() => { SEK.filter.q = el.value; sekListe().then(() => {
    const neu = document.querySelector('[data-sek-filter="q"]');
    if (neu) { neu.focus(); neu.setSelectionRange(neu.value.length, neu.value.length); }
  }); }, 350);
});
