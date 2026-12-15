/* ═══════════════════════════════════════════════════════════════════════════
   Reiter „Liquidität“ (Owner 13.12.2026): fällige und in Kürze fällige Zahlungen,
   sortierbar und je Konto gruppiert, mit Kontostand.

   Quelle ist dieselbe Zahlungsliste wie Sekretariat → Zahlungen
   (/api/sekretariat/zahlungen) — nur Anzeige, es wird nichts überwiesen (C3).
   Ein Konto, das nicht im Schritt steht, kommt aus der letzten Zahlung an
   denselben Empfänger von einem Konto desselben Inhabers („vermutet“).
   Fremdtexte nur über esc().
   ═══════════════════════════════════════════════════════════════════════════ */

/** „In Kürze“: so viele Tage ab heute. */
const LIQ_TAGE = 14;
const LIQ_ART = { ueberweisen: 'Überweisen', lastschrift: 'Lastschrift', karte: 'Karte' };
const liqZustand = { zeitraum: 'kurz', sort: 'faellig', ab: true, gruppiert: true };

function liqEuro(n) {
  return n == null ? '–' : n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}
function liqDatum(iso) {
  if (!iso) return '–';
  const [j, m, t] = String(iso).slice(0, 10).split('-');
  return t && m && j ? `${t}.${m}.${j}` : String(iso);
}

/** Zeilen aus der Zahlungsliste: zu überweisen, Abbuchungen und unklare Überweisungen mit Betrag; Zeitraum „kurz“ = bis heute + LIQ_TAGE (und ohne Datum). */
function liqZeilen(d, zeitraum, tage) {
  const bis = new Date(Date.parse(d.stand + 'T00:00:00Z') + tage * 86400000).toISOString().slice(0, 10);
  const alle = [
    ...d.ueberweisen.map((z) => ({ ...z, unklar: false })),
    ...d.abbuchung.map((z) => ({ ...z, unklar: false })),
    /* Owner 15.12.2026: wiederkehrende Abbuchungen und Kartenabrechnungen ohne Vorgang, aus den Bankumsätzen hochgerechnet. */
    ...(d.wiederkehrend || []).map((z) => ({ ...z, unklar: false })),
    ...d.unklar.filter((z) => z.art === 'ueberweisen' && z.betrag != null).map((z) => ({ ...z, unklar: true })),
  ];
  return alle.filter((z) => zeitraum === 'alle' || !z.faellig || z.faellig <= bis);
}

function liqVergleich(sort, ab) {
  const wert = {
    faellig: (z) => z.faellig || '9999-12-31',
    konto: (z) => z.konto || 'zzzz',
    empfaenger: (z) => (z.empfaenger || '').toLowerCase(),
    betrag: (z) => z.betrag || 0,
    art: (z) => z.art || '',
    objekt: (z) => z.objekt || '',
  }[sort] || ((z) => z.faellig || '');
  return (a, b) => {
    const x = wert(a), y = wert(b);
    const r = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'de');
    return (ab ? r : -r) || String(a.faellig || '').localeCompare(String(b.faellig || ''));
  };
}

/** Kontoname statt „…Endziffern“ (Owner 15.12.2026, Umbenennung 14.12.: „KSK · JB · Miete & Privat · 9268“ trägt die Ziffern schon).
    kurz: ohne Bank und Inhaber („Miete & Privat · 9268“). Ohne bekannten Namen bleibt „…9268“. */
function liqKontoName(ende, konten, kurz) {
  const info = (konten || []).find((x) => x.konto === '…' + ende);
  if (!info || !info.name) return '…' + ende;
  const teile = String(info.name).split(' · ');
  return kurz && teile.length >= 4 ? teile.slice(2).join(' · ') : info.name;
}

/** Tabelle (rein, getestet). Gruppiert: je Konto ein Kopf mit Summe und Kontostand, „Konto offen“ zuletzt. */
function liqTabelle(zeilen, z, konten) {
  const kopf = [['faellig', 'Fällig'], ['konto', 'Konto'], ['empfaenger', 'Empfänger · Zweck'], ['objekt', 'Objekt'], ['art', 'Art'], ['betrag', 'Betrag']]
    .map(([k, t]) => `<th${k === 'betrag' ? ' style="text-align:right"' : ''}><a href="#" data-liq-sort="${k}">${t}${z.sort === k ? (z.ab ? ' ▲' : ' ▼') : ''}</a></th>`).join('') + '<th>Vorgang</th>';
  const zeile = (r) => `<tr${r.ueberfaellig ? ' class="sek-spaet"' : ''}>
      <td>${esc(liqDatum(r.faellig))}${r.ueberfaellig ? ' ⚠️' : ''}${r.faelligAusFrist ? ' <span class="wiki-meta">Frist</span>' : ''}</td>
      <td>${r.konto ? esc(liqKontoName(r.konto, konten, true)) + (r.kontoVermutet ? ' <span class="wiki-meta">vermutet</span>' : '') : '<span class="wiki-meta">offen</span>'}</td>
      <td>${esc(r.empfaenger || '–')}${r.zweck ? ' · ' + esc(r.zweck) : ''}${r.unklar ? `<div class="wiki-meta">⚠ unklar: ${esc(r.frage || '')}</div>` : ''}</td>
      <td>${esc(r.objekt || '–')}</td>
      <td>${esc(r.ausBank === 'karte' ? 'Kartenabrechnung' : r.ausBank ? 'wiederkehrend' : (LIQ_ART[r.art] || r.art))}</td>
      <td style="text-align:right">${liqEuro(r.betrag)}</td>
      <td>${r.vorgang ? `<a href="/dashboard/?tab=sekretariat&amp;vorgang=${encodeURIComponent(r.vorgang)}">${esc(r.kurz || r.titel)}</a>` : `<span class="wiki-meta">aus Bank</span>`}</td></tr>`;
  const sortiert = [...zeilen].sort(liqVergleich(z.sort, z.ab));
  if (!z.gruppiert) return `<table style="width:100%;margin-top:8px"><tr>${kopf}</tr>${sortiert.map(zeile).join('')}</table>`;
  const gruppen = new Map();
  for (const r of sortiert) {
    const k = r.konto || '';
    if (!gruppen.has(k)) gruppen.set(k, []);
    gruppen.get(k).push(r);
  }
  const reihenfolge = [...gruppen.keys()].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
  return `<table style="width:100%;margin-top:8px"><tr>${kopf}</tr>${reihenfolge.map((k) => {
    const liste = gruppen.get(k);
    const summe = liste.reduce((a, r) => a + (r.betrag || 0), 0);
    const info = konten.find((x) => x.konto === '…' + k);
    const saldo = info && info.saldo != null ? ` · Kontostand ${liqEuro(info.saldo)}${info.stand ? ' (' + esc(liqDatum(info.stand)) + ')' : ''}${info.saldo < summe ? ' · <span class="sek-spaet">⚠️ reicht nicht</span>' : ''}` : '';
    const name = k ? esc(liqKontoName(k, konten, false)) : 'Konto offen – im Vorgang festlegen';
    return `<tr style="background:var(--surface-2,#f3f4f6)"><td colspan="7"><b>${name}</b> · ${liste.length} Zahlung${liste.length === 1 ? '' : 'en'} · <b>${liqEuro(summe)}</b>${saldo}</td></tr>${liste.map(zeile).join('')}`;
  }).join('')}</table>`;
}

async function loadLiquiditaet() {
  const c = document.getElementById('content');
  let d;
  try { d = await apiFetch('/api/sekretariat/zahlungen'); }
  catch (e) { c.innerHTML = '<div class="empty">Zahlungsliste nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>'; return; }
  liqZeichnen(c, d);
}

function liqZeichnen(c, d) {
  const zeilen = liqZeilen(d, liqZustand.zeitraum, LIQ_TAGE);
  const summe = zeilen.reduce((a, r) => a + (r.betrag || 0), 0);
  const faellig = zeilen.filter((r) => r.faellig && r.faellig <= d.stand);
  const wahl = (wert, text) => `<button type="button" class="btn ${liqZustand.zeitraum === wert ? '' : 'btn-ghost'}" data-liq-zeitraum="${wert}">${text}</button>`;
  c.innerHTML = `<section class="sek-dkarte"><h2>Liquidität</h2>
      <div><b>${zeilen.length} Zahlung${zeilen.length === 1 ? '' : 'en'} · ${liqEuro(summe)}</b>${faellig.length ? ` · <span class="sek-spaet">${faellig.length} fällig/überfällig · ${liqEuro(faellig.reduce((a, r) => a + (r.betrag || 0), 0))}</span>` : ''}</div>
      <div class="wiki-meta">Stand ${esc(liqDatum(d.stand))} · nur Anzeige, überwiesen wird nichts · Bezahltes fällt heraus, sobald der Bankumsatz zugeordnet ist · „vermutet“ = Konto der letzten Zahlung an diesen Empfänger (gleicher Inhaber) · „wiederkehrend“/„Kartenabrechnung“ = ohne Vorgang aus den Bankumsätzen hochgerechnet · „Frist“ = Fälligkeit aus der Frist des Vorgangs</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${wahl('kurz', `fällig + ${LIQ_TAGE} Tage`)}${wahl('alle', 'alle offenen')}
        <label style="margin-left:12px"><input type="checkbox" data-liq-gruppiert${liqZustand.gruppiert ? ' checked' : ''}> je Konto gruppieren</label></div>
      ${zeilen.length ? liqTabelle(zeilen, liqZustand, d.konten || []) : '<div class="empty">Keine Zahlungen im Zeitraum.</div>'}
    </section>`;
  c.querySelectorAll('[data-liq-sort]').forEach((a) => a.addEventListener('click', (ev) => {
    ev.preventDefault();
    const k = a.dataset.liqSort;
    liqZustand.ab = liqZustand.sort === k ? !liqZustand.ab : k !== 'betrag';
    liqZustand.sort = k;
    liqZeichnen(c, d);
  }));
  c.querySelectorAll('[data-liq-zeitraum]').forEach((b) => b.addEventListener('click', () => { liqZustand.zeitraum = b.dataset.liqZeitraum; liqZeichnen(c, d); }));
  const g = c.querySelector('[data-liq-gruppiert]');
  if (g) g.addEventListener('change', () => { liqZustand.gruppiert = g.checked; liqZeichnen(c, d); });
}
