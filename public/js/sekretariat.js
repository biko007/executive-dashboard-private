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
/* Ruhende Vorgänge lassen sich direkt als erledigt markieren (Owner 07.12.2026); der Core nimmt „erledigt“ aus jedem Status an. */

const SEK_ANSICHTEN = [
  ['fuer-sie', 'Für Sie'], ['in-arbeit', 'In Arbeit'], ['weitere', 'Weitere offen'], ['kenntnis', 'Kenntnis'],
  ['ruhend', 'Ruhend'], ['erledigt', 'Erledigt'], ['alle', 'Alle'],
];
const SEK_STATUS = { offen: 'offen', wartet: 'wartet', ruhend: 'ruhend', freigegeben: 'freigegeben – cc arbeitet', erledigt: 'erledigt', abgelegt: 'abgelegt' };
const SEK_SCHRITT = { offen: 'wartet auf Ihre Freigabe', freigegeben: 'freigegeben', uebergeben: 'an cc übergeben', pruefen: 'Ergebnis prüfen', erledigt: 'erledigt', abgelehnt: 'abgelehnt', erloschen: 'erloschen' };
const SEK_EREIGNIS = { kommentar: 'Kommentar', anweisung: 'Anweisung', entscheidung: 'Entscheidung', freigabe: 'Freigabe', ablehnung: 'Ablehnung',
  uebergabe: 'Übergabe an cc', ergebnis: 'Ergebnis', abschluss: 'Abschluss', besprochen: 'Besprochen', statuswechsel: 'Statuswechsel', wiedervorlage: 'Wiedervorlage',
  bezug: 'Bezug', vermerk: 'Abschlussvermerk' };
/* Gedächtnis (Owner 03.12.2026): Arten der Bezüge in der Reihenfolge der Akten-Übersicht. */
const SEK_BEZUG_ARTEN = [['objekt', 'Objekte'], ['einheit', 'Einheiten'], ['fahrzeug', 'Fahrzeuge'], ['vertrag', 'Verträge'],
  ['thema', 'Themen'], ['person', 'Personen'], ['firma', 'Firmen']];
const SEK_BEZUG_ART = Object.fromEntries([['objekt', 'Objekt'], ['einheit', 'Einheit'], ['fahrzeug', 'Fahrzeug'], ['vertrag', 'Vertrag'],
  ['thema', 'Thema'], ['person', 'Person'], ['firma', 'Firma']]);
const SEK_FEHLER = {
  STALE_ENTITY: 'Der Vorgang hat sich seit der Vorschau geändert. Bitte den neuen Stand ansehen und erneut freigeben.',
  BODY_CHANGED: 'Der Inhalt hat sich seit der Vorschau geändert. Bitte erneut ansehen.',
  TOKEN_USED: 'Diese Freigabe wurde bereits eingelöst.',
  TOKEN_EXPIRED: 'Die Vorschau ist abgelaufen (5 Minuten). Bitte erneut ansehen.',
  TOKEN_SUPERSEDED: 'Die Vorschau wurde durch eine neuere ersetzt. Bitte erneut ansehen.',
  SCHRITT_NICHT_OFFEN: 'Dieser Schritt ist nicht mehr offen.',
  AKTE_FEHLT: 'Die Vorgangsakte ist noch nicht in der Datenbank (Übernahme ausstehend).',
};

/* Owner 08.12.2026: Bis der Umgang vertraut ist, steht unter den Knöpfen, was sie bewirken. */
const SEK_KNOPF_HINWEIS = '<b>Ruhen lassen:</b> aus „Für Sie“ nehmen – Fristen im Briefing und Belegautomatik laufen weiter, neue Post holt den Vorgang zurück. '
  + '<b>Erledigt:</b> abschließen – keine Fristen und Buchungen mehr, Abschlussvermerk für die Akte; nur relevante neue Post öffnet ihn wieder.';

/* Owner 08.12.2026: Absender ausgeschrieben statt „A/B“. */
function sekAbsenderText(a) {
  if (!a) return '';
  if (a === 'A') return 'als Jürgen Bickel';
  if (String(a).startsWith('B')) return 'als Hans Dampf (Agent)' + (/Postfach fehlt/.test(a) ? ' – aus Ihrem Postfach' : '');
  return String(a);
}
/* Was „Freigeben“ auslöst — je Vorschlag in einem Satz; cc in Klammern als immer gleiche Mechanik. */
const SEK_FREIGABE_FOLGE = {
  a: 'Beleg wird abgelegt und gebucht (cc)',
  b: 'Fakten werden in bikosoc eingetragen (cc)',
  c: 'Mailentwurf wird angelegt – senden Sie selbst',
  d: 'Frist bzw. Termin wird angelegt (cc)',
  e: 'Entwurf für Reklamation/Widerspruch wird angelegt – senden Sie selbst',
  f: 'wird zur Kenntnis abgelegt (cc)',
};
function sekFreigabeFolge(vorschlag, absender) {
  const t = SEK_FREIGABE_FOLGE[vorschlag] || 'Auftrag wird ausgeführt (cc)';
  return ['c', 'e'].includes(vorschlag) && absender ? t.replace(' – senden', ' ' + sekAbsenderText(absender) + ' – senden') : t;
}
/* Kurzbezeichnung und Titel nicht zweimal fast gleich untereinander (Owner 08.12.2026). */
function sekFastGleich(a, b) {
  const n = (x) => String(x || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
  const x = n(a), y = n(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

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

function sekAdresse(vorgang, akte) {
  const url = new URL(window.location.href);
  url.searchParams.set('tab', 'sekretariat');
  url.searchParams.delete('token');
  if (vorgang) url.searchParams.set('vorgang', vorgang); else url.searchParams.delete('vorgang');
  if (akte) url.searchParams.set('akte', akte); else url.searchParams.delete('akte');
  url.searchParams.delete('akten');
  history.replaceState({ tab: 'sekretariat' }, '', url.pathname + url.search);
}

async function loadSekretariat() {
  const p = new URLSearchParams(location.search);
  if (p.get('vorgang')) return sekDetail(p.get('vorgang'));
  if (p.get('akte')) return sekAkte(p.get('akte'));
  if (p.get('akten') !== null) return sekAkten();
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
    <div class="filterleiste" style="margin-top:10px">
      <select data-sek-filter="objekt" aria-label="Objekt">${opt(d.filterwerte.objekte, f.objekt, 'alle Objekte')}</select>
      <select data-sek-filter="mandant" aria-label="Mandant">${opt(d.filterwerte.mandanten, f.mandant, 'alle Mandanten')}</select>
      <select data-sek-filter="vorschlag" aria-label="Art">${opt(d.filterwerte.vorschlaege, f.vorschlag, 'alle Arten')}</select>
      <label class="filterleiste-feld">Frist bis <input type="date" data-sek-filter="frist_bis" value="${esc(f.frist_bis || '')}"></label>
      <select data-sek-filter="wartetage" aria-label="Wartezeit">
        ${[['', 'jede Wartezeit'], ['7', '≥ 7 Tage'], ['14', '≥ 14 Tage'], ['30', '≥ 30 Tage']]
          .map(([w, t]) => `<option value="${w}"${String(f.wartetage || '') === w ? ' selected' : ''}>${t}</option>`).join('')}
      </select>
      <select data-sek-filter="delegiert" aria-label="Delegiert">
        ${[['', 'Delegation: alle'], ['alle', 'delegiert (alle)'], ['keine', 'nicht delegiert'],
           ...(d.filterwerte.personen || []).map((p) => [p.wert, `an ${p.text} (${p.anzahl})`])]
          .map(([w, t]) => `<option value="${esc(w)}"${(f.delegiert || '') === w ? ' selected' : ''}>${esc(t)}</option>`).join('')}
      </select>
      <input type="search" data-sek-filter="q" placeholder="Suche" aria-label="Suche" value="${esc(f.q || '')}">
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
        <span class="wiki-meta">${esc(z.vorschlagText)}${['c', 'e'].includes(z.vorschlag) && z.absender ? ' · ' + esc(sekAbsenderText(z.absender)) : ''}</span>
      </div>
      ${sekFastGleich(z.kurz, z.titel) ? '' : `<div style="margin:2px 0 4px">${esc(z.titel)}</div>`}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 6px">
        ${z.objekt ? `<span class="badge" title="Objekt">${esc(z.objekt)}</span>` : z.mandant ? `<span class="badge" title="Mandant">${esc(z.mandant)}</span>` : ''}
        ${(z.bezuege || []).map((b) => `<span class="badge" title="${esc(SEK_BEZUG_ART[b.art] || b.art)}">${esc(SEK_BEZUG_ART[b.art] || b.art)}: ${esc(b.titel)}</span>`).join('')}
      </div>
      <div class="wiki-meta" style="display:flex;gap:10px;flex-wrap:wrap">
        ${frist}${z.betrag ? `<span>${esc(sekEuro(z.betrag))}</span>` : ''}<span>seit ${z.wartetage} Tagen unverändert</span>${schritt}
        ${z.delegiert ? `<span class="badge" title="delegiert am ${esc(sekDatum(z.delegiert.seit))}${z.delegiert.benachrichtigt ? ', mit Benachrichtigung' : ', nur Vermerk'}">→ ${esc(z.delegiert.name)}</span>` : ''}
      </div>
      <div style="margin-top:6px;font-size:14px;white-space:pre-wrap"><b>Nächster Schritt:</b> ${esc(String(z.naechsterSchritt || '').slice(0, 280))}${String(z.naechsterSchritt || '').length > 280 ? '…' : ''}</div>
      ${freigabe ? `<div class="wiki-meta" style="margin-top:4px">Bei „Freigeben“: ${esc(sekFreigabeFolge(z.vorschlag, z.absender))}. Vorher zeigt ein Fenster den genauen Auftrag.</div>` : ''}
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        ${freigabe}
        ${['offen', 'wartet', 'freigegeben'].includes(z.status) ? `<button class="btn" data-sek-aktion="liste-ruhend" data-vorgang="${esc(z.kurz || z.kennung)}" title="Aus „Für Sie“ nehmen; neue Post holt den Vorgang von selbst zurück">Ruhen lassen</button>` : ''}
        ${['offen', 'wartet', 'ruhend', 'freigegeben'].includes(z.status) ? `<button class="btn" data-sek-aktion="liste-erledigt" data-vorgang="${esc(z.kurz || z.kennung)}" title="Aus der Übersicht nehmen; unter „Erledigt“ jederzeit wieder zu öffnen">Erledigt</button>` : ''}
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
  /* Claude-Design-Hinweis 08.12.2026: Ansichten mit 0 Vorgängen ausblenden, die gewählte bleibt sichtbar. */
  const pillen = SEK_ANSICHTEN.filter(([id]) => id === SEK.ansicht || (d.zaehler[id] ?? 0) > 0).map(([id, text]) =>
    `<button class="nav-pill${id === SEK.ansicht ? ' active' : ''}" data-sek-aktion="ansicht" data-ansicht="${id}">${text} <b>${d.zaehler[id] ?? 0}</b></button>`).join('');
  c.innerHTML = `
    <div class="card" style="padding:14px 16px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
        <button class="btn btn-primary" data-sek-aktion="aktualisieren" title="Alle Postfächer und Ablagen jetzt durchsuchen (sonst stündlich um :07)">↻ Aktualisieren</button>
        <button class="btn" data-sek-aktion="konten" title="Zum Banking: „Abgleich jetzt…“ je Bank (mit pushTAN)">Konten abrufen →</button>
        <span id="sekAktualisierenStand" class="wiki-meta" role="status"></span>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">${pillen}
        <button class="nav-pill" data-sek-aktion="akten" title="Geschichte je Objekt, Fahrzeug, Vertrag, Thema …">📁 Akten</button>
        <button class="nav-pill" data-sek-aktion="auto-buchungen" title="Rechnungen und Kontobewegungen, die die Belegautomatik selbst gebucht hat">🧾 Automatisch gebucht</button></div>
      ${sekFilterleiste(d)}
      <div class="system-hinweis" style="margin-top:8px">Sortiert nach Dringlichkeit: abgelaufene Frist, nächste Frist, Betrag, Wartezeit.
        Freigaben gelten einmal und nur für den gezeigten Stand; Mails werden nur als Entwurf angelegt.
        <br>${SEK_KNOPF_HINWEIS}</div>
    </div>
    <div id="sekListeMeldung" class="wiki-meta" role="status" style="margin:4px 2px"></div>
    <div id="sekListe">${d.vorgaenge.length ? d.vorgaenge.map(sekZeile).join('') : '<div class="empty">Keine Vorgänge in dieser Ansicht.</div>'}</div>`;
  stamp();
  sekLaufStandZeigen();
}

/* Owner 03.12.2026: „Erledigt“ direkt in der Übersicht — für Dinge, die nicht hier behandelt
   werden sollen. Gleicher Weg wie im Detail (Ereignis „erledigt“, Verlauf + Audit), umkehrbar
   über Ansicht „Erledigt“ → Titel anklicken → „Wieder öffnen“. */
/* Owner 08.12.2026: auch „Ruhen lassen“ direkt in der Übersicht — z. B. für Kenntnis-Vorgänge, die sonst
   oben in „Für Sie“ stehen bleiben. Neue Post weckt einen ruhenden Vorgang von selbst (lauf.ts). */
async function sekListeErledigt(knopf, art = 'erledigt') {
  const kurz = knopf.dataset.vorgang;
  knopf.disabled = true;
  try {
    await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/ereignis`,
      { art, text: art === 'ruhend' ? 'in der Übersicht ruhen gelassen' : 'in der Übersicht als erledigt markiert' });
    await sekListe();
    const m = document.getElementById('sekListeMeldung');
    if (m) m.textContent = art === 'ruhend'
      ? `${kurz} ruht. Neue Post zum Vorgang holt ihn von selbst zurück; sonst: Ansicht „Ruhend“ → Titel anklicken → „Wieder öffnen“.`
      : `${kurz} ist erledigt. Rückgängig: Ansicht „Erledigt“ → Titel anklicken → „Wieder öffnen“.`;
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
    return `<li><span class="wiki-meta">${esc(fmtDT(z.zeit))} · ${esc(z.quelle)} · ${esc(z.von || '')}${z.richtung === 'gesendet' ? ' · von Ihnen gesendet' : ''}</span><br>
      <b>${esc(z.titel)}</b>${z.vorschlag ? ` <span class="wiki-meta">(${esc(z.vorschlag)})</span>` : ''}
      <button class="btn btn-ghost" style="padding:0 6px;min-height:0" data-sek-aktion="original" data-element="${esc(z.kennung)}" data-typ="${esc(z.elementTyp || '')}">${z.elementTyp === 'mail' ? 'Mail öffnen' : 'Datei öffnen'}</button>
      <div id="sekOriginal-${esc(z.kennung)}"></div>
      ${z.erwartet ? `<div style="font-size:13px">Erwartet: ${esc(z.erwartet)}${z.bis ? ' bis ' + esc(sekDatum(z.bis)) : ''}</div>` : ''}</li>`;
  }
  return `<li><span class="wiki-meta">${esc(fmtDT(z.zeit))} · ${esc(z.kanal)} · ${esc(z.akteur)}</span><br>
    <b>${esc(SEK_EREIGNIS[z.art] || z.art)}</b>${z.text ? ': <span style="white-space:pre-wrap">' + esc(z.text) + '</span>' : ''}
    ${z.auftragNr ? `<div class="wiki-meta">Auftrag ${esc(z.auftragNr)}</div>` : ''}</li>`;
}

function sekSchrittKarte(kurz, s, anweisungen = [], v = {}) {
  const offen = s.status === 'offen' && s.art === 'freigabe';
  return `
    <div class="card" style="padding:12px 14px;border-left:3px solid ${offen ? 'var(--accent,#2563eb)' : 'var(--border,#ddd)'}">
      <div><b>${s.art === 'freigabe' ? esc(String(v.naechsterSchritt || 'Auftrag').split(/\n/)[0].slice(0, 140)) + ' (cc)' : esc(s.art)}</b>
        <span class="badge">${esc(SEK_SCHRITT[s.status] || s.status)}</span></div>
      ${offen ? `<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        <button class="btn btn-primary" data-sek-aktion="freigeben-start" data-vorgang="${esc(kurz)}" data-schritt="${s.id}">Freigeben</button>
        <button class="btn" data-sek-aktion="ablehnen" data-vorgang="${esc(kurz)}" data-schritt="${s.id}">Ablehnen…</button></div>
        ${anweisungen.length ? `<div class="system-hinweis" style="margin-top:8px">Ihre Anweisung ${anweisungen.map((a) => '„' + esc(a) + '“').join(', ')} geht mit in den Auftrag und hat Vorrang vor „Nächster Schritt“. Absender und genauen Auftrag zeigt „Freigeben“.</div>` : ''}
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
      ${sekFastGleich(kurz, v.titel) ? '' : `<div>${esc(v.titel)}</div>`}
      <div class="wiki-meta" style="margin-top:4px">${esc(v.objekt || (v.mandant ? 'Mandant ' + v.mandant : 'ohne Objekt'))} · ${esc(v.vorschlagText)}
        ${['c', 'e'].includes(v.vorschlag) && v.absender ? ' · ' + esc(sekAbsenderText(v.absender)) : ''} · Frist ${esc(sekDatum(v.frist || v.fristAbgelaufen))} · Kennung ${esc(v.kennung)}</div>
      ${v.verweis ? `<div class="system-hinweis">Verweis: ${esc(v.verweis)}</div>` : ''}
      <div style="margin-top:10px"><b>Nächster Schritt</b><div style="white-space:pre-wrap;font-size:14px">${esc(v.naechsterSchritt)}</div></div>
      ${d.schreiben ? `<div class="system-hinweis" style="margin-top:10px">Es geht um: <b>${esc(d.schreiben.titel)}</b>
        <span class="wiki-meta">· ${esc(d.schreiben.von || '')} · ${esc(sekDatum(d.schreiben.datum))}</span>
        <button class="btn" style="margin-left:6px" data-sek-aktion="original" data-element="${esc(d.schreiben.kennung)}" data-typ="${esc(d.schreiben.typ)}" data-ziel="sekOriginalOben">${d.schreiben.typ === 'mail' ? 'Mail öffnen' : 'Datei öffnen'}</button>
        <div id="sekOriginalOben"></div></div>` : ''}
      ${sekBezugZeile(kurz, d.bezuege || [])}
      ${sekDelegationZeile(kurz, v.delegiert, d.personen || [])}
    </div>
    ${sekBuchungKarte(v)}
    ${sekVermerkKarte(kurz, v)}
    ${d.schritte.filter((s) => s.status !== 'erloschen').map((s) => sekSchrittKarte(kurz, s, (d.zeitleiste || []).filter((z) => z.typ === 'ereignis' && z.art === 'anweisung' && z.text).map((z) => z.text), v)).join('')}
    <div class="card" style="padding:14px 16px">
      <b>Ihre Notiz</b>
      <textarea id="sekText" class="textarea" rows="3" style="margin-top:6px;min-height:88px" placeholder="Kommentar (nur Notiz) oder Anweisung an cc (z. B. „Vertrag kündigen“) — eine Anweisung wird erst mit „Freigeben“ und „Freigabe bestätigen“ ausgeführt"></textarea>
      <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;align-items:center">
        <button class="btn" data-sek-aktion="ereignis" data-art="kommentar" data-vorgang="${esc(kurz)}">Kommentar</button>
        <button class="btn" data-sek-aktion="ereignis" data-art="anweisung" data-vorgang="${esc(kurz)}" title="Geht in den Auftrag an cc">Anweisung</button>
        <span style="flex:1"></span>
        <input type="date" id="sekDatum" min="${sekHeute()}" aria-label="Wiedervorlage">
        <button class="btn" data-sek-aktion="ereignis" data-art="wiedervorlage" data-vorgang="${esc(kurz)}">Wiedervorlage</button>
      </div>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        ${offen || ['ruhend', 'freigegeben'].includes(v.status) ? `<button class="btn" data-sek-aktion="ereignis" data-art="erledigt" data-vorgang="${esc(kurz)}">Erledigt</button>` : ''}
        ${offen || v.status === 'freigegeben' ? `<button class="btn" data-sek-aktion="ereignis" data-art="ruhend" data-vorgang="${esc(kurz)}">Ruhen lassen</button>` : ''}
        ${['ruhend', 'erledigt'].includes(v.status) ? `<button class="btn" data-sek-aktion="ereignis" data-art="aufwecken" data-vorgang="${esc(kurz)}">Wieder öffnen</button>` : ''}
      </div>
      <div class="wiki-meta" style="margin-top:6px">${SEK_KNOPF_HINWEIS}
        <br><b>Kommentar:</b> nur Notiz für Sie. <b>Anweisung:</b> geht in den nächsten Auftrag an cc (erst mit „Freigeben“). <b>Wiedervorlage:</b> Datum wird Frist und erscheint im Briefing.</div>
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

// ── Original öffnen und Delegieren (Owner 03.12.2026) ───────────────────

/* Datei bzw. Anhang im neuen Tab: Das Fenster wird sofort beim Klick geöffnet (sonst blockt
   der Browser auf dem Telefon das Popup), der Inhalt kommt als Blob nach. */
async function sekDateiOeffnen(element, anhang) {
  const fenster = window.open('', '_blank');
  const url = '/dashboard/api/sekretariat/elemente/' + encodeURIComponent(element) + '/datei?token=' + encodeURIComponent(TOKEN) + (anhang ? '&anhang=' + anhang : '');
  try {
    const res = await netzFetch(url);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'HTTP ' + res.status);
    const blob = await res.blob();
    const ziel = URL.createObjectURL(blob);
    if (fenster) fenster.location.href = ziel; else window.location.href = ziel;
    setTimeout(() => URL.revokeObjectURL(ziel), 120000);
  } catch (e) {
    if (fenster) fenster.close();
    alert('Original nicht abrufbar: ' + e.message);
  }
}

async function sekOriginal(el) {
  const element = el.dataset.element;
  if (el.dataset.typ !== 'mail') return sekDateiOeffnen(element);
  const ziel = document.getElementById(el.dataset.ziel || 'sekOriginal-' + element);
  if (!ziel) return;
  if (ziel.innerHTML) { ziel.innerHTML = ''; return; }   // zweiter Klick schließt
  ziel.innerHTML = '<div class="wiki-meta">Mail wird aus dem Postfach geholt …</div>';
  try {
    const o = await apiFetch('/api/sekretariat/elemente/' + encodeURIComponent(element) + '/original');
    ziel.innerHTML = `<div class="card" style="padding:10px 12px;margin-top:6px;background:var(--surface-2,#fafafa)">
      <div class="wiki-meta">Von ${esc(o.von || '')}${o.an ? ' · an ' + esc(o.an) : ''} · ${esc(fmtDT(o.datum))}</div>
      <div style="font-weight:600;margin:2px 0 6px">${esc(o.titel)}</div>
      ${o.anhaenge.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${o.anhaenge.map((a) =>
        `<button class="btn" data-sek-aktion="anhang" data-element="${esc(element)}" data-nr="${a.nr}">📎 ${esc(a.name)}</button>`).join('')}</div>` : ''}
      <div style="white-space:pre-wrap;font-size:13px;max-height:420px;overflow:auto">${esc(o.text || '(ohne Text)')}</div></div>`;
  } catch (e) { ziel.innerHTML = '<div class="wiki-meta">Nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>'; }
}

function sekDelegationZeile(kurz, del, personen) {
  if (del) {
    return `<div style="margin-top:10px"><b>Delegiert</b> an ${esc(del.name)} seit ${esc(sekDatum(del.seit))}
      <span class="wiki-meta">${del.benachrichtigt ? '· mit Benachrichtigung (Entwurf „' + esc(del.entwurf || '') + '“ im Postfach von Hans Dampf)' : '· nur Vermerk für Sie'}</span>
      <button class="btn" style="margin-left:6px" data-sek-aktion="delegieren" data-vorgang="${esc(kurz)}" data-an="">Aufheben</button>
      <div id="sekDelegationMeldung" class="wiki-meta" role="status"></div></div>`;
  }
  return `<div style="margin-top:10px"><b>Delegieren</b> <span class="wiki-meta">— nur Vermerk für Sie oder zusätzlich Mailentwurf an die Person (Absender Hans Dampf, Sie in BCC; senden Sie selbst)</span>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">${personen.map((p) =>
      `<span style="display:inline-flex;gap:4px"><button class="btn" data-sek-aktion="delegieren" data-vorgang="${esc(kurz)}" data-an="${esc(p.wert)}" title="Nur vermerken, keine Nachricht">${esc(p.text)}</button>
       <button class="btn" data-sek-aktion="delegieren" data-vorgang="${esc(kurz)}" data-an="${esc(p.wert)}" data-benachrichtigen="1" title="Vermerken und Mailentwurf mit dem Schreiben anlegen">✉</button></span>`).join('')}</div>
    <div id="sekDelegationMeldung" class="wiki-meta" role="status"></div></div>`;
}

async function sekDelegieren(el) {
  const kurz = el.dataset.vorgang;
  const m = document.getElementById('sekDelegationMeldung');
  const mit = el.dataset.benachrichtigen === '1';
  el.disabled = true;
  if (m) m.textContent = mit ? 'Entwurf wird angelegt (Schreiben wird geholt) …' : 'Wird gespeichert …';
  try {
    const r = await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/delegieren`, { an: el.dataset.an || null, benachrichtigen: mit });
    await sekDetail(kurz);
    const m2 = document.getElementById('sekDelegationMeldung');
    if (m2 && r.hinweis) m2.textContent = r.hinweis;
  } catch (e) { el.disabled = false; if (m) m.textContent = 'Nicht gespeichert: ' + e.message; }
}

// ── Gedächtnis: Bezüge, Abschlussvermerk, Akten (Owner 03.12.2026) ──────

function sekBezugZeile(kurz, bezuege) {
  const chips = bezuege.map((b) => `<span class="badge" style="display:inline-flex;gap:4px;align-items:center" title="${esc(SEK_BEZUG_ART[b.art] || b.art)} · ${esc(b.quelle === 'owner' ? 'von Ihnen' : 'automatisch: ' + (b.grund || b.quelle))}">
      <a href="#" data-sek-aktion="akte" data-bezug="${esc(b.id)}">${esc(SEK_BEZUG_ART[b.art] || b.art)}: ${esc(b.titel)}</a>
      <button class="btn btn-ghost" style="padding:0 4px;min-height:0" data-sek-aktion="bezug-entfernen" data-vorgang="${esc(kurz)}" data-bezug="${esc(b.id)}" aria-label="Bezug entfernen">×</button></span>`).join(' ');
  return `
    <div style="margin-top:10px"><b>Bezüge</b> <span class="wiki-meta">— die Geschichte je Bezug steht unter 📁 Akten</span>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">${chips || '<span class="wiki-meta">noch keine</span>'}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;align-items:center">
        <select id="sekBezugArt" aria-label="Art des Bezugs">${SEK_BEZUG_ARTEN.map(([a]) => `<option value="${a}"${a === 'thema' ? ' selected' : ''}>${SEK_BEZUG_ART[a]}</option>`).join('')}</select>
        <input id="sekBezugTitel" list="sekBezugListe" placeholder="Bezug wählen oder neu benennen" style="min-width:300px">
        <datalist id="sekBezugListe"></datalist>
        <button class="btn" data-sek-aktion="bezug-zuordnen" data-vorgang="${esc(kurz)}">Zuordnen</button>
        <span id="sekBezugMeldung" class="wiki-meta" role="status"></span>
      </div>
    </div>`;
}

/** Vorschläge für das Eingabefeld: bekannte Bezüge der gewählten Art (einmal je Ansicht geladen). */
async function sekBezugVorschlaege() {
  if (!SEK.bezugListe) { try { SEK.bezugListe = (await apiFetch('/api/sekretariat/bezuege')).bezuege; } catch { SEK.bezugListe = []; } }
  const art = (document.getElementById('sekBezugArt') || {}).value;
  const dl = document.getElementById('sekBezugListe');
  if (dl) dl.innerHTML = SEK.bezugListe.filter((b) => b.art === art).map((b) => `<option value="${esc(b.titel)}"></option>`).join('');
}

async function sekBezugZuordnen(kurz) {
  const art = document.getElementById('sekBezugArt').value;
  const titel = document.getElementById('sekBezugTitel').value.trim();
  const m = document.getElementById('sekBezugMeldung');
  if (!titel) { m.textContent = 'Bitte einen Bezug wählen oder benennen.'; return; }
  await sekBezugVorschlaege();
  const bekannt = SEK.bezugListe.find((b) => b.art === art && b.titel.toLowerCase() === titel.toLowerCase());
  try {
    await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/bezuege`, bekannt ? { bezug: bekannt.id } : { art, titel });
    SEK.bezugListe = null;
    await sekDetail(kurz);
  } catch (e) { m.textContent = 'Nicht zugeordnet: ' + e.message; }
}

async function sekBezugEntfernen(kurz, bezug) {
  try {
    await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/bezuege/entfernen`, { bezug });
    await sekDetail(kurz);
  } catch (e) { const m = document.getElementById('sekBezugMeldung'); if (m) m.textContent = 'Nicht entfernt: ' + e.message; }
}

function sekVermerkKarte(kurz, v) {
  if (v.status !== 'erledigt' && !v.abschluss) return '';
  const a = v.abschluss;
  /* Wieder offen (neue Post oder „Wieder öffnen“): Der alte Vermerk gilt nicht mehr und wird nur als
     früherer Stand gezeigt, nicht als aktueller (Owner 07.12.2026, Vodafone). Beim nächsten Erledigen
     schreibt die KI einen neuen; ein Text von Ihnen bleibt stehen und ist dann hier zu ändern. */
  if (v.status !== 'erledigt') {
    const w = v.wiedereroeffnet;
    return `
    <div class="card" style="padding:14px 16px">
      <b>Früherer Abschlussvermerk</b> <span class="wiki-meta">${a.quelle === 'owner' ? 'von Ihnen' : 'von der KI'}, ${esc(fmtDT(a.zeit))} · gilt nicht mehr: Vorgang ${w ? 'am ' + esc(fmtDT(w.zeit)) + ' durch neue Post ' : ''}wieder geöffnet</span>
      <div class="wiki-meta" style="white-space:pre-wrap;margin-top:6px">${esc(a.text)}</div>
      <div class="wiki-meta" style="margin-top:6px">${a.quelle === 'owner' ? 'Ihr Text bleibt; nach dem Erledigen hier anpassen.' : 'Ein neuer Vermerk entsteht im Stundenlauf, sobald der Vorgang wieder erledigt ist.'}</div>
    </div>`;
  }
  return `
    <div class="card" style="padding:14px 16px">
      <b>Abschlussvermerk</b> <span class="wiki-meta">${a ? (a.quelle === 'owner' ? 'von Ihnen' : 'von der KI aus der Akte') + ', ' + esc(fmtDT(a.zeit)) : 'wird im nächsten Stundenlauf erzeugt'}</span>
      <textarea id="sekVermerk" class="textarea" rows="3" style="margin-top:6px;min-height:88px" placeholder="Was war, Ergebnis, Kosten, Folgetermin">${esc(a ? a.text : '')}</textarea>
      <div style="display:flex;gap:8px;margin-top:6px;align-items:center">
        <button class="btn" data-sek-aktion="vermerk" data-vorgang="${esc(kurz)}">Vermerk speichern</button>
        <span id="sekVermerkMeldung" class="wiki-meta" role="status">Ein von Ihnen gespeicherter Vermerk wird nie automatisch überschrieben.</span>
      </div>
    </div>`;
}

/* Belegautomatik (Owner-Plan 07.12.2026): Stand der automatischen Buchung einer Objektrechnung.
   „gebucht“ mit Knopf „Rückgängig“ (archiviert, löscht nicht); „offen“ nennt, was zur Eindeutigkeit fehlt. */
function sekBuchungKarte(v) {
  const b = v.buchung;
  if (!b) return '';
  const farbe = b.status === 'gebucht' ? '' : ' style="color:var(--text-muted)"';
  return `
    <div class="card" style="padding:14px 16px">
      <b>🧾 Beleg</b> <span class="wiki-meta">Belegautomatik, ${esc(fmtDT(b.zeit))}</span>
      <div${farbe} style="margin-top:6px">${esc(b.text)}</div>
      ${b.ablage ? `<div class="wiki-meta" style="margin-top:4px">SharePoint: ${esc(b.ablage)}</div>` : ''}
      ${b.status === 'gebucht' && b.buchungId && b.betrag != null ? `<div style="display:flex;gap:8px;margin-top:6px;align-items:center">
        <button class="btn" data-sek-aktion="buchung-rueckgaengig" data-buchung="${Number(b.buchungId)}">Buchung rückgängig</button>
        <span class="sek-buchung-meldung wiki-meta" role="status">Buchung #${Number(b.buchungId)} · erscheint in der Nebenkostenabrechnung</span></div>` : ''}
    </div>`;
}

async function sekBuchungRueckgaengig(knopf) {
  const id = Number(knopf.dataset.buchung);
  if (!confirm(`Automatische Buchung #${id} zurücknehmen? Sie wird archiviert (nicht gelöscht) und nicht erneut automatisch gebucht.`)) return;
  knopf.disabled = true;
  const m = knopf.parentElement.querySelector('.sek-buchung-meldung');
  try {
    await sekSchreiben(`/api/sekretariat/buchungen/${id}/rueckgaengig`, {});
    if (m) m.textContent = `Buchung #${id} zurückgenommen.`;
  } catch (e) {
    knopf.disabled = false;
    if (m) m.textContent = 'Nicht zurückgenommen: ' + e.message;
  }
}

async function sekAutoBuchungen() {
  const c = document.getElementById('content');
  let d;
  try { d = await apiFetch('/api/sekretariat/buchungen-auto'); }
  catch (e) { c.innerHTML = '<div class="empty">Liste nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div><button class="btn" data-sek-aktion="zurueck">Zur Liste</button>'; return; }
  const euro = (n) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const zeilen = d.buchungen.map((b) => `
    <tr${b.zurueckgenommen ? ' style="opacity:.5"' : ''}>
      <td>${esc(sekDatum(b.datum || b.erstellt))}</td><td>${esc(b.objekt)}</td>
      <td>${esc(b.lieferant || '')}${b.nr ? ' · ' + esc(b.nr) : ''}${b.vorgang ? ` · <a href="#" data-sek-aktion="oeffnen" data-vorgang="${esc(b.vorgang)}">Vorgang</a>` : ''}</td>
      <td>${esc(b.kostenart)}${b.umlagefaehig ? '' : ' <span class="wiki-meta">nicht umlagefähig</span>'}${b.herkunft === 'pruefen' ? ' <span style="color:#9a6700" title="KI unsicher">⚠️ Kostenart prüfen</span>' : b.herkunft === 'ki' ? ' <span class="wiki-meta">(Kostenart KI)</span>' : ''}</td>
      <td style="text-align:right">${euro(b.betrag)}${b.zurueckgenommen ? ' <span class="wiki-meta">zurückgenommen</span>'
        : ` <button class="btn btn-ghost" style="padding:0 6px;min-height:0" data-sek-aktion="buchung-rueckgaengig" data-buchung="${Number(b.id)}">Rückgängig</button><span class="sek-buchung-meldung wiki-meta" role="status"></span>`}</td>
    </tr>`).join('');
  c.innerHTML = `
    <div style="margin-bottom:8px"><button class="btn" data-sek-aktion="zurueck">← Zur Liste</button></div>
    <div class="card" style="padding:14px 16px">
      <b>🧾 Automatisch gebucht</b> <span class="wiki-meta">letzte 60 Tage · nur eindeutige Objektrechnungen und Kontobewegungen</span>
      ${d.buchungen.length ? `<table style="width:100%;margin-top:8px"><tr><th>Datum</th><th>Objekt</th><th>Lieferant · Rechnung</th><th>Kostenart</th><th style="text-align:right">Betrag</th></tr>${zeilen}</table>`
        : '<div class="empty">Noch nichts automatisch gebucht.</div>'}
      <div class="system-hinweis" style="margin-top:8px">Den Abschluss der Nebenkostenabrechnung machen weiterhin Sie. Umlagefähige Posten sehen Sie dort mit Kennzeichnung; nicht umlagefähige (Reparaturen, „Kostenart prüfen“) erscheinen nur hier.</div>
    </div>`;
}

async function sekVermerk(kurz) {
  const text = document.getElementById('sekVermerk').value.trim();
  const m = document.getElementById('sekVermerkMeldung');
  if (!text) { m.textContent = 'Bitte einen Text eingeben.'; return; }
  try { await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/abschluss`, { text }); m.textContent = 'Gespeichert.'; }
  catch (e) { m.textContent = 'Nicht gespeichert: ' + e.message; }
}

async function sekAkten(suche) {
  sekAdresse(null, null);
  const url = new URL(window.location.href); url.searchParams.set('akten', ''); url.searchParams.delete('token');
  history.replaceState({ tab: 'sekretariat' }, '', url.pathname + url.search);
  const c = document.getElementById('content');
  let d;
  try { d = await apiFetch('/api/sekretariat/bezuege' + (suche ? '?q=' + encodeURIComponent(suche) : '')); }
  catch (e) { c.innerHTML = '<div class="empty">Akten nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div><button class="btn" data-sek-aktion="zurueck">Zur Liste</button>'; return; }
  const gruppen = SEK_BEZUG_ARTEN.map(([art, text]) => {
    const liste = d.bezuege.filter((b) => b.art === art && (b.anzahl > 0 || art !== 'firma'));
    if (!liste.length) return '';
    return `<div class="card" style="padding:12px 14px"><b>${text}</b> <span class="wiki-meta">${liste.length}</span>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${liste.map((b) =>
        `<a href="#" class="nav-pill" data-sek-aktion="akte" data-bezug="${esc(b.id)}" title="${b.letzte ? 'zuletzt ' + esc(sekDatum(b.letzte)) : ''}">${esc(b.titel)} <b>${b.anzahl}</b></a>`).join('')}</div></div>`;
  }).join('');
  c.innerHTML = `
    <div style="margin-bottom:8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn" data-sek-aktion="zurueck">← Zur Liste</button>
      <input type="search" id="sekAktenSuche" placeholder="Akte suchen" value="${esc(suche || '')}" style="min-width:180px"></div>
    <div class="system-hinweis">Je Objekt, Fahrzeug, Vertrag, Thema … die Geschichte aller Vorgänge. Bezüge entstehen automatisch
      (Stammdaten, Absender, Kennzeichen/Nummern, KI im Stundenlauf); im Vorgang können Sie sie ergänzen oder entfernen.</div>
    ${gruppen || '<div class="empty">Noch keine Akten.</div>'}`;
}

/* Belege direkt in der Akte öffnen (Owner 07.12.2026): gleiche Schaltfläche wie in der Zeitleiste des Vorgangs. */
function sekAkteBelege(belege) {
  if (!belege || !belege.length) return '';
  return `<ul style="margin:4px 0 0;padding-left:16px;font-size:13px">${belege.map((x) => `<li>
      <span class="wiki-meta">${esc(x.datum ? sekDatum(x.datum) : '–')}</span> ${esc(x.titel)}
      <button class="btn btn-ghost" style="padding:0 6px;min-height:0" data-sek-aktion="original" data-element="${esc(x.kennung)}" data-typ="${esc(x.typ)}">${x.typ === 'mail' ? 'Mail öffnen' : 'Datei öffnen'}</button>
      <div id="sekOriginal-${esc(x.kennung)}"></div></li>`).join('')}</ul>`;
}

async function sekAkte(id) {
  sekAdresse(null, id);
  const c = document.getElementById('content');
  let d;
  try { d = await apiFetch('/api/sekretariat/bezuege/' + encodeURIComponent(id)); }
  catch (e) { c.innerHTML = '<div class="empty">Akte nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div><button class="btn" data-sek-aktion="akten">Zu den Akten</button>'; return; }
  const b = d.bezug;
  const link = (x) => `<a href="#" data-sek-aktion="akte" data-bezug="${esc(x.id)}">${esc(x.titel)}</a>`;
  const fach = d.fachdaten.map((f) => `<div class="card" style="padding:12px 14px"><b>${esc(f.titel)}</b>
    <ul style="margin:6px 0;padding-left:18px">${f.zeilen.map((z) => `<li>${esc(z)}</li>`).join('')}</ul></div>`).join('');
  const vorgaenge = d.vorgaenge.map((e) => `
    <li><span class="wiki-meta">${esc(sekDatum(e.von))}${e.bis !== e.von ? ' – ' + esc(sekDatum(e.bis)) : ''} · ${esc(SEK_STATUS[e.status] || e.status)}${e.betrag ? ' · ' + esc(sekEuro(e.betrag)) : ''}${e.ueber.length ? ' · über ' + esc(e.ueber.join(', ')) : ''}</span><br>
      <a href="#" data-sek-aktion="oeffnen" data-vorgang="${esc(e.kurz || e.kennung)}" style="font-weight:600">${esc(e.kurz || e.kennung)}</a> ${esc(e.titel)}
      <div style="font-size:13px;white-space:pre-wrap">${e.textArt === 'abschluss' ? '<b>Ergebnis:</b> ' : '<span class="wiki-meta">Stand:</span> '}${esc(e.text)}</div>
      ${sekAkteBelege(e.belege)}</li>`).join('');
  c.innerHTML = `
    <div style="margin-bottom:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-sek-aktion="akten">← Akten</button>
      <button class="btn" data-sek-aktion="akte-mappe" data-bezug="${esc(b.id)}" title="Alles als Textdatei, z. B. für Verkauf, Anwalt, Handwerker">Textmappe herunterladen</button></div>
    <div class="card" style="padding:16px">
      <h3 style="font-size:16px;margin:0 0 4px">Akte ${esc(b.titel)} <span class="badge">${esc(b.artText)}</span></h3>
      <div class="wiki-meta">${d.vorgaenge.length} Vorgänge, davon ${d.offen} offen${d.ober ? ' · gehört zu ' + link(d.ober) : ''}
        ${b.merkmale.length ? ' · erkannt an: ' + esc(b.merkmale.join(', ')) : ''} · ${b.quelle === 'stamm' ? 'aus den Stammdaten' : b.quelle === 'owner' ? 'von Ihnen angelegt' : 'automatisch angelegt'}</div>
      ${d.unterbezuege.length ? `<div style="margin-top:6px">Umfasst: ${d.unterbezuege.map(link).join(', ')}</div>` : ''}
      ${b.quelle !== 'stamm' ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;align-items:center">
        <input id="sekAkteTitel" value="${esc(b.titel)}" aria-label="Titel" style="min-width:200px">
        <button class="btn" data-sek-aktion="akte-umbenennen" data-bezug="${esc(b.id)}">Umbenennen</button>
        <input id="sekAkteZiel" list="sekAkteZiele" placeholder="zusammenführen mit …" style="min-width:200px"><datalist id="sekAkteZiele"></datalist>
        <button class="btn" data-sek-aktion="akte-zusammenfuehren" data-bezug="${esc(b.id)}" data-art="${esc(b.art)}">Zusammenführen</button>
        <span id="sekAkteMeldung" class="wiki-meta" role="status"></span></div>` : ''}
    </div>
    ${fach}
    <div class="card" style="padding:14px 16px"><b>Vorgänge</b> <span class="wiki-meta">neueste zuerst</span>
      <ul style="margin:6px 0;padding-left:18px;display:flex;flex-direction:column;gap:10px">${vorgaenge || '<li class="wiki-meta">keine</li>'}</ul></div>`;
  if (b.quelle !== 'stamm') {
    try {
      const alle = (await apiFetch('/api/sekretariat/bezuege')).bezuege.filter((x) => x.art === b.art && x.id !== b.id);
      SEK.akteZiele = alle;
      const dl = document.getElementById('sekAkteZiele');
      if (dl) dl.innerHTML = alle.map((x) => `<option value="${esc(x.titel)}"></option>`).join('');
    } catch { /* ohne Vorschläge */ }
  }
}

async function sekAkteMappe(id) {
  const res = await netzFetch('/dashboard/api/sekretariat/bezuege/' + encodeURIComponent(id) + '?format=md&token=' + encodeURIComponent(TOKEN));
  if (!res.ok) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([await res.text()], { type: 'text/markdown;charset=utf-8' }));
  a.download = 'akte-' + id.replace(':', '-') + '.md';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function sekAkteAendern(el, aktion) {
  const id = el.dataset.bezug;
  const m = document.getElementById('sekAkteMeldung');
  try {
    if (aktion === 'umbenennen') {
      await sekSchreiben(`/api/sekretariat/bezuege/${encodeURIComponent(id)}/umbenennen`, { titel: document.getElementById('sekAkteTitel').value });
      return sekAkte(id);
    }
    const wahl = document.getElementById('sekAkteZiel').value.trim().toLowerCase();
    const ziel = (SEK.akteZiele || []).find((x) => x.titel.toLowerCase() === wahl);
    if (!ziel) { m.textContent = 'Bitte eine vorhandene Akte derselben Art wählen.'; return; }
    await sekSchreiben(`/api/sekretariat/bezuege/${encodeURIComponent(id)}/zusammenfuehren`, { ziel: ziel.id });
    return sekAkte(ziel.id);
  } catch (e) { if (m) m.textContent = 'Nicht gespeichert: ' + e.message; }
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
      <div style="font-size:14px;margin-top:4px">Mailentwurf zu <b>${esc(i.kurz || i.vorgang)}</b> · ${esc(sekAbsenderText(p.absender || i.absender || 'B'))}</div>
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
  else if (a === 'liste-ruhend') sekListeErledigt(el, 'ruhend');
  else if (a === 'akten') { window.scrollTo(0, 0); sekAkten(); }
  else if (a === 'akte') { window.scrollTo(0, 0); sekAkte(el.dataset.bezug); }
  else if (a === 'akte-mappe') sekAkteMappe(el.dataset.bezug);
  else if (a === 'akte-umbenennen') sekAkteAendern(el, 'umbenennen');
  else if (a === 'akte-zusammenfuehren') sekAkteAendern(el, 'zusammenfuehren');
  else if (a === 'bezug-zuordnen') sekBezugZuordnen(el.dataset.vorgang);
  else if (a === 'bezug-entfernen') sekBezugEntfernen(el.dataset.vorgang, el.dataset.bezug);
  else if (a === 'vermerk') sekVermerk(el.dataset.vorgang);
  else if (a === 'buchung-rueckgaengig') sekBuchungRueckgaengig(el);
  else if (a === 'auto-buchungen') { window.scrollTo(0, 0); sekAutoBuchungen(); }
  else if (a === 'original') sekOriginal(el);
  else if (a === 'anhang') sekDateiOeffnen(el.dataset.element, Number(el.dataset.nr));
  else if (a === 'delegieren') sekDelegieren(el);
});
/* Bezug-Eingabe: Vorschläge zur gewählten Art; Akten-Suche. */
document.addEventListener('focusin', (ev) => {
  if (currentTab === 'sekretariat' && ev.target.id === 'sekBezugTitel') sekBezugVorschlaege();
});
let sekAktenTimer = null;

let sekSuchTimer = null;
document.addEventListener('change', (ev) => {
  if (currentTab === 'sekretariat' && ev.target.id === 'sekBezugArt') { sekBezugVorschlaege(); return; }
  const el = ev.target.closest('[data-sek-filter]');
  if (!el || currentTab !== 'sekretariat') return;
  SEK.filter[el.dataset.sekFilter] = el.value;
  sekListe();
});
document.addEventListener('input', (ev) => {
  if (currentTab === 'sekretariat' && ev.target.id === 'sekAktenSuche') {
    clearTimeout(sekAktenTimer);
    const wert = ev.target.value;
    sekAktenTimer = setTimeout(() => sekAkten(wert).then(() => {
      const neu = document.getElementById('sekAktenSuche');
      if (neu) { neu.focus(); neu.setSelectionRange(neu.value.length, neu.value.length); }
    }), 350);
    return;
  }
  const el = ev.target.closest('[data-sek-filter="q"]');
  if (!el || currentTab !== 'sekretariat') return;
  clearTimeout(sekSuchTimer);
  sekSuchTimer = setTimeout(() => { SEK.filter.q = el.value; sekListe().then(() => {
    const neu = document.querySelector('[data-sek-filter="q"]');
    if (neu) { neu.focus(); neu.setSelectionRange(neu.value.length, neu.value.length); }
  }); }, 350);
});
