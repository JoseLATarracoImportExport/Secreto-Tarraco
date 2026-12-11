// Servidor HTTP sin frameworks: API + SSE (tiempo real) + estáticos.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { createStore, HttpError } from './db.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const DATABASE_URL = process.env.DATABASE_URL || '';
const PUBLIC_DIR = path.join(ROOT, 'public');
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- Contraseña de admin ----------
function loadAdminPassword() {
  if (process.env.DATABASE_URL && !process.env.ADMIN_PASSWORD) { console.error('Con DATABASE_URL hay que definir ADMIN_PASSWORD (el disco del servidor es efímero).'); process.exit(1); }
  if (process.env.ADMIN_PASSWORD) return { pw: process.env.ADMIN_PASSWORD, src: 'variable ADMIN_PASSWORD' };
  const f = path.join(DATA_DIR, 'admin-password.txt');
  if (fs.existsSync(f)) return { pw: fs.readFileSync(f, 'utf8').trim(), src: f };
  const pw = crypto.randomBytes(9).toString('base64url');
  fs.writeFileSync(f, pw + '\n');
  return { pw, src: f + ' (generada ahora)' };
}
const ADMIN = loadAdminPassword();
const safeEq = (a, b) => {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
};

// ---------- SSE ----------
const clients = new Set();
let bcTimer = null;
function broadcast() {
  if (bcTimer) return;
  bcTimer = setTimeout(() => { // agrupa ráfagas de votos en un único aviso
    bcTimer = null;
    const msg = `event: v\ndata: ${store.version()}\n\n`;
    for (const res of clients) { try { res.write(msg); } catch { clients.delete(res); } }
  }, 150);
}
// Presencia anónima por DISPOSITIVO (no por persona): stream abierto o visto hace menos de 3 min. Al cerrar la pestaña el móvil avisa (/api/bye) y deja de contar al instante.
// Solo vive en memoria; no se guarda ni se asocia a ningún voto.
const live = new Map(); // id -> conexiones SSE abiertas
const seen = new Map(); // id -> última vez visto
const byeAt = new Map(); // id -> cuándo avisó que cerraba la pestaña
const SEEN_MS = Number(process.env.PRESENCE_GRACE_MS) || 15000; // sin stream, un dispositivo sigue contando solo mientras su sondeo (cada 5 s) lo mantenga visto
function touch(id) { seen.set(id, Date.now()); }
function presentCount() {
  const now = Date.now();
  let n = live.size;
  for (const [id, t] of seen) if (!live.has(id) && now - t < SEEN_MS) n++;
  return n;
}
const store = await createStore({ databaseUrl: DATABASE_URL, dataDir: DATA_DIR }, broadcast, presentCount);
let lastPresent = 0;
setInterval(() => { // una sola difusión cada 1,5 s como máximo, solo cuando cambia el número de conectados
  const now = Date.now();
  for (const [id, t] of seen) if (!live.has(id) && now - t > SEEN_MS) seen.delete(id);
  for (const [id, t] of byeAt) if (now - t > 10000) byeAt.delete(id); // solo importan los últimos 5 s
  const n = presentCount();
  if (n !== lastPresent) { lastPresent = n; store.bump(); }
}, 1500).unref();
setInterval(() => store.tick().catch((e) => console.error('tick', e.message)), 500).unref(); // cierra la votación al acabar la cuenta atrás
setInterval(() => {
  for (const res of clients) { try { res.write(': ping\n\n'); } catch { clients.delete(res); } }
}, 15000).unref();

// ---------- Utilidades HTTP ----------
function lanUrl() {
  // Se evitan los adaptadores virtuales (WSL, Hyper-V, Docker, VPN...): el móvil no llega a esas IP.
  const VIRTUAL = /vethernet|wsl|hyper-v|virtualbox|vmware|vbox|docker|veth|br-|tailscale|zerotier|loopback|bluetooth/i;
  let virtual = '';
  for (const [name, list] of Object.entries(os.networkInterfaces()))
    for (const i of list || []) {
      if (i.family !== 'IPv4' || i.internal) continue;
      if (VIRTUAL.test(name)) { virtual ||= i.address; continue; }
      return `http://${i.address}:${PORT}`;
    }
  return virtual ? `http://${virtual}:${PORT}` : `http://localhost:${PORT}`;
}
const publicUrl = async () => process.env.PUBLIC_URL?.replace(/\/$/, '') || (await store.getSetting('public_url')) || lanUrl();

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
};
function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SEC_HEADERS, ...headers });
  res.end(body);
}
const json = (res, status, obj) =>
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });

function cookies(req) {
  const o = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) o[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return o;
}
function setCookie(req, res, name, val, { maxAge, sameSite = 'Lax' }) {
  const secure = req.socket.encrypted || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https');
  res.setHeader('Set-Cookie',
    `${name}=${val}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}
function clientIp(req) {
  return (TRUST_PROXY && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress || '?';
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > limit) { req.resume(); return reject(new HttpError(413, 'Archivo demasiado grande.')); }
    const chunks = [];
    let size = 0, over = false;
    req.on('data', (c) => { size += c.length; if (size > limit) over = true; else chunks.push(c); });
    req.on('end', () => (over ? reject(new HttpError(413, 'Archivo demasiado grande.')) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req, 100 * 1024);
  if (!buf.length) return {};
  if (!String(req.headers['content-type'] || '').startsWith('application/json'))
    throw new HttpError(415, 'Content-Type debe ser application/json.');
  try { return JSON.parse(buf.toString('utf8')) || {}; } catch { throw new HttpError(400, 'JSON no válido.'); }
}
const int = (v, what = 'id') => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `${what} no válido.`);
  return n;
};
function identify(req, res) {
  // EventSource no puede enviar cabeceras: el stream manda el id en ?v= para que sondeo y stream sean el mismo dispositivo
  const c = cookies(req).tid, h = req.headers['x-voter'] || new URL(req.url, 'http://x').searchParams.get('v');
  const id = ID_RE.test(c || '') ? c : ID_RE.test(h || '') ? h : crypto.randomBytes(18).toString('base64url');
  if (c !== id) setCookie(req, res, 'tid', id, { maxAge: 365 * 24 * 3600 });
  return id;
}

// ---------- Login admin con límite de intentos ----------
const attempts = new Map();
function loginAllowed(ip) {
  const a = attempts.get(ip);
  return !a || a.reset < Date.now() || a.n < 8;
}
function loginFailed(ip) {
  const a = attempts.get(ip);
  if (!a || a.reset < Date.now()) attempts.set(ip, { n: 1, reset: Date.now() + 5 * 60 * 1000 });
  else a.n++;
}

// ---------- Rutas ----------
const routes = [];
const route = (method, pattern, handler, admin = false) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '(\\d+)')) + '$');
  routes.push({ method, re, keys, handler, admin });
};

route('GET', '/api/health', async (req, res) => {
  await store.ping();
  json(res, 200, { ok: true, db: store.kind });
});
route('GET', '/api/state', async (req, res) => {
  const id = identify(req, res);
  touch(id);
  json(res, 200, { ...(await store.publicState(id)), voterId: id });
});
// Pantalla grande del proyector: mismo estado público (sin conteos mientras se vota) y sin identidad.
// Aviso al cerrar la pestaña (sendBeacon): deja de contar sin esperar al margen
route('POST', '/api/bye', (req, res) => {
  const id = identify(req, res);
  byeAt.set(id, Date.now());
  if (!live.has(id)) seen.delete(id);
  res.writeHead(204, SEC_HEADERS);
  res.end();
});
// La pantalla grande informa de las voces de su navegador y si ya puede hablar; el admin las ve y elige. Solo en memoria.
const screenInfo = { at: 0, voices: [], unlocked: false };
route('POST', '/api/screen/voice-info', async (req, res) => {
  const b = await readJson(req);
  screenInfo.voices = (Array.isArray(b.voices) ? b.voices : []).slice(0, 40)
    .map((v) => ({ name: String(v.name || '').slice(0, 120), lang: String(v.lang || '').slice(0, 12), neural: !!v.neural })).filter((v) => v.name);
  screenInfo.unlocked = !!b.unlocked;
  const speakChanged = !!b.speaking !== !!screenInfo.speaking;
  if (speakChanged || !screenInfo.speakingAt) screenInfo.speakingAt = Date.now();
  screenInfo.speaking = !!b.speaking;
  screenInfo.intro = ['playing', 'ended', 'ready'].includes(b.intro) ? b.intro : String(b.intro || '').slice(0, 60);
  if (b.last && typeof b.last === 'object') screenInfo.last = { text: String(b.last.text || '').slice(0, 80), ok: !!b.last.ok, err: String(b.last.err || '').slice(0, 80) };
  screenInfo.at = Date.now();
  if (speakChanged) broadcast(); // aviso al instante: el admin ve en directo cuándo habla el locutor (misma versión: móviles y pantalla lo ignoran)
  json(res, 200, { ok: true });
});
// Locución ya generada para un texto (solo sirve las que existen; 404 → la pantalla usa la voz del navegador)
route('GET', '/api/voice/clip', async (req, res) => {
  const f = await store.getClip(new URL(req.url, 'http://x').searchParams.get('t') || '');
  if (!f) return send(res, 404, 'No encontrado');
  send(res, 200, f.data, { 'Content-Type': f.mime, 'Cache-Control': 'public, max-age=86400' });
});
const BOOT = Date.now(); // cambia en cada arranque/despliegue: una /pantalla abierta con código viejo se recarga sola
route('GET', '/api/screen', async (req, res) => {
  const st = await store.publicState(null);
  const song = ['present', 'round', 'locked', 'reveal'].includes(st.phase) && st.round ? await store.songOf(st.round.category.id) : null; // la pantalla la descarga en cuanto se presenta el premio: así está lista y decodificada al revelar (la canción es del premio, no delata al ganador)
  json(res, 200, { ...st, song, joinUrl: (await publicUrl()) + '/', build: BOOT });
});
route('GET', '/api/song', async (req, res) => {
  const f = await store.getSong(Number(new URL(req.url, 'http://x').searchParams.get('c')) || 0, true);
  if (!f) return send(res, 404, 'No encontrado');
  send(res, 200, f.data, { 'Content-Type': f.mime, 'Cache-Control': 'no-store' });
});
route('GET', '/api/qr.svg', async (req, res) => {
  const svg = await QRCode.toString((await publicUrl()) + '/', { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  send(res, 200, svg, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
});
route('POST', '/api/vote', async (req, res) => {
  const id = identify(req, res);
  const b = await readJson(req);
  json(res, 200, await store.castVote(id, int(b.categoryId, 'Categoría'), int(b.nomineeId, 'Nominado')));
});
route('GET', '/api/events', (req, res) => {
  if (clients.size >= 1000) return json(res, 503, { error: 'Demasiadas conexiones.' });
  req.socket.setKeepAlive(true);
  req.socket.setNoDelay(true);
  // ?host=1 (admin y pantalla) no cuenta como participante
  const host = new URL(req.url, 'http://x').searchParams.get('host') === '1';
  const id = host ? null : identify(req, res);
  res.writeHead(200, {
    ...SEC_HEADERS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 2000\nevent: v\ndata: ${store.version()}\n\n`);
  clients.add(res);
  if (id) { live.set(id, (live.get(id) || 0) + 1); touch(id); }
  req.on('close', () => {
    clients.delete(res);
    if (id) { const n = (live.get(id) || 1) - 1; if (n > 0) live.set(id, n); else live.delete(id); if (!live.has(id) && Date.now() - (byeAt.get(id) || 0) < 5000) seen.delete(id); }
  });
});

// Admin
route('POST', '/api/admin/login', async (req, res) => {
  const ip = clientIp(req);
  if (!loginAllowed(ip)) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos.');
  const b = await readJson(req);
  if (typeof b.password !== 'string' || !safeEq(b.password, ADMIN.pw)) {
    loginFailed(ip);
    throw new HttpError(401, 'Contraseña incorrecta.');
  }
  attempts.delete(ip);
  setCookie(req, res, 'adm', await store.createSession(), { maxAge: 7 * 24 * 3600, sameSite: 'Strict' });
  json(res, 200, { ok: true });
});
route('POST', '/api/admin/logout', async (req, res) => {
  await store.deleteSession(cookies(req).adm);
  setCookie(req, res, 'adm', '', { maxAge: 0, sameSite: 'Strict' });
  json(res, 200, { ok: true });
});
route('GET', '/api/admin/overview', async (req, res) =>
  json(res, 200, { ...(await store.overview()), publicUrl: await publicUrl(), connected: presentCount(),
    screen: screenInfo.at > Date.now() - 30000 ? screenInfo : null }), true);
let lastStepAt = 0;
route('POST', '/api/admin/gala', async (req, res) => {
  const b = await readJson(req);
  // Protección contra doble clic al pasar de nominado a nominado: no se avanza mientras el locutor habla (la pantalla lo avisa) ni dos veces seguidas en menos de 1,5 s
  if (b.action === 'step' || b.action === 'prev') {
    const now = Date.now(), live = screenInfo.at > now - 15000;
    if (live && now - lastStepAt < 1500) return json(res, 200, { ok: true, ignored: true });
    lastStepAt = now;
  }
  await store.control({
    action: b.action,
    categoryId: b.categoryId === undefined ? undefined : int(b.categoryId, 'Categoría'),
    seconds: b.seconds, roundSeconds: b.roundSeconds,
    allowChange: b.allowChange === undefined ? undefined : !!b.allowChange,
    presentMode: b.presentMode === undefined ? undefined : !!b.presentMode,
    voiceOn: b.voiceOn === undefined ? undefined : !!b.voiceOn,
    voiceName: typeof b.voiceName === 'string' ? b.voiceName : undefined,
    voiceTest: !!b.voiceTest,
    sfxOn: b.sfxOn === undefined ? undefined : !!b.sfxOn,
    sfxTest: !!b.sfxTest,
    musicVol: b.musicVol === undefined ? undefined : Number(b.musicVol),
    intro: b.intro === 'play' || b.intro === 'stop' ? b.intro : undefined,
    hiddenPeople: Array.isArray(b.hiddenPeople) ? b.hiddenPeople.slice(0, 500).map((s) => String(s).slice(0, 80)) : undefined,
  });
  json(res, 200, { ok: true });
}, true);
// Sube el mp3 de una frase (?t=texto exacto de la lista del admin)
route('POST', '/api/admin/voice/clip', async (req, res) => {
  const t = new URL(req.url, 'http://x').searchParams.get('t') || '';
  if (!t || t.length > 200) throw new HttpError(400, 'Frase no válida.');
  const buf = await readBody(req, 3 * 1024 * 1024);
  const mp3 = buf.length > 500 && ((buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0));
  if (!mp3) throw new HttpError(415, 'El archivo no es un mp3 válido.');
  await store.putClip(t, buf);
  json(res, 200, { ok: true });
}, true);
route('POST', '/api/admin/settings', async (req, res) => {
  const b = await readJson(req);
  if (b.publicUrl !== undefined) await store.setPublicUrl(b.publicUrl);
  json(res, 200, { ok: true });
}, true);
route('GET', '/api/admin/qr.svg', async (req, res) => {
  const svg = await QRCode.toString((await publicUrl()) + '/', { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  send(res, 200, svg, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
}, true);
route('POST', '/api/admin/categories', async (req, res) =>
  json(res, 200, { id: await store.createCategory(await readJson(req)) }), true);
route('POST', '/api/admin/categories/reorder', async (req, res) => {
  await store.reorderCategories((await readJson(req)).ids);
  json(res, 200, { ok: true });
}, true);
route('PUT', '/api/admin/categories/:id', async (req, res, p) => {
  await store.updateCategory(p.id, await readJson(req));
  json(res, 200, { ok: true });
}, true);
route('DELETE', '/api/admin/categories/:id', async (req, res, p) => {
  await store.deleteCategory(p.id);
  json(res, 200, { ok: true });
}, true);
route('POST', '/api/admin/categories/:id/nominees', async (req, res, p) =>
  json(res, 200, { id: await store.createNominee(p.id, await readJson(req)) }), true);
route('POST', '/api/admin/categories/:id/nominees/reorder', async (req, res, p) => {
  await store.reorderNominees(p.id, (await readJson(req)).ids);
  json(res, 200, { ok: true });
}, true);
route('POST', '/api/admin/nominees/split-comments', async (req, res) => json(res, 200, await store.splitComments()), true);
route('PUT', '/api/admin/nominees/:id', async (req, res, p) => {
  await store.updateNominee(p.id, await readJson(req));
  json(res, 200, { ok: true });
}, true);
route('DELETE', '/api/admin/nominees/:id', async (req, res, p) => {
  await store.deleteNominee(p.id);
  json(res, 200, { ok: true });
}, true);
route('DELETE', '/api/admin/nominees/:id/photo', async (req, res, p) => {
  await store.removePhoto(p.id);
  json(res, 200, { ok: true });
}, true);
async function readImage(req) {
  const buf = await readBody(req, 6 * 1024 * 1024);
  let ext = null;
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
  else if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = 'png';
  else if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') ext = 'webp';
  if (!ext) throw new HttpError(415, 'Formato no válido (usa JPG, PNG o WebP).');
  return { buf, ext };
}
route('POST', '/api/admin/nominees/:id/photo', async (req, res, p) => {
  const { buf, ext } = await readImage(req);
  json(res, 200, { photo: await store.setPhoto(p.id, buf, ext) });
}, true);
route('POST', '/api/admin/people', async (req, res) =>
  json(res, 200, { id: await store.createPerson(await readJson(req)) }), true);
route('POST', '/api/admin/people/tidy', async (req, res) =>
  json(res, 200, { fixed: await store.tidyPeople() }), true);
route('PUT', '/api/admin/people/:id', async (req, res, p) => {
  await store.updatePerson(p.id, await readJson(req));
  json(res, 200, { ok: true });
}, true);
route('DELETE', '/api/admin/people/:id', async (req, res, p) => {
  await store.deletePerson(p.id);
  json(res, 200, { ok: true });
}, true);
route('DELETE', '/api/admin/people/:id/photo', async (req, res, p) => {
  await store.removePersonPhoto(p.id);
  json(res, 200, { ok: true });
}, true);
route('POST', '/api/admin/people/:id/photo', async (req, res, p) => {
  const { buf, ext } = await readImage(req);
  json(res, 200, { photo: await store.setPersonPhoto(p.id, buf, ext) });
}, true);
route('POST', '/api/admin/nominees/:id/bonus', async (req, res, p) => {
  await store.setBonus(p.id, (await readJson(req)).bonus);
  json(res, 200, { ok: true });
}, true);
route('POST', '/api/admin/nominees/:id/winner', async (req, res, p) =>
  json(res, 200, { bonus: await store.forceWinner(p.id) }), true);
const isMp3 = (b) => b.length > 500 && ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0));
route('POST', '/api/admin/categories/:id/song', async (req, res, p) => {
  const buf = await readBody(req, 15 * 1024 * 1024);
  if (!isMp3(buf)) throw new HttpError(415, 'El archivo no es un mp3 válido.');
  await store.putSong(int(p.id, 'Premio'), buf, new URL(req.url, 'http://x').searchParams.get('name') || '');
  json(res, 200, { ok: true });
}, true);
route('POST', '/api/admin/categories/:id/song/config', async (req, res, p) => {
  await store.setSongCfg(int(p.id, 'Premio'), await readJson(req));
  json(res, 200, { ok: true });
}, true);
route('DELETE', '/api/admin/categories/:id/song', async (req, res, p) => {
  await store.removeSong(int(p.id, 'Premio'));
  json(res, 200, { ok: true });
}, true);
route('GET', '/api/admin/categories/:id/song', async (req, res, p) => {
  const f = await store.getSong(int(p.id, 'Premio'), false);
  if (!f) return send(res, 404, 'No encontrado');
  send(res, 200, f.data, { 'Content-Type': f.mime, 'Cache-Control': 'no-store' });
}, true);
route('POST', '/api/admin/nominees/:id/fixed', async (req, res, p) => {
  const b = await readJson(req);
  json(res, 200, { fixed: await store.setFixed(int(p.id, 'Nominado'), !!b.fixed) });
}, true);
route('POST', '/api/admin/nominees/:id/save-person', async (req, res, p) =>
  json(res, 200, { id: await store.personFromNominee(p.id) }), true);
route('POST', '/api/admin/reset', async (req, res) => {
  const b = await readJson(req);
  if (b.confirm !== 'REINICIAR') throw new HttpError(400, 'Falta la confirmación.');
  if (Array.isArray(b.categoryIds)) {
    if (!b.categoryIds.length) throw new HttpError(400, 'No hay ninguna categoría marcada.');
    return json(res, 200, { deleted: await store.resetVotes(b.categoryIds.map((id) => int(id, 'Categoría'))) });
  }
  json(res, 200, { deleted: await store.resetVotes(b.categoryId == null ? null : int(b.categoryId, 'Categoría')) });
}, true);
route('GET', '/api/admin/backups/:id', async (req, res, p) => json(res, 200, await store.readBackup(int(p.id, 'Copia'))), true);
route('POST', '/api/admin/backup', async (req, res) => json(res, 200, { file: await store.backup('manual') }), true);
route('GET', '/api/admin/export', async (req, res) =>
  send(res, 200, JSON.stringify(await store.exportAll(), null, 2), {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': 'attachment; filename="tarraco-awards-resultados.json"',
    'Cache-Control': 'no-store',
  }), true);

// ---------- Estáticos ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
};
// Vídeo de la intro: con Range (el navegador lo pide a trozos y puede empezar a verlo antes de bajarlo entero)
async function serveVideo(req, res) {
  const file = path.join(PUBLIC_DIR, 'video', 'intro.mp4');
  let st;
  try { st = await fs.promises.stat(file); } catch { return send(res, 404, 'No encontrado'); }
  const h = { ...SEC_HEADERS, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = st.size - 1, code = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end); } else start = Math.max(0, st.size - Number(m[2]));
    if (start > end) { res.writeHead(416, { ...SEC_HEADERS, 'Content-Range': 'bytes */' + st.size }); return res.end(); }
    code = 206; h['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  h['Content-Length'] = end - start + 1;
  res.writeHead(code, h);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}
async function serveStatic(req, res, pathname) {
  if (pathname === '/video/intro.mp4') return serveVideo(req, res);
  let root = PUBLIC_DIR, rel = pathname, cache = 'no-cache';
  if (pathname === '/') rel = '/index.html';
  else if (pathname === '/admin') rel = '/admin.html';
  else if (pathname === '/pantalla') rel = '/screen.html';
  else if (pathname.startsWith('/uploads/')) {
    let name;
    try { name = decodeURIComponent(pathname.slice(9)).slice(0, 80); } catch { return send(res, 400, 'Bad request'); }
    const f = await store.getFile(name);
    if (!f) return send(res, 404, 'No encontrado');
    return send(res, 200, f.data, { 'Content-Type': f.mime, 'Cache-Control': 'public, max-age=31536000, immutable' });
  }
  let decoded;
  try { decoded = decodeURIComponent(rel); } catch { return send(res, 400, 'Bad request'); }
  const file = path.normalize(path.join(root, decoded));
  if (!file.startsWith(root + path.sep) || !MIME[path.extname(file)]) return send(res, 404, 'No encontrado');
  try {
    const st = await fs.promises.stat(file);
    if (!st.isFile()) return send(res, 404, 'No encontrado');
    const ext = path.extname(file);
    // Logo, fuentes y sonidos casi nunca cambian: el móvil los guarda un día. Lo demás se revalida (ETag → 304, casi sin bytes).
    if (/^\/(logo|fonts\/|sfx\/)/.test(decoded)) cache = 'public, max-age=86400';
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const h = { 'Content-Type': MIME[ext], 'Cache-Control': cache, ETag: etag, 'Last-Modified': st.mtime.toUTCString(), Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === etag) return send(res, 304, '', h);
    let data = await fs.promises.readFile(file);
    if (/\.(html|js|css|svg)$/.test(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && data.length > 1024) {
      let z = gzCache.get(file);
      if (!z || z.etag !== etag) { z = { etag, data: zlib.gzipSync(data, { level: 6 }) }; gzCache.set(file, z); }
      data = z.data; h['Content-Encoding'] = 'gzip';
    }
    send(res, 200, req.method === 'HEAD' ? '' : data, h);
  } catch { send(res, 404, 'No encontrado'); }
}
const gzCache = new Map(); // fichero estático -> versión comprimida (se rehace si cambia)

// ---------- Servidor ----------
const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://x');
    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método no permitido');
      return await serveStatic(req, res, pathname);
    }
    const r = routes.find((x) => x.method === req.method && x.re.test(pathname));
    if (!r) return json(res, 404, { error: 'No encontrado.' });
    if (req.method !== 'GET') { // anti-CSRF: el origen debe ser el propio host
      const o = req.headers.origin;
      let oh = null;
      if (o) { try { oh = new URL(o).host; } catch { oh = ''; } } // un Origin ilegible (o "null") se rechaza como cualquier otro ajeno
      if (o && oh !== req.headers.host) throw new HttpError(403, 'Origen no permitido.');
    }
    if (r.admin && !(await store.validSession(cookies(req).adm))) throw new HttpError(401, 'No autorizado.', 'unauthorized');
    const m = r.re.exec(pathname);
    const params = {};
    r.keys.forEach((k, i) => (params[k] = Number(m[i + 1])));
    await r.handler(req, res, params);
  } catch (e) {
    if (res.headersSent) return res.end();
    if (e instanceof HttpError) return json(res, e.status, { error: e.message, code: e.code });
    console.error(new Date().toISOString(), 'ERROR', e);
    json(res, 500, { error: 'Error interno del servidor.' });
  }
});
server.keepAliveTimeout = 65000;
server.on('clientError', (err, socket) => socket.destroy());

process.on('uncaughtException', (e) => console.error('uncaughtException', e));
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
function shutdown() {
  console.log('Cerrando…');
  for (const res of clients) { try { res.end(); } catch {} }
  server.close(() => store.close().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 4000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, '0.0.0.0', async () => {
  console.log('\n🏆  TARRACO AWARDS en marcha');
  console.log(`    Participantes : ${await publicUrl()}/`);
  console.log(`    Administración: http://localhost:${PORT}/admin`);
  console.log(`    Pantalla grande: http://localhost:${PORT}/pantalla`);
  console.log(`    Contraseña    : ${ADMIN.pw}   (origen: ${ADMIN.src})`);
  console.log(`    Datos         : ${DATABASE_URL ? 'Postgres (DATABASE_URL)' : store.kind + ' en ' + path.join(DATA_DIR, 'pgdata')}\n`);
});
