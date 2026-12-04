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
  let solo = false;       // Probespiel allein: startet von selbst, sobald das eigene Deck bereit ist
  let pendingDeck = null; // aus EDH Bakery mitgebracht (?deck=ID): wird nach dem Betreten des Raums geladen

  // Aus der Bakery geöffnet (Knopf „Im Café spielen“): Deck über seine ID in da.decks.v1 suchen (nur lesend)
  function renderBakeryPick() {
    const box = $('#bakery-pick');
    const id = new URLSearchParams(location.search).get('deck');
    if (!id) { box.hidden = true; return; }
    pendingDeck = OG.deck.bakeryDecks().find((d) => d.id === id) || null;
    box.hidden = false;
    box.innerHTML = pendingDeck
      ? `${OG.icon('donut')}<div><div class="muted small">Deck aus EDH Bakery</div><b>${esc(pendingDeck.name)}</b>${pendingDeck.commanders.length ? `<div class="muted small">${esc(pendingDeck.commanders.join(' + '))}</div>` : ''}</div>`
      : `${OG.icon('triangle-alert')}<div class="small">Das Deck aus EDH Bakery wurde nicht gefunden – vielleicht wurde es gelöscht oder in einem anderen Browser gespeichert. Du kannst im Raum ein anderes wählen.</div>`;
  }

  function store(key, val) { try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch (e) { return null; } }

  // Startseite im Einladungs-Modus (Link mit ?raum=CODE): nur Name + „Platz nehmen“, kein „Raum eröffnen“
  let invited = false;
  function setInvite(on) {
    invited = on;
    $('#invite-head').hidden = !on;
    $('#invite-code').textContent = on ? $('#code').value : '';
    document.querySelector('.start-invite').hidden = !on;
    document.querySelector('.start-normal').hidden = on;
    renderResume();
  }

  function show(view) {
    $('#view-start').hidden = view !== 'start';
    $('#view-room').hidden = view !== 'room';
    if (view === 'start') { solo = false; document.body.classList.remove('in-game'); $('#preview').hidden = true; OG.table.reset(); last = {}; renderResume(); }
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
      if (pendingDeck && !myDeck) {   // aus der Bakery mitgebracht: gleich laden, Adresse danach wieder ohne ?deck=
        const d = pendingDeck;
        pendingDeck = null;
        history.replaceState(null, '', location.pathname + (invited ? '?raum=' + roomCode : ''));
        $('#bakery-pick').hidden = true;
        loadDeck(d.text, { name: d.name, commanders: d.commanders });
      }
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
      // Probespiel: sobald das eigene Deck mit Commander beim Gastgeber angekommen ist, sofort starten
      if (solo && isHost && !inGame) {
        const me = players.find((p) => p.id === meId);
        if (me && me.deck && me.deck.commanders.length) { solo = false; const err = session.startGame(); if (err) toast(err); }
      }
      if (inGame) solo = false;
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

  function createRoom(opts) {
    const name = readName();
    if (!name) return;
    solo = !!(opts && opts.solo);
    busy(true, solo ? 'Goldfishing wird vorbereitet …' : 'Raum wird eröffnet …');
    isHost = true;
    session = OG.host(name, callbacks);
  }

  // Gespeicherte Partie (nur beim Gastgeber) anbieten
  function renderResume() {
    const s = invited ? null : OG.loadSave();   // Eingeladene brauchen das nicht
    $('#resume-box').hidden = !s;
    if (!s) return;
    const mins = Math.max(Math.round((Date.now() - s.savedAt) / 60000), 0);
    const when = mins < 1 ? 'gerade eben' : mins < 60 ? `vor ${mins} Min.` : mins < 1440 ? `vor ${Math.round(mins / 60)} Std.` : `vor ${Math.round(mins / 1440)} Tag(en)`;
    const names = s.players.map((p) => p.name).filter(Boolean).join(', ');
    $('#resume-info').textContent = `Raum ${s.code} · Zug ${s.game.turn ? s.game.turn.n : '?'} · ${names} · gespeichert ${when}`;
    $('#resume-box').title = 'Die Mitspieler verbinden sich automatisch neu (bis zu 2 Minuten) oder treten mit demselben Namen wieder bei.';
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
    if (invited) setInvite(false);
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
    let hint = `${ready.length} von ${online.length} bereit`;
    if (!ready.length) hint += ' · Sobald jemand ein Deck gewählt hat, kann der Gastgeber starten.';
    else if (waiting.length) hint += ` · Noch ohne Deck: ${waiting.join(', ')} (wer beim Start kein Deck hat, schaut nur zu)`;
    else if (ready.length === 1) hint += ' · allein zum Ausprobieren';
    if (ready.length && !isHost) hint += ' · Warte, bis der Gastgeber startet.';
    if (solo) hint = 'Goldfishing: Wähle ein Deck – sobald es geladen ist, geht es los.';
    $('#start-hint').textContent = hint;
  }

  // Vorraum: immer 4 Plätze (Nutzerwahl „Vorraum A“) – belegte mit Commander-Bild und „bereit“, freie mit „Link kopieren“
  const SEATS = 4;
  function renderPlayers(players, meId) {
    const seats = players.map((p) => {
      const mine = p.id === meId;
      const ready = !!(p.deck && p.deck.commanders.length);
      const route = ROUTE_LABEL[p.route] || ['wird geprüft …', ''];
      const net = !p.online
        ? `<span class="badge bad">${OG.icon('circle-x')} getrennt</span>`
        : p.host ? '' : `<span class="badge ${route[1]}" title="Verbindungsweg zum Gastgeber">${route[0]}</span>`
          + (p.ms != null ? `<span class="ms" title="Zeit für Hin- und Rückweg einer Nachricht zum Gastgeber">${p.ms} ms</span>` : '');
      const cmds = ready ? p.deck.commanders : [];
      const pic = cmds.length
        ? cmds.map((c) => `<img src="${esc(c.art || c.img)}" alt="${esc(c.name)}" loading="lazy">`).join('')
        : `<div class="seat-wait">${p.deck ? 'Commander fehlt noch …' : 'wählt noch ein Deck …'}</div>`;
      return `
        <div class="seat${mine ? ' mine' : ''}${p.online ? '' : ' offline'}">
          <div class="seat-pic" title="${esc(cmds.map((c) => c.name).join(' + '))}">${pic}</div>
          <div class="seat-body">
            <div class="seat-name">${p.host ? `<span class="host-crown" title="Gastgeber">${OG.icon('crown')}</span>` : ''}<span class="pname">${esc(p.name)}</span>${mine ? '<span class="you">(du)</span>' : ''}</div>
            <div class="seat-deck">${p.deck ? `${esc(p.deck.name)} · ${p.deck.total} Karten` : '&nbsp;'}</div>
            <div class="seat-status">${ready ? `<span class="chip ok">${OG.icon('circle-check-big')} bereit</span>` : '<span class="chip">wartet</span>'}${net}</div>
          </div>
        </div>`;
    });
    const link = !!inviteLink();
    for (let i = players.length; i < SEATS; i++) {
      seats.push(`<div class="seat free">${OG.icon('user', 'free-ic')}<div>Platz frei</div>${link ? `<button data-copy-link>${OG.icon('copy')} Link kopieren</button>` : ''}</div>`);
    }
    $('#players').innerHTML = seats.join('');
  }

  function copyLink() {
    const link = inviteLink();
    if (!link) return;
    navigator.clipboard.writeText(link).then(() => toast('Einladungslink kopiert.'),
      () => OG.ui.ask({ title: 'Einladungslink', text: 'Kopieren mit Strg + C:', value: link, ok: 'Fertig' }));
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

  // Gewähltes Deck: nur eine Zeile (Nutzerwahl „Vorraum A“); Commander-Auswahl nur auf Klick oder wenn keiner erkannt wurde
  let cmdPickOpen = false;
  function renderDeck() {
    $('#deck-choose').hidden = !!myDeck || deckBusy;
    $('#deck-chosen').hidden = !myDeck || deckBusy;
    document.querySelector('.deck-panel').classList.toggle('compact', !!myDeck && !deckBusy);
    if (!myDeck) { cmdPickOpen = false; renderBakeryList(); return; }
    const d = myDeck;
    const warn = [];
    if (!d.commanders.length) warn.push('Kein Commander erkannt – bitte auswählen. Erst dann sehen die anderen dein Deck.');
    if (d.total !== 100) warn.push(`Das Deck hat ${d.total} statt 100 Karten. Spielen geht trotzdem, die App prüft keine Regeln.`);
    if (d.notFound.length) warn.push(`Nicht gefunden (fehlen im Deck): ${d.notFound.map(esc).join(', ')}`);
    const opts = (sel) => '<option value="">– keiner –</option>' + d.candidates.map((c) => `<option value="${esc(c.id)}"${sel && sel.id === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
    const pick = cmdPickOpen || !d.commanders.length;
    $('#deck-chosen').innerHTML = `
      <div class="deck-row">
        <div class="deck-thumbs">${d.commanders.map((c) => `<img src="${esc(c.art || c.img)}" alt="${esc(c.name)}">`).join('') || `<div class="deck-thumb-empty">${OG.icon('layers')}</div>`}</div>
        <div class="deck-info">
          <div class="deck-title">Dein Deck: ${esc(d.name)}</div>
          <div class="muted small">${d.total} Karten · Commander: ${d.commanders.length ? d.commanders.map((c) => esc(c.name)).join(' + ') : '–'}${warn.length ? '' : ' · alle Karten gefunden'}</div>
        </div>
        ${pick ? '' : '<button id="btn-cmd-pick">Commander ändern</button>'}
        <button id="btn-deck-change">${OG.icon('layers')} Anderes Deck wählen</button>
      </div>
      ${warn.map((w) => `<div class="warn-line">${OG.icon('triangle-alert')} <span>${w}</span></div>`).join('')}
      ${pick ? `<div class="cmd-pick">
        <label>Commander <select id="cmd-1">${opts(d.commanders[0])}</select></label>
        <label>Partner/zweiter Commander <select id="cmd-2">${opts(d.commanders[1])}</select></label>
      </div>` : ''}`;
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
    if (fromLink.length === 5) { $('#code').value = fromLink; setInvite(true); }
    $('#btn-take-seat').addEventListener('click', joinRoom);
    $('#btn-own-room').addEventListener('click', () => { setInvite(false); $('#code').value = ''; history.replaceState(null, '', location.pathname); });
    $('#name').addEventListener('keydown', (e) => { if (e.key === 'Enter' && invited) joinRoom(); });

    $('#btn-create').addEventListener('click', () => createRoom());
    $('#btn-solo').addEventListener('click', () => createRoom({ solo: true }));
    renderBakeryPick();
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
    $('#copy-link').addEventListener('click', copyLink);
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
    $('#players').addEventListener('click', (e) => { if (e.target.closest('[data-copy-link]')) copyLink(); });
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
      if (e.target.closest('#btn-cmd-pick')) { cmdPickOpen = true; renderDeck(); return; }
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
