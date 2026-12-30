import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import multer from 'multer';
import sharp from 'sharp';
import heicConvert from 'heic-convert';
import pg from 'pg';
import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import SunCalc from 'suncalc';
import { kalenderHolen, standLesen, standSchreiben } from './kalender-abruf.mjs';
import { ladeHandbuch } from './handbuch.mjs';
import { pruefeStruktur, mermaidAusStruktur, tabelleAusStruktur } from './pe-struktur.mjs';
import { kalenderLesen as snowKalenderLesen, leitgebieteLesen as snowLeitgebieteLesen, leitgebieteSchreiben as snowLeitgebieteSchreiben,
  skifensterLesen as snowSkifensterLesen, rangverlaufLesen as snowRangverlaufLesen, kachelErlaubt as snowKachelErlaubt,
  kachelDienst as snowKachelDienst, rangwanderung as snowRangwanderung, holenMitFetch as snowHolenMitFetch, kachelStatistik as snowKachelStatistik } from './snow-darstellung.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOME = process.env.HOME || '/root';
// Bind to localhost only — nginx proxies 8443 → here
/* CP1: PORT aus der Umgebung, damit eine zweite Instanz (Worktree, Abnahme)
   parallel laufen kann. Ohne Angabe bleibt es bei 18800 wie bisher. */
const PORT = Number(process.env.PORT) || 18800;
const BIND = '127.0.0.1';

// ── Env ──────────────────────────────────────────────────────────────────────

function readEnvFile() {
  const out = {};
  try {
    const content = fs.readFileSync(
      path.join(HOME, '.config/openclaw/env'), 'utf8'
    );
    for (const line of content.split('\n')) {
      if (line.startsWith('#') || !line.includes('=')) continue;
      const eq = line.indexOf('=');
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim();
      if (k && v) out[k] = v;
    }
  } catch {}
  return out;
}

const ENV = readEnvFile();
const DASHBOARD_TOKEN   = ENV.DASHBOARD_TOKEN   || '';
const ANTHROPIC_API_KEY = ENV.ANTHROPIC_API_KEY  || '';
const M365_TENANT_ID    = ENV.M365_TENANT_ID    || '';
const M365_CLIENT_ID    = ENV.M365_CLIENT_ID    || '';
const M365_CLIENT_SECRET= ENV.M365_CLIENT_SECRET|| '';
const M365_USER         = ENV.M365_USER         || '';
const INBOX_TOKEN       = ENV.INBOX_TOKEN       || '';
/* P2-10: Der n8n-Schluessel bleibt SERVERSEITIG. Er darf nie in eine
   Antwort an den Browser geraten — derselbe Grundsatz wie beim
   CORE_SERVICE_TOKEN. Die Route unten liefert ausschliesslich
   aufbereitete Felder, niemals die Rohantwort von n8n. */
const N8N_API_KEY       = ENV.N8N_API_KEY       || '';

// ── Postgres Pool (Sprint 3 — Instagram drafts) ─────────────────────────────
const dbPool = ENV.POSTGRES_URL
  ? new pg.Pool({ connectionString: ENV.POSTGRES_URL, max: 3 })
  : null;

// ── Paths ─────────────────────────────────────────────────────────────────────

const TRAVEL_DIR  = path.join(HOME, '.openclaw/workspace/artifacts/personal/travel');
/* Letzter erfolgreicher Kalenderabruf (kalender-500): Rückfall, wenn Graph scheitert. */
const KALENDER_STAND_DATEI = path.join(HOME, '.openclaw/workspace/artifacts/personal/calendar/letzter-stand.json');
const HEALTH_LOG  = path.join(HOME, '.openclaw/workspace/artifacts/personal/health/health-log.jsonl');
const DRAFTS_DIR  = path.join(HOME, '.openclaw/workspace/artifacts/mail-drafts');
const DOCS_DIR    = path.join(HOME, '.openclaw/workspace/artifacts/personal/documents');
const DOCS_META   = path.join(DOCS_DIR, 'metadata.json');
/* `reise` kommt vom Reise-Import (scripts/reise-import.ts im Agenten) und
   liegt in DOCS_DIR/reise/. Ohne den Eintrag hier landeten die PDFs in der
   Dokumentenliste unter „Sonstiges". */
const DOCS_CATEGORIES = ['vertraege', 'rechnungen', 'notizen', 'reise', 'sonstiges'];
const FLEET_DIR   = path.join(HOME, '.openclaw/workspace/artifacts/personal/fleet');
const FLEET_FILE  = path.join(FLEET_DIR, 'vehicles.json');
// Links constants removed — Sprint 9: proxied to Core API
const INSTA_DIR   = path.join(HOME, '.openclaw/workspace/artifacts/personal/instagram');
const RAW_DIR     = path.join(INSTA_DIR, 'raw');
const ASSETS_DIR  = path.join(HOME, '.openclaw/workspace/artifacts/personal/assets');
const PROPERTIES_FILE = path.join(ASSETS_DIR, 'properties.json');
const LEASES_FILE = path.join(ASSETS_DIR, 'leases.json');
const COSTS_DIR   = path.join(ASSETS_DIR, 'operating-costs');
const IMAGES_DIR  = path.join(HOME, '.openclaw/workspace/artifacts/personal/images');
const PE_DIR      = path.join(HOME, '.openclaw/workspace/artifacts/personal/private-equity');
const PE_FILE     = path.join(PE_DIR, 'investments.json');

// ── Session Management (Sprint 5.5a-1) ──────────────────────────────────────

const CORE_SERVICE_TOKEN = ENV.CORE_SERVICE_TOKEN || '';
const sessions = new Map(); // sessionId → { id, actor, createdAt }

function createSession() {
  const id = randomUUID();
  const session = { id, actor: 'dashboard:biko', createdAt: new Date().toISOString() };
  sessions.set(id, session);
  return session;
}

function getSession(req) {
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/__Host-DASHBOARD_SESSION=([a-f0-9-]{36})/);
  if (!match) return null;
  return sessions.get(match[1]) || null;
}

// ── Auth middleware ───────────────────────────────────────────────────────────

function auth(req, res, next) {
  if (!DASHBOARD_TOKEN) {
    return res.status(500).json({ error: 'DASHBOARD_TOKEN not configured in ~/.config/openclaw/env' });
  }
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const qtoken = req.query.token || '';
  if (bearer === DASHBOARD_TOKEN || qtoken === DASHBOARD_TOKEN) return next();
  res.status(401).json({ error: 'Unauthorized' });
}

/** Auth + session: creates session cookie if valid auth but no session. */
function requireSession(req, res, next) {
  // First check auth
  if (!DASHBOARD_TOKEN) {
    return res.status(500).json({ error: 'DASHBOARD_TOKEN not configured' });
  }
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const qtoken = req.query.token || '';
  if (bearer !== DASHBOARD_TOKEN && qtoken !== DASHBOARD_TOKEN) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // Check/create session
  let session = getSession(req);
  if (!session) {
    session = createSession();
    res.setHeader('Set-Cookie',
      `__Host-DASHBOARD_SESSION=${session.id}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400`
    );
  }
  req.dashboardSession = session;
  next();
}

// ── Header Stripping (Trust Boundary) ───────────────────────────────────────

function stripUntrustedHeaders(req) {
  delete req.headers['x-actor'];
  delete req.headers['x-dashboard-session-id'];
  delete req.headers['x-internal-secret'];
  delete req.headers['x-approval-bypass'];
  delete req.headers['x-request-id'];
  delete req.headers['x-correlation-id'];
  delete req.headers['x-forwarded-for'];
}

// ── Origin/Referer Check (POST/PATCH/PUT/DELETE) ────────────────────────────

function checkOrigin(req, res, next) {
  const method = req.method.toUpperCase();
  if (!['POST','PATCH','PUT','DELETE'].includes(method)) return next();

  const origin = req.headers.origin || '';
  const referer = req.headers.referer || '';

  // Allow localhost for development
  if (origin === 'https://app.bikobickel.de' || origin.startsWith('http://127.0.0.1') || origin.startsWith('http://localhost')) {
    return next();
  }
  // Fallback: check referer host
  try {
    const refUrl = new URL(referer);
    if (refUrl.hostname === 'app.bikobickel.de' || refUrl.hostname === '127.0.0.1' || refUrl.hostname === 'localhost') {
      return next();
    }
  } catch {}

  // No origin header at all is OK (same-origin requests may omit it)
  if (!origin && !referer) return next();

  res.status(403).json({ error: 'Origin check failed' });
}

// ── CSRF Token Mechanics ────────────────────────────────────────────────────

const csrfRateLimits = new Map(); // sessionId → { count, resetAt }

/** CSRF validation middleware for mutations on /api/assets/* */
function requireCsrf(req, res, next) {
  const method = req.method.toUpperCase();
  if (!['POST','PATCH','PUT','DELETE'].includes(method)) return next();

  const csrfToken = req.headers['x-csrf-token'];
  if (!csrfToken) {
    return res.status(403).json({ error: 'Missing X-CSRF-Token header' });
  }

  const session = req.dashboardSession;
  if (!session) {
    return res.status(403).json({ error: 'No session' });
  }

  if (!dbPool) {
    return res.status(500).json({ error: 'Database not available for CSRF check' });
  }

  dbPool.query(
    'SELECT id FROM csrf_tokens WHERE token = $1 AND session_id = $2 AND expires_at > now()',
    [csrfToken, session.id]
  ).then(result => {
    if (result.rows.length === 0) {
      return res.status(403).json({ error: { code: 'CSRF_INVALID', message: 'Invalid or expired CSRF token' } });
    }
    next();
  }).catch(e => {
    res.status(500).json({ error: 'CSRF validation error: ' + e.message });
  });
}

// ── Core Proxy for /api/assets/* ────────────────────────────────────────────

const CORE_BASE = 'http://127.0.0.1:18789';

async function proxyToCore(req, res) {
  const session = req.dashboardSession;
  if (!session) {
    return res.status(401).json({ error: 'No dashboard session' });
  }
  if (!CORE_SERVICE_TOKEN) {
    return res.status(500).json({ error: 'CORE_SERVICE_TOKEN not configured' });
  }

  const requestId = randomUUID();
  const url = CORE_BASE + req.originalUrl;

  try {
    const headers = {
      'Authorization': `Bearer ${CORE_SERVICE_TOKEN}`,
      'X-Actor': session.actor,
      'X-Dashboard-Session-ID': session.id,
      'X-Request-ID': requestId,
      'Content-Type': 'application/json',
    };

    // Forward mutation-relevant headers from client
    if (req.headers['x-approval-token']) headers['X-Approval-Token'] = req.headers['x-approval-token'];
    if (req.headers['idempotency-key']) headers['Idempotency-Key'] = req.headers['idempotency-key'];
    if (req.headers['x-csrf-token']) headers['X-CSRF-Token'] = req.headers['x-csrf-token'];

    const fetchOpts = {
      method: req.method,
      headers,
      signal: AbortSignal.timeout(30_000),
    };

    // Forward body for mutations
    if (['POST','PATCH','PUT'].includes(req.method.toUpperCase()) && req.body) {
      fetchOpts.body = JSON.stringify(req.body);
    }

    const coreRes = await fetch(url, fetchOpts);
    const contentType = coreRes.headers.get('content-type') || '';
    const body = contentType.includes('json') ? await coreRes.json() : await coreRes.text();

    res.status(coreRes.status);
    if (typeof body === 'string') {
      res.set('Content-Type', 'text/plain').send(body);
    } else {
      res.json(body);
    }
  } catch (e) {
    console.error(`[dashboard] Core proxy error: ${e.message}`);
    res.status(502).json({ error: 'Core service unavailable', detail: e.message });
  }
}

// ── Graph token cache ─────────────────────────────────────────────────────────

const graphCache = { token: '', expiresAt: 0 };

async function getGraphToken() {
  if (graphCache.token && Date.now() < graphCache.expiresAt) return graphCache.token;
  const form = new URLSearchParams({
    client_id:     M365_CLIENT_ID,
    scope:         'https://graph.microsoft.com/.default',
    client_secret: M365_CLIENT_SECRET,
    grant_type:    'client_credentials',
  });
  const res = await fetch(
    `https://login.microsoftonline.com/${M365_TENANT_ID}/oauth2/v2.0/token`,
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(), signal: AbortSignal.timeout(15000) }
  );
  if (!res.ok) throw new Error(`Graph token HTTP ${res.status}`);
  const data = await res.json();
  graphCache.token     = data.access_token;
  graphCache.expiresAt = Date.now() + (data.expires_in - 60) * 1000;
  return graphCache.token;
}

async function graphGet(url) {
  const token = await getGraphToken();
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Graph API HTTP ${res.status}: ${await res.text().catch(() => '')}`);
  return res.json();
}

async function graphRequest(method, url, body) {
  const token = await getGraphToken();
  const opts = {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20000),
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`Graph API HTTP ${res.status}: ${await res.text().catch(() => '')}`);
  if (res.status === 204) return {};
  return res.json();
}

// ── Trip AI enrichment (Claude Haiku) ────────────────────────────────────────

async function enrichTripWithHaiku(name) {
  if (!ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY nicht konfiguriert');

  const prompt =
    `Du hilfst bei der Reiseplanung. Der Nutzer plant eine Reise nach "${name}".\n` +
    `Antworte NUR mit einem JSON-Objekt (kein Markdown, kein Text davor/danach):\n` +
    `{\n` +
    `  "destination": "<Hauptstadt oder bekannteste Stadt des Ziels>",\n` +
    `  "country": "<Land auf Deutsch>",\n` +
    `  "country_code": "<ISO-3166-1-Alpha-2-Ländercode, z.B. JP>",\n` +
    `  "lat": <Breitengrad der Destination als Dezimalzahl, z.B. 35.6895>,\n` +
    `  "lon": <Längengrad der Destination als Dezimalzahl, z.B. 139.6917>,\n` +
    `  "climate": "<eines von: tropical|temperate|cold|desert|mixed>",\n` +
    `  "activities": ["<eines oder mehrere von: business|leisure|outdoor|beach|city>"],\n` +
    `  "currency": "<Währungsname und Symbol, z.B. Japanischer Yen (¥)>",\n` +
    `  "visa_de": "<Visapflicht für deutschen Pass, z.B. 'kein Visum erforderlich (bis 90 Tage)'>",\n` +
    `  "distance_km": <Luftlinie in km von Tuttlingen (48.0641°N, 8.8236°E) als ganze Zahl>,\n` +
    `  "travel_mode": "<Empfohlenes Hauptverkehrsmittel, z.B. Flugzeug, Zug, Auto>",\n` +
    `  "door_to_door_estimate": "<Haustür-zu-Haustür Zeitschätzung ab Tuttlingen, z.B. 'ca. 14-16 Stunden (Flug FRA + Transfers)'>",\n` +
    `  "exchange_rate_eur": "<Wechselkurs: wie viel Landeswährung bekommt man für 1 EUR, z.B. '1 EUR ≈ 160 JPY' oder '1 EUR ≈ 1,08 USD'>"\n` +
    `}`;

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(30000),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Anthropic API ${res.status}: ${err.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.content?.[0]?.text || '';
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('Kein JSON in Haiku-Antwort');

  const p = JSON.parse(jsonMatch[0]);
  return {
    destination:           String(p.destination || name),
    country_code:          String(p.country_code || '').toUpperCase(),
    lat:                   Number(p.lat) || 0,
    lon:                   Number(p.lon) || 0,
    climate:               String(p.climate || 'temperate'),
    activities:            Array.isArray(p.activities) ? p.activities.map(String) : ['leisure'],
    currency:              String(p.currency || ''),
    visa_de:               String(p.visa_de || ''),
    distance_km:           Number(p.distance_km) || 0,
    travel_mode:           String(p.travel_mode || ''),
    door_to_door_estimate: String(p.door_to_door_estimate || ''),
    exchange_rate_eur:     String(p.exchange_rate_eur || ''),
  };
}

async function fetchWeatherForecast(lat, lon) {
  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${lat}&longitude=${lon}` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum` +
    `&timezone=auto&forecast_days=7`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) return [];
  const data = await res.json();
  const d = data?.daily;
  if (!d?.time?.length) return [];
  return d.time.map((date, i) => ({
    date,
    tmax: Math.round(d.temperature_2m_max[i] ?? 0),
    tmin: Math.round(d.temperature_2m_min[i] ?? 0),
    precip: Math.round((d.precipitation_sum[i] ?? 0) * 10) / 10,
  }));
}

// ── Express app ───────────────────────────────────────────────────────────────

const app = express();

// Apply header stripping globally before any routes
app.use((req, res, next) => {
  stripUntrustedHeaders(req);
  next();
});

// Apply origin check globally
app.use(checkOrigin);

app.use(express.json());

// CSP header
app.use((req, res, next) => {
  /* E2 (07.10.2026): `blob:` war in img-src nicht erlaubt. Der Foto-Upload legt
     die gewaehlte Datei mit URL.createObjectURL() in ein <img>, um sie vor dem
     Hochladen zu verkleinern — der Browser blockierte das Laden still, das
     <img> feuerte onerror, und der Upload brach mit „Bild konnte nicht geladen
     werden" ab. Reproduziert am Desktop (Chrome) und am iPhone.
     `blob:` ist eine seitenlokale Quelle (nur dieses Dokument kann die URL
     erzeugen); die Erlaubnis oeffnet keinen fremden Ursprung. */
  /* CP1 (05.11.2026): `font-src 'self'` ausdruecklich — die Schrift Manrope
     liegt lokal unter public/vendor/fonts. Ohne default-src waere sie zwar
     nicht gesperrt, die Zeile haelt aber fest, dass Schriften nur vom eigenen
     Server kommen. Keine Lockerung: kein fremder Host, kein unsafe-eval. */
  res.setHeader('Content-Security-Policy', "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'");
  next();
});

/* Trading-Pause (Owner-Entscheidung 29.11.2026): Schalter TRADING_PAUSIERT in
   ~/.config/openclaw/env (gleicher Schalter wie im Gateway). Pause, kein Rückbau:
   der Reiter wird nur ausgeblendet, Code und Daten bleiben. */
const TRADING_PAUSE_TEXT = 'pausiert (Owner-Entscheidung 29.11.2026)';
/* Die Dashboard-Unit hat kein EnvironmentFile: der Schalter kommt aus readEnvFile() (ENV), process.env nur ersatzweise (Review 29.11.). */
const tradingPausiert = () => /^["']?(1|true|ja|yes)["']?$/i.test(String(ENV.TRADING_PAUSIERT ?? process.env.TRADING_PAUSIERT ?? '').trim());

/* Schalter für die Oberfläche, vor dem statischen Ausliefern: index.html lädt die
   Datei synchron vor DASHBOARD_TABS. Enthält nur Ja/Nein-Werte, nichts Vertrauliches. */
app.get('/js/flags.js', (_req, res) => {
  res.type('application/javascript').set('Cache-Control', 'no-store')
    .send(`window.DASHBOARD_FLAGS = ${JSON.stringify({ tradingPausiert: tradingPausiert() })};\n`);
});

/* Tab-Symbol (08.12.2026): Chrome fragt ohne Rücksicht auf die link-Tags auch
   /dashboard/favicon.ico ab (nginx schneidet /dashboard ab → hier /favicon.ico).
   Die Datei liegt mit den übrigen App-Symbolen unter public/img/icon/. */
app.get('/favicon.ico', (_req, res) => {
  res.type('image/x-icon').set('Cache-Control', 'public, max-age=86400')
    .sendFile(path.join(__dirname, 'public', 'img', 'icon', 'favicon.ico'));
});

// Serve frontend
app.use(express.static(path.join(__dirname, 'public')));

// ── CSRF Token Refresh Endpoint ─────────────────────────────────────────────

app.get('/api/csrf-refresh', requireSession, (req, res) => {
  const session = req.dashboardSession;

  // Rate limit: 60/min per session
  const now = Date.now();
  let limit = csrfRateLimits.get(session.id);
  if (!limit || now > limit.resetAt) {
    limit = { count: 0, resetAt: now + 60_000 };
    csrfRateLimits.set(session.id, limit);
  }
  if (limit.count >= 60) {
    return res.status(429).json({ error: 'CSRF refresh rate limit exceeded' });
  }
  limit.count++;

  const token = randomUUID();
  const expiresAt = new Date(now + 3600_000); // 1 hour

  // Store in DB
  if (dbPool) {
    dbPool.query(
      'INSERT INTO csrf_tokens (token, session_id, expires_at) VALUES ($1, $2, $3)',
      [token, session.id, expiresAt.toISOString()]
    ).catch(e => console.error('[dashboard] CSRF insert error:', e.message));
  }

  // Set CSRF cookie (NOT HttpOnly — JS needs to read it)
  res.setHeader('Set-Cookie', [
    `__Host-CSRF=${token}; Secure; SameSite=Strict; Path=/; Max-Age=3600`,
  ]);

  res.json({ token, expires_at: expiresAt.toISOString() });
});

// ── API: Status ─────────────────────────────────────────────────────────────

app.get('/api/status', async (_req, res) => {
  const check = async (port) => {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3000) });
      return r.ok || r.status < 500;
    } catch { return false; }
  };
  const [gateway, trading] = await Promise.all([check(18789), check(18793)]);
  res.json({
    status: gateway ? 'ok' : 'degraded',
    services: { gateway, dashboard: true, trading: tradingPausiert() ? 'pausiert' : trading },
    timestamp: new Date().toISOString()
  });
});

// ── Service Health / Ready / Version (no auth, root paths) ──────────────────

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'executive-dashboard', uptime: process.uptime() });
});

app.get('/ready', async (_req, res) => {
  const check = async (port) => {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
      return r.ok;
    } catch { return false; }
  };
  const [gateway, trading] = await Promise.all([check(18789), check(18793)]);
  res.json({
    ok: true,
    service: 'executive-dashboard',
    dependencies: { gateway, trading: tradingPausiert() ? 'pausiert' : trading },
  });
});

app.get('/version', (_req, res) => {
  res.json({ service: 'executive-dashboard', version: '1.0.0', node: process.version, uptime: process.uptime() });
});

// ── API: Images ──────────────────────────────────────────────────────────────
/* ── Bildformate für Uploads (07.10.2026) ───────────────────────────────────

   ERLAUBT: PNG, JPEG, HEIC/HEIF. Eine Stelle für alle Bild-Uploads, damit das
   `accept`-Attribut im Browser und die Prüfung im Server nicht auseinanderlaufen.

   WARUM MAGIC BYTES UND NICHT MIME ODER ENDUNG: Beides kommt vom Browser und ist
   frei wählbar. Mobile Safari schickt für HEIC-Aufnahmen je nach iOS-Fassung
   `image/heic`, `image/heif` oder einen leeren MIME-Typ; eine MIME-Weiche würde
   genau den Fall verfehlen, der funktionieren soll. Die ersten Bytes der Datei
   lügen nicht.

   WARUM HEIC SERVERSEITIG NACH JPEG: Kein Browser zeigt HEIC an. Die Datei wird
   deshalb beim Upload umgewandelt und als JPEG abgelegt — die Anzeige bekommt
   JPEG wie bisher.

   WARUM heic-convert UND NICHT sharp: sharps mitgeliefertes libvips bringt
   libheif mit, aber OHNE HEVC-Decoder. Nachgemessen mit einer echten
   HEVC-HEIF-Datei: `sharp(...).metadata()` liest Format, Maße und
   `compression: 'hevc'`, die Dekodierung bricht dann mit „Support for this
   compression format has not been built in" ab. Das System-libvips (8.15.1 mit
   libheif-plugin-libde265) kann es, sharps gebündeltes nicht. heic-convert
   bringt den Decoder als WebAssembly mit — kein Systempaket, kein Nachbau von
   sharp. Messung: 1200x1600-HEIC in 124 ms. */

const BILD_FORMATE = ['png', 'jpeg', 'heic'];

/* HEIF-Markenkennungen, die ein Standbild bezeichnen. `avif`/`avis` stehen
   bewusst nicht darin — AVIF ist nicht beauftragt und kommt nicht vom iPhone. */
const HEIF_MARKEN = new Set([
  'heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1',
]);

/** Alle Markenkennungen aus der ftyp-Box lesen (Hauptmarke plus verträgliche). */
function ftypMarken(buf) {
  if (buf.length < 12 || buf.toString('latin1', 4, 8) !== 'ftyp') return [];
  const boxLaenge = Math.min(buf.readUInt32BE(0), buf.length);
  const marken = [buf.toString('latin1', 8, 12)];
  for (let i = 16; i + 4 <= boxLaenge; i += 4) {
    marken.push(buf.toString('latin1', i, i + 4));
  }
  return marken;
}

/**
 * Bildformat an den ersten Bytes erkennen. Liefert 'png', 'jpeg', 'heic'
 * oder null, wenn es keines der drei erlaubten Formate ist.
 */
function bildFormatErkennen(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG'
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return 'png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  const marken = ftypMarken(buf);
  if (marken.length && !marken[0].startsWith('avi') && marken.some(m => HEIF_MARKEN.has(m))) {
    return 'heic';
  }
  return null;
}

/**
 * Puffer in eine Form bringen, die sharp lesen kann.
 * HEIC/HEIF wird nach JPEG umgewandelt, PNG und JPEG bleiben unberührt.
 * Wirft mit verständlichem Text, wenn das Format nicht erlaubt ist.
 */
async function bildPufferFuerSharp(buf) {
  const format = bildFormatErkennen(buf);
  if (!format) {
    throw new Error('Nur PNG, JPG und HEIC werden angenommen. Die Datei ist keines davon.');
  }
  if (format !== 'heic') return { format, buf };
  try {
    const jpeg = await heicConvert({ buffer: buf, format: 'JPEG', quality: 0.92 });
    return { format, buf: Buffer.from(jpeg) };
  } catch (e) {
    throw new Error(`HEIC konnte nicht umgewandelt werden: ${e.message}`);
  }
}


const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// Serve images (token required via query param)
app.get('/api/images/:filename', auth, (req, res) => {
  const filename = req.params.filename.replace(/[^a-zA-Z0-9._\-]/g, '');
  const fp = path.join(IMAGES_DIR, filename);
  if (!fs.existsSync(fp)) {
    // Return 1x1 transparent PNG instead of 404 — no console errors in frontend
    const PIXEL = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIABQABNjN9GQAAAABJRU5ErkJggg==',
      'base64'
    );
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-cache');
    return res.status(200).send(PIXEL);
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(fp);
});

/* Upload + Verkleinerung.
   Angenommen werden PNG, JPG und HEIC — geprüft an den ersten Bytes, nicht am
   gemeldeten MIME-Typ oder an der Endung. HEIC wird vor der Verkleinerung nach
   JPEG umgewandelt. Größenlimit (20 MB) und Zielmaß (800x800, JPEG q82)
   unverändert; abgelegt wird wie bisher immer als .jpg. */
app.post('/api/upload/image', auth, imageUpload.single('image'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No image file provided' });
    const entityType = String(req.body.entityType || '').replace(/[^a-z]/g, '');
    const entityId = String(req.body.entityId || '').replace(/[^a-zA-Z0-9._\-]/g, '');
    if (!entityType || !entityId) return res.status(400).json({ error: 'entityType and entityId required' });

    let quelle;
    let format;
    try {
      ({ buf: quelle, format } = await bildPufferFuerSharp(req.file.buffer));
    } catch (e) {
      // Ein nicht erlaubtes oder unlesbares Bild ist ein Eingabefehler, kein Serverfehler.
      return res.status(415).json({ error: e.message });
    }

    fs.mkdirSync(IMAGES_DIR, { recursive: true });
    const filename = `${entityType}-${entityId}.jpg`;
    const outPath = path.join(IMAGES_DIR, filename);

    await sharp(quelle)
      .rotate()
      .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toFile(outPath);

    res.json({ imagePath: `/api/images/${filename}`, format });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Delete image
app.delete('/api/images/:filename', auth, (req, res) => {
  const filename = req.params.filename.replace(/[^a-zA-Z0-9._\-]/g, '');
  const fp = path.join(IMAGES_DIR, filename);
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
  res.json({ ok: true });
});

// ── Datenstand dateibasierter Caches (P1-1) ─────────────────────────────────
//
// Die Instagram-Caches tragen ihren eigenen Zeitstempel (`fetched_at` bzw.
// `analysis_timestamp`). Fehlt er, ist die Dateizeit die naechstbeste belegbare
// Angabe. Das Frontend soll das Alter nicht raten muessen, deshalb liefert der
// Server beides getrennt aus: `datenstand` (gueltiger Zeitpunkt, ISO) und
// `datenstand_quelle` ('inhalt' | 'dateizeit').
function datenstandFelder(datei, inhaltsZeitstempel) {
  if (inhaltsZeitstempel !== undefined && inhaltsZeitstempel !== null && inhaltsZeitstempel !== '') {
    const ms = typeof inhaltsZeitstempel === 'number'
      ? (inhaltsZeitstempel > 1e11 ? inhaltsZeitstempel : inhaltsZeitstempel * 1000)
      : new Date(inhaltsZeitstempel).getTime();
    if (Number.isFinite(ms)) {
      return { datenstand: new Date(ms).toISOString(), datenstand_quelle: 'inhalt' };
    }
  }
  try {
    if (datei) {
      return { datenstand: fs.statSync(datei).mtime.toISOString(), datenstand_quelle: 'dateizeit' };
    }
  } catch { /* Dateizeit nicht lesbar */ }
  return { datenstand: null, datenstand_quelle: null };
}

// ── API: Instagram Media Cache ────────────────────────────────────────────────

app.get('/api/instagram/media', auth, (req, res) => {
  try {
    const file = path.join(INSTA_DIR, 'media-cache.json');
    if (!fs.existsSync(file)) return res.json({ items: [], datenstand: null, quelle: 'media-cache.json' });
    const cache = JSON.parse(fs.readFileSync(file, 'utf8'));
    res.json({ ...cache, ...datenstandFelder(file, cache.fetched_at), quelle: 'media-cache.json' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Instagram Media Proxy ───────────────────────────────────────────────

/* E5 (10.10.2026) — abgelaufene Vorschaubilder nicht mehr beim CDN anfragen.

   BEFUND Ist-Stand-Diagnose: Der Instagram-Bereich erzeugte zwoelf Antworten
   mit 403 auf `/api/instagram/media-proxy`.

   URSACHE: Nicht der Proxy. Die Adressen stammen aus
   `artifacts/personal/instagram/media-cache.json` (Stand 11.05.2026) und sind
   signierte CDN-Adressen mit Ablauffeld `oe=` — nachgerechnet: abgelaufen am
   16.05.2026. Das CDN antwortet seither mit 403, der Proxy reicht diesen
   Status unveraendert durch. Behoben ist das erst, wenn der Medien-Cache neu
   geholt wird; dieser Abruf liegt in `src/modules/instagram/**` (HDCC) und
   damit ausserhalb dieses Auftrags.

   JETZT: Eine erkennbar abgelaufene Signatur wird gar nicht erst ans CDN
   geschickt. Der Proxy antwortet mit 410 und einer klaren Begruendung, statt
   zehn Sekunden auf eine Absage zu warten. Die Oberflaeche fragt solche
   Adressen ohnehin nicht mehr an (siehe `instaVorschauAbgelaufen`); 410
   bleibt die ehrliche Antwort fuer jeden anderen Aufrufer. */
function cdnSignaturAbgelaufen(parsed) {
  const oe = parsed.searchParams.get('oe');
  if (!oe || !/^[0-9A-Fa-f]{1,12}$/.test(oe)) return false;
  const ablaufSek = parseInt(oe, 16);
  if (!Number.isFinite(ablaufSek) || ablaufSek <= 0) return false;
  return ablaufSek * 1000 < Date.now();
}

app.get('/api/instagram/media-proxy', auth, async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: 'Missing url parameter' });
  // Only allow Instagram CDN domains
  let parsed;
  try { parsed = new URL(url); } catch { return res.status(400).json({ error: 'Invalid URL' }); }
  if (!parsed.hostname.match(/\.(cdninstagram\.com|fbcdn\.net)$/)) {
    return res.status(403).json({ error: 'Only Instagram CDN URLs allowed' });
  }
  if (cdnSignaturAbgelaufen(parsed)) {
    return res.status(410).json({
      error: 'Vorschaubild abgelaufen',
      hinweis: 'Die Signatur der CDN-Adresse ist abgelaufen. Der Medien-Cache muss neu geholt werden.',
    });
  }
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!upstream.ok) return res.status(upstream.status).end();
    const ct = upstream.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch (e) {
    res.status(502).json({ error: 'Upstream fetch failed' });
  }
});

// ── API: Instagram Insights ──────────────────────────────────────────────────

app.get('/api/instagram/insights', auth, (req, res) => {
  try {
    const file = path.join(INSTA_DIR, 'insights-cache.json');
    if (!fs.existsSync(file)) return res.json({ datenstand: null, quelle: 'insights-cache.json' });
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    res.json({ ...data, ...datenstandFelder(file, data.fetched_at), quelle: 'insights-cache.json' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Instagram Forensics ────────────────────────────────────────────────

app.get('/api/instagram/forensics', auth, (req, res) => {
  try {
    // Find latest spike-forensic-v2 file
    let forensic = null;
    let forensicDatei = null;
    const forensicFiles = fs.readdirSync(INSTA_DIR)
      .filter(f => f.startsWith('spike-forensic-v2-') && f.endsWith('.json'))
      .sort();
    if (forensicFiles.length) {
      forensicDatei = path.join(INSTA_DIR, forensicFiles[forensicFiles.length - 1]);
      forensic = JSON.parse(fs.readFileSync(forensicDatei, 'utf8'));
    }

    // Find latest demographics snapshot
    let demographics = null;
    const demoDir = path.join(INSTA_DIR, 'demographics-snapshots');
    if (fs.existsSync(demoDir)) {
      const demoFiles = fs.readdirSync(demoDir)
        .filter(f => f.startsWith('snapshot-') && f.endsWith('.json'))
        .sort();
      if (demoFiles.length) {
        demographics = JSON.parse(fs.readFileSync(path.join(demoDir, demoFiles[demoFiles.length - 1]), 'utf8'));
      }
    }

    res.json({
      forensic,
      demographics,
      ...datenstandFelder(forensicDatei, forensic?.analysis_timestamp),
      quelle: forensicDatei ? path.basename(forensicDatei) : null,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Instagram Drafts ────────────────────────────────────────────────────

const INSTA_DRAFTS_DIR = path.join(INSTA_DIR, 'drafts');

/** Convert a Postgres row to the draft JSON shape the frontend expects. */
function rowToDraft(row) {
  return {
    id: row.id,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
    status: row.status,
    caption: row.caption || '',
    hashtags: row.hashtags || [],
    media_type: row.media_type || 'image',
    media_files: typeof row.media_files === 'string' ? JSON.parse(row.media_files) : (row.media_files || []),
    mediaPath: row.media_path || undefined,
    vision_analysis: row.vision_analysis || undefined,
    source_session_id: row.source_session_id || undefined,
    approved_at: row.approved_at ? new Date(row.approved_at).toISOString() : undefined,
    approved_by: row.approved_by || undefined,
    published_at: row.published_at ? new Date(row.published_at).toISOString() : undefined,
    meta_post_id: row.meta_post_id || undefined,
    instagram_post_id: row.meta_post_id || undefined,
    failed_at: row.failed_at ? new Date(row.failed_at).toISOString() : undefined,
    failure_reason: row.failure_reason || undefined,
  };
}

app.get('/api/instagram/drafts', auth, async (req, res) => {
  try {
    if (dbPool) {
      const { rows } = await dbPool.query(
        'SELECT * FROM insta_drafts WHERE status != $1 ORDER BY created_at DESC',
        ['archived']
      );
      return res.json(rows.map(rowToDraft));
    }
    // Fallback: file-based
    if (!fs.existsSync(INSTA_DRAFTS_DIR)) return res.json([]);
    const files = fs.readdirSync(INSTA_DRAFTS_DIR).filter(f => f.endsWith('.json'));
    const drafts = [];
    for (const f of files) {
      try {
        const d = JSON.parse(fs.readFileSync(path.join(INSTA_DRAFTS_DIR, f), 'utf8'));
        if (d?.id && d?.status) drafts.push(d);
      } catch { /* skip broken file */ }
    }
    drafts.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    res.json(drafts);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Update Instagram draft
app.put('/api/instagram/drafts/:id', auth, async (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    if (!id) return res.status(400).json({ error: 'Invalid draft id' });

    if (dbPool) {
      // Validate status if provided
      const validStatuses = ['draft', 'review', 'approved', 'published', 'archived'];
      if (req.body.status && !validStatuses.includes(req.body.status)) {
        return res.status(400).json({ error: `Invalid status. Allowed: ${validStatuses.join(', ')}` });
      }
      const { rows } = await dbPool.query('SELECT * FROM insta_drafts WHERE id = $1', [id]);
      if (!rows.length) return res.status(404).json({ error: 'Draft not found' });
      const draft = rows[0];
      const allowed = ['caption', 'hashtags', 'status'];
      for (const key of allowed) {
        if (req.body[key] !== undefined) draft[key] = req.body[key];
      }
      await dbPool.query(
        'UPDATE insta_drafts SET caption=$2, hashtags=$3, status=$4 WHERE id=$1',
        [id, draft.caption, draft.hashtags, draft.status]
      );
      const { rows: updated } = await dbPool.query('SELECT * FROM insta_drafts WHERE id = $1', [id]);
      return res.json(rowToDraft(updated[0]));
    }

    // Fallback: file-based
    const filePath = path.join(INSTA_DRAFTS_DIR, `${id}.json`);
    if (!filePath.startsWith(INSTA_DRAFTS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Draft not found' });
    const draft = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const allowed = ['caption', 'hashtags', 'status'];
    for (const key of allowed) {
      if (req.body[key] !== undefined) draft[key] = req.body[key];
    }
    draft.updatedAt = new Date().toISOString();
    fs.writeFileSync(filePath, JSON.stringify(draft, null, 2));
    res.json(draft);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Delete Instagram draft (soft-delete: DB → archived, file → .trash)
app.delete('/api/instagram/drafts/:id', auth, async (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    if (!id) return res.status(400).json({ error: 'Invalid draft id' });

    if (dbPool) {
      const { rowCount } = await dbPool.query(
        "UPDATE insta_drafts SET status='archived' WHERE id=$1 AND status != 'archived'",
        [id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Draft not found or already archived' });
      return res.json({ ok: true });
    }

    // Fallback: file-based
    const filePath = path.join(INSTA_DRAFTS_DIR, `${id}.json`);
    if (!filePath.startsWith(INSTA_DRAFTS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Draft not found' });
    const trashDir = path.join(INSTA_DRAFTS_DIR, '.trash');
    if (!fs.existsSync(trashDir)) fs.mkdirSync(trashDir, { recursive: true });
    const bakName = `${id}.json.${Date.now()}.bak`;
    fs.renameSync(filePath, path.join(trashDir, bakName));
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// List media files for a draft
app.get('/api/instagram/drafts/:id/media', auth, (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    if (!id) return res.status(400).json({ error: 'Invalid draft id' });
    const filePath = path.join(INSTA_DRAFTS_DIR, `${id}.json`);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Draft not found' });
    const draft = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const files = [];

    // Check mediaPath field
    if (draft.mediaPath) {
      const mp = draft.mediaPath;
      if (fs.existsSync(mp)) {
        const stat = fs.statSync(mp);
        if (stat.isDirectory()) {
          for (const name of fs.readdirSync(mp)) {
            const fp = path.join(mp, name);
            try {
              const s = fs.statSync(fp);
              if (s.isFile()) files.push({ name, path: fp, type: detectMediaType(name) || 'document', size: s.size });
            } catch {}
          }
        } else {
          files.push({ name: path.basename(mp), path: mp, type: detectMediaType(mp) || 'document', size: stat.size });
        }
      }
    }

    // Fallback: check submission reference in notes
    if (!files.length && draft.notes) {
      const subMatch = draft.notes.match(/sub-[a-z0-9\-]+/i);
      if (subMatch) {
        const subDir = path.join(INSTA_DIR, 'submissions', subMatch[0]);
        if (fs.existsSync(subDir)) {
          for (const name of fs.readdirSync(subDir)) {
            const fp = path.join(subDir, name);
            try {
              const s = fs.statSync(fp);
              if (s.isFile() && detectMediaType(name)) files.push({ name, path: fp, type: detectMediaType(name), size: s.size });
            } catch {}
          }
        }
      }
    }

    res.json(files);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Download a draft media file
app.get('/api/instagram/drafts/:id/download/:filename', auth, (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    const filename = req.params.filename.replace(/[^a-zA-Z0-9._\-]/g, '');
    if (!id || !filename) return res.status(400).json({ error: 'Invalid parameters' });
    const filePath = path.join(INSTA_DRAFTS_DIR, `${id}.json`);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Draft not found' });
    const draft = JSON.parse(fs.readFileSync(filePath, 'utf8'));

    let targetFile = null;
    if (draft.mediaPath) {
      const mp = draft.mediaPath;
      if (fs.existsSync(mp)) {
        const stat = fs.statSync(mp);
        if (stat.isDirectory()) {
          const candidate = path.join(mp, filename);
          if (candidate.startsWith(mp) && fs.existsSync(candidate)) targetFile = candidate;
        } else if (path.basename(mp) === filename) {
          targetFile = mp;
        }
      }
    }

    if (!targetFile) return res.status(404).json({ error: 'File not found' });
    res.download(targetFile, filename);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Raw Session Helpers ──────────────────────────────────────────────────────

function loadRawSession(id) {
  try { return JSON.parse(fs.readFileSync(path.join(RAW_DIR, id, 'session.json'), 'utf-8')); }
  catch { return null; }
}

function saveRawSession(session) {
  fs.writeFileSync(path.join(RAW_DIR, session.id, 'session.json'), JSON.stringify(session, null, 2));
}

function listRawSessions() {
  if (!fs.existsSync(RAW_DIR)) return [];
  return fs.readdirSync(RAW_DIR)
    .map(name => loadRawSession(name))
    .filter(s => s !== null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function generateRawSessionId(context) {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  let base = 'raw';
  if (context) {
    const slug = context.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 12);
    if (slug) base = `raw-${slug}`;
  }
  const candidate = `${base}-${dd}${mm}`;
  if (!fs.existsSync(path.join(RAW_DIR, candidate))) return candidate;
  for (let i = 2; i <= 20; i++) {
    const alt = `${candidate}-${i}`;
    if (!fs.existsSync(path.join(RAW_DIR, alt))) return alt;
  }
  return `${candidate}-${Date.now().toString(36).slice(-4)}`;
}

function detectMediaType(filename) {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(ext)) return 'video';
  if (['pdf', 'doc', 'docx', 'txt', 'zip'].includes(ext)) return 'document';
  return null;
}

// ── API: Raw Sessions ────────────────────────────────────────────────────────

// List raw sessions — mit Suche, Filter und Begrenzung (P2-7)
//
// Vorher lieferte diese Route ALLE Sessions (derzeit 907) und das Frontend
// renderte jede davon als Karte. Das ist weder bedienbar noch schnell.
// Jetzt sind Suche, Medientyp-, Status- und Mengenbegrenzung Aufgabe des
// Servers; die Antwort nennt zusätzlich die Gesamt- und die Trefferzahl,
// damit die Oberfläche "25 von 907" sagen kann statt stillschweigend zu kürzen.
//
// Rein lesend. Kein Scan, keine Generierung, keine Veröffentlichung.
const RAW_LIMIT_STANDARD = 25;
const RAW_LIMIT_MAX = 200;

app.get('/api/instagram/raw', auth, (req, res) => {
  try {
    const suche = String(req.query.q || '').trim().toLowerCase();
    const typFilter = String(req.query.type || '').trim();
    const statusFilter = String(req.query.status || '').trim();
    const limit = Math.min(RAW_LIMIT_MAX,
      Math.max(1, Number.parseInt(req.query.limit, 10) || RAW_LIMIT_STANDARD));
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);

    const alle = listRawSessions().map(s => {
      const origDir = path.join(RAW_DIR, s.id, 'original');
      let dateien = [];
      try {
        dateien = fs.readdirSync(origDir).map(name => ({ name, type: detectMediaType(name) }));
      } catch {}
      const medien = dateien.filter(f => f.type === 'image' || f.type === 'video');
      /* Erstes Bild der Session — Grundlage des Vorschaubilds im Frontend.
         Videos haben keins: dafür bräuchte es ffmpeg, und das Paket ändert
         die Rohdaten nicht. */
      const vorschau = dateien.find(f => f.type === 'image');
      return {
        ...s,
        fileCount: dateien.length,
        mediaCount: medien.length,
        bildAnzahl: dateien.filter(f => f.type === 'image').length,
        videoAnzahl: dateien.filter(f => f.type === 'video').length,
        vorschauDatei: vorschau ? vorschau.name : null,
        /* Dateinamen bleiben in der Antwort — die Suche im Browser soll ohne
           zweiten Abruf dieselben Treffer erklären können. */
        files: dateien.map(f => ({ name: f.name, type: f.type || 'document' })),
      };
    });

    const passt = (s) => {
      if (statusFilter && s.status !== statusFilter) return false;
      if (typFilter === 'image' && !s.bildAnzahl) return false;
      if (typFilter === 'video' && !s.videoAnzahl) return false;
      if (typFilter === 'leer' && s.fileCount) return false;
      if (suche) {
        const heu = [s.id, ...(s.files || []).map(f => f.name)].join(' ').toLowerCase();
        if (!heu.includes(suche)) return false;
      }
      return true;
    };

    const gefiltert = alle.filter(passt);
    res.json({
      gesamt: alle.length,
      treffer: gefiltert.length,
      limit,
      offset,
      sessions: gefiltert.slice(offset, offset + limit),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Vorschaubild einer Rohmaterial-Datei (P2-7)
//
// Wird bei jedem Abruf aus dem Original gerechnet und NICHT zwischengespeichert:
// ein abgelegtes Vorschaubild wäre eine Änderung der Rohmaterialdateien, und
// genau die schließt das Paket aus. Dafür darf der Browser es 10 Minuten halten.
app.get('/api/instagram/raw/:id/thumb/:filename', auth, async (req, res) => {
  try {
    const id = String(req.params.id).replace(/[^a-z0-9\-_]/gi, '');
    const filename = String(req.params.filename).replace(/[^a-zA-Z0-9._\-]/g, '');
    if (!id || !filename) return res.status(400).json({ error: 'Ungültige Parameter' });
    if (detectMediaType(filename) !== 'image') {
      return res.status(415).json({ error: 'Nur Bilddateien haben ein Vorschaubild' });
    }
    const basis = path.resolve(RAW_DIR, id, 'original');
    const datei = path.resolve(basis, filename);
    if (!datei.startsWith(basis + path.sep)) {
      return res.status(400).json({ error: 'Pfad außerhalb des Sessionverzeichnisses' });
    }
    if (!fs.existsSync(datei)) return res.status(404).json({ error: 'Datei nicht vorhanden' });

    let bild;
    try {
      /* HEIC-Rohmaterial (iPhone) kann sharp nicht dekodieren — der Puffer läuft
         deshalb über dieselbe Weiche wie der Bild-Upload. Maß und Güte des
         Vorschaubilds bleiben unverändert. */
      const roh = fs.readFileSync(datei);
      const { buf: quelle } = await bildPufferFuerSharp(roh);
      bild = await sharp(quelle).rotate().resize(200, 200, { fit: 'cover' })
        .jpeg({ quality: 70 }).toBuffer();
    } catch (e) {
      /* Nicht jede .jpg-Datei im Bestand ist ein gültiges Bild — es liegen
         Platzhalter von wenigen hundert Byte darin. Das ist kein Serverfehler,
         sondern eine Eigenschaft der Datei; das Frontend zeigt dann das
         Typsymbol statt eines Vorschaubilds. */
      return res.status(422).json({ error: 'Datei ist kein lesbares Bild', detail: e.message });
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.send(bild);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Session detail with file list
app.get('/api/instagram/raw/:id', auth, (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    const session = loadRawSession(id);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    const origDir = path.join(RAW_DIR, id, 'original');
    let files = [];
    try {
      files = fs.readdirSync(origDir).map(name => {
        const stat = fs.statSync(path.join(origDir, name));
        return { name, size: stat.size, type: detectMediaType(name) || 'document', mtime: stat.mtime.toISOString() };
      });
    } catch {}
    res.json({ session, files });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Create new raw session
app.post('/api/instagram/raw', auth, (req, res) => {
  try {
    const { id: customId, context } = req.body || {};
    const id = customId ? String(customId).replace(/[^a-z0-9\-]/g, '').slice(0, 30) : generateRawSessionId(context);
    const dir = path.join(RAW_DIR, id);
    if (fs.existsSync(dir)) return res.status(409).json({ error: 'Session already exists' });
    fs.mkdirSync(path.join(dir, 'original'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'processed'), { recursive: true });
    const session = { id, created_at: new Date().toISOString(), mode: 'upload', status: 'active', files: [] };
    fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(session, null, 2));
    res.status(201).json({ session });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Delete raw session
app.delete('/api/instagram/raw/:id', auth, (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    const dir = path.join(RAW_DIR, id);
    if (!fs.existsSync(dir)) return res.status(404).json({ error: 'Session not found' });
    fs.rmSync(dir, { recursive: true, force: true });
    res.json({ deleted: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Upload file to raw session — proxied to Core inbox endpoint (E2c)
const rawUploadMem = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

app.post('/api/instagram/raw/:id/upload', auth, rawUploadMem.single('file'), async (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    const session = loadRawSession(id);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    if (!INBOX_TOKEN) return res.status(500).json({ error: 'INBOX_TOKEN not configured' });

    const formData = new FormData();
    formData.append('session_id', id);
    formData.append('source', 'dashboard');
    formData.append('files', new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname);

    const coreRes = await fetch(`${CORE_BASE}/api/instagram/inbox`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${INBOX_TOKEN}` },
      body: formData,
      signal: AbortSignal.timeout(120_000),
    });

    const coreBody = await coreRes.json();
    res.status(coreRes.status).json(coreBody);
  } catch (e) {
    console.error(`[dashboard] Inbox proxy error: ${e.message}`);
    res.status(502).json({ error: 'Core inbox unavailable', detail: e.message });
  }
});

// ── API: Trips ────────────────────────────────────────────────────────────────

app.get('/api/trips', auth, (req, res) => {
  try {
    if (!fs.existsSync(TRAVEL_DIR)) return res.json([]);
    const trips = fs.readdirSync(TRAVEL_DIR)
      .filter(f => f.endsWith('.json'))
      .flatMap(f => {
        try { return [JSON.parse(fs.readFileSync(path.join(TRAVEL_DIR, f), 'utf8'))]; }
        catch { return []; }
      })
      .sort((a, b) => (a.start_date || '').localeCompare(b.start_date || ''));
    res.json(trips);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* Reise-Kennung nach Projektkonvention: YYMMDD-trip-<ort>.
   Dasselbe Muster wie `makeReadableFleetId` im Fuhrpark-Abschnitt — nur mit
   dem Datumspräfix, das CLAUDE.md für alle Kennungen vorschreibt. Kollisionen
   werden durchnummeriert.

   Der Slug wird hier selbst gebildet und nicht aus dem Fuhrpark-Abschnitt
   geholt: die beiden Bereiche sollen nicht übereinander stolpern, und der
   Ausdruck ist eine Zeile.

   P2-8: Vorher war die Kennung PFLICHTEINGABE im Formular („ID (Slug, z.B.
   tokyo-2026-05)"). Das verlangte vom Owner eine technische Entscheidung und
   wich von der Konvention ab. */
function slugifyTrip(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

function makeReadableTripId(ort, start) {
  const d = (start && /^\d{4}-\d{2}-\d{2}/.test(String(start))) ? new Date(start) : new Date();
  const praefix = String(d.getFullYear()).slice(2)
    + String(d.getMonth() + 1).padStart(2, '0')
    + String(d.getDate()).padStart(2, '0');
  const slug = slugifyTrip(ort).slice(0, 14).replace(/-$/, '') || 'reise';
  const basis = `${praefix}-trip-${slug}`;
  const belegt = (k) => fs.existsSync(path.join(TRAVEL_DIR, `${k}.json`));
  if (!belegt(basis)) return basis;
  for (let n = 2; n <= 50; n++) {
    if (!belegt(`${basis}-${n}`)) return `${basis}-${n}`;
  }
  return `${basis}-${Date.now().toString(36).slice(-4)}`;
}

app.post('/api/trips', auth, async (req, res) => {
  try {
    const { id, name, destination, start_date, end_date, climate, activities } = req.body;
    if (!name || !start_date || !end_date) {
      return res.status(400).json({ error: 'name, start_date and end_date are required' });
    }
    /* Kennung nur erzeugen, wenn keine mitgeliefert wurde — eine vorgegebene
       Kennung bleibt gültig (Rückwärtskompatibilität des Endpunkts). */
    const safeId = id
      ? String(id).replace(/[^a-z0-9\-_]/gi, '')
      : makeReadableTripId(destination || name, start_date);
    if (!safeId) return res.status(400).json({ error: 'Invalid trip id' });
    const filePath = path.join(TRAVEL_DIR, `${safeId}.json`);
    if (!filePath.startsWith(TRAVEL_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    if (fs.existsSync(filePath)) {
      return res.status(409).json({ error: 'Trip with this ID already exists' });
    }
    if (!fs.existsSync(TRAVEL_DIR)) fs.mkdirSync(TRAVEL_DIR, { recursive: true });
    const trip = {
      id: safeId,
      name: String(name),
      destination: String(destination || ''),
      start_date: String(start_date),
      end_date: String(end_date),
      climate: String(climate || ''),
      activities: Array.isArray(activities) ? activities.map(String) : [],
      segments: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // AI enrichment via Claude Haiku
    const enrichTarget = destination || name;
    if (ANTHROPIC_API_KEY && enrichTarget) {
      try {
        console.log(`[dashboard] Enriching trip "${enrichTarget}" via Haiku …`);
        const enriched = await enrichTripWithHaiku(enrichTarget);
        if (!trip.destination && enriched.destination) trip.destination = enriched.destination;
        trip.country_code          = enriched.country_code;
        trip.climate               = enriched.climate;
        trip.activities            = enriched.activities;
        trip.currency              = enriched.currency;
        trip.visa_de               = enriched.visa_de;
        trip.distance_km           = enriched.distance_km;
        trip.travel_mode           = enriched.travel_mode;
        trip.door_to_door_estimate = enriched.door_to_door_estimate;
        trip.exchange_rate_eur     = enriched.exchange_rate_eur;

        // Weather forecast via Open-Meteo
        if (enriched.lat && enriched.lon) {
          try {
            const forecast = await fetchWeatherForecast(enriched.lat, enriched.lon);
            if (forecast.length) trip.weather_forecast = forecast;
          } catch (wErr) {
            console.log(`[dashboard] Weather fetch failed: ${wErr.message}`);
          }
        }
        console.log(`[dashboard] Enrichment done for "${enrichTarget}"`);
      } catch (aiErr) {
        console.log(`[dashboard] AI enrichment failed: ${aiErr.message}`);
        // Trip still gets created, just without enrichment
      }
    }

    fs.writeFileSync(filePath, JSON.stringify(trip, null, 2));

    // Auto-create M365 calendar event for the trip
    if (M365_TENANT_ID && M365_CLIENT_ID && M365_CLIENT_SECRET && M365_USER) {
      try {
        const calTitle = `${trip.name}${trip.destination ? ' – ' + trip.destination : ''}`;
        const bodyParts = [
          trip.destination && `Ziel: ${trip.destination}`,
          trip.climate     && `Klima: ${trip.climate}`,
          trip.activities?.length && `Aktivitäten: ${trip.activities.join(', ')}`,
        ].filter(Boolean);
        const calUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(M365_USER)}/events`;
        await graphRequest('POST', calUrl, {
          subject: calTitle,
          isAllDay: true,
          start: { dateTime: `${trip.start_date}T00:00:00`, timeZone: 'Europe/Berlin' },
          end:   { dateTime: `${trip.end_date}T00:00:00`,   timeZone: 'Europe/Berlin' },
          body:  bodyParts.length ? { contentType: 'Text', content: bodyParts.join('\n') } : undefined,
        });
        console.log(`[dashboard] Calendar event created for trip "${trip.name}"`);
      } catch (calErr) {
        console.log(`[dashboard] Calendar event creation failed: ${calErr.message}`);
      }
    }

    res.status(201).json(trip);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/trips/:id', auth, (req, res) => {
  try {
    // Strict sanitization: only allow slug-safe characters
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    if (!id) return res.status(400).json({ error: 'Invalid trip id' });
    const filePath = path.join(TRAVEL_DIR, `${id}.json`);
    // Guard against path traversal (redundant after sanitize, but belt-and-suspenders)
    if (!filePath.startsWith(TRAVEL_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Trip not found' });
    fs.unlinkSync(filePath);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/trips/:id', auth, (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    if (!id) return res.status(400).json({ error: 'Invalid trip id' });
    const filePath = path.join(TRAVEL_DIR, `${id}.json`);
    if (!filePath.startsWith(TRAVEL_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Trip not found' });
    const trip = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const allowed = ['name', 'destination', 'start_date', 'end_date', 'climate', 'activities', 'segments'];
    for (const key of allowed) {
      if (req.body[key] !== undefined) trip[key] = req.body[key];
    }
    trip.updated_at = new Date().toISOString();
    fs.writeFileSync(filePath, JSON.stringify(trip, null, 2));
    res.json(trip);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Health ───────────────────────────────────────────────────────────────

app.get('/api/health', auth, async (req, res) => {
  try {
    const days = Math.min(Math.max(1, Number(req.query.days) || 30), 365);
    const url = `${CORE_BASE}/api/health/entries?days=${days}`;
    const r = await fetch(url, { headers: { 'Authorization': `Bearer ${CORE_SERVICE_TOKEN}` }, signal: AbortSignal.timeout(10_000) });
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: 'Core health service unavailable', detail: e.message });
  }
});

app.get('/api/health/trends', auth, async (req, res) => {
  try {
    const days = Math.min(Math.max(1, Number(req.query.days) || 30), 365);
    const url = `${CORE_BASE}/api/health/trends?days=${days}`;
    const r = await fetch(url, { headers: { 'Authorization': `Bearer ${CORE_SERVICE_TOKEN}` }, signal: AbortSignal.timeout(10_000) });
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: 'Core health service unavailable', detail: e.message });
  }
});

app.get('/api/health/alerts', auth, async (req, res) => {
  try {
    const url = `${CORE_BASE}/api/health/alerts`;
    const r = await fetch(url, { headers: { 'Authorization': `Bearer ${CORE_SERVICE_TOKEN}` }, signal: AbortSignal.timeout(10_000) });
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: 'Core health service unavailable', detail: e.message });
  }
});

app.get('/api/health/chart-data', auth, async (req, res) => {
  try {
    const type = String(req.query.type || 'weight');
    const days = Math.min(Math.max(1, Number(req.query.days) || 90), 365);
    const url = `${CORE_BASE}/api/health/chart-data?type=${encodeURIComponent(type)}&days=${days}`;
    const r = await fetch(url, { headers: { 'Authorization': `Bearer ${CORE_SERVICE_TOKEN}` }, signal: AbortSignal.timeout(10_000) });
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: 'Core health service unavailable', detail: e.message });
  }
});

// ── API: Drafts ───────────────────────────────────────────────────────────────

app.get('/api/drafts', auth, (req, res) => {
  try {
    if (!fs.existsSync(DRAFTS_DIR)) return res.json([]);
    const drafts = fs.readdirSync(DRAFTS_DIR)
      .filter(f => f.endsWith('.json'))
      .flatMap(f => {
        try { return [JSON.parse(fs.readFileSync(path.join(DRAFTS_DIR, f), 'utf8'))]; }
        catch { return []; }
      })
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    res.json(drafts);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/drafts/:id', auth, (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    if (!id) return res.status(400).json({ error: 'Invalid draft id' });
    const filePath = path.join(DRAFTS_DIR, `${id}.json`);
    if (!filePath.startsWith(DRAFTS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Draft not found' });
    const draft = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const allowed = ['to', 'subject', 'bodyText'];
    for (const key of allowed) {
      if (req.body[key] !== undefined) draft[key] = req.body[key];
    }
    draft.updatedAt = new Date().toISOString();
    fs.writeFileSync(filePath, JSON.stringify(draft, null, 2));
    res.json(draft);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/drafts/:id', auth, (req, res) => {
  try {
    const id = req.params.id.replace(/[^a-z0-9\-_]/gi, '');
    if (!id) return res.status(400).json({ error: 'Invalid draft id' });
    const filePath = path.join(DRAFTS_DIR, `${id}.json`);
    if (!filePath.startsWith(DRAFTS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Draft not found' });
    const trashDir = path.join(DRAFTS_DIR, '.trash');
    if (!fs.existsSync(trashDir)) fs.mkdirSync(trashDir, { recursive: true });
    const bakName = `${id}.json.${Date.now()}.bak`;
    fs.renameSync(filePath, path.join(trashDir, bakName));
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Calendar (M365 Graph) ────────────────────────────────────────────────
//
// P1-5: Das Abfragefenster beginnt jetzt um Mitternacht Europe/Berlin und
// nicht mehr "jetzt". Zwei Gruende: Termine, die heute schon begonnen haben,
// fehlten sonst in der Liste, und das Telegram-Briefing im executive-agent
// verwendet dasselbe Fenster — nur so sind Dashboard und Briefing
// vergleichbar.
//
// Die Zeitstempel in der Antwort kommen von Graph in UTC mit einem naiven
// String ohne Zonensuffix. Die Auswertung macht AUSSCHLIESSLICH der
// Frontend-Baustein public/js/zeit.js (bzw. die gleichlautende Logik im
// Core). Hier wird bewusst KEIN "Prefer: outlook.timezone"-Kopf gesetzt —
// eine Stelle, nicht zwei.

const KALENDER_ZONE = 'Europe/Berlin';

/* Verschiebung einer Zone gegenueber UTC zum gegebenen Zeitpunkt (DST-fest). */
function zonenOffsetMs(utcMs, zone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const teile = {};
  for (const t of dtf.formatToParts(new Date(utcMs))) teile[t.type] = t.value;
  const alsUtc = Date.UTC(
    Number(teile.year), Number(teile.month) - 1, Number(teile.day),
    Number(teile.hour) % 24, Number(teile.minute), Number(teile.second),
  );
  return alsUtc - utcMs;
}

/* Naiven Zeitstempel in der angegebenen Zone interpretieren. */
function naivInZone(naiv, zone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(naiv || ''));
  if (!m) return null;
  const alsWaereUtc = Date.UTC(
    Number(m[1]), Number(m[2]) - 1, Number(m[3]),
    Number(m[4]), Number(m[5]), Number(m[6] || 0),
  );
  let t = alsWaereUtc - zonenOffsetMs(alsWaereUtc, zone);
  t = alsWaereUtc - zonenOffsetMs(t, zone);
  return new Date(t);
}

/* Mitternacht des heutigen Berliner Kalendertags, als echter Zeitpunkt. */
function berlinerTagesbeginn(jetzt) {
  const tag = new Intl.DateTimeFormat('en-CA', {
    timeZone: KALENDER_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(jetzt);
  return naivInZone(tag + 'T00:00:00', KALENDER_ZONE);
}

/* Prueft und normalisiert die Schreibnutzlast fuer Graph.
   Gibt { fehler } zurueck oder { start, end, isAllDay }.

   Vorher schickte das Dashboard `end` mit dem START-Datum zurueck — beim
   INHALE-Termin waere "22:00 bis 21:30 am selben Tag" gespeichert worden.
   Diese Pruefung ist die zweite Verteidigungslinie hinter der im Frontend. */
function kalenderNutzlastPruefen(body) {
  const start = typeof body.start === 'string' ? body.start.trim() : '';
  const end = typeof body.end === 'string' ? body.end.trim() : '';
  const isAllDay = body.isAllDay === true;
  if (!start || !end) return { fehler: 'start and end are required' };

  const s = naivInZone(start, KALENDER_ZONE);
  const e = naivInZone(end, KALENDER_ZONE);
  if (!s || !e) return { fehler: 'start/end must be naive local timestamps (YYYY-MM-DDTHH:MM:SS)' };
  if (e.getTime() <= s.getTime()) return { fehler: 'end must be after start' };

  if (isAllDay) {
    // Graph verlangt bei Ganztagsterminen Mitternacht auf beiden Seiten und
    // ein exklusives Ende (ein Tag am 20.10. endet am 21.10.T00:00).
    const mitternacht = /T00:00(:00)?$/;
    if (!mitternacht.test(start) || !mitternacht.test(end)) {
      return { fehler: 'all-day events require midnight start and end (exclusive end date)' };
    }
  }
  return { start, end, isAllDay };
}

app.get('/api/calendar', auth, async (req, res) => {
  if (!M365_TENANT_ID || !M365_CLIENT_ID || !M365_CLIENT_SECRET || !M365_USER) {
    return res.status(503).json({ error: 'M365 credentials not configured' });
  }
  try {
    const start = berlinerTagesbeginn(new Date()) || new Date();
    const end   = new Date(start.getTime() + 8 * 24 * 60 * 60 * 1000);
    let url =
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(M365_USER)}` +
      `/calendarView?startDateTime=${encodeURIComponent(start.toISOString())}` +
      `&endDateTime=${encodeURIComponent(end.toISOString())}` +
      `&$select=id,subject,start,end,isAllDay,location,organizer,onlineMeeting,bodyPreview` +
      `&$orderby=start/dateTime&$top=100`;

    /* kalender-500 (13.11.2026): kurze Versuche mit Wiederholung, danach
       der letzte gute Stand mit Zeitstempel statt leerer Antwort. */
    let events;
    try {
      events = await kalenderHolen(url, await getGraphToken());
    } catch (e) {
      const alt = standLesen(KALENDER_STAND_DATEI);
      console.error(`[calendar] Graph-Abruf gescheitert: ${e.message}${alt ? ` — liefere Stand ${alt.stand}` : ''}`);
      if (!alt) throw e;
      res.set('X-Kalender-Stand', alt.stand);
      res.set('X-Kalender-Veraltet', '1');
      return res.json(alt.events);
    }
    standSchreiben(KALENDER_STAND_DATEI, events);
    res.set('X-Kalender-Stand', new Date().toISOString());
    res.json(events);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Create calendar event
app.post('/api/calendar', auth, async (req, res) => {
  if (!M365_TENANT_ID || !M365_CLIENT_ID || !M365_CLIENT_SECRET || !M365_USER) {
    return res.status(503).json({ error: 'M365 credentials not configured' });
  }
  try {
    const { subject, location, body } = req.body;
    if (!subject) return res.status(400).json({ error: 'subject is required' });
    const geprueft = kalenderNutzlastPruefen(req.body);
    if (geprueft.fehler) return res.status(400).json({ error: geprueft.fehler });

    const payload = {
      subject,
      start: { dateTime: geprueft.start, timeZone: KALENDER_ZONE },
      end:   { dateTime: geprueft.end,   timeZone: KALENDER_ZONE },
      isAllDay: geprueft.isAllDay,
    };
    if (location) payload.location = { displayName: location };
    if (body)     payload.body = { contentType: 'Text', content: body };
    const url = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(M365_USER)}/events`;
    const event = await graphRequest('POST', url, payload);
    res.status(201).json(event);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Update calendar event
app.patch('/api/calendar/:eventId', auth, async (req, res) => {
  if (!M365_TENANT_ID || !M365_CLIENT_ID || !M365_CLIENT_SECRET || !M365_USER) {
    return res.status(503).json({ error: 'M365 credentials not configured' });
  }
  try {
    const eventId = req.params.eventId;
    const { subject, start, end, location, body } = req.body;
    const payload = {};
    if (subject !== undefined)  payload.subject = subject;
    if (location !== undefined) payload.location = { displayName: location };
    if (body !== undefined)     payload.body = { contentType: 'Text', content: body };

    /* Zeitangaben nur gemeinsam aendern — ein einzeln gesetztes Ende koennte
       vor dem gespeicherten Beginn liegen und waere nicht pruefbar. */
    if (start !== undefined || end !== undefined) {
      const geprueft = kalenderNutzlastPruefen(req.body);
      if (geprueft.fehler) return res.status(400).json({ error: geprueft.fehler });
      payload.start = { dateTime: geprueft.start, timeZone: KALENDER_ZONE };
      payload.end   = { dateTime: geprueft.end,   timeZone: KALENDER_ZONE };
      payload.isAllDay = geprueft.isAllDay;
    }
    const url = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(M365_USER)}/events/${encodeURIComponent(eventId)}`;
    const event = await graphRequest('PATCH', url, payload);
    res.json(event);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Delete calendar event
app.delete('/api/calendar/:eventId', auth, async (req, res) => {
  if (!M365_TENANT_ID || !M365_CLIENT_ID || !M365_CLIENT_SECRET || !M365_USER) {
    return res.status(503).json({ error: 'M365 credentials not configured' });
  }
  try {
    const eventId = req.params.eventId;
    const url = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(M365_USER)}/events/${encodeURIComponent(eventId)}`;
    await graphRequest('DELETE', url);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Trip Segment Calendar Sync ──────────────────────────────────────────

const SEGMENT_EMOJI = {
  flight: '✈️', hotel: '🏨', transfer: '🚆', activity: '🎫', note: '📝',
};

// Sync single segment to M365 calendar
app.post('/api/trips/:tripId/segments/:segId/calendar', auth, async (req, res) => {
  if (!M365_TENANT_ID || !M365_CLIENT_ID || !M365_CLIENT_SECRET || !M365_USER) {
    return res.status(503).json({ error: 'M365 credentials not configured' });
  }
  try {
    const tripId = req.params.tripId.replace(/[^a-z0-9\-_]/gi, '');
    const segId = req.params.segId;
    const filePath = path.join(TRAVEL_DIR, `${tripId}.json`);
    if (!filePath.startsWith(TRAVEL_DIR + path.sep)) return res.status(400).json({ error: 'Invalid path' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Trip not found' });

    const trip = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const seg = (trip.segments || []).find(s => s.id === segId);
    if (!seg) return res.status(404).json({ error: 'Segment not found' });

    if (seg.calendarEventId) {
      return res.json({ eventId: seg.calendarEventId, webLink: seg.calendarWebLink || '', skipped: true });
    }

    const emoji = SEGMENT_EMOJI[seg.type] || '📋';
    const subject = `${trip.name} — ${emoji} ${seg.title}`;
    const isHotel = seg.type === 'hotel';
    const startDt = seg.datetime_local || trip.start_date + 'T12:00:00';
    const endDate = new Date(startDt);
    endDate.setHours(endDate.getHours() + (isHotel ? 24 : 1));
    const endDt = endDate.toISOString().replace('Z', '');

    const bodyParts = [
      seg.confirmation && `Bestätigung: ${seg.confirmation}`,
      seg.notes && `Notizen: ${seg.notes}`,
      `Trip: ${trip.name} (${trip.id})`,
    ].filter(Boolean);

    const calUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(M365_USER)}/events`;
    const event = await graphRequest('POST', calUrl, {
      subject,
      start: { dateTime: startDt, timeZone: seg.timezone || 'Europe/Berlin' },
      end: { dateTime: endDt, timeZone: seg.timezone || 'Europe/Berlin' },
      location: trip.destination ? { displayName: trip.destination } : undefined,
      body: bodyParts.length ? { contentType: 'Text', content: bodyParts.join('\n') } : undefined,
    });

    seg.calendarEventId = event.id;
    seg.calendarWebLink = event.webLink || '';
    trip.updated_at = new Date().toISOString();
    fs.writeFileSync(filePath, JSON.stringify(trip, null, 2));

    res.status(201).json({ eventId: event.id, webLink: event.webLink || '' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Batch sync all segments of a trip to M365 calendar
app.post('/api/trips/:tripId/sync-calendar', auth, async (req, res) => {
  if (!M365_TENANT_ID || !M365_CLIENT_ID || !M365_CLIENT_SECRET || !M365_USER) {
    return res.status(503).json({ error: 'M365 credentials not configured' });
  }
  try {
    const tripId = req.params.tripId.replace(/[^a-z0-9\-_]/gi, '');
    const filePath = path.join(TRAVEL_DIR, `${tripId}.json`);
    if (!filePath.startsWith(TRAVEL_DIR + path.sep)) return res.status(400).json({ error: 'Invalid path' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Trip not found' });

    const trip = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    let created = 0, skipped = 0, failed = 0;

    for (const seg of (trip.segments || [])) {
      if (seg.calendarEventId) { skipped++; continue; }
      try {
        const emoji = SEGMENT_EMOJI[seg.type] || '📋';
        const subject = `${trip.name} — ${emoji} ${seg.title}`;
        const isHotel = seg.type === 'hotel';
        const startDt = seg.datetime_local || trip.start_date + 'T12:00:00';
        const endDate = new Date(startDt);
        endDate.setHours(endDate.getHours() + (isHotel ? 24 : 1));
        const endDt = endDate.toISOString().replace('Z', '');

        const bodyParts = [
          seg.confirmation && `Bestätigung: ${seg.confirmation}`,
          seg.notes && `Notizen: ${seg.notes}`,
          `Trip: ${trip.name} (${trip.id})`,
        ].filter(Boolean);

        const calUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(M365_USER)}/events`;
        const event = await graphRequest('POST', calUrl, {
          subject,
          start: { dateTime: startDt, timeZone: seg.timezone || 'Europe/Berlin' },
          end: { dateTime: endDt, timeZone: seg.timezone || 'Europe/Berlin' },
          location: trip.destination ? { displayName: trip.destination } : undefined,
          body: bodyParts.length ? { contentType: 'Text', content: bodyParts.join('\n') } : undefined,
        });

        seg.calendarEventId = event.id;
        seg.calendarWebLink = event.webLink || '';
        created++;
      } catch (e) {
        console.log(`[dashboard] segment calendar sync failed for ${seg.id}: ${e.message}`);
        failed++;
      }
    }

    trip.updated_at = new Date().toISOString();
    fs.writeFileSync(filePath, JSON.stringify(trip, null, 2));
    res.json({ created, skipped, failed });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Documents ───────────────────────────────────────────────────────────

function readDocsMeta() {
  try { return JSON.parse(fs.readFileSync(DOCS_META, 'utf8')); } catch { return {}; }
}
function writeDocsMeta(meta) {
  if (!fs.existsSync(DOCS_DIR)) fs.mkdirSync(DOCS_DIR, { recursive: true });
  fs.writeFileSync(DOCS_META, JSON.stringify(meta, null, 2));
}

function walkDir(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '.trash') continue;
      results.push(...walkDir(full));
    } else if (entry.isFile() && entry.name !== 'metadata.json') {
      results.push(full);
    }
  }
  return results;
}

// Multer storage — category subfolder
const docStorage = multer.diskStorage({
  destination(req, _file, cb) {
    const kategorie = DOCS_CATEGORIES.includes(req.body.kategorie) ? req.body.kategorie : 'sonstiges';
    const dest = path.join(DOCS_DIR, kategorie);
    fs.mkdirSync(dest, { recursive: true });
    cb(null, dest);
  },
  filename(_req, file, cb) {
    // Sanitize original name, prefix with timestamp to avoid collisions
    const safe = file.originalname.replace(/[^a-zA-Z0-9._\-äöüÄÖÜß ]/g, '_');
    cb(null, `${Date.now()}_${safe}`);
  },
});
const upload = multer({ storage: docStorage, limits: { fileSize: 50 * 1024 * 1024 } });

// List all documents
app.get('/api/documents', auth, (req, res) => {
  try {
    const meta = readDocsMeta();
    const files = walkDir(DOCS_DIR).map(fp => {
      const rel = path.relative(DOCS_DIR, fp);
      const stat = fs.statSync(fp);
      const parts = rel.split(path.sep);
      const kategorie = DOCS_CATEGORIES.includes(parts[0]) ? parts[0] : 'sonstiges';
      const m = meta[rel] || {};
      return {
        name: path.basename(fp),
        path: rel,
        size: stat.size,
        date: stat.mtime.toISOString(),
        kategorie: m.kategorie || kategorie,
        tripId: m.tripId || null,
      };
    }).sort((a, b) => b.date.localeCompare(a.date));
    res.json(files);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Upload document
app.post('/api/documents/upload', auth, upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const rel = path.relative(DOCS_DIR, req.file.path);
    const kategorie = DOCS_CATEGORIES.includes(req.body.kategorie) ? req.body.kategorie : 'sonstiges';
    const tripId = req.body.tripId || null;

    const meta = readDocsMeta();
    meta[rel] = { kategorie, tripId, uploadedAt: new Date().toISOString() };
    writeDocsMeta(meta);

    const stat = fs.statSync(req.file.path);
    res.status(201).json({
      name: req.file.originalname,
      path: rel,
      size: stat.size,
      date: stat.mtime.toISOString(),
      kategorie,
      tripId,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Delete document
app.delete('/api/documents/:path(*)', auth, (req, res) => {
  try {
    const rel = req.params.path;
    const filePath = path.join(DOCS_DIR, rel);
    if (!filePath.startsWith(DOCS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });
    fs.unlinkSync(filePath);
    const meta = readDocsMeta();
    delete meta[rel];
    writeDocsMeta(meta);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Download document
app.get('/api/documents/download/:path(*)', auth, (req, res) => {
  try {
    const rel = req.params.path;
    const filePath = path.join(DOCS_DIR, rel);
    if (!filePath.startsWith(DOCS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });
    /* `?inline=1` zeigt ein PDF im Browser an, statt es herunterzuladen — der
       Reisen-Tab oeffnet Reisedokumente so mit einem Klick, auch auf dem
       Telefon. Andere Dateitypen bleiben Download, damit nichts Unerwartetes
       im Browser gerendert wird. */
    const istPdf = path.extname(filePath).toLowerCase() === '.pdf';
    if (req.query.inline && istPdf) {
      res.type('application/pdf');
      res.setHeader('Content-Disposition',
        'inline; filename="' + path.basename(filePath).replace(/[^\x20-\x7e]/g, '_') + '"');
      return fs.createReadStream(filePath).pipe(res);
    }
    res.download(filePath, path.basename(filePath));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── SharePoint API (Sprint 10 — Proxy to Core for reads, Graph for download/upload) ──

const spUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });

// SharePoint reads → Core proxy (Sprint 10)
app.get('/api/sharepoint/sites', requireSession, proxyToCore);
app.get('/api/sharepoint/drives/:siteId', requireSession, proxyToCore);
app.get('/api/sharepoint/files/:siteId/:driveId', requireSession, proxyToCore);
app.get('/api/sharepoint/search', requireSession, proxyToCore);
app.get('/api/sharepoint/default-site', requireSession, proxyToCore);
// P1-1: Datenstand der Dokumentenliste (letzter Synchronisationslauf)
app.get('/api/sharepoint/sync-status', requireSession, proxyToCore);
app.post('/api/sharepoint/cleanup-missing', requireSession, proxyToCore);

// Download stays in dashboard (proxies to pre-auth Graph URL)
app.get('/api/sharepoint/download', auth, async (req, res) => {
  try {
    const url = req.query.url;
    if (!url) return res.status(400).json({ error: 'Missing url parameter' });
    const upstream = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!upstream.ok) return res.status(upstream.status).json({ error: `Upstream HTTP ${upstream.status}` });
    const ct = upstream.headers.get('content-type');
    const cd = upstream.headers.get('content-disposition');
    if (ct) res.setHeader('Content-Type', ct);
    if (cd) res.setHeader('Content-Disposition', cd);
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Upload file to SharePoint drive, then notify Core
app.post('/api/sharepoint/upload', auth, spUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const { siteId, driveId, path: filePath, siteName, driveName } = req.body;
    if (!siteId || !driveId) return res.status(400).json({ error: 'Missing siteId or driveId' });
    const uploadPath = filePath || req.file.originalname;
    const token = await getGraphToken();
    const base = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(siteId)}/drives/${encodeURIComponent(driveId)}`;
    const url = `${base}/root:/${encodeURIComponent(uploadPath)}:/content`;
    const upstream = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
      },
      body: req.file.buffer,
      signal: AbortSignal.timeout(30000),
    });
    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      return res.status(upstream.status).json({ error: `Graph API HTTP ${upstream.status}: ${errText}` });
    }
    const result = await upstream.json();

    // Sprint 10: Notify Core to upsert the uploaded file in DB
    if (CORE_SERVICE_TOKEN) {
      try {
        await fetch(`${CORE_BASE}/api/sharepoint/upsert-uploaded`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${CORE_SERVICE_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: result.name || uploadPath,
            webUrl: result.webUrl || '',
            size: result.size || req.file.size || 0,
            lastModifiedDateTime: result.lastModifiedDateTime || new Date().toISOString(),
            createdDateTime: result.createdDateTime || new Date().toISOString(),
            graphItemId: result.id || null,
            mimeType: result.file?.mimeType || req.file.mimetype || null,
            siteId,
            driveId,
            siteName: siteName || '',
            driveName: driveName || '',
            path: uploadPath,
          }),
          signal: AbortSignal.timeout(5000),
        });
      } catch (notifyErr) {
        console.error(`[dashboard] SP upsert-uploaded notify failed: ${notifyErr.message}`);
      }
    }

    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Fleet (Sprint 6) — Proxy to Core ─────────────────────────────────────────
// All /api/fleet/* routes are proxied to Core (18789) via trust-boundary.
// Reads pass through with session only. Mutations require session + CSRF.
app.get('/api/fleet/*', requireSession, proxyToCore);
app.post('/api/fleet/*', requireSession, requireCsrf, proxyToCore);
app.patch('/api/fleet/*', requireSession, requireCsrf, proxyToCore);
app.delete('/api/fleet/*', requireSession, requireCsrf, proxyToCore);

/* ── A2 (Phase 3): Verbindungsstand getrennt vom Saldostand ──────────────────
   BEFUND: Das Dashboard zeigte einen Saldo vom 29.06.2026, obwohl der Owner am
   05.10.2026 "einen manuellen Bankabgleich ueber die Weboberflaeche ausgeloest"
   hatte.

   DIAGNOSE (belegt): Am 05.10.2026 lief KEIN Abgleich. Das Zugriffsprotokoll
   zeigt um 20:47 UTC genau drei Schreibaufrufe: POST /api/banking/
   approval-preview, POST /api/banking/connect, POST /api/banking/complete-tan.
   Das ist der Weg "Bank verbinden" (FinTS-Dialog mit pushTAN), nicht der
   Abgleich. Das FinTS-Sidecar-Protokoll derselben Minute endet mit
   "Dialog init confirmed for session_id=19, fetching accounts" — es wurde die
   SEPA-KONTENLISTE geholt. Die Tabelle banking_sync_runs hat genau drei Zeilen,
   die jungste vom 29.06.2026; fuer den 05.10. keine. banking_accounts.
   last_sync_at steht bei beiden aktiven Konten unveraendert auf dem
   29.06.2026; nur updated_at wurde am 05.10. gesetzt (Kontenliste).

   ERGEBNIS: Fall (c) der Auftragsstellung — kein Abgleich protokolliert, weil
   keiner angefordert wurde.

   NACHTRAG 07.10.2026 (E1): Die Route POST /api/banking/accounts/:id/sync war
   bis dahin ein Skeleton (HTTP 501) und nicht verdrahtet. Sie ist jetzt
   implementiert und in der Weboberflaeche als „Abgleich jetzt" verfuegbar
   (genehmigungspflichtig); zusaetzlich laeuft montags 13:00 Europe/Berlin ein
   Abgleich von selbst. Owner-Entscheidung vom 07.10.2026; sie ersetzt die
   frueheren Entscheidungen „kein automatischer Abgleich" und den
   Mo-12:00-Reminder aus Banking-E3.

   DIESE ROUTE loest die Verwechslung in der ANZEIGE: sie liefert den Zeitpunkt
   der letzten erfolgreichen VERBINDUNG getrennt vom Zeitpunkt des letzten
   ABGLEICHS. Nur lesend, nur Zeitpunkte und Zaehlwerte — keine Zugangsdaten,
   keine Kontonummern, kein Token. Loest keinen Bankabruf aus. */
app.get('/api/banking/verbindungsstand', requireSession, async (_req, res) => {
  if (!dbPool) { res.status(503).json({ error: 'keine Datenbankverbindung' }); return; }
  try {
    const { rows: institute } = await dbPool.query(
      `SELECT i.id, i.name,
              s.last_success_at      AS verbindung_erneuert_am,
              s.session_expires_at   AS verbindung_gueltig_bis
         FROM banking_institutions i
         LEFT JOIN LATERAL (
           SELECT last_success_at, session_expires_at
             FROM banking_sessions
            WHERE institution_id = i.id
            ORDER BY COALESCE(last_success_at, updated_at) DESC NULLS LAST
            LIMIT 1
         ) s ON TRUE
        ORDER BY i.id`);
    const { rows: laeufe } = await dbPool.query(
      `SELECT institution_id,
              count(*)::int                                   AS laeufe_gesamt,
              max(finished_at) FILTER (WHERE status LIKE 'SUCCESS%') AS letzter_erfolg,
              max(started_at)                                 AS letzter_versuch
         FROM banking_sync_runs
        GROUP BY institution_id`);
    const jeInstitut = new Map(laeufe.map(r => [Number(r.institution_id), r]));
    res.json({
      abgerufen_am: new Date().toISOString(),
      /* Seit E1 (07.10.2026) kann das Dashboard einen Abgleich ausloesen.
         Die Angabe bleibt im Antwortkoerper, damit die Anzeige es nicht
         erraten muss. */
      abgleich_aus_dashboard_moeglich: true,
      /* Zeitplan des Laufs, der ohne Zutun stattfindet. */
      abgleich_zeitplan: 'Mo 13:00 Europe/Berlin',
      institute: institute.map(i => {
        const l = jeInstitut.get(Number(i.id)) || null;
        return {
          id: Number(i.id),
          name: i.name,
          verbindung_erneuert_am: i.verbindung_erneuert_am
            ? new Date(i.verbindung_erneuert_am).toISOString() : null,
          verbindung_gueltig_bis: i.verbindung_gueltig_bis
            ? new Date(i.verbindung_gueltig_bis).toISOString() : null,
          abgleich_laeufe_gesamt: l ? Number(l.laeufe_gesamt) : 0,
          abgleich_letzter_erfolg: l && l.letzter_erfolg
            ? new Date(l.letzter_erfolg).toISOString() : null,
          abgleich_letzter_versuch: l && l.letzter_versuch
            ? new Date(l.letzter_versuch).toISOString() : null,
        };
      }),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Banking (Sprint 7b) — Proxy to Core ──────────────────────────────────────
// All /api/banking/* routes are proxied to Core (18789) via trust-boundary.
// Reads pass through with session only. Mutations (connect, complete-tan) require session + CSRF.
app.get('/api/banking/*', requireSession, proxyToCore);
app.post('/api/banking/*', requireSession, requireCsrf, proxyToCore);
app.delete('/api/banking/*', requireSession, requireCsrf, proxyToCore);

// ── API: Fleet (Legacy — File-based, disabled by Sprint 6 proxy above) ───────

/* DISABLED: Old file-based fleet routes — replaced by Core proxy above.
function readFleet() {
  try { return JSON.parse(fs.readFileSync(FLEET_FILE, 'utf8')); } catch { return []; }
}
function writeFleet(vehicles) {
  fs.mkdirSync(FLEET_DIR, { recursive: true });
  fs.writeFileSync(FLEET_FILE, JSON.stringify(vehicles, null, 2));
}
function slugifyFleet(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}
function makeReadableFleetId(make, model, existingIds) {
  const base = 'v-' + slugifyFleet(make) + '-' + slugifyFleet(model);
  if (!existingIds.includes(base)) return base;
  let n = 2;
  while (existingIds.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

// List all vehicles
app.get('/api/fleet', auth, (req, res) => {
  try {
    res.json(readFleet());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Create vehicle
app.post('/api/fleet', auth, (req, res) => {
  try {
    const { type, make, model, year, name, plate, vin, color, mileage } = req.body;
    if (!type || !make || !model || !year) {
      return res.status(400).json({ error: 'type, make, model and year are required' });
    }
    if (type !== 'car' && type !== 'bike') {
      return res.status(400).json({ error: 'type must be "car" or "bike"' });
    }
    const y = Number(year);
    if (!Number.isFinite(y) || y < 1900 || y > 2100) {
      return res.status(400).json({ error: 'Invalid year' });
    }
    const all = readFleet();
    const id = makeReadableFleetId(String(make), String(model), all.map(v => v.id));
    const now = new Date().toISOString();
    const vehicle = {
      id, type,
      name: String(name || `${make} ${model}`),
      plate: plate || undefined,
      vin: vin || undefined,
      make: String(make), model: String(model), year: y,
      color: color || undefined,
      mileage: mileage != null ? Number(mileage) : undefined,
      serviceLog: [], documents: [],
      createdAt: now, updatedAt: now,
    };
    all.push(vehicle);
    writeFleet(all);
    res.status(201).json(vehicle);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Get vehicle by ID
app.get('/api/fleet/:id', auth, (req, res) => {
  try {
    const v = readFleet().find(v => v.id === req.params.id);
    if (!v) return res.status(404).json({ error: 'Vehicle not found' });
    res.json(v);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Update vehicle
app.put('/api/fleet/:id', auth, async (req, res) => {
  try {
    const all = readFleet();
    const idx = all.findIndex(v => v.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Vehicle not found' });
    const allowed = ['name', 'plate', 'vin', 'make', 'model', 'year', 'color', 'mileage', 'tuevDate', 'purchasePrice', 'vehicleTax', 'insurance'];
    for (const key of allowed) {
      if (req.body[key] !== undefined) all[idx][key] = req.body[key];
    }
    // Handle ID change
    if (req.body.newId) {
      let newId = req.body.newId.toLowerCase();
      if (!newId.startsWith('v-')) newId = 'v-' + newId;
      if (!/^v-[a-z0-9]+(-[a-z0-9]+)*$/.test(newId) || newId.length < 4) {
        return res.status(400).json({ error: 'Invalid ID format' });
      }
      if (all.some(v => v.id === newId)) {
        return res.status(409).json({ error: 'ID already in use' });
      }
      const oldId = all[idx].id;
      all[idx].id = newId;
      // Rename docs directory
      const oldDir = path.join(FLEET_DIR, 'docs', oldId);
      const newDir = path.join(FLEET_DIR, 'docs', newId);
      if (fs.existsSync(oldDir)) fs.renameSync(oldDir, newDir);
      // Update link-store references via Core API
      await fetch(`${CORE_BASE}/api/links/rename-entity`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${CORE_SERVICE_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity_type: 'fleet', old_entity_id: oldId, new_entity_id: newId }),
      }).catch(() => {});
    }
    all[idx].updatedAt = new Date().toISOString();
    writeFleet(all);
    res.json(all[idx]);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Delete vehicle
app.delete('/api/fleet/:id', auth, (req, res) => {
  try {
    const all = readFleet();
    const idx = all.findIndex(v => v.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Vehicle not found' });
    all.splice(idx, 1);
    writeFleet(all);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Add service entry
app.post('/api/fleet/:id/service', auth, (req, res) => {
  try {
    const all = readFleet();
    const idx = all.findIndex(v => v.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Vehicle not found' });
    const { date, type, mileage, cost, notes } = req.body;
    if (!date || !type) return res.status(400).json({ error: 'date and type are required' });
    const entry = {
      date: String(date),
      type: String(type),
      mileage: mileage != null ? Number(mileage) : undefined,
      cost: cost != null ? Number(cost) : undefined,
      notes: notes || undefined,
    };
    all[idx].serviceLog.push(entry);
    if (entry.mileage != null && (all[idx].mileage == null || entry.mileage > all[idx].mileage)) {
      all[idx].mileage = entry.mileage;
    }
    all[idx].updatedAt = new Date().toISOString();
    writeFleet(all);
    res.status(201).json(all[idx]);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
END DISABLED */

// ── Document Links API (Sprint 9: proxy to Core) ─────────────────────────────

app.get('/api/links', requireSession, proxyToCore);
app.get('/api/links/search/sp', requireSession, proxyToCore);
app.get('/api/links/:entityType/:entityId', requireSession, proxyToCore);
app.post('/api/links', requireSession, requireCsrf, proxyToCore);
app.delete('/api/links/:linkCode', requireSession, requireCsrf, proxyToCore);

/* ── A6 (Phase 3): Vertragsparteien aus der Verknuepfungstabelle ──────────────
   BEFUND: Im Vertragsdetail n24-w6-2025 standen unter "Vertragsparteien" die
   aktuellen Mieter UND die Mieter des frueheren Vertrags gemischt.

   URSACHE: eine Anzeigeentscheidung aus P2-11, nicht das Datenmodell.
   mietParteienZuVertrag() bestimmte die Parteien aus dem Orts-Teil der
   MIETERKENNUNG (`westhauser-n24w6`, `schweiger-n24w6` -> beide "n24w6"), weil
   es fuer die Verknuepfungstabelle keinen Endpunkt gab. Damit erscheint jede
   Person, die je in dieser Einheit wohnte.

   DAS DATENMODELL IST SAUBER: `lease_tenants` hat 26 Zeilen und ordnet jede
   Person genau einem Vertrag zu, mit Rolle, Hauptkontakt und Zeitraum.
   Beispiel: n24-w6-2025 -> westhauser (Hauptkontakt) und westhauser2,
   gueltig ab 01.12.2025; n24-w6-2024 -> schweiger, gueltig bis 30.11.2025.

   Diese Route macht die Tabelle lesbar. Nur lesend, keine IBAN, keine
   Bankverbindung, kein Geburtsdatum — Name, Kennung, E-Mail, Rolle, Zeitraum.
   Registriert VOR dem /api/assets/*-Proxy, weil der sonst greift. */
app.get('/api/assets/leases/:id/parteien', requireSession, async (req, res) => {
  if (!dbPool) { res.status(503).json({ error: 'keine Datenbankverbindung' }); return; }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: 'ungültige Vertragskennung' }); return; }
  try {
    const { rows: vertrag } = await dbPool.query(
      `SELECT l.id, l.lease_number, l.unit_id, u.code AS unit_code, p.code AS property_code
         FROM leases l JOIN units u ON u.id = l.unit_id JOIN properties p ON p.id = u.property_id
        WHERE l.id = $1`, [id]);
    if (!vertrag.length) { res.status(404).json({ error: 'Vertrag nicht gefunden' }); return; }
    const v = vertrag[0];

    /* Namensbildung wie im Core: Person -> Vor- und Nachname, Firma -> Firmenname. */
    const namensAusdruck = `COALESCE(NULLIF(TRIM(CONCAT_WS(' ', t.first_name, t.last_name)), ''), t.company_name, t.tenant_code)`;

    const { rows: parteien } = await dbPool.query(
      /* Datumsspalten als Text lesen: ein DATE kommt sonst als JS-Date mit
          Ortszeit zurueck und verschiebt beim Umwandeln den Tag. */
      `SELECT lt.tenant_id, lt.role, lt.is_primary_contact,
              to_char(lt.valid_from, 'YYYY-MM-DD')  AS valid_from,
              to_char(lt.valid_until, 'YYYY-MM-DD') AS valid_until,
              t.tenant_code, t.tenant_type, t.email, ${namensAusdruck} AS name
         FROM lease_tenants lt JOIN tenants t ON t.id = lt.tenant_id
        WHERE lt.lease_id = $1
        ORDER BY lt.is_primary_contact DESC, name`, [id]);

    /* Personen der EINHEIT aus anderen Vertraegen — mit Vertrag und Zeitraum. */
    const { rows: weitere } = await dbPool.query(
      `SELECT lt.tenant_id, lt.role,
              to_char(lt.valid_from, 'YYYY-MM-DD')  AS valid_from,
              to_char(lt.valid_until, 'YYYY-MM-DD') AS valid_until,
              t.tenant_code, t.email, ${namensAusdruck} AS name,
              l2.id AS lease_id, l2.lease_number, l2.status AS lease_status,
              to_char(l2.start_date, 'YYYY-MM-DD')       AS start_date,
              to_char(l2.end_date, 'YYYY-MM-DD')         AS end_date,
              to_char(l2.termination_date, 'YYYY-MM-DD') AS termination_date,
              to_char(l2.actual_move_out, 'YYYY-MM-DD')  AS actual_move_out
         FROM lease_tenants lt
         JOIN leases l2 ON l2.id = lt.lease_id
         JOIN tenants t ON t.id = lt.tenant_id
        WHERE l2.unit_id = $1 AND l2.id <> $2
        ORDER BY l2.start_date DESC, name`, [v.unit_id, id]);

    const abb = (r) => ({
      tenant_id: Number(r.tenant_id),
      name: r.name,
      tenant_code: r.tenant_code,
      email: r.email || null,
      role: r.role,
      is_primary_contact: r.is_primary_contact === true,
      valid_from: r.valid_from ? String(r.valid_from).slice(0, 10) : null,
      valid_until: r.valid_until ? String(r.valid_until).slice(0, 10) : null,
    });

    res.json({
      lease_id: v.id,
      lease_number: v.lease_number,
      unit_id: v.unit_id,
      unit_code: v.unit_code,
      property_code: v.property_code,
      /* Herkunft ausdruecklich: die Anzeige soll nicht raten muessen. */
      quelle: 'lease_tenants',
      parteien: parteien.map(abb),
      weitere_personen: weitere.map(r => ({
        ...abb(r),
        lease_id: Number(r.lease_id),
        lease_number: r.lease_number,
        lease_status: r.lease_status,
        lease_start: r.start_date ? String(r.start_date).slice(0, 10) : null,
        lease_end: r.end_date ? String(r.end_date).slice(0, 10) : null,
        lease_termination: r.termination_date ? String(r.termination_date).slice(0, 10) : null,
        lease_move_out: r.actual_move_out ? String(r.actual_move_out).slice(0, 10) : null,
      })),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Assets (Immobilien) — Proxy to Core (Sprint 5.5a-1) ─────────────────────
// All /api/assets/* routes are proxied to Core (18789) via trust-boundary.
// Reads pass through with auth only. Mutations require session + CSRF.

// ── Belegarchiv: archivierte Rechnung ausliefern ───────────────────────────
//
// Dieselbe Mechanik wie bei den Wiki-Anhaengen: Die Metadaten kommen vom Core,
// die Datei schickt der Dashboard-Server selbst. Der Pfad wird gegen das
// Belegverzeichnis geprueft — ohne diese Pruefung waere jeder Pfad im Dateisystem
// erreichbar, sobald jemand eine Verknuepfung anlegen kann.
const BELEG_DIR = path.join(HOME, '.openclaw/workspace/artifacts/personal/assets/belege');

app.get('/api/belege/:linkCode', requireSession, async (req, res) => {
  const code = String(req.params.linkCode || '');
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(code)) {
    return res.status(400).json({ error: 'Ungültiger Code' });
  }
  try {
    const core = await fetch(`${CORE_BASE}/api/links/by-code/${encodeURIComponent(code)}`, {
      headers: { Authorization: `Bearer ${CORE_SERVICE_TOKEN}` },
    });
    if (!core.ok) return res.status(core.status).json({ error: 'Beleg nicht gefunden' });
    const link = await core.json();
    const relOrAbs = link.localPath || link.local_path;
    if (!relOrAbs) return res.status(404).json({ error: 'Keine lokale Datei zu dieser Verknüpfung' });

    const absPath = path.resolve(relOrAbs);
    if (absPath !== BELEG_DIR && !absPath.startsWith(BELEG_DIR + path.sep)) {
      return res.status(400).json({ error: 'Pfad außerhalb des Belegverzeichnisses' });
    }
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'Datei nicht vorhanden' });

    res.setHeader('Content-Type', absPath.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.setHeader('Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(path.basename(absPath))}`);
    res.sendFile(absPath);
  } catch (e) {
    console.error(`[dashboard] Beleg ${code}: ${e.message}`);
    res.status(502).json({ error: 'Core nicht erreichbar', detail: e.message });
  }
});

app.get('/api/assets/*', requireSession, proxyToCore);
app.post('/api/assets/*', requireSession, requireCsrf, proxyToCore);
app.patch('/api/assets/*', requireSession, requireCsrf, proxyToCore);
app.put('/api/assets/*', requireSession, requireCsrf, proxyToCore);
app.delete('/api/assets/*', requireSession, requireCsrf, proxyToCore);

// ── API: Private Equity (Beteiligungsstruktur, nur lesen) ─────────────────────
/* Owner-Freigabe 29.11.2026 16:12 „Freigabe Beteiligungsstruktur Schritt 2“:
   investments.json ist jetzt die Beteiligungsstruktur (schema
   beteiligungsstruktur-v1, siehe pe-struktur.mjs). Das Dashboard liest nur;
   gepflegt wird per Freigabe. Die früheren Anlege-/Bewertungs-Routen sind
   deshalb entfernt, Schreibversuche bekommen 405 mit Begründung — sonst
   könnte ein alter Browser-Tab die Struktur mit dem Listenformat überschreiben. */

/** Liest die Ablage und unterscheidet: nicht eingerichtet / Fehler / altes Format / Struktur. */
function lesePEStruktur() {
  const ablage = path.relative(HOME, PE_FILE);
  if (!fs.existsSync(PE_FILE)) return { zustand: 'nicht_eingerichtet', ablage, stand: null };
  let daten;
  try {
    daten = JSON.parse(fs.readFileSync(PE_FILE, 'utf8'));
  } catch (e) {
    return { zustand: 'fehler', ablage, stand: null, grund: 'Die Ablage ist kein gültiges JSON: ' + e.message };
  }
  const stand = (() => { try { return fs.statSync(PE_FILE).mtime.toISOString(); } catch { return null; } })();
  if (Array.isArray(daten)) return { zustand: 'altes_format', ablage, stand, anzahl: daten.length };
  const pruefung = pruefeStruktur(daten);
  if (!pruefung.ok) return { zustand: 'fehler', ablage, stand, grund: pruefung.fehler.join(' ') };
  return {
    zustand: 'daten', ablage, stand,
    struktur: daten,
    mermaid: mermaidAusStruktur(daten),
    tabelle: tabelleAusStruktur(daten),
  };
}

app.get('/api/pe', auth, (req, res) => {
  try { res.json(lesePEStruktur()); } catch (e) { res.status(500).json({ error: e.message }); }
});

/* Alter Zustands-Endpunkt (E4, 10.10.2026) bleibt als Kurzform erhalten. */
app.get('/api/pe-zustand', auth, (req, res) => {
  const { zustand, ablage, stand, grund } = lesePEStruktur();
  res.json({ zustand, ablage, stand, grund });
});

app.all(['/api/pe', '/api/pe/*'], auth, (req, res) => {
  res.status(405).json({ error: 'Beteiligungsstruktur nur lesen – Pflege per Owner-Freigabe.' });
});

/* Pause: die Trading-Schnittstellen antworten mit einem klaren Hinweis statt eines Netzfehlers. */
app.use('/api/trading', (req, res, next) => (tradingPausiert() ? res.status(503).json({ error: `Trading ${TRADING_PAUSE_TEXT}` }) : next()));

// ── Trading Proxy ────────────────────────────────────────────────────────────

const TRADING_URL = 'http://127.0.0.1:18793';

app.get('/api/trading/status', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/status`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.json({ connected: false, error: 'Service nicht erreichbar' });
  }
});

app.get('/api/trading/watchlist', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/watchlist`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.json([]);
  }
});

app.post('/api/trading/watchlist', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.status(503).json({ error: 'Service nicht erreichbar' });
  }
});

app.delete('/api/trading/watchlist/:symbol', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/watchlist/${req.params.symbol}`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.status(503).json({ error: 'Service nicht erreichbar' });
  }
});

app.get('/api/trading/strategies', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/strategies`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.json({});
  }
});

// ── Trading Universe Proxy ────────────────────────────────────────────────────

app.get('/api/trading/universe', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/universe`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.json({ symbols: [], lastBuild: '', totalScanned: 0 });
  }
});

app.get('/api/trading/universe/config', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/universe/config`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.json({});
  }
});

app.put('/api/trading/universe/config', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/universe/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.status(503).json({ error: 'Service nicht erreichbar' });
  }
});

app.get('/api/trading/universe/scan', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/universe/scan`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.json([]);
  }
});

app.post('/api/trading/universe/scan', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/universe/scan`, {
      method: 'POST',
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.status(503).json({ error: 'Scan fehlgeschlagen oder Timeout' });
  }
});

app.get('/api/trading/universe/top', auth, async (req, res) => {
  try {
    const r = await fetch(`${TRADING_URL}/universe/top`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return res.status(r.status).json({ error: await r.text() });
    res.json(await r.json());
  } catch {
    res.json([]);
  }
});

// ── API: System Status Widget ────────────────────────────────────────────────

let _statusCache = { data: null, ts: 0 };
const STATUS_CACHE_TTL = 30_000; // 30s

app.get('/api/dashboard/status', auth, async (_req, res) => {
  try {
    if (_statusCache.data && Date.now() - _statusCache.ts < STATUS_CACHE_TTL) {
      // P1-1: Cache-Alter mitliefern, damit die Oberflaeche einen 30 Sekunden
      // alten Zwischenspeicher nicht als Live-Messung darstellt.
      return res.json({ ..._statusCache.data, _cache_alter_s: Math.round((Date.now() - _statusCache.ts) / 1000) });
    }
    const r = await fetch('http://127.0.0.1:18789/api/system-status', {
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`Core returned ${r.status}`);
    const data = await r.json();
    _statusCache = { data, ts: Date.now() };
    res.json({ ...data, _cache_alter_s: 0 });
  } catch (e) {
    // Veralteten Zwischenspeicher ausliefern, aber ausdruecklich als veraltet
    // kennzeichnen — sonst erscheint ein Ausfall als Erfolg.
    if (_statusCache.data) {
      return res.json({
        ..._statusCache.data,
        _stale: true,
        _cache_alter_s: Math.round((Date.now() - _statusCache.ts) / 1000),
        _fehler: 'Core-Statusquelle nicht erreichbar',
      });
    }
    res.status(503).json({ error: e.message });
  }
});

// ── API: Agentenübersicht (P2-10, Owner-Entscheidung Nr. 5) ─────────────────
//
// Lesender Proxy auf die n8n-REST-API. Alles, was hier zurückkommt, ist
// zusammengestellt — die Rohantwort von n8n geht NICHT an den Browser:
// sie enthält die vollständigen Workflow-Definitionen samt Knotenparametern,
// und dort können Zugangsdaten stehen.
//
// Kein Schreibzugriff: weder Aktivieren noch Ausführen. Kein GRANT auf die
// n8n-Datenbank (die ist für den `openclaw`-User bewusst gesperrt).

const N8N_BASIS = 'http://127.0.0.1:5678/api/v1';

async function n8nLesen(pfad) {
  if (!N8N_API_KEY) throw new Error('N8N_API_KEY ist nicht konfiguriert');
  const r = await fetch(N8N_BASIS + pfad, {
    headers: { 'X-N8N-API-KEY': N8N_API_KEY, 'Accept': 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error('n8n antwortete mit ' + r.status);
  return r.json();
}

/* Zeitplan eines Schedule-Trigger-Knotens in einen Satz übersetzen.
   n8n legt die Regel als `rule.interval` ab; ohne `field` gilt „täglich". */
function n8nZeitplanText(knoten) {
  const regeln = [];
  for (const n of knoten || []) {
    if (!String(n.type || '').includes('scheduleTrigger')) continue;
    for (const i of (n.parameters?.rule?.interval || [])) {
      const stunde = i.triggerAtHour;
      const minute = i.triggerAtMinute;
      if (i.field === 'cronExpression' && i.expression) {
        regeln.push('Zeitplan ' + i.expression);
      } else if (stunde !== undefined) {
        regeln.push('täglich ' + String(stunde).padStart(2, '0') + ':'
          + String(minute || 0).padStart(2, '0'));
      } else if (i.field) {
        regeln.push('Intervall ' + i.field);
      }
    }
  }
  return regeln.length ? regeln.join(', ') : null;
}

app.get('/api/agents/workflows', auth, async (_req, res) => {
  const antwort = {
    workflows: null,
    workflows_fehler: null,
    ausfuehrungen: null,
    ausfuehrungen_fehler: null,
    freigaben: null,
    freigaben_fehler: null,
    abgerufen: new Date().toISOString(),
  };

  try {
    const d = await n8nLesen('/workflows');
    const liste = Array.isArray(d) ? d : (d.data || []);
    antwort.workflows = liste.map(w => ({
      id: w.id,
      name: w.name,
      aktiv: w.active === true,
      archiviert: w.isArchived === true,
      geaendert: w.updatedAt || null,
      erstellt: w.createdAt || null,
      /* `triggerCount` ist n8ns Zähler der AKTIVEN Trigger, nicht der Läufe. */
      aktive_trigger: typeof w.triggerCount === 'number' ? w.triggerCount : null,
      zeitplan: n8nZeitplanText(w.nodes),
      knoten: Array.isArray(w.nodes) ? w.nodes.length : null,
      marken: (w.tags || []).map(t => t.name || String(t)),
    }));
  } catch (e) {
    antwort.workflows_fehler = e.message;
  }

  try {
    const d = await n8nLesen('/executions?limit=20');
    const liste = Array.isArray(d) ? d : (d.data || []);
    antwort.ausfuehrungen = liste.map(a => ({
      id: a.id,
      workflow_id: a.workflowId ?? null,
      status: a.status || null,
      gestartet: a.startedAt || null,
      beendet: a.stoppedAt || null,
      modus: a.mode || null,
    }));
  } catch (e) {
    antwort.ausfuehrungen_fehler = e.message;
  }

  /* Offene Freigaben kommen NICHT aus n8n, sondern aus der eigenen Tabelle
     `approval_tokens`. Nur Zählwerte und Zeitpunkte — kein Token, kein Inhalt. */
  if (dbPool) {
    try {
      const { rows } = await dbPool.query(
        `SELECT count(*) FILTER (WHERE used_at IS NULL AND superseded_at IS NULL AND expires_at > now()) AS offen,
                count(*) FILTER (WHERE used_at IS NOT NULL) AS verwendet,
                count(*) AS gesamt,
                max(created_at) AS letzte
           FROM approval_tokens`);
      const r = rows[0] || {};
      antwort.freigaben = {
        offen: Number(r.offen || 0),
        verwendet: Number(r.verwendet || 0),
        gesamt: Number(r.gesamt || 0),
        letzte: r.letzte ? new Date(r.letzte).toISOString() : null,
      };
    } catch (e) {
      antwort.freigaben_fehler = e.message;
    }
  } else {
    antwort.freigaben_fehler = 'Keine Datenbankverbindung konfiguriert';
  }

  res.json(antwort);
});

// ── API: Tagesuebersicht — Umfeld (Standort, Sonne/Mond, Wetter) ────────────
//
// P2-5. Dieser Endpunkt liefert AUSSCHLIESSLICH die drei Angaben, fuer die es
// im Dashboard bisher keine Quelle gab. Alle uebrigen Bausteine der
// Tagesuebersicht (Kalender, Gesundheitswarnungen, TUeV-Fristen,
// Nebenkosten, Datenquellen-Status) holt der Browser aus den BEREITS
// vorhandenen Endpunkten — es gibt deshalb keinen sammelnden `/api/heute`
// und keinen neuen Datenspeicher.
//
// Standort und Astronomie stammen aus denselben Quellen wie das
// Telegram-Briefing (`location_events` in `openclaw_core`, suncalc, derselbe
// Open-Meteo-Aufruf). Nur so zeigen Briefing und Dashboard denselben Tag
// gleich an — dasselbe Prinzip wie bei der Kalender-Zeitlogik aus P1-5.
//
// Lesend. Kein Schluessel noetig: Open-Meteo braucht keinen.

const HEUTE_ORT_FALLBACK = { lat: 47.9838, lon: 8.8234, label: 'Tuttlingen', quelle: 'Vorgabewert' };

/* Zwischenspeicher fuer den Wetterabruf. Ohne ihn fragt jeder Seitenaufruf
   Open-Meteo erneut; die Werte aendern sich dort im Viertelstundenraster. */
let _wetterCache = { schluessel: '', daten: null, ts: 0 };
const WETTER_CACHE_TTL = 10 * 60_000;

const WMO_TEXTE = {
  0: 'klar', 1: 'überwiegend klar', 2: 'leicht bewölkt', 3: 'bewölkt',
  45: 'Nebel', 48: 'Reifnebel',
  51: 'leichter Niesel', 53: 'Niesel', 55: 'starker Niesel',
  56: 'gefrierender Niesel', 57: 'starker gefrierender Niesel',
  61: 'leichter Regen', 63: 'Regen', 65: 'starker Regen',
  66: 'gefrierender Regen', 67: 'starker gefrierender Regen',
  71: 'leichter Schneefall', 73: 'Schneefall', 75: 'starker Schneefall',
  77: 'Schneegriesel',
  80: 'Regenschauer', 81: 'starke Schauer', 82: 'Sturzregen',
  85: 'Schneeschauer', 86: 'starke Schneeschauer',
  95: 'Gewitter', 96: 'Gewitter mit Hagel', 99: 'starkes Hagelgewitter',
};

function wmoText(code) {
  return WMO_TEXTE[code] ?? ('Wettercode ' + code);
}

async function heuteOrt() {
  if (!dbPool) return { ...HEUTE_ORT_FALLBACK, stand: null };
  try {
    const { rows } = await dbPool.query(
      'SELECT lat::float AS lat, lon::float AS lon, label, recorded_at FROM location_events ORDER BY recorded_at DESC LIMIT 1'
    );
    if (!rows.length) return { ...HEUTE_ORT_FALLBACK, stand: null };
    const r = rows[0];
    return {
      lat: r.lat, lon: r.lon, label: r.label || HEUTE_ORT_FALLBACK.label,
      quelle: 'location_events', stand: r.recorded_at ? new Date(r.recorded_at).toISOString() : null,
    };
  } catch {
    return { ...HEUTE_ORT_FALLBACK, stand: null };
  }
}

/* Dieselbe Mondphasen-Benennung wie im Briefing (executive-agent/index.ts). */
function mondBenennung(phase) {
  if (phase < 0.03 || phase >= 0.97) return { icon: '🌑', name: 'Neumond' };
  if (phase < 0.22) return { icon: '🌒', name: 'Zunehmende Sichel' };
  if (phase < 0.28) return { icon: '🌓', name: 'Erstes Viertel' };
  if (phase < 0.47) return { icon: '🌔', name: 'Zunehmender Mond' };
  if (phase < 0.53) return { icon: '🌕', name: 'Vollmond' };
  if (phase < 0.72) return { icon: '🌖', name: 'Abnehmender Mond' };
  if (phase < 0.78) return { icon: '🌗', name: 'Letztes Viertel' };
  return { icon: '🌘', name: 'Abnehmende Sichel' };
}

function heuteAstro(jetzt, lat, lon) {
  const uhr = (d) => (d && !Number.isNaN(d.getTime())
    ? new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
    : null);
  const sonne = SunCalc.getTimes(jetzt, lat, lon);
  const mondZeiten = SunCalc.getMoonTimes(jetzt, lat, lon);
  const mond = SunCalc.getMoonIllumination(jetzt);
  const benannt = mondBenennung(mond.phase);
  return {
    sonnenaufgang: uhr(sonne.sunrise),
    sonnenuntergang: uhr(sonne.sunset),
    tageslaenge_min: (sonne.sunrise && sonne.sunset && !Number.isNaN(sonne.sunrise.getTime()))
      ? Math.round((sonne.sunset - sonne.sunrise) / 60000) : null,
    mondaufgang: uhr(mondZeiten.rise),
    monduntergang: uhr(mondZeiten.set),
    mond_symbol: benannt.icon,
    mond_phase: benannt.name,
    mond_beleuchtung: Math.round(mond.fraction * 100),
  };
}

async function heuteWetter(lat, lon) {
  const schluessel = lat.toFixed(3) + ',' + lon.toFixed(3);
  if (_wetterCache.daten && _wetterCache.schluessel === schluessel
      && Date.now() - _wetterCache.ts < WETTER_CACHE_TTL) {
    return { ..._wetterCache.daten, cache_alter_s: Math.round((Date.now() - _wetterCache.ts) / 1000) };
  }
  const url = 'https://api.open-meteo.com/v1/forecast'
    + '?latitude=' + lat + '&longitude=' + lon
    + '&current=temperature_2m,weather_code,pressure_msl,wind_speed_10m'
    + '&hourly=precipitation,pressure_msl&forecast_hours=24&past_hours=3'
    + '&daily=temperature_2m_max,temperature_2m_min,weather_code,wind_speed_10m_max,precipitation_sum,uv_index_max'
    + '&timezone=Europe%2FBerlin&forecast_days=3';
  const r = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!r.ok) throw new Error('Open-Meteo antwortete mit ' + r.status);
  const d = await r.json();
  const t = d.daily || {};
  const tage = [0, 1, 2].map(i => ({
    datum: t.time?.[i] ?? null,
    min: t.temperature_2m_min?.[i] != null ? Math.round(t.temperature_2m_min[i]) : null,
    max: t.temperature_2m_max?.[i] != null ? Math.round(t.temperature_2m_max[i]) : null,
    text: wmoText(t.weather_code?.[i] ?? 0),
    wind: t.wind_speed_10m_max?.[i] != null ? Math.round(t.wind_speed_10m_max[i]) : null,
    regen_mm: t.precipitation_sum?.[i] != null ? Math.round(t.precipitation_sum[i] * 10) / 10 : null,
    uv: t.uv_index_max?.[i] != null ? Math.round(t.uv_index_max[i] * 10) / 10 : null,
  }));
  /* Druckentwicklung aus den Stundenwerten (3 h zurueck bis jetzt) — dieselbe
     Schwelle wie im Briefing. */
  const druckReihe = d.hourly?.pressure_msl || [];
  let druckTrend = 'stabil';
  if (druckReihe.length >= 4) {
    const diff = druckReihe[druckReihe.length - 1] - druckReihe[0];
    if (diff > 1.5) druckTrend = 'steigend';
    else if (diff < -1.5) druckTrend = 'fallend';
  }
  /* Erste Stunde mit Niederschlag im Vorhersagefenster. */
  let regenAb = null;
  const niederschlag = d.hourly?.precipitation || [];
  const zeiten = d.hourly?.time || [];
  for (let i = 0; i < niederschlag.length; i++) {
    if (niederschlag[i] > 0) { regenAb = String(zeiten[i] || '').slice(11, 16) || null; break; }
  }
  const daten = {
    jetzt_grad: d.current?.temperature_2m != null ? Math.round(d.current.temperature_2m) : null,
    jetzt_text: wmoText(d.current?.weather_code ?? 0),
    jetzt_wind: d.current?.wind_speed_10m != null ? Math.round(d.current.wind_speed_10m) : null,
    gemessen: d.current?.time || null,
    druck_hpa: d.current?.pressure_msl != null ? Math.round(d.current.pressure_msl) : null,
    druck_trend: druckTrend,
    regen_ab: regenAb,
    tage,
    abgerufen: new Date().toISOString(),
    quelle: 'Open-Meteo',
  };
  _wetterCache = { schluessel, daten, ts: Date.now() };
  return { ...daten, cache_alter_s: 0 };
}

app.get('/api/heute/umfeld', auth, async (_req, res) => {
  const jetzt = new Date();
  const ort = await heuteOrt();
  let astro = null;
  let astroFehler = null;
  try { astro = heuteAstro(jetzt, ort.lat, ort.lon); }
  catch (e) { astroFehler = e.message; }
  let wetter = null;
  let wetterFehler = null;
  try { wetter = await heuteWetter(ort.lat, ort.lon); }
  catch (e) { wetterFehler = e.message; }
  res.json({
    zeitpunkt: jetzt.toISOString(),
    zone: 'Europe/Berlin',
    ort,
    astro,
    astro_fehler: astroFehler,
    wetter,
    wetter_fehler: wetterFehler,
  });
});

// ── Wiki (Nuveon-Ablösung) ──────────────────────────────────────────────────
//
// Aufteilung:
//   JSON-Routen        → proxyToCore (Core besitzt die Geschäftslogik)
//   Seitenansicht      → eigener Handler, weil Markdown hier serverseitig
//                        gerendert und saniert wird (Darstellung ist Aufgabe
//                        des Dashboards, nicht des Core)
//   Anhänge (binär)    → direkt vom Dateisystem, weil proxyToCore nur
//                        JSON/Text überträgt
//
// Auth: jede Route liegt hinter requireSession bzw. auth (Dashboard-Token).
// Ohne Token liefert jede Wiki-Route 401 — auch Datei-Downloads und Vorschauen.

const WIKI_DIR = path.join(HOME, '.openclaw/workspace/artifacts/personal/wiki');
const wikiUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

/**
 * Markdown → HTML, serverseitig gerendert und saniert.
 *
 * sanitize-html arbeitet mit einer Erlaubnisliste: alles nicht Genannte fällt
 * weg. Damit sind Skript, Event-Handler und fremde Protokolle ausgeschlossen,
 * auch wenn im Wiki-Text HTML steht (JSPWiki-Seiten enthalten teils HTML).
 */
function renderWikiMarkdown(markdown) {
  let rawHtml = marked.parse(String(markdown ?? ''), { gfm: true, breaks: false });

  // Tabellen aus dem Quellwiki haben oft keine Kopfzeile; der Konverter erzeugt
  // dann eine leere, weil Markdown eine verlangt. Hier wird sie ausgezeichnet,
  // damit die Stilvorlage sie ohne :has()-Selektor ausblenden kann.
  rawHtml = rawHtml.replace(
    /<thead>\s*<tr>(?:\s*<th[^>]*>\s*<\/th>)+\s*<\/tr>\s*<\/thead>/g,
    (treffer) => treffer.replace('<tr>', '<tr class="wiki-leerer-kopf">'),
  );

  return sanitizeHtml(rawHtml, {
    allowedTags: [
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr',
      'strong', 'em', 'del', 'code', 'pre', 'blockquote',
      'ul', 'ol', 'li', 'a', 'img',
      'table', 'thead', 'tbody', 'tr', 'th', 'td',
    ],
    allowedAttributes: {
      a: ['href', 'title'],
      img: ['src', 'alt', 'title'],
      td: ['align'],
      th: ['align'],
      // Nur die eine Klasse, mit der eine leere Kopfzeile markiert wird —
      // keine freie Klassenvergabe aus dem Seiteninhalt.
      tr: ['class'],
    },
    allowedClasses: { tr: ['wiki-leerer-kopf'] },
    // Keine javascript:- oder data:-URLs; relative Wiki-Links bleiben erlaubt.
    allowedSchemes: ['http', 'https', 'mailto', 'ftp'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
  });
}

/** Lesende Core-Anfrage aus einem eigenen Handler heraus. */
async function wikiCoreGet(req, corePath) {
  const session = req.dashboardSession;
  const res = await fetch(CORE_BASE + corePath, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${CORE_SERVICE_TOKEN}`,
      'X-Actor': session ? session.actor : 'dashboard',
      'X-Request-ID': randomUUID(),
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const WIKI_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

/** Dateiname für Dateisystemzugriffe absichern (kein Pfadausbruch). */
function safeWikiFilename(name) {
  const value = String(name ?? '');
  if (!value || value.length > 255) return null;
  if (value.includes('/') || value.includes('\\')) return null;
  if (value === '.' || value === '..' || value.startsWith('.')) return null;
  // Steuerzeichen U+0000 bis U+001F sind in Dateinamen nicht zulaessig.
  if (/[\u0000-\u001f]/.test(value)) return null;
  return value;
}

// JSON-Routen: Liste, Suche, Kategorien, Kennzahlen, Revisionen
// Systemhandbuch (Tab „System", Owner-Auftrag 28.11.2026): nur lesen, Quelle
// executive-agent/docs/SYSTEMHANDBUCH.md, gerendert und saniert in handbuch.mjs.
app.get('/api/system/handbuch', requireSession, (req, res) => {
  try {
    res.json(ladeHandbuch());
  } catch (e) {
    res.status(500).json({ error: 'Systemhandbuch nicht lesbar', detail: String(e?.code || e?.message || e).slice(0, 80) });
  }
});

app.get('/api/wiki/pages', requireSession, proxyToCore);

// Morgen- und Abendbriefing (26.10.2026): nur lesend, Daten aus dem Core.
/* Stand im Seitenkopf (Owner 07.12.2026): wann kam zuletzt wirklich etwas Neues an — neuer Bankumsatz
   (Import), neue Mail/neues Dokument (vom Sekretariat erfasst), neue Chatnachricht. Nur lesend. */
/* Oberflächenstand: jüngste Änderung an index.html und public/js beim Start (Neustart nach jeder
   Auslieferung). Der Browser lädt bei neuem Stand selbst neu (auffrischen.js, Owner 09.12.2026). */
const OBERFLAECHE_STAND = (() => {
  try {
    const pub = path.join(__dirname, 'public');
    const dateien = [path.join(pub, 'index.html'), ...['js', 'css'].flatMap((d) => fs.readdirSync(path.join(pub, d)).map((f) => path.join(pub, d, f)))];
    return new Date(Math.max(...dateien.map((f) => fs.statSync(f).mtimeMs))).toISOString();
  } catch { return null; }
})();

app.get('/api/stand', requireSession, async (_req, res) => {
  if (!dbPool) return res.status(503).json({ error: 'Datenbank nicht verbunden' });
  try {
    const { rows } = await dbPool.query(`
      SELECT (SELECT max(imported_at) FROM banking_transactions) AS bank,
             (SELECT max((daten->'kette'->>'erfasst')::timestamptz) FROM sek_elemente
               WHERE daten->'kette'->>'erfasst' ~ '^\\d{4}-\\d{2}-\\d{2}T') AS post,
             (SELECT max(created_at) FROM conversation_log) AS chat`);
    const r = rows[0] || {};
    const quellen = [
      { name: 'Bank', zeit: r.bank }, { name: 'Mail/Dokument', zeit: r.post }, { name: 'Chat', zeit: r.chat },
    ].map((q) => ({ name: q.name, zeit: q.zeit ? new Date(q.zeit).toISOString() : null }));
    const zeiten = quellen.map((q) => q.zeit).filter(Boolean).sort();
    res.json({ stand: zeiten.length ? zeiten[zeiten.length - 1] : null, quellen, oberflaeche: OBERFLAECHE_STAND });
  } catch (e) {
    console.error(`[dashboard] /api/stand: ${e.message}`);
    res.status(500).json({ error: 'Stand nicht lesbar' });
  }
});

app.get('/api/briefing', requireSession, proxyToCore);
/* Bereich Familie (Owner-Auftrag 29.11.2026): nur lesen, Daten und Logik im Core (modules/familie). */
app.get('/api/familie', requireSession, proxyToCore);

/* Sekretariat (Owner-Entscheidung 03.12.2026, Pilot): Vorgänge, Verlauf, Freigabe.
   Logik im Core (modules/sekretariat). Lesen hinter Sitzung, Schreiben zusätzlich
   hinter CSRF; X-Approval-Token reicht proxyToCore durch. */
/* Original eines Vorgangselements als Datei (Owner 03.12.2026): proxyToCore reicht nur JSON/Text
   durch und würde ein PDF zerstören — hier die Bytes unverändert, Typ und Dateiname vom Core. */
app.get('/api/sekretariat/elemente/:id/datei', requireSession, async (req, res) => {
  const session = req.dashboardSession;
  if (!/^[md]-[0-9a-f]{6,16}$/.test(req.params.id)) return res.status(400).json({ error: 'Element-Kennung ungültig' });
  try {
    const anhang = Number(req.query.anhang) || '';
    const coreRes = await fetch(`${CORE_BASE}/api/sekretariat/elemente/${req.params.id}/datei${anhang ? `?anhang=${anhang}` : ''}`, {
      headers: { Authorization: `Bearer ${CORE_SERVICE_TOKEN}`, 'X-Actor': session.actor, 'X-Dashboard-Session-ID': session.id },
      signal: AbortSignal.timeout(90_000),
    });
    if (!coreRes.ok) return res.status(coreRes.status).json(await coreRes.json().catch(() => ({ error: `HTTP ${coreRes.status}` })));
    for (const h of ['content-type', 'content-disposition', 'content-security-policy', 'x-content-type-options']) {
      const w = coreRes.headers.get(h); if (w) res.setHeader(h, w);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(await coreRes.arrayBuffer()));
  } catch (e) {
    res.status(502).json({ error: 'Original nicht abrufbar' });
  }
});
// ── Reiseteilnehmer-Register (Owner 05.12.2026) ───────────────────────────
// Pass- und Vielfliegerdaten: nur hinter Sitzung, Änderungen hinter CSRF.
// Die Passkopie hat eigene Routen, weil proxyToCore nur JSON/Text überträgt
// und express.json() global bei 100 kB endet: Hochladen kommt als Rohdaten
// (Content-Type application/octet-stream, vom JSON-Parser unberührt) und geht
// als Base64 an den Core; Ausliefern dekodiert die Core-Antwort wieder.
const REISETEILNEHMER_ID = /^[a-z][a-z0-9-]{1,30}$/;
app.post('/api/reiseteilnehmer/person/:id/:art(passkopie|ausweiskopie)', requireSession, requireCsrf,
  express.raw({ type: () => true, limit: '9mb' }), async (req, res) => {
    if (!REISETEILNEHMER_ID.test(req.params.id)) return res.status(400).json({ error: 'Kürzel ungültig' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Datei fehlt' });
    try {
      const coreRes = await fetch(`${CORE_BASE}/api/reiseteilnehmer/person/${req.params.id}/${req.params.art}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${CORE_SERVICE_TOKEN}`, 'Content-Type': 'application/json', 'X-Actor': req.dashboardSession.actor },
        body: JSON.stringify({ base64: req.body.toString('base64') }),
        signal: AbortSignal.timeout(60_000),
      });
      res.status(coreRes.status).json(await coreRes.json().catch(() => ({ error: `HTTP ${coreRes.status}` })));
    } catch (e) {
      res.status(502).json({ error: 'Core nicht erreichbar' });
    }
  });
app.get('/api/reiseteilnehmer/person/:id/:art(passkopie|ausweiskopie)', requireSession, async (req, res) => {
  if (!REISETEILNEHMER_ID.test(req.params.id)) return res.status(400).json({ error: 'Kürzel ungültig' });
  try {
    const coreRes = await fetch(`${CORE_BASE}/api/reiseteilnehmer/person/${req.params.id}/${req.params.art}`, {
      headers: { Authorization: `Bearer ${CORE_SERVICE_TOKEN}`, 'X-Actor': req.dashboardSession.actor },
      signal: AbortSignal.timeout(60_000),
    });
    const d = await coreRes.json().catch(() => ({}));
    if (!coreRes.ok) return res.status(coreRes.status).json(d);
    const erlaubt = ['application/pdf', 'image/jpeg', 'image/png'];
    res.setHeader('Content-Type', erlaubt.includes(d.typ) ? d.typ : 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${String(d.name).replace(/[^a-z0-9.-]/gi, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');   // wie Sekretariat-Originale
    res.send(Buffer.from(String(d.base64 || ''), 'base64'));
  } catch (e) {
    res.status(502).json({ error: 'Kopie nicht abrufbar' });
  }
});
app.get('/api/reiseteilnehmer', requireSession, proxyToCore);
app.put('/api/reiseteilnehmer/*', requireSession, requireCsrf, proxyToCore);
app.delete('/api/reiseteilnehmer/*', requireSession, requireCsrf, proxyToCore);

app.get('/api/sekretariat/*', requireSession, proxyToCore);
app.post('/api/sekretariat/*', requireSession, requireCsrf, proxyToCore);
/* Global Snow Monitor (Owner-Auftrag 30.11.2026): Daten und Logik im Core (modules/snow).
   Lesen hinter der Sitzung, Einstellungen ändern zusätzlich hinter CSRF (Audit im Core). */
/* Snow Monitor v2 (02.12.2026): zwei Darstellungs-Endpunkte im Dashboard selbst
   (snow-darstellung.mjs). Sie stehen VOR der Weiterleitung, sonst fängt
   /api/snow/* sie ab. Kalender nur lesend; Leitgebiete sind eine reine
   Darstellungswahl (Datei neben den Core-Einstellungen), Änderung hinter CSRF. */
const SNOW_LEITGEBIETE_DATEI = path.join(HOME, '.openclaw/workspace/artifacts/personal/snow/dashboard-leitgebiete.json');
app.get('/api/snow/kalender', requireSession, async (req, res) => {
  if (!dbPool) return res.status(503).json({ error: 'Datenbank nicht konfiguriert' });
  try {
    res.set('Cache-Control', 'no-store').json(await snowKalenderLesen(dbPool, req.query || {}));
  } catch (e) {
    console.error('[snow/kalender]', e?.message || e);
    res.status(500).json({ error: 'Schneekalender nicht lesbar' });
  }
});
app.get('/api/snow/leitgebiete', requireSession, (req, res) => {
  res.set('Cache-Control', 'no-store').json({ leitgebiete: snowLeitgebieteLesen(SNOW_LEITGEBIETE_DATEI) });
});
app.put('/api/snow/leitgebiete', requireSession, requireCsrf, (req, res) => {
  try {
    const vorher = snowLeitgebieteLesen(SNOW_LEITGEBIETE_DATEI);
    const nachher = snowLeitgebieteSchreiben(SNOW_LEITGEBIETE_DATEI, req.body?.leitgebiete);
    // Nachvollziehbarkeit: wer/wann/vorher/nachher im Journal (keine sensiblen Daten)
    console.log('[snow/leitgebiete] geändert', JSON.stringify({ at: new Date().toISOString(), vorher, nachher }));
    res.json({ leitgebiete: nachher });
  } catch (e) {
    console.error('[snow/leitgebiete]', e?.message || e);
    res.status(500).json({ error: 'Leitgebiete nicht gespeichert' });
  }
});
/* v2b (02.12.2026): Skifenster-Band und Rangwanderung (nur SELECT). */
app.get('/api/snow/skifenster/:gebiet', requireSession, async (req, res) => {
  if (!dbPool) return res.status(503).json({ error: 'Datenbank nicht konfiguriert' });
  try {
    const d = await snowSkifensterLesen(dbPool, String(req.params.gebiet));
    if (!d) return res.status(404).json({ error: 'Gebiet unbekannt' });
    res.set('Cache-Control', 'no-store').json(d);
  } catch (e) { console.error('[snow/skifenster]', e?.message || e); res.status(500).json({ error: 'Skifenster nicht lesbar' }); }
});
app.get('/api/snow/rangverlauf', requireSession, async (req, res) => {
  if (!dbPool) return res.status(503).json({ error: 'Datenbank nicht konfiguriert' });
  try { const v = await snowRangverlaufLesen(dbPool); res.set('Cache-Control', 'no-store').json(snowRangwanderung(v, 10)); }
  catch (e) { console.error('[snow/rangverlauf]', e?.message || e); res.status(500).json({ error: 'Rangverlauf nicht lesbar' }); }
});
/* Kachel-Proxy der Pistenkarte (v2b). Nur `auth` (Token), keine Sitzung je Kachel –
   sonst legte jede der bis zu 30 Kacheln einer Ansicht eine eigene Sitzung an.
   Grenzen (Zoom 11–15, 0,6°-Rechteck um ein Gebiet) in snow-darstellung.mjs. */
const SNOW_KACHEL_ORDNER = path.join(HOME, '.openclaw/workspace/artifacts/personal/snow/kacheln');
const snowKachel = snowKachelDienst({ ordner: SNOW_KACHEL_ORDNER, holen: snowHolenMitFetch, max: 4 });
let snowGebietKoordinaten = { stand: 0, liste: [] };
async function snowKoordinaten() {
  if (Date.now() - snowGebietKoordinaten.stand < 3600e3 && snowGebietKoordinaten.liste.length) return snowGebietKoordinaten.liste;
  const { rows } = await dbPool.query(`SELECT (stammdaten->>'lat')::float AS lat, (stammdaten->>'lon')::float AS lon FROM snow_gebiete`);
  snowGebietKoordinaten = { stand: Date.now(), liste: rows };
  return rows;
}
app.get('/api/snow/kacheln/:ebene/:z/:x/:y.png', auth, async (req, res) => {
  const z = Number(req.params.z); const x = Number(req.params.x); const y = Number(req.params.y);
  try {
    if (!dbPool || !snowKachelErlaubt(req.params.ebene, z, x, y, await snowKoordinaten())) {
      snowKachelStatistik.abgelehnt++;
      return res.status(404).json({ error: 'Kachel außerhalb der Skigebiete' });
    }
    const k = await snowKachel(req.params.ebene, z, x, y);
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400', 'X-Kachel': k.quelle });
    res.send(k.buffer);
  } catch (e) { console.error('[snow/kacheln]', e?.message || e); res.status(500).json({ error: 'Kachel nicht lieferbar' }); }
});
app.get('/api/snow/*', requireSession, proxyToCore);
/* Reiter „Mein Jahr“ (Owner 30.12.2026): Aufenthaltstagebuch und Jahreskennzahlen; schreiben nur die Owner-Eingabe je Tag. */
app.get('/api/mein-jahr', requireSession, proxyToCore);
app.post('/api/mein-jahr/tage', requireSession, requireCsrf, proxyToCore);
app.put('/api/snow/einstellungen', requireSession, requireCsrf, proxyToCore);
app.get('/api/wiki/search', requireSession, proxyToCore);
app.get('/api/wiki/categories', requireSession, proxyToCore);
app.get('/api/wiki/stats', requireSession, proxyToCore);
app.get('/api/wiki/pages/:slug/revisions', requireSession, proxyToCore);
app.get('/api/wiki/pages/:slug/revisions/:rev', requireSession, proxyToCore);

// Mutationen: zusätzlich CSRF
app.post('/api/wiki/pages', requireSession, requireCsrf, proxyToCore);
app.put('/api/wiki/pages/:slug', requireSession, requireCsrf, proxyToCore);
app.patch('/api/wiki/pages/:slug/category', requireSession, requireCsrf, proxyToCore);

/**
 * Seitenansicht: Core liefert Markdown, hier entsteht das gerenderte HTML.
 * Muss NACH den spezifischeren /revisions-Routen stehen, damit Express die
 * Revisionspfade nicht auf diesen Handler zieht.
 */
app.get('/api/wiki/pages/:slug', requireSession, async (req, res) => {
  const slug = String(req.params.slug || '');
  if (!WIKI_SLUG_RE.test(slug)) return res.status(400).json({ error: 'Ungültiger Slug' });
  try {
    const core = await wikiCoreGet(req, `/api/wiki/pages/${encodeURIComponent(slug)}`);
    if (core.status !== 200) return res.status(core.status).json(core.body);
    const page = core.body;
    page.bodyHtml = renderWikiMarkdown(page.bodyMd);
    res.json(page);
  } catch (e) {
    console.error(`[dashboard] Wiki-Seite ${slug}: ${e.message}`);
    res.status(502).json({ error: 'Core nicht erreichbar', detail: e.message });
  }
});

/**
 * Anhänge ausliefern. `variant` entscheidet über Original, Vorschau oder
 * Miniatur. Der Pfad kommt aus der Datenbank und wird zusätzlich gegen
 * Ausbruch aus WIKI_DIR geprüft (doppelter Boden).
 */
function serveWikiAttachment(variant) {
  return async (req, res) => {
    const slug = String(req.params.slug || '');
    const filename = safeWikiFilename(req.params.filename);
    if (!WIKI_SLUG_RE.test(slug) || !filename) {
      return res.status(400).json({ error: 'Ungültiger Pfad' });
    }
    try {
      const core = await wikiCoreGet(
        req,
        `/api/wiki/pages/${encodeURIComponent(slug)}/attachments/${encodeURIComponent(filename)}`,
      );
      if (core.status !== 200) return res.status(core.status).json(core.body);
      const attachment = core.body;

      const relPath = variant === 'preview' ? (attachment.previewPath || attachment.path)
        : variant === 'thumb' ? (attachment.thumbPath || attachment.previewPath || attachment.path)
        : attachment.path;
      if (!relPath) return res.status(404).json({ error: 'Datei nicht vorhanden' });

      const absPath = path.resolve(WIKI_DIR, relPath);
      if (!absPath.startsWith(WIKI_DIR + path.sep)) {
        return res.status(400).json({ error: 'Pfad außerhalb des Wiki-Verzeichnisses' });
      }
      if (!fs.existsSync(absPath)) {
        return res.status(404).json({ error: 'Datei nicht vorhanden' });
      }

      const isDerived = relPath !== attachment.path;
      res.setHeader('Content-Type', isDerived ? 'image/jpeg' : (attachment.mime || 'application/octet-stream'));
      res.setHeader('Cache-Control', 'private, max-age=600');
      if (variant === 'original') {
        // Originaldateien als Download anbieten, statt sie im Browser zu öffnen.
        res.setHeader('Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
      }
      res.sendFile(absPath);
    } catch (e) {
      console.error(`[dashboard] Wiki-Anhang ${slug}: ${e.message}`);
      res.status(502).json({ error: 'Core nicht erreichbar', detail: e.message });
    }
  };
}

app.get('/api/wiki/file/:slug/:filename', auth, serveWikiAttachment('original'));
app.get('/api/wiki/preview/:slug/:filename', auth, serveWikiAttachment('preview'));
app.get('/api/wiki/thumb/:slug/:filename', auth, serveWikiAttachment('thumb'));

/**
 * Anhang hochladen: Datei landet im Wiki-Verzeichnis, die Metadaten meldet
 * der Core. Bei Bildern entsteht zusätzlich eine Vorschau, bei PDF wird Text
 * extrahiert — damit sind hochgeladene Dateien genauso durchsuchbar wie
 * importierte.
 */
app.post('/api/wiki/pages/:slug/attachments', requireSession, requireCsrf,
  wikiUpload.single('file'), async (req, res) => {
    const slug = String(req.params.slug || '');
    if (!WIKI_SLUG_RE.test(slug)) return res.status(400).json({ error: 'Ungültiger Slug' });
    if (!req.file) return res.status(400).json({ error: 'Keine Datei übertragen' });

    const filename = safeWikiFilename(req.file.originalname);
    if (!filename) return res.status(400).json({ error: 'Ungültiger Dateiname' });

    try {
      const relPath = path.join(slug, filename);
      const absPath = path.resolve(WIKI_DIR, relPath);
      if (!absPath.startsWith(WIKI_DIR + path.sep)) {
        return res.status(400).json({ error: 'Pfad außerhalb des Wiki-Verzeichnisses' });
      }
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, req.file.buffer);

      const sha256 = createHash('sha256').update(req.file.buffer).digest('hex');
      const ext = path.extname(filename).toLowerCase();

      let previewPath = null;
      let thumbPath = null;
      let textContent = null;

      if (['.jpg', '.jpeg', '.png', '.gif', '.tif', '.tiff', '.webp'].includes(ext)) {
        try {
          const previewRel = path.join(slug, '_preview', `${filename}.jpg`);
          const thumbRel = path.join(slug, '_thumb', `${filename}.jpg`);
          fs.mkdirSync(path.join(WIKI_DIR, slug, '_preview'), { recursive: true });
          fs.mkdirSync(path.join(WIKI_DIR, slug, '_thumb'), { recursive: true });
          await sharp(absPath).rotate()
            .resize(2000, 2000, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 85 }).toFile(path.join(WIKI_DIR, previewRel));
          await sharp(absPath).rotate()
            .resize(320, 320, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 80 }).toFile(path.join(WIKI_DIR, thumbRel));
          previewPath = previewRel;
          thumbPath = thumbRel;
        } catch (e) {
          console.error(`[dashboard] Wiki-Vorschau fehlgeschlagen: ${e.message}`);
        }
      } else if (ext === '.pdf') {
        try {
          textContent = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', absPath, '-'],
            { timeout: 120_000, maxBuffer: 32 * 1024 * 1024 }).toString('utf-8').trim();
        } catch (e) {
          console.error(`[dashboard] Wiki-PDF-Text fehlgeschlagen: ${e.message}`);
        }
      }

      const session = req.dashboardSession;
      const coreRes = await fetch(
        `${CORE_BASE}/api/wiki/pages/${encodeURIComponent(slug)}/attachments`,
        {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${CORE_SERVICE_TOKEN}`,
            'X-Actor': session ? session.actor : 'dashboard',
            'X-Request-ID': randomUUID(),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            filename,
            mime: req.file.mimetype || 'application/octet-stream',
            size: req.file.size,
            sha256,
            path: relPath,
            previewPath,
            thumbPath,
            textContent,
          }),
          signal: AbortSignal.timeout(30_000),
        },
      );
      const body = await coreRes.json().catch(() => ({}));
      res.status(coreRes.status).json(body);
    } catch (e) {
      console.error(`[dashboard] Wiki-Upload ${slug}: ${e.message}`);
      res.status(500).json({ error: e.message });
    }
  });

/**
 * Tiefer Link aus konvertiertem Markup: /dashboard/wiki/<slug>.
 * Die Oberfläche fängt Klicks normalerweise selbst ab; diese Route greift,
 * wenn jemand den Link direkt aufruft oder weitergibt.
 */
app.get('/wiki/:slug', (req, res) => {
  const slug = String(req.params.slug || '');
  if (!WIKI_SLUG_RE.test(slug)) return res.redirect('/dashboard/?tab=wiki');
  res.redirect(`/dashboard/?tab=wiki&page=${encodeURIComponent(slug)}`);
});

// ── Start ─────────────────────────────────────────────────────────────────────

// ── Startup Canary ──────────────────────────────────────────────────────────

if (!CORE_SERVICE_TOKEN) {
  console.error('[dashboard] CRITICAL: CORE_SERVICE_TOKEN not set — assets proxy will fail');
}

// Scan public/ for leaked tokens
try {
  const publicDir = path.join(__dirname, 'public');
  const tokenPattern = /Bearer [a-f0-9]{32,}/;
  for (const file of fs.readdirSync(publicDir)) {
    if (file.endsWith('.html') || file.endsWith('.js')) {
      const content = fs.readFileSync(path.join(publicDir, file), 'utf-8');
      if (tokenPattern.test(content)) {
        console.error(`[dashboard] CANARY ALERT: Possible leaked token in public/${file} — aborting`);
        process.exit(1);
      }
    }
  }
} catch (e) {
  // Non-fatal if public dir can't be scanned
}

app.listen(PORT, BIND, () => {
  const configured = DASHBOARD_TOKEN ? '✓ token configured' : '⚠ DASHBOARD_TOKEN missing!';
  const coreConfigured = CORE_SERVICE_TOKEN ? '✓ core token' : '⚠ CORE_SERVICE_TOKEN missing!';
  const inboxConfigured = INBOX_TOKEN ? '✓ inbox token' : '⚠ INBOX_TOKEN missing!';
  console.log(`[dashboard] http://${BIND}:${PORT}  ${configured}  ${coreConfigured}  ${inboxConfigured}`);
  console.log('[dashboard] public via nginx: https://<server-ip>:8443/dashboard/');
});
