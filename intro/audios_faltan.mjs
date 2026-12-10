// Solo LEE: lista las frases que el servidor necesita y aún no tienen audio (premios activos), numeradas, y las guarda en temp_files_IA/audios_faltan.txt.
// Uso: ADMIN_PASSWORD=… node intro/audios_faltan.mjs [url]
import fs from 'node:fs';
const BASE = (process.argv[2] || 'https://tarraco-awards.onrender.com').replace(/\/$/, '');
const pw = process.env.ADMIN_PASSWORD;
if (!pw) { console.error('Falta ADMIN_PASSWORD.'); process.exit(1); }
const r = await fetch(BASE + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
if (r.status !== 200) { console.error('Contraseña incorrecta o servidor no disponible (' + r.status + ').'); process.exit(1); }
const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const ov = await (await fetch(BASE + '/api/admin/overview', { headers: { cookie } })).json();
const falta = ov.voiceClips.lines.filter((l) => !l.ready).map((l) => l.text);
const txt = falta.map((t, i) => String(i + 1).padStart(2, '0') + '. ' + t).join('\n');
fs.mkdirSync('temp_files_IA', { recursive: true }); fs.writeFileSync('temp_files_IA/audios_faltan.txt', txt + '\n');
console.log(falta.length ? `Faltan ${falta.length} audios:\n\n${txt}` : 'No falta ningún audio: todas las frases tienen voz.');
