/**
 * pe-struktur.mjs — Beteiligungsstruktur (Reiter „Private Equity“), rein und ohne Dateizugriff.
 *
 * Owner-Freigabe 29.11.2026 16:12 „Freigabe Beteiligungsstruktur Schritt 2“.
 * Die Ablage `investments.json` ist seitdem ein Objekt (schema
 * „beteiligungsstruktur-v1“) mit `mandanten`, `beteiligungen`, `dritte`,
 * `forderungen`, `offene_punkte` — so geschnitten, dass es später 1:1 in die
 * Tabellen `mandanten`/`beteiligungen` wandert. Dashboard und Telegram lesen
 * nur; gepflegt wird per Freigabe.
 *
 * Das Schaubild entsteht hier als Mermaid-Text und wird im Browser wie im
 * Reiter System gezeichnet (securityLevel strict, keine HTML-Beschriftungen).
 */

export const SCHEMA = 'beteiligungsstruktur-v1';

/** Prüft die Ablage. Gibt { ok, fehler[] } zurück; wirft nie. */
export function pruefeStruktur(s) {
  const fehler = [];
  if (!s || typeof s !== 'object' || Array.isArray(s)) {
    return { ok: false, fehler: ['Die Ablage ist kein Objekt (altes Listenformat oder leer).'] };
  }
  if (s.schema !== SCHEMA) fehler.push(`Unbekanntes Schema: ${s.schema ?? '–'} (erwartet ${SCHEMA}).`);
  for (const k of ['mandanten', 'beteiligungen']) {
    if (!Array.isArray(s[k])) fehler.push(`„${k}“ fehlt oder ist keine Liste.`);
  }
  if (fehler.length) return { ok: false, fehler };
  const ids = new Set();
  /* Zwei Kennungen wie „a-b“ und „a_b“ ergäben denselben Mermaid-Knoten und würden im
     Schaubild verschmelzen — deshalb auch den Knotennamen auf Eindeutigkeit prüfen. */
  const knotenNamen = new Map();
  for (const m of [...s.mandanten, ...(s.dritte ?? [])]) {
    if (!m?.id) { fehler.push('Ein Eintrag ohne id.'); continue; }
    if (ids.has(m.id)) fehler.push(`Doppelte id: ${m.id}`);
    ids.add(m.id);
    const k = knoten(m.id);
    if (knotenNamen.has(k) && knotenNamen.get(k) !== m.id) fehler.push(`Kennungen ${knotenNamen.get(k)} und ${m.id} ergeben denselben Knoten.`);
    knotenNamen.set(k, m.id);
  }
  for (const b of s.beteiligungen) {
    if (!ids.has(b?.von)) fehler.push(`Beteiligung ${b?.id}: unbekannter Halter „${b?.von}“.`);
    if (!ids.has(b?.an)) fehler.push(`Beteiligung ${b?.id}: unbekannte Gesellschaft „${b?.an}“.`);
  }
  for (const f of s.forderungen ?? []) {
    if (!ids.has(f?.glaeubiger) || !ids.has(f?.schuldner)) fehler.push(`Forderung ${f?.id}: Gläubiger oder Schuldner unbekannt.`);
  }
  return { ok: fehler.length === 0, fehler };
}

/** Mermaid-Beschriftung: & und Anführungszeichen als Mermaid-Entität, Zeilenumbrüche und spitze Klammern raus. */
export function mermaidText(t) {
  return String(t ?? '')
    .replace(/&/g, '#amp;')
    .replace(/"/g, '#quot;')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[<>]/g, '')
    .trim();
}

/** Knotenname für Mermaid: nur Buchstaben, Ziffern, Unterstrich. */
function knoten(id) {
  return 'n_' + String(id).replace(/[^A-Za-z0-9_]/g, '_');
}

function euro(n) {
  return Number(n).toLocaleString('de-DE', { maximumFractionDigits: 0 }) + ' €';
}

/**
 * Organigramm als Mermaid-Flowchart.
 * Aktive Beteiligungen durchgezogen, ehemalige gestrichelt. Mehrere Klassen
 * desselben Halters an derselben Gesellschaft (TobaGrown B + A) werden zu
 * einer Kante zusammengefasst, damit das Bild lesbar bleibt.
 */
export function mermaidAusStruktur(s) {
  const zeilen = ['flowchart TB'];
  const name = new Map();
  for (const m of [...s.mandanten, ...(s.dritte ?? [])]) name.set(m.id, m);
  const beschriftung = (m) => {
    const teile = [m.name];
    if (m.register) teile.push(m.register);
    else if (m.sitz && m.typ === 'gesellschaft') teile.push(m.sitz);
    if (m.status === 'ehemalig') teile.push('(ehemalig)');
    return mermaidText(teile.join(' · '));
  };
  const genutzt = new Set();
  for (const b of s.beteiligungen) { genutzt.add(b.von); genutzt.add(b.an); }
  for (const f of s.forderungen ?? []) { genutzt.add(f.glaeubiger); genutzt.add(f.schuldner); }
  for (const id of genutzt) {
    const m = name.get(id);
    if (m) zeilen.push(`  ${knoten(id)}["${beschriftung(m)}"]`);
  }
  /* Kanten bündeln: gleicher Halter → gleiche Gesellschaft, gleicher Status. */
  const kanten = new Map();
  for (const b of s.beteiligungen) {
    const k = `${b.von}|${b.an}|${b.status}`;
    if (!kanten.has(k)) kanten.set(k, []);
    kanten.get(k).push(b);
  }
  for (const liste of kanten.values()) {
    const b0 = liste[0];
    const text = mermaidText(liste.map((b) => b.quote_text).join(' / '));
    const pfeil = b0.status === 'ehemalig' ? '-.->' : '-->';
    zeilen.push(`  ${knoten(b0.von)} ${pfeil}|"${text}"| ${knoten(b0.an)}`);
  }
  for (const f of s.forderungen ?? []) {
    const text = mermaidText(`${f.art ?? 'Forderung'} offen ${euro(f.betrag_eur)}`);
    zeilen.push(`  ${knoten(f.glaeubiger)} -.->|"${text}"| ${knoten(f.schuldner)}`);
  }
  return zeilen.join('\n');
}

/** Tabellenzeilen je Gesellschaft: Gesellschafter mit Quote aus den Beteiligungen. */
export function tabelleAusStruktur(s) {
  const name = new Map();
  for (const m of [...s.mandanten, ...(s.dritte ?? [])]) name.set(m.id, m.name);
  return s.mandanten
    .filter((m) => m.typ === 'gesellschaft')
    .map((m) => ({
      id: m.id,
      name: m.name,
      rechtsform: m.rechtsform ?? null,
      sitz: m.sitz ?? null,
      register: m.register ?? null,
      geschaeftsfuehrer: m.geschaeftsfuehrer ?? null,
      stammkapital_eur: m.stammkapital_eur ?? null,
      status: m.status ?? null,
      gesellschafter: s.beteiligungen
        .filter((b) => b.an === m.id)
        .map((b) => ({ name: name.get(b.von) ?? b.von, quote: b.quote_text, status: b.status })),
      stand: m.stand ?? null,
      quelle: m.quelle ?? null,
      hinweis: m.hinweis ?? null,
    }));
}
