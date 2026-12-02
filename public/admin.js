(() => {
  'use strict';
  const root = document.getElementById('root');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s, r = document) => r.querySelector(s);
  let D = null, tab = 'gala', pendingNominee = null, loggedIn = false;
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
  async function load() { D = await api('/api/admin/overview'); }
  const STATUS = {
    off: ['EN ESPERA', 'Los participantes ven la pantalla de bienvenida'],
    open: ['VOTACIÓN ABIERTA', 'Los participantes pueden votar ahora'],
    closed: ['VOTACIÓN CERRADA', 'Solo se pueden ver resultados'],
  };

  // ---------- vistas ----------
  function shell() {
    root.innerHTML = `<header class="atop"><div class="wrap"><div class="brand"><img src="/logo.jpg" alt="" width="52" height="53"><h1>Tarraco Awards · Admin</h1></div>
      <button class="btn sm" data-a="logout">Cerrar sesión</button></div></header><div class="wrap">
      <div class="tabs" role="tablist">${[['gala', 'Gala'], ['cats', 'Categorías y nominados'], ['results', 'Resultados'], ['tools', 'Herramientas']]
        .map(([k, l]) => `<button class="tab ${tab === k ? 'on' : ''}" role="tab" aria-selected="${tab === k}" data-a="tab" data-v="${k}">${l}</button>`).join('')}</div>
      <div id="body"></div></div>
      <input type="file" id="file" accept="image/*" hidden>`;
    $('#file').addEventListener('change', onFile);
    renderTab();
  }

  function renderTab() {
    if (!D) return;
    $('#body').innerHTML = { gala: galaView, cats: catsView, results: resultsView, tools: toolsView }[tab]();
  }

  function galaView() {
    const [label, desc] = STATUS[D.status];
    return `<div class="status ${D.status}"><b>${label}</b><span>${desc}</span></div>
    <div class="btns">
      <button class="btn big go" data-a="gala" data-v="open" ${D.status === 'open' ? 'disabled' : ''}>Activar gala y abrir votación</button>
      <button class="btn big" data-a="gala" data-v="closed" ${D.status === 'closed' ? 'disabled' : ''}>Cerrar votaciones</button>
      <button class="btn big" data-a="gala" data-v="off" ${D.status === 'off' ? 'disabled' : ''}>Desactivar (pantalla de bienvenida)</button>
    </div>
    <div class="stats">
      <div class="stat"><b>${D.totalVotes}</b><span>Votos</span></div>
      <div class="stat"><b>${D.voters}</b><span>Han votado</span></div>
      <div class="stat"><b>${D.connected}</b><span>Conectados</span></div>
    </div>
    <div class="grid2">
      <div class="card"><h3>Código QR de participación</h3>
        <img class="qr" src="/api/admin/qr.svg?v=${encodeURIComponent(D.publicUrl)}" alt="QR">
        <div class="url"><input type="text" aria-label="URL pública" id="purl" value="${esc(D.publicUrl)}"><button class="btn sm" data-a="copy">Copiar</button></div>
        <div class="url"><button class="btn sm" data-a="saveurl">Guardar URL</button><a class="btn sm" href="${esc(D.publicUrl)}/" target="_blank" rel="noopener">Abrir página</a></div>
        <p class="muted">El QR es permanente: no cambia al activar o desactivar la gala. Si cambias la URL, hay que volver a imprimir/proyectar el QR.</p>
      </div>
      <div class="card"><h3>Opciones</h3>
        <label class="chk"><input type="checkbox" data-a="allowchange" ${D.allowChange ? 'checked' : ''}> Permitir que los participantes cambien su voto</label>
        <p class="muted">Desactivado por defecto: un voto confirmado no se puede modificar.</p>
        <p class="muted">Esta página no hace falta tenerla abierta: el estado vive en el servidor.</p>
      </div></div>`;
  }

  function catsView() {
    return `<div class="btns" style="margin-bottom:14px"><div style="flex:1;display:flex;gap:8px"><input type="text" aria-label="Nombre de la nueva categoría" id="newcat" placeholder="Nombre de la nueva categoría (p. ej. El/La más…)" maxlength="80">
      <button class="btn go" data-a="addcat">Añadir categoría</button></div></div>
    ${D.categories.map((c, i) => `
      <div class="card cadm" data-cat="${c.id}">
        <div class="chead"><div class="f">
          <input type="text" aria-label="Nombre del premio" data-f="name" value="${esc(c.name)}" maxlength="80" placeholder="Nombre del premio">
          <textarea aria-label="Frase o descripción" data-f="desc" rows="2" maxlength="200" placeholder="Frase divertida / descripción">${esc(c.description)}</textarea></div>
          <div class="acts">
            <button class="btn sm" data-a="catup" ${i === 0 ? 'disabled' : ''} >Subir</button>
            <button class="btn sm" data-a="catdown" ${i === D.categories.length - 1 ? 'disabled' : ''} >Bajar</button>
            <button class="btn sm" data-a="catactive" aria-pressed="${c.active}">${c.active ? 'Visible' : 'Oculta'}</button>
            <button class="btn sm go" data-a="savecard">Guardar</button>
            <button class="btn sm danger" data-a="delcat">Eliminar</button></div></div>
        <div class="noms">${c.nominees.map((n, j) => `
          <div class="nrow" data-nom="${n.id}">
            <button class="th" data-a="photo" aria-label="Cambiar foto de ${esc(n.name)}">${n.photo ? `<img src="${esc(n.photo)}" alt="" style="width:100%;height:100%;object-fit:cover">` : `<span class="ini">${esc(n.name.slice(0, 1).toUpperCase())}</span>`}</button>
            <input type="text" aria-label="Nombre del nominado" data-f="nname" value="${esc(n.name)}" maxlength="60">
            <div class="acts">
              <button class="btn sm" data-a="nomup" ${j === 0 ? 'disabled' : ''}>Subir</button>
              <button class="btn sm" data-a="nomdown" ${j === c.nominees.length - 1 ? 'disabled' : ''}>Bajar</button>
              ${n.photo ? '<button class="btn sm" data-a="rmphoto">Quitar foto</button>' : ''}
              <button class="btn sm danger" data-a="delnom">Eliminar</button></div></div>`).join('')}
          ${c.nominees.length < 4
            ? `<div class="nrow add"><input type="text" aria-label="Nuevo nominado" data-f="addnom" placeholder="Nuevo nominado (${c.nominees.length}/4)" maxlength="60"><button class="btn sm go" data-a="addnom">Añadir</button></div>`
            : '<p class="muted" style="margin:4px 0 0">Máximo de 4 nominados alcanzado.</p>'}
        </div></div>`).join('') || '<p class="muted">Aún no hay categorías.</p>'}`;
  }

  function resultsView() {
    return `<div class="stats"><div class="stat"><b>${D.totalVotes}</b><span>Votos totales</span></div>
      <div class="stat"><b>${D.voters}</b><span>Participantes</span></div>
      <div class="stat"><b>${D.categories.length}</b><span>Categorías</span></div></div>
      ${D.categories.map((c) => {
        const top = Math.max(0, ...c.nominees.map((n) => n.votes));
        return `<div class="card cadm" data-cat="${c.id}"><div class="top" style="margin:0 0 6px"><h3 style="margin:0">${esc(c.name)} <span class="muted">· ${c.total} votos${c.active ? '' : ' · oculta'}</span></h3>
          <button class="btn sm danger" data-a="resetcat">Reiniciar categoría</button></div>
          ${c.nominees.map((n) => { const pct = c.total ? Math.round((n.votes / c.total) * 1000) / 10 : 0; return `
            <div class="rrow ${top > 0 && n.votes === top ? 'lead' : ''}"><div class="rtop"><span class="rn">${esc(n.name)}${top > 0 && n.votes === top ? ' (en cabeza)' : ''}</span><span class="rv"><b>${n.votes}</b> · ${pct}%</span></div>
            <div class="bar"><i style="width:${pct}%"></i></div></div>`; }).join('') || '<p class="muted">Sin nominados.</p>'}</div>`;
      }).join('')}`;
  }

  function toolsView() {
    return `<div class="grid2">
      <div class="card"><h3>Copia de seguridad</h3>
        <p class="muted">Se hace una copia automática al cambiar el estado de la gala y antes de cualquier borrado. Se guardan en <code>data/backups/</code>.</p>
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
    await api('/api/admin/categories/' + id, 'PUT', { name: $('[data-f=name]', card).value, description: $('[data-f=desc]', card).value });
    for (const row of card.querySelectorAll('[data-nom]'))
      await api('/api/admin/nominees/' + row.dataset.nom, 'PUT', { name: $('[data-f=nname]', row).value });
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
    const a = el.dataset.a, card = cardOf(el), row = el.closest('[data-nom]');
    const cid = card && Number(card.dataset.cat), nid = row && Number(row.dataset.nom);
    act(async () => {
      switch (a) {
        case 'tab': tab = el.dataset.v; LS.set('adm_tab', tab); shell(); break;
        case 'logout': await api('/api/admin/logout', 'POST', {}); loggedIn = false; renderLogin(); break;
        case 'gala': {
          const v = el.dataset.v;
          if (v === 'off' && !confirm('¿Desactivar la gala? Los participantes volverán a ver la pantalla de bienvenida y no podrán votar.')) return;
          if (v === 'closed' && !confirm('¿Cerrar las votaciones? Nadie podrá votar más y todos verán los resultados.')) return;
          await api('/api/admin/gala', 'POST', { status: v });
          await reload();
          break;
        }
        case 'copy': await navigator.clipboard.writeText($('#purl').value); toast('URL copiada', true); break;
        case 'saveurl': await api('/api/admin/settings', 'POST', { publicUrl: $('#purl').value.trim() }); await reload(); toast('URL guardada', true); break;
        case 'addcat': {
          const name = $('#newcat').value.trim();
          if (!name) return toast('Escribe un nombre');
          await api('/api/admin/categories', 'POST', { name });
          await reload();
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
          await api(`/api/admin/categories/${cid}/nominees`, 'POST', { name: input.value });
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
        case 'photo': await saveCard(card); pendingNominee = nid; $('#file').value = ''; $('#file').click(); break;
        case 'rmphoto': await api(`/api/admin/nominees/${nid}/photo`, 'DELETE'); await reload(); break;
        case 'resetcat': {
          const c = D.categories.find((x) => x.id === cid);
          if (prompt(`Vas a borrar los ${c.total} votos de "${c.name}".\nEscribe REINICIAR para confirmar:`) !== 'REINICIAR') return toast('Cancelado');
          await api('/api/admin/reset', 'POST', { confirm: 'REINICIAR', categoryId: cid });
          await reload();
          toast('Categoría reiniciada', true);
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
  root.addEventListener('change', (e) => {
    if (e.target.dataset.a === 'allowchange')
      act(async () => { await api('/api/admin/gala', 'POST', { allowChange: e.target.checked }); await reload(); });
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
    if (!f || !pendingNominee) return;
    act(async () => {
      const blob = await shrink(f);
      await api(`/api/admin/nominees/${pendingNominee}/photo`, 'POST', undefined, blob);
      await reload();
    }, 'Foto actualizada');
  }

  // ---------- arranque y tiempo real ----------
  async function refreshLive() {
    if (!loggedIn) return;
    try {
      await load();
      if (tab === 'cats') return;                       // no pisar ediciones en curso
      if (tab === 'gala' && root.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
      renderTab();
    } catch {}
  }
  async function start() {
    await load();
    shell();
    if (!start.es) {
      start.es = new EventSource('/api/events');
      start.es.addEventListener('v', refreshLive);
      setInterval(refreshLive, 4000);
    }
  }
  (async () => {
    try { await load(); loggedIn = true; await start(); } catch { renderLogin(); }
  })();
})();
