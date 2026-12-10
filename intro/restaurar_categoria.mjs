// Deja UN premio (nombre, texto, visible y nominados con su comentario y orden) como estaba en una copia de seguridad. No toca nada más.
// Sin --aplicar solo enseña lo que haría. Con --aplicar hace antes otra copia. No quita nominados con votos.
// Uso: ADMIN_PASSWORD=… node intro/restaurar_categoria.mjs <nº de copia> "<premio>" [url] [--aplicar]
import process from 'node:process';
const args = process.argv.slice(2), APLICAR = args.includes('--aplicar');
const [bkId, premio, urlArg] = args.filter((a) => a !== '--aplicar');
const BASE = (urlArg || 'https://tarraco-awards.onrender.com').replace(/\/$/, '');
const pw = process.env.ADMIN_PASSWORD;
if (!bkId || !premio || !pw) { console.error('Uso: ADMIN_PASSWORD=… node intro/restaurar_categoria.mjs <copia> "<premio>" [url] [--aplicar]'); process.exit(1); }
const key = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
let cookie = '';
const call = async (m, u, b) => {
  const r = await fetch(BASE + u, { method: m, headers: { 'content-type': 'application/json', origin: BASE, cookie }, body: b ? JSON.stringify(b) : undefined });
  const sc = r.headers.getSetCookie?.() || []; if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  const data = await r.json().catch(() => ({}));
  if (r.status >= 400 && u !== '/api/admin/login') throw new Error(`${m} ${u} -> ${r.status} ${data.error || ''}`);
  return { status: r.status, data };
};
if ((await call('POST', '/api/admin/login', { password: pw })).status !== 200) { console.error('Contraseña incorrecta o servidor no disponible.'); process.exit(1); }
const bk = (await call('GET', '/api/admin/backups/' + Number(bkId))).data;
if (!bk.categories) { console.error('El servidor aún no tiene la versión nueva (espera al despliegue de Render) o la copia no existe.'); process.exit(1); }
const old = bk.categories.find((c) => key(c.name) === key(premio)) || bk.categories.find((c) => key(c.name).includes(key(premio)));
if (!old) { console.error(`No hay ningún premio «${premio}» en la copia ${bkId}: ` + bk.categories.map((c) => c.name).join(' | ')); process.exit(1); }
const want = bk.nominees.filter((n) => n.category_id === old.id).sort((a, b) => a.position - b.position);
let ov = (await call('GET', '/api/admin/overview')).data;
const cur = ov.categories.find((c) => c.id === old.id);
if (!cur) { console.error('Ese premio ya no existe en el servidor.'); process.exit(1); }

const plan = [], log = [];
if (cur.name !== old.name || cur.description !== old.description || cur.active !== !!old.active) {
  log.push(`~ premio: «${cur.name}» / ${cur.active ? 'visible' : 'oculto'} → «${old.name}» / ${old.active ? 'visible' : 'oculto'}${cur.description !== old.description ? ' (y su texto)' : ''}`);
  plan.push({ t: 'cat' });
}
const libres = cur.nominees.slice(), pares = [];
for (const w of want) {
  let i = libres.findIndex((n) => n.id === w.id);
  if (i < 0) i = libres.findIndex((n) => n.name === w.name && (n.comment || '') === (w.comment || ''));
  const n = i >= 0 ? libres.splice(i, 1)[0] : null; pares.push([w, n]);
  if (!n) { log.push(`+ vuelve «${w.name}»${w.comment ? ' — ' + w.comment : ''}`); plan.push({ t: 'crear', w }); }
  else if (n.name !== w.name || (n.comment || '') !== (w.comment || '')) { log.push(`~ «${n.name}${n.comment ? ', ' + n.comment : ''}» → «${w.name}${w.comment ? ', ' + w.comment : ''}»`); plan.push({ t: 'edit', n, w }); }
}
const avisos = [];
for (const n of libres) {
  if ((n.real || 0) > 0 || (n.bonus || 0) !== 0) { avisos.push(`NO se quita «${n.name}»: tiene votos.`); continue; }
  log.push(`- se quita «${n.name}${n.comment ? ', ' + n.comment : ''}»`); plan.push({ t: 'quitar', n });
}
console.log(`\n=== ${APLICAR ? 'APLICANDO' : 'SIMULACRO (no cambia nada)'}: «${old.name}» como en la copia ${bkId} ===\n`);
console.log(log.length ? log.join('\n') : 'Ya está igual que en la copia: nada que cambiar.');
if (avisos.length) console.log('\nAVISOS:\n' + avisos.join('\n'));
if (!APLICAR) { console.log(`\n${plan.length} acciones. Para aplicarlas: vuelve a ejecutar con --aplicar.`); process.exit(0); }

plan.sort((a, b) => (b.t === 'quitar') - (a.t === 'quitar')); // primero se quita (tope de 4 nominados)
console.log('\nCopia de seguridad hecha:', (await call('POST', '/api/admin/backup')).data.file);
for (const a of plan) {
  if (a.t === 'cat') await call('PUT', '/api/admin/categories/' + cur.id, { name: old.name, description: old.description, active: !!old.active });
  else if (a.t === 'quitar') await call('DELETE', '/api/admin/nominees/' + a.n.id);
  else if (a.t === 'edit') await call('PUT', '/api/admin/nominees/' + a.n.id, { name: a.w.name, comment: a.w.comment || '' });
  else if (a.t === 'crear') {
    const per = (ov.people || []).find((x) => key(x.name) === key(a.w.name));
    const id = (await call('POST', `/api/admin/categories/${cur.id}/nominees`, { name: a.w.name, comment: a.w.comment || '', ...(per ? { personId: per.id } : {}) })).data.id;
    await call('PUT', '/api/admin/nominees/' + id, { name: a.w.name, comment: a.w.comment || '' }); // la biblioteca pone su nombre: se deja el original
  }
}
ov = (await call('GET', '/api/admin/overview')).data;
const now = ov.categories.find((c) => c.id === cur.id);
const ids = [], rest = now.nominees.slice();
for (const w of want) { const i = rest.findIndex((n) => n.name === w.name && (n.comment || '') === (w.comment || '')); if (i >= 0) ids.push(rest.splice(i, 1)[0].id); }
ids.push(...rest.map((n) => n.id));
if (ids.length) await call('POST', `/api/admin/categories/${cur.id}/nominees/reorder`, { ids });
ov = (await call('GET', '/api/admin/overview')).data;
const fin = ov.categories.find((c) => c.id === cur.id);
const got = fin.nominees.map((n) => `${n.name}|${n.comment || ''}`).join(' ; '), exp = want.map((n) => `${n.name}|${n.comment || ''}`).join(' ; ');
console.log(got === exp && fin.name === old.name && fin.description === old.description ? '\nCOMPROBACIÓN: el premio está igual que en la copia.' : `\nCOMPROBACIÓN: HAY DIFERENCIAS\n servidor: ${got}\n copia: ${exp}`);
