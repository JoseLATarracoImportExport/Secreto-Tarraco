(() => {
  'use strict';
  const root = document.getElementById('root');
  // Los controles del sistema (pantalla de bloqueo, centro de control, auriculares) no deben poder mover ni parar el audio: el locutor y la intro van al ritmo de la gala
  if ('mediaSession' in navigator) for (const a of ['seekto', 'seekbackward', 'seekforward', 'previoustrack', 'nexttrack']) { try { navigator.mediaSession.setActionHandler(a, () => {}); } catch {} }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s, r = document) => r.querySelector(s);
  let lastLiveSig = null;
  let D = null, tab = 'gala', pendingNominee = null, pendingPerson = null, loggedIn = false, offset = 0;
  const LS = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
  tab = LS.get('adm_tab') || 'gala';

  let toastT;
  function toast(msg, ok) {
    const t = $('#toast');
    t.textContent = (ok ? '' : 'Error: ') + msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 4000);
  }

  async function api(url, method = 'GET', body, raw) {
    const opt = { method, credentials: 'same-origin', cache: 'no-store', headers: {} };
    if (raw) { opt.body = raw; opt.headers['Content-Type'] = raw.type || 'application/octet-stream'; }
    else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
    const r = await fetch(url, opt);
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && url !== '/api/admin/login') { loggedIn = false; D = null; renderLogin(); throw new Error('Sesión caducada'); }
    if (!r.ok) throw new Error(data.error || 'Error del servidor');
    return data;
  }
  const act = async (fn, okMsg) => {
    try { await fn(); if (okMsg) toast(okMsg, true); } catch (e) { toast(e.message); }
  };

  // Progreso de la subida de locuciones (queda en pantalla aunque se redibuje la pestaña)
  let upl = null;
  const clipProg = () => !upl ? '' : `<div class="muted" style="margin:10px 0">
    <progress max="${upl.total}" value="${upl.done}" style="width:100%;height:18px"></progress>
    <div>${upl.done < upl.total ? `Subiendo ${upl.done + 1} de ${upl.total}: ${esc(upl.cur)}…` : `Terminado: ${upl.ok} subidas de ${upl.total}.`}${upl.bad.length ? `<br>⚠️ Fallaron: ${upl.bad.map(esc).join(' · ')}` : ''}</div></div>`;
  const showProg = () => { const el = $('#clipprog'); if (el) el.innerHTML = clipProg(); };
  // El selector de archivos vive fuera de la pestaña (que se redibuja sola): si no, el navegador lo pierde mientras eliges los archivos.
  const clipInput = Object.assign(document.createElement('input'), { type: 'file', accept: 'audio/mpeg,.mp3', multiple: true, hidden: true });
  clipInput.dataset.clip = '1';
  document.body.appendChild(clipInput);
  clipInput.addEventListener('change', () => {
    const files = [...clipInput.files].sort((a, b) => parseInt(a.name, 10) - parseInt(b.name, 10)); clipInput.value = '';
    if (!files.length) return;
    act(async () => {
      const lines = D.voiceClips.lines;
      upl = { total: files.length, done: 0, ok: 0, cur: '', bad: [] };
      showProg();
      for (const f of files) {
        upl.cur = f.name; showProg();
        const l = lines[parseInt(f.name, 10) - 1]; // el número con el que empieza el nombre (01.mp3 → frase 1)
        if (!l) upl.bad.push(f.name + ' (sin número de frase válido)');
        else try { await api('/api/admin/voice/clip?t=' + encodeURIComponent(l.text), 'POST', undefined, f); upl.ok++; } catch (err) { upl.bad.push(f.name + ' (' + err.message + ')'); }
        upl.done++; showProg();
      }
      await reload();
      toast(`${upl.ok} locuciones subidas` + (upl.bad.length ? ', con fallos (míralos en la tarjeta)' : ''), !upl.bad.length);
    });
  });

  // ---------- login ----------
  function renderLogin() {
    root.innerHTML = `<div class="login"><form class="card" id="lf">
      <h1>Tarraco Awards</h1><p>Panel de administración</p>
      <div><label class="fl" for="pw">Contraseña</label><input type="password" id="pw" autocomplete="current-password" autofocus></div>
      <div class="err" id="lerr"></div>
      <button class="btn go" type="submit">Entrar</button></form></div>`;
    $('#lf').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/login', 'POST', { password: $('#pw').value });
        loggedIn = true;
        await start();
      } catch (er) { $('#lerr').textContent = er.message; }
    });
  }

  // ---------- datos ----------
  async function load() { D = await api('/api/admin/overview'); offset = D.now - Date.now(); }
  const PHASE = {
    off: ['EN ESPERA', 'Los participantes ven la pantalla de bienvenida'],
    lobby: ['SALA ABIERTA', 'Los participantes entran y esperan la primera ronda'],
    present: ['PRESENTANDO NOMINADOS', 'Pantalla y móviles muestran a los nominados uno a uno; aún no se vota'],
    round: ['VOTANDO', 'Ronda en curso: los móviles votan ahora'],
    locked: ['VOTACIÓN CERRADA', 'Nadie puede votar; el resultado sigue oculto'],
    reveal: ['RESULTADO EN PANTALLA', 'Todos ven el resultado de la ronda'],
    final: ['FINAL', 'Todos ven la lista de ganadores'],
  };
  const mmss = (ms) => { const t = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  const playable = (c) => c.active && c.nominees.length >= 2;

  // ---------- vistas ----------
  function shell() {
    root.innerHTML = `<header class="abar"><div class="wrap abar-in"><div class="brand"><img src="/logo-sm.jpg" alt="" width="36" height="37"><b>Tarraco Awards</b></div>
      <nav class="tabs" role="tablist" aria-label="Secciones">${TABS.map(([k, l], i) => `<button class="tab ${tab === k ? 'on' : ''}" role="tab" aria-selected="${tab === k}" data-a="tab" data-v="${k}" title="Atajo: tecla ${i + 1}">${l}<kbd>${i + 1}</kbd></button>`).join('')}</nav>
      <div class="hright"><button class="pill" id="hstat" data-a="tab" data-v="gala" title="Ir al control de la gala"></button><button class="btn sm" data-a="logout">Salir</button></div></div></header>
      <div class="wrap"><div id="body"></div></div>
      <input type="file" id="file" accept="image/*" hidden>`;
    $('#file').addEventListener('change', onFile);
    renderTab();
  }

  function renderTab() {
    if (!D) return;
    renderHead();
    if (!TABS.some(([k]) => k === tab)) tab = 'gala';
    $('#body').innerHTML = { gala: galaView, screen: screenView, cats: catsView, people: peopleView, results: resultsView, tools: toolsView }[tab]();
    document.querySelectorAll('details.help').forEach((h, i) => { if (openHelp.has(tab + ':' + i)) h.open = true; }); // el redibujado no los cierra
  }

  // Filas de nominados con barras y controles para "trucar" el resultado: ajustar votos o dejar a uno como ganador. El ajuste se suma a los votos reales y se ve en vivo.
  function nomRows(c) {
    const tot = c.total, top = Math.max(0, ...c.nominees.map((n) => n.votes));
    return c.nominees.map((n) => { const pct = tot ? Math.round((n.votes / tot) * 1000) / 10 : 0; const lead = top > 0 && n.votes === top; return `
      <div class="rrow ${lead ? 'lead' : ''}" data-nid="${n.id}"><div class="rtop"><span class="rn">${esc(n.name)}${lead ? ' (en cabeza)' : ''}</span><span class="rv"><b>${n.votes}</b> · ${pct}%</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="adj"><span class="muted">${n.real} ${n.real === 1 ? 'voto real' : 'votos reales'}${n.bonus ? ` · ajuste ${n.bonus > 0 ? '+' : ''}${n.bonus}` : ''}</span>
          <button class="btn sm" data-a="adj" data-d="-1" aria-label="Quitar un voto a ${esc(n.name)}">−1</button><button class="btn sm" data-a="adj" data-d="1" aria-label="Sumar un voto a ${esc(n.name)}">+1</button>
          <button class="btn sm go" data-a="winner" ${lead && n.votes > Math.max(0, ...c.nominees.filter((x) => x.id !== n.id).map((x) => x.votes)) ? 'disabled' : ''}>Hacer ganador</button>
          ${n.bonus ? '<button class="btn sm" data-a="adjclear">Quitar ajuste</button>' : ''}
          <button class="btn sm ${n.fixed ? 'go' : ''}" data-a="fixed" title="El ganador fijo gana este premio pase lo que pase en las urnas">${n.fixed ? '★ Ganador fijo (quitar)' : '☆ Fijar como ganador'}</button></div></div>`; }).join('') || '<p class="muted">Sin nominados.</p>';
  }

  const OPEN = ['present', 'round', 'locked', 'reveal'];
  const TABS = [['gala', 'Control'], ['screen', 'Pantalla'], ['cats', 'Premios'], ['people', 'Personas'], ['results', 'Resultados'], ['tools', 'Ajustes']];
  let stepLock = 0;
  const openCats = new Set(); // premios desplegados (se recuerda entre redibujados)
  const openHelp = new Set(); // desplegables de ayuda abiertos ("pestaña:posición")
  const dot = (k) => `<i class="dot ${k}"></i>`;
  const screenStatus = () => !D.screen ? ['bad', 'Sin conexión', 'Abre /pantalla en el PC del proyector (mejor con Microsoft Edge: trae voces naturales).']
    : !D.screen.unlocked ? ['warn', 'Falta un clic', 'Haz un clic (o pulsa una tecla) sobre /pantalla: sin él el navegador no deja sonar ni la voz ni el vídeo.']
    : ['ok', 'Lista', 'Conectada y con el sonido permitido.'];
  const musicSlider = () => `<div class="vrow"><label class="chk">Música de fondo <input type="range" data-a="musicvol" min="0" max="100" step="5" value="${D.musicVol}"></label><span class="muted">${D.musicVol ? D.musicVol + '%' : 'sin música'}</span></div>`;
  const introStatus = () => { const s = D.screen && D.screen.intro; return s === 'playing' ? 'Sonando ahora' : s === 'starting' ? 'Arrancando…' : /^blocked/.test(s || '') ? 'Bloqueada: falta un clic sobre /pantalla' : s === 'ended' ? 'Terminada' : 'Lista'; };

  // Estado en la barra fija: se ve desde cualquier pestaña
  function renderHead() {
    const el = $('#hstat');
    if (!el || !D) return;
    el.className = 'pill ' + D.phase;
    el.innerHTML = `<b>${PHASE[D.phase][0]}</b><span>${D.connected} conectados</span><span>${dot(screenStatus()[0])}Pantalla</span>`;
  }

  // Mando rápido de la pantalla grande: siempre a mano en la pestaña Control
  function screenQuick() {
    const [k, t] = screenStatus(), off = D.screen ? '' : 'disabled';
    return `<div class="card cadm"><h3>Pantalla grande</h3>
      <div class="srow">${dot(k)}<b>${t}</b><a class="lnk" href="/pantalla" target="_blank" rel="noopener">Abrir ↗</a></div>
      <div class="btns two"><button class="btn go" data-a="intro-play" ${off}>▶ Intro</button><button class="btn" data-a="intro-stop" ${off}>⏹ Parar</button></div>
      <p class="muted">Intro: ${introStatus()}</p>
      <div class="btns two vrow"><label class="chk"><input type="checkbox" data-a="voiceon" ${D.voiceOn ? 'checked' : ''}> Voz</label>
        <button class="btn sm" data-a="voicetest" ${D.voiceOn && D.screen ? '' : 'disabled'}>Probar voz</button></div>
      <div class="btns two vrow"><label class="chk"><input type="checkbox" data-a="sfxon" ${D.sfxOn ? 'checked' : ''}> Efectos</label>
        <button class="btn sm" data-a="sfxtest" ${D.sfxOn && D.screen ? '' : 'disabled'}>Probar efectos</button></div>
      ${musicSlider()}</div>`;
  }

  function roundsCard() {
    return `<div class="card cadm"><h3>Rondas</h3><div class="rlist">${D.categories.map((c, i) => `<div class="rnd ${c.id === D.roundCat && OPEN.includes(D.phase) ? 'cur' : ''}">
        <span class="no">${String(i + 1).padStart(2, '0')}</span><span class="nm">${esc(c.name)}</span>
        <span class="chip">${c.id === D.roundCat && D.phase === 'present' ? 'Presentando' : c.id === D.roundCat && D.phase === 'round' ? 'Votando' : c.played ? 'Jugada' : !c.active ? 'Oculta' : c.nominees.length < 2 ? 'Faltan nominados' : 'Pendiente'}</span>
        <button class="btn sm" data-a="startcat" data-id="${c.id}" ${playable(c) ? '' : 'disabled'}>${c.played ? 'Repetir' : 'Lanzar'}</button></div>`).join('') || '<p class="muted">Aún no hay categorías.</p>'}</div></div>`;
  }

  function galaView() {
    const [label, desc] = PHASE[D.phase];
    const cur = D.categories.find((c) => c.id === D.roundCat);
    const next = D.categories.find((c) => c.id === D.nextCategoryId);
    const rounds = D.categories.filter(playable);
    const played = rounds.filter((c) => c.played).length;
    const B = (a, text, cls = 'go') => `<button class="btn big ${cls}" data-a="ctl" data-v="${a}">${text}</button>`;
    const nNom = cur ? cur.nominees.length : 0;
    const stepLabel = D.presIdx < 0 ? 'Presentar al primer nominado' : D.presIdx + 1 < nNom ? `Siguiente nominado (${D.presIdx + 2} de ${nNom})` : 'Abrir la votación';
    const main = {
      off: B('lobby', 'Abrir sala de espera'),
      present: B('step', stepLabel) + B('open', 'Saltar y abrir votación ya', ''),
      lobby: next ? B('start', `Lanzar ronda: ${esc(next.name)}`) : '<p class="muted">No hay categorías listas: necesitan estar visibles y tener al menos 2 nominados.</p>',
      round: B('lock', 'Cerrar votación', '') + B('reveal', 'Cerrar y revelar resultado'),
      locked: B('reveal', 'Revelar resultado'),
      reveal: next ? B('next', `Siguiente ronda: ${esc(next.name)}`) : B('final', 'Ir a la final con los ganadores'),
      final: B('lobby', 'Volver a la sala de espera', ''),
    }[D.phase];
    const live = cur && OPEN.includes(D.phase);
    const voted = live ? cur.real : 0, here = Math.max(D.connected, voted);
    return `<div class="cols"><div class="main">
      <div class="status ${D.phase}"><div><b>${label}</b><span>${desc}</span></div>
        <div class="mini"><div><b>${D.connected}</b><span>conectados</span></div><div><b>${played}/${rounds.length}</b><span>rondas</span></div><div><b>${D.totalVotes}</b><span>votos</span></div></div></div>
      <div class="btns">${main}</div>
      <div class="btns sec">
        ${D.phase === 'present' && D.presIdx >= 0 ? '<button class="btn sm" data-a="ctl" data-v="prev">Nominado anterior</button>' : ''}
        ${D.phase !== 'off' ? '<button class="btn sm" data-a="ctl" data-v="off">Pantalla de bienvenida</button>' : ''}
        ${!['off', 'final'].includes(D.phase) ? '<button class="btn sm" data-a="ctl" data-v="final">Ir a la final</button>' : ''}
      </div>
      ${live ? `<div class="card cadm livecard"><div class="top"><h3>${esc(cur.name)} <span class="muted">· ronda ${rounds.findIndex((c) => c.id === cur.id) + 1} de ${rounds.length}</span></h3>
        ${D.phase === 'round' ? (D.roundEnds ? `<b class="cd" data-end="${D.roundEnds}">${mmss(D.roundEnds - (Date.now() + offset))}</b>` : '<b class="cd">Sin límite</b>') : ''}</div>
        ${D.phase === 'present' ? '' : `<p class="muted"><b>${voted}</b> de ${here} conectados han votado</p>`}
        ${D.phase === 'present' ? cur.nominees.map((n, i) => `<div class="rrow ${i === D.presIdx ? 'lead' : ''}"><div class="rtop"><span class="rn">${i + 1}. ${esc(n.name)}${i === D.presIdx ? ' (en pantalla)' : ''}</span></div></div>`).join('') : nomRows(cur)}</div>` : ''}
      <details class="help"><summary>¿Cómo se cuentan los conectados?</summary><p class="muted">Se cuentan dispositivos, no personas: un móvil y un PC de la misma persona suman 2, y una ventana privada cuenta como otro dispositivo. Un móvil con la pantalla apagada deja de contar a los 15 segundos; si se cierra la pestaña, deja de contar al momento. Esta página no hace falta tenerla abierta: el estado vive en el servidor.</p></details>
    </div><aside class="side">${screenQuick()}${roundsCard()}</aside></div>`;
  }

  function screenView() {
    const [k, t, hint] = screenStatus();
    const c = D.voiceClips || { need: 0, ready: 0, lines: [] };
    const last = D.screen && D.screen.last, off = D.screen ? '' : 'disabled';
    return `<div class="grid2">
      <div class="card"><h3>Estado de la pantalla</h3>
        <div class="srow">${dot(k)}<b>${t}</b></div><p class="muted">${hint}</p>
        ${last ? `<p class="muted">Último audio del locutor: ${last.ok ? '✅ sonó' : '❌ falló'} · «${esc(last.text)}»${last.ok ? '' : ' · motivo: ' + esc(last.err) + (/NotAllowed/.test(last.err) ? ' (haz clic en /pantalla y vuelve a probar)' : '')}</p>` : ''}
        <div class="btns"><a class="btn sm" href="/pantalla" target="_blank" rel="noopener">Abrir pantalla grande</a></div></div>
      <div class="card"><h3>Intro en vídeo</h3>
        <div class="srow">${dot(D.screen && D.screen.intro === 'playing' ? 'ok' : 'off')}<b>${introStatus()}</b></div>
        <div class="btns two"><button class="btn go" data-a="intro-play" ${off}>▶ Reproducir intro</button><button class="btn" data-a="intro-stop" ${off}>⏹ Parar</button></div>
        <p class="muted">Se ve a pantalla completa y con audio solo en la pantalla grande. Dura 1 minuto y al acabar vuelve sola a la gala.</p></div>
      <div class="card"><h3>Voz de la pantalla</h3>
        <label class="chk"><input type="checkbox" data-a="voiceon" ${D.voiceOn ? 'checked' : ''}> Activar la voz (dice el premio, cada nominado y el ganador)</label>
        <div class="btns"><button class="btn sm go" data-a="voicetest" ${D.voiceOn && D.screen ? '' : 'disabled'}>Probar voz</button></div>
        <p class="muted">Solo suena la voz grabada por ti (tarjeta "Locutor profesional"); no hay voz del ordenador. "Probar voz" suena en la pantalla grande, no en este navegador. Los móviles no hablan. Si a una frase le falta el mp3, se queda en silencio.</p></div>
      <div class="card"><h3>Música de fondo</h3>
        ${musicSlider()}
        <p class="muted">Música suave y continua en la pantalla grande (sala de espera, rondas y final). Baja sola mientras habla la voz y se para durante la intro en vídeo. 0 = sin música. Empieza tras el primer clic en /pantalla.</p></div>
      <div class="card"><h3>Efectos de sonido</h3>
        <label class="chk"><input type="checkbox" data-a="sfxon" ${D.sfxOn ? 'checked' : ''}> Activar los efectos de la gala</label>
        <div class="btns"><button class="btn sm go" data-a="sfxtest" ${D.sfxOn && D.screen ? '' : 'disabled'}>Probar efectos</button></div>
        <p class="muted">Suenan solo en la pantalla grande: conexiones al QR, presentación de cada premio y nominado, apertura de la votación, cuenta atrás (últimos 5 s), votos que entran, cierre, ganador y final. Si la voz está activa, los efectos suenan justo antes de que hable. "Probar efectos" hace sonar la apertura y el ganador.</p></div>
      <div class="card"><h3>Locutor profesional (mp3 propios)</h3>
        <p class="muted"><b>${c.ready}/${c.need}</b> locuciones subidas. Si falta alguna, esa frase no suena.</p>
        <div class="btns"><button class="btn sm" data-a="cliplist">1 · Descargar lista de frases</button>${c.ready < c.need ? '<button class="btn sm" data-a="cliplistmissing">Solo las que faltan</button>' : ''}<button class="btn sm go" data-a="clippick">2 · Subir mp3…</button></div>
        <div id="clipprog">${clipProg()}</div>
        <details class="help"><summary>Cómo se hace y ver las ${c.need} frases</summary>
          <p class="muted">Crea cada frase en ElevenLabs, descarga el mp3 y renómbralo con su número (<b>01.mp3</b>, <b>02.mp3</b>…). Súbelos todos juntos. Si cambias premios o nombres, descarga la lista otra vez y sube solo las nuevas.</p>
          ${c.lines.map((l, i) => `<div class="rrow"><span>${String(i + 1).padStart(2, '0')} · ${esc(l.text)}</span><span>${l.ready ? `✅ <button class="btn sm" data-a="playclip" data-i="${i}">▶</button>` : '⬜'}</span></div>`).join('')}</details></div></div>`;
  }

  const saidOf = (n, comment) => [n, comment].map((s) => String(s || '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean); // lo que dice el locutor: nombre y comentario, cada uno con su audio (igual que voiceLines en db.js)
  // Lo que dirá el locutor: busca la frase en la lista real del servidor y dice si el audio existe (con botón para escucharlo)
  const sayLine = (text) => { const l = (D.voiceClips?.lines || []).find((x) => x.text === text); return `🔊 «${esc(text)}» ` + (!l ? '<span class="tag off">premio oculto: no se lee</span>' : l.ready ? `<button class="btn sm" data-a="playtext" data-t="${esc(text)}">▶ Escuchar</button>` : '<span class="tag warn">Falta el audio</span>'); };
  function catTags(c) {
    const k = c.nominees.length, nofoto = c.nominees.filter((n) => !n.photo).length;
    return [
      !c.active ? '<span class="tag off">Oculta · no juega</span>' : k >= 2 ? `<span class="tag ok">Lista · ${k} nominados</span>` : `<span class="tag warn">${k ? 'Falta 1 nominado' : 'Sin nominados'}</span>`,
      c.played ? '<span class="tag">Jugada</span>' : '',
      c.active && nofoto ? `<span class="tag warn">${nofoto} sin foto</span>` : '',
    ].join('');
  }
  function catsView() {
    const act = D.categories.filter((c) => c.active), short = act.filter((c) => c.nominees.length < 2), legacy = D.categories.some((c) => c.nominees.some((n) => !n.comment && spk(n.name) !== n.name));
    return `<div class="catsum"><b>${act.length - short.length}</b> de <b>${D.categories.length}</b> premios listos para jugar${short.length ? ` <span class="tag warn">Faltan nominados (mínimo 2): ${short.map((c) => esc(c.name)).join(' · ')}</span>` : ' <span class="tag ok">Todo en orden</span>'}</div>
    ${legacy ? '<div class="note"><b>Algunos nominados llevan el comentario dentro del nombre</b> (“Adela, por barranquismo…”). <button class="btn sm go" data-a="splitcom">Separar en nombre y comentario</button> <span class="muted">Lo que dice el locutor no cambia, así que sus audios siguen valiendo.</span></div>' : ''}
    <div class="toolbar"><div class="url"><input type="text" aria-label="Nombre de la nueva categoría" id="newcat" placeholder="Nombre del nuevo premio (p. ej. El/La más…)" maxlength="80">
      <button class="btn go" data-a="addcat">+ Añadir premio</button></div>
      <div class="btns"><button class="btn sm go" data-a="songsbulk" title="Archivos con el nombre 01-Gasolina.mp3: el número es el del premio (orden de la gala) y la canción suena cuando se revela su ganador">🎵 Subir canciones…</button><button class="btn sm" data-a="openall">Abrir todos</button><button class="btn sm" data-a="closeall">Cerrar todos</button></div></div>
    ${D.categories.map((c, i) => `
      <details class="card cadm cat ${c.active ? '' : 'inactive'}" data-cat="${c.id}" ${openCats.has(c.id) ? 'open' : ''}>
        <summary><span class="no">${String(i + 1).padStart(2, '0')}</span><span class="nm">${esc(c.name)}</span><span class="tags">${catTags(c)}</span></summary>
        <div class="chead"><div class="f">
          <label class="fl">Nombre del premio<input type="text" data-f="name" value="${esc(c.name)}" maxlength="80" placeholder="Nombre del premio"></label>
          <label class="fl">Texto del premio <small>(sale en pantalla y lo lee el locutor)</small><textarea data-f="desc" rows="2" maxlength="200" placeholder="Frase divertida / descripción">${esc(c.description)}</textarea></label>
          <label class="fl">Nombre en inglés <small>(solo lo ven quienes eligen EN en el móvil)</small><input type="text" data-f="name_en" value="${esc(c.name_en || '')}" maxlength="80" placeholder="Award name in English"></label>
          <label class="fl">Texto en inglés<textarea data-f="desc_en" rows="2" maxlength="200" placeholder="Description in English">${esc(c.description_en || '')}</textarea></label>
          <div class="say">${sayLine(c.name)}</div>${c.description ? `<div class="say">${sayLine(c.description)}</div>` : ''}</div>
          <div class="acts v">
            <button class="btn sm" data-a="catup" ${i === 0 ? 'disabled' : ''} aria-label="Subir de posición">↑ Subir</button>
            <button class="btn sm" data-a="catdown" ${i === D.categories.length - 1 ? 'disabled' : ''} aria-label="Bajar de posición">↓ Bajar</button>
            <button class="btn sm ${c.active ? '' : 'warnb'}" data-a="catactive" aria-pressed="${c.active}">${c.active ? '👁 Visible' : '🚫 Oculta'}</button>
            <button class="btn sm go" data-a="savecard">Guardar</button>
            <button class="btn sm danger" data-a="delcat">Eliminar premio</button></div></div>
        <div class="song"><b>🎵 Canción del premio</b> <span class="muted">(suena en pantalla cuando se revela el ganador, gane quien gane)</span>
          ${c.hasSong ? `<span class="tag">🎵 ${esc(c.songName || 'Canción subida')}</span>
          <label class="fl sm" title="Segundo de la canción donde quieres que «explote». Primero suena la subida de tensión y la canción entra justo ahí cuando sale el ganador (el trozo anterior de la canción no suena).">Golpe en el seg.<input type="number" data-sf="hit" min="0" max="1200" step="0.1" value="${c.songHit}"></label>
          <label class="fl sm" title="Segundos que suena en total desde que empieza (0 = hasta el final). Al acabar baja el volumen sola.">Dura (s)<input type="number" data-sf="max" min="0" max="300" step="1" value="${c.songMax}"></label>
          <label class="fl sm">Volumen %<input type="number" data-sf="vol" min="10" max="100" step="5" value="${c.songVol}"></label>
          <button class="btn sm go" data-a="songsave">Guardar</button><button class="btn sm" data-a="songtry">▶ Probar</button><button class="btn sm" data-a="songpick">Cambiar</button><button class="btn sm danger" data-a="songrm">Quitar</button>`
          : '<button class="btn sm" data-a="songpick">Subir canción (mp3)</button>'}</div>
        <div class="noms"><h4 class="sub">Nominados <span class="muted">${c.nominees.length}/${D.maxNominees || 4} · mínimo 2</span></h4>
          ${c.nominees.length < 2 && c.active ? '<p class="note" style="margin:0">Este premio no jugará hasta que tenga al menos 2 nominados.</p>' : ''}
          ${c.nominees.map((n, j) => `
          <div class="nrow" data-nom="${n.id}">
            <button class="th" data-a="photo" aria-label="Cambiar foto de ${esc(n.name)}">${n.photo ? `<img src="${esc(n.photo)}" alt="" style="width:100%;height:100%;object-fit:cover">` : `<span class="ini">${esc(n.name.slice(0, 1).toUpperCase())}</span>`}</button>
            <div class="nf">
              <label class="fl sm">Nombre<input type="text" data-f="nname" value="${esc(n.name)}" maxlength="60"></label>
              <label class="fl sm">Comentario <small>(opcional)</small><input type="text" data-f="ncomment" value="${esc(n.comment || '')}" maxlength="200" placeholder="p. ej. por barranquismo sin cuerda"></label>
              <label class="fl sm">Comentario en inglés <small>(opcional)</small><input type="text" data-f="ncomment_en" value="${esc(n.comment_en || '')}" maxlength="200" placeholder="Comment in English"></label>
              <div class="say">${saidOf(n.name, n.comment).map(sayLine).join('<br>')}${n.photo ? '' : ' <span class="tag warn">Sin foto</span>'}</div>
            </div>
            <div class="acts">
              <button class="btn sm" data-a="nomup" ${j === 0 ? 'disabled' : ''} aria-label="Subir nominado">↑</button>
              <button class="btn sm" data-a="nomdown" ${j === c.nominees.length - 1 ? 'disabled' : ''} aria-label="Bajar nominado">↓</button>
              ${n.photo ? '<button class="btn sm" data-a="rmphoto">Quitar foto</button>' : ''}
              ${D.people.some((p) => p.name.toLowerCase() === spk(n.name).toLowerCase() && (p.photo === n.photo || !n.photo)) ? '' : '<button class="btn sm" data-a="tolib">Guardar en biblioteca</button>'}
              <button class="btn sm danger" data-a="delnom">Quitar</button></div></div>`).join('')}
          ${c.nominees.length < (D.maxNominees || 4) && D.people.some((p) => !c.nominees.some((n) => spk(n.name).toLowerCase() === p.name.toLowerCase()))
            ? `<div class="nrow add"><select aria-label="Añadir desde la biblioteca" data-f="addperson">${D.people.filter((p) => !c.nominees.some((n) => spk(n.name).toLowerCase() === p.name.toLowerCase())).map((p) => `<option value="${p.id}">${esc(p.name)}${p.photo ? '' : ' (sin foto)'}</option>`).join('')}</select><button class="btn sm go" data-a="addfromlib">Añadir de la biblioteca</button></div>` : ''}
          ${c.nominees.length < (D.maxNominees || 4)
            ? `<div class="nrow add"><div class="nf two"><input type="text" aria-label="Nuevo nominado" data-f="addnom" placeholder="+ Nuevo nominado (${c.nominees.length}/4)" maxlength="60"><input type="text" aria-label="Comentario del nuevo nominado" data-f="addcomment" placeholder="Comentario (opcional)" maxlength="200"></div><button class="btn sm go" data-a="addnom">Añadir</button></div>`
            : '<p class="muted" style="margin:4px 0 0">Máximo de ${D.maxNominees || 4} nominados alcanzado.</p>'}
        </div></details>`).join('') || '<p class="muted">Aún no hay premios.</p>'}`;
  }

  const spk = function (name) {
  const n = String(name).trim(), parts = n.split(',').map((s) => s.trim());
  // Varias personas ("Imma, Cristi, Melchor y Kelly"): todo con mayúscula, sin comillas y con 2+ comas o una "y" -> se lee entero
  const group = parts.length > 1 && !/["“”()]/.test(n) && (parts.length > 2 || / y /.test(n)) && parts.every((p) => p && p.split(/\s+/).every((w) => w === 'y' || /^\p{Lu}/u.test(w)));
  return group ? n : n.split(/[,(]/)[0].replace(/["“”]/g, '').trim() || n;
}; // "Adela, por…" -> "Adela"
  // ---------- Fotos de las personas: KPI de quién no tiene foto + subida en lote por nombre ----------
  const nk = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  // "Melchor y su razón" (nombre seguido de palabra en minúscula) es Melchor. "Jordi Dalmau", "Nuria J." o "La mesa de Nuria" cuentan como personas aparte.
  function personOf(name, known) {
    const s = spk(name);
    const m = s.match(/^(\S+)\s+\p{Ll}/u);
    if (m && !known.has(nk(m[1]))) return { k: nk(s), name: s };
    return m ? { k: nk(m[1]), name: m[1] } : { k: nk(s), name: s };
  }
  const knownNames = () => new Set([...D.people.map((p) => nk(p.name)), ...D.categories.flatMap((c) => c.nominees).map((n) => nk(spk(n.name)))].filter((k) => k && !k.includes(' ')));
  function roster() { // una fila por persona: con foto si la tiene en la biblioteca o en algún nominado
    const noms = D.categories.flatMap((c) => c.nominees), known = knownNames();
    const m = new Map(), get = (k, name) => { if (!m.has(k)) m.set(k, { key: k, name, photo: false, noms: [], persons: [] }); return m.get(k); };
    for (const p of D.people) { const o = personOf(p.name, known), e = get(o.k, o.name); e.persons.push(p); if (p.photo) e.photo = true; }
    for (const n of noms) { const o = personOf(n.name, known), e = get(o.k, o.name); e.noms.push(n); if (n.photo) e.photo = true; }
    const hid = new Set(D.hiddenPeople || []); // borradas de la biblioteca: no salen aunque sigan de nominadas (si vuelven a la biblioteca, vuelven a salir)
    return [...m.values()].filter((e) => e.persons.length || !hid.has(e.key)).sort((x, y) => x.name.localeCompare(y.name, 'es'));
  }
  const resSel = new Set(); // premios marcados en Resultados para el reinicio masivo
  let pup = null, phKey = null; // pup: progreso de la subida; phKey: persona concreta cuando se pulsa su nombre
  const photoProg = () => !pup ? '' : `<progress max="${pup.total}" value="${pup.done}" style="width:100%;height:18px"></progress>
    <div class="muted">${pup.done < pup.total ? `Subiendo ${pup.done + 1} de ${pup.total}: ${esc(pup.cur)}…` : `Terminado: ${pup.ok} de ${pup.total} fotos puestas.`}${pup.bad.length ? `<br>⚠️ Sin coincidencia o con error: ${pup.bad.map(esc).join(', ')}` : ''}</div>`;
  const showPhotoProg = () => { const el = $('#photoprog'); if (el) el.innerHTML = photoProg(); };
  function photoCard() {
    const r = roster(), miss = r.filter((e) => !e.photo), ok = r.length - miss.length;
    return `<div class="card cadm"><h3>Fotos de las personas</h3>
      <div class="kpi"><b class="${miss.length ? 'warn' : 'ok'}">${miss.length}</b><span>${miss.length ? (miss.length === 1 ? 'persona sin foto' : 'personas sin foto') : 'todas las personas tienen foto'}</span><small>${ok} de ${r.length} con foto</small></div>
      <progress max="${r.length || 1}" value="${ok}" aria-label="Personas con foto" style="width:100%;height:10px"></progress>
      ${miss.length ? `<p class="muted" style="margin:10px 0 6px">Sin foto (pulsa un nombre para subirle la suya):</p><div class="chips">${miss.map((e) => `<button class="chip" data-a="phfor" data-k="${esc(e.key)}">${esc(e.name)}</button>`).join('')}</div>` : ''}
      <div class="url" style="margin-top:14px"><button class="btn go" data-a="photos">Subir fotos…</button><label class="chk"><input type="checkbox" id="phrep"> Cambiar también las que ya tienen foto</label></div>
      <p class="muted">Cada archivo se llama como la persona (Susana.jpg, Jordi Roca.png…). Puedes elegir muchos a la vez; se emparejan solos por el nombre.</p>
      <div id="photoprog">${photoProg()}</div></div>`;
  }
  // Canción del premio: suena en /pantalla al revelar su ganador (ver README)
  let songFor = 0, songAudio = null, songStop = 0;
  const songInput = Object.assign(document.createElement('input'), { type: 'file', accept: 'audio/mpeg,.mp3', hidden: true });
  document.body.appendChild(songInput);
  songInput.addEventListener('change', () => {
    const f = songInput.files[0], id = songFor; songInput.value = '';
    if (!f || !id) return;
    act(async () => {
      if (f.size > 14 * 1024 * 1024) throw new Error('La canción pesa demasiado (máx. 14 MB): recórtala o bájale la calidad.');
      toast('Subiendo la canción…', true);
      await api(`/api/admin/categories/${id}/song`, 'POST', undefined, f);
      pBufs.delete('song' + id);
      await reload();
    }, 'Canción subida: ajusta el «golpe» y pulsa Probar');
  });
  // Subida en bloque: «01-Gasolina.mp3» = canción «Gasolina» para el premio nº 1 (el orden de la gala), que suena al revelar su ganador
  const songsInput = Object.assign(document.createElement('input'), { type: 'file', accept: 'audio/mpeg,.mp3', multiple: true, hidden: true });
  document.body.appendChild(songsInput);
  songsInput.addEventListener('change', () => {
    const files = [...songsInput.files].sort((a, b) => parseInt(a.name, 10) - parseInt(b.name, 10)); songsInput.value = '';
    if (!files.length) return;
    act(async () => {
      pBufs.clear();
      const orden = D.categories.filter((c) => c.active && c.nominees.length >= 2), ok = [], bad = [];
      for (const f of files) {
        const m = /^\s*(\d+)\s*[-_.\s]+\s*(.+?)\.mp3$/i.exec(f.name);
        const c = m && orden[Number(m[1]) - 1];
        if (!m) { bad.push(f.name + ': el nombre debe ser «01-Cancion.mp3»'); continue; }
        if (!c) { bad.push(f.name + ': no existe el premio nº ' + Number(m[1])); continue; }
        if (f.size > 14 * 1024 * 1024) { bad.push(f.name + ': pesa más de 14 MB'); continue; }
        toast(`Subiendo ${ok.length + bad.length + 1} de ${files.length}…`, true);
        try { await api(`/api/admin/categories/${c.id}/song?name=${encodeURIComponent(m[2].trim())}`, 'POST', undefined, f); ok.push(`${m[1]} → ${c.name}`); } catch (e) { bad.push(f.name + ': ' + e.message); }
      }
      await reload();
      if (bad.length) alert('No se han subido:\n\n' + bad.join('\n') + (ok.length ? '\n\nSí se han subido ' + ok.length + '.' : ''));
      else toast(ok.length + ' canciones subidas. Ajusta el «golpe» de cada una y pulsa Probar.', true);
    });
  });
  // Prueba con la MISMA secuencia que /pantalla: 2 s de subida de tensión, corte, y la canción entra en su golpe (para ajustar el segundo a oído)
  const pBufs = new Map();
  const stopSongTry = () => {
    clearTimeout(songStop);
    if (songAudio) { try { songAudio.ctx.close(); } catch {} songAudio = null; }
    document.querySelectorAll('[data-a=songtry]').forEach((b) => { b.textContent = '▶ Probar'; });
  };
  async function pBuf(ctx, key, url) {
    if (!pBufs.has(key)) { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error('No se pudo cargar el audio'); pBufs.set(key, await r.arrayBuffer()); }
    return ctx.decodeAudioData(pBufs.get(key).slice(0));
  }
  async function playSongTry(cid, hit, max, vol) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)(); songAudio = { ctx };
    await ctx.resume();
    const [riser, buf] = await Promise.all([pBuf(ctx, 'riser', '/sfx/ganador.mp3'), pBuf(ctx, 'song' + cid, `/api/admin/categories/${cid}/song`)]);
    if (!songAudio || songAudio.ctx !== ctx) return;
    const now = ctx.currentTime + 0.15, th = now + 2, lead = Math.min(hit, 0.1), v = vol * 0.9;
    const rs = ctx.createBufferSource(), rg = ctx.createGain(); rs.buffer = riser; rs.connect(rg); rg.connect(ctx.destination);
    rg.gain.setValueAtTime(0, now); rg.gain.linearRampToValueAtTime(0.9, now + 0.12); rg.gain.setValueAtTime(0.9, th - 0.12); rg.gain.linearRampToValueAtTime(0, th - 0.01); rs.start(now, 1); rs.stop(th);
    const pos = hit - lead, T = th - lead, dur = Math.min(max > 0 ? max : 1e9, buf.duration - pos, 15), fade = Math.min(2.5, dur / 3);
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = buf; s.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(v * 0.2, T); g.gain.linearRampToValueAtTime(v, T + 0.45); g.gain.setValueAtTime(v, T + dur - fade); g.gain.linearRampToValueAtTime(0, T + dur - 0.05);
    s.start(T, pos); s.stop(T + dur);
    songStop = setTimeout(stopSongTry, (2.3 + dur) * 1000);
  }
  const photoInput = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  document.body.appendChild(photoInput); // fuera de la pestaña, que se redibuja sola
  photoInput.addEventListener('change', () => {
    const key = phKey, files = [...photoInput.files].slice(0, key ? 1 : 500), replace = !!($('#phrep') && $('#phrep').checked);
    photoInput.value = ''; phKey = null;
    if (!files.length) return;
    act(async () => {
      pup = { total: files.length, done: 0, ok: 0, cur: '', bad: [] }; showPhotoProg();
      for (const f of files) {
        pup.cur = f.name; showPhotoProg();
        try {
          const k = key || nk(f.name.replace(/\.[^.]+$/, '').replace(/\s*\(\d+\)$/, ''));
          const e = roster().find((x) => x.key === k || x.noms.some((n) => nk(n.name) === k));
          if (!e) pup.bad.push(f.name);
          else {
            const blob = await shrink(f);
            for (const n of e.noms.filter((n) => replace || !n.photo)) { await api(`/api/admin/nominees/${n.id}/photo`, 'POST', undefined, blob); n.photo = 'x'; }
            if (!e.persons.length) { const p = { id: (await api('/api/admin/people', 'POST', { name: e.name })).id, name: e.name, photo: null }; D.people.push(p); e.persons.push(p); }
            for (const p of e.persons.filter((p) => replace || !p.photo)) { await api(`/api/admin/people/${p.id}/photo`, 'POST', undefined, blob); p.photo = 'x'; }
            pup.ok++;
          }
        } catch (err) { pup.bad.push(`${f.name} (${err.message})`); }
        pup.done++; showPhotoProg();
      }
      await reload();
    });
  });

  function peopleView() {
    return photoCard() + `<div class="card cadm"><h3>Biblioteca de personas</h3>
      ${D.people.some((p) => spk(p.name) !== p.name) ? '<div class="note"><b>Algunas personas de esta lista llevan la frase detrás.</b> <button class="btn sm go" data-a="tidy">Dejar solo los nombres</button> <span class="muted">Solo limpia esta lista (quedan "Abdel", "Adela"…). Los nominados de los premios no se tocan: siguen con su frase.</span></div>' : ''}
      <p class="muted">Solo el nombre de cada persona (sin la gracia del premio) y su foto, una sola vez. Úsala en cualquier categoría o en futuras galas.</p>
      <div class="url"><input type="text" aria-label="Nombre de la persona" id="newperson" placeholder="Nombre y apellidos" maxlength="60"><button class="btn go" data-a="addperson">Añadir persona</button></div></div>
      <div class="noms">${D.people.map((p) => `
        <div class="nrow" data-person="${p.id}">
          <button class="th" data-a="pphoto" aria-label="Cambiar foto de ${esc(p.name)}">${p.photo ? `<img src="${esc(p.photo)}" alt="" style="width:100%;height:100%;object-fit:cover">` : `<span class="ini">${esc(p.name.slice(0, 1).toUpperCase())}</span>`}</button>
          <input type="text" aria-label="Nombre de la persona" data-f="pname" value="${esc(p.name)}" maxlength="60">
          <div class="acts"><button class="btn sm go" data-a="savep">Guardar nombre</button>
            ${p.photo ? '<button class="btn sm" data-a="rmpphoto">Quitar foto</button>' : ''}
            <button class="btn sm danger" data-a="delp">Eliminar</button></div></div>`).join('') || '<p class="muted">Todavía no hay personas guardadas. Añádelas aquí o con "Guardar en biblioteca" desde un nominado.</p>'}</div>`;
  }

  const rsLabel = () => resSel.size ? `Reiniciar ${resSel.size} seleccionado${resSel.size === 1 ? '' : 's'}` : 'Reiniciar seleccionados';
  function resultsView() {
    return `<div class="stats"><div class="stat"><b>${D.totalVotes}</b><span>Votos totales</span></div>
      <div class="stat"><b>${D.voters}</b><span>Participantes</span></div>
      <div class="stat"><b>${D.categories.length}</b><span>Categorías</span></div></div>
      <div class="card cadm"><h3>Reinicio masivo</h3>
        <p class="muted">Marca los premios cuyos votos quieras borrar y pulsa el botón (se guarda una copia antes). Las casillas están en cada premio, aquí abajo.</p>
        <div class="btns"><button class="btn sm" data-a="rsall">Marcar todos</button><button class="btn sm" data-a="rsnone">Quitar marcas</button>
          <button class="btn danger" data-a="resetsel" id="rsbtn">${rsLabel()}</button></div></div>
      <details class="help"><summary>Ajustar el resultado</summary><p class="muted">"Hacer ganador" reparte los votos como si hubiera votado todo el mundo (tantos como móviles conectados), dejando a ese nominado claramente primero; cada vez que lo pulsas sale un reparto algo distinto. Además cada nominado tiene ajuste de votos (±1). Se nota al instante en la pantalla y en los móviles, también con el resultado ya revelado. "Reiniciar categoría" quita los ajustes.</p></details>
      ${D.categories.map((c) => `<div class="card cadm" data-cat="${c.id}"><div class="top" style="margin:0 0 6px"><div style="display:flex;align-items:center;gap:10px;min-width:0"><label class="chk" style="margin:0 8px 0 0" title="Marcar para el reinicio masivo"><input type="checkbox" data-a="rsel" data-cid="${c.id}" aria-label="Marcar ${esc(c.name)}" ${resSel.has(c.id) ? 'checked' : ''}></label><h3 style="margin:0">${esc(c.name)} <span class="muted">· ${c.total} votos${c.total !== c.real ? ` (${c.real} reales)` : ''}${c.active ? '' : ' · oculta'}</span></h3></div>
          <button class="btn sm danger" data-a="resetcat">Reiniciar categoría</button></div>${nomRows(c)}</div>`).join('')}`;
  }

  function toolsView() {
    return `<div class="grid2">
      <div class="card"><h3>Opciones de ronda</h3>
        <label class="fl" for="secs">Tiempo por ronda (segundos, 0 = sin límite)</label>
        <div class="url"><input type="text" inputmode="numeric" id="secs" value="${D.roundSeconds}" maxlength="3"><button class="btn sm go" data-a="savesecs">Guardar</button></div>
        <label class="chk"><input type="checkbox" data-a="allowchange" ${D.allowChange ? 'checked' : ''}> Permitir cambiar el voto mientras la ronda esté abierta</label>
        <label class="chk"><input type="checkbox" data-a="presentmode" ${D.presentMode ? 'checked' : ''}> Presentar a los nominados uno a uno antes de votar (con voz en la pantalla grande)</label>
        <p class="muted">Cuando acaba el tiempo, el servidor cierra solo la votación y el resultado queda oculto hasta que pulses "Revelar".</p></div>
      <div class="card"><h3>Código QR de participación</h3>
        <img class="qr" src="/api/admin/qr.svg?v=${encodeURIComponent(D.publicUrl)}" alt="QR">
        <div class="url"><input type="text" aria-label="URL pública" id="purl" value="${esc(D.publicUrl)}"><button class="btn sm" data-a="copy">Copiar</button></div>
        <div class="url"><button class="btn sm" data-a="saveurl">Guardar URL</button><a class="btn sm" href="${esc(D.publicUrl)}/" target="_blank" rel="noopener">Abrir página</a></div>
        <p class="muted">El QR es permanente: no cambia entre rondas. Si cambias la URL, hay que volver a imprimir/proyectar el QR.</p></div>
      <div class="card"><h3>Copia de seguridad</h3>
        <p class="muted">Se hace una copia automática al cambiar el estado de la gala y antes de cualquier borrado (las últimas 40, dentro de la base de datos).</p>
        <div class="btns"><button class="btn" data-a="backup">Crear copia ahora</button>
        <a class="btn" href="/api/admin/export">Descargar resultados (JSON)</a></div></div>
      <div class="card"><h3>Zona peligrosa</h3>
        <p class="muted">Borra TODOS los votos de TODAS las categorías. No se puede deshacer (se guarda una copia previa en el servidor).</p>
        <button class="btn danger" data-a="resetall">Reiniciar todas las votaciones</button></div></div>`;
  }

  // ---------- acciones ----------
  const cardOf = (el) => el.closest('[data-cat]');
  async function saveCard(card) {
    const id = card.dataset.cat;
    await api('/api/admin/categories/' + id, 'PUT', { name: $('[data-f=name]', card).value, description: $('[data-f=desc]', card).value, name_en: $('[data-f=name_en]', card).value, description_en: $('[data-f=desc_en]', card).value });
    for (const row of card.querySelectorAll('[data-nom]'))
      await api('/api/admin/nominees/' + row.dataset.nom, 'PUT', { name: $('[data-f=nname]', row).value, comment: $('[data-f=ncomment]', row).value, comment_en: $('[data-f=ncomment_en]', row).value });
  }
  async function reload() { await load(); renderTab(); }
  async function move(list, id, dir) {
    const ids = list.map((x) => x.id);
    const i = ids.indexOf(id), j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    return ids;
  }

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-a]');
    if (!el || el.disabled || el.tagName === 'INPUT') return;
    const a = el.dataset.a, card = cardOf(el), row = el.closest('[data-nom]'), prow = el.closest('[data-person]');
    const cid = card && Number(card.dataset.cat), nid = row && Number(row.dataset.nom), pid = prow && Number(prow.dataset.person);
    act(async () => {
      switch (a) {
        case 'tab': tab = el.dataset.v; LS.set('adm_tab', tab); shell(); window.scrollTo(0, 0); break;
        case 'openall': D.categories.forEach((c) => openCats.add(c.id)); renderTab(); break;
        case 'closeall': openCats.clear(); renderTab(); break;
        case 'logout': await api('/api/admin/logout', 'POST', {}); loggedIn = false; renderLogin(); break;
        case 'ctl': {
          const v = el.dataset.v;
          if (v === 'step' || v === 'prev') { if (Date.now() < stepLock) return; stepLock = Date.now() + 1500; } // doble clic sin querer: el segundo se ignora
          if (v === 'off' && !confirm('¿Volver a la pantalla de bienvenida? Los participantes no podrán votar.')) return;
          if (v === 'final' && !confirm('¿Ir a la final? Todos verán la lista de ganadores.')) return;
          await api('/api/admin/gala', 'POST', { action: v });
          await reload();
          break;
        }
        case 'startcat': {
          const c = D.categories.find((x) => x.id === Number(el.dataset.id));
          if (['present', 'round'].includes(D.phase) && D.roundCat !== c.id && !confirm('Hay una ronda en curso. ¿Cerrarla y lanzar "' + c.name + '"?')) return;
          if (c.played && !confirm('"' + c.name + '" ya se jugó y tiene ' + c.total + ' votos. ¿Repetir la ronda? Los votos actuales se mantienen.')) return;
          await api('/api/admin/gala', 'POST', { action: 'start', categoryId: c.id });
          await reload();
          break;
        }
        case 'fixed': {
          const nomId = Number(el.closest('[data-nid]').dataset.nid);
          const n = D.categories.flatMap((c) => c.nominees).find((x) => x.id === nomId);
          await api(`/api/admin/nominees/${nomId}/fixed`, 'POST', { fixed: !n.fixed });
          await reload();
          break;
        }
        case 'adj': case 'adjclear': case 'winner': {
          const nomId = Number(el.closest('[data-nid]').dataset.nid);
          const n = D.categories.flatMap((c) => c.nominees).find((x) => x.id === nomId);
          if (a === 'winner') {
            if (D.phase === 'reveal' && !confirm('El resultado ya está en pantalla. ¿Cambiarlo ahora y dejar a ' + n.name + ' como ganador?')) return;
            await api(`/api/admin/nominees/${nomId}/winner`, 'POST', {});
          } else await api(`/api/admin/nominees/${nomId}/bonus`, 'POST', { bonus: a === 'adjclear' ? 0 : n.bonus + Number(el.dataset.d) });
          await reload();
          break;
        }
        case 'clippick': clipInput.click(); break;
        case 'cliplistmissing': { // solo lo que falta, con el nombre de archivo que hay que ponerle a cada audio
          const falta = D.voiceClips.lines.map((l, i) => ({ n: String(i + 1).padStart(2, '0'), text: l.text, ready: l.ready })).filter((l) => !l.ready);
          const txt = [`AUDIOS QUE FALTAN (${falta.length})`, '', 'Cada audio se guarda con el numero de su frase + .mp3 (por ejemplo 33.mp3).', '', 'NOMBRES DE ARCHIVO:', '', ...falta.map((l) => l.n + '.mp3'), '', '='.repeat(60), '',
            ...falta.flatMap((l) => [`ARCHIVO:  ${l.n}.mp3`, 'TEXTO:', l.text, '', '-'.repeat(60), ''])].join('\r\n');
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob(['\ufeff' + txt], { type: 'text/plain;charset=utf-8' }));
          a.download = 'frases-que-faltan.txt'; a.click();
          break;
        }
        case 'cliplist': {
          const txt = D.voiceClips.lines.map((l, i) => String(i + 1).padStart(2, '0') + ' | ' + l.text).join('\r\n');
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain;charset=utf-8' }));
          a.download = 'frases-locutor.txt'; a.click();
          break;
        }
        case 'playtext': new Audio('/api/voice/clip?t=' + encodeURIComponent(el.dataset.t) + '&r=' + Date.now()).play().catch(() => toast('No se pudo reproducir')); break;
        case 'playclip': new Audio('/api/voice/clip?t=' + encodeURIComponent(D.voiceClips.lines[Number(el.dataset.i)].text) + '&r=' + Date.now()).play().catch(() => toast('No se pudo reproducir')); break;
        case 'intro-play': {
          await api('/api/admin/gala', 'POST', { intro: 'play' }); toast('Enviada a la pantalla grande…', true);
          let msg = 'La pantalla grande no responde: abre /pantalla en el proyector y recárgala (F5).';
          for (let i = 0; i < 9; i++) { // espera a que la pantalla confirme qué ha pasado
            await new Promise((r) => setTimeout(r, 700)); await load();
            const s = D.screen && D.screen.intro;
            if (!D.screen) { msg = 'La pantalla grande no está conectada: abre /pantalla en el proyector.'; break; }
            if (s === 'playing') { msg = null; toast('▶ Sonando en la pantalla grande', true); break; }
            if (/^blocked/.test(s || '')) { msg = 'El navegador de la pantalla pide un clic para dar sonido: haz clic sobre /pantalla (ahí sale un aviso) y la intro arranca.'; break; }
          }
          renderTab(); if (msg) toast(msg);
          break;
        }
        case 'intro-stop': {
          await api('/api/admin/gala', 'POST', { intro: 'stop' }); toast('Intro parada', true);
          for (let i = 0; i < 6; i++) { // espera a que la pantalla confirme que ya no suena, para que el panel no siga diciendo "Sonando"
            await new Promise((r) => setTimeout(r, 500)); await load();
            if (!D.screen || D.screen.intro !== 'playing') break;
          }
          renderTab();
          break;
        }
        case 'sfxtest': await api('/api/admin/gala', 'POST', { sfxTest: true }); toast('Sonando en la pantalla grande…', true); break;
        case 'voicetest': await api('/api/admin/gala', 'POST', { voiceTest: true }); toast('Sonando en la pantalla grande…', true); break;
        case 'savesecs': {
          const n = Number($('#secs').value.trim());
          await api('/api/admin/gala', 'POST', { roundSeconds: n });
          await reload();
          toast('Tiempo guardado', true);
          break;
        }
        case 'addfromlib': {
          const sel = $('[data-f=addperson]', card);
          await saveCard(card);
          await api(`/api/admin/categories/${cid}/nominees`, 'POST', { personId: Number(sel.value) });
          await reload();
          break;
        }
        case 'tolib': await saveCard(card); await api(`/api/admin/nominees/${nid}/save-person`, 'POST', {}); await reload(); toast('Guardado en la biblioteca', true); break;
        case 'addperson': {
          const name = $('#newperson').value.trim();
          if (!name) return toast('Escribe un nombre');
          await api('/api/admin/people', 'POST', { name });
          await reload();
          break;
        }
        case 'savep': await api('/api/admin/people/' + pid, 'PUT', { name: $('[data-f=pname]', prow).value }); await reload(); toast('Guardado', true); break;
        case 'splitcom': { const r = await api('/api/admin/nominees/split-comments', 'POST', {}); await reload(); toast(r.split ? `${r.split} nominados separados en nombre y comentario${r.skipped.length ? ` (sin tocar: ${r.skipped.join('; ')})` : ''}` : 'No había nada que separar', true); break; }
        case 'tidy': { const r = await api('/api/admin/people/tidy', 'POST', {}); await reload(); toast(r.fixed ? `Biblioteca ordenada (${r.fixed} cambios)` : 'Ya estaba ordenada', true); break; }
        case 'photos': phKey = null; photoInput.value = ''; photoInput.click(); break;
        case 'phfor': phKey = el.dataset.k; photoInput.value = ''; photoInput.click(); break;
        case 'pphoto': pendingPerson = pid; pendingNominee = null; $('#file').value = ''; $('#file').click(); break;
        case 'rmpphoto': await api(`/api/admin/people/${pid}/photo`, 'DELETE'); await reload(); break;
        case 'delp':
          if (!confirm('¿Eliminar esta persona de la biblioteca? Los nominados ya creados con ella no se borran.')) return;
          const gone = D.people.find((p) => String(p.id) === String(pid));
          if (gone) await api('/api/admin/gala', 'POST', { hiddenPeople: [...new Set([...(D.hiddenPeople || []), personOf(gone.name, knownNames()).k])] });
          await api('/api/admin/people/' + pid, 'DELETE');
          await reload();
          break;
        case 'copy': await navigator.clipboard.writeText($('#purl').value); toast('URL copiada', true); break;
        case 'saveurl': await api('/api/admin/settings', 'POST', { publicUrl: $('#purl').value.trim() }); await reload(); toast('URL guardada', true); break;
        case 'addcat': {
          const name = $('#newcat').value.trim();
          if (!name) return toast('Escribe un nombre');
          await api('/api/admin/categories', 'POST', { name });
          await load(); if (D.categories.length) openCats.add(D.categories[D.categories.length - 1].id); renderTab();
          break;
        }
        case 'savecard': await saveCard(card); await reload(); toast('Guardado', true); break;
        case 'catup': case 'catdown': {
          await saveCard(card);
          const ids = await move(D.categories, cid, a === 'catup' ? -1 : 1);
          if (ids) await api('/api/admin/categories/reorder', 'POST', { ids });
          await reload();
          break;
        }
        case 'catactive': {
          const c = D.categories.find((x) => x.id === cid);
          await saveCard(card);
          await api('/api/admin/categories/' + cid, 'PUT', { active: !c.active });
          await reload();
          break;
        }
        case 'delcat': {
          const c = D.categories.find((x) => x.id === cid);
          if (!confirm(`¿Eliminar la categoría "${c.name}" con sus nominados${c.total ? ` y sus ${c.total} votos` : ''}? No se puede deshacer.`)) return;
          await api('/api/admin/categories/' + cid, 'DELETE');
          await reload();
          break;
        }
        case 'addnom': {
          const input = $('[data-f=addnom]', card);
          if (!input.value.trim()) return toast('Escribe el nombre del nominado');
          await saveCard(card);
          await api(`/api/admin/categories/${cid}/nominees`, 'POST', { name: input.value, comment: $('[data-f=addcomment]', card).value });
          await reload();
          break;
        }
        case 'nomup': case 'nomdown': {
          await saveCard(card);
          const c = D.categories.find((x) => x.id === cid);
          const ids = await move(c.nominees, nid, a === 'nomup' ? -1 : 1);
          if (ids) await api(`/api/admin/categories/${cid}/nominees/reorder`, 'POST', { ids });
          await reload();
          break;
        }
        case 'delnom': {
          if (!confirm('¿Eliminar este nominado? Se borrarán también sus votos.')) return;
          await saveCard(card);
          await api('/api/admin/nominees/' + nid, 'DELETE');
          await reload();
          break;
        }
        case 'songsbulk': songsInput.value = ''; songsInput.click(); break;
        case 'songpick': songFor = cid; songInput.value = ''; songInput.click(); break;
        case 'songsave': {
          const v = (k) => Number($(`[data-sf=${k}]`, card).value);
          await api(`/api/admin/categories/${cid}/song/config`, 'POST', { hit: v('hit'), max: v('max'), vol: v('vol') });
          await reload(); toast('Ajustes de la canción guardados', true);
          break;
        }
        case 'songrm': if (!confirm('¿Quitar la canción de este premio?')) return; stopSongTry(); await api(`/api/admin/categories/${cid}/song`, 'DELETE'); await reload(); break;
        case 'songtry': { // misma secuencia que la pantalla: 2 s de tensión y la canción entra en su golpe (máx. 15 s de canción)
          const was = el.textContent.startsWith('⏹'); stopSongTry();
          if (was) break;
          const hit = Number($('[data-sf=hit]', card).value) || 0, max = Number($('[data-sf=max]', card).value) || 0, vol = (Number($('[data-sf=vol]', card).value) || 100) / 100;
          el.textContent = '⏹ Parar';
          playSongTry(cid, hit, max, vol).catch((e) => { stopSongTry(); toast(e.message); });
          break;
        }
        case 'photo': await saveCard(card); pendingPerson = null; pendingNominee = nid; $('#file').value = ''; $('#file').click(); break;
        case 'rmphoto': await api(`/api/admin/nominees/${nid}/photo`, 'DELETE'); await reload(); break;
        case 'resetcat': {
          const c = D.categories.find((x) => x.id === cid);
          if (prompt(`Vas a borrar los ${c.total} votos de "${c.name}".\nEscribe REINICIAR para confirmar:`) !== 'REINICIAR') return toast('Cancelado');
          await api('/api/admin/reset', 'POST', { confirm: 'REINICIAR', categoryId: cid });
          await reload();
          toast('Categoría reiniciada', true);
          break;
        }
        case 'rsall': D.categories.forEach((c) => resSel.add(c.id)); renderTab(); break;
        case 'rsnone': resSel.clear(); renderTab(); break;
        case 'resetsel': {
          const sel = D.categories.filter((c) => resSel.has(c.id));
          if (!sel.length) return toast('Marca al menos un premio (casilla a la izquierda de cada premio).');
          const votes = sel.reduce((s, c) => s + c.total, 0);
          const lista = sel.map((c) => '· ' + c.name).join('\n');
          if (prompt(`Vas a borrar ${votes} votos de ${sel.length} premio(s):\n${lista}\nEscribe REINICIAR para confirmar:`) !== 'REINICIAR') return toast('Cancelado');
          await api('/api/admin/reset', 'POST', { confirm: 'REINICIAR', categoryIds: sel.map((c) => c.id) });
          resSel.clear(); await reload();
          toast(`${sel.length} premio(s) reiniciados`, true);
          break;
        }
        case 'resetall':
          if (prompt(`Vas a borrar los ${D.totalVotes} votos de TODAS las categorías.\nEscribe REINICIAR para confirmar:`) !== 'REINICIAR') return toast('Cancelado');
          await api('/api/admin/reset', 'POST', { confirm: 'REINICIAR' });
          await reload();
          toast('Votaciones reiniciadas', true);
          break;
        case 'backup': { const r = await api('/api/admin/backup', 'POST', {}); toast('Copia creada: ' + r.file, true); break; }
      }
    });
  });
  root.addEventListener('input', (e) => { if (e.target.dataset.a === 'musicvol') e.target.closest('.vrow').lastElementChild.textContent = e.target.value > 0 ? e.target.value + '%' : 'sin música'; });
  root.addEventListener('change', (e) => {
    if (e.target.dataset.a === 'rsel') {
      const id = Number(e.target.dataset.cid);
      if (e.target.checked) resSel.add(id); else resSel.delete(id);
      const b = $('#rsbtn'); if (b) b.textContent = rsLabel();
    }
    if (e.target.dataset.a === 'allowchange')
      act(async () => { await api('/api/admin/gala', 'POST', { allowChange: e.target.checked }); await reload(); });
    if (e.target.dataset.a === 'voiceon')
      act(async () => { await api('/api/admin/gala', 'POST', { voiceOn: e.target.checked }); await reload(); });
    if (e.target.dataset.a === 'sfxon')
      act(async () => { await api('/api/admin/gala', 'POST', { sfxOn: e.target.checked }); await reload(); });
    if (e.target.dataset.a === 'musicvol') {
      const v = Number(e.target.value);
      act(async () => { await api('/api/admin/gala', 'POST', { musicVol: v }); await reload(); });
    }
    if (e.target.dataset.a === 'presentmode')
      act(async () => { await api('/api/admin/gala', 'POST', { presentMode: e.target.checked }); await reload(); });
  });

  root.addEventListener('toggle', (e) => { // recuerda qué premios están abiertos
    const c = e.target.closest && e.target.closest('details.cat');
    if (c) { const id = Number(c.dataset.cat); if (c.open) openCats.add(id); else openCats.delete(id); }
    const h = e.target.matches && e.target.matches('details.help') ? e.target : null; // desplegables de ayuda: recuerda cuáles están abiertos
    if (h) { const k = tab + ':' + [...document.querySelectorAll('details.help')].indexOf(h); if (h.open) openHelp.add(k); else openHelp.delete(k); }
  }, true);
  document.addEventListener('keydown', (e) => { // 1-6: saltar de pestaña sin ratón (no mientras se escribe)
    const t = e.target;
    if (!loggedIn || e.ctrlKey || e.metaKey || e.altKey || (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable))) return;
    const k = TABS[Number(e.key) - 1];
    if (k) { tab = k[0]; LS.set('adm_tab', tab); shell(); window.scrollTo(0, 0); }
  });

  // Foto: se reduce en el navegador (máx. 800px) para que cargue rápido en los móviles.
  async function shrink(file) {
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.86));
    } catch { return file; }
  }
  async function onFile(e) {
    const f = e.target.files[0];
    if (!f || !(pendingNominee || pendingPerson)) return;
    act(async () => {
      const blob = await shrink(f);
      await api(pendingPerson ? `/api/admin/people/${pendingPerson}/photo` : `/api/admin/nominees/${pendingNominee}/photo`, 'POST', undefined, blob);
      await reload();
    }, 'Foto actualizada');
  }

  // ---------- arranque y tiempo real ----------
  async function refreshLive() {
    if (!loggedIn) return;
    try {
      await load();
      renderHead();
      const sig = D.phase === 'present' ? [D.presIdx, D.roundCat].join() : null; // en la presentación solo se redibuja si cambia algo (se consulta cada segundo)
      if (sig !== null && sig === lastLiveSig) return;
      lastLiveSig = sig;
      if (tab === 'cats' || tab === 'people') return; // no pisar ediciones en curso
      if (root.contains(document.activeElement) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      renderTab();
    } catch {}
  }
  async function start() {
    await load();
    shell();
    if (!start.es) {
      start.es = new EventSource('/api/events?host=1'); // el admin no cuenta como participante
      start.es.addEventListener('v', refreshLive); // también llega al empezar/acabar de hablar el locutor
      setInterval(() => document.querySelectorAll('.cd[data-end]').forEach((el) => { el.textContent = mmss(Number(el.dataset.end) - (Date.now() + offset)); }), 250);
      let tk = 0; // durante la presentación se mira cada segundo si el locutor sigue hablando (bloquea «Siguiente nominado»); el resto del tiempo, cada 4 s
      setInterval(() => { if (D && D.phase === 'present' || ++tk % 4 === 0) refreshLive(); }, 1000);
    }
  }
  (async () => {
    try { await load(); loggedIn = true; await start(); } catch { renderLogin(); }
  })();
})();
