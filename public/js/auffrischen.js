'use strict';
/* Selbsttätige Aktualisierung (Owner 07.12.2026: „Uhrzeit 17:17 … das müsste sich doch aktualisieren“).
   „Stand HH:MM“ im Kopf ist der Zeitpunkt, zu dem der Bereich geladen wurde — ohne Neuladen blieb er
   stehen, und mit ihm die Daten. Jetzt lädt das Dashboard den offenen Bereich neu, wenn
     - der Stand mindestens 10 Minuten alt ist,
     - die Seite sichtbar ist,
     - seit 5 Minuten niemand geklickt, getippt oder gescrollt hat (oder die Seite so lange verdeckt war),
     - kein Dialog oder Schubfach offen ist und kein Eingabefeld den Fokus hat.
   So geht nie eine angefangene Eingabe verloren. Der Stand kommt aus der Kopfzeile selbst: Jede
   Änderung von #lastUpdate (auch durch Bereiche, die ihn selbst schreiben) setzt die Uhr neu. */

const AUFFRISCHEN_STAND_MS = 10 * 60_000;
const AUFFRISCHEN_RUHE_MS = 5 * 60_000;

/** Reine Entscheidung (getestet): jetzt neu laden? */
function auffrischenFaellig(z) {
  if (!z.sichtbar || z.dialogOffen || z.eingabeFokus || z.standMs == null) return false;
  return z.jetzt - z.standMs >= AUFFRISCHEN_STAND_MS && z.jetzt - z.letzteAktivitaetMs >= AUFFRISCHEN_RUHE_MS;
}

(function auffrischenStarten() {
  if (typeof document === 'undefined') return;
  let standMs = null;
  let letzteAktivitaetMs = Date.now();
  let verdecktSeit = null;

  const aktiv = () => { letzteAktivitaetMs = Date.now(); };
  for (const art of ['pointerdown', 'keydown', 'wheel', 'touchstart']) document.addEventListener(art, aktiv, { passive: true, capture: true });

  const beobachten = () => {
    const el = document.getElementById('lastUpdate');
    if (!el) return;
    new MutationObserver(() => { if (el.textContent.trim()) standMs = Date.now(); })
      .observe(el, { childList: true, characterData: true, subtree: true });
    if (el.textContent.trim()) standMs = Date.now();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', beobachten); else beobachten();

  const zustand = () => {
    const f = document.activeElement;
    return {
      jetzt: Date.now(), standMs, letzteAktivitaetMs,
      sichtbar: document.visibilityState === 'visible',
      dialogOffen: !!document.querySelector('.modal-overlay, #drawer-overlay, dialog[open]'),
      eingabeFokus: !!f && (/^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName) || f.isContentEditable),
    };
  };
  const pruefen = () => {
    if (typeof showTab !== 'function' || typeof currentTab === 'undefined') return;
    if (auffrischenFaellig(zustand())) showTab(currentTab, { verlauf: false });
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { verdecktSeit = Date.now(); return; }
    // Wer zurückkommt, war so lange „ruhig“, wie die Seite verdeckt war.
    if (verdecktSeit != null && Date.now() - verdecktSeit >= AUFFRISCHEN_RUHE_MS) letzteAktivitaetMs = verdecktSeit;
    verdecktSeit = null;
    pruefen();
  });
  setInterval(pruefen, 60_000);
})();
