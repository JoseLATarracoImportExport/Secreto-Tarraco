// Marca el ganador previsto de ciertos premios: gana pase lo que pase en las urnas (la pantalla y los móviles no lo saben).
// Sin --aplicar solo ENSEÑA lo que haría. Con --aplicar lo marca (hace antes una copia de seguridad).
// Edita GANADORES si cambia el reparto. Quitar todos: --quitar. Uso: ADMIN_PASSWORD=… node intro/fijar_ganadores.mjs [url] [--aplicar] [--quitar]
const GANADORES = [ // [nº de premio en el orden de la gala, nombre del premio (por si cambió de sitio), ganador]
  [1, 'Daddy Yankee', 'Tomas'],
  [6, 'Sobradez', 'Jordi'],
  [7, 'Madridismo', 'Viresh'],
  [10, 'Reloj', 'Amine'],
  [14, 'Hyde', 'Imma'],
  [16, 'Una y nos vamos', 'David'],
];
const args = process.argv.slice(2);
const APLICAR = args.includes('--aplicar'), QUITAR = args.includes('--quitar');
const BASE = (args.find((a) => /^https?:/.test(a)) || 'https://tarraco-awards.onrender.com').replace(/\/$/, '');
const pw = process.env.ADMIN_PASSWORD;
if (!pw) { console.error('Falta ADMIN_PASSWORD.'); process.exit(1); }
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
const ov = (await call('GET', '/api/admin/overview')).data;
if (ov.categories.some((c) => c.nominees.length) && !ov.categories.some((c) => c.nominees.some((n) => 'fixed' in n))) { console.error('El servidor aún tiene la versión antigua (sin ganador fijo): espera a que Render termine de desplegar y vuelve a ejecutar.'); process.exit(1); }
const orden = ov.categories.filter((c) => c.active && c.nominees.length >= 2); // el orden de la gala: premios visibles con ≥2 nominados
const acciones = [];
if (QUITAR) {
  for (const c of ov.categories) for (const n of c.nominees) if (n.fixed) acciones.push({ id: n.id, fixed: false, txt: `quitar ganador fijo: «${n.name}» en «${c.name}»` });
} else {
  for (const [num, clave, nombre] of GANADORES) {
    const c = orden.find((x) => key(x.name).includes(key(clave))) || orden[num - 1];
    if (!c) { console.log(`✗ premio ${num} (${clave}): no encontrado`); continue; }
    const n = c.nominees.find((x) => key(x.name) === key(nombre)) || c.nominees.find((x) => key(x.name).startsWith(key(nombre)));
    if (!n) { console.log(`✗ premio ${num} «${c.name}»: no hay nominado «${nombre}» (hay: ${c.nominees.map((x) => x.name).join(', ')})`); continue; }
    if (n.fixed) { console.log(`= premio ${num} «${c.name}»: «${n.name}» ya es el ganador fijo`); continue; }
    acciones.push({ id: n.id, fixed: true, txt: `premio ${num} «${c.name}»: ganará «${n.name}»` });
  }
}
console.log(`=== ${APLICAR ? 'APLICANDO' : 'SIMULACRO (no cambia nada)'} en ${BASE} ===\n`);
acciones.forEach((a) => console.log('  ' + a.txt));
if (!acciones.length) { console.log('Nada que cambiar.'); process.exit(0); }
if (!APLICAR) { console.log(`\n${acciones.length} cambios. Para aplicarlos: vuelve a ejecutar con --aplicar.`); process.exit(0); }
console.log('\nCopia de seguridad:', (await call('POST', '/api/admin/backup', {})).data.file);
for (const a of acciones) await call('POST', `/api/admin/nominees/${a.id}/fixed`, { fixed: a.fixed });
const ov2 = (await call('GET', '/api/admin/overview')).data;
console.log('\nGanadores fijos ahora:');
for (const c of ov2.categories) for (const n of c.nominees) if (n.fixed) console.log(`  ${c.name}: ${n.name}`);
