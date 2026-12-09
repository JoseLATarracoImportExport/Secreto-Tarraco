// Sube a la gala las grabaciones del locutor (mp3) de una carpeta.
// Cada archivo se llama con el número de su frase (02.mp3, 33.mp3…), el mismo que tiene en el admin ("Descargar lista de frases" / "Solo las que faltan").
// El número se traduce a texto con la lista del propio servidor, así que siempre coincide con el admin.
// Uso (PowerShell):   $env:ADMIN_PASSWORD='tu-contraseña'; node intro/subir_locutor.mjs "C:\ruta\carpeta" [https://tarraco-awards.onrender.com]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Opciones: --prueba (solo enseña a qué frase iría cada archivo, sin subir nada) y --lista <archivo> (numera con ese archivo "NN. texto" en vez de con el servidor).
const args = process.argv.slice(2);
const PRUEBA = args.includes('--prueba'); if (PRUEBA) args.splice(args.indexOf('--prueba'), 1);
const li = args.indexOf('--lista'); const listaFile = li >= 0 ? args.splice(li, 2)[1] : null;
const [dir, urlArg] = args;
const pw = process.env.ADMIN_PASSWORD;
if (!dir || !pw) { console.error('Uso: $env:ADMIN_PASSWORD=\'…\'; node intro/subir_locutor.mjs "<carpeta>" [url]'); process.exit(1); }
const BASE = (urlArg || 'https://tarraco-awards.onrender.com').replace(/\/$/, '');
const here = path.dirname(fileURLToPath(import.meta.url));

let cookie = '';
const call = async (method, url, body, raw) => {
  const r = await fetch(BASE + url, { method, headers: { ...(raw ? {} : { 'content-type': 'application/json' }), cookie }, body: raw ? raw : body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie?.() || []; if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, data: await r.json().catch(() => ({})) };
};

const login = await call('POST', '/api/admin/login', { password: pw });
if (login.status !== 200) { console.error('Contraseña incorrecta o servidor no disponible (' + login.status + ').'); process.exit(1); }
const ov = await call('GET', '/api/admin/overview');
const server = new Map(ov.data.voiceClips.lines.map((l) => [l.text, l.ready]));
const frases = listaFile // número -> texto: de un archivo "NN. texto" o, por defecto, de la lista del servidor (igual que en el admin)
  ? new Map(fs.readFileSync(listaFile, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { const m = l.match(/^(\d+)\.\s(.*)$/); return [Number(m[1]), m[2]]; }))
  : new Map(ov.data.voiceClips.lines.map((l, i) => [i + 1, l.text]));

// Solo archivos sueltos de ESA carpeta: no entra en subcarpetas (que pueden tener otros mp3 con números repetidos).
const files = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && /^\d+.*\.mp3$/i.test(d.name)).map((d) => d.name).sort((a, b) => parseInt(a) - parseInt(b));
console.log(`Carpeta ${dir}: ${files.length} archivos .mp3 sueltos (las subcarpetas no se tocan).`);
if (!files.length) { console.error('No hay archivos NN.mp3 en ' + dir); process.exit(1); }
let ok = 0; const bad = [];
for (const f of files) {
  const text = frases.get(parseInt(f, 10));
  if (!text) { bad.push(f + ': ese número no existe en la lista del servidor (hay ' + frases.size + ' frases)'); continue; }
  if (!server.has(text)) { bad.push(f + ': el servidor no tiene esa frase (¿cambiaste el premio o el nombre?) → ' + text.slice(0, 50)); continue; }
  if (PRUEBA) { console.log('[prueba] ' + f + '  ->  ' + text.slice(0, 70)); continue; }
  const r = await call('POST', '/api/admin/voice/clip?t=' + encodeURIComponent(text), null, fs.readFileSync(path.join(dir, f)));
  if (r.status === 200) { ok++; console.log('OK  ' + f + '  ' + text.slice(0, 60)); } else bad.push(f + ': ' + (r.data.error || r.status));
}
const after = (await call('GET', '/api/admin/overview')).data.voiceClips;
console.log(`\n${ok} subidas, ${bad.length} con problema. Ahora el servidor tiene ${after.ready} de ${after.need} frases con audio.`);
if (bad.length) console.log('Problemas:\n - ' + bad.join('\n - '));
const falta = after.lines.filter((l) => !l.ready).map((l) => l.text);
if (falta.length) console.log('\nTodavía sin audio (' + falta.length + '):\n - ' + falta.map((t) => t.slice(0, 70)).join('\n - '));
