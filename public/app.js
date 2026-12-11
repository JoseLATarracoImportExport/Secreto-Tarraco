(() => {
  'use strict';
  // Modo ligero para móviles flojos: fondo quieto, sin rayos giratorios ni destellos y menos confeti (clase .lite en fan.css).
  // Se activa por: pocos núcleos/memoria, «reducir movimiento», ?lite=1 (guardado; ?lite=0 lo quita) o porque la página va a menos de ~40 fps al abrirla.
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const qLite = new URLSearchParams(location.search).get('lite');
  if (qLite === '0' || qLite === '1') lsSet('lite', qLite);
  let LITE = lsGet('lite') === '1' || (lsGet('lite') !== '0' && ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 3 || matchMedia('(prefers-reduced-motion: reduce)').matches));
  const goLite = () => { LITE = true; document.documentElement.classList.add('lite'); };
  if (LITE) goLite();
  else if (lsGet('lite') !== '0') addEventListener('load', () => setTimeout(() => { // sonda de fluidez: cuenta fotogramas durante 1,5 s
    let f = 0; const t0 = performance.now();
    const tick = (t) => { f++; if (t - t0 < 1500) requestAnimationFrame(tick); else if (!document.hidden && f / ((t - t0) / 1000) < 40) { goLite(); lsSet('lite', '1'); } };
    requestAnimationFrame(tick);
  }, 800));
  const app = document.getElementById('app');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Idioma: español por defecto; el botón ES/EN (o ?lang=en) lo cambia y se recuerda en este móvil. Los textos de la web están en español y
  // aquí se traducen por su texto; los nombres de premios y nominados son datos de la gala y no se traducen.
  const qLang = new URLSearchParams(location.search).get('lang');
  if (qLang === 'es' || qLang === 'en') LS.set('lang', qLang);
  let EN = LS.get('lang') === 'en';
  const DICT = {
    'Cargando': 'Loading', 'Sin conexión': 'No connection',
    'No podemos conectar con el servidor. Reintentando automáticamente.': 'We cannot reach the server. Retrying automatically.',
    'Reintentar ahora': 'Retry now', 'Sin conexión con el servidor… reintentando': 'No connection to the server… retrying',
    '¡Bienvenidos a los TARRACO AWARDS!': 'Welcome to the TARRACO AWARDS!',
    'Ha llegado el momento de reconocer a los personajes, momentos y leyendas que hacen de Tarraco una empresa única.': 'The time has come to recognise the characters, moments and legends that make Tarraco a one-of-a-kind company.',
    'Prepara tu móvil, porque tus votos cuentan.': 'Get your phone ready, because your votes count.',
    '¡Que empiece el espectáculo!': 'Let the show begin!',
    'La gala empezará en unos instantes.': 'The gala will start in a few moments.',
    '¡Estás dentro!': "You're in!", 'conectados': 'connected', 'persona conectada': 'person connected', 'personas conectadas': 'people connected',
    'votación': 'vote', 'votaciones': 'votes', 'por delante': 'ahead',
    'Mantén esta pantalla abierta. La primera ronda empieza enseguida': 'Keep this screen open. The first round starts shortly',
    'Elige a tu favorito': 'Pick your favourite', 'Mantener mi voto': 'Keep my vote', 'Confirmar voto por': 'Confirm vote for',
    'Ronda': 'Round', 'de': 'of', 'nominados': 'nominees', 'atentos a la pantalla': 'watch the screen', 'Nominado': 'Nominee',
    'Guardando tu voto…': 'Saving your vote…', '¡Voto enviado!': 'Vote sent!', 'ya han votado': 'have already voted',
    'Esperando a los demás': 'Waiting for the others', 'Cambiar mi voto': 'Change my vote',
    'Votación cerrada': 'Voting closed', 'voto recibido': 'vote received', 'votos recibidos': 'votes received',
    'Tu voto está dentro.': 'Your vote is in.', 'No has votado en esta ronda.': "You didn't vote in this round.",
    'Atentos a la pantalla, el resultado está al caer': 'Watch the screen, the result is coming up',
    'Tu voto': 'Your vote', '¡Empate!': "It's a tie!", '¡Y el ganador es…!': 'And the winner is…!', 'voto': 'vote', 'votos': 'votes',
    '¡Tu voto ha ganado!': 'Your vote won!', 'Nadie ha votado en esta ronda': 'Nobody voted in this round',
    'Resultado': 'Result', '¿Quién se lleva el premio?': 'Who takes the prize?', 'votos en total': 'votes in total', 'voto en total': 'vote in total',
    'no has votado': "you didn't vote", 'Preparando la siguiente ronda': 'Preparing the next round', 'Se acerca el final': 'The finale is near',
    'Los ganadores': 'The winners', 'Gracias por hacer grande esta gala.': 'Thanks for making this gala great.', 'Sin votos': 'No votes',
    'Los resultados aparecerán en unos instantes.': 'The results will appear in a few moments.', 'y': 'and',
    'No se ha podido registrar tu voto. Comprueba la conexión y vuelve a pulsar.': 'Your vote could not be registered. Check your connection and tap again.',
    'La votación está cerrada.': 'Voting is closed.', 'La votación aún no ha empezado.': 'Voting has not started yet.',
    'Esa votación ya no está abierta.': 'That vote is no longer open.', 'Nominado no válido.': 'Invalid nominee.',
    'Ya has votado en esta categoría.': 'You have already voted in this category.',
    'Error del servidor': 'Server error',
  };
  const t = (es) => (EN && DICT[es]) || es;
  const setLangUi = () => {
    document.documentElement.lang = EN ? 'en' : 'es';
    document.getElementById('conn').textContent = t('Sin conexión con el servidor… reintentando');
    document.querySelectorAll('#lang button').forEach((b) => b.classList.toggle('on', (b.dataset.l === 'en') === EN));
  };

  let booted = false;           // false hasta pintar la primera pantalla real: tras un F5 el resultado ya revelado sale quieto, sin repetir la animación
  let S = null;                 // último estado recibido del servidor
  let voterId = LS.get('tarraco_voter') || '';
  const selected = {};          // categoría -> nominado elegido (aún sin confirmar)
  const editing = {};           // categoría -> true si el votante está cambiando su voto
  let busy = false, lastHtml = '', lastSig = '', lastKey = '', lastKind = '', apiOk = true, offset = 0, lastCat = null;
  const prevW = {}, prevV = {}, fired = new Set(), timerTotal = {};

  // ---------- red ----------
  async function api(url, opt = {}, tries = 1) {
    let last;
    for (let i = 0; i < tries; i++) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 8000);
      try {
        const r = await fetch(url, {
          ...opt, signal: ctl.signal, cache: 'no-store', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-Voter': voterId },
        });
        clearTimeout(t);
        const data = await r.json().catch(() => ({}));
        if (r.ok) return data;
        const e = new Error(data.error || 'Error del servidor');
        e.status = r.status;
        e.code = data.code;
        if (r.status < 500) throw e;
        last = e;
      } catch (e) {
        clearTimeout(t);
        if (e.status && e.status < 500) throw e;
        last = e;
      }
      if (i < tries - 1) await sleep(500 * (i + 1) * (i + 1));
    }
    throw last;
  }

  let refreshing = false, again = false;
  async function refresh() {
    if (refreshing) { again = true; return; }
    refreshing = true;
    try {
      const d = await api('/api/state', {}, 3);
      S = d;
      offset = d.now - Date.now(); // reloj del servidor para la cuenta atrás
      if (d.voterId && d.voterId !== voterId) { voterId = d.voterId; LS.set('tarraco_voter', voterId); }
      const cid = d.round ? d.round.category.id : null;
      if (cid !== lastCat) { // ronda nueva: se olvida lo elegido en la anterior
        for (const k of Object.keys(selected)) delete selected[k];
        for (const k of Object.keys(editing)) delete editing[k];
        delete prevV.pv; // el contador "N han votado" de la ronda nueva arranca desde 0, no desde el de la anterior
        lastCat = cid;
      }
      apiOk = true;
    } catch { apiOk = false; }
    document.getElementById('conn').hidden = apiOk;
    refreshing = false;
    render();
    if (again) { again = false; refresh(); }
  }

  function connectEvents() {
    if (!('EventSource' in window)) return;
    const es = new EventSource('/api/events?v=' + encodeURIComponent(voterId)); // el stream abierto cuenta como "conectado"
    es.addEventListener('v', (e) => { if (!S || String(S.version) !== e.data) refresh(); });
    // EventSource reintenta solo; el sondeo de abajo cubre cualquier hueco.
  }

  // ---------- vistas ----------
  const ic = (d) => `<svg class="ic" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2"><path d="${d}"/></svg>`;
  const IC = { check: ic('M4 10.5l4 4 8-9') };
  const TROPHY = `<span class="trophy-wrap"><svg class="trophy" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path pathLength="1" d="M36 14h48v30c0 17-11 30-24 30S36 61 36 44z"/><path pathLength="1" d="M36 22H20c0 18 7 29 20 32M84 22h16c0 18-7 29-20 32"/><path pathLength="1" d="M54 74h12v16H54zM40 90h40l5 16H35z"/></svg></span>`;
  const CROWN = `<svg viewBox="0 0 64 40" width="44" height="28" fill="currentColor"><path d="M4 10l14 12L32 4l14 18 14-12-6 28H10z"/></svg>`;
  const LOCK = `<span class="trophy-wrap"><svg class="trophy" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path pathLength="1" d="M30 54h60v46H30z"/><path pathLength="1" d="M42 54V40a18 18 0 0136 0v14"/><path pathLength="1" d="M60 70v12"/></svg></span>`;
  const EMBLEM = `<div class="emblem"><span class="ring"></span><img src="/logo-sm.jpg" alt="Tarraco Import Export" width="118" height="121"></div>`;
  const DOTS = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>';
  const initials = (n) => n.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '·';
  // El navegador bloquea vibrate hasta que el usuario toca la página (error de consola en móviles que entran tarde)
  const vib = (p) => { try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(p); } catch {} };
  const avatar = (n) => (n.photo ? `<img src="${esc(n.photo)}" alt="" width="400" height="500" loading="lazy">` : `<span class="ini">${esc(initials(n.name))}</span>`);
  const st = (i) => `style="--i:${i}"`;
  const plural = (n, a, b) => (n === 1 ? a : b);
  // Datos de la gala (premio, texto, comentario) en inglés si hay y se ha elegido EN; si no, el original en español
  const cname = (c) => (EN && c.name_en) || c.name, cdesc = (c) => (EN && c.description_en) || c.description, ccom = (n) => (EN && n.comment_en) || n.comment;
  const rnd = (r) => (EN ? `Round ${r.index} of ${r.total}` : `Ronda ${r.index} de ${r.total}`);

  const loadingView = () => `<div class="view"><div class="spinner" role="status" aria-label="${t('Cargando')}"></div></div>`;
  const errorView = () => `<div class="full"><div class="in">${EMBLEM}<h1 class="metal">${t('Sin conexión')}</h1><p class="wait">${t('No podemos conectar con el servidor. Reintentando automáticamente.')}</p>
    <button class="cta light" data-act="retry" style="max-width:320px;margin-top:22px">${t('Reintentar ahora')}</button></div></div>`;

  const welcomeView = () => `<div class="full welcome"><div class="in">
    <div class="stag" ${st(0)}>${EMBLEM}</div>
    <p class="presents stag" ${st(1)}>Tarraco Import Export</p>
    <h1 class="metal stag" ${st(2)}>TARRACO<br>AWARDS</h1>
    <div class="stag" ${st(3)}>${TROPHY}</div>
    <div class="copy">
      <p class="lead stag" ${st(5)}>${t('¡Bienvenidos a los TARRACO AWARDS!')}</p>
      <p class="stag" ${st(7)}>${t('Ha llegado el momento de reconocer a los personajes, momentos y leyendas que hacen de Tarraco una empresa única.')}</p>
      <p class="stag" ${st(9)}>${t('Prepara tu móvil, porque tus votos cuentan.')}</p>
      <p class="lead stag" ${st(11)}>${t('¡Que empiece el espectáculo!')}</p>
    </div>
    <p class="wait stag" ${st(13)} role="status">${t('La gala empezará en unos instantes.')}</p>
  </div></div>`;

  // Sala de espera: "estás dentro" + cuántos hay conectados (anónimo)
  const lobbyView = () => `<div class="full lobby"><div class="in">
    <div class="stag" ${st(0)}>${EMBLEM}</div>
    <p class="presents stag" ${st(1)}>${t('¡Estás dentro!')}</p>
    <div class="count stag" ${st(2)} data-v="${S.present}" role="status" aria-label="${S.present} ${t('conectados')}">${prevV.present ?? 0}</div>
    <p class="count-l stag" ${st(3)}>${t(plural(S.present, 'persona conectada', 'personas conectadas'))}</p>
    <p class="wait stag" ${st(4)}>${S.rounds ? `${S.rounds} ${t(plural(S.rounds, 'votación', 'votaciones'))} ${t('por delante')}. ` : ''}${t('Mantén esta pantalla abierta. La primera ronda empieza enseguida')} ${DOTS}</p>
  </div></div>`;

  const timerHtml = (r) => (r.endsAt
    ? `<div class="timer" data-end="${r.endsAt}" data-ms="${r.durationMs || 0}" aria-hidden="true"><span class="tn">--</span><span class="tbar"><i></i></span></div>` : '');
  const ctaLabel = (r, sel) => (!sel ? t('Elige a tu favorito') : sel.id === r.voted ? t('Mantener mi voto') : t('Confirmar voto por') + ' ' + sel.name);

  // Presentación: primero el premio y luego cada nominado, uno a uno (lo dirige el admin). Aún no se puede votar.
  function presentView() {
    const r = S.round, cat = r.category, i = r.presIdx, n = r.nominees[i], tot = r.nominees.length;
    if (i < 0 || !n) return `<div class="full pres intro"><div class="in">
      <p class="kicker stag" ${st(0)}>${rnd(r)}</p>
      <div class="stag" ${st(1)}>${TROPHY}</div>
      <h1 class="metal stag" ${st(2)}>${esc(cname(cat))}</h1>
      ${cdesc(cat) ? `<p class="pdesc stag" ${st(3)}>${esc(cdesc(cat))}</p>` : ''}
      <p class="wait stag" ${st(4)}>${tot} ${t('nominados')} · ${t('atentos a la pantalla')} ${DOTS}</p>
    </div></div>`;
    return `<div class="full pres"><div class="in">
      <p class="kicker stag" ${st(0)}>${esc(cname(cat))}</p>
      <p class="pk stag" ${st(1)}>${t('Nominado')} ${i + 1} ${t('de')} ${tot}</p>
      <div class="pbig" aria-hidden="true"><span class="rays"></span><span class="pic">${avatar(n)}</span></div>
      <h1 class="metal pname ${n.name.length > 26 ? 'long' : ''} stag" ${st(3)}>${esc(n.name)}</h1>
      ${ccom(n) ? `<p class="pcom stag" ${st(4)}>${esc(ccom(n))}</p>` : ''}
      <div class="pdots" aria-hidden="true">${r.nominees.map((_, k) => `<i class="${k === i ? 'on' : k < i ? 'done' : ''}"></i>`).join('')}</div>
    </div></div>`;
  }

  // Todo cabe en una pantalla: cabecera + cuadrícula de nominados que se reparte el alto + botón.
  function roundView() {
    const r = S.round, cat = r.category;
    const sel = r.nominees.find((n) => n.id === selected[cat.id]);
    return `<div class="view rd">
      <header class="rhead in">
        <div class="rtop"><p class="kicker">${rnd(r)}</p>${timerHtml(r)}</div>
        <h1 class="metal">${esc(cname(cat))}</h1>
        ${cdesc(cat) ? `<p class="rdesc">${esc(cdesc(cat))}</p>` : ''}
      </header>
      <main class="in rmain"><div class="nominees n${r.nominees.length} ${sel ? 'has-sel' : ''}">${r.nominees.map((n, i) => `
        <button class="nom ${sel && sel.id === n.id ? 'sel' : ''}" ${st(i)} data-act="select" data-id="${n.id}" ${busy ? 'disabled' : ''} aria-pressed="${!!(sel && sel.id === n.id)}">
          <span class="tick">${IC.check}</span><span class="pic">${avatar(n)}</span><span class="nm">${esc(n.name)}${ccom(n) ? `<small class="cm">${esc(ccom(n))}</small>` : ''}</span>
        </button>`).join('')}</div></main>
      <div class="dock"><div class="in"><button class="cta" data-act="confirm" ${!sel || busy ? 'disabled' : ''}>
        <span class="ct">${busy ? t('Guardando tu voto…') : esc(ctaLabel(r, sel))}</span></button></div></div>
    </div>`;
  }

  // Ya he votado: confirmación + cuántos llevan votado (sin decir a quién)
  function votedView() {
    const r = S.round, mine = r.nominees.find((n) => n.id === r.voted), p = r.progress;
    const pct = p.present ? Math.min(100, Math.round((p.voted / p.present) * 100)) : 0;
    return `<div class="full voted"><div class="in">
      <div class="top-timer">${timerHtml(r)}</div>
      <div class="mine stag" ${st(0)}><span class="pic">${avatar(mine)}</span><span class="tick">${IC.check}</span></div>
      <h1 class="metal stag" ${st(1)}>${t('¡Voto enviado!')}</h1>
      <p class="lead2 stag" ${st(2)}>${esc(mine.name)}</p>
      <p class="kicker stag" ${st(3)}>${esc(cname(r.category))}</p>
      <div class="prog2 stag" ${st(4)} role="status">
        <p><b data-v="${p.voted}" data-k="pv">${prevV.pv ?? 0}</b> ${t('de')} <span class="pn">${p.present}</span> ${t('ya han votado')}</p>
        <span class="tbar"><i style="transform:scaleX(${pct / 100})"></i></span>
      </div>
      <p class="wait stag" ${st(5)}>${t('Esperando a los demás')} ${DOTS}</p>
      ${S.allowChange ? `<button class="cta line slim stag" ${st(6)} data-act="change">${t('Cambiar mi voto')}</button>` : ''}
    </div></div>`;
  }

  function lockedView() {
    const r = S.round, mine = r.voted !== null;
    return `<div class="full locked"><div class="in">
      <div class="stag" ${st(0)}>${LOCK}</div>
      <h1 class="metal stag" ${st(1)}>${t('Votación cerrada')}</h1>
      <p class="lead2 stag" ${st(2)}>${esc(cname(r.category))}</p>
      <p class="stag" ${st(3)}>${r.progress.voted} ${t(plural(r.progress.voted, 'voto recibido', 'votos recibidos'))}. ${mine ? t('Tu voto está dentro.') : t('No has votado en esta ronda.')}</p>
      <p class="wait stag" ${st(4)}>${t('Atentos a la pantalla, el resultado está al caer')} ${DOTS}</p>
    </div></div>`;
  }

  // Un solo ganador por premio (varios solo si empatan). Va en grande; el resto, en filas compactas.
  function revealView() {
    const r = S.round, cat = r.category;
    const list = r.nominees.slice().sort((a, b) => b.votes - a.votes);
    const win = list.filter((n) => r.winners.includes(n.id)), rest = list.filter((n) => !r.winners.includes(n.id));
    const tie = win.length > 1;
    const mine = r.nominees.find((n) => n.id === r.voted);
    const row = (n, i) => `<li ${st(i)}>
        <span class="rpic">${avatar(n)}</span>
        <div><span class="rn">${esc(n.name)}${r.voted === n.id ? '<span class="you">' + t('Tu voto') + '</span>' : ''}</span>
          <span class="pct">${n.pct} %</span>
          <div class="bar"><i data-k="${cat.id}-${n.id}" data-w="${n.pct}" style="width:${prevW[cat.id + '-' + n.id] || 0}%"></i></div></div>
        <span class="big" data-k="${cat.id}-${n.id}" data-v="${n.votes}">${prevV[cat.id + '-' + n.id] ?? 0}</span>
      </li>`;
    const hero = win.length ? `<section class="hero-win ${tie ? 'tie' : ''}" aria-live="polite">
        <span class="rays" aria-hidden="true"></span>
        <p class="win-kicker">${tie ? t('¡Empate!') : t('¡Y el ganador es…!')}</p>
        <div class="win-pics">${win.map((n) => `<div class="wp"><span class="crown" aria-hidden="true">${CROWN}</span><span class="pic">${avatar(n)}</span></div>`).join('')}</div>
        <h2 class="metal win-name">${win.map((n) => esc(n.name)).join(' <i>' + t('y') + '</i> ')}</h2>
        <p class="win-stat"><b data-k="w${cat.id}" data-v="${win[0].votes}">${prevV['w' + cat.id] ?? 0}</b> ${t(plural(win[0].votes, 'voto', 'votos'))} · ${win[0].pct} %${win.some((n) => n.id === r.voted) ? ' · <span class="you-w">' + t('¡Tu voto ha ganado!') + '</span>' : ''}</p>
      </section>` : `<p class="win-kicker none">${t('Nadie ha votado en esta ronda')}</p>`;
    return `<div class="view rv ${win.length ? 'has-win' : ''}">
      ${win.length ? `<div class="sus" aria-hidden="true"><p class="kicker">${t('Resultado')} · ${rnd(r)}</p><h2 class="metal sus-cat">${esc(cname(cat))}</h2><div class="sus-q"><i></i><i></i><i></i><b>?</b></div><p class="sus-t">${t('¿Quién se lleva el premio?')}</p></div>` : ''}
      <header class="head"><div class="in"><p class="kicker">${t('Resultado')} · ${rnd(r)}</p><h1 class="metal">${esc(cname(cat))}</h1></div></header>
      <main class="in">${hero}
        <ul class="res">${(win.length ? rest : list).map(row).join('')}</ul>
        <p class="total">${r.votes} ${t(plural(r.votes, 'voto', 'votos'))} ${EN ? 'in total' : 'en total'}${mine ? '' : ' · ' + t('no has votado')}</p>
        <p class="wait2">${t(S.round.index < S.round.total ? 'Preparando la siguiente ronda' : 'Se acerca el final')} ${DOTS}</p></main>
    </div>`;
  }

  function finalView() {
    const w = S.winners || [];
    return `<div class="full fin"><div class="in">
      <div class="stag" ${st(0)}>${TROPHY}</div>
      <h1 class="metal stag" ${st(1)}>${t('Los ganadores')}</h1>
      <p class="lead2 stag" ${st(2)}>${t('Gracias por hacer grande esta gala.')}</p>
      ${w.length ? `<ul class="wins">${w.map((x, i) => `
        <li class="stag" ${st(i + 3)}><span class="rpic">${x.winners[0] ? avatar(x.winners[0]) : '<span class="ini">–</span>'}</span>
          <div><span class="wk">${esc(cname(x.category))}</span><b>${x.winners.length ? x.winners.map((n) => esc(n.name)).join(' ' + t('y') + ' ') : t('Sin votos')}</b></div></li>`).join('')}</ul>`
        : `<p class="stag" style="--i:3">${t('Los resultados aparecerán en unos instantes.')}</p>`}
    </div></div>`;
  }

  // ---------- render ----------
  function render() {
    let html, kind;
    if (!S) { html = apiOk ? loadingView() : errorView(); kind = apiOk ? 'load' : 'err'; }
    else if (S.phase === 'off') { html = welcomeView(); kind = 'welcome'; }
    else if (S.phase === 'lobby') { html = lobbyView(); kind = 'lobby'; }
    else if (S.phase === 'final') { html = finalView(); kind = 'final'; }
    else {
      const r = S.round, id = r.category.id;
      if (S.phase === 'present') { html = presentView(); kind = 'present' + id + ':' + r.presIdx; }
      else if (S.phase === 'round') {
        const done = r.voted !== null && !editing[id];
        html = done ? votedView() : roundView(); kind = (done ? 'voted' : 'round') + id + (done && S.allowChange ? 'c' : '');
      } else if (S.phase === 'locked') { html = lockedView(); kind = 'locked' + id; }
      else { html = revealView(); kind = 'reveal' + id; }
    }
    // Resultado: mientras no cambien los votos no se repinta (un repintado a mitad del suspense lo cortaría y enseñaría el ganador antes de tiempo)
    if (kind.startsWith('reveal')) { const sig = kind + JSON.stringify(S.round.nominees.map((n) => [n.id, n.votes])); if (sig === lastSig) return; lastSig = sig; } else lastSig = '';
    if (S && S.round && /^(present|round|voted)/.test(kind)) fired.delete('reveal' + S.round.category.id); // premio relanzado: su próxima revelación vuelve a celebrarse
    if (html === lastHtml) return;
    // "Voto enviado": con cada voto ajeno solo cambia el contador. Se actualiza en sitio; repintar todo destruiría el
    // botón "Cambiar mi voto" y un toque que lo pille en ese instante se perdería.
    if (kind === lastKind && kind.startsWith('voted') && patchVoted()) { lastHtml = html; return; }
    lastHtml = html;
    app.innerHTML = html;
    if (kind !== lastKind) {
      const reloaded = !booted && kind.startsWith('reveal'); if (kind !== 'load' && kind !== 'err') booted = true;
      lastKind = kind;
      if (reloaded) fired.add(kind); else app.firstElementChild.classList.add('enter');
      window.scrollTo(0, 0);
      if (kind === 'final') { fired.add(kind); confetti(140); }
      else if (kind.startsWith('reveal') && S.round.winners.length && !fired.has(kind)) { fired.add(kind); celebrateWin(); }
    }
    const bars = app.querySelectorAll('.bar i[data-w]');
    if (bars.length) requestAnimationFrame(() => requestAnimationFrame(() => bars.forEach((b) => {
      b.style.width = b.dataset.w + '%';
      prevW[b.dataset.k] = Number(b.dataset.w);
    })));
    animateCounts();
    tickTimer();
  }

  // Cifras que cuentan hacia arriba (data-v = valor final)
  function animateCounts() {
    app.querySelectorAll('[data-v]').forEach((el) => {
      const to = Number(el.dataset.v), from = Number(el.textContent) || 0, k = el.dataset.k || 'present';
      prevV[k] = to;
      if (from === to) return;
      el.classList.add('bump');
      const t0 = performance.now(), dur = 900, run = (el._run = (el._run || 0) + 1); // una animación viva por cifra: las anteriores se cancelan
      const tick = (t) => {
        if (el._run !== run) return;
        const p = Math.min(1, (t - t0) / dur);
        el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(tick); else el.textContent = to;
      };
      requestAnimationFrame(tick);
    });
  }

  function patchVoted() {
    const box = app.querySelector('.voted .prog2'), r = S.round;
    if (!box || !r) return false;
    const p = r.progress, pct = p.present ? Math.min(100, Math.round((p.voted / p.present) * 100)) : 0;
    box.querySelector('.pn').textContent = p.present;
    box.querySelector('.tbar i').style.transform = `scaleX(${pct / 100})`;
    box.querySelector('b[data-v]').dataset.v = p.voted;
    animateCounts();
    return true;
  }

  // Cuenta atrás con el reloj del servidor; solo toca el texto y la barra (no repinta la vista).
  function tickTimer() {
    const el = app.querySelector('.timer[data-end]');
    if (!el || !S) return;
    const end = Number(el.dataset.end), left = Math.max(0, end - (Date.now() + offset));
    const tot = Number(el.dataset.ms) || (timerTotal[end] ||= Math.max(left, 1000)); // duración real que manda el servidor
    el.querySelector('.tn').textContent = Math.ceil(left / 1000);
    el.querySelector('.tbar i').style.transform = `scaleX(${Math.min(1, left / tot)})`;
    el.classList.toggle('low', left <= 5000);
  }
  setInterval(tickTimer, 250);

  // Selección sin repintar: así las transiciones (halo, escala, atenuado) se animan.
  function patchSelection(catId) {
    const r = S.round, box = app.querySelector('.nominees');
    if (!box) return render();
    const sel = r.nominees.find((n) => n.id === selected[catId]);
    box.classList.toggle('has-sel', !!sel);
    box.querySelectorAll('.nom').forEach((el) => {
      const on = sel && Number(el.dataset.id) === sel.id;
      el.classList.toggle('sel', !!on);
      el.setAttribute('aria-pressed', String(!!on));
    });
    const cta = app.querySelector('[data-act=confirm]');
    cta.disabled = !sel;
    cta.firstElementChild.textContent = ctaLabel(r, sel);
    vib(12);
    lastHtml = roundView();
  }

  // ---------- acciones ----------
  let toastT;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 4500);
  }

  function celebrateWin() { // todo cae tras los 3 s de suspense (ver .sus en fan.css)
    setTimeout(() => vib([60, 40, 60, 40, 140]), 2000);
    setTimeout(() => { const fl = document.createElement('div'); fl.className = 'flash'; document.body.appendChild(fl); setTimeout(() => fl.remove(), 1200); confetti(130); }, 2000);
    setTimeout(() => confetti(100), 4500);
    setTimeout(() => confetti(70), 5700);
  }

  function confetti(n = 80) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (LITE) n = Math.ceil(n / 3);
    const fx = document.getElementById('fx');
    const colors = ['#008996', '#ffffff', '#7ed3dc', '#c3d3dc', '#284559'];
    for (let i = 0; i < n; i++) {
      const p = document.createElement('i');
      p.style.left = Math.random() * 100 + '%';
      p.style.background = colors[i % colors.length];
      p.style.setProperty('--dx', (Math.random() * 160 - 80) + 'px');
      p.style.setProperty('--rot', (Math.random() * 900 - 450) + 'deg');
      p.style.animationDuration = 2.2 + Math.random() * 2 + 's';
      p.style.animationDelay = Math.random() * 0.5 + 's';
      fx.appendChild(p);
      setTimeout(() => p.remove(), 5000);
    }
  }

  async function vote(catId) {
    const nomId = selected[catId];
    if (!nomId || busy) return;
    busy = true;
    render();
    try {
      // El servidor es idempotente: reintentar tras un corte no duplica el voto.
      await api('/api/vote', { method: 'POST', body: JSON.stringify({ categoryId: catId, nomineeId: nomId }) }, 4);
      delete selected[catId];
      editing[catId] = false;
      busy = false;
      vib([40, 30, 60]);
      await refresh();
      const fl = document.createElement('div'); fl.className = 'flash'; document.body.appendChild(fl); setTimeout(() => fl.remove(), 1200);
      confetti(50);
    } catch (e) {
      busy = false;
      if (e.status) { toast(t(e.message)); await refresh(); }
      else toast(t('No se ha podido registrar tu voto. Comprueba la conexión y vuelve a pulsar.'));
      render();
    }
  }

  document.getElementById('lang').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-l]'); if (!b || (b.dataset.l === 'en') === EN) return;
    EN = b.dataset.l === 'en'; LS.set('lang', EN ? 'en' : 'es'); setLangUi();
    lastHtml = ''; lastSig = ''; render(); // mismo estado, otro idioma: se repinta quieto (sin animación de entrada ni celebración)
  });
  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const cid = S && S.round ? S.round.category.id : null;
    switch (el.dataset.act) {
      case 'select': if (cid && !busy) { selected[cid] = Number(el.dataset.id); patchSelection(cid); } break;
      case 'confirm': if (cid) vote(cid); break;
      case 'change': if (cid) { editing[cid] = true; selected[cid] = S.round.voted; render(); } break;
      case 'retry': refresh(); break;
    }
  });
  // Pestaña cerrada de verdad (no solo cambio de app): se avisa para no seguir contando este dispositivo
  window.addEventListener('pagehide', (e) => { if (!e.persisted) try { navigator.sendBeacon('/api/bye'); } catch {} });
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 5000);

  const aur = document.querySelector('.aurora');
  if (aur && !LITE) for (let i = 0; i < 18; i++) { // confeti de fiesta que sube sin parar
    const pt = document.createElement('i');
    pt.className = 'pt';
    pt.style.cssText = 'left:' + (Math.random() * 100).toFixed(1) + '%;--w:' + (5 + Math.random() * 6).toFixed(0) + 'px;--d:' + (9 + Math.random() * 10).toFixed(1) + 's;--dl:' + (-Math.random() * 18).toFixed(1) + 's;--dx:' + (Math.random() * 90 - 45).toFixed(0) + 'px;--c:' + ['#7ed3dc', '#ffffff', '#f4c86e', '#e86aa6', '#008996'][i % 5];
    aur.appendChild(pt);
  }
  if (aur && !LITE) for (let i = 0; i < 16; i++) {
    const sp = document.createElement('i');
    sp.className = 'sp';
    sp.style.cssText = 'left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 100).toFixed(1) + '%;--s:' + (2 + Math.random() * 3).toFixed(1) + 'px;--d:' + (3 + Math.random() * 5).toFixed(1) + 's;--dl:' + (-Math.random() * 8).toFixed(1) + 's';
    aur.appendChild(sp);
  }
  // El stream SSE se abre cuando ya hay respuesta del servidor: así la cookie de identidad ya existe y el
  // dispositivo no cuenta dos veces (uno por /api/state y otro por /api/events) en el contador de conectados.
  // iOS Safari ignora user-scalable=no: el pellizco se bloquea a mano
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((e) => document.addEventListener(e, (ev) => ev.preventDefault()));
  setLangUi();
  refresh().finally(connectEvents);
})();
