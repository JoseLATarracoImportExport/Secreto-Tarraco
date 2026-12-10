// Crea en la gala (si aún no existen) los 3 premios nuevos, con el texto de intro/lista_premios_nuevos.txt (título en las líneas impares, texto en las pares).
// Sin nominados no entran en la votación (hacen falta 2). Lee la contraseña de ADMIN_PASSWORD. Uso: node intro/crear_premios_nuevos.mjs [url]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = (process.argv[2] || 'https://tarraco-awards.onrender.com').replace(/\/$/, '');
const pw = process.env.ADMIN_PASSWORD;
if (!pw) { console.error('Falta ADMIN_PASSWORD.'); process.exit(1); }
const lines = fs.readFileSync(fileURLToPath(new URL('./lista_premios_nuevos.txt', import.meta.url)), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => l.replace(/^\d+\.\s/, ''));
let cookie = '';
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie?.() || []; if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
if ((await call('POST', '/api/admin/login', { password: pw })).status !== 200) { console.error('Contraseña incorrecta o servidor no disponible.'); process.exit(1); }
const have = new Set((await call('GET', '/api/admin/overview')).data.categories.map((c) => c.name.toLowerCase()));
for (let i = 0; i < lines.length; i += 2) {
  const [name, description] = [lines[i], lines[i + 1]];
  if (have.has(name.toLowerCase())) { console.log('Ya existe:', name); continue; }
  const r = await call('POST', '/api/admin/categories', { name, description });
  console.log(r.status === 200 ? 'Creado:' : 'ERROR ' + r.status + ':', name);
}
