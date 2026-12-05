/* Reiseteilnehmer — Register und Zuordnung zu Reisen (Owner-Auftrag 05.12.2026).
 *
 * Daten kommen aus dem Core (GET /api/reiseteilnehmer) über die Dashboard-
 * Sitzung; Änderungen mit CSRF. Pass- und Miles-&-More-Nummern stehen in
 * Eingabefeldern vom Typ „password“ und werden erst auf „anzeigen“ lesbar.
 * Alle Personendaten nur per textContent/value, nie als HTML.
 * Diese Daten verlassen das Dashboard nicht (kein Telegram, Briefing, KI).
 */
const RT = { daten: null, csrf: '' };

const RT_FELDER = [
  ['rufname', 'Rufname', 'text'],
  ['name_im_pass', 'Name laut Pass', 'text'],
  ['geburtsdatum', 'Geburtsdatum', 'date'],
  ['staatsangehoerigkeit', 'Staatsangehörigkeit', 'text'],
  ['pass_nummer', 'Passnummer', 'geheim'],
  ['pass_gueltig_bis', 'Pass gültig bis', 'date'],
  ['ausweis_nummer', 'Personalausweis-Nr.', 'geheim'],
  ['ausweis_gueltig_bis', 'Ausweis gültig bis', 'date'],
  ['miles_and_more', 'Miles & More', 'geheim'],
  ['status', 'Vielflieger-Status', 'text'],
  ['email', 'E-Mail', 'email'],
  ['handy', 'Handy', 'tel'],
  ['adresse', 'Adresse', 'text'],
  ['notiz', 'Notiz', 'lang'],
];

async function rtLaden() {
  try { RT.daten = await apiFetch('/api/reiseteilnehmer'); } catch { RT.daten = null; }
  return RT.daten;
}

/* Schreiben mit CSRF; ein abgelaufener Token wird einmal erneuert (wie sekretariat.js). */
async function rtSchreiben(methode, url, body, rohTyp) {
  const holeToken = async () => (await apiFetch('/api/csrf-refresh')).token;
  if (!RT.csrf) RT.csrf = await holeToken();
  const senden = (token) => fetch('/dashboard' + url + '?token=' + encodeURIComponent(TOKEN), {
    method: methode,
    headers: { 'Content-Type': rohTyp || 'application/json', 'X-CSRF-Token': token },
    body: rohTyp ? body : JSON.stringify(body || {}),
  });
  let res = await senden(RT.csrf);
  if (res.status === 403) { RT.csrf = await holeToken(); res = await senden(RT.csrf); }
  if (res.status === 401) { logout(); throw new Error('401'); }
  const daten = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(daten.error || `HTTP ${res.status}`);
  return daten;
}

function rtPersonen(nurAktiv) {
  const liste = (RT.daten && RT.daten.personen) || [];
  return nurAktiv ? liste.filter(p => p.aktiv !== false) : liste;
}

function rtName(p) { return p.rufname || p.name_im_pass || p.id; }

/* Braucht die Reise einen Pass? Nur wenn ihr Reiseblock Einreiseangaben trägt
   (Marokko, Kanada …). Lech hat keine — dort wäre „Pass fehlt“ eine Fehlwarnung. */
function rtReiseBrauchtPass(t) {
  const einreise = t && t.reise && t.reise.einreise;
  return Array.isArray(einreise) && einreise.length > 0;
}

/* Probleme einer Person für eine Reise:
   – Reisen mit Einreiseangaben brauchen einen Reisepass, gültig bis Reiseende;
   – jede andere Reise ein Ausweisdokument (Pass oder Personalausweis), gültig
     bis Reiseende (Owner 05.12.2026: Leas Ausweis endet vor Lech). */
function rtGueltig(bis, t) { return Boolean(bis) && (!t.end_date || bis >= t.end_date); }
function rtPassProblem(p, t) {
  if (!t) return '';
  if (rtReiseBrauchtPass(t)) {
    if (!p.pass_nummer || !p.pass_gueltig_bis) return 'Pass fehlt';
    if (!rtGueltig(p.pass_gueltig_bis, t)) return 'Pass läuft vor Reiseende ab';
    return '';
  }
  if (rtGueltig(p.pass_gueltig_bis, t) || rtGueltig(p.ausweis_gueltig_bis, t)) return '';
  if (p.ausweis_gueltig_bis || p.pass_gueltig_bis) return 'Ausweis läuft vor Reiseende ab';
  return 'Kein gültiger Ausweis erfasst';
}

function rtTeilnehmerDerReise(t) {
  const ids = (RT.daten && RT.daten.reisen && RT.daten.reisen[t.id]) || [];
  return ids.map(id => rtPersonen(false).find(p => p.id === id)).filter(Boolean);
}

function rtSeitenLink(personId) {
  return `/dashboard/?tab=trips&ansicht=teilnehmer${personId ? '#rt-' + encodeURIComponent(personId) : ''}`;
}

/* ── In der Reisekarte ─────────────────────────────────────────────────── */

/* Hinweis-Chip im Kopfbalken, nur wenn ein Teilnehmer ein Passproblem hat. */
function reiseTeilnehmerChip(t) {
  if (!RT.daten) return null;
  const n = rtTeilnehmerDerReise(t).filter(p => rtPassProblem(p, t)).length;
  if (!n) return null;
  const chip = rvEl('span', 'chip chip-warn', rvEl('span', '', `${rtReiseBrauchtPass(t) ? 'Pass' : 'Ausweis'} prüfen (${n})`));
  chip.title = 'Bei mindestens einem Teilnehmer fehlt das Ausweisdokument oder es läuft vor Reiseende ab';
  return chip;
}

function reiseTeilnehmerAbschnitt(t) {
  const karte = rvEl('section', 'rv-karte rv-teilnehmer');
  const zeichnen = () => {
    karte.replaceChildren();
    const kopf = rvEl('div', 'rv-teilnehmer-kopf', rvEl('h2', 'rv-h2', 'Teilnehmer'));
    if (!RT.daten) { karte.append(kopf, rvEl('p', 'muted', 'Register nicht erreichbar.')); return; }
    const bearbeiten = rvEl('button', 'chip chip-act', rvIcon('pencil', 'ic-14'), rvEl('span', '', 'Bearbeiten'));
    bearbeiten.type = 'button';
    bearbeiten.addEventListener('click', auswahl);
    kopf.append(bearbeiten);
    const liste = rtTeilnehmerDerReise(t);
    const zeile = rvEl('div', 'rv-teilnehmer-liste');
    if (!liste.length) zeile.append(rvEl('span', 'muted', 'Noch keine Teilnehmer zugeordnet.'));
    for (const p of liste) {
      const a = rvEl('a', 'chip', rvEl('span', '', rtName(p)));
      a.href = rtSeitenLink(p.id) + '';
      a.addEventListener('click', (e) => { e.preventDefault(); rtSeiteOeffnen(p.id); });
      const problem = rtPassProblem(p, t);
      if (problem) { a.classList.add('chip-warn'); a.title = problem; }
      zeile.append(a);
    }
    karte.append(kopf, zeile);
  };
  const auswahl = () => {
    const gewaehlt = new Set(((RT.daten.reisen || {})[t.id]) || []);
    karte.replaceChildren(rvEl('h2', 'rv-h2', 'Teilnehmer wählen'));
    const box = rvEl('div', 'rv-teilnehmer-wahl');
    const personen = rtPersonen(true);
    if (!personen.length) box.append(rvEl('p', 'muted', 'Das Register ist leer. Personen legen Sie unter „Reiseteilnehmer“ an.'));
    for (const p of personen) {
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.value = p.id; cb.checked = gewaehlt.has(p.id);
      box.append(rvEl('label', 'rv-teilnehmer-option', cb, rvEl('span', '', rtName(p))));
    }
    const speichern = rvEl('button', 'btn btn-primary', 'Speichern');
    const abbrechen = rvEl('button', 'btn btn-secondary', 'Abbrechen');
    speichern.type = abbrechen.type = 'button';
    abbrechen.addEventListener('click', zeichnen);
    speichern.addEventListener('click', async () => {
      const ids = [...box.querySelectorAll('input:checked')].map(x => x.value);
      speichern.disabled = true;
      try {
        await rtSchreiben('PUT', '/api/reiseteilnehmer/reise/' + encodeURIComponent(t.id), { teilnehmer: ids });
        await rtLaden();
        zeichnen();
      } catch (e) { alert('Nicht gespeichert: ' + e.message); speichern.disabled = false; }
    });
    karte.append(box, rvEl('div', 'rv-teilnehmer-knoepfe', speichern, abbrechen));
  };
  zeichnen();
  return karte;
}

/* ── Seite „Reiseteilnehmer“ ───────────────────────────────────────────── */

function rtSeiteOeffnen(personId) {
  const url = new URL(location.href);
  url.searchParams.set('tab', 'trips');
  url.searchParams.set('ansicht', 'teilnehmer');
  url.searchParams.delete('reise');
  url.hash = personId ? 'rt-' + personId : '';
  history.pushState({ tab: 'trips' }, '', url);
  loadTrips();
}

function rtSeiteSchliessen() {
  const url = new URL(location.href);
  url.searchParams.delete('ansicht');
  url.hash = '';
  history.pushState({ tab: 'trips' }, '', url);
  loadTrips();
}

function rtSeiteAktiv() {
  return new URLSearchParams(location.search).get('ansicht') === 'teilnehmer';
}

/* Reisen (Name, Ende), denen eine Person zugeordnet ist. */
function rtReisenDerPerson(id, trips) {
  const reisen = (RT.daten && RT.daten.reisen) || {};
  return Object.keys(reisen).filter(r => reisen[r].includes(id))
    .map(r => (trips || []).find(t => String(t.id) === r) || { id: r, name: r, end_date: '', reise: null });
}

function rtFeld(p, [schluessel, label, art]) {
  /* Notiz mehrzeilig über die ganze Breite, alles andere einzeilig */
  const eingabe = document.createElement(art === 'lang' ? 'textarea' : 'input');
  eingabe.className = art === 'lang' ? 'textarea' : 'input';
  eingabe.name = schluessel;
  eingabe.autocomplete = 'off';
  if (art === 'lang') eingabe.rows = 3;
  else eingabe.type = art === 'geheim' ? 'password' : art;
  eingabe.value = p[schluessel] || '';
  const feld = rvEl('label', 'field rt-feld' + (art === 'lang' ? ' rt-feld-breit' : ''), rvEl('span', 'field-label', label));
  if (art === 'geheim') {
    const zeigen = rvEl('button', 'btn btn-secondary rt-zeigen', 'anzeigen');
    zeigen.type = 'button';
    zeigen.addEventListener('click', () => {
      const offen = eingabe.type === 'password';
      eingabe.type = offen ? 'text' : 'password';
      zeigen.textContent = offen ? 'verbergen' : 'anzeigen';
    });
    feld.append(rvEl('span', 'rt-geheim', eingabe, zeigen));
  } else {
    feld.append(eingabe);
  }
  return feld;
}

function rtPersonKarte(p, trips, neu) {
  const karte = rvEl('section', 'card rt-person' + (p.aktiv === false ? ' rt-inaktiv' : ''));
  if (!neu) karte.id = 'rt-' + p.id;
  karte.append(rvEl('h2', 'rv-h2', neu ? 'Neue Person' : rtName(p) + (p.aktiv === false ? ' (deaktiviert)' : '')));

  const reisen = neu ? [] : rtReisenDerPerson(p.id, trips);
  for (const r of reisen) {
    const problem = rtPassProblem(p, r);
    if (problem) karte.append(rvEl('p', 'rt-warnung', `${problem} – Reise ${r.name || r.id}`));
  }
  if (reisen.length) karte.append(rvEl('p', 'muted rt-reisen', 'Reisen: ' + reisen.map(r => r.name || r.id).join(' · ')));

  const form = rvEl('form', 'rt-form');
  let kuerzel = null;
  if (neu) {
    kuerzel = document.createElement('input');
    kuerzel.className = 'input'; kuerzel.required = true; kuerzel.pattern = '[a-z][a-z0-9\\-]{1,30}';
    kuerzel.placeholder = 'z. B. claudia';
    form.append(rvEl('label', 'field rt-feld', rvEl('span', 'field-label', 'Kürzel (a–z, ohne Umlaute)'), kuerzel));
  }
  for (const f of RT_FELDER) form.append(rtFeld(p, f));

  const meldung = rvEl('p', 'muted rt-meldung');
  const speichern = rvEl('button', 'btn btn-primary', 'Speichern');
  speichern.type = 'submit';
  const knoepfe = rvEl('div', 'rt-knoepfe', speichern);

  if (!neu) {
    const passBox = rvEl('div', 'rt-pass');
    for (const [art, wort] of [['pass', 'Passkopie'], ['ausweis', 'Ausweiskopie']]) {
      const vorhanden = p[art + '_kopie'];
      if (vorhanden) {
        const ansehen = rvEl('a', 'btn btn-secondary', rvIcon('id-card', 'ic-16'), rvEl('span', '', wort + ' ansehen'));
        ansehen.href = `/dashboard/api/reiseteilnehmer/person/${encodeURIComponent(p.id)}/${art}kopie?token=${encodeURIComponent(TOKEN)}`;
        ansehen.target = '_blank'; ansehen.rel = 'noopener';
        passBox.append(ansehen);
      }
      const datei = document.createElement('input');
      datei.type = 'file'; datei.accept = 'application/pdf,image/jpeg,image/png'; datei.hidden = true;
      const hochladen = rvEl('button', 'btn btn-secondary', vorhanden ? wort + ' ersetzen' : wort + ' hochladen');
      hochladen.type = 'button';
      hochladen.addEventListener('click', () => datei.click());
      datei.addEventListener('change', async () => {
        const f = datei.files && datei.files[0];
        if (!f) return;
        if (f.size > 8 * 1024 * 1024) { meldung.textContent = 'Datei größer als 8 MB.'; return; }
        meldung.textContent = 'Lade hoch …';
        try {
          await rtSchreiben('POST', `/api/reiseteilnehmer/person/${encodeURIComponent(p.id)}/${art}kopie`, f, 'application/octet-stream');
          await rtLaden();
          rtSeiteZeigen(document.getElementById('content'), trips, p.id);
        } catch (e) { meldung.textContent = 'Nicht hochgeladen: ' + e.message; }
      });
      passBox.append(hochladen, datei);
    }
    knoepfe.append(passBox);

    const aktivKnopf = rvEl('button', 'btn btn-secondary', p.aktiv === false ? 'Wieder aktivieren' : 'Deaktivieren');
    aktivKnopf.type = 'button';
    aktivKnopf.addEventListener('click', async () => {
      try {
        if (p.aktiv === false) await rtSchreiben('PUT', `/api/reiseteilnehmer/person/${encodeURIComponent(p.id)}`, { aktiv: true });
        else await rtSchreiben('DELETE', `/api/reiseteilnehmer/person/${encodeURIComponent(p.id)}`, {});
        await rtLaden();
        rtSeiteZeigen(document.getElementById('content'), trips, p.id);
      } catch (e) { meldung.textContent = 'Nicht geändert: ' + e.message; }
    });
    knoepfe.append(aktivKnopf);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = neu ? kuerzel.value.trim() : p.id;
    const body = {};
    for (const [schluessel] of RT_FELDER) body[schluessel] = form.elements[schluessel].value;
    speichern.disabled = true;
    meldung.textContent = 'Speichere …';
    try {
      await rtSchreiben('PUT', `/api/reiseteilnehmer/person/${encodeURIComponent(id)}`, body);
      await rtLaden();
      rtSeiteZeigen(document.getElementById('content'), trips, id);
    } catch (err) { meldung.textContent = 'Nicht gespeichert: ' + err.message; speichern.disabled = false; }
  });
  form.append(knoepfe, meldung);
  karte.append(form);
  return karte;
}

function rtSeiteZeigen(c, trips, fokusId) {
  const wurzel = rvEl('div', 'rt-seite');
  const zurueck = rvEl('button', 'btn btn-secondary', rvIcon('chevron-right', 'ic-16 rt-zurueck-ic'), rvEl('span', '', 'Reisen'));
  zurueck.type = 'button';
  zurueck.addEventListener('click', rtSeiteSchliessen);
  const neu = rvEl('button', 'btn btn-primary', '+ Person');
  neu.type = 'button';
  wurzel.append(rvEl('div', 'rt-leiste', zurueck, rvEl('h1', 'rt-titel', 'Reiseteilnehmer'), neu));
  wurzel.append(rvEl('p', 'muted rt-hinweis', 'Nur hier im Dashboard sichtbar. Pass- und Kartendaten gehen nicht an Telegram, Briefing, Reports oder KI.'));
  if (!RT.daten) { wurzel.append(rvEl('div', 'empty', 'Register nicht erreichbar.')); c.replaceChildren(wurzel); return; }
  const liste = rvEl('div', 'rt-liste');
  neu.addEventListener('click', () => { neu.disabled = true; liste.prepend(rtPersonKarte({ aktiv: true }, trips, true)); });
  const personen = rtPersonen(false).slice().sort((a, b) => (a.aktiv === false) - (b.aktiv === false));
  if (!personen.length) liste.append(rvEl('div', 'empty', 'Noch keine Personen erfasst.'));
  for (const p of personen) liste.append(rtPersonKarte(p, trips, false));
  wurzel.append(liste);
  c.replaceChildren(wurzel);
  const ziel = fokusId || decodeURIComponent((location.hash || '').replace(/^#rt-/, ''));
  if (ziel) { const el = document.getElementById('rt-' + ziel); if (el) el.scrollIntoView({ block: 'start' }); }
}
