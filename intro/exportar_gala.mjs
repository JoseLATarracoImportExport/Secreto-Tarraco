// Guarda en temp_files_IA/gala_produccion.json cómo está la gala en el servidor (premios, nominados con su comentario, si tienen foto y si su audio existe).
// Solo LEE: no cambia nada. Contraseña en ADMIN_PASSWORD. Uso: node intro/exportar_gala.mjs [https://tarraco-awards.onrender.com]
import fs from 'node:fs';
const BASE = (process.argv[2] || 'https://tarraco-awards.onrender.com').replace(/\/$/, '');
const pw = process.env.ADMIN_PASSWORD;
if (!pw) { console.error('Falta ADMIN_PASSWORD.'); process.exit(1); }
const r = await fetch(BASE + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
if (r.status !== 200) { console.error('Contraseña incorrecta o servidor no disponible (' + r.status + ').'); process.exit(1); }
const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const ov = await (await fetch(BASE + '/api/admin/overview', { headers: { cookie } })).json();
const ready = new Map((ov.voiceClips?.lines || []).map((l) => [l.text, l.ready]));
const out = {
  exportado: new Date().toISOString(),
  premios: ov.categories.map((c, i) => ({
    n: i + 1, nombre: c.name, texto: c.description, activo: c.active, jugado: c.played,
    audioNombre: ready.get(c.name) ?? null, audioTexto: ready.get(c.description) ?? null,
    nominados: c.nominees.map((n) => ({ nombre: n.name, comentario: n.comment || '', foto: !!n.photo })),
  })),
  personas: ov.people.map((p) => ({ nombre: p.name, foto: !!p.photo })),
};
fs.mkdirSync('temp_files_IA', { recursive: true });
fs.writeFileSync('temp_files_IA/gala_produccion.json', JSON.stringify(out, null, 1));
console.log(`Guardado temp_files_IA/gala_produccion.json: ${out.premios.length} premios, ${out.premios.reduce((s, c) => s + c.nominados.length, 0)} nominados, ${out.personas.length} personas.`);
