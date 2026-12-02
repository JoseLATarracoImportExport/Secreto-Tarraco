(() => {
  'use strict';
  const app = document.getElementById('app');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let S = null;                 // último estado recibido del servidor
  let voterId = LS.get('tarraco_voter') || '';
  const selected = {};          // categoría -> nominado elegido (aún sin confirmar)
  let busy = false, celebrate = null, lastHtml = '', lastKey = '', lastKind = '', apiOk = true;
  const prevW = {};             // anchos anteriores de barras, para animar cambios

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
      if (d.voterId && d.voterId !== voterId) { voterId = d.voterId; LS.set('tarraco_voter', voterId); }
      apiOk = true;
    } catch { apiOk = false; }
    document.getElementById('conn').hidden = apiOk;
    refreshing = false;
    render();
    if (again) { again = false; refresh(); }
  }

  function connectEvents() {
    if (!('EventSource' in window)) return;
    const es = new EventSource('/api/events');
    es.addEventListener('v', (e) => { if (!S || String(S.version) !== e.data) refresh(); });
    // EventSource reintenta solo; el sondeo de abajo cubre cualquier hueco.
  }

  // ---------- vistas ----------
  const ic = (d) => `<svg class="ic" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2"><path d="${d}"/></svg>`;
  const IC = { check: ic('M4 10.5l4 4 8-9'), back: ic('M12 4L6 10l6 6'), next: ic('M8 4l6 6-6 6') };
  const TROPHY = `<svg class="trophy" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="M36 14h48v30c0 17-11 30-24 30S36 61 36 44z"/><path d="M36 22H20c0 18 7 29 20 32M84 22h16c0 18-7 29-20 32"/><path d="M54 74h12v16H54zM40 90h40l5 16H35z"/></svg>`;
  const BRAND = `<div class="brand"><img src="/logo.jpg" alt="" width="52" height="53"><span>Tarraco Import Export</span></div>`;
  const initials = (n) => n.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const avatar = (n) => (n.photo ? `<img src="${esc(n.photo)}" alt="" width="400" height="400" loading="lazy">` : `<span class="ini">${esc(initials(n.name))}</span>`);
  const pad = (n) => String(n).padStart(2, '0');

  const loadingView = () => `<div class="view"><div class="spinner" role="status" aria-label="Cargando"></div></div>`;
  const errorView = () => `<div class="full dark"><div class="in">${BRAND}<div class="hero">
    <h1>Sin conexión</h1><p class="wait">No podemos conectar con el servidor. Reintentando automáticamente.</p>
    <button class="cta light" data-act="retry">Reintentar ahora</button></div></div></div>`;

  const welcomeView = () => `<div class="full dark"><div class="in">
    ${BRAND}
    <div class="hero">${TROPHY}<h1>TARRACO<br>AWARDS</h1>
      <div class="copy">
        <p class="lead">¡Bienvenidos a los TARRACO AWARDS!</p>
        <p>Ha llegado el momento de reconocer a los personajes, momentos y leyendas que hacen de Tarraco una empresa única.</p>
        <p>Prepara tu móvil, porque tus votos cuentan.</p>
        <p class="lead">¡Que empiece el espectáculo!</p>
      </div>
      <p class="wait" role="status">La votación se abrirá en cuanto empiece la gala.</p>
    </div></div></div>`;

  function listView() {
    const cats = S.categories;
    const done = cats.filter((c) => c.voted !== null).length;
    const closed = S.status === 'closed';
    return `<div class="view">
      <header class="band"><div class="in">${BRAND}<h1>Tarraco Awards</h1>
        ${closed ? '<p>Votaciones cerradas. Consulta los resultados de cada categoría.</p>'
          : `<p>Tus votos</p><div class="prog"><b>${done}</b><span>de ${cats.length} categorías</span></div>
             <div class="ruler" role="progressbar" aria-valuemin="0" aria-valuemax="${cats.length}" aria-valuenow="${done}"><i style="width:${cats.length ? (done / cats.length) * 100 : 0}%"></i></div>`}
      </div></header>
      <main class="in">${cats.length ? `<ul class="cats">${cats.map((c, i) => `
        <li><button class="cat ${c.voted !== null ? 'done' : ''}" data-act="open" data-id="${c.id}">
          <span class="n">${pad(i + 1)}</span>
          <span class="t"><b>${esc(c.name)}</b><span>${esc(c.description)}</span></span>
          <span class="st">${closed ? `Resultados ${IC.next}` : c.voted !== null ? `${IC.check} Votada` : `Votar ${IC.next}`}</span>
        </button></li>`).join('')}</ul>` : '<p class="empty">Las categorías aparecerán en unos instantes.</p>'}</main>
    </div>`;
  }

  function voteView(cat) {
    const idx = S.categories.findIndex((c) => c.id === cat.id) + 1;
    const sel = cat.nominees.find((n) => n.id === selected[cat.id]);
    return `<div class="view">
      <header class="band"><div class="in"><button class="back" data-act="home">${IC.back} Categorías</button>
        <p class="kicker">Categoría ${idx} de ${S.categories.length}</p><h1>${esc(cat.name)}</h1><p>${esc(cat.description)}</p></div></header>
      <main class="in"><div class="nominees n${cat.nominees.length}">${cat.nominees.map((n) => `
        <button class="nom ${sel && sel.id === n.id ? 'sel' : ''}" data-act="select" data-id="${n.id}" ${busy ? 'disabled' : ''} aria-pressed="${!!(sel && sel.id === n.id)}">
          <span class="tick">${IC.check}</span><span class="pic">${avatar(n)}</span><span class="nm">${esc(n.name)}</span>
        </button>`).join('')}</div></main>
      <div class="dock"><div class="in"><button class="cta" data-act="confirm" ${!sel || busy ? 'disabled' : ''}>
        ${busy ? 'Guardando tu voto…' : sel ? `Confirmar voto por ${esc(sel.name)}` : 'Elige a tu favorito'}</button></div></div>
    </div>`;
  }

  function celebrateView() {
    return `<div class="full dark"><div class="in"><div class="hero">${TROPHY}
      <h1 style="font-size:clamp(2.4rem,12vw,3.6rem)">¡Voto registrado!</h1><p class="wait" style="font-size:1.2rem;color:#fff">Tu voto ya forma parte de los Tarraco Awards.</p>
      <button class="cta light" data-act="results">Ver resultados</button></div></div></div>`;
  }

  function resultsView(cat) {
    const top = Math.max(...cat.nominees.map((n) => n.votes));
    const leaders = cat.nominees.filter((n) => top > 0 && n.votes === top).length;
    const closed = S.status === 'closed';
    const tag = (n) => (top > 0 && n.votes === top ? (closed ? (leaders > 1 ? 'Empate' : 'Ganador') : 'En cabeza') : '');
    const nextCat = S.status === 'open' ? S.categories.find((c) => c.voted === null && c.id !== cat.id) : null;
    return `<div class="view">
      <header class="band"><div class="in"><button class="back" data-act="home">${IC.back} Categorías</button>
        <p class="kicker">${closed ? 'Resultado final' : '<span class="live"><i></i> Resultados en directo</span>'}</p><h1>${esc(cat.name)}</h1></div></header>
      <main class="in"><ul class="res">${cat.nominees.map((n) => `
        <li class="${top > 0 && n.votes === top ? 'lead' : ''}">
          <span class="rpic">${avatar(n)}</span>
          <div><span class="rn">${esc(n.name)}${cat.voted === n.id ? '<span class="you">Tu voto</span>' : ''}</span>
            ${tag(n) ? `<span class="tag">${tag(n)}</span> ` : ''}<span class="pct">${n.pct} %</span>
            <div class="bar"><i data-k="${cat.id}-${n.id}" data-w="${n.pct}" style="width:${prevW[cat.id + '-' + n.id] || 0}%"></i></div></div>
          <span class="big">${n.votes}</span>
        </li>`).join('')}</ul>
        <p class="total">${cat.total} ${cat.total === 1 ? 'voto' : 'votos'} en total</p></main>
      <div class="dock"><div class="in">${nextCat
        ? `<button class="cta" data-act="open" data-id="${nextCat.id}">Siguiente categoría ${IC.next}</button>`
        : `<button class="cta line" data-act="home">Volver al listado</button>`}</div></div>
    </div>`;
  }

  // ---------- render ----------
  const route = () => { const m = location.hash.match(/^#\/c\/(\d+)$/); return m ? Number(m[1]) : null; };

  function render() {
    let html, kind;
    if (!S) { html = apiOk ? loadingView() : errorView(); kind = apiOk ? 'load' : 'err'; }
    else if (S.status === 'off') { html = welcomeView(); kind = 'welcome'; }
    else {
      const id = route();
      const cat = id && S.categories.find((c) => c.id === id);
      if (cat && celebrate === cat.id) { html = celebrateView(); kind = 'celebrate' + id; }
      else if (cat) { html = cat.results ? resultsView(cat) : voteView(cat); kind = (cat.results ? 'res' : 'vote') + id; }
      else { html = listView(); kind = 'list'; }
    }
    if (html === lastHtml) return;
    lastHtml = html;
    const y = window.scrollY;
    app.innerHTML = html;
    if (kind !== lastKind) { lastKind = kind; app.firstElementChild.classList.add('enter'); }
    const bars = app.querySelectorAll('.bar i[data-w]');
    if (bars.length) requestAnimationFrame(() => requestAnimationFrame(() => bars.forEach((b) => {
      b.style.width = b.dataset.w + '%';
      prevW[b.dataset.k] = Number(b.dataset.w);
    })));
    window.scrollTo(0, y);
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

  function confetti() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const fx = document.getElementById('fx');
    const colors = ['#008996', '#ffffff', '#c3d3dc', '#284559'];
    for (let i = 0; i < 60; i++) {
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
      celebrate = catId;
      busy = false;
      await refresh();
      confetti();
    } catch (e) {
      busy = false;
      if (e.status) { toast(e.message); await refresh(); }
      else toast('No se ha podido registrar tu voto. Comprueba la conexión y vuelve a pulsar.');
      render();
    }
  }

  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const id = Number(el.dataset.id);
    switch (el.dataset.act) {
      case 'open': location.hash = '#/c/' + id; window.scrollTo(0, 0); break;
      case 'home': location.hash = ''; window.scrollTo(0, 0); break;
      case 'select': { const c = route(); if (c && !busy) { selected[c] = id; render(); } break; }
      case 'confirm': { const c = route(); if (c) vote(c); break; }
      case 'results': celebrate = null; render(); window.scrollTo(0, 0); break;
      case 'retry': refresh(); break;
    }
  });
  window.addEventListener('hashchange', () => { celebrate = null; render(); });
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 5000);

  refresh();
  connectEvents();
})();
