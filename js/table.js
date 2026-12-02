// Spieltisch-Ansicht: oben die Gegner (kleiner), unten das eigene Feld groß, ganz unten die eigene Hand.
// Zeichnet nur – Aktionen (ziehen, ausspielen, tappen …) kommen in Etappe 4.
// Positionen auf dem Spielfeld sind Anteile (0..1) der Feldgröße, damit dasselbe Feld groß und klein gleich aussieht.
window.OG = window.OG || {};

OG.table = (function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Eigene Kartenrückseite (bewusst nicht die echte Magic-Rückseite)
  const back = (cls) => `<div class="card back${cls ? ' ' + cls : ''}">${OG.icon('coffee')}</div>`;

  function card(c, cls) {
    if (!c) return '';
    const img = c.img ? `<img src="${esc(c.img)}" alt="${esc(c.name)}" loading="lazy" draggable="false">` : `<span class="card-name">${esc(c.name)}</span>`;
    return `<div class="card${cls ? ' ' + cls : ''}" data-iid="${esc(c.iid)}" data-img="${esc(c.img || '')}" data-back="${esc(c.back || '')}" title="${esc(c.name)}">${img}</div>`;
  }

  function battlefield(list) {
    return list.map((c) => {
      const x = Math.min(Math.max(Number(c.x) || 0, 0), 1), y = Math.min(Math.max(Number(c.y) || 0, 0), 1);
      return `<div class="bf-slot${c.tapped ? ' tapped' : ''}" style="left:${(x * 100).toFixed(2)}%;top:${(y * 100).toFixed(2)}%">${card(c)}</div>`;
    }).join('');
  }

  // Stapel (Friedhof/Exil): oberste Karte sichtbar + Anzahl
  function pile(label, list, icon) {
    const top = list.length ? list[list.length - 1] : null;
    return `<div class="pile" title="${esc(label)}: ${list.length}">
      <div class="pile-card">${top ? card(top) : '<div class="card empty"></div>'}</div>
      <div class="pile-label">${OG.icon(icon)} ${esc(label)} <b>${list.length}</b></div>
    </div>`;
  }

  function counts(z) {
    const hand = typeof z.hand === 'number' ? z.hand : z.hand.length;
    return `<span title="Handkarten">${OG.icon('hand')} ${hand}</span>
      <span title="Bibliothek">${OG.icon('layers')} ${z.library}</span>
      <span title="Friedhof">${OG.icon('skull')} ${z.graveyard.length}</span>
      <span title="Exil">${OG.icon('ban')} ${z.exile.length}</span>`;
  }

  function opponent(p, z) {
    return `<div class="opp${p.online ? '' : ' offline'}">
      <div class="opp-head">
        <span class="pname">${esc(p.name)}${p.online ? '' : ' <span class="badge bad">getrennt</span>'}</span>
        <span class="opp-life">${OG.icon('heart')} ${p.life}</span>
      </div>
      <div class="opp-counts">${counts(z)}</div>
      <div class="opp-body">
        <div class="opp-cmd">${z.command.map((c) => card(c)).join('') || '<div class="card empty"></div>'}</div>
        <div class="bf bf-small">${battlefield(z.battlefield)}</div>
      </div>
    </div>`;
  }

  // view: OG.game.viewFor(...), players: Spielerliste aus dem Netz, meId: eigene ID
  function render(root, view, players, meId) {
    const byId = new Map(players.map((p) => [p.id, p]));
    const seated = view.order.includes(meId);
    // Gegner in Sitzreihenfolge, beginnend nach mir
    const idx = seated ? view.order.indexOf(meId) : -1;
    const others = view.order.slice(idx + 1).concat(view.order.slice(0, Math.max(idx, 0))).filter((id) => id !== meId);

    const opps = `<div class="opps opps-${others.length}">${others.map((id) => opponent(byId.get(id) || { name: '?', life: 0, online: false }, view.zones[id])).join('')}</div>`;
    if (!seated) {
      root.innerHTML = opps + '<div class="panel muted">Du schaust zu (kein Deck beim Spielstart).</div>';
      return;
    }
    const me = byId.get(meId) || { life: 0 };
    const z = view.zones[meId];
    root.innerHTML = `${opps}
      <div class="me-area">
        <div class="me-side">
          <div class="me-life">
            <div class="life">${OG.icon('heart')}<span>${me.life}</span></div>
            <div class="life-buttons">
              <button data-d="-5">−5</button>
              <button data-d="-1" aria-label="1 Leben weniger">${OG.icon('minus')}</button>
              <button data-d="1" aria-label="1 Leben mehr">${OG.icon('plus')}</button>
              <button data-d="5">+5</button>
            </div>
          </div>
          <div class="zone-label">Commander-Zone</div>
          <div class="me-cmd">${z.command.map((c) => card(c)).join('') || '<div class="card empty"></div>'}</div>
          <div class="me-piles">
            <div class="pile" title="Bibliothek: ${z.library}">
              <div class="pile-card">${z.library ? back() : '<div class="card empty"></div>'}</div>
              <div class="pile-label">${OG.icon('layers')} Bibliothek <b>${z.library}</b></div>
            </div>
            ${pile('Friedhof', z.graveyard, 'skull')}
            ${pile('Exil', z.exile, 'ban')}
          </div>
        </div>
        <div class="bf bf-big">${battlefield(z.battlefield)}${z.battlefield.length ? '' : '<div class="bf-empty muted">Dein Spielfeld</div>'}</div>
      </div>
      <div class="hand-area">
        <div class="zone-label">Deine Hand (${z.hand.length}) – sehen nur du</div>
        <div class="hand">${z.hand.map((c) => card(c)).join('')}</div>
      </div>`;
  }

  // Große Vorschau beim Darüberfahren (für alle Karten mit Bild)
  function initPreview(root, box) {
    root.addEventListener('mouseover', (e) => {
      const el = e.target.closest('.card[data-img]');
      if (!el || !el.dataset.img) return;
      const backImg = el.dataset.back;
      box.innerHTML = `<img src="${esc(el.dataset.img)}" alt="">` + (backImg ? `<img src="${esc(backImg)}" alt="">` : '');
      // Vorschau auf der gegenüberliegenden Seite der Maus anzeigen
      box.classList.toggle('left', e.clientX > window.innerWidth / 2);
      box.hidden = false;
    });
    root.addEventListener('mouseout', (e) => {
      const el = e.target.closest('.card[data-img]');
      if (el && !el.contains(e.relatedTarget)) box.hidden = true;
    });
  }

  return { render, initPreview };
})();
