#!/usr/bin/env node
/**
 * Prüft die Aktions-Links der Snow-Detailseiten (public/js/snow-links.json).
 *
 * Je eingetragener URL genau EIN GET mit Weiterleitungen. Bestanden („ok“), wenn
 *   - Status 200 und Antwort HTML oder PDF,
 *   - Ziel keine Suchmaschine, keine App-Store-Seite, keine reine Anmeldeseite,
 *   - Seitentitel oder Text ein Stichwort des Gebiets enthält
 *     (Lawinen: einen Lawinenbegriff; OpenSnowMap-Deeplink: Koordinaten im Link
 *     liegen am Gebiet, weil die Kartenseite selbst keinen Gebietsnamen trägt).
 * „weiterleitung“: bestanden, aber das Ziel liegt auf einer anderen Seite als
 * eingetragen – dann sollte die Datei die Zieladresse übernehmen.
 *
 * Aufruf:  node scripts/snow-links-pruefen.mjs [--datei=pfad] [--nur=id,id] [--bericht=pfad.json]
 * Exit 0 nur, wenn kein Link „fehler“ ist. Höchstens 4 Abrufe gleichzeitig.
 * Monatliche Routine, siehe docs/DESIGN.md („Aktions-Links“).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KACHEL_USER_AGENT } from '../snow-darstellung.mjs';

export const LINK_TYPEN = ['schneebericht', 'pistenplan', 'webcams', 'lawinen', 'betreiber', 'tourismus', 'skiresort', 'bergfex'];
/* Ab 07.12.2026: Liftbetreiber (Titel-Link), Tourismus, Bewertungsportale. Für sie genügt der Gebietsname:
   Die Startseite eines Betreibers nennt Tickets oft nur im Menü, das per Skript nachgeladen wird. */
const NUR_NAME = ['betreiber', 'tourismus', 'skiresort', 'bergfex'];
/** bergfex weist automatische Abrufe mit 403 ab; das wird nicht umgangen, der Link gilt dann als ungeprüft. */
const SPERRT_ABRUFE = /(^|\.)bergfex\.[a-z]+$/;
export const QUELLEN = ['offiziell', 'regional', 'portal'];
// Gleicher Absender wie der Kachel-Proxy (snow-darstellung.mjs), damit Betreiber uns erkennen
export const USER_AGENT = KACHEL_USER_AGENT;

/** Hosts von Suchmaschinen – ein Link dorthin ist nie zulässig, auch nicht als Weiterleitungsziel. */
export const SUCHMASCHINEN = ['google.', 'duckduckgo.', 'bing.com', 'ecosia.', 'yahoo.', 'yandex.', 'baidu.', 'startpage.', 'qwant.', 'search.brave.'];
const APP_STORES = ['apps.apple.com', 'itunes.apple.com', 'play.google.com'];
/** Begriffe, an denen eine Seite als Schneebericht, Pistenplan oder Webcamseite erkennbar ist (zweites Kriterium neben dem Gebietsnamen) */
export const TYP_BEGRIFFE = {
  schneebericht: ['schnee', 'snow', 'neige', 'neve', 'nieve', 'conditions', 'snø', 'sno', 'snie', 'sneh', 'snih', 'lumi', 'kar ', '積雪', '雪', '눈', 'снег'],
  pistenplan: ['map', 'plan', 'karte', 'piste', 'trail', 'carte', 'mappa', 'mapa', 'kort', 'kartta', 'マップ', 'コース', '지도', 'slope', 'skirama', 'harita'],
  webcams: ['webcam', 'cam', 'kamera', 'camera', 'caméra', 'live', 'ライブカメラ', 'roundshot', 'feratel', 'панорам'],
};
const LAWINEN_BEGRIFFE = ['avalan', 'nivolog', 'nivometeo', 'lawine', 'valanga', 'valanghe', 'allau', 'alud', 'snoskred', 'snøskred', 'lavin', 'snjóflóð', 'snjoflod', 'lavina', 'laviny', 'lawin', 'plazov', 'lumivyöry', '雪崩', 'nadare'];

export function istSuchmaschine(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return true; }
  return SUCHMASCHINEN.some((s) => host === s.replace(/\.$/, '') || host.includes(s) || host.startsWith(s));
}

/** Eine eingetragene URL ist zulässig, wenn sie http(s) ist, auf keine Suchmaschine zeigt und keine Suchanfrage trägt. */
export function urlZulaessig(url) {
  if (typeof url !== 'string' || !/^https?:\/\/[^\s"'<>]+$/i.test(url)) return false;
  if (istSuchmaschine(url)) return false;
  const u = new URL(url);
  // Site-Suchen von Portalen („/search?q=…“, „?s=…“) sind ebenfalls Suchergebnisse
  if (/\/(search|suche|recherche)(\/|$)/i.test(u.pathname)) return false;
  if (['q', 's', 'query', 'search', 'suche'].some((p) => u.searchParams.has(p))) return false;
  return true;
}

/** Kleinschreibung ohne Akzente: „Jasná“ → „jasna“, „Sölden“ → „solden“ */
export function normal(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function seitenText(html) {
  const titel = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const meta = [...html.matchAll(/<meta[^>]+content="([^"]{3,400})"/gi)].map((m) => m[1]).join(' ');
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  return normal(`${titel} ${meta} ${text}`);
}

/**
 * Stichwort im Text? Kurze Namen (≤ 4 Zeichen) nur als ganzes Wort; tragen sie Akzente
 * („Åre“), zählt nur die Originalschreibweise – sonst träfe „are“ jede englische Seite.
 */
export function enthaelt(text, wort, roh) {
  const w = normal(wort);
  if (w.length > 4) return text.includes(w);
  const ganz = new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`);
  if (w !== String(wort).toLowerCase()) return roh !== null && roh !== undefined && String(roh).toLowerCase().includes(String(wort).toLowerCase());
  return ganz.test(text);
}

/** Abstand in km (Haversine) – für den OpenSnowMap-Deeplink */
function abstandKm(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Bewertet eine Antwort. Reine Funktion (Tests).
 * antwort = { status, endUrl, typ, text }  (text: HTML bzw. PDF-Bytes als latin1)
 * gebiet  = { stichworte: [...], lat, lon }
 */
export function bewerten(art, eintragUrl, antwort, gebiet) {
  if (!urlZulaessig(eintragUrl)) return { ergebnis: 'fehler', grund: 'keine zulässige URL (Suche oder kein http/https)' };
  if (antwort.fehler) return { ergebnis: 'fehler', grund: antwort.fehler };
  const end = antwort.endUrl || eintragUrl;
  let endHost = '';
  try { endHost = new URL(end).hostname.toLowerCase(); } catch { /* bleibt leer */ }
  if (istSuchmaschine(end)) return { ergebnis: 'fehler', grund: `Weiterleitung auf Suchmaschine ${endHost}` };
  if (APP_STORES.some((h) => endHost === h)) return { ergebnis: 'fehler', grund: 'Weiterleitung auf App-Store' };
  if (antwort.status === 403 && SPERRT_ABRUFE.test(endHost)) return { ergebnis: 'ungeprueft', grund: 'Portal sperrt automatische Abrufe (403)' };
  if (antwort.status !== 200) return { ergebnis: 'fehler', grund: `Status ${antwort.status}` };
  const typ = String(antwort.typ || '').toLowerCase();
  const istPdf = typ.includes('application/pdf');
  if (!istPdf && !typ.includes('text/html') && !typ.includes('application/xhtml')) return { ergebnis: 'fehler', grund: `Inhaltstyp ${typ || 'fehlt'}` };
  if (/\/(login|signin|sign-in|anmelden)(\/|$|\?)/i.test(new URL(end).pathname)) return { ergebnis: 'fehler', grund: 'Anmeldeseite' };

  let passt;
  let wie;
  const opensnowmap = /(^|\.)opensnowmap\.org$/.test(new URL(eintragUrl).hostname);
  if (art === 'pistenplan' && opensnowmap) {
    // Die Kartenseite ist für alle Gebiete gleich; geprüft wird, dass der Link auf die Gebietsmitte zeigt
    const p = new URL(eintragUrl).searchParams;
    const lat = Number(p.get('lat')); const lon = Number(p.get('lon'));
    passt = Number.isFinite(lat) && Number.isFinite(lon) && abstandKm({ lat, lon }, gebiet) <= 15 && /opensnowmap/i.test(antwort.text);
    wie = 'Koordinaten am Gebiet';
  } else {
    // Ein PDF wird nicht entpackt: dort zählen Dateiname und lesbare Metadaten; eine HTML-Seite muss den Namen im Inhalt tragen
    const text = istPdf ? normal(`${decodeURIComponent(end)} ${antwort.text}`) : seitenText(antwort.text);
    const woerter = art === 'lawinen' ? LAWINEN_BEGRIFFE : gebiet.stichworte || [];
    const treffer = woerter.find((w) => enthaelt(text, w, istPdf ? null : antwort.text));
    const typWort = art === 'lawinen' || istPdf || NUR_NAME.includes(art) ? true : TYP_BEGRIFFE[art].find((w) => text.includes(normal(w)));
    passt = !!treffer && !!typWort;
    wie = !treffer ? `keines von ${woerter.slice(0, 4).join('/')}` : !typWort ? `kein ${art}-Begriff` : `„${treffer}“`;
  }
  if (!passt) return { ergebnis: 'fehler', grund: `Inhalt passt nicht (${wie})` };

  // Landet eine Weiterleitung auf einer übergeordneten Seite (Gebietsübersicht statt „/webcams/“) oder geht
  // die Teilregion im #-Pfad verloren, ist der eigentliche Inhalt weg – das zählt als Fehler, nicht als Umzug.
  const teil = (u) => { const x = new URL(u); return { seg: x.pathname.split('/').filter(Boolean), hash: x.hash.replace(/^#\/?/, '').split('/').filter(Boolean) }; };
  const vorher = teil(eintragUrl); const nachher = teil(end);
  const endText = normal(decodeURIComponent(end));
  const letztes = normal(vorher.seg[vorher.seg.length - 1] || '').replace(/\.(html?|aspx|php)$/, '');
  const hochgestuft = nachher.seg.length < vorher.seg.length || vorher.seg.slice(0, -1).map(normal).includes(normal(nachher.seg[nachher.seg.length - 1] || ''));
  const typTeil = (x) => (x.match(/snow-?reports?|webcams?|trail-?maps?|skireport|schneebericht|pistenplan|piste-?map|plan-des-pistes|ski-?map/) || [])[0];
  const typVorher = typTeil(normal(decodeURIComponent(new URL(eintragUrl).pathname)));
  if (typVorher && !typTeil(endText)) return { ergebnis: 'fehler', grund: `Weiterleitung verliert „${typVorher}“ (${end})` };
  if (letztes && hochgestuft && !endText.includes(letztes)) return { ergebnis: 'fehler', grund: `Weiterleitung auf übergeordnete Seite ${end}` };
  const region = normal(vorher.hash[vorher.hash.length - 1] || '');
  if (region && new URL(end).pathname !== new URL(eintragUrl).pathname && !endText.includes(region)) return { ergebnis: 'fehler', grund: `Teilregion #${region} geht verloren (${end})` };

  const ohneEnde = (u) => { const x = new URL(u); return `${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}${x.search}`.toLowerCase(); };
  if (ohneEnde(end) !== ohneEnde(eintragUrl)) return { ergebnis: 'weiterleitung', grund: `→ ${end}`, ziel: end };
  return { ergebnis: 'ok', grund: wie };
}

/** Ein GET mit Weiterleitungen, Zeitlimit 25 s, Text höchstens 1,5 MB. */
export async function abrufen(url, holen = fetch) {
  const steuerung = new AbortController();
  const uhr = setTimeout(() => steuerung.abort(), 25000);
  try {
    const r = await holen(url, {
      redirect: 'follow', signal: steuerung.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5', 'Accept-Language': 'de,en;q=0.8' },
    });
    const typ = r.headers.get('content-type') || '';
    const puffer = Buffer.from(await r.arrayBuffer());
    const text = puffer.subarray(0, 1_500_000).toString(typ.includes('pdf') ? 'latin1' : 'utf8');
    return { status: r.status, endUrl: r.url || url, typ, text };
  } catch (e) {
    return { fehler: e.name === 'AbortError' ? 'Zeitüberschreitung' : `Netzfehler ${e.cause?.code || e.message}` };
  } finally {
    clearTimeout(uhr);
  }
}

/** Führt Aufgaben mit höchstens n gleichzeitig aus. */
async function begrenzt(aufgaben, n) {
  const ergebnis = new Array(aufgaben.length);
  let naechste = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (naechste < aufgaben.length) { const i = naechste++; ergebnis[i] = await aufgaben[i](); }
  }));
  return ergebnis;
}

async function main() {
  const hier = path.dirname(fileURLToPath(import.meta.url));
  const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, ...v]) => [k, v.join('=') || true]));
  const datei = arg.datei || path.join(hier, '..', 'public', 'js', 'snow-links.json');
  const daten = JSON.parse(fs.readFileSync(datei, 'utf8'));
  const nur = arg.nur ? new Set(String(arg.nur).split(',')) : null;
  // Koordinaten aus den Stammdaten des Core (nur lesend) – unabhängige Quelle für die Prüfung der OpenSnowMap-Deeplinks
  const stammPfad = arg.stammdaten || path.join(hier, '..', '..', 'executive-agent', 'src', 'modules', 'snow', 'stammdaten.json');
  const lage = {};
  try { for (const g of JSON.parse(fs.readFileSync(stammPfad, 'utf8')).gebiete) lage[g.id] = { lat: g.lat, lon: g.lon }; } catch { console.log(`Hinweis: Stammdaten nicht lesbar (${stammPfad}) – OpenSnowMap-Links gelten dann als Fehler`); }

  const pruefungen = [];
  for (const [id, g] of Object.entries(daten.gebiete)) {
    if (nur && !nur.has(id)) continue;
    for (const art of LINK_TYPEN) if (g[art]?.url) pruefungen.push({ id, art, url: g[art].url, quelle: g[art].quelle, g: { ...g, ...(lage[id] || { lat: NaN, lon: NaN }) } });
  }
  const ergebnisse = await begrenzt(pruefungen.map((p) => async () => ({ ...p, ...bewerten(p.art, p.url, await abrufen(p.url), p.g) })), 4);

  const zeichen = { ok: 'ok', weiterleitung: 'weiterl.', fehler: 'FEHLER', ungeprueft: 'ungeprüft' };
  const zeilen = new Map();
  for (const e of ergebnisse) (zeilen.get(e.id) || zeilen.set(e.id, {}).get(e.id))[e.art] = zeichen[e.ergebnis];
  const breite = Math.max(8, ...[...zeilen.keys()].map((k) => k.length));
  console.log(['Gebiet'.padEnd(breite), ...LINK_TYPEN.map((t) => t.padEnd(13))].join(' '));
  for (const [id, z] of zeilen) console.log([id.padEnd(breite), ...LINK_TYPEN.map((t) => (z[t] || '–').padEnd(13))].join(' '));
  const probleme = ergebnisse.filter((e) => e.ergebnis !== 'ok');
  if (probleme.length) { console.log('\nAuffällig:'); for (const e of probleme) console.log(`  ${e.id} ${e.art}: ${e.ergebnis} – ${e.grund} (${e.url})`); }
  const zahl = (x) => ergebnisse.filter((e) => e.ergebnis === x).length;
  console.log(`\nGeprüft ${ergebnisse.length} Links: ok ${zahl('ok')}, Weiterleitung ${zahl('weiterleitung')}, ungeprüft ${zahl('ungeprueft')}, Fehler ${zahl('fehler')}`);
  if (arg.bericht) fs.writeFileSync(arg.bericht, JSON.stringify(ergebnisse.map(({ g, ...e }) => e), null, 1));
  process.exit(zahl('fehler') ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
