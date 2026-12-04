(() => {
  'use strict';
  const app = document.getElementById('app');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, a, b) => (n === 1 ? a : b);
  const st = (i) => `style="--i:${i}"`;
  const initials = (n) => n.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const avatar = (n) => (n.photo ? `<img src="${esc(n.photo)}" alt="">` : `<span class="ini">${esc(initials(n.name))}</span>`);

  let S = null, lastHtml = '', lastKind = '', offset = 0, ok = true, lastPresent = null, lastSec = null;
  const prevW = {}, prevV = {}, fired = new Set(), timerTotal = {};

  const TROPHY = `<span class="trophy-wrap"><svg class="trophy" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path pathLength="1" d="M36 14h48v30c0 17-11 30-24 30S36 61 36 44z"/><path pathLength="1" d="M36 22H20c0 18 7 29 20 32M84 22h16c0 18-7 29-20 32"/><path pathLength="1" d="M54 74h12v16H54zM40 90h40l5 16H35z"/></svg></span>`;
  const LOCK = `<span class="trophy-wrap"><svg class="trophy" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path pathLength="1" d="M30 54h60v46H30z"/><path pathLength="1" d="M42 54V40a18 18 0 0136 0v14"/><path pathLength="1" d="M60 70v12"/></svg></span>`;
  const CROWN = `<svg viewBox="0 0 64 40" width="44" height="28" fill="currentColor"><path d="M4 10l14 12L32 4l14 18 14-12-6 28H10z"/></svg>`;
  const EMBLEM = `<div class="emblem"><span class="ring"></span><img src="/logo.jpg" alt="Tarraco Import Export" width="118" height="121"></div>`;
  const DOTS = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>';

  async function refresh() {
    try {
      const r = await fetch('/api/screen', { cache: 'no-store' });
      if (!r.ok) throw new Error();
      S = await r.json();
      offset = S.now - Date.now();
      if (S.build) { if (build === null) build = S.build; else if (S.build !== build && introState !== 'playing') return location.reload(); }
      checkTest();
      checkIntro();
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

  // Presentación de nominados, uno a uno: premio -> nominado 1 -> 2 -> ... -> se abre la votación
  function presentView() {
    const r = S.round, cat = r.category, i = r.presIdx, n = r.nominees[i], tot = r.nominees.length;
    if (i < 0 || !n) return `<div class="sc pres intro"><p class="kicker stag" ${st(0)}>Ronda ${r.index} de ${r.total}</p>
      <div class="stag" ${st(1)}>${TROPHY}</div>
      <h1 class="metal stag" ${st(2)}>${esc(cat.name)}</h1>
      ${cat.description ? `<p class="pdesc stag" ${st(3)}>${esc(cat.description)}</p>` : ''}
      <p class="wait stag" ${st(4)}>${tot} nominados ${DOTS}</p></div>`;
    return `<div class="sc pres nom1"><div class="pbig"><span class="rays" aria-hidden="true"></span><span class="pic">${avatar(n)}</span></div>
      <div class="ptxt"><p class="kicker stag" ${st(0)}>${esc(cat.name)}</p>
        <p class="pk stag" ${st(1)}>Nominado ${i + 1} de ${tot}</p>
        <h1 class="metal pname ${n.name.length > 26 ? 'long' : ''} stag" ${st(2)}>${esc(n.name)}</h1>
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
        <div class="card2" ${st(i)}><span class="pic">${avatar(n)}</span><span class="nm">${esc(n.name)}</span></div>`).join('')}</div></div>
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
    return `<div class="sc reveal">
      <section class="hero-win ${tie ? 'tie' : ''}"><span class="rays" aria-hidden="true"></span>
        <p class="kicker">Resultado · Ronda ${r.index} de ${r.total} · ${esc(cat.name)}</p>
        <p class="win-kicker">${tie ? '¡Empate!' : '¡Y el ganador es…!'}</p>
        <div class="win-pics">${win.map((n) => `<div class="wp"><span class="crown" aria-hidden="true">${CROWN}</span><span class="pic">${avatar(n)}</span></div>`).join('')}</div>
        <h2 class="metal win-name">${win.map((n) => esc(n.name)).join(' <i>y</i> ')}</h2>
        <p class="win-stat"><b data-k="w${cat.id}" data-v="${win[0].votes}">${prevV['w' + cat.id] ?? 0}</b> ${plural(win[0].votes, 'voto', 'votos')} · ${win[0].pct} %</p></section>
      <div class="side"><h2>${rest.length ? 'El resto de nominados' : ''}</h2>
        <ul class="res">${rest.map(row).join('')}</ul>
        <p class="total">${r.votes} ${plural(r.votes, 'voto', 'votos')} en total</p></div></div>`;
  }

  function finalView() {
    const w = S.winners || [];
    return `<div class="sc fin"><div class="stag" ${st(0)}>${TROPHY}</div><h1 class="metal stag" ${st(1)}>Los ganadores</h1>
      <ul class="wins">${w.map((x, i) => `<li class="stag" ${st(i + 2)}><span class="rpic">${x.winners[0] ? avatar(x.winners[0]) : ''}</span>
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
    if (html === lastHtml) return;
    lastHtml = html;
    app.innerHTML = html;
    if (kind !== lastKind) {
      lastKind = kind;
      app.firstElementChild.classList.add('enter');
      if (kind === 'lobby') sfx('lobby');
      if (kind === 'final') { fired.add(kind); sfx('final'); confetti(220); later(() => say('Estos son los ganadores de los Tarraco Awards. Enhorabuena a todos.'), 1500); }
      else if (kind.startsWith('reveal') && S.round.winners.length && !fired.has(kind)) {
        fired.add(kind); sfx('win'); celebrate();
        const w = S.round.nominees.filter((n) => S.round.winners.includes(n.id));
        // locución de presentador: primero la frase, una pausa y después el nombre
        setTimeout(() => say(w.length > 1 ? '¡Empate!' : 'Y el ganador es…', { rate: 0.85 }), 700);
        setTimeout(() => say(w.flatMap((n, i) => (i ? ['y', spoken(n.name)] : [spoken(n.name)])), { rate: 0.8 }), 2900);
      } else if (kind.startsWith('present')) { // voz: primero el premio, luego el nombre de cada nominado al salir
        const r = S.round, n = r.nominees[r.presIdx];
        sfx(n ? 'nominee' : 'category');
        later(() => say(n ? spoken(n.name) : [r.category.name, r.category.description], { rate: n ? 0.8 : 0.88, sep: '. ' }), n ? 350 : 900);
      } else if (kind.startsWith('round') && !fired.has(kind)) { fired.add(kind); sfx('open'); later(() => say('Abierta la votación.', { rate: 0.9 }), 700); }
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
  function celebrate() {
    setTimeout(() => { const fl = document.createElement('div'); fl.className = 'flash'; document.body.appendChild(fl); setTimeout(() => fl.remove(), 1200); confetti(180); }, 450);
    setTimeout(() => confetti(140), 1600);
    setTimeout(() => confetti(100), 3000);
  }

  // ---------- Voz grave (Web Speech del navegador; hay que activarla una vez con un clic) ----------
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const spoken = (name) => String(name).split(/[,(]/)[0].replace(/["“”]/g, '').trim() || name; // "Tomás, por…" se lee solo "Tomás"
  // Sin controles visibles: la voz (activar, elegir, probar) se maneja desde el panel de admin. Aquí solo se ejecuta lo que diga el servidor.
  // El navegador exige un clic en la página para poder hablar: basta un clic o una tecla en cualquier punto de /pantalla (el admin ve si ya está activa).
  let unlocked = false, voice = null, lastTest = null, lastInfo = '', lastIntro = null, introEl = null, introState = 'ready', build = null, gate = null, lastSfxTest = null;
  const canSpeak = 'speechSynthesis' in window;
  const vcfg = () => (S && S.voice) || { on: false, name: '', test: 0 };
  // Las voces "naturales" (neuronales, p. ej. Microsoft Álvaro Online en Edge) suenan mucho más profesionales que las del sistema. Se prefieren masculinas y de España.
  const isNeural = (v) => /natural|neural/i.test(v.name) || (v.localService === false && !/google/i.test(v.name));
  const score = (v) => (isNeural(v) ? 8 : 0) + (/google/i.test(v.name) ? 2 : 0) + (/pablo|jorge|diego|enrique|raul|raúl|alvaro|álvaro|carlos|miguel|male|elias|arnau|tomas|tomás|alonso/i.test(v.name) ? 4 : 0) + (/es-ES/i.test(v.lang) ? 1 : 0);
  const esVoices = () => (canSpeak ? speechSynthesis.getVoices().filter((v) => /^es/i.test(v.lang)).sort((a, b) => score(b) - score(a)) : []);
  function pickVoice() { // la elegida en el admin; si no hay o no existe aquí, la mejor disponible
    const list = esVoices();
    voice = list.find((v) => v.name === vcfg().name) || list[0] || null;
  }
  if (canSpeak) { pickVoice(); speechSynthesis.onvoiceschanged = () => { pickVoice(); reportVoices(); }; }
  // Locutor profesional: audios mp3 subidos desde el admin. Se elige en el admin con el valor '@clips'; si falta alguno, habla la voz del navegador.
  let audio = null, token = 0, lastPlay = null;
  const stopAll = () => {
    token++;
    if (audio) { const a = audio; audio = null; a.pause(); if (a.onended) a.onended(); }
    if (canSpeak) try { speechSynthesis.cancel(); } catch {}
  };
  async function playClips(list, my) {
    for (const t of list) {
      if (my !== token) return true;
      const a = new Audio('/api/voice/clip?t=' + encodeURIComponent(t));
      audio = a;
      // '' = sonó bien; si no, el motivo (NotAllowedError = el navegador bloquea el sonido hasta que hagas clic en la página)
      const err = await new Promise((res) => { a.onended = () => res(''); a.onerror = () => res('error de audio ' + (a.error ? a.error.code : '?')); a.play().catch((e) => res((e && e.name) || 'bloqueado')); });
      lastPlay = { text: t, ok: !err, err };
      reportVoices();
      if (err) return false;
    }
    return true;
  }
  function say(text, opts = {}) {
    const list = (Array.isArray(text) ? text : [text]).filter(Boolean);
    if (!vcfg().on || !list.length) return;
    stopAll();
    if (vcfg().name !== '@clips') return speak(list.join(opts.sep || ' '), opts);
    const my = token;
    playClips(list, my).then((ok) => { if (!ok && my === token) speak(list.join(opts.sep || ' '), opts); });
  }
  function speak(text, { rate = 0.92, pitch } = {}) {
    if (!canSpeak || !text) return;
    try {
      pickVoice();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'es-ES'; if (voice) u.voice = voice;
      // Voz neuronal: tono natural (se ignora el pitch). Voz básica del sistema: un poco más grave, sin pasarse (muy bajo suena a robot).
      u.pitch = voice && isNeural(voice) ? 1 : pitch ?? 0.6;
      u.rate = voice && isNeural(voice) ? Math.min(1, rate + 0.05) : rate - 0.05;
      u.volume = 1;
      speechSynthesis.speak(u);
    } catch {}
  }
  // Informa al servidor de las voces de este navegador y de si ya está desbloqueado (para que el admin las vea, las elija y las pruebe)
  function reportVoices() {
    const voices = esVoices().map((v) => ({ name: v.name, lang: v.lang, neural: isNeural(v) }));
    fetch('/api/screen/voice-info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voices, unlocked, last: lastPlay, intro: introState }) }).catch(() => {});
  }
  // ---------- Efectos de sonido (solo la pantalla grande; los móviles no suenan) ----------
  // Cortos y sin pisar a la voz: suenan justo antes (la voz entra con un pequeño retraso). Hay que activarlos una vez con el mismo clic que la voz.
  const SFX = ['join1', 'join2', 'join3', 'lobby', 'category', 'nominee', 'open', 'tick', 'tick2', 'vote', 'lock', 'win', 'final'];
  const rawSfx = {}, bufs = {};
  let actx = null;
  const sfxOn = () => !!(S && S.voice && S.voice.sfx);
  function decodeSfx(n) { if (actx && rawSfx[n] && !bufs[n]) actx.decodeAudioData(rawSfx[n].slice(0)).then((b) => { bufs[n] = b; }).catch(() => {}); }
  SFX.forEach((n) => fetch('/sfx/' + n + '.mp3').then((r) => r.arrayBuffer()).then((ab) => { rawSfx[n] = ab; decodeSfx(n); }).catch(() => {})); // se descargan al abrir la pantalla
  function startAudio() {
    if (actx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) { actx = new AC(); SFX.forEach(decodeSfx); decodeMusic(); }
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
    const speaking = (audio && !audio.paused && !audio.ended) || (canSpeak && speechSynthesis.speaking);
    mGain.gain.setTargetAtTime(introState === 'playing' ? 0 : vol * 0.8 * (speaking ? 0.3 : 1), actx.currentTime, 0.6);
  }
  setInterval(musicTick, 400);
  const limited = (ms) => { let t = 0; return (fn) => { const n = performance.now(); if (n - t >= ms) { t = n; fn(); } }; };
  const joinLimit = limited(350), voteLimit = limited(220);
  const joinSfx = () => joinLimit(() => sfx('join' + (1 + Math.floor(Math.random() * 3))));
  const voteSfx = () => voteLimit(() => sfx('vote'));
  // Ejecuta algo con retraso solo si seguimos en la misma pantalla (la voz no debe llegar tarde a otra escena). Sin efectos no hay retraso.
  const later = (fn, ms) => { const k = lastKind; if (!sfxOn() || !ms) return fn(); setTimeout(() => { if (k === lastKind) fn(); }, ms); };
  const unlock = () => { if (!unlocked) { unlocked = true; startAudio(); reportVoices(); } };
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
    else if (sx !== lastSfxTest) { lastSfxTest = sx; sfx('open', 1, true); setTimeout(() => sfx('win', 1, true), 2000); }
    const t = vcfg().test;
    if (lastTest === null) { lastTest = t; return; }
    if (t !== lastTest) { lastTest = t; say('Y el ganador es…', { rate: 0.85 }); }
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
