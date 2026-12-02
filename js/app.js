// EDH Café – Oberfläche des Verbindungstests (Etappe 1): Raum eröffnen/beitreten, Spieler und Lebenspunkte live.
window.OG = window.OG || {};

(function () {
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let session = null;     // Rückgabe von OG.host / OG.join
  let isHost = false;
  let roomCode = null;

  function store(key, val) { try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch (e) { return null; } }

  function show(view) {
    $('#view-start').hidden = view !== 'start';
    $('#view-room').hidden = view !== 'room';
  }

  function message(text, kind) {
    const box = $('#msg');
    box.textContent = text || '';
    box.className = 'msg' + (kind ? ' ' + kind : '');
    box.hidden = !text;
  }

  function readName() {
    const name = $('#name').value.trim().slice(0, 24);
    if (!name) { message('Bitte zuerst einen Namen eingeben.', 'error'); $('#name').focus(); return null; }
    store('og.name.v1', name);
    return name;
  }

  function busy(on, text) {
    document.querySelectorAll('#view-start button').forEach((b) => { b.disabled = on; });
    if (on) message(text, 'info');
  }

  const callbacks = {
    onOpen(code) {
      roomCode = code;
      message('');
      show('room');
      renderRoomInfo();
    },
    onState(players, meId) { renderPlayers(players, meId); },
    onError(text) {
      busy(false);
      if (session) { session.leave(); session = null; }
      show('start');
      message(text, 'error');
    },
    onInfo(text) { toast(text); },
    onClosed(text) {
      session = null;
      show('start');
      busy(false);
      message(text, 'error');
    },
  };

  function createRoom() {
    const name = readName();
    if (!name) return;
    busy(true, 'Raum wird eröffnet …');
    isHost = true;
    session = OG.host(name, callbacks);
  }

  function joinRoom() {
    const name = readName();
    if (!name) return;
    const code = OG.normalizeCode($('#code').value);
    if (code.length !== 5) { message('Der Raum-Code hat 5 Zeichen.', 'error'); $('#code').focus(); return; }
    busy(true, 'Verbinde mit Raum ' + code + ' …');
    isHost = false;
    session = OG.join(code, name, callbacks);
  }

  function leaveRoom() {
    if (isHost && !confirm('Wenn du als Gastgeber gehst, endet das Spiel für alle. Wirklich verlassen?')) return;
    if (session) session.leave();
    session = null;
    show('start');
    busy(false);
    message('');
    history.replaceState(null, '', location.pathname);
  }

  function inviteLink() {
    if (location.protocol === 'file:') return null;   // lokale Datei: Link wäre für andere nutzlos
    return location.origin + location.pathname + '?raum=' + roomCode;
  }

  function renderRoomInfo() {
    $('#room-code').textContent = roomCode;
    $('#room-role').innerHTML = isHost
      ? OG.icon('crown') + ' Du bist Gastgeber. Lass dieses Fenster offen, sonst endet das Spiel für alle.'
      : 'Du bist Mitspieler.';
    $('#copy-link').hidden = !inviteLink();
  }

  const ROUTE_LABEL = {
    selbst: ['Gastgeber', 'host'],
    lokal: ['gleiches Netz', 'ok'],
    direkt: ['direkt', 'ok'],
    umweg: ['über Umweg', 'warn'],
  };

  function renderPlayers(players, meId) {
    const online = players.filter((p) => p.online).length;
    $('#player-count').textContent = `${online} von ${players.length} verbunden`;
    $('#players').innerHTML = players.map((p) => {
      const mine = p.id === meId;
      const route = ROUTE_LABEL[p.route] || ['wird geprüft …', ''];
      const status = !p.online
        ? `<span class="badge bad">${OG.icon('circle-x')} getrennt</span>`
        : `<span class="badge ${route[1]}">${p.host ? OG.icon('crown') : OG.icon('circle-check-big')} ${route[0]}</span>`
          + (p.ms != null ? ` <span class="ms" title="Zeit für Hin- und Rückweg einer Nachricht zum Gastgeber">${p.ms} ms</span>` : '');
      const controls = mine ? `
        <div class="life-buttons">
          <button data-d="-5">−5</button>
          <button data-d="-1" aria-label="1 Leben weniger">${OG.icon('minus')}</button>
          <button data-d="1" aria-label="1 Leben mehr">${OG.icon('plus')}</button>
          <button data-d="5">+5</button>
        </div>` : '';
      return `
        <div class="player${mine ? ' mine' : ''}${p.online ? '' : ' offline'}">
          <div class="player-head"><span class="pname">${esc(p.name)}${mine ? ' <span class="you">(du)</span>' : ''}</span>${status}</div>
          <div class="life">${OG.icon('heart')}<span>${p.life}</span></div>
          ${controls}
        </div>`;
    }).join('');
  }

  let toastTimer;
  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
  }

  function init() {
    OG.fillIcons();
    $('#name').value = store('og.name.v1') || '';
    const fromLink = OG.normalizeCode(new URLSearchParams(location.search).get('raum'));
    if (fromLink) { $('#code').value = fromLink; $('#join-hint').hidden = false; }

    $('#btn-create').addEventListener('click', createRoom);
    $('#btn-join').addEventListener('click', joinRoom);
    $('#code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
    $('#code').addEventListener('input', (e) => { e.target.value = OG.normalizeCode(e.target.value); });
    $('#btn-leave').addEventListener('click', leaveRoom);
    $('#copy-link').addEventListener('click', () => {
      const link = inviteLink();
      navigator.clipboard.writeText(link).then(() => toast('Einladungslink kopiert.'), () => prompt('Link kopieren:', link));
    });
    $('#players').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-d]');
      if (b && session) session.changeLife(Number(b.dataset.d));
    });
    window.addEventListener('beforeunload', (e) => {
      if (session && isHost) { e.preventDefault(); e.returnValue = ''; }
    });
    show('start');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
