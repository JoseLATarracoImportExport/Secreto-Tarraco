// Deja la gala del servidor igual que intro/documento_gala.json (premios, textos, nominados, comentarios, orden, ocultos).
// Sin --aplicar solo ENSEÑA lo que haría (no cambia nada). Con --aplicar hace antes una copia de seguridad.
// No borra premios (los oculta) y solo quita un nominado si no tiene votos. Uso: ADMIN_PASSWORD=… node intro/aplicar_documento.mjs [url] [--aplicar] [--local]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2);
const APLICAR = args.includes('--aplicar');
const BASE = (args.find((a) => /^https?:/.test(a)) || 'https://tarraco-awards.onrender.com').replace(/\/$/, '');
const pw = process.env.ADMIN_PASSWORD;
if (!pw) { console.error('Falta ADMIN_PASSWORD.'); process.exit(1); }
const spec = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'documento_gala.json'), 'utf8'));
const key = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

let cookie = '';
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', origin: BASE, cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie?.() || []; if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  const data = await r.json().catch(() => ({}));
  if (r.status >= 400 && url !== '/api/admin/login') throw new Error(`${method} ${url} -> ${r.status} ${data.error || ''}`);
  return { status: r.status, data };
};
if ((await call('POST', '/api/admin/login', { password: pw })).status !== 200) { console.error('Contraseña incorrecta o servidor no disponible.'); process.exit(1); }
const get = async () => (await call('GET', '/api/admin/overview')).data;
let ov = await get();
const necesita = Math.max(...spec.premios.map((p) => (p.nominados || []).length));
if ((ov.maxNominees || 4) < necesita) { console.error(`El servidor aún admite solo ${ov.maxNominees || 4} nominados por premio y el documento necesita ${necesita}: espera a que Render termine de desplegar y vuelve a ejecutarlo. No se ha tocado nada.`); process.exit(1); }
if ((ov.commentMax || 120) < 200) { console.error('El servidor aún tiene la versión antigua (comentarios de 120 caracteres): espera a que Render termine de desplegar y vuelve a ejecutarlo. No se ha tocado nada.'); process.exit(1); }

// ---------- Plan ----------
const log = [], avisos = [];
const plan = []; // acciones a ejecutar, en orden
const cats = ov.categories.map((c) => ({ ...c, nominees: c.nominees.map((n) => ({ ...n })) }));
const usadas = new Set();
const catOf = (p) => cats.find((c) => !usadas.has(c.id) && [key(p.nombre), p.antes && key(p.antes)].filter(Boolean).includes(key(c.name)));
for (const p of spec.premios) {
  const ini = log.length;
  const c = catOf(p);
  if (c) usadas.add(c.id);
  p._c = c;
  if (p.manual) { if (!c) avisos.push(`«${p.nombre}» es manual y no existe en el servidor: no se crea.`); p._emp = []; continue; } // premio que se toca a mano: no se edita ni se tocan sus nominados
  if (!c) { log.push(`+ PREMIO NUEVO «${p.nombre}»`); plan.push({ t: 'crearPremio', p }); }
  else {
    const camb = [];
    if (c.name !== p.nombre) camb.push(`nombre «${c.name}» → «${p.nombre}»`);
    if (p.texto !== undefined && c.description !== p.texto) camb.push('texto');
    if (!c.active) camb.push('se vuelve a mostrar');
    if (camb.length) { log.push(`~ «${c.name}»: ${camb.join(', ')}`); plan.push({ t: 'editarPremio', p }); }
  }
  // nominados
  const libres = (c?.nominees || []).slice(), emparejados = [];
  const wanted = p.nominados || [];
  for (const w of wanted) {
    let i = libres.findIndex((n) => key(n.name) === key(w.nombre));
    if (i < 0 && w.antes) i = libres.findIndex((n) => key(n.name) === key(w.antes));
    emparejados.push(i >= 0 ? libres.splice(i, 1)[0] : null);
  }
  wanted.forEach((w, i) => {
    const n = emparejados[i];
    if (!n) { log.push(`  + nominado «${w.nombre}»${w.comentario ? ' — ' + w.comentario : ''} en «${p.nombre}»`); plan.push({ t: 'crearNom', p, w, i }); }
    else if (n.name !== w.nombre || (n.comment || '') !== w.comentario) {
      log.push(`  ~ «${n.name}${n.comment ? ', ' + n.comment : ''}» → «${w.nombre}${w.comentario ? ', ' + w.comentario : ''}»`);
      plan.push({ t: 'editarNom', n, w, antes: w.antes });
    }
  });
  for (const n of libres) {
    if ((n.real || 0) > 0 || (n.votes || 0) > 0 || (n.bonus || 0) !== 0 || c.played) { avisos.push(`NO se quita «${n.name}» de «${c.name}»: tiene votos o la ronda ya se jugó.`); continue; }
    log.push(`  - se QUITA «${n.name}» de «${c.name}»`);
    plan.push({ t: 'quitarNom', n });
  }
  p._emp = emparejados;
  if (log.length > ini) log.splice(ini, 0, `\n# ${p.nombre}`);
}
for (const nombre of spec.ocultar || []) {
  const c = cats.find((x) => key(x.name) === key(nombre));
  if (c && c.active) { log.push(`~ OCULTAR «${c.name}»`); plan.push({ t: 'ocultar', c }); }
}
const enSpec = new Set(spec.premios.map((p) => p._c?.id).filter(Boolean));
for (const c of cats) if (!enSpec.has(c.id) && !(spec.ocultar || []).some((o) => key(o) === key(c.name))) avisos.push(`«${c.name}» está en el servidor y no en el documento: no se toca.`);

plan.sort((a, b) => (b.t === 'quitarNom') - (a.t === 'quitarNom')); // primero se quita (tope de 4 nominados por premio)
console.log(`\n=== ${APLICAR ? 'APLICANDO' : 'SIMULACRO (no cambia nada)'} en ${BASE} ===\n`);
console.log(log.length ? log.join('\n') : 'Nada que cambiar.');
if (avisos.length) console.log('\nAVISOS:\n' + avisos.join('\n'));
if (!APLICAR) { console.log(`\n${plan.length} acciones. Para aplicarlas: vuelve a ejecutar con --aplicar.`); process.exit(0); }

// ---------- Aplicar ----------
const bk = await call('POST', '/api/admin/backup');
console.log('\nCopia de seguridad hecha:', bk.data.file ?? 'ok');
const people = ov.people || [];
const rename = new Set();
for (const a of plan) {
  if (a.t === 'crearPremio') {
    const id = (await call('POST', '/api/admin/categories', { name: a.p.nombre, description: a.p.texto || '' })).data.id;
    a.p._id = id; a.p._emp = [];
  } else if (a.t === 'editarPremio') {
    const body = { name: a.p.nombre, active: true }; if (a.p.texto !== undefined) body.description = a.p.texto;
    await call('PUT', '/api/admin/categories/' + a.p._c.id, body);
  } else if (a.t === 'ocultar') await call('PUT', '/api/admin/categories/' + a.c.id, { active: false });
  else if (a.t === 'quitarNom') await call('DELETE', '/api/admin/nominees/' + a.n.id);
  else if (a.t === 'editarNom') {
    await call('PUT', '/api/admin/nominees/' + a.n.id, { name: a.w.nombre, comment: a.w.comentario });
    if (a.antes) { const per = people.find((x) => key(x.name) === key(a.antes)); if (per) await call('PUT', '/api/admin/people/' + per.id, { name: a.w.nombre }); }
  } else if (a.t === 'crearNom') {
    const cid = a.p._c?.id ?? a.p._id;
    const per = people.find((x) => key(x.name) === key(a.w.nombre));
    const id = (await call('POST', `/api/admin/categories/${cid}/nominees`, { name: a.w.nombre, comment: a.w.comentario, ...(per ? { personId: per.id } : {}) })).data.id;
    if (per) await call('PUT', '/api/admin/nominees/' + id, { name: a.w.nombre, comment: a.w.comentario }); // la biblioteca pone su nombre: se deja el del documento
    a.p._emp[a.i] = { id };
  }
}
// orden de nominados, orden de premios
ov = await get();
for (const p of spec.premios) {
  const c = p.manual ? ov.categories.find((x) => x.id === p._c?.id) : ov.categories.find((x) => key(x.name) === key(p.nombre)); p._final = c;
  if (!c || p.manual || !(p.nominados || []).length) continue;
  const ids = [], rest = c.nominees.slice();
  for (const w of p.nominados) { const i = rest.findIndex((n) => n.name === w.nombre && (n.comment || '') === w.comentario); if (i >= 0) ids.push(rest.splice(i, 1)[0].id); }
  ids.push(...rest.map((n) => n.id));
  await call('POST', `/api/admin/categories/${c.id}/nominees/reorder`, { ids });
}
const orden = spec.premios.map((p) => p._final?.id).filter(Boolean);
orden.push(...ov.categories.map((c) => c.id).filter((id) => !orden.includes(id)));
await call('POST', '/api/admin/categories/reorder', { ids: orden });

// ---------- Comprobación final ----------
ov = await get();
const fallos = [];
spec.premios.forEach((p, i) => {
  if (p.manual) return; // se toca a mano
  const c = ov.categories.find((x) => x.name === p.nombre);
  if (!c) return fallos.push(`falta el premio «${p.nombre}»`);
  if (!c.active) fallos.push(`«${p.nombre}» está oculto`);
  if (p.texto !== undefined && c.description !== p.texto) fallos.push(`texto distinto en «${p.nombre}»`);
  if (ov.categories.indexOf(c) !== i) fallos.push(`orden: «${p.nombre}» está en el puesto ${ov.categories.indexOf(c) + 1} y debería ser el ${i + 1}`);
  const got = c.nominees.map((n) => `${n.name}|${n.comment || ''}`), want = (p.nominados || []).map((w) => `${w.nombre}|${w.comentario}`);
  if (JSON.stringify(got) !== JSON.stringify(want)) fallos.push(`nominados distintos en «${p.nombre}»:\n   servidor: ${got.join(' ; ')}\n   documento: ${want.join(' ; ')}`);
});
console.log(fallos.length ? '\nCOMPROBACIÓN: HAY DIFERENCIAS\n' + fallos.join('\n') : '\nCOMPROBACIÓN: el servidor coincide con el documento.');
const faltan = ov.voiceClips.lines.filter((l) => !l.ready);
console.log(`\nAudios que aún faltan en el servidor: ${faltan.length}`);
process.exit(fallos.length ? 2 : 0);
