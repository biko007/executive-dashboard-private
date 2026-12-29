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

const SEK = { ansicht: 'fuer-sie', filter: {}, csrf: '', daten: null, filterOffen: false, notizArt: 'kommentar' };
/* Sortierung (Owner 09.12.2026: „die ältesten Vorgänge vorne“) bleibt über Neuladen erhalten; leer = Dringlichkeit. */
const SEK_SORTIERUNG = [['', 'Dringlichkeit'], ['alt', 'älteste zuerst'], ['neu', 'neueste zuerst']];
try { const s = localStorage.getItem('sek-sortierung'); if (s === 'alt' || s === 'neu') SEK.filter.sortierung = s; } catch { /* privat: ohne Speicher */ }
/* Ruhende Vorgänge lassen sich direkt als erledigt markieren (Owner 07.12.2026); der Core nimmt „erledigt“ aus jedem Status an. */

/* Statusfilter in der Reihenfolge der Segmentzeile (Sekretariat v1, 08.12.2026); Einträge mit 0 entfallen. */
const SEK_ANSICHTEN = [
  /* „Wartet“ (Owner 11.12.2026): wartet mit Termin auf Zahlung/Antwort/Lieferung — nicht in „Für Sie“, nach Termin sortiert. */
  ['fuer-sie', 'Für Sie'], ['in-arbeit', 'In Arbeit'], ['wartet', 'Wartet'], ['weitere', 'Weitere offen'], ['kenntnis', 'Kenntnis'],
  /* Owner 15.12.2026: Wiedervorlage = ruht bis zum Datum; hier geht nichts verloren und alles ist zurückholbar. */
  ['ruhend', 'Ruhend (Wiedervorlage)'], ['erledigt', 'Erledigt'], ['alle', 'Alle'],
];
/* Unterreiter (Sekretariat v1): Vorgänge | Akten | Automatisch gebucht. Deeplink &ansicht=akten / &ansicht=automatik;
   die älteren Adressen &akten= und &akte=… gelten weiter. */
const SEK_BEREICHE = [['vorgaenge', 'Vorgänge'], ['zahlungen', 'Zahlungen'], ['privat', 'Privatausgaben'], ['akten', 'Akten'], ['automatik', 'Automatisch gebucht']];
/* Gruppen der Liste „Für Sie“ in fester Reihenfolge; leere entfallen. */
const SEK_GRUPPEN = [
  ['freigabe', 'Freigabe nötig', 'gold'],
  ['pruefen', 'Ergebnis prüfen', 'blau'],
  ['kenntnis', 'Zur Kenntnis', 'sand'],
];
/* Ein- und Ausfilter der Filterleiste (aufgeklappt unter „Filter“), mit Klartext für die aktiven Chips. */
const SEK_FILTER_NAMEN = { objekt: 'Objekt', mandant: 'Mandant', vorschlag: 'Art', frist_bis: 'Frist bis', wartetage: 'Wartezeit', delegiert: 'Delegation' };
/* Umbau Stufe 2 (14.12.2026): Statusknöpfe nur bei erlaubtem Übergang. Die Erlaubnis kommt aus der Übergangstabelle
   des Core (`aktionen` in Liste und Detail); fehlt sie (alter Core), gilt die bisherige Statusliste. */
function sekDarf(obj, aktion, bisher) {
  const a = obj && obj.aktionen;
  return a && typeof a[aktion] === 'boolean' ? bisher && a[aktion] : bisher;
}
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
  d: 'Frist wird eingetragen, danach wartet der Vorgang bis zur Frist (cc)',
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
/** Heutiges Datum JJJJ-MM-TT in Europe/Berlin (nicht UTC — sonst kippt die Frist kurz nach Mitternacht). */
function sekHeute(jetzt) {
  return new Date(jetzt ?? Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
}

// ── Reine Darstellungshilfen der Liste (getestet in test/sekretariat-v1.test.mjs) ──

/** Gruppe in „Für Sie“: die ART „nur zur Kenntnis“ (f) schlägt jeden Status, dann offene Freigabe, sonst Ergebnis prüfen. */
function sekGruppe(z) {
  if (z.vorschlag === 'f') return 'kenntnis';
  if (z.schritt && z.schritt.art === 'freigabe' && z.schritt.status === 'offen') return 'freigabe';
  return 'pruefen';
}
/** Farbton und Badge einer Karte — in allen Ansichten gleich, damit ein Vorgang überall gleich aussieht. */
function sekTon(z) {
  /* Owner 14.12.2026: Nach „Wartet…“ zeigt die Marke sofort „Wartet: <worauf> bis <Termin>“, nie mehr „Wartet auf Ihre Freigabe“. */
  if (z.status === 'wartet' && z.warten && z.warten.termin) {
    const w = String(z.warten.worauf || '');
    return { ton: 'neutral', text: `Wartet: ${w.length > 60 ? w.slice(0, 59) + '…' : w} bis ${sekDatum(z.warten.termin)}` };
  }
  /* Owner 15.12.2026: ruhend zeigt nie „Wartet auf Ihre Freigabe“, sondern das Datum. */
  if (z.status === 'ruhend') return { ton: 'neutral', text: z.ruhen && z.ruhen.bis ? `${z.ruhen.art === 'wiedervorlage' ? 'Wiedervorlage' : 'Ruht bis'} ${sekDatum(z.ruhen.bis)}` : 'Ruht' };
  if (z.vorschlag === 'f') return { ton: 'sand', text: 'Zur Kenntnis' };
  /* Umbau Stufe 3: Owner-Aufgabe nach gefundenem Entwurf und Rückfrage nach Ablehnen (Core: anzeigeVon). */
  if (z.schritt && z.schritt.art === 'aufgabe' && z.schritt.status === 'offen') return { ton: 'gold', text: 'Entwurf erstellt – bitte senden' };
  if (z.schritt && z.schritt.art === 'rueckfrage' && z.schritt.status === 'offen') return { ton: 'gold', text: 'Was stattdessen?' };
  if (z.schritt && z.schritt.art === 'freigabe' && z.schritt.status === 'offen') return { ton: 'gold', text: 'Wartet auf Ihre Freigabe' };
  if (z.schritt && z.schritt.status === 'pruefen') return { ton: 'blau', text: 'Ergebnis prüfen' };
  /* Owner 18.12.2026: Auftrag an cc > 60 Min ohne Ergebnis → sichtbare Warnung statt stillem Hängen (Core: ccWarnungVon). */
  if (z.ccWarnung && (z.status === 'freigegeben' || (z.schritt && z.schritt.status === 'uebergeben'))) return { ton: 'gold', text: '⚠️ ' + z.ccWarnung.text };
  if (z.status === 'freigegeben' || (z.schritt && z.schritt.status === 'uebergeben')) return { ton: 'neutral', text: 'In Arbeit (cc)' };
  const t = SEK_STATUS[z.status] || z.status || '';
  return { ton: 'neutral', text: t.charAt(0).toUpperCase() + t.slice(1) };
}
/** Fristzeile: „Frist 31.12. · in 23 Tagen“, überfällig „… · seit 1 Tag überfällig“, ohne Frist „Keine Frist“.
    Ab 60 Tagen Abstand nur das volle Datum. */
function sekFristText(z, heute) {
  const datum = z.frist || z.fristAbgelaufen;
  if (!datum) return { text: 'Keine Frist', spaet: false };
  const tage = Math.round((Date.parse(String(datum).slice(0, 10) + 'T00:00:00Z') - Date.parse(heute + 'T00:00:00Z')) / 86400000);
  const [j, m, t] = String(datum).slice(0, 10).split('-');
  if (tage > 60) return { text: `Frist ${t}.${m}.${j}`, spaet: false };
  const kurz = `Frist ${t}.${m}.`;
  if (tage < 0) return { text: `${kurz} · ${tage === -1 ? 'seit gestern' : 'seit ' + -tage + ' Tagen'} überfällig`, spaet: true };
  return { text: `${kurz} · ${tage === 0 ? 'heute' : tage === 1 ? 'morgen' : 'in ' + tage + ' Tagen'}`, spaet: false };
}
function sekWarteText(tage) {
  const n = Number(tage) || 0;
  return n === 0 ? 'seit heute unverändert' : n === 1 ? 'seit 1 Tag unverändert' : `seit ${n} Tagen unverändert`;
}
/** Objekt bzw. Mandant für Kontextzeile und Titel; ohne beides zählt ein führendes „privat“ im Titel. */
function sekObjektText(z) {
  const o = z.objekt || z.mandant || (/^privat\s/i.test(String(z.titel || '')) ? 'privat' : '');
  return o === 'privat' ? 'Privat' : o;
}
/** Titel = Klartext-Beschreibung aus dem Vorgang; ein führendes Objekt-/„privat“-Präfix entfällt, weil es in der Kontextzeile steht. */
function sekTitel(z) {
  const titel = String(z.titel || '').trim();
  const o = sekObjektText(z);
  if (!o) return titel || z.kurz || z.kennung;
  const praefix = new RegExp('^' + o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\s*[–:-]\\s*|\\s+)', 'i');
  const rest = titel.replace(praefix, '').trim();
  return rest || titel || z.kurz || z.kennung;
}
/** Bezug ohne Typ-Präfix und ohne Erläuterung in Klammern: „Klaus Bickel (mein verstorbener Vater)“ → „Klaus Bickel“. */
function sekBezugKurz(titel) {
  const t = String(titel || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  return t || String(titel || '');
}
/** Kontextzeile (Sentence Case, durch „·“ getrennt): Objekt/Mandant, Bezüge, Art mit Absender, Kennung. */
function sekKontext(z, mitBezuegen = true) {
  const teile = [];
  const o = sekObjektText(z);
  if (o) teile.push({ text: o });
  if (mitBezuegen) for (const b of z.bezuege || []) teile.push({ text: sekBezugKurz(b.titel), titel: SEK_BEZUG_ART[b.art] || b.art });
  if (z.vorschlagText) teile.push({ text: z.vorschlagText + (['c', 'e'].includes(z.vorschlag) && z.absender ? ' ' + sekAbsenderText(z.absender) : '') });
  if (z.delegiert) teile.push({ text: 'delegiert an ' + z.delegiert.name });
  teile.push({ text: z.kurz || z.kennung, kennung: true });
  return teile;
}
/** Beim Buchungsvorschlag (Art a) steht der Vorschlag als eigene Zeile unter dem Schritt — Inhalt unverändert, nur geteilt. */
function sekBuchungTeilen(z) {
  const text = String(z.naechsterSchritt || '');
  const m = z.vorschlag === 'a' ? text.match(/Buchungsvorschlag:\s*/i) : null;
  if (!m) return { schritt: text, buchung: '' };
  return { schritt: text.slice(0, m.index).replace(/[\s.;,]+$/, ''), buchung: text.slice(m.index + m[0].length).trim() };
}
/** Statusfilter mit Zahl; 0 entfällt, die gewählte Ansicht bleibt sichtbar. */
function sekSegmente(zaehler, aktuell) {
  return SEK_ANSICHTEN.filter(([id]) => id === aktuell || (zaehler[id] ?? 0) > 0).map(([id, text]) => ({ id, text, anzahl: zaehler[id] ?? 0 }));
}
/** Zeit kurz: heute „08:07“, sonst „07.12. 08:07“ (Europe/Berlin). */
function sekZeitKurz(iso, jetzt) {
  if (!iso) return '';
  const d = new Date(iso);
  const tag = (x) => x.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' });
  const uhr = d.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  return tag(d) === tag(new Date(jetzt ?? Date.now())) ? uhr : tag(d) + ' ' + uhr;
}
/** Bereich aus der Adresse: alte Deeplinks (&akten=, &akte=, &vorgang=) und neue (&ansicht=akten|automatik). */
function sekBereichAusAdresse(p) {
  if (p.get('vorgang')) return { bereich: 'detail', vorgang: p.get('vorgang') };
  if (p.get('akte')) return { bereich: 'akte', akte: p.get('akte') };
  if (p.get('akten') !== null || p.get('ansicht') === 'akten') return { bereich: 'akten' };
  if (p.get('ansicht') === 'automatik') return { bereich: 'automatik' };
  if (p.get('ansicht') === 'zahlungen') return { bereich: 'zahlungen' };
  if (p.get('ansicht') === 'privat') return { bereich: 'privat' };
  /* Statusliste aus der Adresse (Briefing-Links &ansicht=wartet bzw. fuer-sie, Owner 11.12.2026). */
  const liste = p.get('ansicht');
  if (liste && SEK_ANSICHTEN.some(([id]) => id === liste)) SEK.ansicht = liste;
  return { bereich: 'vorgaenge' };
}
/** Herkunft eines Verlaufseintrags für die Punktfarbe: cc, Sie, System oder Mail. */
function sekVerlaufQuelle(z) {
  if (z.typ === 'element') return 'mail';
  if (z.akteur === 'cc' || z.kanal === 'agent') return 'cc';
  if (z.kanal === 'system' || z.akteur === 'sekretariat' || z.akteur === 'system') return 'system';
  return 'sie';
}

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

/** Adresse ohne Neuladen: Vorgang, Akte oder Unterreiter (&ansicht=akten|automatik). */
function sekAdresse(vorgang, akte, bereich) {
  const url = new URL(window.location.href);
  url.searchParams.set('tab', 'sekretariat');
  url.searchParams.delete('token');
  if (vorgang) url.searchParams.set('vorgang', vorgang); else url.searchParams.delete('vorgang');
  if (akte) url.searchParams.set('akte', akte); else url.searchParams.delete('akte');
  url.searchParams.delete('akten');   // ältere Form, wird beim Öffnen noch verstanden
  if (bereich === 'akten' || bereich === 'automatik' || bereich === 'zahlungen' || bereich === 'privat') url.searchParams.set('ansicht', bereich); else url.searchParams.delete('ansicht');
  history.replaceState({ tab: 'sekretariat' }, '', url.pathname + url.search);
}

async function loadSekretariat() {
  const z = sekBereichAusAdresse(new URLSearchParams(location.search));
  if (z.bereich === 'detail') return sekDetail(z.vorgang);
  if (z.bereich === 'akte') return sekAkte(z.akte);
  if (z.bereich === 'akten') return sekAkten();
  if (z.bereich === 'automatik') return sekAutoBuchungen();
  if (z.bereich === 'zahlungen') return sekZahlungen();
  if (z.bereich === 'privat') return sekPrivat();
  return sekListe();
}

/** Unterreiter-Zeile über Liste, Akten und „Automatisch gebucht“ (wie die Snow-Unterreiter). */
function sekUnternav(aktiv) {
  return `<nav class="sek-unternav" aria-label="Sekretariat">${SEK_BEREICHE.map(([id, text]) =>
    `<button type="button" data-sek-aktion="bereich" data-bereich="${id}" aria-pressed="${id === aktiv}">${text}</button>`).join('')}
    <button type="button" class="sek-hd-knopf" data-sek-aktion="hansdampf" aria-expanded="${SEK.hdOffen ? 'true' : 'false'}" aria-controls="sekHansDampf" title="Allgemeiner Auftrag an Hans Dampf, nicht an einen einzelnen Vorgang gebunden">${sekIcon('pencil')} Hans Dampf</button></nav>` + sekHansDampfFeld();
}

/* Feld „Hans Dampf“ (Owner 13.12.2026): allgemeiner Auftrag ohne Vorgang, unauffällig oben im Sekretariat.
   Der Core legt ihn in die Prompt-Inbox (QUELLE: Dashboard-Owner) — wie eine Anweisung am Terminal,
   aber ohne Programmänderungen; Mail und Zahlung bleiben ausgeschlossen. Entwurf und Offen-Zustand
   überstehen das Neuzeichnen der Liste (SEK.hdText / SEK.hdOffen). */
function sekHansDampfFeld() {
  return `<div id="sekHansDampf" class="sek-hd"${SEK.hdOffen ? '' : ' hidden'}>
    <label for="sekHdText" class="sek-hd-titel">Auftrag an Hans Dampf – gilt allgemein, nicht nur für einen Vorgang</label>
    <textarea id="sekHdText" rows="3" maxlength="4000" placeholder="z. B. Keine der Kfz-Versicherungen kündigen, alle weiterlaufen lassen.">${esc(SEK.hdText || '')}</textarea>
    <div class="sek-hd-fuss">
      <span class="sek-meta">Geht als Auftrag an cc, Herkunft „Dashboard-Owner“. Keine Programmänderungen, keine Mail, keine Zahlung. Das Ergebnis kommt als Report und in Telegram.</span>
      <span id="sekHdStand" class="sek-meta" role="status">${esc(SEK.hdStand || '')}</span>
      <span id="sekHdKosten" class="sek-meta" title="Gesprächskosten Hans Dampf (Telegram), selbst gerechnet nach Preisliste">${esc(SEK.hdKosten || '')}</span>
      <button type="button" class="btn sek-btn-primaer" data-sek-aktion="hansdampf-senden">Übergeben</button>
    </div>
  </div>`;
}

function sekHansDampfUmschalten(knopf) {
  const feld = document.getElementById('sekHansDampf');
  if (!feld) return;
  SEK.hdOffen = feld.hidden;
  feld.hidden = !SEK.hdOffen;
  knopf.setAttribute('aria-expanded', SEK.hdOffen ? 'true' : 'false');
  if (SEK.hdOffen) { document.getElementById('sekHdText')?.focus(); sekHansDampfKosten(); }
}

/* Kostenspalte (Bauauftrag 15.12.2026, Punkt 9): heute / 7 / 30 Tage, API oder Abo. Fehler bleiben still. */
async function sekHansDampfKosten() {
  try {
    const k = await apiFetch('/api/sekretariat/hans-dampf-kosten');
    const usd = (x) => (Number(x) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $';
    const abo = (k.abrechnung && k.abrechnung.abo) > 0 ? ` (davon Abo-Gegenwert ${usd(k.abrechnung.abo)})` : '';
    SEK.hdKosten = `Gespräch: heute ${usd(k.heute)} · 7 Tage ${usd(k.tage7)} · 30 Tage ${usd(k.tage30)}${abo}`;
    const el = document.getElementById('sekHdKosten');
    if (el) el.textContent = SEK.hdKosten;
  } catch { /* Anzeige ist Beiwerk */ }
}

async function sekHansDampfSenden(knopf) {
  const feld = document.getElementById('sekHdText');
  const stand = document.getElementById('sekHdStand');
  const text = (feld?.value || '').trim();
  if (!text) { if (stand) stand.textContent = 'Bitte zuerst den Auftrag schreiben.'; feld?.focus(); return; }
  knopf.disabled = true;
  if (stand) stand.textContent = 'Wird übergeben …';
  try {
    const r = await sekSchreiben('/api/sekretariat/hans-dampf', { text });
    SEK.hdText = '';
    if (feld) feld.value = '';
    SEK.hdStand = `Übergeben (${r.auftrag}) – das Ergebnis kommt als Report.`;
  } catch (e) {
    SEK.hdStand = 'Nicht übergeben: ' + (e.message || 'Fehler');
  } finally {
    knopf.disabled = false;
    const st = document.getElementById('sekHdStand');
    if (st) st.textContent = SEK.hdStand;
  }
}
/* Entwurf mitschreiben, damit ein Neuzeichnen (Aktualisieren, Filter) den Text nicht verliert. */
document.addEventListener('input', (ev) => { if (ev.target && ev.target.id === 'sekHdText') SEK.hdText = ev.target.value; });

// ── Liste ────────────────────────────────────────────────────────────────

/** Die bisherigen Auswahlfelder — eingeklappt unter „Filter“; aktive Filter stehen als Chips neben dem Knopf. */
function sekFilterleiste(d) {
  const f = SEK.filter;
  const opt = (werte, aktuell, leer) => `<option value="">${leer}</option>` + werte.map((w) => {
    const wert = typeof w === 'string' ? w : w.wert;
    const text = typeof w === 'string' ? w : `${w.wert}) ${w.text}`;
    return `<option value="${esc(wert)}"${wert === aktuell ? ' selected' : ''}>${esc(text)}</option>`;
  }).join('');
  return `
    <div class="filterleiste sek-filterfeld" id="sekFilterFeld"${SEK.filterOffen ? '' : ' hidden'}>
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
    </div>`;
}
/** Chips der aktiven Filter (ohne Suche, die steht sichtbar im Feld), je mit × zum Entfernen. */
function sekFilterChips(d) {
  const f = SEK.filter;
  const klartext = (k, w) => {
    if (k === 'vorschlag') return (d.filterwerte.vorschlaege.find((x) => x.wert === w) || {}).text || w;
    if (k === 'frist_bis') return sekDatum(w);
    if (k === 'wartetage') return '≥ ' + w + ' Tage';
    if (k === 'delegiert') return w === 'alle' ? 'delegiert' : w === 'keine' ? 'nicht delegiert' : 'an ' + ((d.filterwerte.personen || []).find((p) => p.wert === w) || {}).text;
    return w;
  };
  return Object.entries(f).filter(([k, w]) => w && k !== 'q' && k !== 'sortierung').map(([k, w]) =>
    `<span class="sek-filterchip">${esc(SEK_FILTER_NAMEN[k] || k)}: ${esc(klartext(k, w))}
      <button type="button" data-sek-aktion="filter-weg" data-feld="${esc(k)}" aria-label="Filter ${esc(SEK_FILTER_NAMEN[k] || k)} entfernen">${sekIcon('x')}</button></span>`).join('');
}

const sekIcon = (name) => `<svg class="ic ic-16" aria-hidden="true"><use href="/dashboard/vendor/icons.svg#${name}"></use></svg>`;

/** Fristzeile, Wartezeit und Betrag — Zeile 1 der Karte. */
function sekKartenKopf(z, mitBadge = true, rechts = '') {
  const ton = sekTon(z);
  const frist = sekFristText(z, sekHeute());
  return `<div class="sek-k-kopf">
      ${mitBadge ? `<span class="sek-badge sek-${ton.ton}"><span class="sek-punkt"></span>${esc(ton.text)}</span>` : ''}
      <span class="sek-frist${frist.spaet ? ' sek-spaet' : ''}">${esc(frist.text)}</span>
      <span>${esc(sekWarteText(z.wartetage))}</span>
      ${z.betrag ? `<span class="sek-betrag">${esc(sekEuro(z.betrag))}</span>` : ''}${rechts}
    </div>`;
}
function sekKontextZeile(z, mitBezuegen = true) {
  return `<div class="sek-k-kontext">${sekKontext(z, mitBezuegen).map((t) =>
    `<span${t.kennung ? ' class="sek-kennung"' : ''}${t.titel ? ` title="${esc(t.titel)}"` : ''}>${esc(t.text)}</span>`).join('')}</div>`;
}
/** Aktionen: „Freigeben“ einziger Primärknopf (nur wo die Aktion existiert), rechts „Wartet…“/„Ruhen lassen“/„Erledigt“ als
    Umriss-Knöpfe. „Wartet…“ auf der Karte (Owner 29.12.2026, Telegram 78f0ad89) öffnet den Kasten der Detailseite an der Karte. */
function sekAktionen(z) {
  const kurz = esc(z.kurz || z.kennung);
  const freigabe = z.schritt && z.schritt.status === 'offen' && z.schritt.art === 'freigabe';
  return `<div class="sek-k-aktionen">
      ${freigabe ? `<button class="btn sek-btn-primaer" data-sek-aktion="freigeben-start" data-vorgang="${kurz}" data-schritt="${z.schritt.id}">Freigeben</button>
        ${z.kurzfassung && ['a', 'b', 'd'].includes(z.vorschlag) ? '' : `<span class="sek-folge">${esc(sekFreigabeFolge(z.vorschlag, z.absender))}</span>`}` : ''}
      <span class="sek-rechts">
        ${sekDarf(z, 'wartet', ['offen', 'freigegeben'].includes(z.status)) ? `<button class="btn sek-btn-umriss" data-sek-aktion="wartet-karte" data-vorgang="${kurz}" title="Wartet auf Zahlung, Antwort oder Lieferung">Wartet…</button>` : ''}
        ${sekDarf(z, 'ruhend', ['offen', 'wartet', 'freigegeben'].includes(z.status)) ? `<button class="btn sek-btn-umriss" data-sek-aktion="liste-ruhend" data-vorgang="${kurz}">Ruhen lassen</button>` : ''}
        ${sekDarf(z, 'erledigt', ['offen', 'wartet', 'ruhend', 'freigegeben'].includes(z.status)) ? `<button class="btn sek-btn-umriss" data-sek-aktion="liste-erledigt" data-vorgang="${kurz}">Erledigt</button>` : ''}
        ${sekDarf(z, 'aufwecken', z.status === 'ruhend') ? `<button class="btn sek-btn-umriss" data-sek-aktion="liste-zurueckholen" data-vorgang="${kurz}">Zurückholen</button>` : ''}
      </span>
    </div>${freigabe ? `<div id="sekVorschau-${z.schritt.id}"></div>` : ''}`;
}

/* Wartegrund (Owner 17.12.2026 08:17): „Hier in der Übersicht sehe ich eigentlich nicht, was das Problem ist.“ Fehlt für den
   Abschluss nur Externes (Bankumsatz, Lastschrift, Kartenbelastung), steht der Grund oben auf der Karte — nicht erst in der
   Pflichtdaten-Warnung nach „Freigeben“. Daten aus dem Core (sekretariat/wartegrund.ts); gesetzt wird erst mit „Wartet…“. */
function sekWartegrundZeile(z, mitKnopf) {
  const w = z && z.wartegrund;
  if (!w || z.status === 'wartet' || z.status === 'ruhend') return '';
  const kurz = esc(z.kurz || z.kennung);
  return `<div class="sek-wartegrund">⏳ ${esc(w.text)}${w.termin ? ` <span class="sek-folge">· Vorschlag: wartet bis ${esc(sekDatum(w.termin))}</span>` : ''}
      ${mitKnopf && sekDarf(z, 'wartet', ['offen', 'freigegeben'].includes(z.status)) ? `<button class="btn sek-btn-umriss" data-sek-aktion="wartet-karte" data-vorgang="${kurz}">Wartet…</button>` : ''}</div>`;
}
/* Pflichtangaben (Owner 17.12.2026: „Sollte ich jetzt nicht den fehlenden Beleg bereits in der Übersicht sehen?“): was für den
   Abschluss fehlt (Betrag, Bankumsatz/Gegenkonto, Beleg), steht oben auf Karte und Detail — zusätzlich zum Wartegrund. Daten aus
   dem Core (`fehlt`, sekretariat/pflichtdaten.ts); nur offene und freigegebene Vorgänge. */
function sekFehltZeile(z) {
  const f = z && Array.isArray(z.fehlt) ? z.fehlt : [];
  if (!f.length || !['offen', 'freigegeben'].includes(z.status)) return '';
  return `<div class="sek-fehlt">⚠️ Es fehlt: ${f.map(esc).join(', ')}</div>`;
}
/* Nichts rutscht still durch (Owner 17.12.2026): Dateien, Rechnungs-/Vertragsmails und gesendete Mails ohne Vorgang, letzte
   7 Tage. Nur sichtbar, wenn es welche gibt; aufklappbar, damit die Liste der Vorgänge oben bleibt. */
/* KI-first (17.12.2026): „zu prüfen“ = Netz-Treffer, unvollständig gelesen oder relevant aus Spam. Gesundheitspost seit
   22.12.2026 ohne Sonderkategorie (Owner). */
const SEK_NZ_ART = { gesendet: '📤 gesendet', dokument: '📄 Datei', mail: '✉️ Mail', pruefung: '🔎 zu prüfen' };
/* Stichprobe stiller Ablagen (KI-first 17.12.2026, Punkt 9): je Woche bis zu 35 still abgelegte Eingänge, KI-Zweitprüfung
   am Original. Nur die jüngste Woche. Owner-Screenshot 21.12.2026 („damit kann ich nichts anfangen“): eine Zeile Erklärung,
   alle geprüften Fälle (Verdacht zuerst) und je Zeile „Richtig abgelegt“ / „Doch wichtig“ mit Lernschleife. */
const SEK_SP_URTEIL = { relevant: '⚠️ relevant', unklar: '❔ unklar', unwichtig: '✓ unwichtig', fehler: '– nicht lesbar' };
function sekStichprobeKnoepfe(x) {
  if (x.owner) return `<div class="wiki-meta" style="margin-top:4px"><b>${x.owner.urteil === 'wichtig' ? '⚠️ Doch wichtig – steht jetzt unter „Nicht zugeordnet“' : '✓ Richtig abgelegt'}</b></div>`;
  const k = (u, t, kl) => `<button type="button" class="btn ${kl}" data-sek-aktion="sp-urteil" data-urteil="${u}" data-element="${esc(x.element)}">${t}</button>`;
  return `<div class="sek-nz-knoepfe" style="margin-top:4px">${k('richtig', 'Richtig abgelegt', 'sek-btn-umriss')}${k('wichtig', 'Doch wichtig', '')}</div>`;
}
/* Owner 22.12.2026 08:50: „Stichprobe, stille Ablage überhaupt nie sehen, bis sie jemand für notwendig hält, dass ich es mir
   anschaue … schon gar nicht ausgeklappt.“ Darum: unsichtbar, solange die KI-Zweitprüfung keinen Fall „relevant“ oder „unklar“
   ohne Owner-Urteil hat. Sonst genau eine eingeklappte Hinweiszeile mit nur diesen Fällen. Die Messung läuft weiter (Core). */
function sekStichprobeBlock(sp) {
  const l = sp && Array.isArray(sp.stichproben) ? sp.stichproben : [];
  if (!l.length) return '';
  const w = l[0];
  const rang = { relevant: 0, unklar: 1 };
  const offen = (w.faelle || []).filter((f) => (f.urteil === 'relevant' || f.urteil === 'unklar') && !f.owner)
    .sort((a, b) => (rang[a.urteil] ?? 9) - (rang[b.urteil] ?? 9));
  if (!offen.length) return '';
  const zeilen = offen.map((x) => `<tr><td>${esc(sekDatum(x.datum))}</td><td>${esc(SEK_SP_URTEIL[x.urteil] || x.urteil)}</td>
      <td><b>${esc(x.titel || x.element)}</b><div class="wiki-meta">${esc(x.von || '')}</div>
        <button type="button" class="sek-link" data-sek-aktion="original" data-element="${esc(x.element)}" data-typ="${/^d-/.test(x.element) ? 'dokument' : 'mail'}" data-ziel="sekSp-${esc(x.element)}">öffnen</button>
        <div id="sekSp-${esc(x.element)}"></div>${sekStichprobeKnoepfe(x)}</td>
      <td class="wiki-meta">${esc(x.grund || '')}<br>abgelegt: ${esc(x.ablage || '')}</td></tr>`).join('');
  const n = offen.length;
  return `<details class="sek-dkarte sek-nz" id="sek-stichprobe"${SEK.spOffen ? ' open' : ''}><summary><b>⚠ ${n} still abgelegte${n === 1 ? 'r Eintrag sollte' : ' Einträge sollten'} angesehen werden →</b></summary>
      <p class="wiki-meta" style="margin:8px 0 0">Die KI hat bei der wöchentlichen Nachprüfung (Woche ${esc(w.woche)}) Zweifel, ob ${n === 1 ? 'dieser Eintrag' : 'diese Einträge'} zu Recht still abgelegt ${n === 1 ? 'wurde' : 'wurden'}.</p>
      <table style="width:100%;margin-top:8px"><tr><th>Datum</th><th>KI-Zweitprüfung</th><th>Titel</th><th>Grund</th></tr>${zeilen}</table></details>`;
}
async function sekStichprobeUrteil(knopf) {
  const element = knopf.dataset.element;
  knopf.disabled = true;
  try {
    const r = await sekSchreiben(`/api/sekretariat/stichprobe/${encodeURIComponent(element)}/urteil`, { urteil: knopf.dataset.urteil });
    SEK.spOffen = true;
    if (r.inListe) SEK.nzOffen = true;
    await sekListe();
  } catch (e) {
    knopf.disabled = false;
    const z = document.getElementById('sekSp-' + element);
    if (z) z.innerHTML = `<div class="wiki-meta" style="color:var(--red, #b00)">Nicht gespeichert: ${esc(e.message)}</div>`;
  }
}
const SEK_NZ_DRINGLICH = { 1: '🔴 heute', 2: '🟠 diese Woche', 3: '🟡 später' };
function sekNichtZugeordnetBlock(nz) {
  const l = nz && Array.isArray(nz.eintraege) ? nz.eintraege : [];
  if (!l.length) return '';
  /* Rückstand-KI (Owner-Freigabe 19.12.2026 06:54): echt offene Fälle mit Dringlichkeit, der Core sortiert sie nach vorn. */
  const zeilen = l.map((x) => `<tr><td>${esc(sekDatum(x.zeit))}</td><td>${x.dringlichkeit ? `<b>${SEK_NZ_DRINGLICH[x.dringlichkeit] || ''}</b><br>` : ''}${esc(SEK_NZ_ART[x.art] || x.art)}</td>
      <td><b>${esc(x.titel || x.element)}</b><div class="wiki-meta">${esc(x.wo || '')}</div>
        ${(() => { /* Mail-Vorschau auch für gesendete Mails (Owner 25.12.2026): dieselbe Ansicht wie in der Vorgangsansicht. */
          const mail = (x.typ || x.art) === 'mail' || x.art === 'gesendet';
          return `<button type="button" class="sek-link" data-sek-aktion="original" data-element="${esc(x.element)}" data-typ="${mail ? 'mail' : 'dokument'}" data-ziel="sekNz-${esc(x.element)}">${mail ? 'Mail öffnen' : 'Datei öffnen'}</button>
        <div id="sekNz-${esc(x.element)}"></div>`; })()}${sekNzKnoepfe(x)}</td>
      <td class="wiki-meta">${esc(x.grund || '')}</td></tr>`).join('');
  return `<details class="sek-dkarte sek-nz" id="sek-nicht-zugeordnet"${SEK.nzOffen ? ' open' : ''}><summary><b>❓ Nicht zugeordnet</b> <span class="sek-zahl">${l.length}</span>
      <span class="wiki-meta">ohne Vorgang, bitte prüfen · Dateien/Mails 7 Tage, „zu prüfen“ 30 Tage</span></summary>
      ${sekNzErgebnisEinmal()}
      <table style="width:100%;margin-top:8px"><tr><th>Datum</th><th>Art</th><th>Titel</th><th>Grund</th></tr>${zeilen}</table>
      <div style="margin-top:8px"><button type="button" class="sek-link" data-sek-aktion="nz-entschieden">Als unwichtig, persönlich oder „später“ markierte anzeigen</button><div id="sekNzEntschieden"></div></div></details>`;
}

/* ── Knöpfe „Nicht zugeordnet“ (Owner-Freigabe 17.12.2026 23:27) ─────────────────────────────────────────────
   Seit 19.12.2026 (Owner 06:27: „bei dem oberen greetingseintrag kann man nicht mal eine rückmeldung geben“) auch an
   gesendeten Mails, dazu „Persönlich“: Freund/Familie, kein Handlungsbedarf, Absender bzw. Empfänger wird privater Kontakt.
   Fünf Entscheidungen je Eintrag, direkt wirksam (Core zuordnen.ts: gleicher Schreibweg, Verlauf, Audit, Lernschleife).
   Schlicht: kleine Knöpfe unter dem Titel, das Formular klappt darunter auf — auch auf dem iPhone ohne Dialogfenster. */
const SEK_NZ_STATUS = { offen: 'offen', wartet: 'wartet', freigegeben: 'bei cc', ruhend: 'ruht', erledigt: 'erledigt' };
function sekNzKnoepfe(x) {
  const id = esc(x.element);
  const k = (aktion, text) => `<button type="button" class="btn sek-btn-umriss sek-nz-knopf" data-sek-aktion="${aktion}" data-element="${id}">${text}</button>`;
  return `<div class="sek-nz-knoepfe" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">
      ${k('nz-vorgang', 'Zu Vorgang …')}${k('nz-neu', 'Neuer Vorgang')}${k('nz-unwichtig', 'Unwichtig')}${(x.typ || x.art) === 'mail' && x.art !== 'gesendet' ? k('nz-spam', 'Spam') : ''}${k('nz-persoenlich', 'Persönlich')}${k('nz-spaeter', 'Später')}</div>
    <div id="sekNzP-${id}" class="sek-nz-panel"></div>`;
}
function sekNzPanel(element) { return document.getElementById('sekNzP-' + element); }
function sekNzMeldung(panel, text, fehler) {
  const m = panel && panel.querySelector('.sek-nz-meldung');
  if (m) { m.textContent = text; m.style.color = fehler ? 'var(--red, #b00)' : ''; }
}
const SEK_NZ_VORSCHLAG = {};   // Element → Antwort von /vorschlag (einmal je Öffnen)
async function sekNzVorschlag(element) {
  if (!SEK_NZ_VORSCHLAG[element]) SEK_NZ_VORSCHLAG[element] = await apiFetch(`/api/sekretariat/nicht-zugeordnet/${encodeURIComponent(element)}/vorschlag`);
  return SEK_NZ_VORSCHLAG[element];
}
function sekNzTrefferZeile(element, v, gruende) {
  return `<div class="sek-nz-treffer" style="display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;margin:4px 0">
      <button type="button" class="btn sek-btn-umriss" data-sek-aktion="nz-zuordnen" data-element="${esc(element)}" data-vorgang="${esc(v.kennung)}">Zuordnen</button>
      <span><b>${esc(v.kurz || v.kennung)}</b> ${esc(v.titel || '')} <span class="wiki-meta">${esc(SEK_NZ_STATUS[v.status] || v.status)}${v.objekt ? ' · ' + esc(v.objekt) : ''}${gruende && gruende.length ? ' · ' + esc(gruende.join(', ')) : ''}</span></span></div>`;
}
async function sekNzOeffnen(knopf, art) {
  const element = knopf.dataset.element;
  const panel = sekNzPanel(element);
  if (!panel) return;
  if (panel.dataset.art === art) { panel.innerHTML = ''; panel.dataset.art = ''; return; }   // zweiter Klick klappt zu
  panel.dataset.art = art;
  const heute = new Date();
  if (art === 'unwichtig') {
    panel.innerHTML = `<div class="sek-nz-form" style="margin-top:6px">
        <label>Grund <select id="sekNzGrund-${esc(element)}">${(SEK.nzGruende || ['Werbung/Newsletter', 'nur zur Kenntnis', 'schon erledigt', 'Kopie/doppelt', 'betrifft mich nicht']).map((g) => `<option>${esc(g)}</option>`).join('')}<option value="sonstiges">sonstiges</option></select></label>
        <input type="text" id="sekNzText-${esc(element)}" placeholder="optional: kurzer Freitext" maxlength="300" style="width:100%;margin-top:4px">
        <button type="button" class="btn" data-sek-aktion="nz-unwichtig-ok" data-element="${esc(element)}" style="margin-top:4px">Still ablegen</button>
        <div class="sek-nz-meldung wiki-meta"></div></div>`;
    return;
  }
  if (art === 'persoenlich') {
    panel.innerHTML = `<div class="sek-nz-form" style="margin-top:6px">
        <div class="wiki-meta">Persönliche Post (Freund/Familie), kein Handlungsbedarf. Wird still abgelegt; Absender bzw. Empfänger gilt künftig als privater Kontakt.</div>
        <input type="text" id="sekNzPText-${esc(element)}" placeholder="optional: wer ist das (z. B. Freund)" maxlength="300" style="width:100%;margin-top:4px">
        <button type="button" class="btn" data-sek-aktion="nz-persoenlich-ok" data-element="${esc(element)}" style="margin-top:4px">Persönlich – still ablegen</button>
        <div class="sek-nz-meldung wiki-meta"></div></div>`;
    return;
  }
  if (art === 'spaeter') {
    const in7 = new Date(heute.getTime() + 7 * 86400000).toISOString().slice(0, 10);
    const morgen = new Date(heute.getTime() + 86400000).toISOString().slice(0, 10);
    panel.innerHTML = `<div class="sek-nz-form" style="margin-top:6px">
        <label>Wieder zeigen am <input type="date" id="sekNzBis-${esc(element)}" value="${in7}" min="${morgen}"></label>
        <button type="button" class="btn" data-sek-aktion="nz-spaeter-ok" data-element="${esc(element)}">Bis dahin ausblenden</button>
        <div class="sek-nz-meldung wiki-meta"></div></div>`;
    return;
  }
  panel.innerHTML = '<div class="wiki-meta" style="margin-top:6px">Lade Vorschläge …</div>';
  let d;
  try { d = await sekNzVorschlag(element); } catch (e) { panel.innerHTML = `<div class="wiki-meta">Nicht geladen: ${esc(e.message)}</div>`; return; }
  if (d.unwichtigGruende) SEK.nzGruende = d.unwichtigGruende;
  const ki = d.ki ? `<div class="wiki-meta">KI: ${d.ki.relevant ? (d.ki.bestehend ? 'gehört zu ' + esc(d.ki.bestehend) : 'neuer Vorgang') : 'unwichtig'} – ${esc(d.ki.begruendung || '')}</div>` : '';
  if (art === 'vorgang') {
    panel.innerHTML = `<div class="sek-nz-form" style="margin-top:6px">${ki}
        ${d.kandidaten.length ? (d.kandidaten.some((v) => !v.schwach) ? '<div><b>Passende Vorgänge</b></div>' : '<div class="wiki-meta">Nur schwache Treffer (ähnlicher Text) – im Zweifel unten suchen.</div>')
          + d.kandidaten.map((v) => sekNzTrefferZeile(element, v, v.gruende)).join('') : '<div class="wiki-meta">Kein passender Vorgang gefunden – bitte suchen.</div>'}
        <input type="search" data-nz-suche="${esc(element)}" data-familie="${d.element.familie ? '1' : ''}" placeholder="Alle Vorgänge durchsuchen (auch ruhend/erledigt) …" style="width:100%;margin-top:6px">
        <div id="sekNzSuchtreffer-${esc(element)}"></div>
        <label class="wiki-meta" style="display:block;margin-top:4px"><input type="checkbox" id="sekNzWeck-${esc(element)}" checked> Vorgang wieder öffnen, falls er ruht, wartet oder erledigt ist (neuer Fakt)</label>
        <div class="sek-nz-meldung wiki-meta"></div></div>`;
    return;
  }
  const n = d.neu;
  const optionen = Object.entries(SEK_NZ_VORSCHLAEGE).map(([k, t]) => `<option value="${k}"${k === n.vorschlag ? ' selected' : ''}>${esc(t)}</option>`).join('');
  panel.innerHTML = `<div class="sek-nz-form" style="margin-top:6px">${ki}
      <div class="wiki-meta">${n.ausKi ? 'Vorbelegt mit dem KI-Vorschlag – bitte anpassen.' : 'Kein KI-Vorschlag vorhanden – bitte ausfüllen.'}</div>
      <label style="display:block">Titel <input type="text" id="sekNzTitel-${esc(element)}" value="${esc(n.titel)}" maxlength="140" style="width:100%"></label>
      <label style="display:block">Objekt <input type="text" id="sekNzObjekt-${esc(element)}" value="${esc(n.objekt || '')}" placeholder="z. B. MG24, privat oder leer" maxlength="10"${d.element.familie ? ' disabled' : ''}></label>
      <label style="display:block">Nächster Schritt <textarea id="sekNzSchritt-${esc(element)}" rows="3" style="width:100%">${esc(n.naechsterSchritt)}</textarea></label>
      <label style="display:block">Art <select id="sekNzArt-${esc(element)}">${optionen}</select></label>
      <button type="button" class="btn" data-sek-aktion="nz-neu-ok" data-element="${esc(element)}" style="margin-top:4px">Vorgang anlegen</button>
      <div class="sek-nz-meldung wiki-meta"></div></div>`;
}
const SEK_NZ_VORSCHLAEGE = { a: 'Beleg ablegen + Buchungsvorschlag', b: 'Fakten einarbeiten', c: 'Antwortentwurf', d: 'Frist/Termin anlegen', e: 'Reklamation/Widerspruch', f: 'nur zur Kenntnis' };
let sekNzSuchTimer = null;
function sekNzSuchen(feld) {
  clearTimeout(sekNzSuchTimer);
  sekNzSuchTimer = setTimeout(async () => {
    const element = feld.dataset.nzSuche;
    const ziel = document.getElementById('sekNzSuchtreffer-' + element);
    if (!ziel) return;
    const q = feld.value.trim();
    if (q.length < 2) { ziel.innerHTML = ''; return; }
    try {
      const d = await apiFetch(`/api/sekretariat/vorgang-suche?q=${encodeURIComponent(q)}${feld.dataset.familie ? '&familie=1' : ''}`);
      ziel.innerHTML = d.treffer.length ? d.treffer.map((v) => sekNzTrefferZeile(element, v, null)).join('') : '<div class="wiki-meta">Kein Vorgang gefunden.</div>';
    } catch (e) { ziel.innerHTML = `<div class="wiki-meta">Suche fehlgeschlagen: ${esc(e.message)}</div>`; }
  }, 300);
}
/** Eine Entscheidung senden; danach Liste neu laden (Kasten bleibt offen) und das Ergebnis kurz zeigen. */
async function sekNzEntscheiden(knopf, body) {
  const element = knopf.dataset.element;
  const panel = sekNzPanel(element);
  knopf.disabled = true;
  try {
    const r = await sekSchreiben(`/api/sekretariat/nicht-zugeordnet/${encodeURIComponent(element)}/entscheiden`, body);
    delete SEK_NZ_VORSCHLAG[element];
    SEK.nzOffen = true;
    SEK.nzErgebnis = r.art === 'vorgang' ? `Zugeordnet zu ${r.kurz || r.vorgang}${r.hinweis ? ' – ' + r.hinweis : ''}.`
      : r.art === 'neu' ? `Vorgang ${r.kurz || r.vorgang} angelegt.` : r.art === 'unwichtig' ? 'Still abgelegt (auffindbar unter „als unwichtig markierte“).'
      : r.art === 'persoenlich' ? `Persönlich – still abgelegt${r.kontakt && r.kontakt.length ? `; privater Kontakt: ${r.kontakt.join(', ')}` : ''}.`
      : `Ausgeblendet bis ${sekDatum(body.bis)}.`;
    await sekListe();
  } catch (e) {
    knopf.disabled = false;
    sekNzMeldung(panel, 'Nicht gespeichert: ' + e.message, true);
  }
}
async function sekNzEntschiedenZeigen() {
  const ziel = document.getElementById('sekNzEntschieden');
  if (!ziel) return;
  if (ziel.innerHTML) { ziel.innerHTML = ''; return; }
  try {
    const d = await apiFetch('/api/sekretariat/nicht-zugeordnet/entschieden');
    ziel.innerHTML = !d.eintraege.length ? '<div class="wiki-meta">Keine in den letzten 30 Tagen.</div>'
      : `<table style="width:100%;margin-top:6px"><tr><th>Datum</th><th>Titel</th><th>Entscheidung</th><th></th></tr>${d.eintraege.map((x) => `<tr><td>${esc(sekDatum(x.zeit))}</td>
          <td><b>${esc(x.titel || x.element)}</b><div class="wiki-meta">${esc(x.wo || '')}</div></td>
          <td class="wiki-meta">${x.art === 'unwichtig' ? 'unwichtig: ' + esc(x.grund || '') : x.art === 'persoenlich' ? esc(x.grund || 'persönlich') : 'später: bis ' + esc(sekDatum(x.bis))}</td>
          <td><button type="button" class="btn sek-btn-umriss" data-sek-aktion="nz-zurueck" data-element="${esc(x.element)}">Zurück in die Liste</button></td></tr>`).join('')}</table>`;
  } catch (e) { ziel.innerHTML = `<div class="wiki-meta">Nicht geladen: ${esc(e.message)}</div>`; }
}
async function sekNzZuruecknehmen(knopf) {
  knopf.disabled = true;
  try {
    await sekSchreiben(`/api/sekretariat/nicht-zugeordnet/${encodeURIComponent(knopf.dataset.element)}/zuruecknehmen`, {});
    SEK.nzOffen = true;
    SEK.nzErgebnis = 'Zurück in der Liste.';
    await sekListe();
  } catch (e) { knopf.disabled = false; knopf.textContent = 'Fehler: ' + e.message; }
}
/* ── Spam (Owner-Auftrag 22.12.2026 16:56/16:57) ─────────────────────────────────────────────────────────────
   Ein Klick: Absender gesperrt (Spam-Liste), Abmeldung über den Abmelde-Kopf versucht, Mail in den Spam-Ordner (nur eigene
   Postfächer). Bestätigung am Ort, der Eintrag verschwindet, die Ansicht springt nicht (keine Neuladung der Liste). */
async function sekNzSpam(knopf) {
  const element = knopf.dataset.element;
  const zeile = knopf.closest('tr');
  knopf.disabled = true;
  knopf.textContent = 'Spam … (Abmeldung läuft)';
  try {
    const r = await sekSchreiben(`/api/sekretariat/nicht-zugeordnet/${encodeURIComponent(element)}/entscheiden`, { art: 'spam' });
    delete SEK_NZ_VORSCHLAG[element];
    const mit = r.mitAbgelegt ? ` Dazu ${r.mitAbgelegt} weitere Post dieses Absenders abgelegt` : '';
    if (zeile) {
      zeile.innerHTML = `<td colspan="4"><div role="status" style="color:var(--green, #1a7f37);font-weight:600">✓ ${esc(r.satz || 'Absender gesperrt')}.${esc(mit)}</div></td>`;
    }
    /* Weitere Post desselben Absenders verschwindet ebenfalls aus der Liste (ohne Neuladen). */
    let weg = 1;
    for (const id of r.mitElemente || []) {
      const k = document.querySelector(`#sek-nicht-zugeordnet [data-sek-aktion="nz-spam"][data-element="${CSS.escape(id)}"]`);
      const tr = k && k.closest('tr');
      if (tr) { tr.remove(); weg++; }
    }
    const zahl = document.querySelector('#sek-nicht-zugeordnet .sek-zahl');
    if (zahl) zahl.textContent = String(Math.max(0, Number(zahl.textContent) - weg));
    const sz = document.querySelector('#sek-spam .sek-zahl');
    if (sz) sz.textContent = String(Number(sz.textContent || 0) + 1);
  } catch (e) {
    knopf.disabled = false;
    knopf.textContent = 'Spam';
    sekNzMeldung(sekNzPanel(element), 'Nicht gespeichert: ' + e.message, true);
  }
}
const SEK_SPAM_ABMELDUNG = { abgemeldet: 'abgemeldet', 'mail-gesendet': 'Abmelde-Mail gesendet', 'nur-mail': 'Abmeldung nur per Mail möglich – nicht gesendet', formular: 'nicht möglich (Formular)',
  'nicht-moeglich': 'nicht möglich', fehlgeschlagen: 'fehlgeschlagen', 'fremdes-postfach': 'fremdes Postfach – nur ausgeblendet', offen: 'offen' };
function sekSpamBlock(d) {
  const l = d && Array.isArray(d.eintraege) ? d.eintraege : [];
  const zeilen = l.map((x) => `<tr><td>${esc(sekDatum(x.seit))}</td>
      <td><b>${esc(x.adresse)}</b><div class="wiki-meta">${esc(x.titel || '')} · ${esc(x.quelle || '')}</div></td>
      <td>${x.umfang === 'ganz' ? '<b>ganz</b>' : 'nur Werbung'}</td>
      <td class="wiki-meta">${esc(SEK_SPAM_ABMELDUNG[x.abmeldung && x.abmeldung.ergebnis] || '')}${x.abmeldung && (x.abmeldung.ergebnis === 'abgemeldet' || x.abmeldung.ergebnis === 'mail-gesendet') ? ' am ' + esc(sekDatum(x.abmeldung.zeit)) : ''}${x.abmeldeMail ? '<br>an ' + esc(x.abmeldeMail.an) + ' aus ' + esc(x.abmeldeMail.postfach) + ', ' + esc(new Date(x.abmeldeMail.zeit).toLocaleString('de-DE')) : x.abmeldung && x.abmeldung.hinweis ? '<br>' + esc(x.abmeldung.hinweis) : ''}${x.ignoriert ? '<br><b>ignoriert Abmeldung</b>' : ''}</td>
      <td class="wiki-meta">${esc(x.verschoben || '')}</td>
      <td><button type="button" class="btn sek-btn-umriss" data-sek-aktion="spam-aufheben" data-adresse="${esc(x.adresse)}">Kein Spam</button></td></tr>`).join('');
  return `<details class="sek-dkarte sek-nz" id="sek-spam"><summary><b>🚫 Spam</b> <span class="sek-zahl">${l.length}</span>
      <span class="wiki-meta">gesperrte Absender · neue Post still abgelegt, ohne KI</span></summary>
      ${l.length ? `<table style="width:100%;margin-top:8px"><tr><th>Seit</th><th>Absender</th><th>Umfang</th><th>Abmeldung</th><th>Spam-Ordner</th><th></th></tr>${zeilen}</table>` : '<div class="wiki-meta" style="margin-top:6px">Noch kein Absender gesperrt.</div>'}</details>`;
}
async function sekKeinSpam(knopf) {
  knopf.disabled = true;
  try {
    const r = await sekSchreiben('/api/sekretariat/spam/kein-spam', { adresse: knopf.dataset.adresse });
    const zeile = knopf.closest('tr');
    if (zeile) zeile.innerHTML = `<td colspan="5"><div role="status" style="color:var(--green, #1a7f37);font-weight:600">✓ Kein Spam: ${esc(r.adresse)} entsperrt, ${r.zurueck} Post zurück in der Bewertung${r.postfach === 'ja' ? ', Mail zurück im Posteingang' : ''}.</div></td>`;
    const sz = document.querySelector('#sek-spam .sek-zahl');
    if (sz && Number(sz.textContent) > 0) sz.textContent = String(Number(sz.textContent) - 1);
  } catch (e) { knopf.disabled = false; knopf.textContent = 'Fehler: ' + e.message; }
}

/** Ergebnis der letzten Entscheidung genau einmal zeigen (danach wieder leer). */
function sekNzErgebnisEinmal() {
  const t = SEK.nzErgebnis; SEK.nzErgebnis = '';
  return t ? `<div class="sek-folge" role="status">✓ ${esc(t)}</div>` : '';
}
const sekNzWert = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
/** Karte eines Vorgangs (Liste „Für Sie“ und alle flachen Ansichten). */
function sekKarte(z) {
  const ton = sekTon(z);
  /* Owner 09.12.2026: Kurzfassung statt des ausführlichen Schritts (der bleibt in der Detailansicht unter „Einzelheiten“). */
  const { schritt, buchung } = z.kurzfassung ? { schritt: '', buchung: '' } : sekBuchungTeilen(z);
  return `
    <article class="sek-karte sek-${ton.ton}">
      ${sekKartenKopf(z)}
      ${sekWartegrundZeile(z, false)}
      ${sekFehltZeile(z)}
      <h3 class="sek-k-titel"><a href="#" data-sek-aktion="oeffnen" data-vorgang="${esc(z.kurz || z.kennung)}">${esc(sekTitel(z))}</a></h3>
      ${sekKontextZeile(z)}
      ${schritt ? `<div class="sek-schritt"><div class="sek-clamp"><b>Nächster Schritt (cc):</b> ${esc(schritt)}</div>
        <button type="button" class="sek-mehr" data-sek-aktion="mehr" hidden>mehr</button></div>` : ''}
      ${buchung ? `<div class="sek-buchung"><b>Buchungsvorschlag:</b> ${esc(buchung)}</div>` : ''}
      ${z.warten ? `<div class="sek-folge sek-wartet">⏳ Wartet auf ${esc(z.warten.worauf)} – Termin ${esc(sekDatum(z.warten.termin))}</div>` : ''}
      ${z.kurzfassung ? `<div class="sek-schritt sek-kurzfassung">${esc(z.kurzfassung)}</div>` : ''}
      ${sekAktionen(z)}
    </article>`;
}

/** Einzeiler der Gruppe „Zur Kenntnis“: Punkt, Titel, Betrag, Frist, Knöpfe. „Ruhen lassen“ war der Anlass
    der Owner-Anfrage 08.12.2026 (Kenntnis-Vorgänge blieben oben stehen) — darf hier nicht fehlen. */
function sekEinzeiler(z) {
  const frist = sekFristText(z, sekHeute());
  return `<div class="sek-zeile">
      <span class="sek-punkt"></span>
      <a href="#" class="sek-z-titel" data-sek-aktion="oeffnen" data-vorgang="${esc(z.kurz || z.kennung)}">${esc(sekTitel(z))}</a>
      ${z.betrag ? `<span class="sek-betrag">${esc(sekEuro(z.betrag))}</span>` : ''}
      <span class="sek-z-frist${frist.spaet ? ' sek-spaet' : ''}">${esc(frist.text)}</span>
      ${sekDarf(z, 'ruhend', ['offen', 'wartet', 'freigegeben'].includes(z.status)) ? `<button class="btn sek-btn-umriss" data-sek-aktion="liste-ruhend" data-vorgang="${esc(z.kurz || z.kennung)}">Ruhen lassen</button>` : ''}
      ${sekDarf(z, 'erledigt', ['offen', 'wartet', 'ruhend', 'freigegeben'].includes(z.status)) ? `<button class="btn sek-btn-umriss" data-sek-aktion="liste-erledigt" data-vorgang="${esc(z.kurz || z.kennung)}">Erledigt</button>` : ''}
      ${sekDarf(z, 'aufwecken', z.status === 'ruhend') ? `<button class="btn sek-btn-umriss" data-sek-aktion="liste-zurueckholen" data-vorgang="${esc(z.kurz || z.kennung)}">Zurückholen</button>` : ''}
    </div>`;
}

/** „Für Sie“ in drei Gruppen (Freigabe, Ergebnis prüfen, Kenntnis); leere Gruppen entfallen. */
function sekGruppenHtml(vorgaenge) {
  return SEK_GRUPPEN.map(([id, titel, ton]) => {
    const liste = vorgaenge.filter((z) => sekGruppe(z) === id);
    if (!liste.length) return '';
    const inhalt = id === 'kenntnis' ? `<div class="sek-zeilen">${liste.map(sekEinzeiler).join('')}</div>` : `<div class="sek-stapel">${liste.map(sekKarte).join('')}</div>`;
    return `<section class="sek-gruppe" data-gruppe="${id}"><h2 class="sek-g-titel sek-${ton}">${titel} <span class="sek-zahl">${liste.length}</span></h2>${inhalt}</section>`;
  }).join('');
}

async function sekListe() {
  sekAdresse(null);
  const c = document.getElementById('content');
  const q = new URLSearchParams({ ansicht: SEK.ansicht });
  for (const [k, w] of Object.entries(SEK.filter)) if (w) q.set(k, w);
  let d;
  try { d = await apiFetch('/api/sekretariat/vorgaenge?' + q.toString()); }
  catch (e) {
    c.innerHTML = sekUnternav('vorgaenge') + '<div class="empty">Sekretariat nicht erreichbar: ' + esc(e.message === 'HTTP 503' ? SEK_FEHLER.AKTE_FEHLT : netzFehlerText(e)) + '</div>';
    return;
  }
  SEK.daten = d;
  let nz = null;
  try { nz = await apiFetch('/api/sekretariat/nicht-zugeordnet'); } catch { nz = null; }   // Fehler → ohne Kasten, Liste bleibt
  let spam = null;
  try { spam = await apiFetch('/api/sekretariat/spam'); } catch { spam = null; }   // Spam-Liste (Owner 22.12.2026)
  let sp = null;
  try { sp = await apiFetch('/api/sekretariat/stichprobe'); } catch { sp = null; }   // KI-first 17.12.2026: Stichprobe stiller Ablagen
  /* Ansichten mit 0 Vorgängen ausblenden, die gewählte bleibt sichtbar (Claude-Design 08.12.2026). */
  const segmente = sekSegmente(d.zaehler, SEK.ansicht).map((s) =>
    `<button type="button" class="${s.id === SEK.ansicht ? 'an' : ''}" aria-pressed="${s.id === SEK.ansicht}" data-sek-aktion="ansicht" data-ansicht="${s.id}">${s.text}<b>${s.anzahl}</b></button>`).join('');
  const anzahlFilter = Object.entries(SEK.filter).filter(([k, w]) => w && k !== 'q' && k !== 'sortierung').length;
  const sortierung = SEK.filter.sortierung || '';
  const inhalt = !d.vorgaenge.length ? '<div class="empty">Keine Vorgänge in dieser Ansicht.</div>'
    : SEK.ansicht === 'fuer-sie' ? sekGruppenHtml(d.vorgaenge)
    : `<div class="sek-stapel sek-flach">${d.vorgaenge.map(sekKarte).join('')}</div>`;
  c.innerHTML = `
    ${sekUnternav('vorgaenge')}
    <div class="sek-kopf">
      <div class="sek-seg" role="group" aria-label="Status">${segmente}</div>
      <div class="sek-zeile2">
        <label class="sek-suche">${sekIcon('search')}<input type="search" data-sek-filter="q" placeholder="Suche in Vorgängen, Absendern, Beträgen …" aria-label="Suche" value="${esc(SEK.filter.q || '')}"></label>
        <button type="button" class="btn sek-btn-umriss" data-sek-aktion="filter" aria-expanded="${SEK.filterOffen}" aria-controls="sekFilterFeld">Filter${anzahlFilter ? ' (' + anzahlFilter + ')' : ''} ${sekIcon('chevron-down')}</button>
        <select class="sek-sortierung" data-sek-filter="sortierung" aria-label="Sortierung">${SEK_SORTIERUNG
          .map(([w, t]) => `<option value="${w}"${sortierung === w ? ' selected' : ''}>Sortierung: ${t}</option>`).join('')}</select>
        ${sekFilterChips(d)}
        <button type="button" class="btn sek-btn-leise" data-sek-aktion="aktualisieren" title="Alle Postfächer und Ablagen durchsuchen und mit den Bankumsätzen abgleichen (sonst stündlich um :01). Bankkonten vorher im Bereich Banking aktualisieren.">${sekIcon('refresh-cw')} Aktualisieren</button>
        <div class="sek-meta"><span id="sekAktualisierenStand" role="status"></span><span>Sortiert nach ${esc((SEK_SORTIERUNG.find(([w]) => w === sortierung) || SEK_SORTIERUNG[0])[1])}</span><span>Freigaben gelten einmal, für den gezeigten Stand</span></div>
      </div>
      ${sekFilterleiste(d)}
    </div>
    <div id="sekListeMeldung" class="wiki-meta" role="status"></div>
    ${sekNichtZugeordnetBlock(nz)}
    ${sekStichprobeBlock(sp)}
    <div id="sekListe">${inhalt}</div>
    ${d.vorgaenge.length ? `<p class="sek-erklaerung">${SEK_KNOPF_HINWEIS}</p>` : ''}
    ${sekSpamBlock(spam)}`;   /* Spam ganz unten (Owner 25.12.2026 08:59: oben nicht sehen) */
  sekMehrPruefen();
  stamp();
  sekLaufStandZeigen();
}

/* „mehr“ nur zeigen, wo der Text wirklich über zwei Zeilen hinausgeht (gemessen, nicht geschätzt). */
function sekMehrPruefen() {
  document.querySelectorAll('#content .sek-schritt').forEach((s) => {
    const text = s.querySelector('.sek-clamp');
    const knopf = s.querySelector('.sek-mehr');
    if (text && knopf) knopf.hidden = !(text.scrollHeight > text.clientHeight + 2);
  });
}
function sekMehrUmschalten(knopf) {
  const s = knopf.closest('.sek-schritt');
  const offen = s.classList.toggle('offen');
  knopf.textContent = offen ? 'weniger' : 'mehr';
  knopf.setAttribute('aria-expanded', String(offen));
}

/* Owner 03.12.2026: „Erledigt“ direkt in der Übersicht — für Dinge, die nicht hier behandelt
   werden sollen. Gleicher Weg wie im Detail (Ereignis „erledigt“, Verlauf + Audit), umkehrbar
   über Ansicht „Erledigt“ → Titel anklicken → „Wieder öffnen“. */
/* Owner 08.12.2026: auch „Ruhen lassen“ direkt in der Übersicht — z. B. für Kenntnis-Vorgänge, die sonst
   oben in „Für Sie“ stehen bleiben. Neue Post weckt einen ruhenden Vorgang von selbst (lauf.ts). */
async function sekListeErledigt(knopf, art = 'erledigt') {
  const kurz = knopf.dataset.vorgang;
  /* Punkt 1 (Owner 10.12.2026): Ruhen nur mit Bedingung und Wiedervorlage. */
  let text = 'in der Übersicht als erledigt markiert';
  let datum;
  if (art === 'ruhend') {
    const bedingung = window.prompt(`${kurz} ruhen lassen – worauf wird gewartet? (z. B. „Kartenumsatz SWISS ~7.561 €“)`, '');
    if (bedingung === null) return;
    if (bedingung.trim().length < 5) { const m = document.getElementById('sekListeMeldung'); if (m) m.textContent = `${kurz}: Ruhen lassen braucht eine Bedingung.`; return; }
    const vorschlag = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    datum = window.prompt('Spätestens wieder vorlegen am (JJJJ-MM-TT):', vorschlag);
    if (datum === null) return;
    text = bedingung.trim();
  }
  knopf.disabled = true;
  try {
    await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/ereignis`, { art, text, datum: datum || undefined });
    await sekListe();
    const m = document.getElementById('sekListeMeldung');
    if (m) m.textContent = art === 'ruhend'
      ? `${kurz} ruht bis ${datum}. Erfüllte Bedingung, neue Post oder das Datum holen ihn von selbst zurück.`
      : `${kurz} ist erledigt. Rückgängig: Ansicht „Erledigt“ → Titel anklicken → „Wieder öffnen“.`;
  } catch (e) {
    knopf.disabled = false;
    const m = document.getElementById('sekListeMeldung');
    if (m) m.textContent = `${kurz}: nicht gespeichert – ${e.message}`;
  }
}

/* Owner 03.12.2026: „Aktualisieren“ startet den Stundenlauf sofort (alle Postfächer und
   Ablagen, nur lesend) und lädt die Liste neu, sobald er fertig ist. Banken holt er nicht ab (dafür
   „Konten abrufen →“, Banking, pushTAN); die schon geholten Umsätze gleicht er seit 09.12.2026 mit den
   Vorgängen ab (zahlungsabgleich.ts). */
function sekLaufStandText(s) {
  /* Owner 08.12.2026: „Letzter Suchlauf“ (wann zuletzt gesucht wurde) ist etwas anderes als „Neues zuletzt“ im Kopf
     (wann zuletzt wirklich etwas Neues ankam) — beide bleiben, klar beschriftet. */
  return s && s.letztesEnde ? 'Letzter Suchlauf ' + sekZeitKurz(s.letztesEnde) + (s.ergebnis && s.ergebnis !== 'success' ? ' (mit Fehler)' : '') : '';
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
      if (z2) z2.textContent = (s.ergebnis === 'success' ? 'Letzter Suchlauf ' : 'Suchlauf mit Fehler beendet ') + sekZeitKurz(s.letztesEnde || new Date().toISOString())
        + ' (' + Math.round((Date.now() - start) / 1000) + ' s)';
      return;
    }
  }
  SEK.aktualisiertLaeuft = false; knopf.disabled = false;
  if (z) z.textContent = 'Der Lauf dauert länger als üblich – die Liste wird mit dem nächsten Öffnen aktuell.';
}

// ── Detail ───────────────────────────────────────────────────────────────

const SEK_VERLAUF_WER = { cc: 'cc', sie: 'Sie', system: 'System' };
/** Verlauf als Zeitleiste; Punktfarbe nach Quelle (cc = accent, Sie = navy, System = grau, Mail = gold). */
function sekZeitleiste(z) {
  const quelle = sekVerlaufQuelle(z);
  if (z.typ === 'element') {
    const wer = (z.elementTyp === 'mail' ? (z.richtung === 'gesendet' ? 'Mail von Ihnen' : 'Mail von ' + (z.von || '–')) : 'Dokument' + (z.von ? ' von ' + z.von : ''));
    return `<li class="sek-v-${quelle}"><div class="sek-v-wann">${esc(fmtDT(z.zeit))} · ${esc(wer)}</div>
      <div><b>${esc(z.titel)}</b> · <button type="button" class="sek-link" data-sek-aktion="original" data-element="${esc(z.kennung)}" data-typ="${esc(z.elementTyp || '')}">${z.elementTyp === 'mail' ? 'Mail öffnen' : 'Datei öffnen'}</button></div>
      ${z.erwartet ? `<div class="sek-v-sub">Erwartet: ${esc(z.erwartet)}${z.bis ? ' bis ' + esc(sekDatum(z.bis)) : ''}</div>` : ''}
      <div id="sekOriginal-${esc(z.kennung)}"></div></li>`;
  }
  const wer = SEK_VERLAUF_WER[quelle] + (quelle === 'sie' && z.kanal && z.kanal !== 'dashboard' ? ' (' + z.kanal + ')' : '');
  return `<li class="sek-v-${quelle}"><div class="sek-v-wann">${esc(fmtDT(z.zeit))} · ${esc(wer)}</div>
    <div><b>${esc(SEK_EREIGNIS[z.art] || z.art)}</b>${z.text ? ': <span class="sek-v-text">' + esc(z.text) + '</span>' : ''}</div>
    ${z.auftragNr ? `<div class="sek-v-sub">Auftrag ${esc(z.auftragNr)}</div>` : ''}</li>`;
}

/** Schrittext als Aufzählung, wo die KI „- “-Zeilen geschrieben hat; die erste Zeile bleibt Satz. */
function sekSchrittHtml(text) {
  const zeilen = String(text || '').split(/\n/).map((x) => x.trim()).filter(Boolean);
  const punkte = zeilen.filter((x) => /^[-•]\s+/.test(x));
  const saetze = zeilen.filter((x) => !/^[-•]\s+/.test(x));
  return (saetze.length ? `<div class="sek-v-text">${esc(saetze.join('\n'))}</div>` : '')
    + (punkte.length ? `<ul>${punkte.map((x) => `<li>${esc(x.replace(/^[-•]\s+/, ''))}</li>`).join('')}</ul>` : '');
}

/** Kasten in der Kopfkarte: „Nächster Schritt (cc)“ bzw. „Ergebnis (cc) · Datum, Zeit“, darunter die Knöpfe.
    Ersetzt die frühere eigene Schrittkarte; Freigeben/Ablehnen und die Vorschau stehen hier. */
function sekSchrittKasten(d, kurz) {
  const v = d.vorgang;
  const schritte = (d.schritte || []).filter((s) => s.status !== 'erloschen');
  const offen = schritte.filter((s) => s.status === 'offen' && s.art === 'freigabe');
  const pruefen = schritte.find((s) => s.status === 'pruefen');
  const ergebnis = pruefen ? (d.zeitleiste || []).find((z) => z.typ === 'ereignis' && z.art === 'ergebnis' && (z.schritt === pruefen.id || z.schritt == null)) : null;
  const anweisungen = (d.zeitleiste || []).filter((z) => z.typ === 'ereignis' && z.art === 'anweisung' && z.text).map((z) => z.text);
  const inArbeit = sekInArbeitZeile(d);
  const knoepfe = [];
  for (const s of offen) {
    knoepfe.push(`<button class="btn sek-btn-primaer" data-sek-aktion="freigeben-start" data-vorgang="${esc(kurz)}" data-schritt="${s.id}">Freigeben</button>`,
      `<button class="btn sek-btn-umriss" data-sek-aktion="ablehnen" data-vorgang="${esc(kurz)}" data-schritt="${s.id}">Ablehnen…</button>`);
  }
  /* Owner 18.12.2026: Ergebnis zur Freigabe – „Freigeben“ (Folgeschritt oben) bzw. „Passt – erledigt“, und „Ändern…“
     (= neue Anweisung, geht sofort als Auftrag an cc). */
  if (pruefen && !offen.length && !schritte.some((s) => s.status === 'offen' && s.art === 'aufgabe')) {
    knoepfe.push(`<button class="btn sek-btn-primaer" data-sek-aktion="ereignis" data-art="erledigt" data-vorgang="${esc(kurz)}" title="Ergebnis passt, der Vorgang ist erledigt">Passt – erledigt</button>`);
  }
  if (pruefen || offen.length) {
    knoepfe.push('<button class="btn sek-btn-umriss" data-sek-aktion="aendern" title="Anweisung an cc schreiben – geht sofort als Auftrag an cc">Ändern…</button>');
  }
  if (d.schreiben) {
    const istMail = d.schreiben.typ === 'mail';
    knoepfe.push(`<button class="btn sek-btn-umriss" data-sek-aktion="original" data-element="${esc(d.schreiben.kennung)}" data-typ="${esc(d.schreiben.typ)}" data-ziel="sekOriginalOben"
      title="${esc(d.schreiben.titel)} · ${esc(d.schreiben.von || '')}">${istMail ? 'Mail' : 'Datei'} vom ${esc(sekDatum(d.schreiben.datum).slice(0, 6))} öffnen${istMail ? '' : ' ↗'}</button>`);
  }
  return `<div class="sek-schrittkasten">
      ${inArbeit}
      ${ergebnis ? `<div><b>Ergebnis (cc) · ${esc(fmtDT(ergebnis.zeit))}</b> – ${esc(ergebnis.text || '')}</div>
        <div class="sek-sk-zweit"><b>Nächster Schritt (cc):</b></div>` : '<div><b>Nächster Schritt (cc)</b></div>'}
      ${v.kurzfassung
        ? `<div class="sek-kurzfassung">${esc(v.kurzfassung)}</div>
           <details class="sek-einzelheiten"><summary>Einzelheiten für cc</summary>${sekSchrittHtml(v.naechsterSchritt)}</details>`
        : sekSchrittHtml(v.naechsterSchritt)}
      ${offen.length ? `<div class="sek-folge">Bei „Freigeben“: ${esc(sekFreigabeFolge(v.vorschlag, v.absender))}. Vorher zeigt ein Fenster den genauen Auftrag.</div>` : ''}
      ${schritte.some((s) => s.status === 'offen' && s.art === 'aufgabe') ? '<div class="sek-folge">Der Entwurf liegt im Postfach. Senden Sie ihn dort; der Versand wird erkannt und der Vorgang wartet dann auf Antwort. Nicht senden? Dann „Erledigt“.</div>' : ''}
      ${schritte.some((s) => s.status === 'offen' && s.art === 'rueckfrage') ? '<div class="sek-folge">Vorschlag abgelehnt. Ein neuer Vorschlag kommt aus der nächsten Prüfung – oder Sie geben unten eine Anweisung.</div>' : ''}
      ${offen.length && anweisungen.length ? `<div class="sek-folge">Ihre Anweisung ${anweisungen.map((a) => '„' + esc(a) + '“').join(', ')} geht mit in den Auftrag und hat Vorrang vor „Nächster Schritt“.</div>` : ''}
      ${knoepfe.length ? `<div class="sek-k-aktionen">${knoepfe.join('')}</div>` : ''}
      ${offen.map((s) => `<div id="sekVorschau-${s.id}"></div>`).join('')}
      <div id="sekOriginalOben"></div>
    </div>`;
}

/** „Auftrag an cc übergeben HH:MM → in Arbeit“ für den jüngsten übergebenen Schritt, mit Warnung > 60 Min (Owner 18.12.2026). */
function sekInArbeitZeile(d) {
  const s = [...(d.schritte || [])].reverse().find((x) => x.status === 'uebergeben');
  if (!s) return '';
  const u = [...(d.zeitleiste || [])].reverse().find((z) => z.typ === 'ereignis' && z.art === 'uebergabe' && (z.schritt === s.id || z.schritt == null));
  const zeit = u ? u.zeit : s.updated_at;
  const uhr = zeit ? new Date(zeit).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }) : '';
  const tag = zeit ? new Date(zeit).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' }) : '';
  const warnung = d.ccWarnung ? ` <span class="sek-spaet" role="status">⚠️ ${esc(d.ccWarnung.text)}</span>` : '';
  return `<div class="sek-inarbeit"><b>Auftrag an cc übergeben ${esc(tag)} ${esc(uhr)}</b> → in Arbeit – das Ergebnis kommt hier zur Freigabe zurück.${warnung}</div>`;
}

/* Owner 21.12.2026 („manchmal springt das mitten in den nächsten Vorgang“): Nach jedem Neuzeichnen steht die Ansicht
   oben. Ursache war, dass `content.innerHTML` ersetzt wurde, die Scrollposition des Fensters aber blieb — wer unten
   „Speichern“ oder in der weit gescrollten Liste „Öffnen“ klickte, landete mitten im neu gezeichneten Vorgang.
   Dazu blieb der Fokus auf einem gelöschten Feld; auf iPhone/iPad schließt dann die Tastatur und verschiebt die
   Ansicht noch einmal. Darum: Fokus lösen, nach oben, und nach dem nächsten Layout-Schritt noch einmal. */
function sekNachOben() {
  const f = document.activeElement;
  if (f && f !== document.body && typeof f.blur === 'function') f.blur();
  window.scrollTo(0, 0);
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => window.scrollTo(0, 0));
}

async function sekDetail(schluessel) {
  sekAdresse(schluessel);
  const c = document.getElementById('content');
  let d;
  try { d = await apiFetch('/api/sekretariat/vorgaenge/' + encodeURIComponent(schluessel)); }
  catch (e) {
    c.innerHTML = '<div class="empty">Vorgang nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>' +
      '<button class="btn" data-sek-aktion="zurueck">Zur Liste</button>';
    sekNachOben();
    return;
  }
  /* Wartegrund (Owner 17.12.2026) liefert der Core neben dem Vorgang; am Vorgang hängt er für Kopfzeile und „Wartet…“-Kasten. */
  const v = Object.assign({}, d.vorgang, { wartegrund: d.wartegrund || null });
  v.fehlt = d.fehlt || [];   // Pflichtangaben aus dem Core (17.12.2026)
  const kurz = v.kurz || v.kennung;
  /* Die Detail-Antwort trägt den Schritt nicht wie die Liste — für Badge und Farbe denselben Schritt ableiten. */
  const aktiv = (d.schritte || []).find((s) => s.status === 'offen' && s.art === 'freigabe') || (d.schritte || []).find((s) => s.status === 'pruefen')
    || (d.schritte || []).find((s) => s.status === 'uebergeben') || null;
  const z = Object.assign({}, v, { schritt: aktiv ? { id: aktiv.id, art: aktiv.art, status: aktiv.status } : null, bezuege: [], wartetage: null, ccWarnung: d.ccWarnung || null });
  const ton = sekTon(z);
  const frist = sekFristText(v, sekHeute());
  const docs = (d.dokumente || []).map((x) => {
    const href = x.spWebUrl || '';
    return `<li>${href.startsWith('https://') ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(x.label || x.spName || 'Dokument')}</a>` : esc(x.label || x.localName || 'Dokument')}</li>`;
  }).join('');
  const offen = ['offen', 'wartet'].includes(v.status);
  c.innerHTML = `
    <div class="sek-zurueck"><button class="btn sek-btn-umriss" data-sek-aktion="zurueck">← Zur Liste</button>
      <button class="btn sek-btn-leise" data-sek-aktion="naechster" data-vorgang="${esc(kurz)}" title="Nächster Vorgang in der Reihenfolge der Liste">Nächster Vorgang →</button>
      <span id="sekKopfMeldung" class="wiki-meta" role="status"></span></div>
    <div id="sekKopfBestaetigung" class="sek-bestaetigung" role="status" hidden></div>
    <article class="sek-karte sek-detailkopf sek-${ton.ton}">
      <div class="sek-k-kopf">
        <span class="sek-badge sek-${ton.ton}"><span class="sek-punkt"></span>${esc(ton.text)}</span>
        <span class="sek-frist${frist.spaet ? ' sek-spaet' : ''}">${esc(frist.text)}</span>
        ${v.betrag ? `<span class="sek-betrag">${esc(sekEuro(v.betrag))}</span>` : ''}
        <span class="sek-kennung sek-rechts-klein">${esc(v.kennung)}</span>
      </div>
      ${sekWartegrundZeile(v, false)}
      ${sekFehltZeile(v)}
      <h2 class="sek-d-titel">${esc(sekTitel(v))}</h2>
      ${sekKontextZeile(v, false)}
      ${v.verweis ? `<div class="sek-folge">Verweis: ${esc(v.verweis)}</div>` : ''}
      ${v.status === 'ruhend' && v.ruhen && v.ruhen.art === 'wiedervorlage' ? `<div class="sek-folge">Wiedervorlage ${esc(sekDatum(v.ruhen.wiedervorlage))} – ruht bis dahin. Ein neuer Fakt (neue Post, zugeordnete Zahlung, Ihr Kommentar oder Ihre Anweisung) holt ihn sofort zurück.</div>` : ''}
      ${v.status === 'ruhend' && v.ruhen && v.ruhen.art !== 'wiedervorlage' ? `<div class="sek-folge">Ruht bis ${esc(sekDatum(v.ruhen.wiedervorlage))} – Bedingung: ${esc(v.ruhen.bedingung)}</div>` : ''}
      ${v.status === 'ruhend' && !v.ruhen ? `<div class="sek-folge">Ruht ohne Bedingung – bitte „Wieder öffnen“ und mit Bedingung neu ruhen lassen.</div>` : ''}
      ${v.status === 'wartet' && v.warten ? `<div class="sek-folge">⏳ Wartet auf ${esc(v.warten.worauf)} – Termin ${esc(sekDatum(v.warten.termin))}</div>` : ''}
      ${!['ruhend', 'wartet'].includes(v.status) && v.geweckt ? `<div class="sek-folge">${esc(v.geweckt.grund)}</div>` : ''}
      ${sekSchrittKasten(d, kurz)}
      ${sekFristInfo(d.fristInfo, false)}
      <!-- Owner 08.12.2026: „Erledigt“ war rechts in der Notizzeile nicht zu finden; der Status gehört in den Kopf. -->
      <div class="sek-d-status">
        ${sekDarf(d, 'wartet', offen || v.status === 'freigegeben') ? `<button class="btn sek-btn-umriss" data-sek-aktion="wartet-oeffnen" data-art="wartet" data-vorgang="${esc(kurz)}" aria-controls="sekWartenBox" title="Wartet auf Zahlung, Antwort oder Lieferung">Wartet…</button>` : ''}
        <!-- Owner 16.12.2026 21:4x: „Wenn man auf ruhend klickt springt der cursor automatisch in die Kommentare. Den gibt man dann ab und
             speichert. Aber damit will man eigentlich das ruhend speichern.“ → eigener Kasten am Knopf wie „Wartet…“ (14.12.2026). -->
        ${sekDarf(d, 'ruhend', offen || v.status === 'freigegeben') ? `<button class="btn sek-btn-umriss" data-sek-aktion="ruhen-oeffnen" data-art="ruhend" data-vorgang="${esc(kurz)}" aria-controls="sekRuhenBox" title="Bewusst zurückstellen: Bedingung und Datum im Kasten">Ruhen lassen…</button>` : ''}
        ${sekDarf(d, 'erledigt', offen || ['ruhend', 'freigegeben'].includes(v.status)) ? `<button class="btn sek-btn-umriss" data-sek-aktion="ereignis" data-art="erledigt" data-vorgang="${esc(kurz)}">Erledigt</button>` : ''}
        <!-- Owner 14.12.2026 12:28 („Ja“, Abnahmekriterium 5 „Kein Vorgang geht verloren“): auch abgelegt und wartet ohne Termin (Altbestand) wieder zu öffnen. -->
        ${sekDarf(d, 'aufwecken', ['ruhend', 'erledigt', 'abgelegt', 'wartet'].includes(v.status)) ? `<button class="btn sek-btn-umriss" data-sek-aktion="ereignis" data-art="aufwecken" data-vorgang="${esc(kurz)}">Wieder öffnen</button>` : ''}
      </div>
      ${offen || v.status === 'freigegeben' ? sekWartenBox(kurz, v) + sekRuhenBox(kurz) : ''}
    </article>
    ${sekZahlungVorschlagKarte(v)}
    ${sekBuchungKarte(v)}
    ${sekVermerkKarte(kurz, v)}
    <section class="sek-dkarte">${sekBezugZeile(kurz, d.bezuege || [])}</section>
    <section class="sek-dkarte">${sekDelegationZeile(kurz, v.delegiert, d.personen || [])}</section>
    <section class="sek-dkarte">
      <h3>Ihre Notiz</h3>
      <div class="sek-formular">
        <div class="sek-f-zeile"><span class="sek-f-label" id="sekNotizArtLabel">Art</span>
          <div class="sek-umschalter" role="group" aria-labelledby="sekNotizArtLabel">
            <button type="button" data-sek-aktion="notiz-art" data-art="kommentar" aria-pressed="${SEK.notizArt !== 'anweisung'}">Kommentar</button>
            <button type="button" data-sek-aktion="notiz-art" data-art="anweisung" aria-pressed="${SEK.notizArt === 'anweisung'}">Anweisung an cc</button>
          </div></div>
        <div class="sek-f-zeile"><label class="sek-f-label" for="sekText">Text</label>
          <textarea id="sekText" class="textarea" rows="3" placeholder="Kommentar bleibt eine Notiz für Sie. Eine Anweisung geht sofort als Auftrag an cc (in jedem Status); das Ergebnis kommt hier zur Freigabe zurück."></textarea></div>
        <div class="sek-f-knoepfe">
          <button class="btn sek-btn-primaer" data-sek-aktion="notiz-speichern" data-vorgang="${esc(kurz)}">Speichern</button>
        </div>
      </div>
      <div class="sek-notizzeile"><div class="sek-formular">
        <div class="sek-f-zeile"><label class="sek-f-label" for="sekDatum">Wiedervorlage</label>
          <input type="date" id="sekDatum" min="${sekHeute()}" class="input sek-f-schmal"></div>
        <div class="sek-f-voll"><label class="sek-f-haken" title="Gilt für Wiedervorlage, Wartet und Ruhen lassen"><input type="checkbox" id="sekKalender"> auch im M365-Kalender</label></div>
        <div class="sek-f-knoepfe">
          <button class="btn sek-btn-umriss" data-sek-aktion="ereignis" data-art="wiedervorlage" data-vorgang="${esc(kurz)}">Setzen</button>
        </div>
      </div></div>
      <div id="sekMeldung" class="sek-f-meldung" role="status"></div>
      <p class="sek-erklaerung"><b>Kommentar:</b> nur Notiz für Sie. <b>Anweisung an cc:</b> geht beim Speichern sofort als Auftrag an cc – Sie können weiterarbeiten, das Ergebnis kommt hier zur Freigabe zurück. <b>Wiedervorlage:</b> der Vorgang ruht bis zum Datum; neue Post, eine Zahlung oder Ihre Notiz holen ihn früher zurück. <b>Wartet…:</b> es kommt etwas von außen – im Kasten am Knopf „Worauf“ und „Termin“ eintragen. <b>Kalender</b> nur mit Häkchen.
        ${SEK_KNOPF_HINWEIS}</p>
    </section>
    ${docs ? `<section class="sek-dkarte"><h3>Dokumente</h3><ul class="sek-liste">${docs}</ul></section>` : ''}
    <section class="sek-dkarte"><h3>Verlauf</h3>
      <ul class="sek-verlauf">${d.zeitleiste.map(sekZeitleiste).join('')}</ul></section>`;
  sekNachOben();
}

/* Owner 03.12.2026: „Nächster Vorgang →“ neben „Zur Liste“. Reihenfolge = aktuelle Liste
   (Ansicht, Filter, Dringlichkeit). Die Liste wird frisch geholt, damit ein eben erledigter
   Vorgang nicht mehr mitzählt; steht der aktuelle nicht (mehr) darin, geht es zum ersten. */
async function sekNaechster(knopf) {
  const kurz = knopf.dataset.vorgang;
  knopf.disabled = true;
  let ziel;
  try { ziel = await sekNaechsterZiel(kurz); }
  catch (e) { knopf.disabled = false; knopf.textContent = 'Nächster Vorgang → (Liste nicht abrufbar)'; return; }
  if (!ziel) { knopf.textContent = 'Letzter Vorgang dieser Ansicht'; return; }   // bleibt gesperrt
  window.scrollTo(0, 0);
  await sekDetail(ziel);
}

/** Nachfolger von `kurz` in der frisch geholten Liste (Ansicht, Filter); null = letzter. Wirft, wenn die Liste fehlt. */
async function sekNaechsterZiel(kurz) {
  const vorher = (SEK.daten?.vorgaenge || []).map((z) => z.kurz || z.kennung);
  const q = new URLSearchParams({ ansicht: SEK.ansicht });
  for (const [k, w] of Object.entries(SEK.filter)) if (w) q.set(k, w);
  SEK.daten = await apiFetch('/api/sekretariat/vorgaenge?' + q.toString());
  const liste = SEK.daten.vorgaenge.map((z) => z.kurz || z.kennung);
  const i = liste.indexOf(kurz);
  if (i >= 0) return liste[i + 1] || null;
  // aktueller Vorgang ist nicht mehr in der Liste (z. B. erledigt): Nachfolger aus der alten Reihenfolge
  const alt = vorher.indexOf(kurz);
  if (alt < 0) return liste[0] || null;
  return vorher.slice(alt + 1).find((k) => liste.includes(k)) || null;
}

/* Owner 08.12.2026: Nach „Erledigt“, „Ruhen lassen“ und „Freigabe bestätigen“ in der Detailansicht
   direkt zum nächsten Vorgang — nur bei diesen drei Aktionen, nicht bei Kommentar, Anweisung,
   Wiedervorlage oder Ablehnen. Gibt es keinen nächsten, geht es zurück zur Liste; die Meldung
   sagt in beiden Fällen, was mit dem eben bearbeiteten Vorgang geschehen ist. */
async function sekWeiterNachAktion(kurz, meldung) {
  let ziel = null;
  try { ziel = await sekNaechsterZiel(kurz); } catch (e) { /* Liste nicht abrufbar: beim Vorgang bleiben */ await sekDetail(kurz); }
  window.scrollTo(0, 0);
  if (ziel) await sekDetail(ziel); else await sekListe();
  const m = document.getElementById('sekKopfMeldung') || document.getElementById('sekListeMeldung');
  if (m) m.textContent = ziel ? meldung + ' – weiter mit dem nächsten Vorgang.' : meldung + ' – das war der letzte Vorgang dieser Ansicht.';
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
    const o = await sekOriginalHolen(element);
    ziel.innerHTML = `<div class="card" style="padding:10px 12px;margin-top:6px;background:var(--surface-2,#fafafa)">
      <div class="wiki-meta">Von ${esc(o.von || '')}${o.an ? ' · an ' + esc(o.an) : ''} · ${esc(fmtDT(o.datum))}</div>
      <div style="font-weight:600;margin:2px 0 6px">${esc(o.titel)}</div>
      ${o.anhaenge.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${o.anhaenge.map((a) =>
        `<button class="btn" data-sek-aktion="anhang" data-element="${esc(element)}" data-nr="${a.nr}">📎 ${esc(a.name)}</button>`).join('')}</div>` : ''}
      <div style="white-space:pre-wrap;font-size:13px;max-height:420px;overflow:auto">${esc(o.text || '(ohne Text)')}</div></div>`;
  } catch (e) { ziel.innerHTML = '<div class="wiki-meta">' + esc(e.verstaendlich || 'Nicht abrufbar: ' + netzFehlerText(e)) + '</div>'; }
}

/* Mail holen; die Fehlermeldung des Servers (Code) in einen verständlichen Satz übersetzen (Owner 25.12.2026). */
const SEK_ORIGINAL_FEHLER = {
  NICHT_GEFUNDEN: 'Diese Mail ist im Postfach nicht mehr vorhanden (gelöscht oder verschoben). Betreff, Absender und Datum oben stammen aus der Erfassung.',
  VERBINDUNG_WEG: 'Das Postfach ist gerade nicht erreichbar. Bitte in ein paar Minuten noch einmal öffnen.',
  ELEMENT_UNBEKANNT: 'Zu diesem Eintrag ist keine Mail gespeichert.',
};
async function sekOriginalHolen(element) {
  const res = await netzFetch('/dashboard/api/sekretariat/elemente/' + encodeURIComponent(element) + '/original?token=' + encodeURIComponent(TOKEN));
  if (res.status === 401) { logout(); throw new Error('401'); }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    const f = new Error(`HTTP ${res.status}`);
    f.verstaendlich = SEK_ORIGINAL_FEHLER[j.code] || (res.status >= 500 ? 'Das Postfach hat nicht geantwortet (' + (j.error || res.status) + '). Bitte später noch einmal öffnen.' : j.error ? 'Nicht abrufbar: ' + j.error : '');
    throw f;
  }
  return res.json();
}

/* Delegieren: ein Chip je Person (Klick = bisherige Delegieren-Aktion). Ob zusätzlich ein Mailentwurf an die Person
   entsteht, entscheidet das Häkchen — vorher waren das zwei Knöpfe je Person (Name = nur Vermerk, ✉ = mit Entwurf). */
function sekDelegationZeile(kurz, del, personen) {
  if (del) {
    return `<h3>Delegiert <small>an ${esc(del.name)} seit ${esc(sekDatum(del.seit))} · ${del.benachrichtigt ? 'mit Benachrichtigung (Entwurf „' + esc(del.entwurf || '') + '“ im Postfach von Hans Dampf)' : 'nur Vermerk für Sie'}</small></h3>
      <button class="btn sek-btn-umriss" data-sek-aktion="delegieren" data-vorgang="${esc(kurz)}" data-an="">Delegation aufheben</button>
      <div id="sekDelegationMeldung" class="wiki-meta" role="status"></div>`;
  }
  return `<h3>Delegieren <small>Vermerk für Sie, auf Wunsch Mailentwurf an die Person (Absender Hans Dampf, Sie in BCC – senden Sie selbst)</small></h3>
    <div class="sek-chips">${personen.map((p) =>
      `<button type="button" class="sek-chip" data-sek-aktion="delegieren" data-vorgang="${esc(kurz)}" data-an="${esc(p.wert)}">${sekIcon('mail')}${esc(p.text)}</button>`).join('')}</div>
    <label class="sek-f-haken sek-haken"><input type="checkbox" id="sekDelegMail"> zusätzlich Mailentwurf an die Person anlegen</label>
    <div id="sekDelegationMeldung" class="wiki-meta" role="status"></div>`;
}

async function sekDelegieren(el) {
  const kurz = el.dataset.vorgang;
  const m = document.getElementById('sekDelegationMeldung');
  const mit = !!el.dataset.an && !!document.getElementById('sekDelegMail')?.checked;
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
  const chips = bezuege.map((b) => `<span class="sek-chip" title="${esc(SEK_BEZUG_ART[b.art] || b.art)} · ${esc(b.quelle === 'owner' ? 'von Ihnen' : 'automatisch: ' + (b.grund || b.quelle))}">
      <a href="#" data-sek-aktion="akte" data-bezug="${esc(b.id)}">${esc(SEK_BEZUG_ART[b.art] || b.art)}: ${esc(b.titel)}</a>
      <button type="button" class="sek-chip-x" data-sek-aktion="bezug-entfernen" data-vorgang="${esc(kurz)}" data-bezug="${esc(b.id)}" aria-label="Bezug ${esc(b.titel)} entfernen">${sekIcon('x')}</button></span>`).join('');
  return `
    <h3>Bezüge <small>Geschichte je Bezug unter „Akten“</small></h3>
    <div class="sek-chips">${chips || '<span class="wiki-meta">noch keine</span>'}</div>
    <div class="sek-zuordnen sek-formular">
      <div class="sek-f-zeile"><label class="sek-f-label" for="sekBezugArt">Art</label>
        <select id="sekBezugArt" class="select">${SEK_BEZUG_ARTEN.map(([a]) => `<option value="${a}"${a === 'thema' ? ' selected' : ''}>${SEK_BEZUG_ART[a]}</option>`).join('')}</select></div>
      <div class="sek-f-zeile"><label class="sek-f-label" for="sekBezugTitel">Bezug</label>
        <input id="sekBezugTitel" class="input" list="sekBezugListe" placeholder="Bezug wählen oder neu benennen …"></div>
      <datalist id="sekBezugListe"></datalist>
      <div class="sek-f-knoepfe">
        <button class="btn sek-btn-umriss" data-sek-aktion="bezug-zuordnen" data-vorgang="${esc(kurz)}">Zuordnen</button>
      </div>
    </div>
    <div id="sekBezugMeldung" class="sek-f-meldung" role="status"></div>`;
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
    <section class="sek-dkarte">
      <b>Früherer Abschlussvermerk</b> <span class="wiki-meta">${a.quelle === 'owner' ? 'von Ihnen' : 'von der KI'}, ${esc(fmtDT(a.zeit))} · gilt nicht mehr: Vorgang ${w ? 'am ' + esc(fmtDT(w.zeit)) + ' durch neue Post ' : ''}wieder geöffnet</span>
      <div class="sek-f-hilfe sek-dialog-text sek-abstand">${esc(a.text)}</div>
      <div class="sek-f-hilfe sek-abstand">${a.quelle === 'owner' ? 'Ihr Text bleibt; nach dem Erledigen hier anpassen.' : 'Ein neuer Vermerk entsteht im Stundenlauf, sobald der Vorgang wieder erledigt ist.'}</div>
    </section>`;
  }
  return `
    <section class="sek-dkarte">
      <b>Abschlussvermerk</b> <span class="wiki-meta">${a ? (a.quelle === 'owner' ? 'von Ihnen' : 'von der KI aus der Akte') + ', ' + esc(fmtDT(a.zeit)) : 'wird im nächsten Stundenlauf erzeugt'}</span>
      <textarea id="sekVermerk" class="textarea sek-abstand" rows="3" aria-label="Abschlussvermerk" placeholder="Was war, Ergebnis, Kosten, Folgetermin">${esc(a ? a.text : '')}</textarea>
      <div class="sek-aktionszeile">
        <button class="btn sek-btn-umriss" data-sek-aktion="vermerk" data-vorgang="${esc(kurz)}">Vermerk speichern</button>
        <span id="sekVermerkMeldung" class="wiki-meta" role="status">Ein von Ihnen gespeicherter Vermerk wird nie automatisch überschrieben.</span>
      </div>
    </section>`;
}

/* Belegautomatik (Owner-Plan 07.12.2026): Stand der automatischen Buchung einer Objektrechnung.
   „gebucht“ mit Knopf „Rückgängig“ (archiviert, löscht nicht); „offen“ nennt, was zur Eindeutigkeit fehlt. */
function sekBuchungKarte(v) {
  const b = v.buchung;
  if (!b) return '';
  const farbe = b.status === 'gebucht' ? '' : ' sek-f-hilfe';
  return `
    <section class="sek-dkarte">
      <b>🧾 Beleg</b> <span class="wiki-meta">Belegautomatik, ${esc(fmtDT(b.zeit))}</span>
      <div class="sek-abstand${farbe}">${esc(b.text)}</div>
      ${b.ablage ? `<div class="sek-f-hilfe sek-abstand">SharePoint: ${esc(b.ablage)}</div>` : ''}
      ${b.status === 'gebucht' && b.buchungId && b.betrag != null ? `<div class="sek-aktionszeile">
        <button class="btn sek-btn-umriss" data-sek-aktion="buchung-rueckgaengig" data-buchung="${Number(b.buchungId)}">Buchung rückgängig</button>
        <span class="sek-buchung-meldung wiki-meta" role="status">Buchung #${Number(b.buchungId)} · erscheint in der Nebenkostenabrechnung</span></div>` : ''}
      ${b.status === 'offen' && b.vorschlag ? `<div class="sek-aktionszeile">
        <button class="btn sek-btn-umriss" data-sek-aktion="buchung-bestaetigen" data-vorgang="${esc(v.kurz || v.kennung)}">Buchen</button>
        <span class="sek-buchung-meldung wiki-meta" role="status">Vorschlag · wird erst mit „Buchen“ gebucht, danach „Rückgängig“ möglich</span></div>` : ''}
    </section>`;
}

/* Beinahe-Treffer (Owner 13.12.2026, Baustein 3): Ein Bankumsatz passt in mindestens 3 von 4 Merkmalen, aber nicht
   sicher. Zugeordnet wird erst nach „Ja“; „Nein“ schlägt diesen Umsatz nie wieder vor. */
function sekZahlungVorschlagKarte(v) {
  const z = v.zahlungVorschlag;
  if (!z || v.zahlung) return '';
  const betrag = Math.abs(Number(z.betrag)).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const kurz = v.kurz || v.kennung;
  return `
    <section class="sek-dkarte">
      <b>💶 Zahlung gefunden?</b>
      <div class="sek-abstand">${esc(sekDatum(z.datum))} · ${esc(betrag)} · ${esc(z.gegenueber || '–')} <span class="wiki-meta">(${esc(z.konto || '')})</span></div>
      <div class="wiki-meta">Passt: ${esc((z.merkmale || []).join(', '))}. Nicht sicher genug für eine automatische Zuordnung.</div>
      <div class="sek-aktionszeile">
        <button class="btn sek-btn-umriss" data-sek-aktion="zahlung-ja" data-vorgang="${esc(kurz)}">Ja, das ist die Zahlung</button>
        <button class="btn btn-ghost" data-sek-aktion="zahlung-nein" data-vorgang="${esc(kurz)}">Nein</button>
        <span class="sek-zv-meldung wiki-meta" role="status"></span></div>
    </section>`;
}

async function sekZahlungVorschlag(knopf, ja) {
  const kurz = knopf.dataset.vorgang;
  const m = knopf.parentElement.querySelector('.sek-zv-meldung');
  knopf.parentElement.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/zahlungsvorschlag`, { ja });
    if (m) m.textContent = ja ? 'Zugeordnet.' : 'Abgelehnt – wird nicht wieder vorgeschlagen.';
    await sekDetail(kurz);
  } catch (e) {
    knopf.parentElement.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    if (m) m.textContent = 'Nicht gespeichert: ' + e.message;
  }
}

/* Variante A (Umbau Stufe 7, Owner 14.12.2026): Buchungsvorschlag bestätigen. Der Server prüft neu (Doppelbuchung,
   NK-Jahr, zurückgenommen) und bucht wie die Automatik; danach steht die Buchung in „Automatisch gebucht“. */
async function sekBuchungBestaetigen(knopf) {
  const kurz = knopf.dataset.vorgang;
  knopf.disabled = true;
  const m = knopf.parentElement.querySelector('.sek-buchung-meldung');
  try {
    const r = await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/buchung-bestaetigen`, {});
    await sekDetail(kurz);
    const m2 = document.querySelector('.sek-buchung-meldung');
    if (m2) m2.textContent = `Gebucht (#${Number(r.buchungId)}).`;
  } catch (e) {
    knopf.disabled = false;
    if (m) m.textContent = 'Nicht gebucht: ' + e.message;
  }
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

/* Zahlungslauf (Owner 09.12.2026): was Sie überweisen müssen, was abgebucht wird, was zurückkommt, was unklar ist.
   Nur Anzeige — es wird nichts überwiesen. Bezahltes verschwindet, sobald der Bankumsatz zugeordnet ist. */
function sekZahlungTabelle(zeilen, mitKonto, konten) {
  /* Kontoname statt „…Endziffern“ (Owner 15.12.2026); ohne Bank und Inhaber, z. B. „Miete & Privat · 9268“. */
  const kontoName = (ende) => { const k = (konten || []).find((x) => x.konto === '…' + ende); const t = k && k.name ? String(k.name).split(' · ') : null;
    return t ? (t.length >= 4 ? t.slice(2).join(' · ') : k.name) : '…' + ende; };
  const euro = (n) => n == null ? '–' : n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  return `<table class="sek-zahl-tab" style="width:100%;margin-top:8px"><tr><th>Fällig</th><th>Vorgang</th><th>Empfänger · Zweck</th>${mitKonto ? '<th>Konto</th>' : ''}<th style="text-align:right">Betrag</th></tr>
    ${zeilen.map((z) => `<tr${z.ueberfaellig ? ' class="sek-spaet"' : ''}>
      <td>${z.faellig ? esc(sekDatum(z.faellig)) + (z.ueberfaellig ? ' ⚠️' : '') : '–'}</td>
      <td>${z.vorgang ? `<a href="#" data-sek-aktion="oeffnen" data-vorgang="${esc(z.kurz || z.vorgang)}">${esc(z.kurz || z.titel)}</a>` : `<span class="wiki-meta">${z.ausBank === 'karte' ? 'Kartenabrechnung' : 'aus Bank, wiederkehrend'}</span>`}</td>
      <td>${esc(z.empfaenger || '')}${z.zweck ? ' · ' + esc(z.zweck) : ''}${z.frage ? `<div class="wiki-meta">${esc(z.frage)}</div>` : ''}</td>
      ${mitKonto ? `<td>${z.konto ? esc(kontoName(z.konto)) : '–'}</td>` : ''}
      <td style="text-align:right">${euro(z.betrag)}</td></tr>`).join('')}</table>`;
}
async function sekZahlungen() {
  const c = document.getElementById('content');
  let d;
  sekAdresse(null, null, 'zahlungen');
  try { d = await apiFetch('/api/sekretariat/zahlungen'); }
  catch (e) { c.innerHTML = sekUnternav('zahlungen') + '<div class="empty">Liste nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>'; return; }
  /* Punkt 2 (Owner 10.12.2026): Bewegungen > 100 € ohne Vorgang. Fehler → Hinweis statt Abbruch der Seite. */
  let bew = null;
  try { bew = await apiFetch('/api/sekretariat/bewegungen'); } catch { bew = null; }
  /* Punkt 3 (Owner 10.12.2026): Zahlungsquellen – angebunden oder als Lücke sichtbar, „fällig“ mit Anleitung. */
  let quellen = null;
  try { quellen = await apiFetch('/api/banking/quellen'); } catch { quellen = null; }
  const euro = (n) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const summe = (l) => l.reduce((a, z) => a + (z.betrag || 0), 0);
  const block = (titel, liste, hinweis, mitKonto) => `<section class="sek-dkarte"><h3>${titel} <span class="sek-zahl">${liste.length}</span>${liste.length ? ` <span class="wiki-meta">${euro(summe(liste))}</span>` : ''}</h3>
      <div class="wiki-meta">${hinweis}</div>${liste.length ? sekZahlungTabelle(liste, mitKonto, d.konten) : '<div class="empty">Nichts offen.</div>'}</section>`;
  const konten = d.konten.length ? `<section class="sek-dkarte"><h3>Konten</h3><table style="width:100%;margin-top:8px"><tr><th>Konto</th><th style="text-align:right">zu zahlen</th><th style="text-align:right">Kontostand</th><th></th></tr>
      ${d.konten.map((k) => `<tr><td>${esc(k.name || k.konto)}</td><td style="text-align:right">${euro(k.summe)}</td>
        <td style="text-align:right">${k.saldo == null ? '–' : euro(k.saldo)}${k.stand ? ` <span class="wiki-meta">Stand ${esc(sekDatum(k.stand))}</span>` : ''}</td>
        <td>${k.reicht === false ? '⚠️ reicht nicht' : ''}</td></tr>`).join('')}</table></section>` : '';
  c.innerHTML = `
    ${sekUnternav('zahlungen')}
    <div class="sek-dkarte"><b>Diese Woche:</b> ${d.woche.anzahl} Überweisung${d.woche.anzahl === 1 ? '' : 'en'} · ${euro(d.woche.summe)}${d.woche.ueberfaellig ? ` · <span class="sek-spaet">${d.woche.ueberfaellig} überfällig</span>` : ''}
      <div class="wiki-meta">Nur Anzeige – überwiesen wird nichts. Bezahltes verschwindet, sobald der Bankumsatz zugeordnet ist (stündlich, Konten vorher im Banking abrufen).</div></div>
    ${block('Selbst überweisen', d.ueberweisen, 'Nach Fälligkeit, überfällige oben.', true)}
    ${block('Unklar', d.unklar, 'Betrag, Konto oder Art nicht eindeutig – im Vorgang klären (Anweisung oder Erledigt).', false)}
    ${block('Wird abgebucht', d.abbuchung, 'Lastschrift, Karte, PayPal – nur zur Kontrolle.', true)}
    ${block('Erwartet aus der Bank', d.wiederkehrend || [], 'Ohne Vorgang: wiederkehrende Lastschriften und Daueraufträge (mind. 3 Monate, fester Tag) und Kartenabrechnungen (Kartensaldo) – hochgerechnet aus den Bankumsätzen.', true)}
    ${block('Geld kommt zurück', d.eingang, 'Erstattungen und Gutschriften, die noch ausstehen.', false)}
    ${sekBewegungenBlock(bew, euro)}
    ${sekQuellenBlock(quellen)}
    ${konten}`;
}

/* Punkt 3 (Owner 10.12.2026): Quellenregister. Manuelle Quellen alle 14 Tage „fällig“ – Anleitung aufklappbar. */
const SEK_QUELLEN_STATUS = { ok: '✅ aktuell', faellig: '⏰ fällig', luecke: '⚠️ Lücke', veraltet: '⚠️ veraltet', 'format-offen': '🛠 Import wird gebaut' };
function sekQuellenBlock(q) {
  if (!q) return '<section class="sek-dkarte" id="sek-quellen"><h3>Zahlungsquellen</h3><div class="empty">Register nicht abrufbar.</div></section>';
  const faellig = q.quellen.filter((x) => x.status === 'faellig').length;
  const zeilen = q.quellen.map((x) => `<tr>
      <td><b>${esc(x.name)}</b><div class="wiki-meta">${x.art === 'manuell' ? 'manuell (CSV)' : 'automatisch'}</div></td>
      <td>${x.letzterImport ? esc(sekDatum(x.letzterImport)) : '–'}</td><td>${x.abgedecktBis ? esc(sekDatum(x.abgedecktBis)) : '–'}</td>
      <td>${esc(SEK_QUELLEN_STATUS[x.status] || x.status)}<div class="wiki-meta">${esc(x.statusText)}</div></td>
      <td><details><summary>Anleitung</summary><div class="wiki-meta">${esc(x.anleitung)}${x.hinweis ? '<br>' + esc(x.hinweis) : ''}</div></details></td></tr>`).join('');
  return `<section class="sek-dkarte" id="sek-quellen"><h3>Zahlungsquellen${faellig ? ` <span class="sek-spaet">${faellig} fällig</span>` : ''}</h3>
      <div class="wiki-meta">Manuelle Quellen: Export als CSV nach Dropbox ${esc(q.ordner)}/ legen – der Stundenlauf importiert doppelt sicher, das Original bleibt liegen. Fällig alle 14 Tage.</div>
      <table style="width:100%;margin-top:8px"><tr><th>Quelle</th><th>letzter Import</th><th>abgedeckt bis</th><th>Status</th><th></th></tr>${zeilen}</table></section>`;
}

/* Punkt 2 (Owner 10.12.2026): Jede Bewegung gehört zu einem Vorgang oder ist ausdrücklich „ohne Vorgang“ (mit Grund). */
function sekBewegungenBlock(bew, euro) {
  if (!bew) return '<section class="sek-dkarte"><h3>Bewegungen ohne Vorgang</h3><div class="empty">Liste nicht abrufbar.</div></section>';
  const z = bew.zaehler || {};
  const regeln = `Ohne Vorgang per Regel: ${z.kartenausgleich || 0} Kartenausgleich (LSV/Übertrag), ${z['eigene-konten'] || 0} Umbuchungen eigene Konten, ${z['wallet-ausgleich'] || 0} PayPal/Revolut-Ausgleich · ausdrücklich markiert: ${z.markiert || 0}`;
  const zeilen = bew.offen.map((b) => `<tr>
      <td>${esc(sekDatum(b.datum))}</td><td>${esc(b.konto)}</td>
      <td>${esc(b.gegenueber || '–')}<div class="wiki-meta">${esc(b.zweck || '')}</div>${b.vermutung ? `<div class="wiki-meta">↪ passt wohl zu <b>${esc(b.vermutung.kurz || b.vermutung.vorgang)}</b> (${esc(b.vermutung.merkmale.join(', '))})</div>` : ''}</td>
      <td style="text-align:right">${euro(b.betrag)}</td>
      <td><button class="btn btn-ghost" style="padding:0 6px;min-height:0" data-sek-aktion="bew-vorgang" data-bewegung="${Number(b.id)}">Vorgang…</button>
        <button class="btn btn-ghost" style="padding:0 6px;min-height:0" data-sek-aktion="bew-ohne" data-bewegung="${Number(b.id)}">Ohne Vorgang…</button>
        <span class="sek-bew-meldung wiki-meta" role="status"></span></td></tr>`).join('');
  return `<section class="sek-dkarte"><h3>Bewegungen ohne Vorgang <span class="sek-zahl">${bew.offen.length}</span>${bew.offen.length ? ` <span class="wiki-meta">${euro(bew.summeOffen)}</span>` : ''}</h3>
      <div class="wiki-meta">Über ${bew.schwelle} €, letzte ${bew.tage} Tage, alle Konten. Einem Vorgang zuordnen oder mit Grund als „ohne Vorgang“ markieren. ${esc(regeln)}</div>
      ${bew.offen.length ? `<table style="width:100%;margin-top:8px"><tr><th>Datum</th><th>Konto</th><th>Gegenüber · Zweck</th><th style="text-align:right">Betrag</th><th></th></tr>${zeilen}</table>` : '<div class="empty">Alle Bewegungen zugeordnet.</div>'}</section>`;
}

async function sekBewegungZuordnen(knopf, art) {
  const id = Number(knopf.dataset.bewegung);
  const meldung = knopf.parentElement && knopf.parentElement.querySelector('.sek-bew-meldung');
  const eingabe = art === 'vorgang'
    ? window.prompt('Kurzbezeichnung oder Kennung des Vorgangs (z. B. Privat-Flug-YV6ZJL-SWISS):', '')
    : window.prompt('Warum ohne Vorgang? (kurzer Grund, z. B. „Gehalt Haushaltshilfe“)', '');
  if (eingabe === null || !eingabe.trim()) return;
  knopf.disabled = true;
  try {
    await sekSchreiben(`/api/sekretariat/bewegungen/${id}/zuordnen`, art === 'vorgang' ? { vorgang: eingabe.trim() } : { grund: eingabe.trim() });
    await sekZahlungen();
  } catch (e) {
    knopf.disabled = false;
    if (meldung) meldung.textContent = 'Nicht gespeichert: ' + e.message;
  }
}

/* Privatausgaben (Owner 10./11.12.2026): Regelwerk Runde 3, Monatssummen je Kategorie und Burn Rate.
   Gesundheitspositionen im Klartext wie alle anderen (seit 22.12.2026). */
function sekPrivatTabelle(d) {
  const euro0 = (n) => n == null || n === 0 ? '' : Math.round(-n).toLocaleString('de-DE');
  const kopf = d.monate.map((m) => `<th style="text-align:right">${esc(m.slice(5))}</th>`).join('');
  const zeile = (name, monate, summe, fett) => `<tr${fett ? ' style="font-weight:600"' : ''}><td>${esc(name)}</td>${d.monate.map((m) => `<td style="text-align:right">${euro0(monate[m])}</td>`).join('')}<td style="text-align:right">${euro0(summe)}</td></tr>`;
  return `<div style="overflow-x:auto"><table class="sek-zahl-tab" style="width:100%;margin-top:8px;font-variant-numeric:tabular-nums">
    <tr><th>Kategorie</th>${kopf}<th style="text-align:right">${esc(String(d.jahr))}</th></tr>
    ${d.kategorien.map((k) => zeile(k.kategorie, k.monate, k.summe, false)).join('')}
    ${zeile('Burn Rate (privat)', d.burn.monate, d.burn.summe, true)}</table></div>`;
}
async function sekPrivat(jahr) {
  const c = document.getElementById('content');
  sekAdresse(null, null, 'privat');
  const j = jahr || new Date().getFullYear();
  let d;
  try { d = await apiFetch('/api/sekretariat/privatausgaben?jahr=' + j); }
  catch (e) { c.innerHTML = sekUnternav('privat') + '<div class="empty">Privatausgaben nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>'; return; }
  const euro = (n) => Math.round(-n).toLocaleString('de-DE') + ' €';
  const optionen = d.auswahl.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
  const unbekannt = d.unbekannt.map((u, i) => `<tr><td>${esc(u.haendler)}</td><td style="text-align:right">${u.anzahl}</td><td style="text-align:right">${euro(u.summe)}</td>
      <td><select id="sekPrivatKat-${i}" aria-label="Kategorie für ${esc(u.haendler)}"><option value="">Kategorie wählen…</option>${optionen}</select>
      <button class="btn btn-ghost" style="padding:0 6px;min-height:0" data-sek-aktion="privat-regel" data-haendler="${esc(u.haendler)}" data-feld="sekPrivatKat-${i}">Regel speichern</button>
      <span class="sek-privat-meldung wiki-meta" role="status"></span></td></tr>`).join('');
  const konten = d.konten.map((k) => `${esc(k.name)} ${euro(k.privat)}`).join(' · ');
  c.innerHTML = `
    ${sekUnternav('privat')}
    <section class="sek-dkarte"><h3>Privatausgaben ${esc(String(d.jahr))} <span class="wiki-meta">Burn Rate ${euro(d.burn.summe)} · unklar ${d.sonstigesAnteil.toLocaleString('de-DE')} %</span>
      <button class="btn btn-ghost" style="padding:0 6px;min-height:0" data-sek-aktion="privat-jahr" data-jahr="${d.jahr - 1}">← ${d.jahr - 1}</button></h3>
      <div class="wiki-meta">Regelwerk Runde 3 (20.10.2026), fest nach Händler. Ausgaben positiv in €. Nicht gezählt: Kartenausgleich, Überträge zwischen eigenen Konten, Revolut-Aufladungen; PayPal zählt auf der Bankseite; Erstattungen mindern ihre Kategorie.${d.investition ? ` Investitionen getrennt: ${euro(d.investition)}.` : ''}</div>
      ${sekPrivatTabelle(d)}
      <div class="wiki-meta" style="margin-top:6px">Je Konto: ${konten}</div></section>
    <section class="sek-dkarte"><h3>Unbekannte Händler <span class="sek-zahl">${d.unbekannt.length}</span></h3>
      <div class="wiki-meta">Die häufigsten Händler unter „Sonstiges/Unklar“. Eine Kategorie hier ändert die Regel für diesen Händler – alle Buchungen, auch künftige.</div>
      ${d.unbekannt.length ? `<table style="width:100%;margin-top:8px"><tr><th>Händler</th><th style="text-align:right">Buchungen</th><th style="text-align:right">Summe</th><th></th></tr>${unbekannt}</table>` : '<div class="empty">Alles eingeordnet.</div>'}</section>`;
}
async function sekPrivatRegel(knopf) {
  const feld = document.getElementById(knopf.dataset.feld);
  const meldung = knopf.parentElement && knopf.parentElement.querySelector('.sek-privat-meldung');
  if (!feld || !feld.value) { if (meldung) meldung.textContent = 'Bitte eine Kategorie wählen.'; return; }
  knopf.disabled = true;
  try { await sekSchreiben('/api/sekretariat/privatausgaben/regel', { haendler: knopf.dataset.haendler, kategorie: feld.value }); await sekPrivat(); }
  catch (e) { knopf.disabled = false; if (meldung) meldung.textContent = 'Nicht gespeichert: ' + e.message; }
}

async function sekAutoBuchungen() {
  const c = document.getElementById('content');
  let d;
  sekAdresse(null, null, 'automatik');
  try { d = await apiFetch('/api/sekretariat/buchungen-auto'); }
  catch (e) { c.innerHTML = sekUnternav('automatik') + '<div class="empty">Liste nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>'; return; }
  const euro = (n) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const zeilen = d.buchungen.map((b) => `
    <tr${b.zurueckgenommen ? ' style="opacity:.5"' : ''}>
      <td>${esc(sekDatum(b.datum || b.erstellt))}</td><td>${esc(b.objekt)}</td>
      <td>${esc(b.lieferant || '')}${b.nr ? ' · ' + esc(b.nr) : ''}${b.vorgang ? ` · <a href="#" data-sek-aktion="oeffnen" data-vorgang="${esc(b.vorgang)}">Vorgang</a>` : ''}</td>
      <td>${esc(b.kostenart)}${b.umlagefaehig ? '' : ' <span class="wiki-meta">nicht umlagefähig</span>'}${b.herkunft === 'pruefen' ? ' <span style="color:#9a6700" title="KI unsicher">⚠️ Kostenart prüfen</span>' : b.herkunft === 'ki' ? ' <span class="wiki-meta">(Kostenart KI)</span>' : ''}</td>
      <td style="text-align:right">${euro(b.betrag)}${b.zurueckgenommen ? ' <span class="wiki-meta">zurückgenommen</span>'
        : ` <button class="btn btn-ghost" style="padding:0 6px;min-height:0" data-sek-aktion="buchung-rueckgaengig" data-buchung="${Number(b.id)}">Rückgängig</button><span class="sek-buchung-meldung wiki-meta" role="status"></span>`}</td>
    </tr>`).join('');
  /* Variante A (Stufe 7): automatisch geschlossene Vorgänge der letzten 60 Tage, mit „Wieder öffnen“. */
  const schluesse = d.schluesse || [];
  const akteurText = { schlussregel: 'feste Regel', zahlungsabgleich: 'Zahlungseingang', aktenpruefung: 'Aktenprüfung', kalender: 'Kalender', rueckmeldung: 'Report' };
  const schlussZeilen = schluesse.map((x) => {
    const [akteur, ...rest] = String(x.text || '').split(': ');
    const kurz = x.kurz || x.vorgang;
    return `<tr${x.status === 'erledigt' ? '' : ' style="opacity:.5"'}>
      <td>${esc(fmtDT(x.zeit))}</td>
      <td><a href="#" data-sek-aktion="oeffnen" data-vorgang="${esc(kurz)}">${esc(kurz)}</a> <span class="wiki-meta">${esc(x.titel)}</span></td>
      <td>${esc(akteurText[akteur] || akteur)}${rest.length ? ' <span class="wiki-meta">' + esc(rest.join(': ')) + '</span>' : ''}</td>
      <td style="text-align:right">${x.status === 'erledigt'
        ? `<button class="btn btn-ghost" style="padding:0 6px;min-height:0" data-sek-aktion="ereignis" data-art="aufwecken" data-vorgang="${esc(kurz)}">Wieder öffnen</button>`
        : `<span class="wiki-meta">jetzt ${esc(x.status)}</span>`}</td></tr>`;
  }).join('');
  /* Sekretariat v1: eigener Unterreiter; „Konten abrufen“ steht hier statt im Listenkopf. Inhalt unverändert. */
  c.innerHTML = `
    ${sekUnternav('automatik')}
    <div class="sek-dkarte">
      <div class="sek-auto-kopf"><span><b>Automatisch gebucht</b> <span class="wiki-meta">letzte 60 Tage · nur eindeutige Objektrechnungen und Kontobewegungen</span></span>
        <button class="btn sek-btn-umriss" data-sek-aktion="konten" title="Zum Banking: „Abgleich jetzt…“ je Bank (mit pushTAN)">Konten abrufen →</button></div>
      ${d.buchungen.length ? `<table style="width:100%;margin-top:8px"><tr><th>Datum</th><th>Objekt</th><th>Lieferant · Rechnung</th><th>Kostenart</th><th style="text-align:right">Betrag</th></tr>${zeilen}</table>`
        : '<div class="empty">Noch nichts automatisch gebucht.</div>'}
      <div class="sek-auto-kopf" style="margin-top:14px"><span><b>Automatisch geschlossen</b> <span class="wiki-meta">letzte 60 Tage · nur unter 10.000 € und ohne Ihre Entscheidung in den letzten 24 h</span></span></div>
      ${schluesse.length ? `<table style="width:100%;margin-top:8px"><tr><th>Zeit</th><th>Vorgang</th><th>Grund</th><th></th></tr>${schlussZeilen}</table>`
        : '<div class="empty">Noch nichts automatisch geschlossen.</div>'}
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

/* Akten (Sekretariat v1): Abschnitte einklappbar mit Zähler, Einheiten als Unterabschnitt der Objekte,
   Chips mit 0 Vorgängen ausgegraut statt entfernt, „Akte suchen“ filtert die Chips live im Browser. */
function sekAktenChip(b) {
  return `<a href="#" class="sek-akten-chip${b.anzahl ? '' : ' sek-leer'}" data-sek-aktion="akte" data-bezug="${esc(b.id)}" data-titel="${esc(String(b.titel).toLowerCase())}"
    title="${b.letzte ? 'zuletzt ' + esc(sekDatum(b.letzte)) : 'noch keine Vorgänge'}">${esc(b.titel)} <b>${b.anzahl}</b></a>`;
}
/** Abschnitte der Akten-Übersicht (rein, getestet): je Art eine Liste; Einheiten hängen an ihrem Objekt. */
function sekAktenAbschnitte(bezuege) {
  const einheiten = bezuege.filter((b) => b.art === 'einheit');
  return SEK_BEZUG_ARTEN.filter(([art]) => art !== 'einheit').map(([art, text]) => {
    const liste = bezuege.filter((b) => b.art === art);
    const unter = art === 'objekt' ? liste.map((o) => ({ objekt: o, einheiten: einheiten.filter((e) => e.oberbezug === o.id) })).filter((x) => x.einheiten.length) : [];
    const ohneObjekt = art === 'objekt' ? einheiten.filter((e) => !liste.some((o) => o.id === e.oberbezug)) : [];
    return { art, text, liste, unter, ohneObjekt, anzahl: liste.length + (art === 'objekt' ? einheiten.length : 0) };
  }).filter((a) => a.anzahl);
}
async function sekAkten() {
  sekAdresse(null, null, 'akten');
  const c = document.getElementById('content');
  let d;
  try { d = await apiFetch('/api/sekretariat/bezuege'); }
  catch (e) { c.innerHTML = sekUnternav('akten') + '<div class="empty">Akten nicht abrufbar: ' + esc(netzFehlerText(e)) + '</div>'; return; }
  const abschnitte = sekAktenAbschnitte(d.bezuege).map((a) => `
    <details class="sek-dkarte sek-akten-abschnitt"${a.art === 'firma' ? '' : ' open'}>
      <summary><h3>${a.text} <span class="sek-zahl">${a.liste.length}</span></h3>${sekIcon('chevron-down')}</summary>
      <div class="sek-chips">${a.liste.map(sekAktenChip).join('')}</div>
      ${a.unter.length || a.ohneObjekt.length ? `<details class="sek-akten-unter" open><summary><h4>Einheiten <span class="sek-zahl">${a.unter.reduce((n, x) => n + x.einheiten.length, 0) + a.ohneObjekt.length}</span></h4>${sekIcon('chevron-down')}</summary>
        ${a.unter.map((x) => `<div class="sek-akten-gruppe"><span class="sek-akten-ober">${esc(x.objekt.titel)}</span><div class="sek-chips">${x.einheiten.map(sekAktenChip).join('')}</div></div>`).join('')}
        ${a.ohneObjekt.length ? `<div class="sek-akten-gruppe"><div class="sek-chips">${a.ohneObjekt.map(sekAktenChip).join('')}</div></div>` : ''}
      </details>` : ''}
    </details>`).join('');
  c.innerHTML = `
    ${sekUnternav('akten')}
    <div class="sek-kopf">
      <label class="sek-suche">${sekIcon('search')}<input type="search" id="sekAktenSuche" placeholder="Akte suchen" aria-label="Akte suchen"></label>
      <p class="sek-folge">Je Objekt, Fahrzeug, Vertrag, Thema … die Geschichte aller Vorgänge. Bezüge entstehen automatisch
        (Stammdaten, Absender, Kennzeichen/Nummern, KI im Stundenlauf); im Vorgang können Sie sie ergänzen oder entfernen.</p>
    </div>
    <div id="sekAktenListe">${abschnitte || '<div class="empty">Noch keine Akten.</div>'}</div>
    <div id="sekAktenLeer" class="empty" hidden>Keine Akte passt zur Suche.</div>`;
  stamp();
}
/** Live-Filter der Akten-Chips: blendet nicht passende Chips, leere Gruppen und Abschnitte aus und klappt Treffer auf. */
function sekAktenFiltern(wert) {
  const q = String(wert || '').trim().toLowerCase();
  const liste = document.getElementById('sekAktenListe');
  if (!liste) return;
  liste.querySelectorAll('.sek-akten-chip').forEach((a) => { a.hidden = !!q && !a.dataset.titel.includes(q); });
  liste.querySelectorAll('.sek-akten-gruppe').forEach((g) => { g.hidden = !!q && !g.querySelector('.sek-akten-chip:not([hidden])'); });
  let treffer = 0;
  liste.querySelectorAll('details').forEach((det) => {
    const n = det.querySelectorAll('.sek-akten-chip:not([hidden])').length;
    det.hidden = !!q && !n;
    if (q && n) det.open = true;
    if (det.classList.contains('sek-akten-abschnitt')) treffer += n;
  });
  const leer = document.getElementById('sekAktenLeer');
  if (leer) leer.hidden = !q || treffer > 0;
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
  const fach = d.fachdaten.map((f) => `<div class="sek-dkarte"><b>${esc(f.titel)}</b>
    <ul style="margin:6px 0;padding-left:18px">${f.zeilen.map((z) => `<li>${esc(z)}</li>`).join('')}</ul></div>`).join('');
  const vorgaenge = d.vorgaenge.map((e) => `
    <li><span class="wiki-meta">${esc(sekDatum(e.von))}${e.bis !== e.von ? ' – ' + esc(sekDatum(e.bis)) : ''} · ${esc(SEK_STATUS[e.status] || e.status)}${e.betrag ? ' · ' + esc(sekEuro(e.betrag)) : ''}${e.ueber.length ? ' · über ' + esc(e.ueber.join(', ')) : ''}</span><br>
      <a href="#" data-sek-aktion="oeffnen" data-vorgang="${esc(e.kurz || e.kennung)}" style="font-weight:600">${esc(e.kurz || e.kennung)}</a> ${esc(e.titel)}
      <div style="font-size:13px;white-space:pre-wrap">${e.textArt === 'abschluss' ? '<b>Ergebnis:</b> ' : '<span class="wiki-meta">Stand:</span> '}${esc(e.text)}</div>
      ${sekAkteBelege(e.belege)}</li>`).join('');
  c.innerHTML = `
    ${sekUnternav('akten')}
    <div style="margin-bottom:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sek-btn-umriss" data-sek-aktion="akten">← Akten</button>
      <button class="btn" data-sek-aktion="akte-mappe" data-bezug="${esc(b.id)}" title="Alles als Textdatei, z. B. für Verkauf, Anwalt, Handwerker">Textmappe herunterladen</button></div>
    <div class="sek-dkarte">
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
    <div class="sek-dkarte"><b>Vorgänge</b> <span class="wiki-meta">neueste zuerst</span>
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

/* Owner 22.12.2026 08:50: „wenn ich auf Freigabe klicke, kommt … Freigabe bestätigen. Also springt auch an einen falschen
   Punkt runter, weil die Freigabe selber damit aus dem Blick verschwindet.“ Ursache: Aus der Liste wechselte „Freigeben“ in
   die Detailansicht (oben) und legte die Bestätigung weiter unten in den Schrittkasten. Jetzt erscheint sie an derselben
   Stelle (Listenzeile bzw. Schrittkasten), der Bestätigungsknopf steht gleich unter „Sie geben genau das frei“, und die
   Ansicht rückt nur so weit, dass der Kasten sichtbar ist. */
function sekFreigabeKnopfText(vorschlag, direkt, frist, pflichtFehlt) {
  if (pflichtFehlt) return 'Trotzdem freigeben';
  if (direkt) return 'Erledigt – ohne cc';
  const bis = frist ? ' bis ' + sekDatum(frist).slice(0, 6) : '';
  return ({ a: 'Ablegen und buchen lassen', b: 'Fakten eintragen lassen', c: 'Entwurf anlegen lassen', d: `Frist eintragen – wartet${bis}`,
    e: 'Entwurf anlegen lassen', f: 'Zur Kenntnis ablegen' })[vorschlag] || 'Ausführen lassen';
}
async function sekFreigabeStart(kurz, schritt, opt) {
  /* Nur wenn es an der Stelle keinen Platz für die Bestätigung gibt (z. B. Aufruf von außen), in den Vorgang wechseln. */
  if (!document.getElementById('sekVorschau-' + schritt)) await sekDetail(kurz);
  const ziel = document.getElementById('sekVorschau-' + schritt);
  if (!ziel) return;
  ziel.innerHTML = '<div class="spinner">Vorschau…</div>';
  let p;
  /* Kalender-Häkchen (Owner 11.12.2026): neue Vorschau mit { kalender: true } – die Freigabe-Kennung bindet es. */
  try { p = await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/schritte/${schritt}/vorschau`, opt && opt.kalender ? { kalender: true } : {}); }
  catch (e) { ziel.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; return; }
  SEK.vorschau = { kurz, schritt, token: p.token, body: p.body };
  const i = p.inhalt || {};
  /* Owner 09.12.2026: Freigabe auch für Belege/Fakten/Fristen (Art a/b/d) — dort führt cc den Schritt aus, kein Entwurf. */
  const entwurf = typeof p.entwurf === 'boolean' ? p.entwurf : /NUR Entwurf/.test(p.auftrag || '');
  /* Freigaben direkt (Owner 17.12.2026 19:32): Verlangt der Schritt nur noch den Abschluss und ist alles belegt, schließt
     das System selbst – ohne cc, ohne Report. Fehlt etwas, geht die Freigabe wie bisher an cc; der Grund steht hier. */
  const direkt = p.direkt && p.direkt.moeglich;
  const fi = p.fristInfo || {};
  const fristDatum = (fi.akte && fi.akte.beiFreigabe && fi.akte.beiFreigabe.datum) || ((fi.fristen || [])[0] || {}).datum || null;
  const was = direkt ? `Sofort erledigt – ohne cc (${p.direkt.regelText})`
    : entwurf ? `Mailentwurf ${sekAbsenderText(p.absender || i.absender || 'B')} – senden Sie selbst` : sekFreigabeFolge(i.vorschlag).replace(/ \(cc\)$/, ' durch cc');
  ziel.innerHTML = `
    <div class="sek-dialog">
      <b>Sie geben genau das frei:</b>
      <div class="sek-dialog-was">${esc(was)}</div>
      ${sekPflichtHinweis(p.pflicht)}
      <div class="sek-f-knoepfe">
        <button class="btn sek-btn-primaer" data-sek-aktion="freigeben-jetzt"${sekPflichtFehlt(p.pflicht) ? ' disabled' : ''}>${esc(sekFreigabeKnopfText(i.vorschlag, direkt, fristDatum, sekPflichtFehlt(p.pflicht)))}</button>
        <button class="btn sek-btn-umriss" data-sek-aktion="freigeben-abbrechen" data-schritt="${schritt}">Abbrechen</button>
      </div>
      ${p.kurzfassung ? `<div class="sek-dialog-absatz"><b>${esc(p.kurzfassung)}</b></div>` : ''}
      ${(p.hinweise || []).length ? `<div class="sek-dialog-absatz"><b>Ihre Anweisung${p.hinweise.length > 1 ? 'en' : ''}:</b><ul class="sek-dialog-liste">${p.hinweise.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></div>` : ''}
      ${p.kurzfassung
        ? `<details><summary>Einzelheiten laut Akte</summary><div class="sek-dialog-text sek-dialog-klein">${esc(i.naechsterSchritt)}</div></details>`
        : `<div class="sek-dialog-text sek-dialog-absatz"><span class="sek-f-hilfe">Laut Akte:</span> ${esc(i.naechsterSchritt)}</div>`}
      ${p.kalenderMoeglich ? `<label class="sek-f-haken"><input type="checkbox" id="sekKalenderFreigabe" data-vorgang="${esc(kurz)}" data-schritt="${schritt}"${p.kalender ? ' checked' : ''}> auch im M365-Kalender eintragen</label>
      <div class="sek-f-hilfe">${p.kalender ? 'cc legt zusätzlich einen Eintrag im Kalender juergen.bickel@ an (Erinnerung 1 Tag vorher).' : 'Ohne Häkchen kein Kalendereintrag – die Frist steht nur im Vorgang.'}</div>` : ''}
      ${sekFristInfo(p.fristInfo, true)}
      ${sekDirektHinweis(p.direkt)}
      ${direkt ? '' : `<details><summary>Auftrag an cc ansehen</summary><pre class="sek-dialog-text sek-dialog-auftrag">${esc(p.auftrag)}</pre></details>`}
      <div class="sek-f-hilfe">Gültig bis ${esc(fmtTime(p.expires_at))} Uhr, einmal. ${direkt ? 'Geprüft wie bei cc; rückgängig mit „Wieder öffnen“.' : entwurf ? 'Nichts wird gesendet.'
        : i.vorschlag === 'd' ? 'Keine Mail, keine Zahlung. Danach wartet der Vorgang bis zur Frist und kommt zurück, sobald Post dazu eingeht oder die Frist erreicht ist.'
        : 'Keine Mail, keine Zahlung. Bei sauberem Ergebnis ist der Vorgang danach erledigt.'}</div>
    </div>`;
  /* Nicht nach oben oder unten springen: nur so weit rücken, dass der Kasten im Blick ist. */
  if (typeof ziel.scrollIntoView === 'function') ziel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/* Freigaben direkt: einfacher Schritt, aber etwas fehlt → „Es fehlt: …“, die Freigabe geht an cc. */
function sekDirektHinweis(d) {
  if (!d || !d.regel || d.moeglich) return '';
  return `<div class="sek-fehlt">⚠️ Es fehlt: ${(d.fehlt || []).map(esc).join(', ')} – darum geht die Freigabe an cc.</div>`;
}

/* Punkt 4 (Owner 10.12.2026): Pflichtdaten (Betrag, Gegenkonto/Quelle, Beleg). Fehlt etwas: Grund sichtbar,
   „Freigeben“ erst nach ausdrücklicher Bestätigung; der Core prüft die Bestätigung noch einmal. */
function sekPflichtFehlt(pflicht) { return !!(pflicht && pflicht.fehlt && pflicht.fehlt.length); }
function sekPflichtHinweis(pflicht) {
  if (!sekPflichtFehlt(pflicht)) return '';
  return `<div class="system-hinweis sek-pflicht"><b>⚠️ Pflichtdaten fehlen:</b>
      <ul class="sek-dialog-liste">${pflicht.gruende.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
      <label class="sek-f-haken"><input type="checkbox" id="sekPflichtOk"> Ich gebe trotz fehlender Angaben frei</label></div>`;
}

/* Owner 11.12.2026 10:42: Bei Fristen sichtbar machen, wo sie stehen, wann erinnert wird und was danach passiert.
   Daten rechnet der Core fest (sekretariat/fristinfo.ts); hier nur Darstellung. */
function sekFristZeile(f) {
  const erin = (f.erinnerungen || []).map((e) => `<li${e.vorbei ? ' class="sek-vorbei"' : ''}>${esc(sekDatum(e.datum))}: ${esc(e.was)}</li>`).join('');
  return `<div style="margin:4px 0"><b>${esc(sekDatum(f.datum))}</b> – ${esc(f.was)}
      <div class="wiki-meta">Angelegt ${esc(f.wo)}</div>
      <ul style="margin:2px 0;padding-left:20px">${erin}</ul>
      <div class="wiki-meta">${esc(f.danach)}</div></div>`;
}
function sekFristInfo(fi, mitAkte) {
  if (!fi) return '';
  const teile = [];
  for (const f of fi.fristen || []) teile.push(sekFristZeile(f));
  if (fi.akte) teile.push(`<div class="wiki-meta" style="margin-top:4px">${esc(fi.akte.hinweis)}</div>`
    + (mitAkte ? `<div style="margin-top:4px"><span class="wiki-meta">Nach der Freigabe:</span>${sekFristZeile(fi.akte.beiFreigabe)}</div>` : ''));
  if (fi.ruhen) teile.push(`<div class="wiki-meta" style="margin-top:4px">${esc(fi.ruhen)}</div>`);
  if (fi.warten) teile.push(`<div class="wiki-meta" style="margin-top:4px">${esc(fi.warten)}</div>`);
  return teile.length ? `<div class="sek-fristinfo" style="margin-top:8px"><b>Frist & Erinnerungen</b>${teile.join('')}</div>` : '';
}

/* Nach einer direkten Freigabe: „Wieder öffnen“ gleich an der Meldung (gleicher Weg wie im Detail: Ereignis aufwecken). */
function sekWiederOeffnenKnopf(kurz) {
  const m = document.getElementById('sekKopfMeldung') || document.getElementById('sekListeMeldung');
  if (!m) return;
  const b = document.createElement('button');
  b.className = 'btn btn-ghost';
  b.style.cssText = 'padding:0 6px;min-height:0;margin-left:6px';
  b.dataset.sekAktion = 'ereignis';
  b.dataset.art = 'aufwecken';
  b.dataset.vorgang = kurz;
  b.textContent = 'Wieder öffnen';
  m.appendChild(b);
}

async function sekFreigabeJetzt(knopf) {
  const v = SEK.vorschau;
  if (!v) return;
  knopf.disabled = true;   // gegen Doppelklick; der Core weist einen zweiten ohnehin ab
  const ziel = document.getElementById('sekVorschau-' + v.schritt);
  try {
    const r = await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(v.kurz)}/schritte/${v.schritt}/freigeben`, v.body, { 'X-Approval-Token': v.token });
    SEK.vorschau = null;
    if (r.direkt) {
      await sekWeiterNachAktion(v.kurz, `${v.kurz} erledigt – direkt, ohne cc`);
      sekWiederOeffnenKnopf(v.kurz);
    } else await sekWeiterNachAktion(v.kurz, `${v.kurz} freigegeben, Auftrag ${r.auftrag} ist bei cc`);
  } catch (e) {
    SEK.vorschau = null;
    if (ziel) ziel.innerHTML = '<div class="empty" style="color:var(--danger,#b42318)">' + esc(e.message) + '</div>';
    if (['STALE_ENTITY', 'BODY_CHANGED', 'SCHRITT_NICHT_OFFEN', 'TOKEN_USED'].includes(e.code)) {
      setTimeout(() => sekDetail(v.kurz).then(() => {
        for (const id of ['sekKopfMeldung', 'sekMeldung']) { const m = document.getElementById(id); if (m) m.textContent = e.message; }
      }), 1200);
    }
  }
}

// ── Ereignisse ───────────────────────────────────────────────────────────

/* „Wartet…“ (Owner 14.12.2026: „Wenn ich auf ‚Wartet …‘ klicke, springt er runter zu ‚Ihre Notizen‘ … ‚Wartet‘ ändert keinen
   Status“). Eigener kleiner Dialog direkt am Knopf: Worauf (Pflicht) + Termin + „Auf wartet setzen“ — ein Schritt, kein
   Umweg über das Notizfeld. Vorbelegt aus einer angekündigten Lastschrift/Zahlung (gleiche Wörter wie warten.ts). */
function sekWartenVorschlag(v) {
  const p = v && v.zahlungsplan;
  const heute = sekHeute();
  const termin = p && /^\d{4}-\d{2}-\d{2}/.test(String(p.faellig || '')) && String(p.faellig).slice(0, 10) > heute ? String(p.faellig).slice(0, 10) : '';
  if (v && v.warten) return { worauf: v.warten.worauf || '', termin: v.warten.termin || termin };
  /* Owner 17.12.2026: Grund und Datum (1 Tag nach der erwarteten Buchung) aus dem Core vorausgefüllt; ohne Quelle bleibt
     das Datum leer und der Hinweis sagt warum. Der Owner bestätigt nur. */
  if (v && v.wartegrund) return { worauf: v.wartegrund.worauf, termin: v.wartegrund.termin || '', hinweis: v.wartegrund.termin ? `Datum = 1 Tag nach ${sekDatum(v.wartegrund.erwartet)} (${v.wartegrund.quelle})` : `Kein Datum vorgeschlagen: ${v.wartegrund.quelle}` };
  if (p && p.art === 'lastschrift') return { worauf: `Lastschrift ${p.empfaenger || ''}`.trim(), termin };
  if (p && p.art === 'erstattung') return { worauf: `Zahlung ${p.empfaenger || ''}`.trim(), termin };
  return { worauf: '', termin };
}
function sekWartenBox(kurz, v) {
  const w = sekWartenVorschlag(v);
  const morgen = new Date(Date.parse(sekHeute() + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
  /* Formularraster (Owner-Befund 17.12.2026 „Wora/uf“): Label über dem Feld, ab 640 px Labelspalte + Feldspalte (.sek-formular). */
  return `<div id="sekWartenBox" class="sek-warten-box sek-formular" hidden>
      <div class="sek-f-zeile"><label class="sek-f-label" for="sekWartenWorauf">Worauf</label>
        <input type="text" id="sekWartenWorauf" class="input" maxlength="500" value="${esc(w.worauf)}"
        placeholder="z. B. Lastschrift Zisch-Frisch, Antwort Hausverwaltung"></div>
      <div class="sek-f-zeile"><label class="sek-f-label" for="sekWartenTermin">Termin</label>
        <input type="date" id="sekWartenTermin" min="${morgen}" value="${esc(w.termin)}" class="input sek-f-schmal"></div>
      ${w.hinweis ? `<div class="sek-f-voll sek-f-hilfe" id="sekWartenHinweis">${esc(w.hinweis)}</div>` : ''}
      <div class="sek-f-voll"><label class="sek-f-haken"><input type="checkbox" id="sekWartenKalender"> auch im M365-Kalender</label></div>
      <div class="sek-f-knoepfe">
        <button class="btn sek-btn-primaer" data-sek-aktion="wartet-setzen" data-vorgang="${esc(kurz)}">Auf wartet setzen</button>
        <button class="btn sek-btn-umriss" data-sek-aktion="wartet-oeffnen">Abbrechen</button>
      </div>
      <div id="sekWartenMeldung" class="sek-f-meldung" role="status"></div>
    </div>`;
}
function sekWartenOeffnen() {
  const box = document.getElementById('sekWartenBox');
  if (!box) return;
  box.hidden = !box.hidden;
  if (!box.hidden) { const f = document.getElementById('sekWartenWorauf'); if (f) f.focus(); }
}
async function sekWartenSetzen(kurz) {
  const worauf = String((document.getElementById('sekWartenWorauf') || {}).value || '').trim();
  const termin = String((document.getElementById('sekWartenTermin') || {}).value || '');
  const kalender = !!(document.getElementById('sekWartenKalender') || {}).checked;
  const m = document.getElementById('sekWartenMeldung');
  if (worauf.length < 5) { if (m) m.textContent = 'Bitte eintragen, worauf gewartet wird (mindestens 5 Zeichen).'; document.getElementById('sekWartenWorauf')?.focus(); return; }
  if (!termin) { if (m) m.textContent = 'Bitte einen Termin wählen: bis wann spätestens nachgesehen wird.'; document.getElementById('sekWartenTermin')?.focus(); return; }
  try {
    const r = await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/ereignis`, { art: 'wartet', text: worauf, datum: termin, ...(kalender ? { kalender: true } : {}) });
    const kalText = r && r.kalender ? (r.kalender.ok ? ' – Kalendereintrag ' + (r.kalender.neu ? 'angelegt' : 'war schon da') : ' – Kalendereintrag fehlgeschlagen: ' + r.kalender.fehler) : '';
    const meldung = `${kurz} wartet: ${worauf} bis ${sekDatum(termin)}${kalText}`;
    const box = document.getElementById('sekWartenBox');
    /* Auf der Karte gesetzt: Liste neu laden – die Karte verlässt „Freigabe nötig“, man bleibt in der Liste. */
    if (box && box.dataset && box.dataset.karte) {
      await sekListe();
      const lm = document.getElementById('sekListeMeldung');
      if (lm) lm.textContent = meldung + '. Rückgängig: Titel anklicken → Status ändern.';
    } else await sekWeiterNachAktion(kurz, meldung);
  } catch (e) { if (m) m.textContent = 'Nicht gesetzt: ' + e.message; }
}

/* „Wartet…“ auf der Karte (Owner 29.12.2026, Telegram 78f0ad89): derselbe Kasten und dieselbe Vorbelegung wie auf der
   Detailseite, unter der Knopfzeile der Karte eingesetzt; „Auf wartet setzen“ läuft über sekWartenSetzen. Höchstens ein
   Kasten zugleich; ein zweiter Klick auf denselben Knopf schließt ihn. */
async function sekWartenKarte(knopf) {
  const kurz = knopf.dataset.vorgang;
  const alt = document.getElementById('sekWartenBox');
  if (alt) { const offen = alt.dataset.karte === kurz; alt.remove(); if (offen) return; }
  const karte = knopf.closest('.sek-karte');
  const zeile = karte && karte.querySelector('.sek-k-aktionen');
  if (!zeile) { await sekDetail(kurz); sekWartenOeffnen(); return; }
  knopf.disabled = true;
  let v;
  try {
    const d = await apiFetch('/api/sekretariat/vorgaenge/' + encodeURIComponent(kurz));
    v = Object.assign({}, d.vorgang, { wartegrund: d.wartegrund || null });
  } catch (e) {
    const m = document.getElementById('sekListeMeldung');
    if (m) m.textContent = `${kurz}: Vorgang nicht abrufbar – ${netzFehlerText(e)}`;
    return;
  } finally { knopf.disabled = false; }
  zeile.insertAdjacentHTML('afterend', sekWartenBox(kurz, v));
  const box = document.getElementById('sekWartenBox');
  box.dataset.karte = kurz;
  sekWartenOeffnen();
}

/* „Ruhen lassen…“ (Owner 16.12.2026): Bedingung + Datum im eigenen Kasten, ein Klick setzt „ruhend“. Der Text ist die
   Begründung des Ruhens, kein Kommentar — er weckt nicht und stößt keine Einzelprüfung an. */
function sekRuhenBox(kurz) {
  const morgen = new Date(Date.parse(sekHeute() + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
  return `<div id="sekRuhenBox" class="sek-warten-box sek-formular" hidden>
      <div class="sek-f-zeile"><label class="sek-f-label" for="sekRuhenBedingung">Worauf / warum</label>
        <input type="text" id="sekRuhenBedingung" class="input" maxlength="500"
        placeholder="z. B. Januarmiete Rettenbacher – erhöhte Nebenkosten prüfen"></div>
      <div class="sek-f-zeile"><label class="sek-f-label" for="sekRuhenDatum" title="Spätestens wieder am">Wieder am</label>
        <input type="date" id="sekRuhenDatum" min="${morgen}" class="input sek-f-schmal"></div>
      <div class="sek-f-voll"><label class="sek-f-haken"><input type="checkbox" id="sekRuhenKalender"> auch im M365-Kalender</label></div>
      <div class="sek-f-knoepfe">
        <button class="btn sek-btn-primaer" data-sek-aktion="ruhen-setzen" data-vorgang="${esc(kurz)}">Ruhen lassen</button>
        <button class="btn sek-btn-umriss" data-sek-aktion="ruhen-oeffnen">Abbrechen</button>
      </div>
      <div id="sekRuhenMeldung" class="sek-f-meldung" role="status"></div>
    </div>`;
}
function sekRuhenOeffnen() {
  const box = document.getElementById('sekRuhenBox');
  if (!box) return;
  box.hidden = !box.hidden;
  if (!box.hidden) {
    /* Steht schon Text im Notizfeld, ist er die Begründung — übernehmen statt neu tippen lassen. */
    const notiz = document.getElementById('sekText'); const f = document.getElementById('sekRuhenBedingung');
    if (f && notiz && notiz.value && !f.value) f.value = notiz.value.trim();
    if (f) f.focus();
  }
}
async function sekRuhenSetzen(kurz) {
  const bedingung = String((document.getElementById('sekRuhenBedingung') || {}).value || '').trim();
  const datum = String((document.getElementById('sekRuhenDatum') || {}).value || '');
  const kalender = !!(document.getElementById('sekRuhenKalender') || {}).checked;
  const m = document.getElementById('sekRuhenMeldung');
  if (bedingung.length < 5) { if (m) m.textContent = 'Bitte eintragen, worauf gewartet wird oder warum (mindestens 5 Zeichen).'; document.getElementById('sekRuhenBedingung')?.focus(); return; }
  if (!datum) { if (m) m.textContent = 'Bitte ein Datum wählen: spätestens dann ist der Vorgang wieder da.'; document.getElementById('sekRuhenDatum')?.focus(); return; }
  try {
    const r = await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/ereignis`, { art: 'ruhend', text: bedingung, datum, ...(kalender ? { kalender: true } : {}) });
    const kalText = r && r.kalender ? (r.kalender.ok ? ' – Kalendereintrag ' + (r.kalender.neu ? 'angelegt' : 'war schon da') : ' – Kalendereintrag fehlgeschlagen: ' + r.kalender.fehler) : '';
    const notiz = document.getElementById('sekText'); if (notiz && notiz.value.trim() === bedingung) notiz.value = '';
    await sekWeiterNachAktion(kurz, `${kurz} ruht bis ${sekDatum(datum)}: ${bedingung}${kalText}`);
  } catch (e) { if (m) m.textContent = 'Nicht gesetzt: ' + e.message; }
}

async function sekEreignis(kurz, art) {
  const text = (document.getElementById('sekText') || {}).value || '';
  const datum = (document.getElementById('sekDatum') || {}).value || '';
  const m = document.getElementById('sekMeldung');
  if ((art === 'kommentar' || art === 'anweisung') && !text.trim()) { if (m) m.textContent = 'Bitte zuerst einen Text eingeben.'; return; }
  if (art === 'wiedervorlage' && !datum) { if (m) m.textContent = 'Bitte ein Datum für die Wiedervorlage wählen.'; return; }
  /* Punkt 1 (Owner 10.12.2026): Ruhen nur mit Bedingung und Wiedervorlage — sonst kommt der Vorgang nie zurück. */
  if (art === 'ruhend' && (text.trim().length < 5 || !datum)) {
    if (m) m.textContent = 'Ruhen lassen braucht zwei Angaben: im Notizfeld die Bedingung (worauf wird gewartet, z. B. „Kartenumsatz SWISS ~7.561 €“) und ein Wiedervorlagedatum.';
    document.getElementById(text.trim().length < 5 ? 'sekText' : 'sekDatum')?.focus();
    return;
  }
  /* „Wartet…“ (Owner 11.12.2026): worauf (Notizfeld) + Termin (Datumsfeld) Pflicht. */
  if (art === 'wartet' && (text.trim().length < 5 || !datum)) {
    if (m) m.textContent = 'Wartet braucht zwei Angaben: im Notizfeld, worauf gewartet wird (z. B. „Zahlungseingang Tesla Rückerstattung 2.500 €“), und im Datumsfeld den Termin, bis wann spätestens nachgesehen wird.';
    document.getElementById(text.trim().length < 5 ? 'sekText' : 'sekDatum')?.focus();
    return;
  }
  try {
    const kalender = (art === 'wiedervorlage' || art === 'ruhend' || art === 'wartet') && !!(document.getElementById('sekKalender') || {}).checked;
    const r = await sekSchreiben(`/api/sekretariat/vorgaenge/${encodeURIComponent(kurz)}/ereignis`, { art, text, datum: datum || undefined, ...(kalender ? { kalender: true } : {}) });
    const kalText = r && r.kalender ? (r.kalender.ok ? ' – Kalendereintrag ' + (r.kalender.neu ? 'angelegt' : 'war schon da') : ' – Kalendereintrag fehlgeschlagen: ' + r.kalender.fehler) : '';
    /* Owner 15.12.2026: Eine Wiedervorlage lässt den Vorgang ruhen — er verschwindet aus der Liste, also weiter zum nächsten. */
    if (art === 'wiedervorlage' && r && r.status === 'ruhend') {
      await sekWeiterNachAktion(kurz, `${kurz}: Wiedervorlage ${sekDatum(datum)} – ruht bis dahin${kalText}`);
      return;
    }
    if (art === 'erledigt' || art === 'ruhend' || art === 'wartet') {
      await sekWeiterNachAktion(kurz, (art === 'erledigt' ? `${kurz} ist erledigt` : art === 'wartet' ? `${kurz} wartet bis ${sekDatum(datum)}` : `${kurz} ruht`) + kalText);
      return;
    }
    await sekDetail(kurz);
    if (art === 'wiedervorlage') {
      const text3 = `Wiedervorlage ${sekDatum(datum)} gesetzt${kalText} – der Vorgang ruht bis dahin.`;
      /* Die Ansicht steht nach dem Neuzeichnen oben — die Meldung muss dort stehen, nicht nur unten am Formular. */
      for (const id of ['sekKopfMeldung', 'sekMeldung']) { const m3 = document.getElementById(id); if (m3) m3.textContent = text3; }
    }
    /* Owner 18.12.2026 07:58: Die Anweisung geht sofort als Auftrag an cc (Core legt die Auftragsdatei an); kein
       zweiter Freigabeklick mehr. Ohne Auftrag (abgelegter Vorgang) bleibt es eine gespeicherte Anweisung. */
    if (art === 'anweisung') {
      /* Owner 21.12.2026: „ich speichere und es passiert nichts weiter“ — die Bestätigung steht jetzt oben im Vorgang,
         unübersehbar, mit „Nächster Vorgang →“ direkt daneben (die Ansicht steht nach dem Neuzeichnen oben). */
      const kopf = document.getElementById('sekKopfBestaetigung');
      if (kopf) { kopf.innerHTML = sekAnweisungBestaetigung(kurz, r); kopf.hidden = false; }
      const m2 = document.getElementById('sekMeldung');
      if (m2) m2.textContent = sekAnweisungMeldung(r);
    }
  } catch (e) { if (m) m.textContent = 'Nicht gespeichert: ' + e.message; }
}

/** Rückmeldung nach dem Speichern einer Anweisung (rein, getestet). */
function sekAnweisungMeldung(r) {
  return r && r.auftrag
    ? `✓ An cc übergeben ${r.auftrag.uhrzeit || ''} – Sie können weiterarbeiten, das Ergebnis kommt hier zur Freigabe zurück.`.replace('  ', ' ')
    : 'Anweisung gespeichert (kein Auftrag an cc: der Vorgang ist abgelegt).';
}

/** Bestätigung oben im Vorgang nach dem Speichern einer Anweisung, mit „Nächster Vorgang →“ daneben (rein, getestet). */
function sekAnweisungBestaetigung(kurz, r) {
  const ok = !!(r && r.auftrag);
  return `<span class="sek-bestaetigung-text">${esc(sekAnweisungMeldung(r))}</span>`
    + `<button class="btn ${ok ? 'sek-btn-primaer' : 'sek-btn-umriss'}" data-sek-aktion="naechster" data-vorgang="${esc(kurz)}">Nächster Vorgang →</button>`;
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

/* Punkt 4: Bestätigung „trotz fehlender Angaben“ schaltet den Freigabeknopf frei (change statt click: der Klick-Handler
   verhindert die Standardaktion und damit das Häkchen). */
document.addEventListener('change', (ev) => {
  /* Kalender-Häkchen im Freigabefenster: neue Vorschau holen (Kennung gilt nur für den gezeigten Inhalt). */
  if (ev.target && ev.target.id === 'sekKalenderFreigabe') {
    sekFreigabeStart(ev.target.dataset.vorgang, Number(ev.target.dataset.schritt), { kalender: ev.target.checked });
    return;
  }
  if (!ev.target || ev.target.id !== 'sekPflichtOk') return;
  const k = document.querySelector('[data-sek-aktion="freigeben-jetzt"]');
  if (k) k.disabled = !ev.target.checked;
});

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-sek-aktion]');
  if (!el || typeof currentTab === 'undefined' || currentTab !== 'sekretariat') return;
  ev.preventDefault();
  const a = el.dataset.sekAktion;
  if (a === 'ansicht') { SEK.ansicht = el.dataset.ansicht; sekListe(); }
  else if (a === 'bereich') {
    window.scrollTo(0, 0);
    if (el.dataset.bereich === 'akten') sekAkten(); else if (el.dataset.bereich === 'automatik') sekAutoBuchungen();
    else if (el.dataset.bereich === 'zahlungen') sekZahlungen(); else if (el.dataset.bereich === 'privat') sekPrivat(); else sekListe();
  }
  else if (a === 'filter') { SEK.filterOffen = !SEK.filterOffen; const f = document.getElementById('sekFilterFeld'); if (f) f.hidden = !SEK.filterOffen; el.setAttribute('aria-expanded', String(SEK.filterOffen)); }
  else if (a === 'filter-weg') { delete SEK.filter[el.dataset.feld]; sekListe(); }
  else if (a === 'mehr') sekMehrUmschalten(el);
  else if (a === 'notiz-art') {
    SEK.notizArt = el.dataset.art === 'anweisung' ? 'anweisung' : 'kommentar';
    el.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
  }
  else if (a === 'notiz-speichern') sekEreignis(el.dataset.vorgang, SEK.notizArt);
  else if (a === 'aendern') {
    /* „Ändern…“ am Ergebnis: Notizfeld auf „Anweisung an cc“ stellen und dorthin springen (Owner 18.12.2026). */
    SEK.notizArt = 'anweisung';
    document.querySelectorAll('[data-sek-aktion="notiz-art"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.art === 'anweisung')));
    const t = document.getElementById('sekText');
    if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); t.focus(); }
  }
  else if (a === 'oeffnen') sekDetail(el.dataset.vorgang);   // sekDetail stellt die Ansicht selbst nach oben
  else if (a === 'zurueck') sekListe().then(sekNachOben);
  else if (a === 'naechster') sekNaechster(el);
  else if (a === 'aktualisieren') sekAktualisieren(el);
  else if (a === 'hansdampf') sekHansDampfUmschalten(el);
  else if (a === 'hansdampf-senden') sekHansDampfSenden(el);
  else if (a === 'konten') showTab('banking');
  else if (a === 'freigeben-start') sekFreigabeStart(el.dataset.vorgang, Number(el.dataset.schritt));
  else if (a === 'freigeben-jetzt') sekFreigabeJetzt(el);
  else if (a === 'freigeben-abbrechen') { SEK.vorschau = null; const z = document.getElementById('sekVorschau-' + el.dataset.schritt); if (z) z.innerHTML = ''; }
  else if (a === 'ablehnen') sekAblehnen(el.dataset.vorgang, Number(el.dataset.schritt));
  else if (a === 'ereignis') sekEreignis(el.dataset.vorgang, el.dataset.art);
  else if (a === 'wartet-oeffnen') sekWartenOeffnen();
  else if (a === 'wartet-karte') sekWartenKarte(el);
  else if (a === 'wartet-setzen') sekWartenSetzen(el.dataset.vorgang);
  else if (a === 'ruhen-oeffnen') sekRuhenOeffnen();
  else if (a === 'ruhen-setzen') sekRuhenSetzen(el.dataset.vorgang);
  else if (a === 'liste-erledigt') sekListeErledigt(el);
  else if (a === 'liste-ruhend') sekListeErledigt(el, 'ruhend');
  /* Owner 15.12.2026: ruhende Vorgänge (Wiedervorlage) direkt aus der Liste zurückholen (= Aufwecken). */
  else if (a === 'liste-zurueckholen') sekEreignis(el.dataset.vorgang, 'aufwecken');
  else if (a === 'nz-vorgang') sekNzOeffnen(el, 'vorgang');
  else if (a === 'nz-neu') sekNzOeffnen(el, 'neu');
  else if (a === 'nz-unwichtig') sekNzOeffnen(el, 'unwichtig');
  else if (a === 'nz-spaeter') sekNzOeffnen(el, 'spaeter');
  else if (a === 'nz-persoenlich') sekNzOeffnen(el, 'persoenlich');
  else if (a === 'nz-spam') sekNzSpam(el);
  else if (a === 'spam-aufheben') sekKeinSpam(el);
  else if (a === 'nz-persoenlich-ok') sekNzEntscheiden(el, { art: 'persoenlich', text: sekNzWert('sekNzPText-' + el.dataset.element) });
  else if (a === 'nz-zuordnen') sekNzEntscheiden(el, { art: 'vorgang', vorgang: el.dataset.vorgang, wecken: !!(document.getElementById('sekNzWeck-' + el.dataset.element) || {}).checked });
  else if (a === 'nz-neu-ok') sekNzEntscheiden(el, { art: 'neu', titel: sekNzWert('sekNzTitel-' + el.dataset.element), objekt: sekNzWert('sekNzObjekt-' + el.dataset.element) || null,
    naechsterSchritt: sekNzWert('sekNzSchritt-' + el.dataset.element), vorschlag: sekNzWert('sekNzArt-' + el.dataset.element) });
  else if (a === 'nz-unwichtig-ok') sekNzEntscheiden(el, { art: 'unwichtig', grund: sekNzWert('sekNzGrund-' + el.dataset.element), text: sekNzWert('sekNzText-' + el.dataset.element) });
  else if (a === 'nz-spaeter-ok') sekNzEntscheiden(el, { art: 'spaeter', bis: sekNzWert('sekNzBis-' + el.dataset.element) });
  else if (a === 'nz-entschieden') sekNzEntschiedenZeigen();
  else if (a === 'nz-zurueck') sekNzZuruecknehmen(el);
  else if (a === 'sp-urteil') sekStichprobeUrteil(el);
  else if (a === 'bew-vorgang') sekBewegungZuordnen(el, 'vorgang');
  else if (a === 'bew-ohne') sekBewegungZuordnen(el, 'ohne');
  else if (a === 'privat-regel') sekPrivatRegel(el);
  else if (a === 'privat-jahr') sekPrivat(Number(el.dataset.jahr));
  else if (a === 'akten') { window.scrollTo(0, 0); sekAkten(); }
  else if (a === 'akte') { window.scrollTo(0, 0); sekAkte(el.dataset.bezug); }
  else if (a === 'akte-mappe') sekAkteMappe(el.dataset.bezug);
  else if (a === 'akte-umbenennen') sekAkteAendern(el, 'umbenennen');
  else if (a === 'akte-zusammenfuehren') sekAkteAendern(el, 'zusammenfuehren');
  else if (a === 'bezug-zuordnen') sekBezugZuordnen(el.dataset.vorgang);
  else if (a === 'bezug-entfernen') sekBezugEntfernen(el.dataset.vorgang, el.dataset.bezug);
  else if (a === 'vermerk') sekVermerk(el.dataset.vorgang);
  else if (a === 'buchung-rueckgaengig') sekBuchungRueckgaengig(el);
  else if (a === 'buchung-bestaetigen') sekBuchungBestaetigen(el);
  else if (a === 'zahlung-ja') sekZahlungVorschlag(el, true);
  else if (a === 'zahlung-nein') sekZahlungVorschlag(el, false);
  else if (a === 'auto-buchungen') { window.scrollTo(0, 0); sekAutoBuchungen(); }
  else if (a === 'original') sekOriginal(el);
  else if (a === 'anhang') sekDateiOeffnen(el.dataset.element, Number(el.dataset.nr));
  else if (a === 'delegieren') sekDelegieren(el);
});
/* Bezug-Eingabe: Vorschläge zur gewählten Art; Akten-Suche. */
document.addEventListener('focusin', (ev) => {
  if (currentTab === 'sekretariat' && ev.target.id === 'sekBezugTitel') sekBezugVorschlaege();
});
let sekSuchTimer = null;
document.addEventListener('change', (ev) => {
  if (currentTab === 'sekretariat' && ev.target.id === 'sekBezugArt') { sekBezugVorschlaege(); return; }
  const el = ev.target.closest('[data-sek-filter]');
  if (!el || currentTab !== 'sekretariat') return;
  SEK.filter[el.dataset.sekFilter] = el.value;
  if (el.dataset.sekFilter === 'sortierung') { try { localStorage.setItem('sek-sortierung', el.value); } catch { /* ohne Speicher */ } }
  sekListe();
});
document.addEventListener('input', (ev) => {
  if (currentTab === 'sekretariat' && ev.target.id === 'sekAktenSuche') { sekAktenFiltern(ev.target.value); return; }
  if (currentTab === 'sekretariat' && ev.target.dataset && ev.target.dataset.nzSuche) { sekNzSuchen(ev.target); return; }
  const el = ev.target.closest('[data-sek-filter="q"]');
  if (!el || currentTab !== 'sekretariat') return;
  clearTimeout(sekSuchTimer);
  sekSuchTimer = setTimeout(() => { SEK.filter.q = el.value; sekListe().then(() => {
    const neu = document.querySelector('[data-sek-filter="q"]');
    if (neu) { neu.focus(); neu.setSelectionRange(neu.value.length, neu.value.length); }
  }); }, 350);
});
