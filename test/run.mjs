// Pruebas funcionales, de seguridad, carga y estabilidad contra un servidor real (proceso aparte, BD temporal).
// Uso: node test/run.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4100 + Math.floor(Math.random() * 800);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = path.join(ROOT, 'temp_files_IA', 'test-' + crypto.randomBytes(3).toString('hex'));
const PW = 'test-pass-123';
let proc;

function startServer() {
  return new Promise((resolve, reject) => {
    proc = spawn(process.execPath, ['server.js'], {
      cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, ADMIN_PASSWORD: PW, PUBLIC_URL: 'http://example.test' },
    });
    let out = '';
    proc.stdout.on('data', (d) => { out += d; if (out.includes('en marcha')) resolve(); });
    proc.stderr.on('data', (d) => process.stderr.write(d));
    proc.on('exit', (c) => reject(new Error('server exit ' + c)));
    setTimeout(() => reject(new Error('timeout arrancando')), 8000);
  });
}
const killServer = () => new Promise((r) => { proc.removeAllListeners('exit'); proc.once('exit', r); proc.kill(); });

const rid = () => crypto.randomBytes(18).toString('base64url');
async function call(method, url, { body, voter, cookie, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (voter) h['x-voter'] = voter;
  if (cookie) h.cookie = cookie;
  let b;
  if (raw) b = raw; else if (body !== undefined) { b = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const r = await fetch(BASE + url, { method, headers: h, body: b });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, headers: r.headers };
}
let adminCookie = '';
const admin = (method, url, body, extra = {}) => call(method, url, { body, cookie: adminCookie, ...extra });

let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); }
}
const eq = (a, b, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} esperado ${JSON.stringify(b)}, obtenido ${JSON.stringify(a)}`); };
const ok = (c, m) => { if (!c) throw new Error(m); };

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

try {
  fs.mkdirSync(DATA, { recursive: true });
  await startServer();
  const cats = []; // {id, noms:[ids]}

  console.log('\n— Participantes: bienvenida y bloqueo con la gala desactivada');
  await t('estado "off" no revela categorías', async () => {
    const r = await call('GET', '/api/state', { voter: rid() });
    eq(r.data.status, 'off'); ok(!r.data.categories, 'no debe haber categorías');
  });
  await t('la home (QR) sirve la página', async () => {
    const r = await call('GET', '/'); eq(r.status, 200); ok(String(r.data).includes('Tarraco Awards'));
  });

  console.log('\n— Seguridad: admin');
  await t('panel y API admin sin sesión → 401', async () => {
    for (const [m, u] of [['GET', '/api/admin/overview'], ['POST', '/api/admin/gala'], ['POST', '/api/admin/reset'], ['POST', '/api/admin/categories'], ['GET', '/api/admin/export'], ['GET', '/api/admin/qr.svg']])
      eq((await call(m, u, { body: m === 'POST' ? {} : undefined })).status, 401, m + ' ' + u);
  });
  await t('cookie admin falsa → 401', async () => eq((await call('GET', '/api/admin/overview', { cookie: 'adm=falsa' })).status, 401));
  await t('contraseña errónea → 401', async () => eq((await call('POST', '/api/admin/login', { body: { password: 'mal' } })).status, 401));
  await t('login correcto + cookie HttpOnly', async () => {
    const r = await call('POST', '/api/admin/login', { body: { password: PW } });
    eq(r.status, 200);
    const sc = r.headers.get('set-cookie'); ok(/HttpOnly/i.test(sc) && /SameSite=Strict/i.test(sc), 'flags cookie');
    adminCookie = sc.split(';')[0];
  });
  await t('CSRF: origen distinto → 403', async () => {
    const r = await call('POST', '/api/admin/gala', { cookie: adminCookie, body: { status: 'open' }, headers: { origin: 'http://evil.test' } });
    eq(r.status, 403);
  });
  await t('POST sin application/json → 415', async () => {
    const r = await call('POST', '/api/admin/gala', { cookie: adminCookie, raw: '{"status":"open"}', headers: { 'content-type': 'text/plain' } });
    eq(r.status, 415);
  });
  await t('límite de intentos de login (429)', async () => {
    let last;
    for (let i = 0; i < 10; i++) last = await call('POST', '/api/admin/login', { body: { password: 'x' + i } });
    eq(last.status, 429);
  });
  await t('el login correcto sigue bloqueado tras abuso (anti fuerza bruta)', async () => {
    eq((await call('POST', '/api/admin/login', { body: { password: PW } })).status, 429);
  });

  console.log('\n— Admin: categorías y nominados');
  await t('crear 3 categorías con nominados', async () => {
    const data = [['Más puntual', ['Ana', 'Beto', 'Carla']], ['Rey del café', ['Dani', 'Eva', 'Fran', 'Gus']], ['Mejor sonrisa', ['Hugo', 'Iris']]];
    for (const [name, noms] of data) {
      const c = await admin('POST', '/api/admin/categories', { name, description: 'desc ' + name });
      eq(c.status, 200);
      const ids = [];
      for (const n of noms) { const r = await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: n }); eq(r.status, 200); ids.push(r.data.id); }
      cats.push({ id: c.data.id, noms: ids });
    }
  });
  await t('máximo 4 nominados (validación servidor)', async () => {
    const r = await admin('POST', `/api/admin/categories/${cats[1].id}/nominees`, { name: 'Quinto' });
    eq(r.status, 409);
  });
  await t('editar categoría/nominado y reordenar', async () => {
    eq((await admin('PUT', `/api/admin/categories/${cats[2].id}`, { description: 'nueva frase' })).status, 200);
    eq((await admin('PUT', `/api/admin/nominees/${cats[2].noms[0]}`, { name: 'Hugo B.' })).status, 200);
    eq((await admin('POST', `/api/admin/categories/${cats[0].id}/nominees/reorder`, { ids: [...cats[0].noms].reverse() })).status, 200);
    eq((await admin('POST', `/api/admin/categories/${cats[0].id}/nominees/reorder`, { ids: [...cats[0].noms] })).status, 200);
    eq((await admin('POST', '/api/admin/categories/reorder', { ids: [1] })).status, 400, 'orden incompleto');
  });
  await t('subir foto válida / rechazar archivo falso', async () => {
    const good = await admin('POST', `/api/admin/nominees/${cats[0].noms[0]}/photo`, undefined, { raw: PNG, headers: { 'content-type': 'image/png' } });
    eq(good.status, 200); ok(/^\/uploads\//.test(good.data.photo));
    eq((await call('GET', good.data.photo)).status, 200, 'foto servida');
    const bad = await admin('POST', `/api/admin/nominees/${cats[0].noms[1]}/photo`, undefined, { raw: Buffer.from('<script>alert(1)</script>'), headers: { 'content-type': 'image/png' } });
    eq(bad.status, 415);
  });
  await t('path traversal en /uploads bloqueado', async () => {
    const r = await call('GET', '/uploads/..%2f..%2fawards.db'); ok(r.status === 404 || r.status === 400, 'status ' + r.status);
    const r2 = await call('GET', '/..%2fserver.js'); ok(r2.status === 404 || r2.status === 400);
  });

  console.log('\n— Votar con la gala desactivada');
  await t('POST /api/vote directo con gala "off" → 403', async () => {
    const r = await call('POST', '/api/vote', { voter: rid(), body: { categoryId: cats[0].id, nomineeId: cats[0].noms[0] } });
    eq(r.status, 403); eq(r.data.code, 'inactive');
  });

  console.log('\n— Activación en tiempo real (SSE)');
  const sseGot = [];
  const sseCtl = new AbortController();
  (async () => {
    const r = await fetch(BASE + '/api/events', { signal: sseCtl.signal });
    const dec = new TextDecoder();
    for await (const chunk of r.body) sseGot.push(dec.decode(chunk));
  })().catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
  await t('al activar, el cliente SSE recibe el aviso sin recargar', async () => {
    const before = sseGot.join('').split('event: v').length;
    eq((await admin('POST', '/api/admin/gala', { status: 'open' })).status, 200);
    await new Promise((r) => setTimeout(r, 500));
    ok(sseGot.join('').split('event: v').length > before, 'sin evento');
    const s = (await call('GET', '/api/state', { voter: rid() })).data;
    eq(s.status, 'open'); eq(s.categories.length, 3);
  });
  await t('antes de votar no se ven resultados', async () => {
    const s = (await call('GET', '/api/state', { voter: rid() })).data;
    ok(s.categories.every((c) => !c.results && c.nominees.every((n) => n.votes === undefined)));
  });

  console.log('\n— Votación y reglas');
  const v1 = rid();
  await t('voto correcto + resultados visibles tras votar', async () => {
    const r = await call('POST', '/api/vote', { voter: v1, body: { categoryId: cats[0].id, nomineeId: cats[0].noms[1] } });
    eq(r.status, 200);
    const s = (await call('GET', '/api/state', { voter: v1 })).data;
    const c = s.categories.find((x) => x.id === cats[0].id);
    eq(c.voted, cats[0].noms[1]); eq(c.total, 1); eq(c.nominees.find((n) => n.id === cats[0].noms[1]).pct, 100);
    ok(!s.categories.find((x) => x.id === cats[1].id).results, 'otras categorías siguen ocultas');
  });
  await t('segundo voto distinto en la misma categoría → 409', async () => {
    const r = await call('POST', '/api/vote', { voter: v1, body: { categoryId: cats[0].id, nomineeId: cats[0].noms[2] } });
    eq(r.status, 409);
  });
  await t('reintento idéntico es idempotente (no duplica)', async () => {
    const r = await call('POST', '/api/vote', { voter: v1, body: { categoryId: cats[0].id, nomineeId: cats[0].noms[1] } });
    eq(r.status, 200); eq(r.data.already, true);
    const o = (await admin('GET', '/api/admin/overview')).data;
    eq(o.categories[0].total, 1);
  });
  await t('nominado de otra categoría / id inválido / categoría inexistente', async () => {
    eq((await call('POST', '/api/vote', { voter: rid(), body: { categoryId: cats[0].id, nomineeId: cats[1].noms[0] } })).status, 400);
    eq((await call('POST', '/api/vote', { voter: rid(), body: { categoryId: 'x', nomineeId: 1 } })).status, 400);
    eq((await call('POST', '/api/vote', { voter: rid(), body: { categoryId: 9999, nomineeId: 1 } })).status, 404);
    eq((await call('POST', '/api/vote', { voter: rid(), body: { categoryId: cats[0].id, nomineeId: '1; DROP TABLE votes' } })).status, 400);
  });
  await t('20 peticiones simultáneas del mismo votante → 1 solo voto', async () => {
    const v = rid();
    const rs = await Promise.all(cats[1].noms.concat(cats[1].noms, cats[1].noms, cats[1].noms, cats[1].noms)
      .map((n) => call('POST', '/api/vote', { voter: v, body: { categoryId: cats[1].id, nomineeId: n } })));
    eq(rs.filter((r) => r.status === 200).length >= 1, true);
    const o = (await admin('GET', '/api/admin/overview')).data;
    eq(o.categories[1].total, 1, 'votos en categoría 2');
  });
  await t('un participante no puede alterar resultados (endpoints admin cerrados, método/campos extra ignorados)', async () => {
    const v = rid();
    eq((await call('PUT', '/api/admin/nominees/1', { voter: v, body: { name: 'hack' } })).status, 401);
    eq((await call('POST', '/api/vote', { voter: v, body: { categoryId: cats[2].id, nomineeId: cats[2].noms[0], votes: 9999 } })).status, 200);
    const s = (await call('GET', '/api/state', { voter: v })).data;
    eq(s.categories.find((c) => c.id === cats[2].id).total, 1);
  });
  await t('cookie sola identifica al votante; borrar localStorage (cabecera) no permite doble voto', async () => {
    const r = await call('GET', '/api/state');
    const cookie = r.headers.get('set-cookie').split(';')[0];
    eq((await call('POST', '/api/vote', { cookie, body: { categoryId: cats[2].id, nomineeId: cats[2].noms[0] } })).status, 200);
    eq((await call('POST', '/api/vote', { cookie, voter: rid(), body: { categoryId: cats[2].id, nomineeId: cats[2].noms[1] } })).status, 409);
  });
  await t('categoría oculta no admite votos ni se muestra', async () => {
    eq((await admin('PUT', `/api/admin/categories/${cats[2].id}`, { active: false })).status, 200);
    eq((await call('POST', '/api/vote', { voter: rid(), body: { categoryId: cats[2].id, nomineeId: cats[2].noms[0] } })).status, 404);
    eq((await call('GET', '/api/state', { voter: rid() })).data.categories.length, 2);
    eq((await admin('PUT', `/api/admin/categories/${cats[2].id}`, { active: true })).status, 200);
  });

  console.log('\n— Carga: 60 participantes simultáneos × 3 categorías + 60 SSE');
  await t('60 votantes votan en las 3 categorías a la vez sin perder votos', async () => {
    const base = (await admin('GET', '/api/admin/overview')).data.categories.map((c) => c.total);
    const sse = [];
    const ctl = new AbortController();
    let evs = 0;
    for (let i = 0; i < 60; i++) fetch(BASE + '/api/events', { signal: ctl.signal }).then(async (r) => { for await (const ch of r.body) if (String(Buffer.from(ch)).includes('event: v')) evs++; }).catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    const voters = Array.from({ length: 60 }, rid);
    const expected = cats.map(() => new Map());
    const t0 = Date.now();
    const results = await Promise.all(voters.flatMap((v) => cats.map((c, ci) => {
      const n = c.noms[Math.floor(Math.random() * c.noms.length)];
      expected[ci].set(n, (expected[ci].get(n) || 0) + 1);
      return call('POST', '/api/vote', { voter: v, body: { categoryId: c.id, nomineeId: n } });
    })));
    const dt = Date.now() - t0;
    eq(results.filter((r) => r.status !== 200).length, 0, 'votos rechazados');
    const o = (await admin('GET', '/api/admin/overview')).data;
    cats.forEach((c, ci) => {
      eq(o.categories[ci].total - base[ci], 60, 'total categoría ' + ci);
      for (const [nid, cnt] of expected[ci]) {
        const prev = ci === 0 && nid === cats[0].noms[1] ? 1 : 0;
        const extra = ci === 1 ? 0 : 0;
        const got = o.categories[ci].nominees.find((n) => n.id === nid).votes;
        ok(got >= cnt + prev + extra - 0 || got >= cnt, `nominado ${nid}: ${got} < ${cnt}`);
      }
    });
    await new Promise((r) => setTimeout(r, 600));
    ok(evs >= 55, `solo ${evs}/60 clientes SSE avisados`);
    ctl.abort();
    console.log(`      180 votos en ${dt} ms; ${evs} avisos SSE`);
  });
  await t('porcentajes consistentes (suman ~100) y estado de un votante con 3 votos', async () => {
    const v = rid();
    for (const c of cats) await call('POST', '/api/vote', { voter: v, body: { categoryId: c.id, nomineeId: c.noms[0] } });
    const s = (await call('GET', '/api/state', { voter: v })).data;
    for (const c of s.categories) { const sum = c.nominees.reduce((a, n) => a + n.pct, 0); ok(Math.abs(sum - 100) < 0.5, 'suma ' + sum); ok(c.nominees.reduce((a, n) => a + n.votes, 0) === c.total); }
  });
  await t('estado público no filtra identidades de votantes', async () => {
    const txt = JSON.stringify((await call('GET', '/api/state', { voter: v1 })).data);
    ok(!/voter|hash|created_at/.test(txt.replace(/voterId/g, '')), 'campos sensibles');
    ok(!JSON.stringify((await admin('GET', '/api/admin/overview')).data).includes(v1));
    ok(!JSON.stringify((await admin('GET', '/api/admin/export')).data).includes(v1));
  });

  console.log('\n— Estabilidad: activar/desactivar varias veces, cerrar');
  await t('ciclo off/open ×6 mantiene votos y estado correcto', async () => {
    const before = (await admin('GET', '/api/admin/overview')).data.totalVotes;
    for (let i = 0; i < 6; i++) {
      eq((await admin('POST', '/api/admin/gala', { status: 'off' })).status, 200);
      eq((await call('POST', '/api/vote', { voter: rid(), body: { categoryId: cats[0].id, nomineeId: cats[0].noms[0] } })).status, 403);
      eq((await call('GET', '/api/state', { voter: v1 })).data.status, 'off');
      eq((await admin('POST', '/api/admin/gala', { status: 'open' })).status, 200);
      eq((await call('GET', '/api/state', { voter: v1 })).data.status, 'open');
    }
    eq((await admin('GET', '/api/admin/overview')).data.totalVotes, before);
    eq((await call('GET', '/api/state', { voter: v1 })).data.categories.find((c) => c.id === cats[0].id).voted, cats[0].noms[1], 'recuerda voto');
  });
  await t('estado inválido rechazado', async () => eq((await admin('POST', '/api/admin/gala', { status: 'hack' })).status, 400));
  await t('cambio de voto solo si el admin lo habilita', async () => {
    const v = rid();
    await call('POST', '/api/vote', { voter: v, body: { categoryId: cats[0].id, nomineeId: cats[0].noms[0] } });
    eq((await call('POST', '/api/vote', { voter: v, body: { categoryId: cats[0].id, nomineeId: cats[0].noms[2] } })).status, 409);
    await admin('POST', '/api/admin/gala', { allowChange: true });
    const before = (await admin('GET', '/api/admin/overview')).data.categories[0].total;
    eq((await call('POST', '/api/vote', { voter: v, body: { categoryId: cats[0].id, nomineeId: cats[0].noms[2] } })).status, 200);
    eq((await admin('GET', '/api/admin/overview')).data.categories[0].total, before, 'cambiar no suma');
    await admin('POST', '/api/admin/gala', { allowChange: false });
  });

  console.log('\n— Persistencia: reinicio brusco del servidor (kill)');
  let snapshot;
  await t('los votos y el estado sobreviven a un reinicio', async () => {
    snapshot = (await admin('GET', '/api/admin/overview')).data;
    await killServer();
    await startServer();
    const o = (await admin('GET', '/api/admin/overview')).data; // la sesión admin también persiste
    eq(o.totalVotes, snapshot.totalVotes); eq(o.status, 'open'); eq(o.categories.map((c) => c.total), snapshot.categories.map((c) => c.total));
    eq((await call('GET', '/api/state', { voter: v1 })).data.categories.find((c) => c.id === cats[0].id).voted, cats[0].noms[1], 'recuerda qué votó tras reinicio');
    eq((await call('POST', '/api/vote', { voter: v1, body: { categoryId: cats[0].id, nomineeId: cats[0].noms[0] } })).status, 409, 'sigue sin poder votar doble');
  });

  console.log('\n— Cierre, reinicio de votos y borrados');
  await t('al cerrar: no se vota y todos ven resultados', async () => {
    eq((await admin('POST', '/api/admin/gala', { status: 'closed' })).status, 200);
    const fresh = rid();
    eq((await call('POST', '/api/vote', { voter: fresh, body: { categoryId: cats[0].id, nomineeId: cats[0].noms[0] } })).status, 403);
    const s = (await call('GET', '/api/state', { voter: fresh })).data;
    ok(s.categories.every((c) => c.results));
  });
  await t('reiniciar exige confirmación; categoría y total', async () => {
    eq((await admin('POST', '/api/admin/reset', {})).status, 400);
    eq((await admin('POST', '/api/admin/reset', { confirm: 'no' })).status, 400);
    const r = await admin('POST', '/api/admin/reset', { confirm: 'REINICIAR', categoryId: cats[0].id });
    eq(r.status, 200);
    const o = (await admin('GET', '/api/admin/overview')).data;
    eq(o.categories[0].total, 0); ok(o.categories[1].total > 0);
    eq((await admin('POST', '/api/admin/reset', { confirm: 'REINICIAR' })).status, 200);
    eq((await admin('GET', '/api/admin/overview')).data.totalVotes, 0);
  });
  await t('copias de seguridad creadas automáticamente', async () => ok(fs.readdirSync(path.join(DATA, 'backups')).length >= 3));
  await t('eliminar nominado/categoría (con borrado de foto) y QR', async () => {
    eq((await admin('DELETE', `/api/admin/nominees/${cats[0].noms[0]}`)).status, 200);
    eq(fs.readdirSync(path.join(DATA, 'uploads')).length, 0, 'foto huérfana');
    eq((await admin('DELETE', `/api/admin/categories/${cats[2].id}`)).status, 200);
    eq((await admin('GET', '/api/admin/overview')).data.categories.length, 2);
    const qr = await admin('GET', '/api/admin/qr.svg'); eq(qr.status, 200); ok(String(qr.data).startsWith('<svg'));
    eq((await admin('GET', '/api/admin/overview')).data.publicUrl, 'http://example.test');
  });
  await t('logout invalida la sesión', async () => {
    eq((await admin('POST', '/api/admin/logout', {})).status, 200);
    eq((await admin('GET', '/api/admin/overview')).status, 401);
  });
  sseCtl.abort();
} catch (e) {
  fail++;
  console.log('ERROR FATAL en la ejecución de pruebas:', e);
} finally {
  try { proc.removeAllListeners('exit'); proc.kill(); } catch {}
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(DATA, { recursive: true, force: true });
}
console.log(`\nResultado: ${pass} OK, ${fail} fallos\n`);
process.exit(fail ? 1 : 0);
