// EDH Café – Oberfläche des Verbindungstests (Etappe 1): Raum eröffnen/beitreten, Spieler und Lebenspunkte live.
window.OG = window.OG || {};

(function () {
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let session = null;     // Rückgabe von OG.host / OG.join
  let isHost = false;
  let roomCode = null;
  let myDeck = null;      // fertiges Deck (OG.deck.build) oder null
  let deckBusy = false;
  let last = {};          // letzter Stand vom Gastgeber: { players, meId, game }

  function store(key, val) { try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch (e) { return null; } }

  function show(view) {
    $('#view-start').hidden = view !== 'start';
    $('#view-room').hidden = view !== 'room';
    if (view === 'start') { document.body.classList.remove('in-game'); $('#preview').hidden = true; OG.table.reset(); last = {}; renderResume(); }
  }

  function message(text, kind) {
    const box = $('#msg');
    box.textContent = text || '';
    box.className = 'msg' + (kind ? ' ' + kind : '');
    box.hidden = !text;
  }

  function readName() {
    const name = $('#name').value.trim().slice(0, 12);   // höchstens 12 Zeichen (Nutzerwunsch, damit die Gegner-Spalte schmal bleibt)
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
      renderDeck();
      if (myDeck && myDeck.commanders.length) session.setDeck(OG.deck.forNetwork(myDeck));   // z. B. nach erneutem Beitreten
    },
    onState(players, meId, game, settings) {
      last = { players, meId, game, settings };
      const inGame = !!game;
      $('#lobby').hidden = inGame;
      $('#table').hidden = !inGame;
      $('#btn-end').hidden = !(inGame && isHost);
      $('#copy-link').hidden = inGame || !inviteLink();   // im laufenden Spiel nicht nötig (Nutzerwunsch); Raum-Code bleibt sichtbar
      if (!inGame) { $('#preview').hidden = true; OG.table.reset(); }
      document.body.classList.toggle('in-game', inGame);   // Spieltisch nutzt die volle Fensterbreite
      renderPlayers(players, meId);
      renderStart(players);
      renderLifeSetting(settings);
      if (inGame) OG.table.render($('#table'), game, players, meId);
    },
    onNet(net) {
      // Nur Verbindungswerte (alle 3 s) – im Vorraum anzeigen, am Spieltisch nicht neu zeichnen
      if (!last.players || last.game) return;
      const byId = new Map(net.map((n) => [n.id, n]));
      last.players = last.players.map((p) => ({ ...p, ...(byId.get(p.id) || {}) }));
      renderPlayers(last.players, last.meId);
    },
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

  // Gespeicherte Partie (nur beim Gastgeber) anbieten
  function renderResume() {
    const s = OG.loadSave();
    $('#resume-box').hidden = !s;
    if (!s) return;
    const mins = Math.max(Math.round((Date.now() - s.savedAt) / 60000), 0);
    const when = mins < 1 ? 'gerade eben' : mins < 60 ? `vor ${mins} Min.` : mins < 1440 ? `vor ${Math.round(mins / 60)} Std.` : `vor ${Math.round(mins / 1440)} Tag(en)`;
    const names = s.players.map((p) => p.name).filter(Boolean).join(', ');
    $('#resume-info').textContent = `Raum ${s.code} · Zug ${s.game.turn ? s.game.turn.n : '?'} · ${names} · gespeichert ${when} – die Mitspieler verbinden sich automatisch neu (bis zu 2 Minuten) oder treten mit demselben Namen wieder bei.`;
  }

  function resumeRoom() {
    const s = OG.loadSave();
    if (!s) { renderResume(); return; }
    const name = $('#name').value.trim().slice(0, 12) || (s.players.find((p) => p.host) || {}).name || 'Gastgeber';
    store('og.name.v1', name);
    busy(true, 'Partie wird wiederhergestellt …');
    isHost = true;
    session = OG.host(name, callbacks, s);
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

  async function leaveRoom() {
    if (isHost && !(await OG.ui.confirm({
      title: 'Raum verlassen?',
      text: 'Wenn du als Gastgeber gehst, ist der Raum für alle zu.' + (last.game ? '\nDie Partie bleibt gespeichert und kann auf der Startseite mit „Fortsetzen“ weitergehen.' : ''),
      ok: 'Verlassen',
    }))) return;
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

  // „Spiel starten“ – nur der Gastgeber; es spielen alle verbundenen Spieler mit Deck mit
  // Startleben: einmal für alle, nur der Gastgeber stellt es ein (Nutzerwunsch)
  const LIFE_CHOICES = [40, 30, 25, 20];
  function renderLifeSetting(settings) {
    const n = (settings && settings.startLife) || 40;
    const box = $('#life-setting');
    if (!isHost) { box.innerHTML = `${OG.icon('heart')} Startleben für alle: <b>${n}</b>`; return; }
    const opts = LIFE_CHOICES.includes(n) ? LIFE_CHOICES : [...LIFE_CHOICES, n];
    box.innerHTML = `<label>${OG.icon('heart')} Startleben für alle
      <select id="life-select">${opts.map((v) => `<option value="${v}"${v === n ? ' selected' : ''}>${v}</option>`).join('')}<option value="custom">eigener Wert …</option></select></label>`;
  }

  function renderStart(players) {
    const online = players.filter((p) => p.online);
    const ready = online.filter((p) => p.deck && p.deck.commanders.length);
    const waiting = online.filter((p) => !(p.deck && p.deck.commanders.length)).map((p) => p.name);
    $('#btn-start').hidden = !isHost;
    $('#btn-start').disabled = !ready.length;
    let hint;
    if (!ready.length) hint = 'Sobald jemand ein Deck gewählt hat, kann der Gastgeber starten.';
    else if (waiting.length) hint = `Noch ohne Deck: ${waiting.join(', ')} – wer beim Start kein Deck hat, schaut nur zu.`;
    else hint = (ready.length === 1 ? 'Ein Spieler mit Deck (allein zum Ausprobieren).' : `Alle ${ready.length} haben ein Deck.`) + (isHost ? '' : ' Warte, bis der Gastgeber startet.');
    $('#start-hint').textContent = hint;
  }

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
      const deck = p.deck
        ? `<div class="pdeck" title="${esc(p.deck.commanders.map((c) => c.name).join(' + '))}">
             <div class="pdeck-imgs">${p.deck.commanders.map((c) => c.img ? `<img src="${esc(c.img)}" alt="${esc(c.name)}" loading="lazy">` : '').join('')}</div>
             <div class="pdeck-name">${esc(p.deck.name)}</div>
             <div class="muted small">${p.deck.total} Karten</div>
           </div>`
        : '<div class="pdeck empty muted small">wählt noch ein Deck …</div>';
      return `
        <div class="player${mine ? ' mine' : ''}${p.online ? '' : ' offline'}">
          <div class="player-head"><span class="pname">${esc(p.name)}${mine ? ' <span class="you">(du)</span>' : ''}</span>${status}</div>
          ${deck}
        </div>`;
    }).join('');
  }

  // ---------------------------------------------------------------------------
  // Deckwahl
  // ---------------------------------------------------------------------------
  function renderBakeryList() {
    const last = OG.deck.lastDeck();
    const decks = OG.deck.bakeryDecks();
    const items = [];
    if (last && last.text) items.push(`<li><button data-deck="last">${OG.icon('coffee')} <span>${esc(last.name)}</span><small>zuletzt im Café</small></button></li>`);
    decks.forEach((d, i) => items.push(`<li><button data-deck="${i}">${OG.icon('donut')} <span>${esc(d.name)}</span>${d.commanders.length ? `<small>${esc(d.commanders.join(' + '))}</small>` : ''}</button></li>`));
    if (!decks.length) {
      items.push(`<li class="muted small">Keine gespeicherten Decks aus EDH Bakery gefunden. Die Bakery-Decks sind nur sichtbar, wenn du das Café
        <a href="https://enika44.github.io/edh-cafe/" target="_blank" rel="noopener">online</a> im selben Browser öffnest, in dem du die Bakery benutzt,
        und dort Decks mit „Speichern“ abgelegt hast.</li>`);
    }
    $('#bakery-list').innerHTML = items.join('');
  }

  function renderDeck() {
    $('#deck-choose').hidden = !!myDeck || deckBusy;
    $('#deck-chosen').hidden = !myDeck || deckBusy;
    if (!myDeck) { renderBakeryList(); return; }
    const d = myDeck;
    const warn = [];
    if (!d.commanders.length) warn.push('Kein Commander erkannt – bitte unten auswählen. Erst dann sehen die anderen dein Deck.');
    if (d.total !== 100) warn.push(`Das Deck hat ${d.total} statt 100 Karten. Spielen geht trotzdem, die App prüft keine Regeln.`);
    if (d.notFound.length) warn.push(`Nicht gefunden (fehlen im Deck): ${d.notFound.map(esc).join(', ')}`);
    const opts = (sel) => '<option value="">– keiner –</option>' + d.candidates.map((c) => `<option value="${esc(c.id)}"${sel && sel.id === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
    $('#deck-chosen').innerHTML = `
      <div class="deck-chosen">
        <div class="deck-cmd-imgs">${d.commanders.map((c) => c.img ? `<img src="${esc(c.img)}" alt="${esc(c.name)}">` : '').join('') || '<div class="card-placeholder muted small">Commander?</div>'}</div>
        <div class="deck-info">
          <div class="deck-title">${esc(d.name)}</div>
          <div class="muted">${d.total} Karten · Commander: ${d.commanders.length ? d.commanders.map((c) => esc(c.name)).join(' + ') : '–'}</div>
          ${warn.map((w) => `<div class="warn-line">${OG.icon('triangle-alert')} <span>${w}</span></div>`).join('')}
          <div class="cmd-pick">
            <label>Commander <select id="cmd-1">${opts(d.commanders[0])}</select></label>
            <label>Partner/zweiter Commander <select id="cmd-2">${opts(d.commanders[1])}</select></label>
          </div>
          <button id="btn-deck-change">Anderes Deck wählen</button>
        </div>
      </div>`;
  }

  async function loadDeck(text, opts) {
    if (deckBusy) return;
    deckBusy = true;
    const prog = $('#deck-progress');
    prog.hidden = false;
    prog.textContent = 'Karten werden bei Scryfall nachgeschlagen …';
    renderDeck();
    try {
      myDeck = await OG.deck.build(text, { ...opts, onProgress: (n, t) => { prog.textContent = `Karten werden bei Scryfall nachgeschlagen … ${n} / ${t}`; } });
      OG.deck.rememberDeck(myDeck);
      shareDeck();
    } catch (e) {
      toast(e.message);
    } finally {
      deckBusy = false;
      prog.hidden = true;
      renderDeck();
    }
  }

  function shareDeck() {
    if (!session) return;
    session.setDeck(myDeck && myDeck.commanders.length ? OG.deck.forNetwork(myDeck) : null);
  }

  function pickCommanders() {
    const ids = [$('#cmd-1').value, $('#cmd-2').value].filter(Boolean);
    myDeck.commanders = [...new Set(ids)].map((id) => myDeck.candidates.find((c) => c.id === id)).filter(Boolean);
    OG.deck.rememberDeck(myDeck);
    shareDeck();
    renderDeck();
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
    $('#btn-resume').addEventListener('click', resumeRoom);
    $('#btn-resume-drop').addEventListener('click', () => {
      OG.ui.confirm({ title: 'Gespeicherte Partie verwerfen?', text: 'Das lässt sich nicht rückgängig machen.', ok: 'Verwerfen', danger: true })
        .then((ok) => { if (ok) { OG.dropSave(); renderResume(); } });
    });
    $('#btn-help').addEventListener('click', () => OG.help.open());
    document.querySelectorAll('[data-help-open]').forEach((b) => b.addEventListener('click', () => OG.help.open()));
    $('#btn-join').addEventListener('click', joinRoom);
    $('#code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
    $('#code').addEventListener('input', (e) => { e.target.value = OG.normalizeCode(e.target.value); });
    $('#btn-leave').addEventListener('click', leaveRoom);
    $('#copy-link').addEventListener('click', () => {
      const link = inviteLink();
      navigator.clipboard.writeText(link).then(() => toast('Einladungslink kopiert.'),
        () => OG.ui.ask({ title: 'Einladungslink', text: 'Kopieren mit Strg + C:', value: link, ok: 'Fertig' }));
    });
    $('#life-setting').addEventListener('change', async (e) => {
      if (e.target.id !== 'life-select' || !session || !isHost || !session.setStartLife) return;
      let v = e.target.value;
      if (v === 'custom') v = await OG.ui.ask({ title: 'Startleben für alle', text: 'Mit wie vielen Lebenspunkten beginnen alle?', value: 40, number: true, min: 1, max: 999, ok: 'Übernehmen' });
      if (v) session.setStartLife(Number(v)); else renderLifeSetting(last.settings);
    });
    $('#btn-start').addEventListener('click', () => {
      if (!session || !isHost) return;
      const err = session.startGame();
      if (err) toast(err);
    });
    $('#btn-end').addEventListener('click', () => {
      if (!session || !isHost) return;
      OG.ui.confirm({ title: 'Partie beenden?', text: 'Alle kehren in den Vorraum zurück. Der Spielstand wird gelöscht und kann nicht fortgesetzt werden.', ok: 'Partie beenden', danger: true })
        .then((ok) => { if (ok && session) session.endGame(); });
    });
    $('#table').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-d]');
      if (b && session) session.changeLife(Number(b.dataset.d));
      const pb = e.target.closest('button[data-p]');
      if (pb && session) session.changePoison(Number(pb.dataset.p));
    });
    OG.table.initPreview($('#preview'));
    OG.table.initInteractions((a) => { if (session) session.act(a); }, { life: (d) => { if (session) session.changeLife(d); }, poison: (d) => { if (session) session.changePoison(d); } });
    $('#players').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-d]');
      if (b && session) session.changeLife(Number(b.dataset.d));
    });
    $('#bakery-list').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-deck]');
      if (!b) return;
      const src = b.dataset.deck === 'last' ? OG.deck.lastDeck() : OG.deck.bakeryDecks()[Number(b.dataset.deck)];
      if (src) loadDeck(src.text, { name: src.name, commanders: src.commanders });
    });
    $('#btn-deck-load').addEventListener('click', () => {
      const text = $('#deck-text').value;
      if (!text.trim()) { toast('Bitte zuerst eine Deckliste einfügen.'); return; }
      loadDeck(text, { name: $('#deck-name').value });
    });
    $('#deck-chosen').addEventListener('change', (e) => { if (e.target.matches('#cmd-1, #cmd-2')) pickCommanders(); });
    $('#deck-chosen').addEventListener('click', (e) => {
      if (!e.target.closest('#btn-deck-change')) return;
      myDeck = null;
      shareDeck();
      renderDeck();
    });
    window.addEventListener('beforeunload', (e) => {
      if (session && isHost) { e.preventDefault(); e.returnValue = ''; }
    });
    show('start');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
