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
  const prevW = {}, prevV = {};             // anchos anteriores de barras, para animar cambios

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
  const TROPHY = `<span class="trophy-wrap"><svg class="trophy" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path pathLength="1" d="M36 14h48v30c0 17-11 30-24 30S36 61 36 44z"/><path pathLength="1" d="M36 22H20c0 18 7 29 20 32M84 22h16c0 18-7 29-20 32"/><path pathLength="1" d="M54 74h12v16H54zM40 90h40l5 16H35z"/></svg></span>`;
  const BRAND = `<div class="brand"><img src="/logo.jpg" alt="" width="44" height="45"><span>Tarraco Import Export</span></div>`;
  const EMBLEM = `<div class="emblem"><span class="ring"></span><img src="/logo.jpg" alt="Tarraco Import Export" width="118" height="121"></div>`;
  const initials = (n) => n.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const avatar = (n) => (n.photo ? `<img src="${esc(n.photo)}" alt="" width="400" height="500" loading="lazy">` : `<span class="ini">${esc(initials(n.name))}</span>`);
  const pad = (n) => String(n).padStart(2, '0');
  const st = (i) => `style="--i:${i}"`;

  const loadingView = () => `<div class="view"><div class="spinner" role="status" aria-label="Cargando"></div></div>`;
  const errorView = () => `<div class="full"><div class="in">${EMBLEM}<h1 class="metal">Sin conexión</h1><p class="wait">No podemos conectar con el servidor. Reintentando automáticamente.</p>
    <button class="cta light" data-act="retry" style="max-width:320px;margin-top:22px">Reintentar ahora</button></div></div>`;

  const welcomeView = () => `<div class="full"><div class="in">
    <div class="stag" ${st(0)}>${EMBLEM}</div>
    <p class="presents stag" ${st(1)}>Tarraco Import Export</p>
    <h1 class="metal stag" ${st(2)}>TARRACO<br>AWARDS</h1>
    <div class="stag" ${st(3)}>${TROPHY}</div>
    <div class="copy">
      <p class="lead stag" ${st(5)}>¡Bienvenidos a los TARRACO AWARDS!</p>
      <p class="stag" ${st(7)}>Ha llegado el momento de reconocer a los personajes, momentos y leyendas que hacen de Tarraco una empresa única.</p>
      <p class="stag" ${st(9)}>Prepara tu móvil, porque tus votos cuentan.</p>
      <p class="lead stag" ${st(11)}>¡Que empiece el espectáculo!</p>
    </div>
    <p class="wait stag" ${st(13)} role="status">La votación se abrirá en cuanto empiece la gala.</p>
  </div></div>`;

  function listView() {
    const cats = S.categories;
    const done = cats.filter((c) => c.voted !== null).length;
    const closed = S.status === 'closed';
    return `<div class="view">
      <header class="head"><div class="in">${BRAND}<h1 class="metal">Tarraco Awards</h1>
        ${closed ? '<p>Votaciones cerradas. Consulta los resultados de cada categoría.</p>'
          : `<div class="prog"><b>${done}</b><span>de ${cats.length} categorías votadas</span></div>
             <div class="steps" role="progressbar" aria-valuemin="0" aria-valuemax="${cats.length}" aria-valuenow="${done}">${cats.map((c) => `<i class="${c.voted !== null ? 'on' : ''}"></i>`).join('')}</div>`}
      </div></header>
      <main class="in">${cats.length ? `<ul class="cats">${cats.map((c, i) => `
        <li class="stag" ${st(i)}><button class="cat ${c.voted !== null ? 'done' : ''}" data-act="open" data-id="${c.id}">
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
      <header class="head"><div class="in"><button class="back" data-act="home">${IC.back} Categorías</button>
        <div class="cat-head"><p class="kicker">Categoría ${idx} de ${S.categories.length}</p><h1 class="metal">${esc(cat.name)}</h1><p>${esc(cat.description)}</p></div></div></header>
      <main class="in"><div class="nominees n${cat.nominees.length} ${sel ? 'has-sel' : ''}">${cat.nominees.map((n, i) => `
        <button class="nom ${sel && sel.id === n.id ? 'sel' : ''}" ${st(i)} data-act="select" data-id="${n.id}" ${busy ? 'disabled' : ''} aria-pressed="${!!(sel && sel.id === n.id)}">
          <span class="tick">${IC.check}</span><span class="pic">${avatar(n)}</span><span class="nm">${esc(n.name)}</span>
        </button>`).join('')}</div></main>
      <div class="dock"><div class="in"><button class="cta" data-act="confirm" ${!sel || busy ? 'disabled' : ''}>
        ${busy ? 'Guardando tu voto…' : sel ? `Confirmar voto por ${esc(sel.name)}` : 'Elige a tu favorito'}</button></div></div>
    </div>`;
  }

  function celebrateView() {
    return `<div class="full celebrate"><div class="in">${TROPHY}
      <h1 class="metal">¡Voto registrado!</h1><p>Tu voto ya forma parte de los Tarraco Awards.</p>
      <button class="cta light" data-act="results" style="max-width:320px;margin-top:26px">Ver resultados</button></div></div>`;
  }

  function resultsView(cat) {
    const top = Math.max(...cat.nominees.map((n) => n.votes));
    const leaders = cat.nominees.filter((n) => top > 0 && n.votes === top).length;
    const closed = S.status === 'closed';
    const tag = (n) => (top > 0 && n.votes === top ? (closed ? (leaders > 1 ? 'Empate' : 'Ganador') : 'En cabeza') : '');
    const nextCat = S.status === 'open' ? S.categories.find((c) => c.voted === null && c.id !== cat.id) : null;
    return `<div class="view">
      <header class="head"><div class="in"><button class="back" data-act="home">${IC.back} Categorías</button>
        <div class="cat-head"><p class="kicker">${closed ? 'Resultado final' : '<span class="live"><i></i> Resultados en directo</span>'}</p><h1 class="metal">${esc(cat.name)}</h1></div></div></header>
      <main class="in"><ul class="res">${cat.nominees.map((n, i) => `
        <li class="${top > 0 && n.votes === top ? 'lead' : ''}" ${st(i)}>
          <span class="rpic">${avatar(n)}</span>
          <div><span class="rn">${esc(n.name)}${cat.voted === n.id ? '<span class="you">Tu voto</span>' : ''}</span>
            ${tag(n) ? `<span class="tag">${tag(n)}</span> ` : ''}<span class="pct">${n.pct} %</span>
            <div class="bar"><i data-k="${cat.id}-${n.id}" data-w="${n.pct}" style="width:${prevW[cat.id + '-' + n.id] || 0}%"></i></div></div>
          <span class="big" data-k="${cat.id}-${n.id}" data-v="${n.votes}">${prevV[cat.id + '-' + n.id] ?? 0}</span>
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
    app.querySelectorAll('.big[data-v]').forEach((el) => {
      const to = Number(el.dataset.v), from = Number(el.textContent) || 0, k = el.dataset.k;
      prevV[k] = to;
      if (from === to) return;
      el.classList.add('bump');
      const t0 = performance.now(), dur = 900;
      const tick = (t) => {
        const p = Math.min(1, (t - t0) / dur);
        el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(tick); else el.textContent = to;
      };
      requestAnimationFrame(tick);
    });
    window.scrollTo(0, y);
  }

  // Selección sin repintar: así las transiciones (halo, escala, atenuado) se animan.
  function patchSelection(catId) {
    const cat = S.categories.find((x) => x.id === catId);
    const box = app.querySelector('.nominees');
    if (!cat || !box) return render();
    const sel = cat.nominees.find((n) => n.id === selected[catId]);
    box.classList.toggle('has-sel', !!sel);
    box.querySelectorAll('.nom').forEach((el) => {
      const on = sel && Number(el.dataset.id) === sel.id;
      el.classList.toggle('sel', !!on);
      el.setAttribute('aria-pressed', String(!!on));
    });
    const cta = app.querySelector('[data-act=confirm]');
    cta.disabled = !sel;
    cta.textContent = sel ? 'Confirmar voto por ' + sel.name : 'Elige a tu favorito';
    try { navigator.vibrate && navigator.vibrate(12); } catch {}
    lastHtml = voteView(cat);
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
    const colors = ['#008996', '#ffffff', '#7ed3dc', '#c3d3dc', '#284559'];
    for (let i = 0; i < 110; i++) {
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
      try { navigator.vibrate && navigator.vibrate([40, 30, 60]); } catch {}
      await refresh();
      const fl = document.createElement('div'); fl.className = 'flash'; document.body.appendChild(fl); setTimeout(() => fl.remove(), 1200);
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
      case 'select': { const c = route(); if (c && !busy) { selected[c] = id; patchSelection(c); } break; }
      case 'confirm': { const c = route(); if (c) vote(c); break; }
      case 'results': celebrate = null; render(); window.scrollTo(0, 0); break;
      case 'retry': refresh(); break;
    }
  });
  window.addEventListener('hashchange', () => { celebrate = null; render(); });
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 5000);

  const aur = document.querySelector('.aurora');
  if (aur) for (let i = 0; i < 16; i++) {
    const sp = document.createElement('i');
    sp.className = 'sp';
    sp.style.cssText = 'left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 100).toFixed(1) + '%;--s:' + (2 + Math.random() * 3).toFixed(1) + 'px;--d:' + (3 + Math.random() * 5).toFixed(1) + 's;--dl:' + (-Math.random() * 8).toFixed(1) + 's';
    aur.appendChild(sp);
  }
  refresh();
  connectEvents();
})();
