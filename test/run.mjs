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
      // DATABASE_URL se fija siempre (vacío = Postgres embebido PGlite) para no tocar jamás una base real por tenerla definida en el entorno
      cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: process.env.TEST_DATABASE_URL || '', ADMIN_PASSWORD: PW, PUBLIC_URL: 'http://example.test', PRESENCE_GRACE_MS: '1000' },
    });
    let out = '';
    proc.stdout.on('data', (d) => { out += d; if (out.includes('en marcha')) resolve(); });
    proc.stderr.on('data', (d) => process.stderr.write(d));
    proc.on('exit', (c) => reject(new Error('server exit ' + c)));
    setTimeout(() => reject(new Error('timeout arrancando')), 30000);
  });
}
const killServer = () => new Promise((r) => { proc.removeAllListeners('exit'); proc.once('exit', r); proc.kill(); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
const gala = (body) => admin('POST', '/api/admin/gala', body);
const state = (voter) => call('GET', '/api/state', { voter }).then((r) => r.data);
const overview = () => admin('GET', '/api/admin/overview').then((r) => r.data);
const vote = (voter, categoryId, nomineeId) => call('POST', '/api/vote', { voter, body: { categoryId, nomineeId } });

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
  await t('estado "off" no revela categorías ni rondas', async () => {
    const s = await state(rid());
    eq(s.phase, 'off'); ok(!s.round && !s.categories, 'no debe haber datos');
  });
  await t('la home (QR) y la pantalla grande sirven página', async () => {
    const r = await call('GET', '/'); eq(r.status, 200); ok(String(r.data).includes('Tarraco Awards'));
    eq((await call('GET', '/pantalla')).status, 200);
  });

  console.log('\n— Seguridad: admin');
  await t('panel y API admin sin sesión → 401', async () => {
    for (const [m, u] of [['GET', '/api/admin/overview'], ['POST', '/api/admin/gala'], ['POST', '/api/admin/reset'], ['POST', '/api/admin/categories'], ['GET', '/api/admin/export'], ['GET', '/api/admin/qr.svg'], ['POST', '/api/admin/people'], ['DELETE', '/api/admin/people/1']])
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
    const r = await call('POST', '/api/admin/gala', { cookie: adminCookie, body: { action: 'lobby' }, headers: { origin: 'http://evil.test' } });
    eq(r.status, 403);
  });
  await t('POST sin application/json → 415', async () => {
    const r = await call('POST', '/api/admin/gala', { cookie: adminCookie, raw: '{"action":"lobby"}', headers: { 'content-type': 'text/plain' } });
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

  await gala({ presentMode: false }); // las pruebas de rondas lanzan la votación directamente; la presentación se prueba aparte
  console.log('\n— Admin: categorías y nominados');
  await t('crear 4 categorías (3, 4, 2 y 1 nominados)', async () => {
    const data = [['Más puntual', ['Ana', 'Beto', 'Carla']], ['Rey del café', ['Dani', 'Eva', 'Fran', 'Gus']], ['Mejor sonrisa', ['Hugo', 'Iris']], ['Solitaria', ['Solo']]];
    for (const [name, noms] of data) {
      const c = await admin('POST', '/api/admin/categories', { name, description: 'desc ' + name });
      eq(c.status, 200);
      const ids = [];
      for (const n of noms) { const r = await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: n }); eq(r.status, 200); ids.push(r.data.id); }
      cats.push({ id: c.data.id, noms: ids });
    }
  });
  await t('máximo 6 nominados (validación servidor)', async () => {
    const extra = [];
    for (const n of ['Quinto', 'Sexto']) { const r = await admin('POST', `/api/admin/categories/${cats[1].id}/nominees`, { name: n }); eq(r.status, 200); extra.push(r.data.id); }
    eq((await admin('POST', `/api/admin/categories/${cats[1].id}/nominees`, { name: 'Séptimo' })).status, 409);
    for (const id of extra) await admin('DELETE', `/api/admin/nominees/${id}`); // el resto de pruebas cuenta con 4 nominados aquí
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

  console.log('\n— Biblioteca de personas (nombre + foto reutilizable)');
  let person;
  await t('crear persona, subir foto y listarla en el panel', async () => {
    const p = await admin('POST', '/api/admin/people', { name: 'Marta Ruiz' });
    eq(p.status, 200); person = p.data.id;
    const ph = await admin('POST', `/api/admin/people/${person}/photo`, undefined, { raw: PNG, headers: { 'content-type': 'image/png' } });
    eq(ph.status, 200);
    const o = await overview();
    const x = o.people.find((q) => q.id === person);
    eq(x.name, 'Marta Ruiz'); ok(/^\/uploads\//.test(x.photo), 'foto de persona');
    eq((await admin('POST', '/api/admin/people', { name: '  ' })).status, 400);
    eq((await admin('POST', `/api/admin/people/${person}/photo`, undefined, { raw: Buffer.from('nope nope nope nope'), headers: { 'content-type': 'image/png' } })).status, 415);
  });
  let usedIn;
  await t('añadir la persona a dos categorías reutiliza nombre y foto', async () => {
    const a = await admin('POST', `/api/admin/categories/${cats[2].id}/nominees`, { personId: person });
    eq(a.status, 200);
    usedIn = a.data.id;
    const o = await overview();
    const n = o.categories.find((c) => c.id === cats[2].id).nominees.find((q) => q.id === usedIn);
    eq(n.name, 'Marta Ruiz'); ok(n.photo, 'foto copiada');
    eq((await admin('POST', `/api/admin/categories/${cats[3].id}/nominees`, { personId: 99999 })).status, 404);
  });
  await t('borrar el nominado no borra la foto de la persona; borrar la persona deja el nominado intacto', async () => {
    const o0 = await overview();
    const photo = o0.people.find((q) => q.id === person).photo;
    eq((await admin('DELETE', `/api/admin/nominees/${usedIn}`)).status, 200);
    eq((await call('GET', photo)).status, 200, 'la foto de la persona sigue');
    const again = await admin('POST', `/api/admin/categories/${cats[3].id}/nominees`, { personId: person });
    eq(again.status, 200);
    eq((await admin('DELETE', `/api/admin/people/${person}`)).status, 200);
    eq((await call('GET', photo)).status, 200, 'la foto sigue porque la usa un nominado');
    eq((await admin('DELETE', `/api/admin/nominees/${again.data.id}`)).status, 200);
    eq((await call('GET', photo)).status, 404, 'sin referencias, la foto se borra');
  });
  await t('guardar un nominado existente en la biblioteca', async () => {
    const r = await admin('POST', `/api/admin/nominees/${cats[0].noms[0]}/save-person`, {});
    eq(r.status, 200);
    eq((await admin('POST', `/api/admin/nominees/${cats[0].noms[0]}/save-person`, {})).data.id, r.data.id, 'sin duplicar');
    const p = (await overview()).people.find((q) => q.id === r.data.id);
    eq(p.name, 'Ana'); ok(p.photo);
    eq((await admin('DELETE', `/api/admin/people/${r.data.id}`)).status, 200);
  });
  await t('ordenar la biblioteca: quita la frase y une los repetidos', async () => {
    const a = (await admin('POST', '/api/admin/people', { name: 'Zeta, por su "gracia"' })).data.id;
    const b = (await admin('POST', '/api/admin/people', { name: 'Zeta' })).data.id;
    const r = await admin('POST', '/api/admin/people/tidy', {});
    eq(r.status, 200); ok(r.data.fixed >= 1);
    const z = (await overview()).people.filter((p) => p.name === 'Zeta');
    eq(z.length, 1, 'un solo Zeta'); eq(z[0].id, a, 'se queda el primero');
    ok(!(await overview()).people.some((p) => /por su/.test(p.name)));
    const y = (await admin('POST', '/api/admin/people', { name: 'Zeta y su razón' })).data.id;
    await admin('POST', '/api/admin/people/tidy', {});
    ok(!(await overview()).people.some((p) => p.id === y), '"Zeta y su razón" se une a Zeta');
    await admin('DELETE', `/api/admin/people/${a}`); void b;
  });
  await t('la biblioteca guarda solo el nombre, sin la gracia del premio', async () => {
    const n = await admin('POST', `/api/admin/categories/${cats[0].id}/nominees`, { name: 'Adela, por barranquismo sin cuerda' });
    const r = await admin('POST', `/api/admin/nominees/${n.data.id}/save-person`, {});
    eq(r.status, 200);
    eq((await overview()).people.find((q) => q.id === r.data.id).name, 'Adela');
    eq((await admin('POST', `/api/admin/nominees/${n.data.id}/save-person`, {})).data.id, r.data.id, 'sin duplicar');
    await admin('DELETE', `/api/admin/people/${r.data.id}`); await admin('DELETE', `/api/admin/nominees/${n.data.id}`);
  });

  console.log('\n— Votar fuera de ronda');
  await t('gala "off" y sala de espera: POST /api/vote → 403 inactive', async () => {
    let r = await vote(rid(), cats[0].id, cats[0].noms[0]);
    eq(r.status, 403); eq(r.data.code, 'inactive');
    eq((await gala({ action: 'lobby' })).status, 200);
    r = await vote(rid(), cats[0].id, cats[0].noms[0]);
    eq(r.status, 403); eq(r.data.code, 'inactive');
  });
  await t('acciones inválidas o fuera de orden se rechazan', async () => {
    eq((await gala({ action: 'hack' })).status, 400);
    eq((await gala({ action: 'lock' })).status, 409, 'lock sin ronda');
    eq((await gala({ action: 'reveal' })).status, 409, 'reveal sin ronda');
    eq((await gala({ action: 'start', categoryId: cats[3].id })).status, 409, 'categoría con 1 nominado');
    eq((await gala({ action: 'start', categoryId: 99999 })).status, 409);
    eq((await gala({ action: 'start', seconds: 3 })).status, 400, 'tiempo mínimo');
    eq((await gala({ roundSeconds: 9999 })).status, 400);
    eq((await call('POST', '/api/admin/gala', { cookie: adminCookie, body: { action: 'start', categoryId: 'x' } })).status, 400);
    eq((await state(rid())).phase, 'lobby');
  });

  console.log('\n— Presencia anónima (quién ha entrado)');
  const sseGot = [];
  const hostCtl = new AbortController();
  (async () => {
    const r = await fetch(BASE + '/api/events?host=1', { signal: hostCtl.signal });
    const dec = new TextDecoder();
    for await (const chunk of r.body) sseGot.push(dec.decode(chunk));
  })().catch(() => {});
  const phones = [];
  await t('el contador cuenta móviles con stream abierto, no a admin/pantalla, y no duplica por pestañas', async () => {
    const base = (await state(rid())).present; // este sondeo cuenta 1 un momento
    const ids = Array.from({ length: 5 }, rid);
    for (const id of ids) {
      const ctl = new AbortController();
      phones.push(ctl);
      fetch(BASE + '/api/events', { signal: ctl.signal, headers: { 'x-voter': id } }).then(async (r) => { for await (const _ of r.body) {} }).catch(() => {});
    }
    // segunda pestaña del mismo móvil
    const dup = new AbortController(); phones.push(dup);
    fetch(BASE + '/api/events', { signal: dup.signal, headers: { 'x-voter': ids[0] } }).then(async (r) => { for await (const _ of r.body) {} }).catch(() => {});
    await sleep(500);
    const s = await state(ids[0]);
    ok(s.present >= base + 5 - 1 && s.present <= base + 5, `present ${s.present}, base ${base}`);
    eq(s.rounds, 3, 'rondas jugables (la de 1 nominado no cuenta)');
    ok(!s.round, 'sala de espera sin datos de ronda');
  });
  await t('cuando un móvil se va, el contador baja pasado el margen', async () => {
    ok((await state(rid())).present >= 5);
    phones[0].abort(); phones[5].abort(); // mismo móvil, ambas pestañas
    await sleep(1400);
    const after = (await state(rid())).present; // 4 móviles + este sondeo
    ok(after >= 4 && after <= 5, 'present ' + after);
  });

  await t('al cerrar la pestaña (aviso /api/bye) el dispositivo deja de contar al instante', async () => {
    const m = rid(), poll = rid(), sse = rid();
    await state(poll); // solo sondeo
    const ctl = new AbortController();
    fetch(BASE + '/api/events', { signal: ctl.signal, headers: { 'x-voter': sse } }).then(async (r) => { for await (const _ of r.body) {} }).catch(() => {});
    await sleep(300);
    const p0 = (await state(m)).present;
    eq((await call('POST', '/api/bye', { voter: poll })).status, 204);
    eq((await state(m)).present, p0 - 1, 'sondeo + bye');
    await call('POST', '/api/bye', { voter: sse });
    ctl.abort();
    await sleep(250); // mucho menos que el margen de 1 s: lo quita el aviso, no el tiempo
    eq((await state(m)).present, p0 - 2, 'stream + bye');
  });
  await t('dos pestañas del mismo dispositivo cuentan una vez; móvil y PC (ids distintos) cuentan dos', async () => {
    const m = rid(), a = rid(), b = rid();
    await sleep(1100); // deja caducar los sondeos de la prueba anterior (margen de 1 s): si caducan a mitad, el recuento baja y la prueba falla a veces
    const p0 = (await state(m)).present;
    const ctls = [];
    for (const id of [a, a, b]) { const c = new AbortController(); ctls.push(c); fetch(BASE + '/api/events', { signal: c.signal, headers: { 'x-voter': id } }).then(async (r) => { for await (const _ of r.body) {} }).catch(() => {}); }
    await sleep(300);
    eq((await state(m)).present, p0 + 2);
    ctls.forEach((c) => c.abort());
  });

  console.log('\n— Ronda 1: votar, ocultar, cerrar y revelar');
  const v1 = rid();
  await t('lanzar ronda avisa por SSE y los móviles ven solo nominados (sin conteos)', async () => {
    const before = sseGot.join('').split('event: v').length;
    const r = await gala({ action: 'start', seconds: 0 }); // siguiente por orden = categoría 0, sin límite de tiempo
    eq(r.status, 200);
    await sleep(500);
    ok(sseGot.join('').split('event: v').length > before, 'sin evento SSE');
    const s = await state(v1);
    eq(s.phase, 'round'); eq(s.round.category.id, cats[0].id); eq(s.round.index, 1); eq(s.round.total, 3);
    eq(s.round.endsAt, 0); eq(s.round.nominees.length, 3);
    ok(s.round.nominees.every((n) => n.votes === undefined && n.pct === undefined), 'conteos ocultos durante la ronda');
    eq(s.round.voted, null);
  });
  await t('voto correcto; la progresión cuenta votos sin revelar a quién', async () => {
    eq((await vote(v1, cats[0].id, cats[0].noms[1])).status, 200);
    const s = await state(v1);
    eq(s.round.voted, cats[0].noms[1]); eq(s.round.progress.voted, 1);
    ok(s.round.progress.present >= 1);
    ok(s.round.nominees.every((n) => n.votes === undefined), 'sigue sin conteos');
  });
  await t('votar en otra categoría que no es la ronda activa → 409 wrong_round', async () => {
    const r = await vote(rid(), cats[1].id, cats[1].noms[0]);
    eq(r.status, 409); eq(r.data.code, 'wrong_round');
  });
  await t('nominado de otra categoría / id inválido / categoría inexistente', async () => {
    eq((await vote(rid(), cats[0].id, cats[1].noms[0])).status, 400);
    eq((await call('POST', '/api/vote', { voter: rid(), body: { categoryId: 'x', nomineeId: 1 } })).status, 400);
    eq((await vote(rid(), 9999, 1)).status, 409);
    eq((await call('POST', '/api/vote', { voter: rid(), body: { categoryId: cats[0].id, nomineeId: '1; DROP TABLE votes' } })).status, 400);
  });
  await t('mientras se vota se puede cambiar el voto (por defecto) sin sumar uno más', async () => {
    eq((await vote(v1, cats[0].id, cats[0].noms[2])).status, 200);
    eq((await vote(v1, cats[0].id, cats[0].noms[1])).status, 200);
    const o = await overview();
    eq(o.categories[0].total, 1); eq((await state(v1)).round.voted, cats[0].noms[1]);
  });
  await t('con "cambiar voto" desactivado → 409; reintento idéntico es idempotente', async () => {
    await gala({ allowChange: false });
    eq((await vote(v1, cats[0].id, cats[0].noms[2])).status, 409);
    const r = await vote(v1, cats[0].id, cats[0].noms[1]);
    eq(r.status, 200); eq(r.data.already, true);
    await gala({ allowChange: true });
  });
  await t('20 peticiones simultáneas del mismo votante → 1 solo voto', async () => {
    const v = rid();
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => vote(v, cats[0].id, cats[0].noms[i % 3])));
    ok(rs.filter((r) => r.status === 200).length >= 1, 'ninguno aceptado');
    eq((await overview()).categories[0].total, 2, 'v1 + v');
  });
  await t('el admin ve los conteos en vivo, el público y la pantalla no', async () => {
    const o = await overview();
    ok(o.categories[0].nominees.some((n) => n.votes > 0));
    eq(o.phase, 'round'); eq(o.roundCat, cats[0].id);
    const sc = (await call('GET', '/api/screen')).data;
    eq(sc.phase, 'round'); ok(sc.round.nominees.every((n) => n.votes === undefined), 'pantalla sin conteos');
    ok(sc.round.voted === null, 'la pantalla no tiene identidad');
    eq(sc.joinUrl, 'http://example.test/');
  });
  await t('cerrar votación: nadie vota ni ve resultados todavía', async () => {
    eq((await gala({ action: 'lock' })).status, 200);
    const r = await vote(rid(), cats[0].id, cats[0].noms[0]);
    eq(r.status, 403); eq(r.data.code, 'closed');
    const s = await state(v1);
    eq(s.phase, 'locked'); ok(s.round.nominees.every((n) => n.votes === undefined), 'oculto hasta revelar');
  });
  await t('revelar: resultados con porcentajes, ganador y mi voto', async () => {
    eq((await gala({ action: 'reveal' })).status, 200);
    const s = await state(v1);
    eq(s.phase, 'reveal'); eq(s.round.votes, 2);
    const sum = s.round.nominees.reduce((a, n) => a + n.pct, 0); ok(Math.abs(sum - 100) < 0.5, 'suma ' + sum);
    ok(s.round.nominees.reduce((a, n) => a + n.votes, 0) === 2);
    ok(s.round.winners.length >= 1);
    eq(s.round.voted, cats[0].noms[1]);
    eq((await vote(rid(), cats[0].id, cats[0].noms[0])).status, 403);
  });
  await t('estado público no filtra identidades de votantes', async () => {
    const txt = JSON.stringify(await state(v1));
    ok(!/hash|created_at|"voter"/.test(txt.replace(/voterId/g, '')), 'campos sensibles');
    ok(!JSON.stringify(await overview()).includes(v1));
    ok(!JSON.stringify((await admin('GET', '/api/admin/export')).data).includes(v1));
  });

  console.log('\n— Siguiente ronda, temporizador y final');
  await t('"siguiente" lanza la categoría 2 con cuenta atrás de 5 s', async () => {
    await gala({ roundSeconds: 5 });
    eq((await gala({ action: 'next' })).status, 200);
    const s = await state(v1);
    eq(s.round.category.id, cats[1].id); eq(s.round.index, 2);
    ok(s.round.endsAt > s.now && s.round.endsAt - s.now <= 5000, 'cuenta atrás de servidor');
    eq((await vote(v1, cats[1].id, cats[1].noms[0])).status, 200);
    eq((await state(v1)).round.progress.voted, 1);
  });
  await t('al vencer el tiempo el servidor cierra solo la votación', async () => {
    await sleep(7800);
    const s = await state(v1);
    eq(s.phase, 'locked');
    eq((await vote(rid(), cats[1].id, cats[1].noms[1])).status, 403);
    eq((await overview()).categories[1].total, 1, 'ningún voto tras cerrar');
  });
  await t('revelar y lanzar la 3.ª; la categoría de 1 nominado no cuenta', async () => {
    await gala({ action: 'reveal' });
    eq((await overview()).nextCategoryId, cats[2].id);
    eq((await gala({ action: 'next', seconds: 0 })).status, 200);
    eq((await state(v1)).round.category.id, cats[2].id);
    eq((await vote(v1, cats[2].id, cats[2].noms[0])).status, 200);
    eq((await gala({ action: 'reveal' })).status, 200);
  });
  await t('sin categorías pendientes, "siguiente" pasa a la final con los ganadores', async () => {
    eq((await gala({ action: 'next' })).status, 200);
    const s = await state(v1);
    eq(s.phase, 'final'); eq(s.winners.length, 3);
    ok(s.winners.every((w) => w.category.name && Array.isArray(w.winners)));
    eq((await vote(v1, cats[0].id, cats[0].noms[0])).status, 403);
  });

  console.log('\n— Presentación de nominados uno a uno');
  await t('premio → nominados uno a uno (sin votar) → se abre la votación con su duración', async () => {
    await gala({ presentMode: true, roundSeconds: 30 });
    eq((await gala({ action: 'start', categoryId: cats[1].id })).status, 200);
    let s = await state(v1);
    eq(s.phase, 'present'); eq(s.round.presIdx, -1); eq(s.round.endsAt, 0);
    eq((await vote(rid(), cats[1].id, cats[1].noms[0])).status, 403, 'no se vota mientras se presenta');
    for (let i = 0; i < 4; i++) { eq((await gala({ action: 'step' })).status, 200); s = await state(v1); eq(s.phase, 'present'); eq(s.round.presIdx, i); }
    ok(!JSON.stringify(s.round).includes('"votes"') && !JSON.stringify(s.round).includes('bonus'), 'sin conteos');
    eq((await gala({ action: 'prev' })).status, 200); eq((await state(v1)).round.presIdx, 2);
    eq((await gala({ action: 'step' })).status, 200); // otra vez el último
    eq((await gala({ action: 'step' })).status, 200); // tras el último nominado se abre la votación
    s = await state(v1);
    eq(s.phase, 'round'); eq(s.round.durationMs, 30000); ok(s.round.endsAt > s.now && s.round.endsAt - s.now <= 30000);
    eq((await vote(v1, cats[1].id, cats[1].noms[0])).status, 200);
    eq((await gala({ action: 'step' })).status, 409, 'step fuera de la presentación');
  });
  await t('"abrir votación" salta la presentación; en la presentación la categoría cuenta como en curso', async () => {
    eq((await gala({ action: 'start', categoryId: cats[2].id, seconds: 0 })).status, 200);
    let o = await overview(); eq(o.phase, 'present'); eq(o.presIdx, -1); ok(o.nextCategoryId !== cats[2].id);
    eq((await gala({ action: 'open' })).status, 200);
    const s = await state(v1); eq(s.phase, 'round'); eq(s.round.endsAt, 0, 'sin límite (seconds 0)');
    await gala({ presentMode: false });
    eq((await overview()).presentMode, false);
  });

  console.log('\n— Voz de la pantalla (se maneja desde el admin)');
  await t('el admin activa/elige/prueba la voz; la pantalla recibe la config y reporta sus voces', async () => {
    eq((await state(rid())).voice, { on: false, name: '', test: 0, sfx: true, sfxTest: 0, music: 30 });
    eq((await overview()).screen ?? null, null, 'sin pantalla conectada');
    const info = await call('POST', '/api/screen/voice-info', { body: { voices: [{ name: 'Microsoft Alvaro Online (Natural)', lang: 'es-ES', neural: true }, { name: '' }], unlocked: true } });
    eq(info.status, 200);
    const o = await overview(); eq(o.screen.voices.length, 1); eq(o.screen.unlocked, true);
    eq((await gala({ voiceOn: true, voiceName: 'Microsoft Alvaro Online (Natural)' })).status, 200);
    let v = (await call('GET', '/api/screen')).data.voice;
    eq(v.on, true); eq(v.name, 'Microsoft Alvaro Online (Natural)'); eq(v.test, 0);
    eq((await gala({ voiceTest: true })).status, 200);
    ok((await call('GET', '/api/screen')).data.voice.test > 0, 'marca de prueba');
    eq((await overview()).voiceOn, true);
    eq((await gala({ voiceOn: false, voiceName: '' })).status, 200);
    eq((await call('GET', '/api/screen')).data.voice.on, false);
  });

  console.log('\n— Conectados exactos');
  await t('un móvil cuenta 1 aunque el stream (que no puede enviar cabeceras) se identifique con ?v=', async () => {
    const base = (await overview()).connected, id = rid();
    await state(id); // el sondeo lleva la cabecera X-Voter
    const ctl = new AbortController();
    fetch(BASE + '/api/events?v=' + id, { signal: ctl.signal }).then(async (r) => { for await (const _ of r.body) {} }).catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    eq((await overview()).connected, base + 1, 'sondeo + stream del mismo móvil = 1 dispositivo');
    ctl.abort();
  });
  await t('un dispositivo que desaparece sin avisar deja de contar a los pocos segundos (sin 3 min de margen)', async () => {
    await new Promise((r) => setTimeout(r, 1700)); // que caduquen los dispositivos de pruebas anteriores
    const base = (await overview()).connected;
    await state(rid());
    eq((await overview()).connected, base + 1);
    await new Promise((r) => setTimeout(r, 1700)); // PRESENCE_GRACE_MS=1000 en las pruebas
    eq((await overview()).connected, base, 'ya no cuenta');
  });

  console.log('\n— Efectos de sonido de la pantalla');
  await t('el admin activa/desactiva los efectos y lanza la prueba; los mp3 se sirven', async () => {
    eq((await overview()).sfxOn, true, 'activados por defecto');
    eq((await gala({ sfxOn: false })).status, 200);
    eq((await call('GET', '/api/screen')).data.voice.sfx, false); eq((await overview()).sfxOn, false);
    eq((await gala({ sfxOn: true, sfxTest: true })).status, 200);
    const v = (await call('GET', '/api/screen')).data.voice; eq(v.sfx, true); ok(v.sfxTest > 0, 'marca de prueba');
    for (const n of ['join1', 'lobby', 'category', 'nominee', 'open', 'tick', 'tick2', 'vote', 'lock', 'ganador', 'final']) {
      const r = await fetch(BASE + '/sfx/' + n + '.mp3'); eq(r.status, 200, n); eq(r.headers.get('content-type'), 'audio/mpeg'); ok((await r.arrayBuffer()).byteLength > 2000, n + ' con contenido');
    }
  });
  await t('música de fondo: 30 % por defecto, el admin la sube/baja/apaga (0-100) y el mp3 se sirve', async () => {
    eq((await overview()).musicVol, 30);
    eq((await gala({ musicVol: 55 })).status, 200); eq((await call('GET', '/api/screen')).data.voice.music, 55);
    await gala({ musicVol: 500 }); eq((await overview()).musicVol, 100, 'tope 100');
    await gala({ musicVol: -4 }); eq((await overview()).musicVol, 0, 'suelo 0 = sin música');
    await gala({ musicVol: 30 });
    const r = await fetch(BASE + '/sfx/ambiente.mp3'); eq(r.status, 200); ok((await r.arrayBuffer()).byteLength > 100000, 'con contenido');
  });

  console.log('\n— Intro en vídeo (la lanza el admin; la pantalla la reproduce)');
  await t('el admin lanza/para la intro y el vídeo se sirve entero y por trozos (Range)', async () => {
    eq((await call('GET', '/api/screen')).data.intro, { play: false, ts: 0 });
    eq((await gala({ intro: 'play' })).status, 200);
    let i = (await call('GET', '/api/screen')).data.intro; eq(i.play, true); ok(i.ts > 0, 'marca de tiempo');
    eq((await gala({ intro: 'stop' })).status, 200);
    i = (await call('GET', '/api/screen')).data.intro; eq(i.play, false);
    const full = await fetch(BASE + '/video/intro.mp4'); eq(full.status, 200); eq(full.headers.get('content-type'), 'video/mp4');
    const total = Number(full.headers.get('content-length')); ok(total > 1e6, 'vídeo grande'); await full.body.cancel();
    const part = await fetch(BASE + '/video/intro.mp4', { headers: { range: 'bytes=0-99' } });
    eq(part.status, 206); eq(part.headers.get('content-range'), `bytes 0-99/${total}`); eq((await part.arrayBuffer()).byteLength, 100);
    const tail = await fetch(BASE + '/video/intro.mp4', { headers: { range: 'bytes=-10' } }); eq(tail.status, 206); eq((await tail.arrayBuffer()).byteLength, 10);
    eq((await fetch(BASE + '/video/intro.mp4', { headers: { range: 'bytes=99999999999-' } })).status, 416);
  });

  console.log('\n— Locutor profesional (mp3 subidos desde el admin)');
  await t('lista de frases, subida de mp3, servido y validación', async () => {
    const vc = await admin('POST', '/api/admin/categories', { name: 'Voz', description: 'Texto del premio de voz.' });
    for (const n of ['Uno, el primero', 'Dos']) await admin('POST', `/api/admin/categories/${vc.data.id}/nominees`, { name: n });
    let o = await overview();
    const lines = o.voiceClips.lines.map((l) => l.text);
    ok(lines.includes('Voz') && lines.includes('Texto del premio de voz.') && lines.includes('Uno, el primero') && lines.includes('Dos') && lines.includes('Y el ganador es…'), 'premio, nombre entero (con su gracia) y frase fija');
    eq(o.voiceClips.ready, 0);
    const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(900, 1)]);
    const up = (text, body, extra) => call('POST', '/api/admin/voice/clip?t=' + encodeURIComponent(text), { raw: body, cookie: adminCookie, ...extra });
    eq((await call('GET', '/api/voice/clip?t=' + encodeURIComponent('Uno, el primero'))).status, 404, 'aún no existe');
    eq((await up('Uno, el primero', mp3)).status, 200);
    eq((await up('Uno, el primero', Buffer.from('no soy un mp3 '.repeat(100)))).status, 415, 'rechaza lo que no es mp3');
    eq((await up('Uno, el primero', mp3, { cookie: '' })).status, 401, 'solo admin');
    const c = await call('GET', '/api/voice/clip?t=' + encodeURIComponent('Uno, el primero'));
    eq(c.status, 200); eq(c.headers.get('content-type'), 'audio/mpeg');
    o = await overview();
    eq(o.voiceClips.ready, 1); eq(o.voiceClips.lines.find((l) => l.text === 'Uno, el primero').ready, true);
    ok(o.storage.photos < o.voiceClips.need, 'los mp3 no cuentan como fotos');
    await admin('DELETE', `/api/admin/categories/${vc.data.id}`);
  });

  console.log('\n— Textos en inglés');
  await t('premio y comentario en inglés llegan al estado público; sin inglés, queda vacío', async () => {
    const c = await admin('POST', '/api/admin/categories', { name: 'Inglés', description: 'Texto' });
    const nid = (await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: 'Ana', comment: 'hola' })).data.id;
    await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: 'Beto' });
    eq((await admin('PUT', `/api/admin/categories/${c.data.id}`, { name_en: 'English', description_en: 'Text EN' })).status, 200);
    eq((await admin('PUT', `/api/admin/nominees/${nid}`, { comment_en: 'hello' })).status, 200);
    eq((await gala({ action: 'start', categoryId: c.data.id, seconds: 0 })).status, 200);
    const r = (await state(rid())).round;
    eq([r.category.name_en, r.category.description_en, r.nominees.find((x) => x.id === nid).comment_en, r.nominees.find((x) => x.id !== nid).comment_en], ['English', 'Text EN', 'hello', '']);
    eq((await admin('PUT', `/api/admin/categories/${c.data.id}`, { name: 'Inglés' })).status, 200);
    eq((await state(rid())).round.category.name_en, 'English', 'editar solo el nombre no borra el inglés');
    eq((await admin('DELETE', `/api/admin/categories/${c.data.id}`)).status, 200);
  });

  console.log('\n— Trucar el resultado (ajuste de votos)');
  await t('"hacer ganador" y ajustes ±: cambian el resultado en vivo, también ya revelado', async () => {
    const c = await admin('POST', '/api/admin/categories', { name: 'Truco' });
    const ids = [];
    for (const n of ['Uno', 'Dos', 'Tres']) ids.push((await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: n })).data.id);
    eq((await gala({ action: 'start', categoryId: c.data.id, seconds: 0 })).status, 200);
    for (let i = 0; i < 3; i++) await vote(rid(), c.data.id, ids[0]);
    await vote(rid(), c.data.id, ids[1]);
    const progress = (await state(rid())).round.progress.voted; eq(progress, 4);
    await gala({ action: 'reveal' });
    eq((await state(rid())).round.winners, [ids[0]]);
    for (let i = 0; i < 12; i++) await state(rid()); // 12 móviles más conectados, que no han votado
    const present = (await overview()).connected; ok(present >= 12, 'hay conectados');
    const w = await admin('POST', `/api/admin/nominees/${ids[1]}/winner`, {});
    eq(w.status, 200);
    let s = await state(rid());
    const sorted = s.round.nominees.map((n) => n.votes).sort((a, b) => b - a);
    eq(s.round.winners, [ids[1]], 'ahora gana Dos'); ok(sorted[0] > sorted[1], 'gana con claridad, sin empate');
    ok(s.round.votes >= 12 && s.round.votes === sorted.reduce((a, b) => a + b, 0), 'sale como si hubiera votado todo el mundo (' + s.round.votes + ' votos con ' + present + ' conectados)');
    ok(!JSON.stringify(s).includes('bonus'), 'el ajuste no se expone al público');
    let o = (await overview()).categories.find((x) => x.id === c.data.id);
    eq(o.nominees.find((n) => n.id === ids[1]).real, 1); eq(o.real, 4); ok(o.total >= 12, 'total mostrado = todos los conectados');
    eq((await admin('POST', `/api/admin/nominees/${ids[0]}/bonus`, { bonus: -5 })).status, 200);
    s = await state(rid()); eq(s.round.nominees.find((n) => n.id === ids[0]).votes, 0, 'nunca baja de 0');
    eq((await admin('POST', `/api/admin/nominees/${ids[2]}/bonus`, { bonus: 'x' })).status, 400);
    eq((await admin('POST', '/api/admin/nominees/99999/winner', {})).status, 404);
    eq((await admin('POST', `/api/admin/nominees/${ids[2]}/winner`, {})).status, 200);
    eq((await state(rid())).round.winners, [ids[2]]);
    eq((await admin('POST', '/api/admin/reset', { confirm: 'REINICIAR', categoryId: c.data.id })).status, 200);
    o = (await overview()).categories.find((x) => x.id === c.data.id);
    ok(o.nominees.every((n) => n.bonus === 0 && n.votes === 0), 'reiniciar quita los ajustes');
    eq((await admin('DELETE', `/api/admin/categories/${c.data.id}`)).status, 200);
  });

  console.log('\n— Un solo ganador por premio (varios solo si empatan)');
  await t('con un claro ganador solo hay uno; con empate, los empatados', async () => {
    const c = await admin('POST', '/api/admin/categories', { name: 'Empate' });
    const a = (await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: 'Uno' })).data.id;
    const b = (await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: 'Dos' })).data.id;
    eq((await gala({ action: 'start', categoryId: c.data.id, seconds: 0 })).status, 200);
    await vote(rid(), c.data.id, a); await vote(rid(), c.data.id, b);
    eq((await gala({ action: 'reveal' })).status, 200);
    let s = await state(rid());
    eq(s.round.winners.length, 2, 'empate 1-1'); eq((await call('GET', '/api/screen')).data.round.winners.length, 2);
    // desempate: un voto más para "Uno" → ya hay un único ganador
    eq((await gala({ action: 'start', categoryId: c.data.id, seconds: 0 })).status, 200);
    await vote(rid(), c.data.id, a);
    await gala({ action: 'reveal' });
    s = await state(rid());
    eq(s.round.winners, [a], 'un solo ganador'); eq(s.round.votes, 3);
    await gala({ action: 'final' });
    const w = (await state(rid())).winners.find((x) => x.category.id === c.data.id);
    eq(w.winners.map((n) => n.name), ['Uno']);
    eq((await admin('DELETE', `/api/admin/categories/${c.data.id}`)).status, 200);
  });

  await t('ganador fijo: gana el premio pase lo que pase en las urnas, solo uno por premio y sin delatarse en la pantalla', async () => {
    const c = await admin('POST', '/api/admin/categories', { name: 'Fijo' });
    const ids = [];
    for (const nm of ['Alfa', 'Beta', 'Gamma']) ids.push((await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: nm })).data.id);
    eq((await admin('POST', `/api/admin/nominees/${ids[1]}/fixed`, { fixed: true })).status, 200);
    eq((await admin('POST', `/api/admin/nominees/${ids[2]}/fixed`, { fixed: true })).status, 200, 'cambia de ganador fijo');
    eq((await admin('POST', `/api/admin/nominees/${ids[1]}/fixed`, { fixed: true })).status, 200);
    eq((await admin('POST', '/api/admin/nominees/99999/fixed', { fixed: true })).status, 404);
    eq((await gala({ action: 'start', categoryId: c.data.id, seconds: 0 })).status, 200);
    for (let i = 0; i < 3; i++) await vote(rid(), c.data.id, ids[0]);
    await vote(rid(), c.data.id, ids[2]);
    eq((await gala({ action: 'reveal' })).status, 200);
    let s = await state(rid());
    eq(s.round.winners, [ids[1]], 'gana el fijo aunque tenga 0 votos reales');
    eq(s.round.nominees.find((n) => n.id === ids[1]).votes, 4, 'un voto más que el siguiente');
    ok(!JSON.stringify(s).includes('fixed'), 'la pantalla no sabe que es fijo');
    const o = (await overview()).categories.find((x) => x.id === c.data.id);
    eq(o.nominees.filter((n) => n.fixed).length, 1); eq(o.nominees.find((n) => n.id === ids[1]).real, 0);
    eq((await admin('POST', `/api/admin/nominees/${ids[1]}/fixed`, { fixed: false })).status, 200);
    s = await state(rid()); eq(s.round.winners, [ids[0]], 'sin fijo, gana quien más votos tiene');
    eq((await admin('DELETE', `/api/admin/categories/${c.data.id}`)).status, 200);
  });
  await t('canción del premio: se sube por premio, se ajusta, solo la sirve la pantalla con la votación cerrada y se borra con el premio', async () => {
    const c = await admin('POST', '/api/admin/categories', { name: 'Con canción' }), c2 = await admin('POST', '/api/admin/categories', { name: 'Sin canción' });
    const ids = [];
    for (const nm of ['Uno', 'Dos']) ids.push((await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: nm })).data.id);
    for (const nm of ['Tres', 'Cuatro']) await admin('POST', `/api/admin/categories/${c2.data.id}/nominees`, { name: nm });
    const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2000, 7)]), cid = c.data.id;
    const up = (id, body) => call('POST', `/api/admin/categories/${id}/song?name=Gasolina`, { raw: body, cookie: adminCookie });
    eq((await up(cid, Buffer.from('no soy un mp3 ' + 'x'.repeat(900)))).status, 415, 'solo mp3');
    eq((await call('POST', `/api/admin/categories/${cid}/song`, { raw: mp3 })).status, 401, 'solo admin');
    eq((await up(99999, mp3)).status, 404);
    eq((await admin('POST', `/api/admin/categories/${cid}/song/config`, { hit: 5, max: 20, vol: 80 })).status, 409, 'sin canción no hay ajustes');
    eq((await up(cid, mp3)).status, 200);
    eq((await admin('POST', `/api/admin/categories/${cid}/song/config`, { hit: 12.5, max: 25, vol: 80 })).status, 200);
    eq((await admin('POST', `/api/admin/categories/${cid}/song/config`, { hit: -1, max: 25, vol: 80 })).status, 400);
    const cats = (await overview()).categories, o = cats.find((x) => x.id === cid), o2 = cats.find((x) => x.id === c2.data.id);
    eq(o.hasSong, true); eq(o.songName, 'Gasolina'); eq(o.songHit, 12.5); eq(o.songMax, 25); eq(o.songVol, 80); eq(o2.hasSong, false);
    ok(!JSON.stringify(cats).includes('song-'), 'el nombre del fichero no sale en el overview');
    eq((await admin('GET', `/api/admin/categories/${cid}/song`)).status, 200, 'el admin la escucha siempre');
    eq((await call('GET', `/api/song?c=${cid}`)).status, 404, 'público: no mientras no sea el premio en curso');
    eq((await call('GET', '/api/screen')).data.song ?? null, null);
    eq((await gala({ action: 'start', categoryId: cid, seconds: 0 })).status, 200);
    eq((await call('GET', `/api/song?c=${cid}`)).status, 200, 'en curso: la pantalla la baja con tiempo');
    eq((await call('GET', `/api/song?c=${c2.data.id}`)).status, 404, 'otro premio: no es el de la ronda');
    eq((await call('GET', '/api/screen')).data.song, { hit: 12.5, max: 25, vol: 80 });
    eq((await gala({ action: 'lock' })).status, 200);
    eq((await call('GET', `/api/song?c=${cid}`)).status, 200, 'cerrada: sigue disponible');
    eq((await call('GET', '/api/screen')).data.song, { hit: 12.5, max: 25, vol: 80 });
    await gala({ action: 'reveal' });
    eq((await call('GET', `/api/song?c=${cid}`)).status, 200, 'revelada también');
    eq((await call('GET', `/api/song?c=${c2.data.id}`)).status, 404, 'otro premio: no es el de la ronda');
    eq((await admin('DELETE', `/api/admin/categories/${c2.data.id}/song`)).status, 200, 'quitar sin canción no falla');
    eq((await admin('DELETE', `/api/admin/categories/${cid}/song`)).status, 200);
    eq((await call('GET', `/api/song?c=${cid}`)).status, 404);
    eq((await up(cid, mp3)).status, 200);
    eq((await admin('DELETE', `/api/admin/categories/${cid}`)).status, 200);
    eq((await admin('GET', `/api/admin/categories/${cid}/song`)).status, 404, 'al borrar el premio se borra la canción');
    await admin('DELETE', `/api/admin/categories/${c2.data.id}`);
  });
  await t('la misma persona repetida en un premio suma sus votos y gana una vez (sin empate)', async () => {
    const c = await admin('POST', '/api/admin/categories', { name: 'Triple' });
    const ids = [];
    for (const nm of ['Cristi', 'Cristi', 'Cristi']) ids.push((await admin('POST', `/api/admin/categories/${c.data.id}/nominees`, { name: nm })).data.id);
    eq((await gala({ action: 'start', categoryId: c.data.id, seconds: 0 })).status, 200);
    for (const id of ids) await vote(rid(), c.data.id, id);
    eq((await gala({ action: 'reveal' })).status, 200);
    let s = await state(rid());
    eq(s.round.winners.length, 1, 'un solo ganador'); eq(s.round.nominees.length, 1); eq(s.round.nominees[0].votes, 3); eq(s.round.nominees[0].pct, 100);
    await gala({ action: 'final' });
    const w = (await state(rid())).winners.find((x) => x.category.id === c.data.id);
    eq(w.winners.map((n) => n.name), ['Cristi']);
    eq((await admin('DELETE', `/api/admin/categories/${c.data.id}`)).status, 200);
  });

  console.log('\n— Carga: 60 participantes votando a la vez + 60 SSE');
  await t('60 votantes votan la misma ronda a la vez sin perder votos', async () => {
    await gala({ action: 'start', categoryId: cats[1].id, seconds: 0 });
    const base = (await overview()).categories[1].total;
    const ctl = new AbortController();
    let evs = 0;
    for (let i = 0; i < 60; i++) fetch(BASE + '/api/events', { signal: ctl.signal, headers: { 'x-voter': rid() } }).then(async (r) => { for await (const ch of r.body) if (String(Buffer.from(ch)).includes('event: v')) evs++; }).catch(() => {});
    await sleep(500);
    const present = (await state(rid())).present;
    ok(present >= 60, 'presentes ' + present);
    const voters = Array.from({ length: 60 }, rid);
    const expected = new Map();
    const t0 = Date.now();
    const results = await Promise.all(voters.map((v) => {
      const n = cats[1].noms[Math.floor(Math.random() * 4)];
      expected.set(n, (expected.get(n) || 0) + 1);
      return vote(v, cats[1].id, n);
    }));
    const dt = Date.now() - t0;
    eq(results.filter((r) => r.status !== 200).length, 0, 'votos rechazados');
    const o = await overview();
    eq(o.categories[1].total - base, 60, 'total');
    const bd = new Map(o.categories[1].nominees.map((n) => [n.id, n.votes]));
    for (const [nid, cnt] of expected) ok(bd.get(nid) >= cnt, `nominado ${nid}: ${bd.get(nid)} < ${cnt}`);
    await sleep(600);
    ok(evs >= 55, `solo ${evs}/60 clientes SSE avisados`);
    ctl.abort();
    console.log(`      60 votos en ${dt} ms; ${evs} avisos SSE`);
  });
  await t('revelar tras la carga: los porcentajes suman ~100', async () => {
    await gala({ action: 'reveal' });
    const s = await state(rid());
    const sum = s.round.nominees.reduce((a, n) => a + n.pct, 0); ok(Math.abs(sum - 100) < 0.5, 'suma ' + sum);
    eq(s.round.nominees.reduce((a, n) => a + n.votes, 0), s.round.votes);
  });

  console.log('\n— Estabilidad: cambios de fase repetidos');
  await t('ciclo off/lobby ×6 mantiene los votos; al relanzar la ronda recuerda el voto', async () => {
    const before = (await overview()).totalVotes;
    for (let i = 0; i < 6; i++) {
      eq((await gala({ action: 'off' })).status, 200);
      eq((await vote(rid(), cats[0].id, cats[0].noms[0])).status, 403);
      eq((await state(v1)).phase, 'off');
      eq((await gala({ action: 'lobby' })).status, 200);
      eq((await state(v1)).phase, 'lobby');
    }
    eq((await overview()).totalVotes, before);
    await gala({ action: 'start', categoryId: cats[0].id, seconds: 0 });
    eq((await state(v1)).round.voted, cats[0].noms[1], 'recuerda su voto');
  });

  console.log('\n— Persistencia: reinicio brusco del servidor (kill) en plena ronda');
  await t('los votos, la fase y la ronda sobreviven a un reinicio', async () => {
    const snapshot = await overview();
    await killServer();
    await startServer();
    const o = await overview(); // la sesión admin también persiste
    eq(o.totalVotes, snapshot.totalVotes); eq(o.phase, 'round'); eq(o.roundCat, cats[0].id);
    eq(o.categories.map((c) => c.total), snapshot.categories.map((c) => c.total));
    const s = await state(v1);
    eq(s.round.voted, cats[0].noms[1], 'recuerda qué votó tras reinicio');
    eq((await vote(v1, cats[0].id, cats[0].noms[0])).status, 200, 'puede cambiar (permitido) pero sigue contando 1');
    eq((await overview()).categories[0].total, snapshot.categories[0].total);
  });

  await t('el locutor lee solo el nombre, salvo en grupos de varias personas', async () => {
    const { spoken } = await import('../db.js');
    eq(spoken('Adela, por barranquismo sin cuerda'), 'Adela');
    eq(spoken('Jordi, ya tú sabe'), 'Jordi');
    eq(spoken('Susana, por sus "Holiii" y "Grache"'), 'Susana');
    eq(spoken('Imma, Cristi, Melchor y Kelly'), 'Imma, Cristi, Melchor y Kelly');
    eq(spoken('Jordi, Jaume, Ges y Ven'), 'Jordi, Jaume, Ges y Ven');
  });

  await t('personas ocultas de "Sin foto": se guardan en el servidor y se limpian con lista vacía', async () => {
    eq((await gala({ hiddenPeople: ['abdel', 'jordi roca'] })).status, 200);
    eq((await overview()).hiddenPeople.join(','), 'abdel,jordi roca');
    eq((await gala({ hiddenPeople: [] })).status, 200);
    eq((await overview()).hiddenPeople.length, 0);
  });

  await t('nominado con comentario: se guarda aparte, el locutor lo lee junto y lo antiguo se separa sin cambiar el texto del locutor', async () => {
    const cid = (await admin('POST', '/api/admin/categories', { name: 'Prueba comentarios', description: 'x' })).data.id, nom = (b) => admin('POST', `/api/admin/categories/${cid}/nominees`, b);
    const a = (await nom({ name: 'Adela', comment: 'por barranquismo sin cuerda' })).data.id;
    const old = (await nom({ name: 'Pepe, por "el d\'esto"' })).data.id, grp = (await nom({ name: 'Imma, Cristi y Melchor' })).data.id;
    let o = await overview(), cat = o.categories.find((c) => c.id === cid);
    eq(cat.nominees.find((n) => n.id === a).comment, 'por barranquismo sin cuerda');
    ok(['Adela', 'por barranquismo sin cuerda'].every((x) => o.voiceClips.lines.some((l) => l.text === x)), 'el locutor lee el nombre y el comentario como dos frases');
    ok(!o.voiceClips.lines.some((l) => l.text === 'Adela, por barranquismo sin cuerda'), 'ya no hay una frase con nombre y comentario juntos');
    const r = (await admin('POST', '/api/admin/nominees/split-comments', {})).data;
    ok(r.split >= 1, 'separa lo antiguo');
    o = await overview(); cat = o.categories.find((c) => c.id === cid);
    eq(cat.nominees.find((n) => n.id === old).name, 'Pepe'); eq(cat.nominees.find((n) => n.id === old).comment, 'por "el d\'esto"');
    eq(cat.nominees.find((n) => n.id === grp).name, 'Imma, Cristi y Melchor'); eq(cat.nominees.find((n) => n.id === grp).comment, '');
    ok(['Pepe', 'por el d\'esto'].every((x) => o.voiceClips.lines.some((l) => l.text === x)), 'lo antiguo queda en dos frases');
    eq((await admin('PUT', `/api/admin/nominees/${a}`, { comment: 'nuevo' })).status, 200);
    eq((await overview()).categories.find((c) => c.id === cid).nominees.find((n) => n.id === a).name, 'Adela', 'editar solo el comentario no toca el nombre');
    eq((await admin('DELETE', `/api/admin/categories/${cid}`)).status, 200);
  });

  console.log('\n— Reinicio de votos y borrados');
  await t('reiniciar exige confirmación; por categoría y total (también quita "jugada")', async () => {
    eq((await admin('POST', '/api/admin/reset', {})).status, 400);
    eq((await admin('POST', '/api/admin/reset', { confirm: 'no' })).status, 400);
    eq((await admin('POST', '/api/admin/reset', { confirm: 'REINICIAR', categoryId: cats[0].id })).status, 200);
    let o = await overview();
    eq(o.categories[0].total, 0); ok(o.categories[1].total > 0);
    eq((await admin('POST', '/api/admin/reset', { confirm: 'REINICIAR', categoryIds: [] })).status, 400, 'sin ninguna marcada');
    const antes = (await overview()).categories;
    const marcadas = antes.filter((c) => c.total > 0).slice(0, 2).map((c) => c.id), resto = antes.filter((c) => c.total > 0 && !marcadas.includes(c.id));
    ok(marcadas.length >= 1, 'hay votos que reiniciar');
    eq((await admin('POST', '/api/admin/reset', { confirm: 'REINICIAR', categoryIds: marcadas })).status, 200);
    o = await overview();
    ok(marcadas.every((id) => o.categories.find((c) => c.id === id).total === 0), 'las marcadas quedan a cero');
    ok(resto.every((c) => o.categories.find((x) => x.id === c.id).total > 0), 'las no marcadas conservan sus votos');
    eq((await admin('POST', '/api/admin/reset', { confirm: 'REINICIAR' })).status, 200);
    o = await overview();
    eq(o.totalVotes, 0); ok(o.categories.every((c) => !c.played), 'played reiniciado');
  });
  await t('copias de seguridad creadas automáticamente', async () => {
    ok((await overview()).storage.backups >= 3);
    const b = await admin('POST', '/api/admin/backup', {}); eq(b.status, 200); ok(String(b.data.file).startsWith('copia-'));
  });
  await t('borrar la categoría de la ronda activa devuelve la gala a la sala de espera', async () => {
    eq((await overview()).phase, 'round');
    eq((await admin('DELETE', `/api/admin/categories/${cats[0].id}`)).status, 200);
    eq((await overview()).phase, 'lobby');
    eq((await state(rid())).phase, 'lobby');
  });
  await t('borrar nominados/categorías limpia fotos y el QR público funciona', async () => {
    eq((await admin('DELETE', `/api/admin/categories/${cats[2].id}`)).status, 200);
    eq((await overview()).storage.photos, 0, 'foto huérfana');
    const qr = await call('GET', '/api/qr.svg'); eq(qr.status, 200); ok(String(qr.data).startsWith('<svg'));
    eq((await admin('GET', '/api/admin/overview')).data.publicUrl, 'http://example.test');
  });
  await t('logout invalida la sesión', async () => {
    eq((await admin('POST', '/api/admin/logout', {})).status, 200);
    eq((await admin('GET', '/api/admin/overview')).status, 401);
  });
  hostCtl.abort();
  phones.forEach((c) => c.abort());
} catch (e) {
  fail++;
  console.log('ERROR FATAL en la ejecución de pruebas:', e);
} finally {
  try { proc.removeAllListeners('exit'); proc.kill(); } catch {}
  await sleep(300);
  fs.rmSync(DATA, { recursive: true, force: true });
}
console.log(`\nResultado: ${pass} OK, ${fail} fallos\n`);
process.exit(fail ? 1 : 0);

