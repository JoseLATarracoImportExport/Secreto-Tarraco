// Capa de datos: SQLite (node:sqlite, síncrono => las escrituras se serializan solas)
// + reglas de negocio. Todo lo crítico va en transacciones BEGIN IMMEDIATE.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const MAX_NOMINEES = 4;
// Fases: off = bienvenida, lobby = sala de espera, round = votando, locked = votación cerrada sin revelar, reveal = resultado de la ronda, final = resumen
export const PHASES = ['off', 'lobby', 'round', 'locked', 'reveal', 'final'];
export const ACTIONS = ['off', 'lobby', 'start', 'next', 'lock', 'reveal', 'final'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  played INTEGER NOT NULL DEFAULT 0
);
-- Biblioteca de personas (nombre + foto) reutilizable en cualquier categoría o edición
CREATE TABLE IF NOT EXISTS people(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  photo TEXT
);
CREATE TABLE IF NOT EXISTS nominees(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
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
  created_at INTEGER NOT NULL,
  PRIMARY KEY(voter, category_id)
);
CREATE INDEX IF NOT EXISTS votes_nominee ON votes(nominee_id);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS nominees_max BEFORE INSERT ON nominees
WHEN (SELECT COUNT(*) FROM nominees WHERE category_id = NEW.category_id) >= ${MAX_NOMINEES}
BEGIN SELECT RAISE(ABORT, 'MAX_NOMINEES'); END;
`;

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function createStore(dataDir, onChange = () => {}, getPresent = () => 0) {
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'awards.db'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(SCHEMA);
  if (!db.prepare('PRAGMA table_info(categories)').all().some((c) => c.name === 'played'))
    db.exec('ALTER TABLE categories ADD COLUMN played INTEGER NOT NULL DEFAULT 0');

  const cache = new Map();
  const P = (sql) => cache.get(sql) ?? (cache.set(sql, db.prepare(sql)), cache.get(sql));
  const getSetting = (k, d = null) => P('SELECT value FROM settings WHERE key=?').get(k)?.value ?? d;
  const setSetting = (k, v) =>
    P('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  if (!getSetting('secret')) setSetting('secret', crypto.randomBytes(32).toString('hex'));
  if (!getSetting('phase')) setSetting('phase', 'off');
  if (!getSetting('allow_change')) setSetting('allow_change', '1');
  if (!getSetting('round_seconds')) setSetting('round_seconds', '30');
  const secret = getSetting('secret');

  let version = Date.now();
  const bump = () => { version++; onChange(version); };
  const voterHash = (id) => crypto.createHash('sha256').update(secret + ':' + id).digest('hex');
  const uploadsDir = path.join(dataDir, 'uploads');
  const rmPhoto = (p) => {
    if (!p || !/^\/uploads\/[\w.-]+$/.test(p)) return;
    const used = P('SELECT (SELECT COUNT(*) FROM nominees WHERE photo=?1) + (SELECT COUNT(*) FROM people WHERE photo=?1) n').get(p).n;
    if (!used) fs.rmSync(path.join(uploadsDir, path.basename(p)), { force: true });
  };

  // ---------- Rondas y participantes ----------
  const GRACE = 1500; // margen por latencia tras llegar la cuenta atrás a 0
  const num = (k) => Number(getSetting(k, '0')) || 0;
  const playable = () => {
    const n = new Map(P('SELECT category_id c, COUNT(*) n FROM nominees GROUP BY category_id').all().map((r) => [r.c, r.n]));
    return P('SELECT id,name,description,played FROM categories WHERE active=1 ORDER BY position,id').all()
      .filter((c) => (n.get(c.id) || 0) >= 2);
  };
  const nextUnplayed = () => {
    const live = ['round', 'locked'].includes(getSetting('phase')) ? num('round_cat') : 0;
    return playable().find((c) => !c.played && c.id !== live)?.id ?? null;
  };
  function resultOf(catId) {
    const counts = new Map(P('SELECT nominee_id n, COUNT(*) c FROM votes WHERE category_id=? GROUP BY nominee_id').all(catId).map((r) => [r.n, r.c]));
    const list = P('SELECT id,name,photo FROM nominees WHERE category_id=? ORDER BY position,id').all(catId);
    const total = list.reduce((s, n) => s + (counts.get(n.id) || 0), 0);
    const nominees = list.map((n) => {
      const votes = counts.get(n.id) || 0;
      return { ...n, votes, pct: total ? Math.round((votes / total) * 1000) / 10 : 0 };
    });
    const max = Math.max(0, ...nominees.map((n) => n.votes));
    return { total, nominees, winners: max ? nominees.filter((n) => n.votes === max).map((n) => n.id) : [] };
  }

  // Estado visible para participantes y pantalla (voterId null = pantalla). Sin conteos mientras se vota.
  function publicState(voterId) {
    const phase = getSetting('phase');
    const present = getPresent();
    const base = { phase, version, now: Date.now(), allowChange: getSetting('allow_change') === '1', present };
    if (phase === 'off') return base;
    const list = playable();
    if (phase === 'lobby') return { ...base, rounds: list.length };
    if (phase === 'final') {
      return {
        ...base, rounds: list.length,
        winners: list.filter((c) => c.played).map((c) => {
          const r = resultOf(c.id);
          return { category: { id: c.id, name: c.name }, total: r.total, winners: r.nominees.filter((n) => r.winners.includes(n.id)) };
        }),
      };
    }
    const cid = num('round_cat');
    const cat = list.find((c) => c.id === cid) ?? P('SELECT id,name,description FROM categories WHERE id=?').get(cid);
    if (!cat) return { ...base, phase: 'lobby', rounds: list.length };
    const r = resultOf(cid);
    const mine = voterId
      ? P('SELECT nominee_id n FROM votes WHERE voter=? AND category_id=?').get(voterHash(voterId), cid)?.n ?? null
      : null;
    const reveal = phase === 'reveal';
    const round = {
      category: { id: cat.id, name: cat.name, description: cat.description },
      index: list.findIndex((c) => c.id === cid) + 1, total: list.length,
      endsAt: num('round_ends'), voted: mine,
      progress: { voted: r.total, present: Math.max(present, r.total) },
      nominees: r.nominees.map((n) => (reveal ? n : { id: n.id, name: n.name, photo: n.photo })),
    };
    if (reveal) { round.votes = r.total; round.winners = r.winners; }
    return { ...base, round };
  }

  function castVote(voterId, categoryId, nomineeId) {
    const h = voterHash(voterId);
    const result = tx(() => {
      const phase = getSetting('phase');
      const ends = num('round_ends');
      if (['locked', 'reveal', 'final'].includes(phase) || (phase === 'round' && ends && Date.now() > ends + GRACE))
        throw new HttpError(403, 'La votación está cerrada.', 'closed');
      if (phase !== 'round') throw new HttpError(403, 'La votación aún no ha empezado.', 'inactive');
      if (categoryId !== num('round_cat')) throw new HttpError(409, 'Esa votación ya no está abierta.', 'wrong_round');
      const nom = P('SELECT category_id FROM nominees WHERE id=?').get(nomineeId);
      if (!nom || nom.category_id !== categoryId) throw new HttpError(400, 'Nominado no válido.', 'bad_nominee');
      const prev = P('SELECT nominee_id n FROM votes WHERE voter=? AND category_id=?').get(h, categoryId);
      if (prev) {
        if (prev.n === nomineeId) return { already: true }; // reintento idempotente
        if (getSetting('allow_change') !== '1')
          throw new HttpError(409, 'Ya has votado en esta categoría.', 'already_voted');
        P('UPDATE votes SET nominee_id=?, created_at=? WHERE voter=? AND category_id=?').run(nomineeId, Date.now(), h, categoryId);
        return { changed: true };
      }
      P('INSERT INTO votes(voter,category_id,nominee_id,created_at) VALUES(?,?,?,?)').run(h, categoryId, nomineeId, Date.now());
      return {};
    });
    if (!result.already) bump();
    return { ok: true, ...result };
  }

  // ---------- Admin ----------
  function overview() {
    const counts = new Map(P('SELECT nominee_id n, COUNT(*) c FROM votes GROUP BY nominee_id').all().map((r) => [r.n, r.c]));
    const cats = P('SELECT id,name,description,position,active,played FROM categories ORDER BY position,id').all();
    const noms = P('SELECT id,category_id,name,photo,position FROM nominees ORDER BY position,id').all();
    const categories = cats.map((c) => {
      const nominees = noms.filter((n) => n.category_id === c.id).map((n) => ({ ...n, votes: counts.get(n.id) || 0 }));
      return { ...c, active: !!c.active, played: !!c.played, nominees, total: nominees.reduce((s, n) => s + n.votes, 0) };
    });
    return {
      now: Date.now(),
      phase: getSetting('phase'),
      roundCat: num('round_cat'),
      roundEnds: num('round_ends'),
      roundSeconds: Number(getSetting('round_seconds', '30')),
      nextCategoryId: nextUnplayed(),
      people: P('SELECT id,name,photo FROM people ORDER BY name COLLATE NOCASE,id').all(),
      allowChange: getSetting('allow_change') === '1',
      publicUrl: getSetting('public_url', ''),
      totalVotes: P('SELECT COUNT(*) c FROM votes').get().c,
      voters: P('SELECT COUNT(DISTINCT voter) c FROM votes').get().c,
      categories,
      version,
    };
  }

  const nextPos = (table, where, arg) =>
    (P(`SELECT COALESCE(MAX(position),-1)+1 p FROM ${table} ${where}`).get(...(arg === undefined ? [] : [arg])).p);
  const catOr404 = (id) => {
    const c = P('SELECT * FROM categories WHERE id=?').get(id);
    if (!c) throw new HttpError(404, 'Categoría no encontrada.');
    return c;
  };
  const nomOr404 = (id) => {
    const n = P('SELECT * FROM nominees WHERE id=?').get(id);
    if (!n) throw new HttpError(404, 'Nominado no encontrado.');
    return n;
  };

  const personOr404 = (id) => {
    const p = P('SELECT * FROM people WHERE id=?').get(id);
    if (!p) throw new HttpError(404, 'Persona no encontrada.');
    return p;
  };

  function backup(label = 'manual') {
    const file = path.join(dataDir, 'backups', `awards-${new Date().toISOString().replace(/[:.]/g, '-')}-${label}.db`);
    P('VACUUM INTO ?').run(file);
    const all = fs.readdirSync(path.join(dataDir, 'backups')).filter((f) => f.endsWith('.db')).sort();
    for (const f of all.slice(0, Math.max(0, all.length - 40))) fs.rmSync(path.join(dataDir, 'backups', f), { force: true });
    return path.basename(file);
  }

  const api = {
    publicState, castVote, overview, backup,
    version: () => version,
    bump,
    getSetting,
    // Mando de la gala (estilo Kahoot): off -> lobby -> round -> locked -> reveal -> (next) ... -> final
    control({ action, categoryId, seconds, roundSeconds, allowChange }) {
      if (allowChange !== undefined) setSetting('allow_change', allowChange ? '1' : '0');
      if (roundSeconds !== undefined) {
        const s = Number(roundSeconds);
        if (!Number.isInteger(s) || (s !== 0 && (s < 5 || s > 600))) throw new HttpError(400, 'El tiempo debe ser 0 (sin límite) o entre 5 y 600 segundos.');
        setSetting('round_seconds', s);
      }
      if (action !== undefined) {
        if (!ACTIONS.includes(action)) throw new HttpError(400, 'Acción no válida.');
        if (['off', 'lobby', 'reveal', 'final'].includes(action)) { try { backup('gala-' + action); } catch {} }
        tx(() => {
          const phase = getSetting('phase');
          const launch = (id) => {
            const cat = id == null ? null : playable().find((c) => c.id === id);
            if (!cat) throw new HttpError(409, id == null ? 'No quedan categorías por votar.' : 'La categoría necesita estar activa y tener al menos 2 nominados.');
            const s = seconds === undefined ? Number(getSetting('round_seconds', '30')) : Number(seconds);
            if (!Number.isInteger(s) || (s !== 0 && (s < 5 || s > 600))) throw new HttpError(400, 'Tiempo no válido.');
            setSetting('round_cat', cat.id);
            setSetting('round_ends', s ? Date.now() + s * 1000 : 0);
            setSetting('phase', 'round');
          };
          if (action === 'off' || action === 'lobby') {
            setSetting('round_cat', 0); setSetting('round_ends', 0); setSetting('phase', action);
          } else if (action === 'final') setSetting('phase', 'final');
          else if (action === 'start') launch(categoryId === undefined ? nextUnplayed() : categoryId);
          else if (action === 'next') {
            const id = nextUnplayed();
            if (id === null) setSetting('phase', 'final'); else launch(id);
          } else if (action === 'lock') {
            if (phase !== 'round') throw new HttpError(409, 'No hay ninguna votación abierta.');
            setSetting('phase', 'locked');
          } else if (action === 'reveal') {
            if (phase !== 'round' && phase !== 'locked') throw new HttpError(409, 'No hay ninguna votación que revelar.');
            P('UPDATE categories SET played=1 WHERE id=?').run(num('round_cat'));
            setSetting('phase', 'reveal');
          }
        });
      }
      bump();
    },
    // Cierra solo la votación cuando vence la cuenta atrás (lo llama el servidor cada 0,5 s)
    tick() {
      if (getSetting('phase') !== 'round') return;
      const e = num('round_ends');
      if (e && Date.now() > e + GRACE) { setSetting('phase', 'locked'); bump(); }
    },
    setPublicUrl(url) {
      let u;
      try { u = new URL(url); } catch { throw new HttpError(400, 'URL no válida.'); }
      if (!/^https?:$/.test(u.protocol)) throw new HttpError(400, 'La URL debe ser http o https.');
      setSetting('public_url', u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')));
    },
    createCategory({ name, description }) {
      name = clean(name, 80);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      const id = P('INSERT INTO categories(name,description,position) VALUES(?,?,?)')
        .run(name, clean(description, 200), nextPos('categories', '')).lastInsertRowid;
      bump();
      return Number(id);
    },
    updateCategory(id, { name, description, active }) {
      const c = catOr404(id);
      const n = name === undefined ? c.name : clean(name, 80);
      if (!n) throw new HttpError(400, 'El nombre es obligatorio.');
      P('UPDATE categories SET name=?, description=?, active=? WHERE id=?')
        .run(n, description === undefined ? c.description : clean(description, 200), active === undefined ? c.active : active ? 1 : 0, id);
      bump();
    },
    deleteCategory(id) {
      catOr404(id);
      const photos = P('SELECT photo FROM nominees WHERE category_id=?').all(id).map((r) => r.photo);
      try { backup('antes-borrar-categoria'); } catch {}
      P('DELETE FROM categories WHERE id=?').run(id);
      if (num('round_cat') === id) { setSetting('round_cat', 0); setSetting('round_ends', 0); setSetting('phase', 'lobby'); }
      photos.forEach(rmPhoto);
      bump();
    },
    reorderCategories(ids) {
      const existing = P('SELECT id FROM categories').all().map((r) => r.id).sort((a, b) => a - b);
      if (!Array.isArray(ids) || JSON.stringify([...ids].map(Number).sort((a, b) => a - b)) !== JSON.stringify(existing))
        throw new HttpError(400, 'Orden no válido.');
      tx(() => ids.forEach((id, i) => P('UPDATE categories SET position=? WHERE id=?').run(i, Number(id))));
      bump();
    },
    createNominee(categoryId, { name, personId }) {
      catOr404(categoryId);
      let photo = null;
      if (personId != null) { // desde la biblioteca: copia el nombre y referencia la misma foto
        const p = P('SELECT name,photo FROM people WHERE id=?').get(Number(personId) || 0);
        if (!p) throw new HttpError(404, 'Persona no encontrada.');
        name = p.name; photo = p.photo;
      }
      name = clean(name, 60);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      try {
        const id = tx(() =>
          P('INSERT INTO nominees(category_id,name,photo,position) VALUES(?,?,?,?)')
            .run(categoryId, name, photo, nextPos('nominees', 'WHERE category_id=?', categoryId)).lastInsertRowid);
        bump();
        return Number(id);
      } catch (e) {
        if (String(e.message).includes('MAX_NOMINEES')) throw new HttpError(409, `Máximo ${MAX_NOMINEES} nominados por categoría.`, 'max_nominees');
        throw e;
      }
    },
    updateNominee(id, { name }) {
      nomOr404(id);
      name = clean(name, 60);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      P('UPDATE nominees SET name=? WHERE id=?').run(name, id);
      bump();
    },
    setPhoto(id, buf, ext) {
      const n = nomOr404(id);
      const file = `${id}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(uploadsDir, file), buf);
      P('UPDATE nominees SET photo=? WHERE id=?').run('/uploads/' + file, id);
      rmPhoto(n.photo);
      bump();
      return '/uploads/' + file;
    },
    removePhoto(id) {
      const n = nomOr404(id);
      P('UPDATE nominees SET photo=NULL WHERE id=?').run(id);
      rmPhoto(n.photo);
      bump();
    },
    deleteNominee(id) {
      const n = nomOr404(id);
      P('DELETE FROM nominees WHERE id=?').run(id);
      rmPhoto(n.photo);
      bump();
    },
    reorderNominees(categoryId, ids) {
      catOr404(categoryId);
      const existing = P('SELECT id FROM nominees WHERE category_id=?').all(categoryId).map((r) => r.id).sort((a, b) => a - b);
      if (!Array.isArray(ids) || JSON.stringify([...ids].map(Number).sort((a, b) => a - b)) !== JSON.stringify(existing))
        throw new HttpError(400, 'Orden no válido.');
      tx(() => ids.forEach((id, i) => P('UPDATE nominees SET position=? WHERE id=?').run(i, Number(id))));
      bump();
    },
    resetVotes(categoryId) {
      try { backup('antes-reiniciar'); } catch {}
      const r = categoryId == null
        ? (P('UPDATE categories SET played=0').run(), P('DELETE FROM votes').run())
        : (catOr404(categoryId), P('UPDATE categories SET played=0 WHERE id=?').run(categoryId), P('DELETE FROM votes WHERE category_id=?').run(categoryId));
      bump();
      return r.changes;
    },
    exportAll() {
      const o = overview();
      return { exportedAt: new Date().toISOString(), phase: o.phase, totalVotes: o.totalVotes, voters: o.voters, categories: o.categories };
    },
    // ---------- Biblioteca de personas ----------
    createPerson({ name }) {
      name = clean(name, 60);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      const id = Number(P('INSERT INTO people(name) VALUES(?)').run(name).lastInsertRowid);
      bump();
      return id;
    },
    personFromNominee(nomineeId) { // guarda un nominado ya creado en la biblioteca
      const n = nomOr404(nomineeId);
      const dup = P('SELECT id FROM people WHERE name=? COLLATE NOCASE AND photo IS ?').get(n.name, n.photo);
      if (dup) return dup.id;
      const id = Number(P('INSERT INTO people(name,photo) VALUES(?,?)').run(n.name, n.photo).lastInsertRowid);
      bump();
      return id;
    },
    updatePerson(id, { name }) {
      personOr404(id);
      name = clean(name, 60);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      P('UPDATE people SET name=? WHERE id=?').run(name, id);
      bump();
    },
    setPersonPhoto(id, buf, ext) {
      const p = personOr404(id);
      const file = `p${id}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(uploadsDir, file), buf);
      P('UPDATE people SET photo=? WHERE id=?').run('/uploads/' + file, id);
      rmPhoto(p.photo);
      bump();
      return '/uploads/' + file;
    },
    removePersonPhoto(id) {
      const p = personOr404(id);
      P('UPDATE people SET photo=NULL WHERE id=?').run(id);
      rmPhoto(p.photo);
      bump();
    },
    deletePerson(id) {
      const p = personOr404(id);
      P('DELETE FROM people WHERE id=?').run(id);
      rmPhoto(p.photo);
      bump();
    },
    // sesiones de admin (persisten entre reinicios)
    createSession() {
      const token = crypto.randomBytes(32).toString('base64url');
      P('DELETE FROM sessions WHERE expires < ?').run(Date.now());
      P('INSERT INTO sessions(token,expires) VALUES(?,?)').run(token, Date.now() + 7 * 24 * 3600 * 1000);
      return token;
    },
    validSession: (token) => !!token && !!P('SELECT 1 x FROM sessions WHERE token=? AND expires>?').get(token, Date.now()),
    deleteSession: (token) => P('DELETE FROM sessions WHERE token=?').run(token),
    close() { try { db.close(); } catch {} },
  };
  return api;
}
