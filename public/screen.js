(() => {
  'use strict';
  const app = document.getElementById('app');
  // Los controles del sistema (pantalla de bloqueo, centro de control, auriculares) no deben poder mover ni parar el audio: el locutor y la intro van al ritmo de la gala
  if ('mediaSession' in navigator) for (const a of ['seekto', 'seekbackward', 'seekforward', 'previoustrack', 'nexttrack', 'play', 'pause', 'stop']) { try { navigator.mediaSession.setActionHandler(a, () => {}); } catch {} }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, a, b) => (n === 1 ? a : b);
  const st = (i) => `style="--i:${i}"`;
  const initials = (n) => n.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '·';
  const avatar = (n) => (n.photo ? `<img src="${esc(n.photo)}" alt="">` : `<span class="ini">${esc(initials(n.name))}</span>`);

  let booted = false; // false hasta pintar la primera pantalla real: tras un F5 el resultado ya revelado sale quieto, sin repetir la animación ni la música
  let S = null, lastHtml = '', lastSig = '', lastKind = '', offset = 0, ok = true, lastPresent = null, lastSec = null;
  const prevW = {}, prevV = {}, fired = new Set(), timerTotal = {};

  const TROPHY = `<span class="trophy-wrap"><svg class="trophy" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path pathLength="1" d="M36 14h48v30c0 17-11 30-24 30S36 61 36 44z"/><path pathLength="1" d="M36 22H20c0 18 7 29 20 32M84 22h16c0 18-7 29-20 32"/><path pathLength="1" d="M54 74h12v16H54zM40 90h40l5 16H35z"/></svg></span>`;
  const LOCK = `<span class="trophy-wrap"><svg class="trophy" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path pathLength="1" d="M30 54h60v46H30z"/><path pathLength="1" d="M42 54V40a18 18 0 0136 0v14"/><path pathLength="1" d="M60 70v12"/></svg></span>`;
  const CROWN = `<svg viewBox="0 0 64 40" width="44" height="28" fill="currentColor"><path d="M4 10l14 12L32 4l14 18 14-12-6 28H10z"/></svg>`;
  const EMBLEM = `<div class="emblem"><span class="ring"></span><img src="/logo-sm.jpg" alt="Tarraco Import Export" width="118" height="121"></div>`;
  const DOTS = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>';

  async function refresh() {
    try {
      const r = await fetch('/api/screen', { cache: 'no-store' });
      if (!r.ok) throw new Error();
      S = await r.json();
      offset = S.now - Date.now();
      if (S.build) { if (build === null) build = S.build; else if (S.build !== build && introState !== 'playing' && ['off', 'lobby', 'final'].includes(S.phase)) return location.reload(); } // solo recarga en el lobby: a mitad de la gala una recarga repetiría al nominado y dejaría el sonido bloqueado hasta el siguiente clic
      checkTest();
      checkIntro();
      soundHint();
      preloadSongs();
      if (S.phase === 'lobby' && lastPresent !== null && S.present > lastPresent) joinSfx();
      lastPresent = S.present;
      ok = true;
    } catch { ok = false; }
    render();
  }

  const welcomeView = () => `<div class="sc welcome"><div class="stag" ${st(0)}>${EMBLEM}</div>
    <p class="presents stag" ${st(1)}>Tarraco Import Export</p>
    <h1 class="metal stag" ${st(2)}>TARRACO<br>AWARDS</h1>
    <div class="stag" ${st(3)}>${TROPHY}</div>
    <p class="lead stag" ${st(5)}>¡Que empiece el espectáculo!</p></div>`;

  const lobbyView = () => `<div class="sc lobby">
    <div class="left"><div class="stag" ${st(0)}>${EMBLEM}</div>
      <h1 class="metal stag" ${st(1)}>TARRACO<br>AWARDS</h1>
      <p class="lead stag" ${st(2)}>Escanea el QR con tu móvil para entrar</p>
      <p class="url stag" ${st(3)}>${esc(S.joinUrl.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</p></div>
    <div class="right"><div class="qrbox stag" ${st(2)}><img src="/api/qr.svg" alt="Código QR para entrar"></div>
      <div class="count stag" ${st(3)} data-v="${S.present}" role="status">${prevV.present ?? 0}</div>
      <p class="count-l stag" ${st(4)}>${plural(S.present, 'persona conectada', 'personas conectadas')}</p></div></div>`;

  // El texto del premio aparece palabra a palabra al ritmo del locutor (solo con la voz activa). ty = qué premio, cuántas palabras llevan y si ya acabó.
  let ty = { key: '', n: 0, done: false };
  const tyOn = (cat) => vcfg().on && !(ty.key === 'c' + cat.id && ty.done);
  const descHtml = (cat) => {
    if (!tyOn(cat)) return esc(cat.description);
    const shown = ty.key === 'c' + cat.id ? ty.n : 0;
    return cat.description.split(/\s+/).filter(Boolean).map((w, i) => `<span class="w${i < shown ? ' on' : ''}">${esc(w)}</span>`).join(' ');
  };
  function finishTy(key) {
    if (ty.key !== key || ty.done) return;
    ty.done = true; app.querySelectorAll('.pdesc.ty .w').forEach((w) => w.classList.add('on'));
  }
  function typeIn(a) { // a = el audio del texto (null si no hay grabación o está bloqueado: se enseña entero)
    const key = ty.key;
    if (!a) return finishTy(key);
    const tick = () => {
      if (ty.key !== key || ty.done) return;
      if (audio !== a || a.ended) return finishTy(key);
      const ws = app.querySelectorAll('.pdesc.ty .w'), dur = isFinite(a.duration) && a.duration > 0 ? a.duration : ws.length * 0.4;
      ty.n = Math.min(ws.length, Math.ceil((a.currentTime / dur) * ws.length * 1.08)); // un pelín por delante de la voz
      ws.forEach((w, i) => w.classList.toggle('on', i < ty.n));
      requestAnimationFrame(tick);
    };
    tick();
  }

  // Presentación de nominados, uno a uno: premio -> nominado 1 -> 2 -> ... -> se abre la votación
  function presentView() {
    const r = S.round, cat = r.category, i = r.presIdx, n = r.nominees[i], tot = r.nominees.length;
    if (i < 0 || !n) return `<div class="sc pres intro"><p class="kicker stag" ${st(0)}>Ronda ${r.index} de ${r.total}</p>
      <div class="stag" ${st(1)}>${TROPHY}</div>
      <h1 class="metal stag" ${st(2)}>${esc(cat.name)}</h1>
      ${cat.description ? `<p class="pdesc ${tyOn(cat) ? 'ty ' : ''}stag" ${st(3)}>${descHtml(cat)}</p>` : ''}
      <p class="wait stag" ${st(4)}>${tot} nominados ${DOTS}</p></div>`;
    return `<div class="sc pres nom1"><div class="pbig"><span class="rays" aria-hidden="true"></span><span class="pic">${avatar(n)}</span></div>
      <div class="ptxt"><p class="kicker stag" ${st(0)}>${esc(cat.name)}</p>
        <p class="pk stag" ${st(1)}>Nominado ${i + 1} de ${tot}</p>
        <h1 class="metal pname ${n.name.length > 26 ? 'long' : ''} stag" ${st(2)}>${esc(n.name)}</h1>
        ${n.comment ? `<p class="pcom stag" ${st(3)}>${esc(n.comment)}</p>` : ''}
        <div class="pdots" aria-hidden="true">${r.nominees.map((_, k) => `<i class="${k === i ? 'on' : k < i ? 'done' : ''}"></i>`).join('')}</div></div></div>`;
  }

  const timerHtml = (r) => (r.endsAt
    ? `<div class="timer" data-end="${r.endsAt}" data-ms="${r.durationMs || 0}"><span class="tn">--</span><span class="tbar"><i></i></span></div>` : '');

  function roundView() {
    const r = S.round, p = r.progress, pct = p.present ? Math.min(100, Math.round((p.voted / p.present) * 100)) : 0;
    return `<div class="sc round">
      <header><p class="kicker">Ronda ${r.index} de ${r.total}</p><h1 class="metal">${esc(r.category.name)}</h1>
        ${r.category.description ? `<p class="desc">${esc(r.category.description)}</p>` : ''}</header>
      <div class="stage"><div class="cards">${r.nominees.map((n, i) => `
        <div class="card2" ${st(i)}><span class="pic">${avatar(n)}</span><span class="nm">${esc(n.name)}${n.comment ? `<small class="cm">${esc(n.comment)}</small>` : ''}</span></div>`).join('')}</div></div>
      <div class="foot">${timerHtml(r)}
        <div class="vp" role="status"><p><b data-k="pv" data-v="${p.voted}">${prevV.pv ?? 0}</b> de ${p.present} ${plural(p.present, 'conectado ha votado', 'conectados han votado')}</p>
          <span class="tbar"><i style="transform:scaleX(${pct / 100})"></i></span></div></div>
    </div>`;
  }

  const lockedView = () => `<div class="sc locked"><div class="stag" ${st(0)}>${LOCK}</div>
    <h1 class="metal stag" ${st(1)}>Votación cerrada</h1>
    <p class="lead stag" ${st(2)}>${esc(S.round.category.name)}</p>
    <p class="stag" ${st(3)} style="font-size:1.6rem">${S.round.progress.voted} ${plural(S.round.progress.voted, 'voto recibido', 'votos recibidos')}</p>
    <p class="wait stag" ${st(4)}>Y el ganador es… ${DOTS}</p></div>`;

  function revealView() {
    const r = S.round, cat = r.category;
    const list = r.nominees.slice().sort((a, b) => b.votes - a.votes);
    const win = list.filter((n) => r.winners.includes(n.id)), rest = list.filter((n) => !r.winners.includes(n.id));
    const tie = win.length > 1;
    const row = (n, i) => `<li ${st(i)}><span class="rpic">${avatar(n)}</span>
      <div><span class="rn">${esc(n.name)}</span> <span class="pct">${n.pct} %</span>
        <div class="bar"><i data-k="${cat.id}-${n.id}" data-w="${n.pct}" style="width:${prevW[cat.id + '-' + n.id] || 0}%"></i></div></div>
      <span class="big" data-k="${cat.id}-${n.id}" data-v="${n.votes}">${prevV[cat.id + '-' + n.id] ?? 0}</span></li>`;
    if (!win.length) return `<div class="sc reveal solo"><p class="kicker">Resultado · Ronda ${r.index} de ${r.total}</p><h1 class="metal">${esc(cat.name)}</h1><p class="none">Nadie ha votado en esta ronda</p></div>`;
    return `<div class="sc reveal susp">
      <div class="sus" aria-hidden="true"><p class="kicker">Resultado · Ronda ${r.index} de ${r.total}</p><h2 class="metal sus-cat">${esc(cat.name)}</h2><div class="sus-q"><i></i><i></i><i></i><b>?</b></div><p class="sus-t">¿Quién se lleva el premio?</p></div>
      <section class="hero-win ${tie ? 'tie' : ''}"><span class="rays" aria-hidden="true"></span>
        <p class="kicker">Resultado · Ronda ${r.index} de ${r.total} · ${esc(cat.name)}</p>
        <p class="win-kicker">${tie ? '¡Empate!' : '¡Y el ganador es…!'}</p>
        <div class="win-pics">${win.map((n) => `<div class="wp"><span class="crown" aria-hidden="true">${CROWN}</span><span class="pic">${avatar(n)}</span></div>`).join('')}</div>
        <h2 class="metal win-name ${win.map((n) => n.name).join(' y ').length > 60 ? 'xl' : win.map((n) => n.name).join(' y ').length > 28 ? 'l' : ''}">${win.map((n) => esc(n.name)).join(' <i>y</i> ')}</h2>
        <p class="win-stat"><b data-k="w${cat.id}" data-v="${win[0].votes}">${prevV['w' + cat.id] ?? 0}</b> ${plural(win[0].votes, 'voto', 'votos')} · ${win[0].pct} %</p></section>
      <div class="side"><h2>${rest.length ? 'El resto de nominados' : ''}</h2>
        <ul class="res">${rest.map(row).join('')}</ul>
        <p class="total">${r.votes} ${plural(r.votes, 'voto', 'votos')} en total</p></div></div>`;
  }

  function finalView() {
    const w = S.winners || [];
    // Con muchos premios (15 en la gala) la lista se compacta para que quepa entera en el proyector, sin scroll.
    return `<div class="sc fin ${w.length > 6 ? 'dense' : ''}"><div class="stag" ${st(0)}>${TROPHY}</div><h1 class="metal stag" ${st(1)}>Los ganadores</h1>
      <ul class="wins">${w.map((x, i) => `<li class="stag" ${st(i + 2)}><span class="rpic">${x.winners[0] ? avatar(x.winners[0]) : '<span class="ini">–</span>'}</span>
        <div><span class="wk">${esc(x.category.name)}</span><b>${x.winners.length ? x.winners.map((n) => esc(n.name)).join(' y ') : 'Sin votos'}</b></div></li>`).join('')}</ul></div>`;
  }

  function render() {
    let html, kind;
    if (!S) { html = `<div class="sc"><p class="lead">${ok ? 'Cargando…' : 'Sin conexión con el servidor. Reintentando…'}</p></div>`; kind = 'load'; }
    else if (S.phase === 'off') { html = welcomeView(); kind = 'off'; }
    else if (S.phase === 'lobby') { html = lobbyView(); kind = 'lobby'; }
    else if (S.phase === 'final') { html = finalView(); kind = 'final'; }
    else if (S.phase === 'present') { html = presentView(); kind = 'present' + S.round.category.id + ':' + S.round.presIdx; }
    else if (S.phase === 'round') { html = roundView(); kind = 'round' + S.round.category.id + ':' + S.round.endsAt; }
    else if (S.phase === 'locked') { html = lockedView(); kind = 'locked' + S.round.category.id; }
    else { html = revealView(); kind = 'reveal' + S.round.category.id; }
    // Resultado: mientras no cambien los votos no se repinta (un repintado a mitad del suspense lo cortaría y enseñaría el ganador antes de tiempo)
    if (kind.startsWith('reveal')) { const sig = kind + JSON.stringify(S.round.nominees.map((n) => [n.id, n.votes])); if (sig === lastSig) return; lastSig = sig; } else lastSig = '';
    if (S && S.round && /^(present|round|voted)/.test(kind)) fired.delete('reveal' + S.round.category.id); // premio relanzado: su próxima revelación vuelve a celebrarse
    if (html === lastHtml) return;
    lastHtml = html;
    app.innerHTML = html;
    if (kind !== lastKind) {
      const reloaded = !booted && kind.startsWith('reveal'); if (kind !== 'load') booted = true;
      lastKind = kind;
      if (!kind.startsWith('reveal')) stopSong();
      if (reloaded) fired.add(kind); else app.firstElementChild.classList.add('enter');
      if (kind === 'lobby') sfx('lobby');
      if (kind === 'final') { fired.add(kind); sfx('final'); confetti(220); later(() => say('Estos son los ganadores de los Tarraco Awards. Enhorabuena a todos.'), 1500); }
      else if (kind.startsWith('reveal') && S.round.winners.length && !fired.has(kind)) {
        fired.add(kind); if (!(S.song && songMusic(S.round.category.id, S.song, performance.now()))) winnerMusic(); celebrate(1550); // el suspense dura 2 s; la música (si suena) y el flash caen a los 3,0 s
        const w = S.round.nominees.filter((n) => S.round.winners.includes(n.id));
        // locución de presentador: primero la frase, una pausa y después el nombre
        setTimeout(() => say('Y el ganador es…'), 400); // también en empate: decir «¡Empate!» antes de la animación destriparía el resultado
        setTimeout(() => say([...(w.length > 1 ? ['¡Empate!'] : []), ...w.flatMap((n, i) => (i ? ['y', ...heard(n).slice(0, 1)] : heard(n).slice(0, 1)))], undefined, (i) => (w.length > 1 && i === 0 ? 0.5 : 0.05)) /* ganador: solo el nombre, sin comentario; 'y' seguida */, w.length > 1 ? 2200 : 2650); // el nombre se oye cuando su foto ya ha saltado y el texto está saliendo (la foto entra al golpe, a los 2,0 s)
      } else if (kind.startsWith('present')) { // voz: primero el premio, luego el nombre de cada nominado al salir
        const r = S.round, n = r.nominees[r.presIdx];
        sfx(n ? 'nominee' : 'category');
        if (n) later(() => say(heard(n)), 250);
        else {
          const key = 'c' + r.category.id, d = r.category.description;
          ty = { key, n: 0, done: false }; setTimeout(() => finishTy(key), 25000); // por si la voz no llega a sonar
          later(() => (d ? say([r.category.name, d], { [d]: typeIn }, 0.7) : say(r.category.name)), 600);
        }
      } else if (kind.startsWith('round') && !fired.has(kind)) { fired.add(kind); sfx('open'); later(() => say('Abierta la votación.'), 500); }
      else if (kind.startsWith('locked')) sfx('lock');
    }
    const bars = app.querySelectorAll('.bar i[data-w]');
    if (bars.length) requestAnimationFrame(() => requestAnimationFrame(() => bars.forEach((b) => {
      b.style.width = b.dataset.w + '%';
      prevW[b.dataset.k] = Number(b.dataset.w);
    })));
    app.querySelectorAll('[data-v]').forEach((el) => {
      const to = Number(el.dataset.v), from = Number(el.textContent) || 0, k = el.dataset.k || 'present';
      prevV[k] = to;
      if (k === 'pv' && to > from) voteSfx();
      if (from === to) return;
      const t0 = performance.now(), dur = 900;
      const tick = (t) => {
        const p = Math.min(1, (t - t0) / dur);
        el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(tick); else el.textContent = to;
      };
      requestAnimationFrame(tick);
    });
    tickTimer();
  }

  function tickTimer() {
    const el = app.querySelector('.timer[data-end]');
    if (!el) return;
    const end = Number(el.dataset.end), left = Math.max(0, end - (Date.now() + offset));
    const tot = Number(el.dataset.ms) || (timerTotal[end] ||= Math.max(left, 1000)); // duración real que manda el servidor
    const sec = Math.ceil(left / 1000);
    if (sec !== lastSec) { lastSec = sec; if (sec >= 1 && sec <= 5 && left > 0) sfx(sec <= 3 ? 'tick2' : 'tick'); }
    el.querySelector('.tn').textContent = sec;
    el.querySelector('.tbar i').style.transform = `scaleX(${Math.min(1, left / tot)})`;
    el.classList.toggle('low', left <= 5000);
  }
  setInterval(tickTimer, 250);

  function confetti(n = 80) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const fx = document.getElementById('fx');
    const colors = ['#008996', '#ffffff', '#7ed3dc', '#c3d3dc', '#284559'];
    for (let i = 0; i < n; i++) {
      const p = document.createElement('i');
      p.style.left = Math.random() * 100 + '%';
      p.style.background = colors[i % colors.length];
      p.style.setProperty('--dx', (Math.random() * 240 - 120) + 'px');
      p.style.setProperty('--rot', (Math.random() * 900 - 450) + 'deg');
      p.style.animationDuration = 2.6 + Math.random() * 2.4 + 's';
      p.style.animationDelay = Math.random() * 0.6 + 's';
      fx.appendChild(p);
      setTimeout(() => p.remove(), 6000);
    }
  }
  function celebrate(delay = 0) { // delay: espera hasta el golpe de la música; el remate (11 s) lanza otra ráfaga
    setTimeout(() => { const fl = document.createElement('div'); fl.className = 'flash'; document.body.appendChild(fl); setTimeout(() => fl.remove(), 1200); confetti(180); }, 450 + delay);
    setTimeout(() => confetti(140), 1600 + delay);
    setTimeout(() => confetti(100), 3000 + delay);
    if (delay) { setTimeout(() => confetti(120), 5500 + delay); setTimeout(() => { confetti(200); confetti(120); }, 8000 + delay + 450); }
  }

  // ---------- Voz grave (Web Speech del navegador; hay que activarla una vez con un clic) ----------
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const heard = (n) => [n.name, n.comment].map((s) => String(s || '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean); // el locutor dice el nombre y, con su propio audio, el comentario (igual que voiceLines en db.js)
  // Sin controles visibles: la voz (activar, elegir, probar) se maneja desde el panel de admin. Aquí solo se ejecuta lo que diga el servidor.
  // El navegador exige un clic en la página para poder hablar: basta un clic o una tecla en cualquier punto de /pantalla (el admin ve si ya está activa).
  let unlocked = false, lastTest = null, lastInfo = '', lastIntro = null, introEl = null, introState = 'ready', build = null, gate = null, lastSfxTest = null;
  const vcfg = () => (S && S.voice) || { on: false, name: '', test: 0 };
  // Solo suena la voz grabada (mp3 subidos desde el admin): no hay voz sintética del navegador. Si falta la grabación de una frase, esa frase se omite.
  let audio = null, token = 0, lastPlay = null, talking = false;
  let talkTimer = 0;
  const setTalking = (v) => { clearTimeout(talkTimer); if (v) talkTimer = setTimeout(() => setTalking(false), 30000); /* por si algo se cuelga, nunca bloquea al admin más de 30 s */ if (talking !== v) { talking = v; reportVoices(); } }; // el admin no deja pasar de nominado mientras el locutor habla
  const stopAll = () => {
    token++; talking = false;
    if (audio) { const a = audio; audio = null; a.pause(); if (a.onended) a.onended(); }
  };
  // Una frase de locutor decodificada. voiceShim imita lo que usa el resto del código de un <audio> (duration, currentTime, ended, paused, pause, onended).
  const clipBufs = new Map();
  function loadClip(t) {
    if (clipBufs.size > 200) clipBufs.clear();
    if (!clipBufs.has(t)) clipBufs.set(t, fetch('/api/voice/clip?t=' + encodeURIComponent(t)).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('sin mp3')))).then((ab) => actx.decodeAudioData(ab)).catch(() => { clipBufs.delete(t); return null; }));
    return clipBufs.get(t);
  }
  function voiceShim(buf) {
    const src = actx.createBufferSource(); src.buffer = buf; src.connect(actx.destination);
    const a = { duration: buf.duration, ended: false, paused: false, onended: null, t0: 0,
      get currentTime() { return Math.max(0, Math.min(buf.duration, actx.currentTime - this.t0)); },
      start() { this.t0 = actx.currentTime; src.start(); },
      pause() { if (!this.ended && !this.paused) { this.paused = true; try { src.stop(); } catch {} } } };
    src.onended = () => { a.ended = true; if (a.onended) a.onended(); };
    return a;
  }
  async function playClips(list, my, hooks = {}, gap = 0.5) { // gap = segundos de pausa entre una frase y la siguiente (nombre → comentario, título → descripción) // hooks[texto](audio): se llama cuando empieza a sonar esa frase (o con null si no suena)
    const flush = () => Object.values(hooks).forEach((h) => h(null));
    // Las frases suenan por Web Audio (no con <audio>): así Android/iOS no sacan el reproductor del sistema con barra para mover el audio. Se descargan y decodifican todas a la vez; cada frase deja paso a la siguiente justo antes de acabar (el final de un mp3 es silencio, >0,12 s)
    if (!actx) startAudio(); // si el navegador permite sonido sin clic, el contexto arranca solo; si no, queda suspendido y se pide el clic
    const bufs = actx ? list.map(loadClip) : [];
    for (const [i, t] of list.entries()) {
      if (my !== token) return true;
      const hk = hooks[t]; let started = false, a = null, err = '';
      const buf = actx ? await bufs[i] : null;
      if (my !== token) return true;
      // '' = sonó bien; si no, el motivo (NotAllowedError = el navegador bloquea el sonido hasta que hagas clic en la página)
      if (!actx || (actx.state === 'suspended' && (await Promise.race([actx.resume().then(() => actx.state, () => 'suspended'), new Promise((r) => setTimeout(() => r('suspended'), 400))])) === 'suspended')) err = 'NotAllowedError'; // sin clic previo resume() no responde nunca: no esperar
      else if (!buf) err = 'error de audio 4';
      else {
        a = voiceShim(buf); audio = a; started = true; delete hooks[t];
        err = await new Promise((res) => {
          a.onended = () => res('');
          if (i < list.length - 1) setTimeout(() => res(''), Math.max(0, (buf.duration - 0.12) * 1000));
          a.start(); if (hk) hk(a);
        });
      }
      if (my !== token) return true;
      const g = typeof gap === 'function' ? gap(i) : gap;
      if (!err && g > 0 && i < list.length - 1) await new Promise((r) => setTimeout(r, g * 1000 + 120)); // +0,12 s: la frase ya cedió el paso 0,12 s antes de acabar
      lastPlay = { text: t, ok: !err, err };
      reportVoices();
      if (hk && !started) { delete hooks[t]; hk(null); }
      if (err && !/^error de audio/.test(err)) { flush(); return false; } // bloqueado por el navegador: no insiste; frase sin mp3: pasa a la siguiente
    }
    return true;
  }
  function say(text, hooks, gap) {
    const list = (Array.isArray(text) ? text : [text]).filter(Boolean);
    if (!vcfg().on || !list.length) return;
    stopAll();
    const my = token; setTalking(true);
    playClips(list, my, hooks, gap).finally(() => { if (my === token) setTalking(false); });
  }
  // Informa al servidor de si la pantalla ya está desbloqueada, de lo último que sonó y del estado de la intro (para que el admin lo vea)
  function reportVoices() {
    fetch('/api/screen/voice-info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unlocked: unlocked || !!(actx && actx.state === 'running'), last: lastPlay, intro: introState, speaking: talking }) }).catch(() => {});
  }
  // ---------- Efectos de sonido (solo la pantalla grande; los móviles no suenan) ----------
  // Cortos y sin pisar a la voz: suenan justo antes (la voz entra con un pequeño retraso). Hay que activarlos una vez con el mismo clic que la voz.
  const SFX = ['join1', 'join2', 'join3', 'lobby', 'category', 'nominee', 'open', 'tick', 'tick2', 'vote', 'lock', 'ganador', 'final'];
  const rawSfx = {}, bufs = {};
  let actx = null;
  const sfxOn = () => !!(S && S.voice && S.voice.sfx);
  function decodeSfx(n) { if (actx && rawSfx[n] && !bufs[n]) actx.decodeAudioData(rawSfx[n].slice(0)).then((b) => { bufs[n] = b; }).catch(() => {}); }
  SFX.forEach((n) => fetch('/sfx/' + n + '.mp3').then((r) => r.arrayBuffer()).then((ab) => { rawSfx[n] = ab; decodeSfx(n); }).catch(() => {})); // se descargan al abrir la pantalla
  function startAudio() {
    if (actx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) { actx = new AC(); SFX.forEach(decodeSfx); decodeMusic(); preloadSongs(); }
  }
  function sfx(name, vol = 1, force = false) {
    if (!actx || !bufs[name] || introState === 'playing' || (!force && !sfxOn())) return;
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    const s = actx.createBufferSource(), g = actx.createGain();
    s.buffer = bufs[name]; g.gain.value = 0.85 * vol; s.connect(g); g.connect(actx.destination); s.start();
  }
  // Música de fondo: bucle suave (public/sfx/ambiente.mp3). Baja mientras habla la voz y se calla durante la intro en vídeo. Volumen desde el admin (0 = sin música).
  let mRaw = null, mBuf = null, mSrc = null, mGain = null;
  fetch('/sfx/ambiente.mp3').then((r) => r.arrayBuffer()).then((ab) => { mRaw = ab; decodeMusic(); }).catch(() => {});
  function decodeMusic() { if (actx && mRaw && !mBuf) actx.decodeAudioData(mRaw.slice(0)).then((b) => { mBuf = b; }).catch(() => {}); }
  function musicTick() {
    if (!actx || !mBuf) return;
    const vol = Math.max(0, Math.min(100, Number(S && S.voice && S.voice.music) || 0)) / 100;
    if (vol > 0 && !mSrc) {
      mGain = actx.createGain(); mGain.gain.value = 0; mSrc = actx.createBufferSource();
      mSrc.buffer = mBuf; mSrc.loop = true; mSrc.connect(mGain); mGain.connect(actx.destination); mSrc.start();
    }
    if (!mSrc) return;
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    const speaking = audio && !audio.paused && !audio.ended;
    mGain.gain.setTargetAtTime(introState === 'playing' || performance.now() < muteUntil ? 0 : vol * 0.8 * (speaking ? 0.3 : 1) * (performance.now() < duckUntil ? 0.15 : 1), actx.currentTime, 0.6);
  }
  setInterval(musicTick, 400);
  // Música épica del ganador (public/sfx/ganador.mp3, ver intro/ganador.py): subida hasta el golpe (el principio de la subida se salta: entra a 1 s del archivo y el golpe cae a los 2,0 s), "drop" y remate.
  // Baja un poco mientras se dice el nombre, y la música de fondo se aparta mientras dura. Devuelve true si suena.
  let duckUntil = 0;
  function winnerMusic(force = false) {
    if (!actx || !bufs.ganador || introState === 'playing' || (!force && !sfxOn())) return false;
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    const s = actx.createBufferSource(), g = actx.createGain(), t = actx.currentTime;
    s.buffer = bufs.ganador; s.connect(g); g.connect(actx.destination);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.9, t + 0.12); g.gain.setValueAtTime(0.9, t + 2.15); g.gain.linearRampToValueAtTime(0.55, t + 2.35);
    g.gain.setValueAtTime(0.55, t + 5.2); g.gain.linearRampToValueAtTime(0.9, t + 6.2);
    s.start(t, 1); duckUntil = performance.now() + 14500;
    return true;
  }
  // Canción del premio (la sube el admin; suena para quien gane). Secuencia limpia, a contar desde que empieza la revelación:
  //   0–2 s  la subida de tensión de la música épica (public/sfx/ganador.mp3), debajo de «Y el ganador es…»
  //   2,0 s  el golpe: la subida se corta justo ahí (queda solo el impacto) y entra la canción EN su segundo de «golpe», con el flash y el nombre
  // Después baja a la mitad mientras se dice el nombre, se apaga sola a los «Dura» segundos y se corta con suavidad al pasar de pantalla.
  const songBufs = new Map(), songLoading = new Map();
  let songNode = null, songTok = 0, riserNode = null, muteUntil = 0;
  function loadSong(id) {
    if (songBufs.has(id)) return Promise.resolve(songBufs.get(id));
    if (!actx) return Promise.resolve(null);
    if (!songLoading.has(id)) songLoading.set(id, fetch('/api/song?c=' + id, { cache: 'no-store' }).then((r) => { if (!r.ok) throw 0; return r.arrayBuffer(); })
      .then((ab) => actx.decodeAudioData(ab)).then((b) => { songBufs.set(id, b); songLoading.delete(id); return b; }).catch(() => { songLoading.delete(id); return null; }));
    return songLoading.get(id);
  }
  function preloadSongs() { // el servidor la ofrece desde que se presenta el premio: se baja y se descodifica con tiempo para que suene en el instante exacto
    const id = S && S.song && S.round ? S.round.category.id : 0;
    for (const k of [...songBufs.keys()]) if (k !== id) songBufs.delete(k); // un audio descomprimido pesa decenas de MB: solo el del premio en curso
    if (id) loadSong(id);
  }
  function songMusic(id, cfg, t0) { // devuelve true si va a sonar la canción (si no, suena la música épica de siempre)
    if (!actx || !bufs.ganador || introState === 'playing' || !sfxOn()) return false;
    const tok = ++songTok, now0 = actx.currentTime;
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    const th0 = now0 + 2; // el golpe, a los 2,0 s de la revelación (la subida se oye desde el segundo 1 del archivo)
    // 1) subida de tensión: el principio de la música épica; se corta tras el impacto para dejar sitio a la canción
    const rs = actx.createBufferSource(), rg = actx.createGain();
    rs.buffer = bufs.ganador; rs.connect(rg); rg.connect(actx.destination);
    rg.gain.setValueAtTime(0, now0); rg.gain.linearRampToValueAtTime(0.9, now0 + 0.12); rg.gain.setValueAtTime(0.9, th0 - 0.12); rg.gain.linearRampToValueAtTime(0, th0 - 0.01); // corte limpio justo antes del golpe: no suena el impacto ni la parte de victoria
    rs.start(now0, 1); rs.stop(th0); riserNode = { s: rs, g: rg };
    muteUntil = performance.now() + 3200; // con canción no suena la música de fondo: solo la subida y la canción
    // 2) la canción, que entra en su «golpe» justo cuando cae el de la subida
    loadSong(id).then((buf) => {
      if (tok !== songTok) return;
      if (!buf) { // la canción no ha llegado: sigue la música épica de siempre a partir del corte de la subida
        const at = Math.max(actx.currentTime, th0), fs = actx.createBufferSource(), fg = actx.createGain();
        fs.buffer = bufs.ganador; fs.connect(fg); fg.connect(actx.destination);
        fg.gain.setValueAtTime(0, at); fg.gain.linearRampToValueAtTime(0.8, at + 0.05); fs.start(at, at - now0 + 1);
        songNode = { s: fs, g: fg }; muteUntil = 0; duckUntil = performance.now() + 12000; return;
      }
      const lead = Math.min(cfg.hit, 0.1); // entra una décima antes del golpe para no cortar el ataque
      let T = th0 - lead, pos = cfg.hit - lead;
      const now = actx.currentTime;
      if (T < now) { pos += now - T; T = now; } // la canción tardó en bajar: se alcanza el golpe igualmente
      if (pos >= buf.duration - 1) return;
      const dur = Math.min(cfg.max > 0 ? cfg.max : 1e9, buf.duration - pos), v = Math.max(0.1, Math.min(1, cfg.vol / 100)) * 0.9, fade = Math.min(2.5, dur / 3), th = th0;
      const s = actx.createBufferSource(), g = actx.createGain();
      s.buffer = buf; s.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(v * 0.2, T); g.gain.linearRampToValueAtTime(v, T + 0.45); // entra suave y sube en medio segundo
      g.gain.setValueAtTime(v, th + 0.5); g.gain.linearRampToValueAtTime(v * 0.5, th + 0.9); g.gain.setValueAtTime(v * 0.5, th + 3.6); g.gain.linearRampToValueAtTime(v, th + 4.8);
      g.gain.setValueAtTime(v, T + dur - fade); g.gain.linearRampToValueAtTime(0, T + dur - 0.05);
      s.start(T, pos); s.stop(T + dur);
      songNode = { s, g }; muteUntil = performance.now() + (T - now + dur) * 1000 + 1200;
    });
    return true;
  }
  function stopSong() {
    songTok++;
    for (const node of [riserNode, songNode]) {
      if (!node) continue;
      try { node.g.gain.cancelScheduledValues(actx.currentTime); node.g.gain.setTargetAtTime(0, actx.currentTime, 0.15); node.s.stop(actx.currentTime + 0.9); } catch {}
    }
    muteUntil = 0; // vuelve la música de fondo
    riserNode = songNode = null;
  }
  const limited = (ms) => { let t = 0; return (fn) => { const n = performance.now(); if (n - t >= ms) { t = n; fn(); } }; };
  const joinLimit = limited(350), voteLimit = limited(220);
  const joinSfx = () => joinLimit(() => sfx('join' + (1 + Math.floor(Math.random() * 3))));
  const voteSfx = () => voteLimit(() => sfx('vote'));
  // Ejecuta algo con retraso solo si seguimos en la misma pantalla (la voz no debe llegar tarde a otra escena). Sin efectos no hay retraso.
  const later = (fn, ms) => { const k = lastKind; if (!sfxOn() || !ms) return fn(); setTimeout(() => { if (k === lastKind) fn(); }, ms); };
  const unlock = () => { if (!unlocked) { unlocked = true; startAudio(); reportVoices(); soundHint(); } };
  // Si la pantalla se recarga (despliegue, reinicio, F5) el navegador vuelve a bloquear el sonido hasta un clic: aviso discreto para no descubrirlo en plena gala
  function soundHint() {
    const need = !(unlocked || (actx && actx.state === 'running')) && !!S && S.phase !== 'off' && (vcfg().on || sfxOn());
    let el = document.getElementById('sndhint');
    if (!need) { if (el) el.hidden = true; return; }
    if (!el) { el = document.createElement('div'); el.id = 'sndhint'; el.textContent = '🔇 Haz clic aquí para activar el sonido'; document.body.appendChild(el); }
    el.hidden = false;
  }
  // El primer clic también pone toda la página en pantalla completa (solo un gesto del usuario puede hacerlo): así la intro, lanzada luego desde el admin, ocupa todo el proyector.
  window.addEventListener('pointerdown', () => { if (!document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); }, { capture: true });
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
  setInterval(reportVoices, 10000);
  reportVoices();
  // "Probar voz" desde el admin: cuando cambia la marca de tiempo, la pantalla dice una frase de muestra
  function checkTest() {
    const sx = vcfg().sfxTest;
    if (lastSfxTest === null) lastSfxTest = sx;
    else if (sx !== lastSfxTest) { lastSfxTest = sx; sfx('open', 1, true); setTimeout(() => winnerMusic(true), 2000); }
    const t = vcfg().test;
    if (lastTest === null) { lastTest = t; return; }
    if (t !== lastTest) { lastTest = t; say('Y el ganador es…'); }
  }

  // Intro en vídeo: la lanza o para el admin; se ve a pantalla completa y con audio. Se precarga al abrir /pantalla para que arranque al instante.
  // (Si el navegador niega la pantalla completa porque no hubo clic reciente, el vídeo igualmente tapa toda la ventana: pulsa F11 una vez en el proyector.)
  function introVideo() {
    if (!introEl) {
      introEl = document.createElement('video');
      introEl.id = 'intro'; introEl.src = '/video/intro.mp4'; introEl.preload = 'auto'; introEl.playsInline = true; introEl.hidden = true;
      introEl.controls = false; introEl.disablePictureInPicture = true; introEl.disableRemotePlayback = true; introEl.setAttribute('controlslist', 'nodownload nofullscreen noremoteplayback'); // sin ningún control visible: se maneja desde el admin
      introEl.addEventListener('ended', () => closeIntro('ended'));
      document.body.appendChild(introEl);
    }
    return introEl;
  }
  function closeIntro(st) {
    const v = introVideo(); v.pause(); v.hidden = true; introState = st; document.body.style.cursor = ''; if (gate) gate.hidden = true;
    reportVoices();
  }
  async function playIntro() {
    const v = introVideo(); stopAll();
    v.currentTime = 0; v.muted = false; v.volume = 1; v.hidden = false;
    try { await v.play(); introState = 'playing'; if (gate) gate.hidden = true; }
    catch (e) { // el navegador no deja dar sonido sin un clic previo en la página: se muestra un aviso y el primer clic la arranca
      v.hidden = true; introState = 'blocked ' + ((e && e.name) || '?');
      if (!gate) {
        gate = document.createElement('div'); gate.id = 'introgate';
        gate.innerHTML = '<div class="ig"><span class="ig-k">La gala va a comenzar</span><span class="ig-t">Tarraco Awards</span><span class="ig-l"></span><span class="ig-b"><i></i>Comenzar</span></div>';
        gate.addEventListener('click', () => { gate.hidden = true; playIntro(); });
        document.body.appendChild(gate);
      }
      gate.hidden = false;
    }
    if (introState === 'playing') document.body.style.cursor = 'none';
    reportVoices();
  }
  function checkIntro() {
    const i = (S && S.intro) || { play: false, ts: 0 };
    if (lastIntro === null) { lastIntro = i.ts; introVideo(); return; } // al abrir/recargar no se repite una orden vieja
    if (i.ts === lastIntro) return;
    lastIntro = i.ts;
    if (i.play) { introState = 'starting'; reportVoices(); playIntro(); } else closeIntro('ready');
  }

  const aur = document.querySelector('.aurora');
  if (aur) for (let i = 0; i < 34; i++) { // confeti de fiesta que sube sin parar
    const pt = document.createElement('i');
    pt.className = 'pt';
    pt.style.cssText = 'left:' + (Math.random() * 100).toFixed(1) + '%;--w:' + (6 + Math.random() * 8).toFixed(0) + 'px;--d:' + (9 + Math.random() * 10).toFixed(1) + 's;--dl:' + (-Math.random() * 18).toFixed(1) + 's;--dx:' + (Math.random() * 120 - 60).toFixed(0) + 'px;--c:' + ['#7ed3dc', '#ffffff', '#f4c86e', '#e86aa6', '#008996'][i % 5];
    aur.appendChild(pt);
  }
  if (aur) for (let i = 0; i < 24; i++) {
    const sp = document.createElement('i');
    sp.className = 'sp';
    sp.style.cssText = 'left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 100).toFixed(1) + '%;--s:' + (3 + Math.random() * 4).toFixed(1) + 'px;--d:' + (3 + Math.random() * 5).toFixed(1) + 's;--dl:' + (-Math.random() * 8).toFixed(1) + 's';
    aur.appendChild(sp);
  }
  refresh();
  setInterval(refresh, 2000);
  if ('EventSource' in window) {
    const es = new EventSource('/api/events?host=1'); // la pantalla no cuenta como participante
    es.addEventListener('v', (e) => { if (!S || String(S.version) !== e.data) refresh(); });
  }
})();
