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
export const STATUSES = ['off', 'open', 'closed']; // off = bienvenida, open = votando, closed = solo resultados

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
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

export function createStore(dataDir, onChange = () => {}) {
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'awards.db'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(SCHEMA);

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
  if (!getSetting('status')) setSetting('status', 'off');
  if (!getSetting('allow_change')) setSetting('allow_change', '0');
  const secret = getSetting('secret');

  let version = Date.now();
  const bump = () => { version++; onChange(version); };
  const voterHash = (id) => crypto.createHash('sha256').update(secret + ':' + id).digest('hex');
  const uploadsDir = path.join(dataDir, 'uploads');
  const rmPhoto = (p) => {
    if (p && /^\/uploads\/[\w.-]+$/.test(p)) fs.rmSync(path.join(uploadsDir, path.basename(p)), { force: true });
  };

  // ---------- Participantes ----------
  function publicState(voterId) {
    const status = getSetting('status');
    const base = { status, version, allowChange: getSetting('allow_change') === '1' };
    if (status === 'off') return base; // nada de categorías mientras está desactivada
    const h = voterHash(voterId);
    const cats = P('SELECT id,name,description FROM categories WHERE active=1 ORDER BY position,id').all();
    const noms = P('SELECT id,category_id,name,photo FROM nominees ORDER BY position,id').all();
    const counts = new Map(P('SELECT nominee_id n, COUNT(*) c FROM votes GROUP BY nominee_id').all().map((r) => [r.n, r.c]));
    const mine = new Map(P('SELECT category_id c, nominee_id n FROM votes WHERE voter=?').all(h).map((r) => [r.c, r.n]));
    base.categories = cats
      .map((c) => {
        const list = noms.filter((n) => n.category_id === c.id);
        const voted = mine.get(c.id) ?? null;
        const showResults = voted !== null || status === 'closed';
        const total = list.reduce((s, n) => s + (counts.get(n.id) || 0), 0);
        return {
          id: c.id, name: c.name, description: c.description, voted, results: showResults,
          total: showResults ? total : undefined,
          nominees: list.map((n) => {
            const o = { id: n.id, name: n.name, photo: n.photo };
            if (showResults) {
              o.votes = counts.get(n.id) || 0;
              o.pct = total ? Math.round(((counts.get(n.id) || 0) / total) * 1000) / 10 : 0;
            }
            return o;
          }),
        };
      })
      .filter((c) => c.nominees.length > 0);
    return base;
  }

  function castVote(voterId, categoryId, nomineeId) {
    const h = voterHash(voterId);
    const result = tx(() => {
      const status = getSetting('status');
      if (status === 'closed') throw new HttpError(403, 'Las votaciones están cerradas.', 'closed');
      if (status !== 'open') throw new HttpError(403, 'La gala aún no está activa.', 'inactive');
      const cat = P('SELECT active FROM categories WHERE id=?').get(categoryId);
      if (!cat || !cat.active) throw new HttpError(404, 'Esta categoría no está disponible.', 'no_category');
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
    const cats = P('SELECT id,name,description,position,active FROM categories ORDER BY position,id').all();
    const noms = P('SELECT id,category_id,name,photo,position FROM nominees ORDER BY position,id').all();
    const categories = cats.map((c) => {
      const nominees = noms.filter((n) => n.category_id === c.id).map((n) => ({ ...n, votes: counts.get(n.id) || 0 }));
      return { ...c, active: !!c.active, nominees, total: nominees.reduce((s, n) => s + n.votes, 0) };
    });
    return {
      status: getSetting('status'),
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
    setGala({ status, allowChange }) {
      if (status !== undefined) {
        if (!STATUSES.includes(status)) throw new HttpError(400, 'Estado no válido.');
        if (status !== getSetting('status')) { try { backup('estado-' + status); } catch {} }
        setSetting('status', status);
      }
      if (allowChange !== undefined) setSetting('allow_change', allowChange ? '1' : '0');
      bump();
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
    createNominee(categoryId, { name }) {
      catOr404(categoryId);
      name = clean(name, 60);
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      try {
        const id = tx(() =>
          P('INSERT INTO nominees(category_id,name,position) VALUES(?,?,?)')
            .run(categoryId, name, nextPos('nominees', 'WHERE category_id=?', categoryId)).lastInsertRowid);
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
      const r = categoryId == null ? P('DELETE FROM votes').run() : (catOr404(categoryId), P('DELETE FROM votes WHERE category_id=?').run(categoryId));
      bump();
      return r.changes;
    },
    exportAll() {
      const o = overview();
      return { exportedAt: new Date().toISOString(), status: o.status, totalVotes: o.totalVotes, voters: o.voters, categories: o.categories };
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
