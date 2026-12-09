// Acceso a Postgres con una interfaz mínima: q(sql, params) -> filas (con .count = filas afectadas), tx(fn), exec(sql), close().
// - Con DATABASE_URL: Postgres real (Supabase) mediante `pg` y un pool de conexiones.
// - Sin DATABASE_URL: PGlite (Postgres embebido, en una carpeta local). Mismo SQL, sin instalar nada.
import fs from 'node:fs';
import path from 'node:path';

const rowsOf = (rows, count) => { rows = rows ?? []; return Object.assign(rows, { count: count ?? rows.length }); };

export async function openSql({ url, dataDir }) {
  if (url) {
    const { default: pg } = await import('pg');
    const u = new URL(url);
    const local = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
    const mode = u.searchParams.get('sslmode');
    u.searchParams.delete('sslmode');
    // Supabase exige TLS; su certificado no está en el almacén del sistema, por eso no se verifica la cadena (el tráfico va cifrado igualmente).
    const ssl = local || mode === 'disable' ? false : { rejectUnauthorized: false };
    const pool = new pg.Pool({
      connectionString: u.toString(), ssl,
      max: Number(process.env.PG_POOL) || 8,
      idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000, keepAlive: true,
    });
    pool.on('error', (e) => console.error(new Date().toISOString(), 'pg pool:', e.message)); // conexión inactiva caída: el pool abre otra
    const wrap = (c) => ({
      q: async (sql, p = []) => { const r = await c.query(sql, p); return rowsOf(r.rows, r.rowCount); },
      exec: async (sql) => { await c.query(sql); },
    });
    return {
      kind: 'postgres',
      ...wrap(pool),
      async tx(fn) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const r = await fn(wrap(c));
          await c.query('COMMIT');
          return r;
        } catch (e) {
          try { await c.query('ROLLBACK'); } catch {}
          throw e;
        } finally { c.release(); }
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  fs.mkdirSync(dataDir, { recursive: true }); // PGlite no crea las carpetas padre (npm run seed en un clon limpio)
  const db = new PGlite(path.join(dataDir, 'pgdata'));
  await db.waitReady;
  const wrap = (c) => ({
    q: async (sql, p = []) => { const r = await c.query(sql, p); return rowsOf(r.rows, r.affectedRows); },
    exec: async (sql) => { await c.exec(sql); },
  });
  return {
    kind: 'pglite',
    ...wrap(db),
    tx: (fn) => db.transaction((t) => fn(wrap(t))),
    close: () => db.close(),
  };
}
