'use strict';
/* Stand im Kopf und selbsttätige Aktualisierung (Owner 07.12.2026).

   „Neues zuletzt HH:MM“ (bis 08.12.2026 „Stand“) ist der Zeitpunkt, zu dem zuletzt wirklich etwas NEUES ankam — neuer Bankumsatz,
   neue Mail oder neues Dokument im Sekretariat, neue Chatnachricht —, nicht der Seitenabruf
   (Owner: „sie sollte den tatsächlichen Stand wiedergeben … und nicht, wenn die Seite aktualisiert
   wurde“). Quelle: GET /api/stand, jede Minute bei sichtbarer Seite. Der Tooltip nennt jede Quelle.

   Neu geladen wird der offene Bereich, wenn neue Information da ist oder sein Abruf ≥ 10 min
   zurückliegt — aber nur, wenn seit 5 min niemand geklickt/getippt/gescrollt hat (oder die Seite so
   lange verdeckt war), kein Dialog/Schubfach offen ist und kein Eingabefeld den Fokus hat. So geht
   nie eine angefangene Eingabe verloren. „Bereich geladen“ meldet stamp() (index.html). */

const AUFFRISCHEN_STAND_MS = 10 * 60_000;
const AUFFRISCHEN_RUHE_MS = 5 * 60_000;

/** Reine Entscheidung (getestet): jetzt neu laden? */
function auffrischenFaellig(z) {
  if (!z.sichtbar || z.dialogOffen || z.eingabeFokus || z.geladenMs == null) return false;
  if (z.jetzt - z.letzteAktivitaetMs < AUFFRISCHEN_RUHE_MS) return false;
  const neueInfo = z.neuesteInfoMs != null && z.neuesteInfoMs > z.geladenMs;
  return neueInfo || z.jetzt - z.geladenMs >= AUFFRISCHEN_STAND_MS;
}

/** Neuer Programmstand (Owner 09.12.2026, Befund: Freigabe-Vorschau zeigte in einem seit dem Vortag offenen
    Tab noch „Mailentwurf“): Hat der Server eine neuere Oberfläche, lädt die ganze Seite neu — mit denselben
    Schutzregeln wie das Auffrischen (Ruhe, kein Dialog, keine Eingabe). Reine Entscheidung (getestet). */
function seiteNeuLadenFaellig(z, ersterStand, aktuellerStand) {
  if (!ersterStand || !aktuellerStand || ersterStand === aktuellerStand) return false;
  if (!z.sichtbar || z.dialogOffen || z.eingabeFokus) return false;
  return z.jetzt - z.letzteAktivitaetMs >= AUFFRISCHEN_RUHE_MS;
}

/** Kopftext (getestet): heute „Neues zuletzt 17:17“, sonst „Neues zuletzt 06.12. 17:17“; Zeiten in Europe/Berlin.
    Beschriftung „Neues zuletzt“ statt „Stand“ (Owner 08.12.2026, Sekretariat v1) — Quelle unverändert. */
function standText(iso, jetzt) {
  if (!iso) return '';
  const d = new Date(iso);
  const tag = (x) => x.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' });
  const uhr = d.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  return 'Neues zuletzt ' + (tag(d) === tag(new Date(jetzt)) ? uhr : tag(d) + ' ' + uhr);
}

let _bereichGeladenMs = null;
let _standHolen = null;
/* Bereich fertig geladen (aus stamp()). Ist der Kopf noch leer (erster Bereich nach der Anmeldung),
   den Stand sofort holen statt bis zur nächsten Minute zu warten. */
function bereichGeladen() {
  _bereichGeladenMs = Date.now();
  const el = document.getElementById('kopfStand');
  if (_standHolen && el && !el.textContent) _standHolen();
}

(function auffrischenStarten() {
  if (typeof document === 'undefined') return;
  let neuesteInfoMs = null;
  let ersterStand = null;      // Oberflächenstand beim Laden der Seite
  let aktuellerStand = null;   // jüngster vom Server gemeldeter Stand
  let letzteAktivitaetMs = Date.now();
  let verdecktSeit = null;

  const aktiv = () => { letzteAktivitaetMs = Date.now(); };
  for (const art of ['pointerdown', 'keydown', 'wheel', 'touchstart']) document.addEventListener(art, aktiv, { passive: true, capture: true });

  async function standHolen() {
    const el = document.getElementById('kopfStand');
    if (!el || typeof apiFetch !== 'function' || typeof TOKEN === 'undefined' || !TOKEN) return;
    try {
      const d = await apiFetch('/api/stand');
      if (d && d.oberflaeche) { aktuellerStand = d.oberflaeche; if (!ersterStand) ersterStand = d.oberflaeche; }
      if (!d || !d.stand) return;
      neuesteInfoMs = Date.parse(d.stand);
      el.textContent = standText(d.stand, Date.now());
      el.title = 'Letzte neue Information: ' + (d.quellen || [])
        .map((q) => q.name + ' ' + (q.zeit ? new Date(q.zeit).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }) : '–'))
        .join(' · ') + ' · Zeiten in Europe/Berlin';
    } catch { /* Kopf behält den letzten Stand; die Bereiche melden Fehler selbst */ }
  }

  const zustand = () => {
    const f = document.activeElement;
    return {
      jetzt: Date.now(), geladenMs: _bereichGeladenMs, neuesteInfoMs, letzteAktivitaetMs,
      sichtbar: document.visibilityState === 'visible',
      dialogOffen: !!document.querySelector('.modal-overlay, #drawer-overlay, dialog[open]'),
      eingabeFokus: !!f && (/^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName) || f.isContentEditable),
    };
  };
  async function pruefen() {
    if (document.visibilityState !== 'visible') return;
    await standHolen();
    if (seiteNeuLadenFaellig(zustand(), ersterStand, aktuellerStand)) { location.reload(); return; }
    if (typeof showTab !== 'function' || typeof currentTab === 'undefined') return;
    if (auffrischenFaellig(zustand())) showTab(currentTab, { verlauf: false });
  }

  _standHolen = standHolen;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { verdecktSeit = Date.now(); return; }
    // Wer zurückkommt, war so lange „ruhig“, wie die Seite verdeckt war.
    if (verdecktSeit != null && Date.now() - verdecktSeit >= AUFFRISCHEN_RUHE_MS) letzteAktivitaetMs = verdecktSeit;
    verdecktSeit = null;
    pruefen();
  });
  setInterval(pruefen, 60_000);
})();
