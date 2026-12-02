// Spieltisch-Ansicht und Bedienung mit der Maus.
// Oben die Gegner (kleiner), unten das eigene Feld groß, ganz unten die eigene Hand.
// Positionen auf dem Spielfeld sind Anteile (0..1) der Feldgröße, damit dasselbe Feld groß und klein gleich aussieht.
//
// Bedienung (nur eigene Karten):
//   Ziehen & Ablegen  – Karte auf Spielfeld, Hand, Bibliothek, Friedhof, Exil oder Commander-Zone ziehen
//                       (Spielfeld mit Rasterfang; Alt gedrückt = frei ablegen)
//   Klick             – Karte auf dem Spielfeld tappen/enttappen; Klick auf die Bibliothek = 1 Karte ziehen
//   Doppelklick       – Handkarte ausspielen (nächster freier Rasterplatz)
//   Rechtsklick       – Menü mit allen Möglichkeiten
//   Klick auf Friedhof/Exil (auch bei Gegnern) – alle Karten darin ansehen
window.OG = window.OG || {};

OG.table = (function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Rasterfang auf dem eigenen Spielfeld (Pixel): Kartenbreite 86 + Abstand, senkrecht halbe Kartenhöhe zum versetzten Stapeln
  const GRID_W = 96, GRID_H = 60, GRID_PAD = 6;
  const ZONE_NAME = { hand: 'Hand', library: 'Bibliothek', battlefield: 'Spielfeld', graveyard: 'Friedhof', exile: 'Exil', command: 'Commander-Zone' };

  let st = { view: null, players: [], meId: null, act: () => {}, openPile: null };

  // Eigene Kartenrückseite (bewusst nicht die echte Magic-Rückseite)
  const back = () => `<div class="card back">${OG.icon('coffee')}</div>`;

  // zone: nur bei eigenen Karten gesetzt → macht sie bedienbar
  function card(c, zone) {
    if (!c) return '';
    const img = c.img ? `<img src="${esc(c.img)}" alt="${esc(c.name)}" loading="lazy" draggable="false">` : `<span class="card-name">${esc(c.name)}</span>`;
    const tax = c.cmd && c.tax ? `<span class="tax" title="Commander-Steuer: so oft aus der Commander-Zone gewirkt">+${c.tax * 2}</span>` : '';
    return `<div class="card${zone ? ' own' : ''}" data-iid="${esc(c.iid)}"${zone ? ` data-zone="${zone}"` : ''} data-img="${esc(c.img || '')}" data-back="${esc(c.back || '')}" title="${esc(c.name)}">${img}${tax}</div>`;
  }

  function battlefield(list, own) {
    return list.map((c) => {
      const x = Math.min(Math.max(Number(c.x) || 0, 0), 1), y = Math.min(Math.max(Number(c.y) || 0, 0), 1);
      return `<div class="bf-slot${c.tapped ? ' tapped' : ''}" style="left:${(x * 100).toFixed(2)}%;top:${(y * 100).toFixed(2)}%">${card(c, own ? 'battlefield' : null)}</div>`;
    }).join('');
  }

  // Stapel (Friedhof/Exil): oberste Karte sichtbar + Anzahl; Klick öffnet die Liste
  function pile(pid, zone, list, icon, own) {
    const top = list.length ? list[list.length - 1] : null;
    return `<div class="pile" data-drop="${own ? zone : ''}" data-pile="${pid}:${zone}" title="${ZONE_NAME[zone]}: ${list.length} – anklicken zum Ansehen">
      <div class="pile-card">${top ? card(top, own ? zone : null) : '<div class="card empty"></div>'}</div>
      <div class="pile-label">${OG.icon(icon)} <b>${list.length}</b></div>
    </div>`;
  }

  function opponent(pid, p, z) {
    const hand = typeof z.hand === 'number' ? z.hand : z.hand.length;
    return `<div class="opp${p.online ? '' : ' offline'}">
      <div class="opp-head">
        <span class="pname">${esc(p.name)}${p.online ? '' : ' <span class="badge bad">getrennt</span>'}</span>
        <span class="opp-life">${OG.icon('heart')} ${p.life}</span>
      </div>
      <div class="opp-counts">
        <span title="Handkarten">${OG.icon('hand')} ${hand}</span>
        <span title="Bibliothek">${OG.icon('layers')} ${z.library}</span>
        <button class="link" data-pile="${pid}:graveyard" title="Friedhof ansehen">${OG.icon('skull')} ${z.graveyard.length}</button>
        <button class="link" data-pile="${pid}:exile" title="Exil ansehen">${OG.icon('ban')} ${z.exile.length}</button>
      </div>
      <div class="opp-body">
        <div class="opp-cmd">${z.command.map((c) => card(c)).join('') || '<div class="card empty"></div>'}</div>
        <div class="bf bf-small">${battlefield(z.battlefield, false)}</div>
      </div>
    </div>`;
  }

  // view: OG.game.viewFor(...), players: Spielerliste aus dem Netz, meId: eigene ID
  function render(root, view, players, meId) {
    st.view = view; st.players = players; st.meId = meId;
    const byId = new Map(players.map((p) => [p.id, p]));
    const seated = view.order.includes(meId);
    const idx = seated ? view.order.indexOf(meId) : -1;
    const others = view.order.slice(idx + 1).concat(view.order.slice(0, Math.max(idx, 0))).filter((id) => id !== meId);

    const opps = `<div class="opps opps-${others.length}">${others.map((id) => opponent(id, byId.get(id) || { name: '?', life: 0, online: false }, view.zones[id])).join('')}</div>`;
    if (!seated) {
      root.innerHTML = opps + '<div class="panel muted">Du schaust zu (kein Deck beim Spielstart).</div>';
      renderPile();
      return;
    }
    const me = byId.get(meId) || { life: 0 };
    const z = view.zones[meId];
    // Eigener Bereich: oben das große Spielfeld, unten eine Leiste mit Leben, Commander, Hand und Stapeln
    root.innerHTML = `${opps}
      <div class="me-area">
        <div class="bf bf-big" data-drop="battlefield">${battlefield(z.battlefield, true)}${z.battlefield.length ? '' : '<div class="bf-empty muted">Dein Spielfeld – Karten hierher ziehen</div>'}</div>
      </div>
      <div class="me-bar">
        <div class="bar-block me-stats">
          <div class="me-life" title="Deine Lebenspunkte">
            <button data-d="-5" title="5 Leben weniger">−5</button>
            <button data-d="-1" title="1 Leben weniger">−</button>
            <span class="life-num">${OG.icon('heart')}${me.life}</span>
            <button data-d="1" title="1 Leben mehr">+</button>
            <button data-d="5" title="5 Leben mehr">+5</button>
          </div>
          <div class="me-buttons">
            <button data-act="draw" title="1 Karte ziehen (oder Klick auf die Bibliothek)">${OG.icon('hand')} Ziehen</button>
            <button data-act="untapAll" title="Alle deine Karten enttappen">${OG.icon('rotate-ccw')} Enttappen</button>
          </div>
        </div>
        <div class="bar-block me-cmd" data-drop="command" title="Commander-Zone">${z.command.map((c) => card(c, 'command')).join('') || '<div class="card empty"></div>'}</div>
        <div class="hand-area" data-drop="hand" title="Deine Hand – sehen nur du. Doppelklick = ausspielen, Rechtsklick = Menü, Maus darüber = groß ansehen">
          <div class="hand-count">${OG.icon('hand')}<b>${z.hand.length}</b></div>
          <div class="hand">${z.hand.map((c) => card(c, 'hand')).join('')}</div>
        </div>
        <div class="bar-block me-piles">
          <div class="pile lib" data-drop="library" title="Bibliothek: ${z.library} – Klick = 1 Karte ziehen, Rechtsklick = mehr">
            <div class="pile-card">${z.library ? back() : '<div class="card empty"></div>'}</div>
            <div class="pile-label">${OG.icon('layers')} <b>${z.library}</b></div>
          </div>
          ${pile(meId, 'graveyard', z.graveyard, 'skull', true)}
          ${pile(meId, 'exile', z.exile, 'ban', true)}
        </div>
      </div>`;
    renderPile();
  }

  // ---------------------------------------------------------------------------
  // Friedhof/Exil ansehen (Fenster bleibt bei neuen Ständen offen und wird aktualisiert)
  // ---------------------------------------------------------------------------
  function renderPile() {
    const box = document.getElementById('pile-modal');
    if (!box) return;
    if (!st.openPile || !st.view || !st.view.zones[st.openPile.pid]) { box.hidden = true; return; }
    const { pid, zone } = st.openPile;
    const own = pid === st.meId;
    const list = st.view.zones[pid][zone] || [];
    const p = st.players.find((x) => x.id === pid);
    box.innerHTML = `<div class="pile-dialog">
      <div class="pile-dialog-head">
        <h2>${ZONE_NAME[zone]} von ${esc(p ? p.name : '?')} (${list.length})</h2>
        <button data-close>${OG.icon('circle-x')} Schließen</button>
      </div>
      ${own ? '<div class="muted small">Rechtsklick auf eine Karte = Menü (z. B. zurück auf die Hand). Karten lassen sich auch direkt aufs Spielfeld ziehen.</div>' : ''}
      <div class="pile-cards">${list.slice().reverse().map((c) => card(c, own ? zone : null)).join('') || '<span class="muted">leer</span>'}</div>
    </div>`;
    box.hidden = false;
  }

  // ---------------------------------------------------------------------------
  // Rechtsklick-Menü
  // ---------------------------------------------------------------------------
  function closeMenu() { const m = document.getElementById('ctx-menu'); if (m) m.remove(); }

  function openMenu(x, y, items) {
    closeMenu();
    const m = document.createElement('div');
    m.id = 'ctx-menu';
    m.className = 'ctx-menu';
    m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button data-i="${i}">${it.icon ? OG.icon(it.icon) : ''} ${esc(it.label)}</button>`).join('');
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
    m.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
    m.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      closeMenu();
      items[Number(b.dataset.i)].run();
    });
  }

  function cardMenu(iid, zone) {
    const act = st.act;
    const moveTo = (to, extra) => () => act({ a: 'move', iid, to, ...extra });
    const items = [];
    if (zone === 'battlefield') items.push({ label: 'Tappen / Enttappen', icon: 'rotate-cw', run: () => act({ a: 'tap', iid }) }, '-');
    if (zone !== 'battlefield') items.push({ label: 'Aufs Spielfeld', icon: 'play', run: () => playToFreeSpot(iid) });
    if (zone !== 'hand') items.push({ label: 'Auf die Hand', icon: 'hand', run: moveTo('hand') });
    if (zone !== 'graveyard') items.push({ label: 'In den Friedhof', icon: 'skull', run: moveTo('graveyard') });
    if (zone !== 'exile') items.push({ label: 'Ins Exil', icon: 'ban', run: moveTo('exile') });
    items.push({ label: 'Oben auf die Bibliothek', icon: 'arrow-up', run: moveTo('library', { pos: 'top' }) });
    items.push({ label: 'Unter die Bibliothek', icon: 'arrow-down', run: moveTo('library', { pos: 'bottom' }) });
    const c = findCard(iid);
    if (zone !== 'command') items.push({ label: 'In die Commander-Zone', icon: 'crown', run: moveTo('command') });
    if (c && c.cmd) {
      items.push('-',
        { label: 'Commander-Steuer +2', icon: 'plus', run: () => act({ a: 'tax', iid, d: 1 }) },
        { label: 'Commander-Steuer −2', icon: 'minus', run: () => act({ a: 'tax', iid, d: -1 }) });
    }
    return items;
  }

  function libraryMenu() {
    const act = st.act;
    return [
      { label: '1 Karte ziehen', icon: 'hand', run: () => act({ a: 'draw', n: 1 }) },
      { label: 'Mehrere Karten ziehen …', icon: 'layers', run: () => {
        const n = parseInt(prompt('Wie viele Karten ziehen?', '2'), 10);
        if (n > 0) act({ a: 'draw', n });
      } },
      '-',
      { label: 'Bibliothek mischen', icon: 'shuffle', run: () => act({ a: 'shuffle' }) },
    ];
  }

  function findCard(iid) {
    const z = st.view && st.view.zones[st.meId];
    if (!z) return null;
    for (const k of ['hand', 'battlefield', 'graveyard', 'exile', 'command']) {
      const c = (z[k] || []).find((x) => x.iid === iid);
      if (c) return c;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Rasterfang
  // ---------------------------------------------------------------------------
  function snap(px, step, max) {
    const v = Math.round((px - GRID_PAD) / step) * step + GRID_PAD;
    return Math.min(Math.max(v, GRID_PAD), Math.max(max, GRID_PAD));
  }

  // nächster freier Rasterplatz (für Doppelklick / „Aufs Spielfeld“)
  function playToFreeSpot(iid) {
    const bf = document.querySelector('.bf-big');
    if (!bf) { st.act({ a: 'move', iid, to: 'battlefield' }); return; }
    const W = bf.clientWidth, H = bf.clientHeight;
    const taken = new Set((st.view.zones[st.meId].battlefield || []).map((b) => Math.round(b.x * W / GRID_W) + ':' + Math.round(b.y * H / GRID_H)));
    const cols = Math.max(Math.floor((W - 90) / GRID_W) + 1, 1);
    for (let row = 0; row < 20; row += 2) {        // Reihen im Abstand einer ganzen Kartenhöhe
      for (let col = 0; col < cols; col++) {
        const x = col * GRID_W + GRID_PAD, y = row * GRID_H + GRID_PAD;
        if (y > H - 60) break;
        if (!taken.has(Math.round(x / GRID_W) + ':' + Math.round(y / GRID_H))) { st.act({ a: 'move', iid, to: 'battlefield', x: x / W, y: y / H }); return; }
      }
    }
    st.act({ a: 'move', iid, to: 'battlefield' });
  }

  // ---------------------------------------------------------------------------
  // Maus: Ziehen & Ablegen, Klick, Doppelklick, Rechtsklick
  // ---------------------------------------------------------------------------
  function initInteractions(act) {
    st.act = act;
    let drag = null;   // { iid, zone, el, sx, sy, ox, oy, ghost, started }

    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (!e.target.closest('#ctx-menu')) closeMenu();
      const el = e.target.closest('.card.own');
      if (!el || !el.closest('#table, #pile-modal')) return;
      const r = el.getBoundingClientRect();
      drag = { iid: el.dataset.iid, zone: el.dataset.zone, el, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, w: r.width, started: false };
    });

    document.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (!drag.started) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return;
        drag.started = true;
        const g = drag.el.cloneNode(true);
        g.classList.add('ghost');
        g.style.width = drag.w + 'px';
        document.body.appendChild(g);
        drag.ghost = g;
        drag.el.classList.add('dragging-src');
        document.body.classList.add('dragging');
        document.getElementById('preview').hidden = true;
      }
      drag.ghost.style.left = (e.clientX - drag.ox) + 'px';
      drag.ghost.style.top = (e.clientY - drag.oy) + 'px';
      document.querySelectorAll('.drop-hover').forEach((n) => n.classList.remove('drop-hover'));
      const t = dropTarget(e);
      if (t) t.classList.add('drop-hover');
    });

    document.addEventListener('pointerup', (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (!d.started) {
        // einfacher Klick
        if (d.zone === 'battlefield') act({ a: 'tap', iid: d.iid });
        return;
      }
      d.ghost.remove();
      d.el.classList.remove('dragging-src');
      document.body.classList.remove('dragging');
      document.querySelectorAll('.drop-hover').forEach((n) => n.classList.remove('drop-hover'));
      const t = dropTarget(e);
      if (!t) return;
      const to = t.dataset.drop;
      if (to === 'battlefield') {
        const r = t.getBoundingClientRect();
        let x = e.clientX - d.ox - r.left, y = e.clientY - d.oy - r.top;
        if (!e.altKey) { x = snap(x, GRID_W, r.width - 90); y = snap(y, GRID_H, r.height - 60); }
        const pos = { x: x / r.width, y: y / r.height };
        act(d.zone === 'battlefield' ? { a: 'pos', iid: d.iid, ...pos } : { a: 'move', iid: d.iid, to: 'battlefield', ...pos });
      } else if (to !== d.zone) {
        act({ a: 'move', iid: d.iid, to, pos: 'top' });
      }
    });

    function dropTarget(e) {
      const ghost = drag && drag.ghost;
      if (ghost) ghost.style.display = 'none';
      const under = document.elementFromPoint(e.clientX, e.clientY);
      if (ghost) ghost.style.display = '';
      const t = under && under.closest('[data-drop]');
      return t && t.dataset.drop ? t : null;
    }

    document.addEventListener('dblclick', (e) => {
      const el = e.target.closest('.card.own');
      if (el && el.dataset.zone === 'hand') playToFreeSpot(el.dataset.iid);
    });

    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) { st.openPile = null; renderPile(); return; }
      if (e.target.closest('#pile-modal') && !e.target.closest('.pile-dialog')) { st.openPile = null; renderPile(); return; }   // Klick daneben
      if (!e.target.closest('#table')) return;
      const b = e.target.closest('button[data-act]');
      if (b) { act({ a: b.dataset.act, n: 1 }); return; }
      if (e.target.closest('.pile.lib')) { act({ a: 'draw', n: 1 }); return; }
      const p = e.target.closest('[data-pile]');
      if (p) { const [pid, zone] = p.dataset.pile.split(':'); st.openPile = { pid, zone }; renderPile(); }
    });

    document.addEventListener('contextmenu', (e) => {
      if (!e.target.closest('#table, #pile-modal')) return;
      const el = e.target.closest('.card.own');
      if (el) { e.preventDefault(); openMenu(e.clientX, e.clientY, cardMenu(el.dataset.iid, el.dataset.zone)); return; }
      if (e.target.closest('.pile.lib')) { e.preventDefault(); openMenu(e.clientX, e.clientY, libraryMenu()); }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeMenu(); if (st.openPile) { st.openPile = null; renderPile(); } }
    });
  }

  // Große Vorschau beim Darüberfahren (für alle Karten mit Bild)
  function initPreview(box) {
    document.addEventListener('mouseover', (e) => {
      if (document.body.classList.contains('dragging')) return;
      const el = e.target.closest('.card[data-img]');
      if (!el || !el.dataset.img || !el.closest('#table, #pile-modal')) return;
      const backImg = el.dataset.back;
      box.innerHTML = `<img src="${esc(el.dataset.img)}" alt="">` + (backImg ? `<img src="${esc(backImg)}" alt="">` : '');
      box.classList.toggle('left', e.clientX > window.innerWidth / 2);   // Vorschau auf der anderen Seite als die Maus
      box.hidden = false;
    });
    document.addEventListener('mouseout', (e) => {
      const el = e.target.closest('.card[data-img]');
      if (el && !el.contains(e.relatedTarget)) box.hidden = true;
    });
  }

  function reset() { st.openPile = null; renderPile(); closeMenu(); }

  return { render, initPreview, initInteractions, reset };
})();
