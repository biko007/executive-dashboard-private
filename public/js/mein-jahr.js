/* ═══════════════════════════════════════════════════════════════════════════
   Reiter „Mein Jahr“ (Owner 30.12.2026): Aufenthaltstagebuch (Zuhause/Boot/Reise)
   und Jahreskennzahlen aller Bereiche.

   OBERSTE REGEL: Jede Zahl zeigt ihre Quelle. Ohne Quelle steht „noch keine
   Quelle“ und darunter, was fehlt; ein Tag ohne sichere Ableitung bleibt „offen“.
   Ihre Eingabe geht jeder Ableitung vor und bleibt gespeichert
   (POST /api/mein-jahr/tage, mit Audit). Geschätzt wird nichts.
   Daten: GET /api/mein-jahr?jahr= (Core-Modul mein-jahr). Fremdtexte nur über esc().
   ═══════════════════════════════════════════════════════════════════════════ */

const MJ = { jahr: null, daten: null, gewaehlt: null, csrf: null };
const MJ_ORT = {
  zuhause: { text: 'Zuhause', klasse: 'mj-zuhause' },
  boot: { text: 'Boot', klasse: 'mj-boot' },
  reise: { text: 'Reise', klasse: 'mj-reise' },
  offen: { text: 'offen', klasse: 'mj-offen' },
  kuenftig: { text: 'kommt noch', klasse: 'mj-kuenftig' },
};
const MJ_MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const MJ_VERL = { hoch: ['chip-ok', 'verlässlich'], mittel: ['chip-warn', 'mit Einschränkung'], niedrig: ['chip-err', 'lückenhaft'] };

function mjDatum(iso) { return iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '–'; }
function mjWochentag(iso) { return ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(iso + 'T12:00:00Z').getUTCDay()]; }

async function loadMeinJahr() {
  const p = new URLSearchParams(location.search);
  const c = document.getElementById('content');
  if (!MJ.jahr) MJ.jahr = Number(p.get('jahr')) || new Date().getFullYear();
  c.innerHTML = '<div class="spinner">Laden…</div>';
  try { MJ.daten = await apiFetch('/api/mein-jahr?jahr=' + MJ.jahr); }
  catch (e) { c.innerHTML = '<div class="empty">Mein Jahr nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>'; return; }
  mjZeichnen();
  stamp();
}

async function mjSchreiben(body) {
  const holeToken = async () => (await apiFetch('/api/csrf-refresh')).token;
  if (!MJ.csrf) MJ.csrf = await holeToken();
  const senden = (token) => fetch('/dashboard/api/mein-jahr/tage?token=' + encodeURIComponent(TOKEN), {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token }, body: JSON.stringify(body),
  });
  let res = await senden(MJ.csrf);
  if (res.status === 403) { MJ.csrf = await holeToken(); res = await senden(MJ.csrf); }
  if (res.status === 401) { logout(); throw new Error('401'); }
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((typeof d.error === 'object' && d.error ? d.error.message : d.error) || ('HTTP ' + res.status));
  return d;
}

/* ── Aufbau ────────────────────────────────────────────────────────────── */

function mjZeichnen() {
  const d = MJ.daten;
  const c = document.getElementById('content');
  const jahre = (d.jahre || [d.jahr]).map((j) => `<button type="button" class="btn ${j === d.jahr ? '' : 'btn-ghost'}" data-mj-jahr="${j}" aria-pressed="${j === d.jahr}">${j}</button>`).join('');
  c.innerHTML = `<div class="mj-seite">
    <div class="mj-kopf">
      <h1 class="mj-h1">Mein Jahr ${d.jahr}</h1>
      <div class="mj-jahre" role="group" aria-label="Jahr">${jahre}</div>
    </div>
    ${d.jahr < 2027 ? '<p class="mj-hinweis">2026 ist ein Probejahr, rückwirkend gefüllt. Gezählt wird ab dem 01.01.2027.</p>' : ''}
    ${mjAufenthaltKarte(d)}
    ${(d.bereiche || []).filter((b) => b.id !== 'aufenthalt').map(mjBereich).join('')}
    <p class="mj-fuss">Stand ${esc(new Date(d.stand).toLocaleString('de-DE'))} · Standortpunkte ${esc(String(d.standort.anzahl))}, ab ${esc(mjDatum((d.standort.erster || '').slice(0, 10)))}</p>
  </div>`;
  c.querySelectorAll('[data-mj-jahr]').forEach((b) => b.addEventListener('click', () => {
    MJ.jahr = Number(b.dataset.mjJahr); MJ.gewaehlt = null;
    const u = new URL(location.href); u.searchParams.set('jahr', String(MJ.jahr)); history.replaceState(null, '', u);
    loadMeinJahr();
  }));
  c.querySelectorAll('[data-mj-tag]').forEach((b) => b.addEventListener('click', () => mjWaehle(b.dataset.mjTag)));
  mjFormularVerbinden();
  if (MJ.gewaehlt) mjWaehle(MJ.gewaehlt, true);
}

function mjAufenthaltKarte(d) {
  const b = (d.bereiche || []).find((x) => x.id === 'aufenthalt');
  const a = d.auswertung;
  const legende = ['zuhause', 'boot', 'reise', 'offen'].map((o) => `<span class="mj-leg"><i class="${MJ_ORT[o].klasse}"></i>${MJ_ORT[o].text} ${a[o]}</span>`).join('')
    + (a.korrigiert ? `<span class="mj-leg"><i class="mj-leg-kor"></i>von Ihnen gesetzt ${a.korrigiert}</span>` : '');
  const offen = d.tage.filter((t) => t.ort === 'offen');
  return `<section class="card mj-karte" aria-labelledby="mj-aufenthalt">
    <div class="card-head"><h2 id="mj-aufenthalt">Wo ich meine Tage verbringe</h2></div>
    <p class="mj-regel"><b>Regel:</b> ${esc(d.regel)}</p>
    ${b ? mjKacheln(b.kennzahlen) : ''}
    <h3 class="mj-h3">Jahresband</h3>
    <div class="mj-legende">${legende}</div>
    ${mjBand(d)}
    <div id="mjTag" class="mj-tag" hidden></div>
    <details class="mj-setzen"><summary>Mehrere Tage auf einmal setzen</summary>
      <form id="mjBereich" class="mj-form">
        <label>von <input type="date" name="von" required min="${d.jahr}-01-01" max="${d.heute}"></label>
        <label>bis <input type="date" name="bis" required min="${d.jahr}-01-01" max="${d.heute}"></label>
        <label>Ort <select name="ort"><option value="zuhause">Zuhause</option><option value="boot">Boot</option><option value="reise">Reise</option><option value="">zurück zur Ableitung</option></select></label>
        <button type="submit" class="btn btn-primary">Speichern</button>
        <span class="mj-meldung" role="status"></span>
      </form>
    </details>
    ${offen.length ? `<details class="mj-offen-liste"><summary>Offene Tage (${offen.length}) – antippen zum Setzen</summary>
      <ul class="list">${mjOffenZeilen(offen)}</ul></details>` : ''}
  </section>`;
}

/** Offene Tage, zusammenhängende als Zeitraum. */
function mjOffenZeilen(offen) {
  const bloecke = [];
  for (const t of offen) {
    const l = bloecke[bloecke.length - 1];
    const vortag = l && new Date(Date.parse(l.bis + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
    if (l && vortag === t.datum) { l.bis = t.datum; l.n++; l.hinweise.push(...t.hinweise); } else bloecke.push({ von: t.datum, bis: t.datum, n: 1, hinweise: [...t.hinweise], grund: t.quelle });
  }
  return bloecke.map((b) => `<li class="list-row ohne-zeit"><button type="button" class="mj-zeile" data-mj-tag="${b.von}">
      <span class="zeile-text"><span class="zeile-titel">${b.n > 1 ? `${mjDatum(b.von)} – ${mjDatum(b.bis)} (${b.n} Tage)` : `${mjWochentag(b.von)} ${mjDatum(b.von)}`}</span>
      <span class="zeile-sub">${esc(b.hinweise.length ? b.hinweise.slice(0, 2).join(' · ') : b.grund)}</span></span></button></li>`).join('');
}

function mjBand(d) {
  const jeMonat = Array.from({ length: 12 }, () => []);
  d.tage.forEach((t) => jeMonat[Number(t.datum.slice(5, 7)) - 1].push(t));
  return `<div class="mj-band" role="grid" aria-label="Jahresband ${d.jahr}">${jeMonat.map((tage, i) => `<div class="mj-monat" role="row">
    <span class="mj-mname" role="rowheader">${MJ_MONATE[i].slice(0, 3)}</span>
    <span class="mj-zellen">${tage.map((t) => `<button type="button" role="gridcell" class="mj-zelle ${MJ_ORT[t.ort].klasse}${t.korrigiert ? ' mj-kor' : ''}${t.datum === d.heute ? ' mj-heute' : ''}"
      data-mj-tag="${t.datum}" title="${mjDatum(t.datum)}: ${MJ_ORT[t.ort].text}" aria-label="${mjDatum(t.datum)} ${MJ_ORT[t.ort].text}"></button>`).join('')}</span>
  </div>`).join('')}</div>`;
}

/* ── Ein Tag ───────────────────────────────────────────────────────────── */

function mjWaehle(datum, stumm) {
  const d = MJ.daten;
  const t = d.tage.find((x) => x.datum === datum);
  const el = document.getElementById('mjTag');
  if (!t || !el) return;
  MJ.gewaehlt = datum;
  document.querySelectorAll('.mj-zelle.mj-gewaehlt').forEach((z) => z.classList.remove('mj-gewaehlt'));
  document.querySelector(`.mj-zelle[data-mj-tag="${datum}"]`)?.classList.add('mj-gewaehlt');
  const setzbar = datum <= d.heute;
  const knopf = (o) => `<button type="button" class="btn ${t.ort === o ? 'btn-primary' : 'btn-secondary'}" data-mj-setzen="${o}" aria-pressed="${t.ort === o}">${MJ_ORT[o].text}</button>`;
  const zeilen = [
    ['Ort', `<span class="mj-pille ${MJ_ORT[t.ort].klasse}">${MJ_ORT[t.ort].text}</span>`],
    ['Quelle', esc(t.quelle)],
    t.korrigiert && t.abgeleitet !== t.ort ? ['Ableitung', esc(MJ_ORT[t.abgeleitet].text)] : null,
    t.nacht ? ['Nacht', `${esc(t.nacht.label)} (${t.nacht.art === 'auswaerts' ? 'auswärts' : t.nacht.art === 'boot' ? 'an Bord' : 'zu Hause'}, Standort ${esc(mjDatum(t.nacht.datum).slice(0, 6))} ${esc(t.nacht.uhr)})`] : null,
    t.orte.length ? ['Orte', esc(t.orte.join(', '))] : null,
    t.laender.length ? ['Land', esc(t.laender.map((l) => l.name).join(', '))] : null,
    t.aufWasser.length ? ['Bodensee', esc(t.aufWasser.map((w) => `${w.uhr} ${w.kmVomLiegeplatz} km vom Liegeplatz`).join(' · '))] : null,
    t.hinweise.length ? ['Hinweis', esc(t.hinweise.join(' · '))] : null,
  ].filter(Boolean);
  el.hidden = false;
  el.innerHTML = `<div class="mj-tag-kopf"><h3 class="mj-h3">${mjWochentag(datum)} ${mjDatum(datum)}</h3>
      <div class="mj-blaettern"><button type="button" class="btn btn-ghost btn-icon" data-mj-schritt="-1" aria-label="Vortag">‹</button>
      <input type="date" id="mjDatum" value="${datum}" min="${d.jahr}-01-01" max="${d.jahr}-12-31" aria-label="Tag wählen">
      <button type="button" class="btn btn-ghost btn-icon" data-mj-schritt="1" aria-label="Folgetag">›</button></div></div>
    <dl class="mj-dl">${zeilen.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    ${setzbar ? `<div class="mj-knoepfe" role="group" aria-label="Ort setzen">${knopf('zuhause')}${knopf('boot')}${knopf('reise')}
      ${t.korrigiert ? '<button type="button" class="btn btn-ghost" data-mj-setzen="">zurück zur Ableitung</button>' : ''}</div>
      <span class="mj-meldung" role="status"></span>` : '<p class="mj-hinweis">Künftige Tage lassen sich nicht setzen.</p>'}`;
  el.querySelectorAll('[data-mj-setzen]').forEach((b) => b.addEventListener('click', () => mjSetzen({ von: datum, bis: datum, ort: b.dataset.mjSetzen || null }, el.querySelector('.mj-meldung'))));
  el.querySelectorAll('[data-mj-schritt]').forEach((b) => b.addEventListener('click', () => {
    const n = new Date(Date.parse(datum + 'T12:00:00Z') + Number(b.dataset.mjSchritt) * 86400000).toISOString().slice(0, 10);
    if (n.startsWith(String(d.jahr))) mjWaehle(n);
  }));
  el.querySelector('#mjDatum').addEventListener('change', (e) => { if (e.target.value) mjWaehle(e.target.value); });
  if (!stumm) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function mjSetzen(body, meldung) {
  if (meldung) meldung.textContent = 'Speichern…';
  try {
    await mjSchreiben(body);
    MJ.daten = await apiFetch('/api/mein-jahr?jahr=' + MJ.jahr);
    mjZeichnen();
    const m = document.querySelector('#mjTag .mj-meldung');
    if (m) m.textContent = body.ort ? 'Gespeichert.' : 'Ableitung wieder aktiv.';
  } catch (e) { if (meldung) meldung.textContent = 'Nicht gespeichert: ' + (e.message || e); }
}

function mjFormularVerbinden() {
  const f = document.getElementById('mjBereich');
  if (!f) return;
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const w = new FormData(f);
    mjSetzen({ von: w.get('von'), bis: w.get('bis'), ort: w.get('ort') || null }, f.querySelector('.mj-meldung'));
  });
}

/* ── Kennzahlen ────────────────────────────────────────────────────────── */

function mjBereich(b) {
  return `<section class="card mj-karte" aria-labelledby="mj-${esc(b.id)}">
    <div class="card-head"><h2 id="mj-${esc(b.id)}">${esc(b.titel)}</h2></div>
    ${mjKacheln(b.kennzahlen)}
    ${b.hinweis ? `<p class="mj-hinweis">${esc(b.hinweis)}</p>` : ''}
  </section>`;
}

/** Spalten am breiten Bildschirm so, dass keine Zeile eine Lücke lässt (gleich große Kacheln, Owner-Vorgabe). */
function mjSpalten(n) {
  if (n <= 5) return n;
  if (n % 4 === 0) return 4;
  if (n % 3 === 0) return 3;
  return 4;
}
function mjKacheln(kennzahlen) {
  return `<div class="mj-kacheln" style="--mj-spalten:${mjSpalten(kennzahlen.length)}">${kennzahlen.map(mjKachel).join('')}</div>`;
}

function mjKachel(k) {
  const ohne = k.wert === null || k.wert === undefined;
  const v = k.verlaesslich && MJ_VERL[k.verlaesslich];
  const liste = (k.liste || []).length ? `<details class="mj-liste"><summary>${k.liste.length} Einträge</summary><ul>${k.liste.map((z) => `<li><span class="mj-l-name">${esc(z.name)}</span><span class="mj-l-wert num">${esc(z.wert)}</span>${z.sub ? `<span class="mj-l-sub">${esc(z.sub)}</span>` : ''}</li>`).join('')}</ul></details>` : '';
  return `<div class="tile mj-kachel${ohne ? ' mj-ohne' : ''}">
    <div class="tile-label">${esc(k.titel)}</div>
    <div class="tile-wert${ohne ? ' wert-fehlt' : ''}">${ohne ? 'noch keine Quelle' : esc(k.wert)}</div>
    ${k.sub ? `<div class="mj-sub">${esc(k.sub)}</div>` : ''}
    <div class="mj-quelle"><b>Quelle:</b> ${esc(k.quelle)}</div>
    ${v ? `<span class="chip ${v[0]}"><span>${v[1]}</span></span>` : ''}
    ${k.fehlt ? `<div class="mj-fehlt"><b>${ohne ? 'Nötig:' : 'Lücke:'}</b> ${esc(k.fehlt)}</div>` : ''}
    ${liste}
  </div>`;
}
