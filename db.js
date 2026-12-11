// Capa de datos sobre Postgres (Supabase en producción, PGlite en local) + reglas de negocio.
// Los votos y los cambios de fase se serializan con bloqueos de fila: un voto toma un bloqueo compartido sobre la fila "phase"
// y cualquier cambio de fase (abrir, cerrar, revelar) lo toma exclusivo, así que un voto nunca se cuela a medias.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openSql } from './sql.js';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const MAX_NOMINEES = 6;
// Fases: off = bienvenida, lobby = sala de espera, round = votando, locked = votación cerrada sin revelar, reveal = resultado de la ronda, final = resumen
// present = presentación de los nominados uno a uno (antes de abrir la votación)
export const PHASES = ['off', 'lobby', 'present', 'round', 'locked', 'reveal', 'final'];
export const ACTIONS = ['off', 'lobby', 'start', 'next', 'step', 'prev', 'open', 'lock', 'reveal', 'final'];

const TABLES = ['settings', 'categories', 'people', 'nominees', 'votes', 'sessions', 'files', 'backups'];
const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories(
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  played INTEGER NOT NULL DEFAULT 0
);
-- Biblioteca de personas (nombre + foto) reutilizable en cualquier categoría o edición
CREATE TABLE IF NOT EXISTS people(id SERIAL PRIMARY KEY, name TEXT NOT NULL, photo TEXT);
CREATE TABLE IF NOT EXISTS nominees(
  id SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  photo TEXT,
  position INTEGER NOT NULL DEFAULT 0
);
-- voter = hash del identificador aleatorio del dispositivo (sin datos personales). Nunca se expone.
CREATE TABLE IF NOT EXISTS votes(
  voter TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  nominee_id INTEGER NOT NULL REFERENCES nominees(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY(voter, category_id)
);
CREATE INDEX IF NOT EXISTS votes_nominee ON votes(nominee_id);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, expires BIGINT NOT NULL);
-- Fotos dentro de la base de datos: sobreviven a cualquier redespliegue (los discos de los hosts gratuitos son efímeros)
CREATE TABLE IF NOT EXISTS files(name TEXT PRIMARY KEY, mime TEXT NOT NULL, data BYTEA NOT NULL);
-- Copias automáticas (instantáneas JSON de toda la gala)
CREATE TABLE IF NOT EXISTS backups(id SERIAL PRIMARY KEY, label TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), data JSONB NOT NULL);
CREATE OR REPLACE FUNCTION nominees_max_chk() RETURNS trigger AS $f$
BEGIN
  IF (SELECT COUNT(*) FROM nominees WHERE category_id = NEW.category_id) >= ${MAX_NOMINEES} THEN RAISE EXCEPTION 'MAX_NOMINEES'; END IF;
  RETURN NEW;
END $f$ LANGUAGE plpgsql;
-- Ajuste manual de votos por nominado (puede ser negativo): el resultado muestra votos reales + ajuste
ALTER TABLE nominees ADD COLUMN IF NOT EXISTS bonus INTEGER NOT NULL DEFAULT 0;
ALTER TABLE nominees ADD COLUMN IF NOT EXISTS fixed INTEGER NOT NULL DEFAULT 0;
-- Canción del premio: suena en /pantalla cuando se revela su ganador, sea quien sea. Fichero (tabla files), nombre, segundo de la canción donde cae el «golpe», segundos que suena (0 = entera) y volumen %
ALTER TABLE nominees ADD COLUMN IF NOT EXISTS song TEXT;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS song TEXT;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS song_name TEXT NOT NULL DEFAULT '';
ALTER TABLE categories ADD COLUMN IF NOT EXISTS song_hit REAL NOT NULL DEFAULT 0;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS song_max INTEGER NOT NULL DEFAULT 30;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS song_vol INTEGER NOT NULL DEFAULT 100;
ALTER TABLE nominees ADD COLUMN IF NOT EXISTS comment TEXT NOT NULL DEFAULT '';
ALTER TABLE categories ADD COLUMN IF NOT EXISTS name_en TEXT NOT NULL DEFAULT '';
ALTER TABLE categories ADD COLUMN IF NOT EXISTS description_en TEXT NOT NULL DEFAULT '';
ALTER TABLE nominees ADD COLUMN IF NOT EXISTS comment_en TEXT NOT NULL DEFAULT '';
DROP TRIGGER IF EXISTS nominees_max ON nominees;
CREATE TRIGGER nominees_max BEFORE INSERT ON nominees FOR EACH ROW EXECUTE FUNCTION nominees_max_chk();
-- En Supabase las tablas de "public" se exponen por su API REST: con RLS activado y sin políticas, nadie salvo nuestra conexión directa puede leerlas.
${TABLES.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join('\n')}
`;

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp3: 'audio/mpeg' };

// ---------- Locutor: locuciones mp3 (hechas en ElevenLabs y subidas desde el admin) guardadas en la BD ----------
// Nombre de PERSONA (biblioteca y fotos): "Tomás, por…" -> "Tomás"; un grupo ("Imma, Cristi, Melchor y Kelly") se queda entero. Misma regla que public/admin.js. (Lo que dice el locutor es voiceText.)
export const spoken = function (name) {
  const n = String(name).trim(), parts = n.split(',').map((s) => s.trim());
  // Varias personas ("Imma, Cristi, Melchor y Kelly"): todo con mayúscula, sin comillas y con 2+ comas o una "y" -> se lee entero
  const group = parts.length > 1 && !/["“”()]/.test(n) && (parts.length > 2 || / y /.test(n)) && parts.every((p) => p && p.split(/\s+/).every((w) => w === 'y' || /^\p{Lu}/u.test(w)));
  return group ? n : n.split(/[,(]/)[0].replace(/["“”]/g, '').trim() || n;
};
// Lo que dice el locutor de un nominado: DOS frases con su propio audio, primero el nombre y luego el comentario (si lo hay), sin comillas. Misma regla que public/screen.js (heard).
export const voiceLines = (name, comment = '') => [name, comment].map((s) => String(s ?? '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
export const voiceText = (name, comment = '') => (comment ? `${name}, ${comment}` : String(name)).replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
// ¿Es un grupo de personas ("Imma, Cristi y Melchor")? Se queda entero como nombre, sin comentario.
export const isGroup = (name) => spoken(name) === String(name).trim() && String(name).includes(',');
const FIXED_LINES = ['Abierta la votación.', 'Y el ganador es…', '¡Empate!', 'y', 'Estos son los ganadores de los Tarraco Awards. Enhorabuena a todos.'];
const clipName = (text) => 'v-' + crypto.createHash('sha1').update(text).digest('hex').slice(0, 24) + '.mp3';
// Frases que necesita la gala: premios, nombres de nominados y frases fijas
const scriptOf = (cats, noms) => [...new Set([
  ...cats.filter((c) => c.active).flatMap((c) => [c.name, c.description].filter(Boolean)), // título y texto del premio
  ...noms.filter((n) => cats.some((c) => c.active && c.id === n.category_id)).flatMap((n) => voiceLines(n.name, n.comment)), // nombre y comentario, cada uno con su audio
  ...FIXED_LINES,
])];
const clean = (s, max) => (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/\s+/g, ' ').trim().slice(0, max);
const GRACE = 1500; // margen por latencia tras llegar la cuenta atrás a 0

export async function createStore({ databaseUrl = '', dataDir }, onChange = () => {}, getPresent = () => 0) {
  const db = await openSql({ url: databaseUrl, dataDir });
  await db.tx(async (t) => { // el candado evita que dos instancias creen el esquema a la vez (p. ej. al solaparse dos despliegues)
    await t.q('SELECT pg_advisory_xact_lock(727274)');
    await t.exec(SCHEMA);
  });
  const { q } = db;

  // Versión en inglés (para quien elige EN en el móvil): traducciones_en.json casa el texto en español con su inglés y solo rellena lo que está vacío,
  // así que lo que se escriba a mano en el admin nunca se pisa. Lo que no tenga traducción se ve en español.
  try {
    const tr = JSON.parse(readFileSync(new URL('./traducciones_en.json', import.meta.url), 'utf8'));
    const fill = async (table, src, dst, rows) => { for (const r of rows) if (!r[dst] && r[src] && tr[r[src]]) await q(`UPDATE ${table} SET ${dst}=$1 WHERE id=$2`, [tr[r[src]], r.id]); };
    await fill('categories', 'name', 'name_en', await q('SELECT id,name,name_en FROM categories'));
    await fill('categories', 'description', 'description_en', await q('SELECT id,description,description_en FROM categories'));
    await fill('nominees', 'comment', 'comment_en', await q('SELECT id,comment,comment_en FROM nominees'));
  } catch (e) { console.warn('traducciones_en.json:', e.message); }

  const settingsOf = async (qq = q) => Object.fromEntries((await qq('SELECT key,value FROM settings')).map((r) => [r.key, r.value]));
  const getSetting = async (k, d = null) => (await q('SELECT value FROM settings WHERE key=$1', [k]))[0]?.value ?? d;
  const setSetting = (k, v, qq = q) =>
    qq('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [k, String(v)]);
  const num = (S, k) => Number(S[k]) || 0;

  for (const [k, v] of [['secret', crypto.randomBytes(32).toString('hex')], ['phase', 'off'], ['allow_change', '1'], ['round_seconds', '30'], ['present_mode', '1'], ['pres_idx', '-1'], ['round_ms', '0'], ['voice_on', '0'], ['voice_name', ''], ['voice_test', '0'], ['sfx_on', '1'], ['sfx_test', '0'], ['music_vol', '30'], ['intro', '']])
    await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO NOTHING', [k, v]);
  const secret = await getSetting('secret');

  let version = Date.now();
  const bump = () => { version++; onChange(version); };
  const voterHash = (id) => crypto.createHash('sha256').update(secret + ':' + id).digest('hex');

  // ---------- Fotos (en la base de datos, con caché en memoria) ----------
  const fileCache = new Map();
  let fileBytes = 0;
  async function getFile(name) {
    if (!/^[\w.-]+$/.test(name)) return null;
    const hit = fileCache.get(name);
    if (hit) return hit;
    const r = (await q('SELECT mime,data FROM files WHERE name=$1', [name]))[0];
    if (!r) return null;
    const f = { mime: r.mime, data: Buffer.from(r.data) };
    if (fileBytes + f.data.length > 60e6) { fileCache.clear(); fileBytes = 0; }
    fileCache.set(name, f);
    fileBytes += f.data.length;
    return f;
  }
  async function putFile(prefix, buf, ext) {
    const name = `${prefix}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
    await q('INSERT INTO files(name,mime,data) VALUES($1,$2,$3)', [name, MIME[ext], buf]);
    return name;
  }
  // Migración: las canciones que se hubieran subido por nominado pasan a su premio (la primera de cada uno)
  await q('UPDATE categories c SET song=n.song, song_name=n.song_name, song_hit=n.song_hit, song_max=n.song_max, song_vol=n.song_vol FROM nominees n WHERE n.category_id=c.id AND n.song IS NOT NULL AND c.song IS NULL').catch(() => {});
  await q('UPDATE nominees SET song=NULL WHERE song IS NOT NULL').catch(() => {});
  async function rmSong(name, qq = q) { // borra el fichero de una canción de ganador
    if (!name) return;
    await qq('DELETE FROM files WHERE name=$1', [name]);
    const f = fileCache.get(name);
    if (f) { fileBytes -= f.data.length; fileCache.delete(name); }
  }
  async function rmPhoto(p, qq = q) { // borra el fichero solo si ya no lo usa ningún nominado ni persona
    if (!p || !/^\/uploads\/[\w.-]+$/.test(p)) return;
    const used = (await qq('SELECT (SELECT COUNT(*) FROM nominees WHERE photo=$1)::int + (SELECT COUNT(*) FROM people WHERE photo=$1)::int AS n', [p]))[0].n;
    if (used) return;
    const name = p.slice(9);
    await qq('DELETE FROM files WHERE name=$1', [name]);
    const f = fileCache.get(name);
    if (f) { fileBytes -= f.data.length; fileCache.delete(name); }
  }

  // ---------- Rondas y participantes ----------
  // Frases de la gala con su estado (ready = ya hay mp3 subido)
  async function clipStatus(script) {
    const have = new Set((await q("SELECT name FROM files WHERE name LIKE 'v-%'")).map((r) => r.name));
    const lines = script.map((text) => ({ text, ready: have.has(clipName(text)) }));
    return { need: lines.length, ready: lines.filter((l) => l.ready).length, lines };
  }
  async function putClip(text, buf) {
    const name = clipName(text);
    await q("INSERT INTO files(name,mime,data) VALUES($1,'audio/mpeg',$2) ON CONFLICT(name) DO UPDATE SET data=excluded.data", [name, buf]);
    const f = fileCache.get(name);
    if (f) { fileBytes -= f.data.length; fileCache.delete(name); }
  }
  const playable = async (qq = q) =>
    qq(`SELECT c.id,c.name,c.description,c.name_en,c.description_en,c.played FROM categories c
        WHERE c.active=1 AND (SELECT COUNT(*) FROM nominees n WHERE n.category_id=c.id) >= 2
        ORDER BY c.position,c.id`);
  const nextUnplayed = async (S, qq = q) => {
    const live = ['present', 'round', 'locked'].includes(S.phase) ? num(S, 'round_cat') : 0;
    return (await playable(qq)).find((c) => !c.played && c.id !== live)?.id ?? null;
  };
  // Votos efectivos por nominado. Si el premio tiene un ganador fijo, ese nominado nunca baja de «el que más tiene + 1»: gana sea cual sea el reparto real (y aunque no vote nadie).
  function fixedBoost(list, base) {
    const out = new Map(list.map((n) => [n.id, base(n)]));
    const fx = list.find((n) => n.fixed);
    if (fx) out.set(fx.id, Math.max(out.get(fx.id), 1 + Math.max(0, ...list.filter((n) => n.id !== fx.id).map((n) => out.get(n.id)))));
    return out;
  }
  async function resultOf(catId) {
    const [cs, list] = await Promise.all([
      q('SELECT nominee_id AS n, COUNT(*)::int AS c FROM votes WHERE category_id=$1 GROUP BY nominee_id', [catId]),
      q('SELECT id,name,comment,comment_en,photo,bonus,fixed FROM nominees WHERE category_id=$1 ORDER BY position,id', [catId]),
    ]);
    const counts = new Map(cs.map((r) => [r.n, r.c]));
    const real = list.reduce((s, n) => s + (counts.get(n.id) || 0), 0);
    const effs = fixedBoost(list, (n) => Math.max(0, (counts.get(n.id) || 0) + n.bonus)); // votos reales + ajuste manual del admin (+ el ganador fijo, si lo hay)
    const eff = (n) => effs.get(n.id);
    const total = list.reduce((s, n) => s + eff(n), 0);
    const nominees = list.map((n) => {
      const votes = eff(n);
      return { id: n.id, name: n.name, comment: n.comment, comment_en: n.comment_en, photo: n.photo, votes, pct: total ? Math.round((votes / total) * 1000) / 10 : 0 };
    });
    const max = Math.max(0, ...nominees.map((n) => n.votes));
    // Una misma persona puesta varias veces en un premio (Bombero del Año, Putu Crack…) cuenta como un solo nominado: sus votos se suman y gana una vez, nunca «empate» consigo misma. Solo para el resultado.
    const key = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const groups = new Map(), repOf = {};
    for (const n of nominees) { const k = key(n.name); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); }
    const merged = [...groups.values()].map((g) => {
      const votes = g.reduce((a, n) => a + n.votes, 0);
      g.forEach((n) => { repOf[n.id] = g[0].id; });
      return { ...g[0], votes, pct: total ? Math.round((votes / total) * 1000) / 10 : 0 };
    });
    const gmax = Math.max(0, ...merged.map((n) => n.votes));
    return { total, real, nominees, winners: max ? nominees.filter((n) => n.votes === max).map((n) => n.id) : [],
      merged, mergedWinners: gmax ? merged.filter((n) => n.votes === gmax).map((n) => n.id) : [], repOf };
  }

  // Parte común del estado (igual para todos los móviles): se calcula UNA vez por versión, aunque lleguen 50 peticiones a la vez.
  let shared = { v: -1, p: null };
  function sharedState() {
    if (shared.v === version && shared.p) return shared.p;
    const entry = { v: version, p: computeShared() };
    shared = entry;
    entry.p.catch(() => { if (shared === entry) shared = { v: -1, p: null }; });
    return entry.p;
  }
  async function computeShared() {
    const S = await settingsOf();
    const phase = S.phase;
    const present = getPresent();
    // voice: ajustes de la voz de la pantalla grande (se eligen en el panel de admin; test = marca de tiempo para "Probar voz")
    const base = { phase, version, allowChange: S.allow_change === '1', present, voice: { on: S.voice_on === '1', name: S.voice_name || '', test: Number(S.voice_test) || 0, sfx: S.sfx_on !== '0', sfxTest: Number(S.sfx_test) || 0, music: Number(S.music_vol) || 0 },
      // intro: orden de reproducir/parar el vídeo de la pantalla grande (ts = marca de tiempo de la última orden)
      intro: { play: String(S.intro || '').startsWith('p'), ts: Number(String(S.intro || '').slice(2)) || 0 } };
    if (phase === 'off') return { state: base };
    const list = await playable();
    if (phase === 'lobby') return { state: { ...base, rounds: list.length } };
    if (phase === 'final') {
      const played = list.filter((c) => c.played);
      const rs = await Promise.all(played.map((c) => resultOf(c.id)));
      return {
        state: {
          ...base, rounds: list.length,
          winners: played.map((c, i) => ({
            category: { id: c.id, name: c.name, name_en: c.name_en }, total: rs[i].total, winners: rs[i].merged.filter((n) => rs[i].mergedWinners.includes(n.id)),
          })),
        },
      };
    }
    const cid = num(S, 'round_cat');
    const cat = list.find((c) => c.id === cid) ?? (await q('SELECT id,name,description,name_en,description_en FROM categories WHERE id=$1', [cid]))[0];
    if (!cat) return { state: { ...base, phase: 'lobby', rounds: list.length } };
    const r = await resultOf(cid);
    const reveal = phase === 'reveal';
    const round = {
      category: { id: cat.id, name: cat.name, description: cat.description, name_en: cat.name_en, description_en: cat.description_en },
      index: list.findIndex((c) => c.id === cid) + 1, total: list.length,
      endsAt: num(S, 'round_ends'), durationMs: num(S, 'round_ms'), voted: null,
      presIdx: phase === 'present' ? num(S, 'pres_idx') : -1,
      progress: { voted: r.real, present: Math.max(present, r.real) },
      nominees: reveal ? r.merged : r.nominees.map((n) => ({ id: n.id, name: n.name, comment: n.comment, comment_en: n.comment_en, photo: n.photo })),
    };
    if (reveal) { round.votes = r.total; round.winners = r.mergedWinners; round.repOf = r.repOf; }
    return { state: { ...base, round }, cid };
  }

  // Estado visible para participantes y pantalla (voterId null = pantalla). Sin conteos mientras se vota.
  async function publicState(voterId) {
    const { state, cid } = await sharedState();
    const present = getPresent(); // los conectados se leen siempre frescos (no dependen de la versión en caché)
    const out = { ...state, now: Date.now(), present };
    if (state.round) {
      const mine = voterId
        ? (await q('SELECT nominee_id AS n FROM votes WHERE voter=$1 AND category_id=$2', [voterHash(voterId), cid]))[0]?.n ?? null
        : null;
      out.round = { ...state.round, voted: state.round.repOf && mine !== null ? (state.round.repOf[mine] ?? mine) : mine, progress: { ...state.round.progress, present: Math.max(present, state.round.progress.voted) } };
    }
    return out;
  }

  async function castVote(voterId, categoryId, nomineeId) {
    const h = voterHash(voterId);
    const result = await db.tx(async (t) => {
      await t.q("SELECT 1 FROM settings WHERE key='phase' FOR SHARE"); // bloqueo compartido: un cambio de fase espera a los votos en curso
      const S = await settingsOf(t.q);
      const ends = num(S, 'round_ends');
      if (['locked', 'reveal', 'final'].includes(S.phase) || (S.phase === 'round' && ends && Date.now() > ends + GRACE))
        throw new HttpError(403, 'La votación está cerrada.', 'closed');
      if (S.phase !== 'round') throw new HttpError(403, 'La votación aún no ha empezado.', 'inactive');
      if (categoryId !== num(S, 'round_cat')) throw new HttpError(409, 'Esa votación ya no está abierta.', 'wrong_round');
      const nom = (await t.q('SELECT category_id FROM nominees WHERE id=$1', [nomineeId]))[0];
      if (!nom || nom.category_id !== categoryId) throw new HttpError(400, 'Nominado no válido.', 'bad_nominee');
      let prev = (await t.q('SELECT nominee_id AS n FROM votes WHERE voter=$1 AND category_id=$2', [h, categoryId]))[0];
      if (!prev) {
        const ins = await t.q('INSERT INTO votes(voter,category_id,nominee_id,created_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [h, categoryId, nomineeId, Date.now()]);
        if (ins.count) return {};
        prev = (await t.q('SELECT nominee_id AS n FROM votes WHERE voter=$1 AND category_id=$2', [h, categoryId]))[0]; // dos peticiones a la vez del mismo dispositivo
        if (!prev) return {};
      }
      if (prev.n === nomineeId) return { already: true }; // reintento idempotente
      if (S.allow_change !== '1') throw new HttpError(409, 'Ya has votado en esta categoría.', 'already_voted');
      await t.q('UPDATE votes SET nominee_id=$1, created_at=$2 WHERE voter=$3 AND category_id=$4', [nomineeId, Date.now(), h, categoryId]);
      return { changed: true };
    });
    if (!result.already) bump();
    return { ok: true, ...result };
  }

  // ---------- Admin ----------
  async function overview() {
    const [S, cs, cats, noms, people, tot, st] = await Promise.all([
      settingsOf(),
      q('SELECT nominee_id AS n, COUNT(*)::int AS c FROM votes GROUP BY nominee_id'),
      q('SELECT id,name,description,name_en,description_en,position,active,played,(song IS NOT NULL) AS has_song,song_name,song_hit,song_max,song_vol FROM categories ORDER BY position,id'),
      q('SELECT id,category_id,name,comment,comment_en,photo,position,bonus,fixed FROM nominees ORDER BY position,id'),
      q('SELECT id,name,photo FROM people ORDER BY lower(name),id'),
      q('SELECT COUNT(*)::int AS c, COUNT(DISTINCT voter)::int AS v FROM votes'),
      q("SELECT (SELECT COUNT(*) FROM files WHERE name NOT LIKE 'v-%' AND name NOT LIKE 'song-%')::int AS photos, (SELECT COUNT(*) FROM backups)::int AS backups"),
    ]);
    const counts = new Map(cs.map((r) => [r.n, r.c]));
    const categories = cats.map((c) => {
      // votes = lo que se muestra (reales + ajuste); real = votos de verdad; bonus = ajuste del admin
      const mine = noms.filter((n) => n.category_id === c.id);
      const effs = fixedBoost(mine, (n) => Math.max(0, (counts.get(n.id) || 0) + n.bonus));
      const nominees = mine.map((n) => ({ ...n, fixed: !!n.fixed,  real: counts.get(n.id) || 0, votes: effs.get(n.id) }));
      const { has_song: hasSong, song_name: songName, song_hit: songHit, song_max: songMax, song_vol: songVol, ...cat } = c;
      return { ...cat, hasSong: !!hasSong, songName, songHit, songMax, songVol, active: !!c.active, played: !!c.played, nominees, total: nominees.reduce((s, n) => s + n.votes, 0), real: nominees.reduce((s, n) => s + n.real, 0) };
    });
    return {
      now: Date.now(),
      phase: S.phase,
      roundCat: num(S, 'round_cat'),
      roundEnds: num(S, 'round_ends'),
      roundSeconds: Number(S.round_seconds ?? 30),
      presentMode: S.present_mode !== '0',
      voiceOn: S.voice_on === '1',
      voiceName: S.voice_name || '',
      sfxOn: S.sfx_on !== '0',
      musicVol: Number(S.music_vol) || 0,
      presIdx: num(S, 'pres_idx'),
      nextCategoryId: await nextUnplayed(S),
      people,
      allowChange: S.allow_change === '1',
      publicUrl: S.public_url || '',
      commentMax: 200,
      maxNominees: MAX_NOMINEES,
      hiddenPeople: (() => { try { return JSON.parse(S.hidden_people || '[]'); } catch { return []; } })(),
      totalVotes: tot[0].c,
      voters: tot[0].v,
      storage: { photos: st[0].photos, backups: st[0].backups },
      voiceClips: await clipStatus(scriptOf(cats, noms)),
      categories,
      version,
    };
  }

  const nextPos = async (table, where = '', arg) =>
    (await q(`SELECT COALESCE(MAX(position),-1)+1 AS p FROM ${table} ${where}`, arg === undefined ? [] : [arg]))[0].p;
  const catOr404 = async (id, qq = q) => {
    const c = (await qq('SELECT * FROM categories WHERE id=$1', [id]))[0];
    if (!c) throw new HttpError(404, 'Categoría no encontrada.');
    return c;
  };
  const nomOr404 = async (id) => {
    const n = (await q('SELECT * FROM nominees WHERE id=$1', [id]))[0];
    if (!n) throw new HttpError(404, 'Nominado no encontrado.');
    return n;
  };
  const personOr404 = async (id) => {
    const p = (await q('SELECT * FROM people WHERE id=$1', [id]))[0];
    if (!p) throw new HttpError(404, 'Persona no encontrada.');
    return p;
  };
  const checkOrder = (ids, existing) => {
    if (!Array.isArray(ids) || JSON.stringify(ids.map(Number).sort((a, b) => a - b)) !== JSON.stringify(existing.map((r) => r.id).sort((a, b) => a - b)))
      throw new HttpError(400, 'Orden no válido.');
  };

  // Copia de seguridad: instantánea JSON de toda la gala (una sola sentencia = foto consistente). Se conservan las 40 últimas.
  async function backup(label = 'manual') {
    const id = (await q(
      `INSERT INTO backups(label,data) SELECT $1, jsonb_build_object(
         'settings', (SELECT COALESCE(jsonb_agg(s), '[]') FROM settings s WHERE key <> 'secret'),
         'categories', (SELECT COALESCE(jsonb_agg(c), '[]') FROM categories c),
         'nominees', (SELECT COALESCE(jsonb_agg(n), '[]') FROM nominees n),
         'people', (SELECT COALESCE(jsonb_agg(p), '[]') FROM people p),
         'votes', (SELECT COALESCE(jsonb_agg(v), '[]') FROM votes v)) RETURNING id`, [label]))[0].id;
    await q('DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY id DESC LIMIT 40)');
    return `copia-${id}-${label}`;
  }
  const safeBackup = async (label) => { try { await backup(label); } catch (e) { console.error('backup', e.message); } };

  const validSeconds = (s) => Number.isInteger(s) && (s === 0 || (s >= 5 && s <= 600));
  let ticking = false;

  const api = {
    publicState, castVote, overview, backup,
    version: () => version,
    bump,
    getSetting,
    ping: () => q('SELECT 1 AS ok'),
    getFile,
    putClip,
    getClip: (text) => getFile(clipName(String(text))),
    // Mando de la gala (estilo Kahoot): off -> lobby -> round -> locked -> reveal -> (next) ... -> final
    async control({ action, categoryId, seconds, roundSeconds, allowChange, presentMode, voiceOn, voiceName, voiceTest, sfxOn, sfxTest, musicVol, intro, hiddenPeople }) {
      if (hiddenPeople !== undefined) await setSetting('hidden_people', JSON.stringify(hiddenPeople)); // personas que el admin ya no quiere ver en "Sin foto"
      if (voiceOn !== undefined) await setSetting('voice_on', voiceOn ? '1' : '0');
      if (voiceName !== undefined) await setSetting('voice_name', String(voiceName).slice(0, 120));
      if (voiceTest) await setSetting('voice_test', Date.now());
      if (sfxOn !== undefined) await setSetting('sfx_on', sfxOn ? '1' : '0');
      if (musicVol !== undefined) await setSetting('music_vol', Math.max(0, Math.min(100, Math.round(Number(musicVol) || 0))));
      if (sfxTest) await setSetting('sfx_test', Date.now());
      if (intro) await setSetting('intro', (intro === 'play' ? 'p:' : 's:') + Date.now());
      if (allowChange !== undefined) await setSetting('allow_change', allowChange ? '1' : '0');
      if (presentMode !== undefined) await setSetting('present_mode', presentMode ? '1' : '0');
      if (roundSeconds !== undefined) {
        const s = Number(roundSeconds);
        if (!validSeconds(s)) throw new HttpError(400, 'El tiempo debe ser 0 (sin límite) o entre 5 y 600 segundos.');
        await setSetting('round_seconds', s);
      }
      if (action !== undefined) {
        if (!ACTIONS.includes(action)) throw new HttpError(400, 'Acción no válida.');
        if (['off', 'lobby', 'reveal', 'final'].includes(action)) await safeBackup('gala-' + action);
        await db.tx(async (t) => {
          await t.q("SELECT 1 FROM settings WHERE key='phase' FOR UPDATE"); // espera a los votos en curso y bloquea otros cambios de fase
          const S = await settingsOf(t.q);
          const set = (k, v) => setSetting(k, v, t.q);
          const secsOf = (v) => {
            const s = v === undefined || v === '' || v === null ? Number(S.round_seconds ?? 30) : Number(v);
            if (!validSeconds(s)) throw new HttpError(400, 'Tiempo no válido.');
            return s;
          };
          // Abre la votación con su cuenta atrás (la duración se guarda para que la barra de tiempo sea exacta en cualquier móvil)
          const openVoting = async (s) => {
            await set('round_ends', s ? Date.now() + s * 1000 : 0);
            await set('round_ms', s * 1000);
            await set('pres_idx', -1);
            await set('phase', 'round');
          };
          const launch = async (id) => {
            const cat = id == null ? null : (await playable(t.q)).find((c) => c.id === id);
            if (!cat) throw new HttpError(409, id == null ? 'No quedan categorías por votar.' : 'La categoría necesita estar activa y tener al menos 2 nominados.');
            const s = secsOf(seconds);
            await set('round_cat', cat.id);
            if (S.present_mode === '0') return openVoting(s);
            await set('pend_secs', s); // la votación se abrirá al terminar la presentación de los nominados
            await set('round_ends', 0); await set('round_ms', 0); await set('pres_idx', -1);
            await set('phase', 'present');
          };
          const needPresent = () => { if (S.phase !== 'present') throw new HttpError(409, 'No hay ninguna presentación en curso.'); };
          if (action === 'off' || action === 'lobby') {
            await set('round_cat', 0); await set('round_ends', 0); await set('pres_idx', -1); await set('phase', action);
          } else if (action === 'final') await set('phase', 'final');
          else if (action === 'start') await launch(categoryId === undefined ? await nextUnplayed(S, t.q) : categoryId);
          else if (action === 'next') {
            const id = await nextUnplayed(S, t.q);
            if (id === null) await set('phase', 'final'); else await launch(id);
          } else if (action === 'step') { // siguiente nominado; tras el último se abre la votación
            needPresent();
            const n = (await t.q('SELECT COUNT(*)::int AS n FROM nominees WHERE category_id=$1', [num(S, 'round_cat')]))[0].n;
            const idx = num(S, 'pres_idx');
            if (idx + 1 >= n) await openVoting(secsOf(S.pend_secs)); else await set('pres_idx', idx + 1);
          } else if (action === 'prev') {
            needPresent();
            await set('pres_idx', Math.max(-1, num(S, 'pres_idx') - 1));
          } else if (action === 'open') {
            needPresent();
            await openVoting(secsOf(S.pend_secs));
          } else if (action === 'lock') {
            if (S.phase !== 'round') throw new HttpError(409, 'No hay ninguna votación abierta.');
            await set('phase', 'locked');
          } else if (action === 'reveal') {
            if (S.phase !== 'round' && S.phase !== 'locked') throw new HttpError(409, 'No hay ninguna votación que revelar.');
            await t.q('UPDATE categories SET played=1 WHERE id=$1', [num(S, 'round_cat')]);
            await set('phase', 'reveal');
          }
        });
      }
      bump();
    },
    // Cierra solo la votación cuando vence la cuenta atrás (lo llama el servidor cada 0,5 s). Una sola sentencia atómica.
    async tick() {
      if (ticking) return;
      ticking = true;
      try {
        const r = await q(
          `UPDATE settings SET value='locked' WHERE key='phase' AND value='round'
             AND (SELECT value::bigint FROM settings WHERE key='round_ends') > 0
             AND (SELECT value::bigint FROM settings WHERE key='round_ends') + $1 < $2`, [GRACE, Date.now()]);
        if (r.count) bump();
      } finally { ticking = false; }
    },
    async setPublicUrl(url) {
      let u;
      try { u = new URL(url); } catch { throw new HttpError(400, 'URL no válida.'); }
      if (!/^https?:$/.test(u.protocol)) throw new HttpError(400, 'La URL debe ser http o https.');
      await setSetting('public_url', u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')));
    },
    async createCategory({ name, description }) {
      name = clean(name, 80);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      const id = (await q('INSERT INTO categories(name,description,position) VALUES($1,$2,$3) RETURNING id',
        [name, clean(description, 200), await nextPos('categories')]))[0].id;
      bump();
      return id;
    },
    async updateCategory(id, { name, description, active, name_en, description_en }) {
      const c = await catOr404(id);
      const n = name === undefined ? c.name : clean(name, 80);
      if (!n) throw new HttpError(400, 'El nombre es obligatorio.');
      await q('UPDATE categories SET name=$1, description=$2, active=$3, name_en=$4, description_en=$5 WHERE id=$6',
        [n, description === undefined ? c.description : clean(description, 200), active === undefined ? c.active : active ? 1 : 0,
          name_en === undefined ? c.name_en : clean(name_en, 80), description_en === undefined ? c.description_en : clean(description_en, 200), id]);
      bump();
    },
    async deleteCategory(id) {
      await catOr404(id);
      const photos = (await q('SELECT photo FROM nominees WHERE category_id=$1', [id])).map((r) => r.photo);
      const song = (await q('SELECT song FROM categories WHERE id=$1', [id]))[0].song;
      await safeBackup('antes-borrar-categoria');
      await db.tx(async (t) => {
        await t.q("SELECT 1 FROM settings WHERE key='phase' FOR UPDATE");
        await t.q('DELETE FROM categories WHERE id=$1', [id]);
        const S = await settingsOf(t.q);
        if (num(S, 'round_cat') === id) {
          await setSetting('round_cat', 0, t.q); await setSetting('round_ends', 0, t.q);
          // En la final o en la espera no se saca a nadie de su pantalla: solo se sale de una ronda en curso
          if (!['final', 'off', 'lobby'].includes(S.phase)) await setSetting('phase', 'lobby', t.q);
        }
        for (const p of photos) await rmPhoto(p, t.q);
        await rmSong(song, t.q);
      });
      bump();
    },
    async reorderCategories(ids) {
      checkOrder(ids, await q('SELECT id FROM categories'));
      await db.tx(async (t) => { for (const [i, id] of ids.entries()) await t.q('UPDATE categories SET position=$1 WHERE id=$2', [i, Number(id)]); });
      bump();
    },
    async createNominee(categoryId, { name, personId, comment }) {
      await catOr404(categoryId);
      let photo = null;
      if (personId != null) { // desde la biblioteca: copia el nombre y referencia la misma foto
        const p = (await q('SELECT name,photo FROM people WHERE id=$1', [Number(personId) || 0]))[0];
        if (!p) throw new HttpError(404, 'Persona no encontrada.');
        name = p.name; photo = p.photo;
      }
      name = clean(name, 60); comment = clean(comment, 200);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      try {
        const id = await db.tx(async (t) => {
          await catOr404(categoryId, (sql, p) => t.q(sql + ' FOR UPDATE', p)); // serializa altas en la misma categoría (el tope de 4 va en un trigger)
          const pos = (await t.q('SELECT COALESCE(MAX(position),-1)+1 AS p FROM nominees WHERE category_id=$1', [categoryId]))[0].p;
          return (await t.q('INSERT INTO nominees(category_id,name,comment,photo,position) VALUES($1,$2,$3,$4,$5) RETURNING id', [categoryId, name, comment, photo, pos]))[0].id;
        });
        bump();
        return id;
      } catch (e) {
        if (String(e.message).includes('MAX_NOMINEES')) throw new HttpError(409, `Máximo ${MAX_NOMINEES} nominados por categoría.`, 'max_nominees');
        throw e;
      }
    },
    async updateNominee(id, { name, comment, comment_en }) {
      const n = await nomOr404(id);
      name = name === undefined ? n.name : clean(name, 60);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      await q('UPDATE nominees SET name=$1, comment=$2, comment_en=$3 WHERE id=$4', [name, comment === undefined ? n.comment : clean(comment, 200), comment_en === undefined ? n.comment_en : clean(comment_en, 200), id]);
      bump();
    },
    // Separa "Adela, por barranquismo" en nombre "Adela" + comentario. No toca grupos, nombres sin coma ni los que ya tienen comentario;
    // solo si el texto que lee el locutor queda idéntico (así los audios subidos siguen valiendo).
    async splitComments() {
      const rows = await q("SELECT id,name FROM nominees WHERE comment='' ORDER BY id");
      const todo = [], skipped = [];
      for (const r of rows) {
        if (!r.name.includes(',') || isGroup(r.name)) continue;
        const i = r.name.indexOf(','), name = clean(r.name.slice(0, i), 60), comment = clean(r.name.slice(i + 1), 200);
        if (name && comment && voiceText(name, comment) === voiceText(r.name)) todo.push([r.id, name, comment]); else skipped.push(r.name);
      }
      if (todo.length) {
        await safeBackup('antes-separar-comentarios');
        await db.tx(async (t) => { for (const [id, name, comment] of todo) await t.q('UPDATE nominees SET name=$1, comment=$2 WHERE id=$3', [name, comment, id]); });
        bump();
      }
      return { split: todo.length, skipped };
    },
    async setPhoto(id, buf, ext) {
      const n = await nomOr404(id);
      const file = '/uploads/' + await putFile(String(id), buf, ext);
      await q('UPDATE nominees SET photo=$1 WHERE id=$2', [file, id]);
      await rmPhoto(n.photo);
      bump();
      return file;
    },
    async removePhoto(id) {
      const n = await nomOr404(id);
      await q('UPDATE nominees SET photo=NULL WHERE id=$1', [id]);
      await rmPhoto(n.photo);
      bump();
    },
    async readBackup(id) { // solo lectura: premios, nominados y personas de una copia (para poder deshacer cambios)
      const r = (await q('SELECT label,created_at,data FROM backups WHERE id=$1', [id]))[0];
      if (!r) throw new HttpError(404, 'Copia no encontrada.');
      return { label: r.label, createdAt: r.created_at, categories: r.data.categories, nominees: r.data.nominees, people: r.data.people };
    },
    async deleteNominee(id) {
      const n = await nomOr404(id);
      const S = await settingsOf();
      if (['present', 'round', 'locked'].includes(S.phase) && num(S, 'round_cat') === n.category_id
        && (await q('SELECT COUNT(*)::int AS c FROM nominees WHERE category_id=$1', [n.category_id]))[0].c <= 2)
        throw new HttpError(409, 'Esa votación está en marcha: no se puede dejar con menos de 2 nominados. Párala antes.', 'round_active');
      await q('DELETE FROM nominees WHERE id=$1', [id]);
      await rmPhoto(n.photo);
      bump();
    },
    async reorderNominees(categoryId, ids) {
      await catOr404(categoryId);
      checkOrder(ids, await q('SELECT id FROM nominees WHERE category_id=$1', [categoryId]));
      await db.tx(async (t) => { for (const [i, id] of ids.entries()) await t.q('UPDATE nominees SET position=$1 WHERE id=$2', [i, Number(id)]); });
      bump();
    },
    async resetVotes(categoryId) {
      if (Array.isArray(categoryId)) for (const id of categoryId) await catOr404(id); // primero se valida todo: si falta alguna, no se borra nada
      await safeBackup('antes-reiniciar');
      let r;
      if (Array.isArray(categoryId)) { // varias categorías de golpe (reinicio masivo)
        let n = 0;
        for (const id of categoryId) {
          await catOr404(id);
          await q('UPDATE categories SET played=0 WHERE id=$1', [id]);
          await q('UPDATE nominees SET bonus=0 WHERE category_id=$1', [id]);
          n += (await q('DELETE FROM votes WHERE category_id=$1', [id])).count;
        }
        bump();
        return n;
      }
      if (categoryId == null) {
        await q('UPDATE categories SET played=0');
        await q('UPDATE nominees SET bonus=0');
        r = await q('DELETE FROM votes');
      } else {
        await catOr404(categoryId);
        await q('UPDATE categories SET played=0 WHERE id=$1', [categoryId]);
        await q('UPDATE nominees SET bonus=0 WHERE category_id=$1', [categoryId]);
        r = await q('DELETE FROM votes WHERE category_id=$1', [categoryId]);
      }
      bump();
      return r.count;
    },
    // Ajuste manual de votos (para cambiar el resultado desde el panel). El ajuste se suma a los votos reales y se ve en vivo, también ya revelado.
    async putSong(categoryId, buf, title = '') { // sube (o cambia) la canción de un premio
      const c = await catOr404(categoryId);
      const name = `song-${categoryId}-${crypto.randomBytes(4).toString('hex')}.mp3`;
      await q('INSERT INTO files(name,mime,data) VALUES($1,$2,$3)', [name, MIME.mp3, buf]);
      await q('UPDATE categories SET song=$1, song_name=$2 WHERE id=$3', [name, String(title).slice(0, 80), categoryId]);
      await rmSong(c.song);
      bump();
    },
    async setSongCfg(categoryId, b) {
      const c = await catOr404(categoryId);
      if (!c.song) throw new HttpError(409, 'Este premio no tiene canción.');
      const hit = Number(b.hit), max = Math.round(Number(b.max)), vol = Math.round(Number(b.vol));
      if (!(hit >= 0 && hit <= 1200) || !(max >= 0 && max <= 300) || !(vol >= 10 && vol <= 100)) throw new HttpError(400, 'Ajustes de la canción no válidos.');
      await q('UPDATE categories SET song_hit=$1, song_max=$2, song_vol=$3 WHERE id=$4', [hit, max, vol, categoryId]);
      bump();
    },
    async removeSong(categoryId) {
      const c = await catOr404(categoryId);
      await q("UPDATE categories SET song=NULL, song_name='' WHERE id=$1", [categoryId]);
      await rmSong(c.song);
      bump();
    },
    async getSong(categoryId, publicOnly) { // publicOnly: solo la del premio en curso (la pantalla la baja al presentarlo, mucho antes de revelar)
      const c = (await q('SELECT song FROM categories WHERE id=$1', [categoryId]))[0];
      if (!c || !c.song) return null;
      if (publicOnly) { const S = await settingsOf(); if (!['present', 'round', 'locked', 'reveal'].includes(S.phase) || num(S, 'round_cat') !== categoryId) return null; }
      return getFile(c.song);
    },
    async songOf(categoryId) { // {hit,max,vol} de la canción del premio, o null
      const c = (await q('SELECT song,song_hit,song_max,song_vol FROM categories WHERE id=$1', [categoryId]))[0];
      return c && c.song ? { hit: c.song_hit, max: c.song_max, vol: c.song_vol } : null;
    },
    async setFixed(nomineeId, on) { // ganador previsto: pase lo que pase en las urnas, este nominado gana su premio (solo uno por premio)
      const n = await nomOr404(nomineeId);
      await db.tx(async (t) => {
        await t.q('UPDATE nominees SET fixed=0 WHERE category_id=$1', [n.category_id]);
        if (on) await t.q('UPDATE nominees SET fixed=1 WHERE id=$1', [nomineeId]);
      });
      bump();
      return !!on;
    },
    async setBonus(nomineeId, bonus) {
      await nomOr404(nomineeId);
      bonus = Number(bonus);
      if (!Number.isInteger(bonus) || Math.abs(bonus) > 100000) throw new HttpError(400, 'Ajuste no válido.');
      await q('UPDATE nominees SET bonus=$1 WHERE id=$2', [bonus, nomineeId]);
      bump();
    },
    async forceWinner(nomineeId) { // reparte los votos como si hubiera votado todo el que está conectado, con este nominado ganando con claridad
      const n = await nomOr404(nomineeId);
      const rows = await q('SELECT n.id, (SELECT COUNT(*)::int FROM votes v WHERE v.nominee_id=n.id) AS real FROM nominees n WHERE n.category_id=$1', [n.category_id]);
      const real = rows.reduce((s, r) => s + r.real, 0);
      const votes = new Map(rows.map((r) => [r.id, r.real]));
      const others = rows.filter((r) => r.id !== n.id);
      let missing = Math.max(getPresent(), real, 1) - real; // lo que falta para que "haya votado todo el mundo"
      const w = others.length ? Math.ceil(missing * 0.6) : missing; // ~60 % de los que faltan, para el ganador; el resto al azar entre los demás
      votes.set(n.id, votes.get(n.id) + w); missing -= w;
      for (; missing > 0; missing--) { const o = others[Math.floor(Math.random() * others.length)]; votes.set(o.id, votes.get(o.id) + 1); }
      while (others.length) { // el ganador queda por delante de todos: si no, el que va en cabeza le pasa votos (el total no cambia)
        const top = others.reduce((x, y) => (votes.get(y.id) > votes.get(x.id) ? y : x));
        if (votes.get(n.id) > votes.get(top.id)) break;
        votes.set(top.id, votes.get(top.id) - 1); votes.set(n.id, votes.get(n.id) + 1);
      }
      await db.tx(async (t) => { for (const r of rows) await t.q('UPDATE nominees SET bonus=$1 WHERE id=$2', [votes.get(r.id) - r.real, r.id]); });
      bump();
      return votes.get(n.id) - rows.find((r) => r.id === n.id).real;
    },
    async exportAll() {
      const o = await overview();
      return { exportedAt: new Date().toISOString(), phase: o.phase, totalVotes: o.totalVotes, voters: o.voters, categories: o.categories };
    },
    // ---------- Biblioteca de personas ----------
    async createPerson({ name }) {
      name = clean(name, 60);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      const id = (await q('INSERT INTO people(name) VALUES($1) RETURNING id', [name]))[0].id;
      bump();
      return id;
    },
    async personFromNominee(nomineeId) { // guarda un nominado ya creado en la biblioteca
      const n = await nomOr404(nomineeId);
      const name = spoken(n.name); // la biblioteca guarda solo el nombre de la persona ("Adela, por barranquismo…" -> "Adela")
      const dup = (await q('SELECT id,photo FROM people WHERE lower(name)=lower($1)', [name]))[0];
      if (dup) {
        if (!dup.photo && n.photo) { await q('UPDATE people SET photo=$1 WHERE id=$2', [n.photo, dup.id]); bump(); }
        return dup.id;
      }
      const id = (await q('INSERT INTO people(name,photo) VALUES($1,$2) RETURNING id', [name, n.photo]))[0].id;
      bump();
      return id;
    },
    async updatePerson(id, { name }) {
      await personOr404(id);
      name = clean(name, 60);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      await q('UPDATE people SET name=$1 WHERE id=$2', [name, id]);
      bump();
    },
    async setPersonPhoto(id, buf, ext) {
      const p = await personOr404(id);
      const file = '/uploads/' + await putFile('p' + id, buf, ext);
      await q('UPDATE people SET photo=$1 WHERE id=$2', [file, id]);
      await rmPhoto(p.photo);
      bump();
      return file;
    },
    async removePersonPhoto(id) {
      const p = await personOr404(id);
      await q('UPDATE people SET photo=NULL WHERE id=$1', [id]);
      await rmPhoto(p.photo);
      bump();
    },
    async tidyPeople() { // deja en la biblioteca solo el nombre de cada persona: "Adela, por barranquismo…" -> "Adela"; une los duplicados conservando la foto
      const keep = new Map(); let fixed = 0;
      const rows = await q('SELECT id,name,photo FROM people ORDER BY id'), names = new Set(rows.map((p) => spoken(p.name).toLowerCase()));
      for (const p of rows) {
        let name = spoken(p.name);
        const m = name.match(/^(\S+)\s+\p{Ll}/u); // "Melchor y su razón" es Melchor, si Melchor ya está en la biblioteca
        if (m && names.has(m[1].toLowerCase())) name = m[1];
        const k = name.toLowerCase(), first = keep.get(k);
        if (!first) {
          keep.set(k, { id: p.id, photo: p.photo });
          if (name !== p.name) { await q('UPDATE people SET name=$1 WHERE id=$2', [name, p.id]); fixed++; }
          continue;
        }
        if (!first.photo && p.photo) { await q('UPDATE people SET photo=$1 WHERE id=$2', [p.photo, first.id]); first.photo = p.photo; }
        await q('DELETE FROM people WHERE id=$1', [p.id]);
        await rmPhoto(p.photo); // solo borra el fichero si ya no lo usa nadie
        fixed++;
      }
      if (fixed) bump();
      return fixed;
    },
    async deletePerson(id) {
      const p = await personOr404(id);
      await q('DELETE FROM people WHERE id=$1', [id]);
      await rmPhoto(p.photo);
      bump();
    },
    // sesiones de admin (persisten entre reinicios)
    async createSession() {
      const token = crypto.randomBytes(32).toString('base64url');
      await q('DELETE FROM sessions WHERE expires < $1', [Date.now()]);
      await q('INSERT INTO sessions(token,expires) VALUES($1,$2)', [token, Date.now() + 7 * 24 * 3600 * 1000]);
      return token;
    },
    validSession: async (token) => !!token && (await q('SELECT 1 AS x FROM sessions WHERE token=$1 AND expires>$2', [token, Date.now()])).length > 0,
    deleteSession: (token) => q('DELETE FROM sessions WHERE token=$1', [token || '']),
    close: () => db.close(),
    kind: db.kind,
  };
  return api;
}
