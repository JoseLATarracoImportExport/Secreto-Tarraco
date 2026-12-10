// Genera el cartel de la gala (A3 vertical) con el QR para entrar a votar.
// Uso:  node intro/cartel/generar.mjs [url]     (por defecto la web de la gala; es la misma a la que apunta el QR de /pantalla)
// Crea cartel.html y, con Edge o Chrome instalados, Cartel-Tarraco-Awards-A3.pdf (vectorial, para imprimir) y .png (vista previa).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import QRCode from 'qrcode';

const here = path.dirname(fileURLToPath(import.meta.url));
const URL_GALA = (process.argv[2] || 'https://tarraco-awards.onrender.com/').replace(/\/?$/, '/');
const SHOWN = URL_GALA.replace(/^https?:\/\//, '').replace(/\/$/, '');

// ---- QR: módulos en un solo <path> (nítido a cualquier tamaño). Nivel Q: sigue leyéndose con roces o arrugas del papel.
const qr = QRCode.create(URL_GALA, { errorCorrectionLevel: 'Q' });
const N = qr.modules.size, Q = 4; // 4 módulos de margen blanco, el mínimo que piden los lectores
let d = '';
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (qr.modules.get(y, x)) d += `M${x + Q} ${y + Q}h1v1h-1z`;
const qrSvg = `<svg viewBox="0 0 ${N + 2 * Q} ${N + 2 * Q}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#0c1b2a"/></svg>`;

// ---- Confeti (siempre igual: semilla fija)
let s = 20260; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
const COL = ['#7ed3dc', '#ffffff', '#008996', '#7ed3dc', '#ffffff', '#e9c46a'];
let conf = '';
for (let i = 0; i < 170; i++) {
  const x = rnd() * 1123, y = rnd() * 1587, c = COL[(rnd() * COL.length) | 0], o = (0.22 + rnd() * 0.48).toFixed(2);
  const w = 5 + rnd() * 11, h = 3 + rnd() * 7, r = (rnd() * 360) | 0;
  conf += rnd() < 0.3
    ? `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(2 + rnd() * 4).toFixed(1)}" fill="${c}" opacity="${o}"/>`
    : `<rect x="${x.toFixed(0)}" y="${y.toFixed(0)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${c}" opacity="${o}" transform="rotate(${r} ${x.toFixed(0)} ${y.toFixed(0)})"/>`;
}

const font = (f) => pathToFileURL(path.join(here, '..', '..', 'public', 'fonts', f)).href;
const logo = pathToFileURL(path.join(here, '..', '..', 'public', 'logo.jpg')).href;

const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Cartel Tarraco Awards</title>
<style>
@font-face{font-family:"Gill Sans Brand";font-weight:400;src:url(${font('GillSans-Regular.ttf')}) format("truetype"),local("Gill Sans")}
@font-face{font-family:"Gill Sans Brand";font-weight:300;src:url(${font('GillSans-Light.otf')}) format("opentype"),local("Gill Sans Light")}
@page{size:297mm 420mm;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1123px;height:1587px;background:#0b1a29}
body{font-family:"Gill Sans Brand","Gill Sans","Gill Sans MT",Calibri,sans-serif;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;overflow:hidden}
.poster{position:relative;width:1123px;height:1587px;overflow:hidden;
  background:radial-gradient(90% 55% at 50% 0%,#2e5a73 0%,#284559 28%,#13263a 62%,#0b1a29 100%)}
.glow{position:absolute;left:-10%;right:-10%;bottom:-18%;height:62%;background:radial-gradient(50% 50% at 50% 50%,rgba(0,137,150,.5),rgba(0,137,150,0) 70%)}
svg.fx{position:absolute;inset:0;width:1123px;height:1587px}
.in{position:relative;height:100%;display:flex;flex-direction:column;align-items:center;padding:46px 70px 0}
.in>*{flex:none}
.brand{display:flex;align-items:center;gap:20px}
.brand i{width:78px;height:78px;border-radius:50%;overflow:hidden;box-shadow:0 0 0 3px rgba(255,255,255,.85),0 0 36px rgba(126,211,220,.6);flex:none}
.brand img{width:100%;height:100%;object-fit:cover;transform:scale(1.13)}
.brand span{font-size:23px;letter-spacing:.42em;text-transform:uppercase;color:#c3d3dc;font-weight:400;padding-left:.42em}
.trophy{width:84px;height:84px;margin-top:18px;color:#7ed3dc;filter:drop-shadow(0 0 14px rgba(126,211,220,.9))}
h1{font-weight:300;text-align:center;text-transform:uppercase;line-height:.92;font-size:172px;letter-spacing:.015em;margin-top:2px;
  background:linear-gradient(180deg,#fff 0%,#fff 46%,#bfeaf0 100%);-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;padding-bottom:.1em}
h1 b{display:block;font-weight:300;letter-spacing:.05em}
.tag{font-size:40px;font-weight:300;color:#d9e8ee;text-align:center;margin-top:4px;letter-spacing:.01em}
.tag b{font-weight:400;color:#fff}
.scan{margin-top:20px;position:relative;padding:28px}
.scan .plate{width:470px;height:470px;border-radius:30px;background:#fff;padding:18px;box-shadow:0 0 0 6px rgba(126,211,220,.95),0 0 70px 14px rgba(0,137,150,.8),0 30px 60px rgba(0,0,0,.5)}
.scan .plate svg{display:block;width:100%;height:100%;border-radius:12px}
.scan u{position:absolute;width:62px;height:62px;border:0 solid #7ed3dc;filter:drop-shadow(0 0 8px rgba(126,211,220,.9))}
.scan u:nth-of-type(1){left:0;top:0;border-width:7px 0 0 7px;border-top-left-radius:22px}
.scan u:nth-of-type(2){right:0;top:0;border-width:7px 7px 0 0;border-top-right-radius:22px}
.scan u:nth-of-type(3){left:0;bottom:0;border-width:0 0 7px 7px;border-bottom-left-radius:22px}
.scan u:nth-of-type(4){right:0;bottom:0;border-width:0 7px 7px 0;border-bottom-right-radius:22px}
.cta{margin-top:-4px;font-size:46px;font-weight:400;letter-spacing:.2em;text-transform:uppercase;padding:14px 46px 14px 52px;border-radius:99px;
  background:linear-gradient(135deg,#00a3b3,#008996 55%,#0a6b78);box-shadow:0 12px 34px rgba(0,137,150,.65);text-align:center}
.steps{display:flex;gap:26px;margin-top:26px;width:100%}
.steps div{flex:1;display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px;font-size:25px;line-height:1.22;color:#e3eef2;font-weight:300}
.steps em{font-style:normal;width:52px;height:52px;border-radius:50%;display:grid;place-items:center;font-size:30px;font-weight:400;color:#0c1b2a;background:linear-gradient(160deg,#fff,#aee3ea);box-shadow:0 0 22px rgba(126,211,220,.7)}
.url{margin-top:22px;font-size:28px;letter-spacing:.04em;color:#c3d3dc;font-weight:300}
.url b{font-weight:400;color:#fff;border-bottom:2px solid #7ed3dc;padding-bottom:2px}
.foot{margin-top:auto;padding-bottom:30px;padding-top:12px;font-size:19px;letter-spacing:.36em;text-transform:uppercase;color:#9fb8c4;font-weight:300}
</style></head><body>
<div class="poster">
  <div class="glow"></div>
  <svg class="fx" viewBox="0 0 1123 1587" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <linearGradient id="b1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bfeaf0" stop-opacity=".34"/><stop offset="1" stop-color="#bfeaf0" stop-opacity="0"/></linearGradient>
      <radialGradient id="vg" cx="50%" cy="46%" r="75%"><stop offset="62%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#000" stop-opacity=".55"/></radialGradient>
    </defs>
    <polygon points="120,-30 190,-30 760,1250 -60,1250" fill="url(#b1)"/>
    <polygon points="933,-30 1003,-30 1190,1250 370,1250" fill="url(#b1)"/>
    <polygon points="500,-30 623,-30 1010,980 110,980" fill="url(#b1)" opacity=".7"/>
    ${conf}
    <rect width="1123" height="1587" fill="url(#vg)"/>
  </svg>
  <div class="in">
    <div class="brand"><i><img src="${logo}" alt=""></i><span>Tarraco Import Export</span></div>
    <svg class="trophy" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M36 14h48v30c0 17-11 30-24 30S36 61 36 44z"/><path d="M36 22H20c0 18 7 29 20 32M84 22h16c0 18-7 29-20 32"/><path d="M54 74h12v16H54zM40 90h40l5 16H35z"/></svg>
    <h1>Tarraco<b>Awards</b></h1>
    <p class="tag"><b>Tú decides</b> quién se lleva el premio</p>
    <div class="scan"><u></u><u></u><u></u><u></u><div class="plate">${qrSvg}</div></div>
    <div class="cta">Escanea y vota</div>
    <div class="steps">
      <div><em>1</em>Apunta la cámara de tu móvil al QR</div>
      <div><em>2</em>Elige a tu favorito en cada premio</div>
      <div><em>3</em>Mira la pantalla: ¡llegan los ganadores!</div>
    </div>
    <p class="url">¿No te lee el QR? Entra en <b>${SHOWN}</b></p>
    <p class="foot">Gala de premios · Tarraco Import Export</p>
  </div>
</div>
</body></html>`;

const htmlPath = path.join(here, 'cartel.html');
fs.writeFileSync(htmlPath, html);
console.log('HTML:', htmlPath, '| QR →', URL_GALA, `(${N}x${N} módulos)`);

const browsers = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe']
  .filter((p) => fs.existsSync(p));
if (!browsers.length) { console.log('No encuentro Edge ni Chrome: abre cartel.html y usa Imprimir → Guardar como PDF (A3, sin márgenes).'); process.exit(0); }
const b = browsers[0], src = pathToFileURL(htmlPath).href, prof = path.join(here, '.perfil-temporal');
const base = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${prof}`, '--virtual-time-budget=6000'];
const pdf = path.join(here, 'Cartel-Tarraco-Awards-A3.pdf'), png = path.join(here, 'Cartel-Tarraco-Awards-A3.png');
execFileSync(b, [...base, '--no-pdf-header-footer', `--print-to-pdf=${pdf}`, src], { stdio: 'ignore' });
execFileSync(b, [...base, '--window-size=1123,1587', '--force-device-scale-factor=2', `--screenshot=${png}`, src], { stdio: 'ignore' });
// Versión A4 (la misma maqueta al 70,71 %: 297x420 -> 210x297 mm) para impresoras normales
const a4Path = path.join(here, 'cartel-A4.html');
fs.writeFileSync(a4Path, html.replace('@page{size:297mm 420mm;margin:0}', '@page{size:210mm 297mm;margin:0}').replace('html,body{width:1123px;height:1587px;', 'html,body{width:794px;height:1122px;').replace('.poster{position:relative;', '.poster{zoom:.7071;position:relative;'));
const pdfA4 = path.join(here, 'Cartel-Tarraco-Awards-A4.pdf');
execFileSync(b, [...base, '--no-pdf-header-footer', `--print-to-pdf=${pdfA4}`, pathToFileURL(a4Path).href], { stdio: 'ignore' });
fs.rmSync(prof, { recursive: true, force: true });
console.log('PDF A4:', pdfA4, fs.statSync(pdfA4).size, 'bytes');
console.log('PDF:', pdf, fs.statSync(pdf).size, 'bytes\nPNG:', png, fs.statSync(png).size, 'bytes');
