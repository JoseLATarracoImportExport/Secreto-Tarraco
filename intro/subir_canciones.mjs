// Sube las canciones de los premios al servidor con su «golpe» (segundo donde rompe). Archivos «01-Nombre.mp3» (01 = premio nº 1 de la gala) y un golpes.txt con líneas «01-Nombre.mp3  golpe 17».
// Sin --aplicar solo ENSEÑA lo que haría. Con --aplicar sube (reemplaza la canción que ya tenga cada premio).
// Uso: ADMIN_PASSWORD=… node intro/subir_canciones.mjs <carpeta> [url] [--aplicar] [--dura=30] [--vol=100]
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const APLICAR = args.includes('--aplicar');
const opt = (k, d) => Number((args.find((a) => a.startsWith('--' + k + '=')) || '').split('=')[1] ?? d);
const DURA = opt('dura', 30), VOL = opt('vol', 100);
const dir = args.find((a) => !a.startsWith('--') && !/^https?:/.test(a));
const BASE = (args.find((a) => /^https?:/.test(a)) || 'https://tarraco-awards.onrender.com').replace(/\/$/, '');
const pw = process.env.ADMIN_PASSWORD;
if (!dir || !fs.existsSync(dir)) { console.error('Falta la carpeta con las canciones.'); process.exit(1); }
if (!pw) { console.error('Falta ADMIN_PASSWORD.'); process.exit(1); }
const golpes = new Map();
const gf = path.join(dir, 'golpes.txt');
if (fs.existsSync(gf)) for (const l of fs.readFileSync(gf, 'utf8').split(/\r?\n/)) { const m = /^\s*(\d+)\s*[-_.].*?golpe\s+([\d.,]+)/i.exec(l); if (m) golpes.set(Number(m[1]), Number(m[2].replace(',', '.'))); }
const files = fs.readdirSync(dir).map((f) => ({ f, m: /^\s*(\d+)\s*[-_.\s]+\s*(.+?)\.mp3$/i.exec(f) })).filter((x) => x.m).map((x) => ({ f: x.f, n: Number(x.m[1]), name: x.m[2].trim() })).sort((a, b) => a.n - b.n);
let cookie = '';
const call = async (method, url, body, raw, intento = 1) => {
  const h = { origin: BASE, cookie };
  if (raw) h['content-type'] = 'audio/mpeg'; else if (body) h['content-type'] = 'application/json';
  let r;
  try { r = await fetch(BASE + url, { method, headers: h, body: raw || (body ? JSON.stringify(body) : undefined) }); } catch (e) { r = { status: 599, headers: new Headers(), json: async () => ({}) }; }
  if ([502, 503, 504, 599].includes(r.status) && intento < 6) { // Render reinicia el servicio al desplegar: se espera y se reintenta
    console.log(`  … el servidor no responde (${r.status}), reintento ${intento}/5 en 10 s`);
    await new Promise((ok) => setTimeout(ok, 10000));
    if (url !== '/api/admin/login') { const l = await call('POST', '/api/admin/login', { password: pw }); if (l.status !== 200) throw new Error('No se pudo volver a entrar.'); }
    return call(method, url, body, raw, intento + 1);
  }
  const sc = r.headers.getSetCookie?.() || []; if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  const data = await r.json().catch(() => ({}));
  if (r.status >= 400 && url !== '/api/admin/login') throw new Error(`${method} ${url.split('?')[0]} -> ${r.status} ${data.error || ''}`);
  return { status: r.status, data };
};
if ((await call('POST', '/api/admin/login', { password: pw })).status !== 200) { console.error('Contraseña incorrecta o servidor no disponible.'); process.exit(1); }
const ov = (await call('GET', '/api/admin/overview')).data;
if (ov.categories.length && !('hasSong' in ov.categories[0])) { console.error('El servidor aún tiene la versión antigua (sin canciones): espera a que Render termine de desplegar y vuelve a ejecutar.'); process.exit(1); }
const orden = ov.categories.filter((c) => c.active && c.nominees.length >= 2); // el orden de la gala: premios visibles con ≥2 nominados
console.log(`=== ${APLICAR ? 'SUBIENDO' : 'SIMULACRO (no cambia nada)'} en ${BASE} · dura ${DURA || 'entera'} s · volumen ${VOL} % ===\n`);
const plan = [];
for (const x of files) {
  const c = orden[x.n - 1], mb = (fs.statSync(path.join(dir, x.f)).size / 1048576).toFixed(1);
  if (!c) { console.log(`✗ ${x.f}: no existe el premio nº ${x.n}`); continue; }
  if (!golpes.has(x.n)) console.log(`! ${x.f}: sin «golpe» en golpes.txt (se pone 0)`);
  if (mb > 14) { console.log(`✗ ${x.f}: pesa ${mb} MB (máx. 14)`); continue; }
  const hit = golpes.get(x.n) ?? 0;
  plan.push({ ...x, c, hit });
  console.log(`  ${String(x.n).padStart(2)} «${c.name}» ← ${x.name} (${mb} MB) · golpe en el seg. ${hit}${c.hasSong ? (c.songName === x.name ? ' · ya subida (solo se reajusta)' : ` · reemplaza «${c.songName || 'la que había'}»`) : ''}`);
}
for (const c of orden.slice(files.length ? 0 : 0)) if (!files.some((x) => orden[x.n - 1] === c)) console.log(`· sin canción: premio ${orden.indexOf(c) + 1} «${c.name}»`);
if (!plan.length) { console.log('\nNada que subir.'); process.exit(0); }
if (!APLICAR) { console.log(`\n${plan.length} canciones. Para subirlas: vuelve a ejecutar con --aplicar.`); process.exit(0); }
for (const p of plan) {
  const ya = p.c.hasSong && p.c.songName === p.name; // ya subida con ese nombre (p. ej. tras un corte): solo se reajusta
  if (!ya) await call('POST', `/api/admin/categories/${p.c.id}/song?name=${encodeURIComponent(p.name)}`, undefined, fs.readFileSync(path.join(dir, p.f)));
  await call('POST', `/api/admin/categories/${p.c.id}/song/config`, { hit: p.hit, max: DURA, vol: VOL });
  console.log(`✔ ${p.n} ${p.name}${ya ? ' (ya estaba subida, ajustes puestos)' : ''}`);
}
console.log(`\nListo: ${plan.length} canciones subidas.`);
