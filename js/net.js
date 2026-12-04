// Verbindung zwischen den Browsern (WebRTC über die Bibliothek PeerJS).
// Prinzip: Wer ein Spiel eröffnet, ist Gastgeber und führt den Spielstand.
// Alle anderen reden nur mit dem Gastgeber (Sternform): Sie schicken Aktionen,
// der Gastgeber wendet sie an und schickt allen den neuen Stand.
//
// Nachrichten Mitspieler → Gastgeber: hello {name, clientId}, life {delta}, poison {delta}, deck {deck}, act {a}, pong {ts}
// Nachrichten Gastgeber → Mitspieler: welcome {you}, state {players, game}, net {net}, reject {reason}, ping {ts}, info {text}
window.OG = window.OG || {};

(function () {
  const ID_PREFIX = 'edh-og-';                 // PeerJS-Namen sind weltweit – Vorsilbe gegen Zusammenstöße
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // ohne leicht verwechselbare Zeichen (0/O, 1/I)
  const MAX_PLAYERS = 4;
  const SILENCE_HOST_MS = 10000;   // Gastgeber: so lange ohne Nachricht → Mitspieler gilt als getrennt
  const STALE_MS = 6000;           // Beitritt mit gleichem Namen darf einen so lange stummen Platz übernehmen
  const START_LIFE = 40;
  const CONNECT_TIMEOUT_MS = 15000;

  // Eine Kennung pro Browser-Tab: Wer kurz rausfliegt und wieder beitritt, bekommt seinen Platz zurück.
  function clientId() {
    let id = null;
    try { id = sessionStorage.getItem('og.client.v1'); } catch (e) { /* ohne Speicher */ }
    if (!id) {
      id = Math.random().toString(36).slice(2, 10);
      try { sessionStorage.setItem('og.client.v1', id); } catch (e) { /* egal */ }
    }
    return id;
  }

  function randomCode() {
    let s = '';
    for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return s;
  }

  OG.normalizeCode = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

  // Verständliche Fehlertexte für die PeerJS-Fehlerarten
  function errorText(err) {
    switch (err && err.type) {
      case 'peer-unavailable': return 'Diesen Raum gibt es nicht (mehr). Code prüfen oder den Gastgeber fragen, ob sein Spiel noch offen ist.';
      case 'network': return 'Keine Verbindung zum Vermittlungsdienst. Internet prüfen und erneut versuchen.';
      case 'server-error': return 'Der Vermittlungsdienst antwortet nicht. Später nochmal versuchen.';
      case 'browser-incompatible': return 'Dieser Browser kann keine direkten Verbindungen. Bitte aktuelles Chrome, Edge oder Firefox nehmen.';
      case 'socket-error': case 'socket-closed': return 'Verbindung zum Vermittlungsdienst abgebrochen.';
      case 'webrtc': return 'Die direkte Verbindung ist gescheitert (vermutlich blockiert ein Router oder eine Firewall).';
      default: return 'Unbekannter Verbindungsfehler: ' + ((err && (err.type || err.message)) || err);
    }
  }

  // Ermittelt, wie die Verbindung tatsächlich läuft:
  // 'lokal' = gleiches Heimnetz, 'direkt' = direkt übers Internet, 'umweg' = über einen Weiterleitungsdienst (TURN)
  async function routeOf(conn) {
    const pc = conn && conn.peerConnection;
    if (!pc || !pc.getStats) return null;
    try {
      const stats = await pc.getStats();
      let pair = null;
      stats.forEach((r) => {
        if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId) || pair;
      });
      if (!pair) stats.forEach((r) => { if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.selected || r.nominated)) pair = pair || r; });
      if (!pair) return null;
      const loc = stats.get(pair.localCandidateId), rem = stats.get(pair.remoteCandidateId);
      const types = [loc && loc.candidateType, rem && rem.candidateType];
      if (types.includes('relay')) return 'umweg';
      if (types[0] === 'host' && types[1] === 'host') return 'lokal';
      return 'direkt';
    } catch (e) { return null; }
  }

  function newPeer(id) {
    if (typeof Peer === 'undefined') throw new Error('Die Verbindungs-Bibliothek (PeerJS) konnte nicht geladen werden. Internet prüfen und Seite neu laden.');
    return id ? new Peer(id, { debug: 1 }) : new Peer({ debug: 1 });
  }

  // ---------------------------------------------------------------------------
  // Gastgeber
  // ---------------------------------------------------------------------------
  // cb: { onOpen(code), onState(players, meId, gameView), onNet(net), onError(text), onInfo(text) }
  // resume: gespeicherte Partie (OG.loadSave()) → gleicher Raum-Code, Spielstand und Spieler werden wiederhergestellt
  OG.SAVE_KEY = 'og.save.v1';
  OG.loadSave = function () {
    try {
      const s = JSON.parse(localStorage.getItem(OG.SAVE_KEY) || 'null');
      if (!s || !s.game || Date.now() - s.savedAt > 3 * 24 * 3600 * 1000) return null;   // älter als 3 Tage: verwerfen
      return s;
    } catch (e) { return null; }
  };
  OG.dropSave = function () { try { localStorage.removeItem(OG.SAVE_KEY); } catch (e) { /* egal */ } };

  OG.host = function (name, cb, resume) {
    let players, me;
    if (resume) {
      // Spieler aus dem Speicherstand: alle außer mir gelten als getrennt, bis sie wieder beitreten
      players = resume.players.map((p) => ({ ...p, online: p.id === 'host', route: p.id === 'host' ? 'selbst' : null, ms: null }));
      me = players.find((p) => p.id === 'host');
      me.name = name;
    } else {
      me = { id: 'host', name, life: START_LIFE, online: true, host: true, route: 'selbst', ms: null };
      players = [me];
    }
    const conns = new Map();   // playerId → DataConnection
    let peer, code, tries = 0, sameTries = 0, pingTimer = null, closed = false, saveTimer = null;
    let game = resume ? resume.game : null;   // Spielstand (OG.game) oder null = Vorraum
    // Rückgängig: Stapel der letzten Aktionen (Spielstand davor), nur beim Gastgeber, geht beim Neuladen verloren
    const UNDO_MAX = 30;
    const NO_UNDO = ['roll', 'shuffle', 'mulligan', 'keep', 'peek', 'arrange', 'peekEnd', 'search', 'searchEnd', 'reveal'];
    let undo = [];
    let startLife = (resume && resume.startLife) || START_LIFE;   // Startleben für alle, legt der Gastgeber im Vorraum fest

    const pub = () => players.map((p) => ({ id: p.id, name: p.name, life: p.life, poison: p.poison || 0, online: p.online, host: !!p.host, route: p.route, ms: p.ms,
      deck: p.deck ? { name: p.deck.name, commanders: p.deck.commanders, total: p.deck.total } : null }));
    // Ansicht für einen Spieler + ob er gerade etwas rückgängig machen kann (seine Aktion liegt obenauf)
    function viewOf(pid) {
      if (!game) return null;
      const v = OG.game.viewFor(game, pid);
      const top = undo[undo.length - 1];
      v.canUndo = !!(top && top.pid === pid);
      return v;
    }
    function broadcast() {
      const list = pub();
      const settings = { startLife };
      conns.forEach((c, pid) => { if (c.open) c.send({ t: 'state', players: list, game: viewOf(pid), settings }); });
      cb.onState(list, me.id, viewOf(me.id), settings);
      scheduleSave();
    }

    // Laufende Partie im Browser des Gastgebers sichern (kurz verzögert, damit nicht bei jedem Klick geschrieben wird)
    // Probespiel (nur ein Spieler am Tisch): nie speichern und keinen Speicherstand löschen –
    // sonst wäre eine unterbrochene echte Partie weg (2026-12-04)
    const soloGame = () => !!game && game.order.length < 2;
    function scheduleSave() {
      if (!game || !code || soloGame()) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        try {
          localStorage.setItem(OG.SAVE_KEY, JSON.stringify({
            code, savedAt: Date.now(), game, startLife,
            players: players.map((p) => ({ id: p.id, cid: p.cid, name: p.name, life: p.life, poison: p.poison || 0, host: !!p.host, deck: p.deck || null })),
          }));
        } catch (e) { cb.onInfo('Spielstand konnte nicht gesichert werden (Browser-Speicher voll?).'); }
      }, 800);
    }

    // Spiel starten: alle verbundenen Spieler mit Deck nehmen teil
    function startGame() {
      const seats = players.filter((p) => p.online && p.deck && p.deck.commanders.length);
      if (!seats.length) return 'Noch niemand hat ein Deck gewählt.';
      players.forEach((p) => { p.life = startLife; p.poison = 0; });   // alle starten mit demselben Leben
      game = OG.game.create(seats);
      undo = [];
      broadcast();
      return null;
    }
    // Spielaktion eines Spielers anwenden (Prüfung in OG.game.apply)
    function act(p, a) {
      if (!game || !a) return;
      if (a.a === 'undo') { undoLast(p); return; }
      const before = JSON.stringify(game);
      const logN = game.logN || 0;
      if (!OG.game.apply(game, p.id, a)) return;
      // Commander-Schaden ist auch Lebensverlust: Leben gleich mitändern (wie bei üblichen Lebenspunkte-Zählern)
      if (a.a === 'cmdDmg') p.life += a.d > 0 ? -1 : 1;
      if (NO_UNDO.includes(a.a)) undo = [];   // Zufall oder Blick in verdeckte Karten: davor kann man nicht mehr zurück
      else {
        const line = (game.logN || 0) > logN ? game.log[game.log.length - 1] : null;
        undo.push({ pid: p.id, game: before, a, text: line && line.pid === p.id ? line.text : '' });
        if (undo.length > UNDO_MAX) undo.shift();
      }
      broadcast();
    }

    // Rückgängig (Nutzerwunsch): nimmt die letzte Aktion zurück – aber nur, wenn sie von diesem Spieler ist,
    // also seitdem niemand sonst etwas gemacht hat. Leben/Gift-Klicks zählen nicht als Aktion (die korrigiert man direkt).
    function undoLast(p) {
      const top = undo[undo.length - 1];
      if (!top || top.pid !== p.id) { tell(p, top ? `Rückgängig geht nicht: Zuletzt hat ${(players.find((x) => x.id === top.pid) || {}).name || 'jemand anderes'} etwas gemacht.` : 'Es gibt nichts zum Rückgängigmachen.'); return; }
      undo.pop();
      const now = game;
      game = JSON.parse(top.game);
      // Protokoll, Würfel- und Aufdeck-Einblendungen laufen weiter (sonst würden alte Nummern doppelt vergeben)
      game.log = now.log; game.logN = now.logN; game.roll = now.roll; game.reveal = now.reveal;
      if (top.a.a === 'cmdDmg') p.life += top.a.d > 0 ? 1 : -1;
      OG.game.addLog(game, p.id, top.text ? `nimmt zurück: ${top.text}` : 'macht die letzte Aktion rückgängig');
      broadcast();
    }
    function tell(p, text) {
      if (p.id === me.id) { cb.onInfo(text); return; }
      const c = conns.get(p.id);
      if (c && c.open) c.send({ t: 'info', text });
    }
    function endGame() {
      const wasSolo = soloGame();
      game = null; undo = []; players.forEach((p) => { p.life = startLife; p.poison = 0; });
      clearTimeout(saveTimer); if (!wasSolo) OG.dropSave();   // beendete Partie muss nicht fortgesetzt werden (Probespiele werden nie gespeichert)
      broadcast();
    }

    function start() {
      // Fortsetzen: erst den alten Raum-Code versuchen, damit die Mitspieler automatisch wieder hineinfinden
      code = resume && resume.code ? resume.code : randomCode();
      peer = newPeer(ID_PREFIX + code);
      peer.on('open', () => { cb.onOpen(code); broadcast(); if (resume) cb.onInfo('Partie wiederhergestellt – die Mitspieler verbinden sich automatisch neu.'); });
      peer.on('connection', accept);
      peer.on('disconnected', () => { if (!closed) { cb.onInfo('Vermittlungsdienst kurz weg – verbinde neu …'); peer.reconnect(); } });
      peer.on('error', (err) => {
        if (err.type === 'unavailable-id') {
          peer.destroy();
          // Der Vermittlungsdienst merkt sich den alten Raum oft noch kurz – etwas warten und nochmal versuchen
          if (resume && resume.code && sameTries++ < 12) { cb.onInfo('Raum wird wieder geöffnet … (kann bis zu einer Minute dauern)'); setTimeout(() => { if (!closed) start(); }, 5000); return; }
          if (resume && resume.code) { cb.onInfo('Alter Raum-Code nicht mehr frei – neuer Code, bitte neuen Einladungslink schicken.'); resume = { ...resume, code: null }; }
          if (tries++ < 5) { start(); return; }   // Code schon vergeben → neuer Code
        }
        cb.onError(errorText(err));
      });
    }

    function accept(conn) {
      let player = null;
      conn.on('data', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.t === 'hello') {
          const cid = String(msg.clientId || '').slice(0, 20);
          const pname = String(msg.name || 'Unbekannt').trim().slice(0, 12) || 'Unbekannt';
          // Rückkehrer? Erst über die Tab-Kennung (Neuladen), sonst über den Namen (neuer Tab nach Absturz/Fortsetzen)
          // Gleicher Name zählt auch, wenn der alte Platz noch als verbunden gilt, aber seit über 6 s stumm ist
          // (geschlossener Tab meldet sich oft nicht ab; ein lebender Tab antwortet alle 3 s auf „ping“)
          const stale = (p) => !p.online || Date.now() - (p.heard || 0) > STALE_MS;
          player = players.find((p) => p.cid === cid)
            || players.find((p) => stale(p) && !p.host && p.name && p.name.toLowerCase() === pname.toLowerCase()) || null;
          if (player) player.cid = cid;
          if (player) {
            const old = conns.get(player.id);
            conns.set(player.id, conn);                // zuerst umstellen, damit „close“ der alten Leitung nichts mehr tut
            if (old && old !== conn) old.close();
          } else {
            if (players.filter((p) => p.online || p.cid).length >= MAX_PLAYERS) {
              conn.send({ t: 'reject', reason: `Der Raum ist voll (höchstens ${MAX_PLAYERS} Spieler).` });
              setTimeout(() => conn.close(), 500);
              return;
            }
            player = { id: 'p' + Math.random().toString(36).slice(2, 8), cid, life: startLife, route: null, ms: null };
            players.push(player);
          }
          player.name = pname;
          player.online = true;
          player.heard = Date.now();
          conns.set(player.id, conn);
          conn.send({ t: 'welcome', you: player.id });
          broadcast();
          routeOf(conn).then((r) => { if (r) { player.route = r; broadcast(); } });
          setTimeout(() => routeOf(conn).then((r) => { if (r && r !== player.route) { player.route = r; broadcast(); } }), 3000);
          return;
        }
        if (!player) return;
        if (conns.get(player.id) === conn) player.heard = Date.now();
        if (msg.t === 'life') { changeLife(player, msg.delta); return; }
        if (msg.t === 'poison') { changePoison(player, msg.delta); return; }
        if (msg.t === 'deck') { setDeck(player, msg.deck); return; }
        if (msg.t === 'act') { act(player, msg.a); return; }
        if (msg.t === 'pong' && typeof msg.ts === 'number') { player.ms = Math.round(performance.now() - msg.ts); return; }
      });
      conn.on('close', () => { if (player && conns.get(player.id) === conn) dropPlayer(player); });
      conn.on('error', () => { /* close folgt */ });
    }

    function changePoison(p, delta) {
      const next = Math.min(Math.max((p.poison || 0) + (delta > 0 ? 1 : -1), 0), 99);
      if (next === (p.poison || 0)) return;
      if (game) OG.game.logCounter(game, p.id, 'poison', 'Gift', p.poison || 0, next);   // Spielprotokoll
      p.poison = next;
      broadcast();
    }

    function changeLife(p, delta) {
      if (!game) return;   // im Vorraum gilt das gemeinsame Startleben
      delta = Math.trunc(Number(delta));
      if (!delta || Math.abs(delta) > 100) return;
      if (game) OG.game.logCounter(game, p.id, 'life', 'Leben', p.life, p.life + delta);   // Spielprotokoll
      p.life += delta;
      broadcast();
    }

    // Deck eines Spielers übernehmen (vorsichtig prüfen – die Daten kommen von einem anderen Rechner).
    // Der Gastgeber behält die volle Kartenliste (für den Spieltisch später), an alle geht nur die Kurzfassung.
    const okId = (s) => typeof s === 'string' && /^[0-9a-f-]{36}$/.test(s);
    const okUrl = (s) => s == null || (typeof s === 'string' && s.startsWith('https://cards.scryfall.io/') && s.length < 300);
    function setDeck(p, d) {
      if (d === null) { p.deck = null; broadcast(); return; }
      if (!d || typeof d !== 'object' || !Array.isArray(d.cards) || !Array.isArray(d.commanders)) return;
      if (d.cards.length > 250 || d.commanders.length > 2) return;
      const cardOf = (c) => ({ id: c.id, qty: c.qty, name: String(c.name || '').slice(0, 150), img: okUrl(c.img) ? c.img || null : null, back: okUrl(c.back) ? c.back || null : null, art: okUrl(c.art) ? c.art || null : null, artBack: okUrl(c.artBack) ? c.artBack || null : null, land: c.land === true, landBack: c.landBack === true, morph: c.morph === 'morph' || c.morph === 'disguise' ? c.morph : null, ...OG.game.statsOf(c) });
      const cards = d.cards.filter((c) => c && okId(c.id) && Number.isInteger(c.qty) && c.qty > 0 && c.qty < 100).map((c) => cardOf(c));
      const commanders = d.commanders.filter((c) => c && okId(c.id) && okUrl(c.img) && okUrl(c.imgSmall))
        .map((c) => ({ ...cardOf(c), qty: 1, imgSmall: c.imgSmall || null }));
      const total = Math.min(Math.trunc(Number(d.total)) || 0, 999);
      p.deck = { name: String(d.name || 'Deck').slice(0, 60), commanders, cards, total };
      broadcast();
    }

    // Nur die Verbindungswerte verschicken (klein, ohne Spielstand)
    function sendNet() {
      const net = players.map((p) => ({ id: p.id, ms: p.ms, route: p.route, online: p.online }));
      conns.forEach((c) => { if (c.open) c.send({ t: 'net', net }); });
      cb.onNet(net);
    }

    // Alle 3 Sekunden Laufzeit messen (Hin und zurück), Ergebnis mit dem nächsten Stand verteilen
    // Mitspieler als getrennt führen (Leitung zu, Platz bleibt reserviert)
    function dropPlayer(p) {
      const c = conns.get(p.id);
      conns.delete(p.id);
      p.online = false; p.ms = null;
      if (c) { try { c.close(); } catch (e) { /* schon zu */ } }
      cb.onInfo(`${p.name} hat die Verbindung verloren.`);
      broadcast();
    }

    pingTimer = setInterval(() => {
      // Wächter (2026-12-04): ein geschlossener Tab meldet sich oft nicht ab – 10 s keine Antwort = getrennt
      players.forEach((p) => { if (!p.host && p.online && conns.has(p.id) && Date.now() - (p.heard || 0) > SILENCE_HOST_MS) dropPlayer(p); });
      conns.forEach((c) => { if (c.open) c.send({ t: 'ping', ts: performance.now() }); });
      if (conns.size) sendNet();
    }, 3000);

    try { start(); } catch (e) { cb.onError(e.message); }

    return {
      changeLife: (delta) => changeLife(me, delta),
      changePoison: (delta) => changePoison(me, delta),
      setDeck: (deck) => setDeck(me, deck),
      act: (a) => act(me, a),
      setStartLife(n) {
        n = Math.trunc(Number(n));
        if (game || !(n >= 1 && n <= 999)) return;
        startLife = n;
        players.forEach((p) => { p.life = n; });
        broadcast();
      },
      startGame,
      endGame,
      leave() { closed = true; clearInterval(pingTimer); if (peer) peer.destroy(); },
    };
  };

  // ---------------------------------------------------------------------------
  // Mitspieler
  // ---------------------------------------------------------------------------
  // cb: { onOpen(code), onState(players, meId, gameView), onNet(net), onError(text), onInfo(text), onClosed(text) }
  OG.join = function (code, name, cb) {
    let peer, conn, meId = null, closed = false, timer, pendingDeck, retryUntil = 0;
    const RETRY_MS = 120000;   // so lange nach einem Verbindungsabbruch automatisch neu versuchen
    const SILENCE_MS = 10000;  // so lange ohne Nachricht vom Gastgeber → Verbindung gilt als weg
    function fail(text) { clearTimeout(timer); if (!closed) { closed = true; if (peer) peer.destroy(); cb.onError(text); } }

    // Verbindung aufbauen; nach einem Abbruch (z. B. Gastgeber lädt neu) wird das wiederholt
    function connect() {
      attemptAt = Date.now();
      try { peer = newPeer(); } catch (e) { fail(e.message); return; }
      if (!meId) timer = setTimeout(() => fail('Keine Antwort vom Gastgeber. Entweder ist der Raum zu oder die direkte Verbindung wird blockiert (Router/Firewall).'), CONNECT_TIMEOUT_MS);
      peer.on('open', () => {
        conn = peer.connect(ID_PREFIX + code, { reliable: true });
        conn.on('open', () => { conn.send({ t: 'hello', name, clientId: clientId() }); });
        conn.on('data', (msg) => {
          lastHeard = Date.now();
          if (!msg || typeof msg !== 'object') return;
          if (msg.t === 'welcome') {
            clearTimeout(timer);
            const again = !!meId;
            meId = msg.you; retryUntil = 0;
            if (again) cb.onInfo('Wieder verbunden.'); else cb.onOpen(code);
            if (pendingDeck !== undefined) conn.send({ t: 'deck', deck: pendingDeck });   // schon gewähltes Deck nachreichen
            return;
          }
          if (msg.t === 'state') { if (meId) cb.onState(msg.players, meId, msg.game || null, msg.settings || {}); return; }
          if (msg.t === 'net') { if (meId) cb.onNet(msg.net); return; }
          if (msg.t === 'ping') { conn.send({ t: 'pong', ts: msg.ts }); return; }
          if (msg.t === 'reject') { fail(msg.reason); return; }
          if (msg.t === 'info' && typeof msg.text === 'string') { cb.onInfo(msg.text.slice(0, 200)); return; }
        });
        conn.on('close', lost);
      });
      peer.on('disconnected', () => { /* Vermittlung weg ist egal, solange die direkte Verbindung steht */ });
      peer.on('error', (err) => {
        if (retryUntil) { lost(); return; }          // während des Wiederverbindens: einfach erneut versuchen
        if (!meId) fail(errorText(err)); else cb.onInfo(errorText(err));
      });
    }

    // Verbindung weg: bis zu 2 Minuten lang alle 4 Sekunden neu versuchen (Gastgeber lädt evtl. gerade neu)
    function lost() {
      if (closed || !meId) return;
      const now = Date.now();
      if (!retryUntil) { retryUntil = now + RETRY_MS; cb.onInfo('Verbindung zum Gastgeber unterbrochen – versuche neu zu verbinden …'); }
      if (now > retryUntil) {
        closed = true; if (peer) peer.destroy();
        cb.onClosed('Die Verbindung zum Gastgeber ist weg – vermutlich wurde das Spiel beim Gastgeber geschlossen.');
        return;
      }
      const old = peer; peer = null;
      if (old) { try { old.destroy(); } catch (e) { /* egal */ } }
      clearTimeout(timer);
      timer = setTimeout(() => { if (!closed && retryUntil) connect(); }, 4000);
    }

    // Wächter: Der Gastgeber meldet sich alle 3 s (ping/net). Kommt 10 s lang nichts, ist die Leitung tot,
    // auch wenn der Browser das nicht meldet (passiert z. B., wenn der Gastgeber die Seite neu lädt).
    // Beim Wiederverbinden: Ein Versuch, der nach 8 s weder klappt noch einen Fehler meldet, wird neu gestartet.
    let lastHeard = Date.now(), attemptAt = 0;
    const watchdog = setInterval(() => {
      if (closed) { clearInterval(watchdog); return; }
      if (retryUntil && peer && Date.now() - attemptAt > 8000) { lost(); return; }
      if (meId && !retryUntil && conn && Date.now() - lastHeard > SILENCE_MS) {
        const dead = conn; conn = null;
        try { dead.close(); } catch (e) { /* egal */ }
        lost();
      }
    }, 2000);

    connect();

    return {
      changeLife(delta) { if (conn && conn.open) conn.send({ t: 'life', delta }); },
      changePoison(delta) { if (conn && conn.open) conn.send({ t: 'poison', delta }); },
      act(a) { if (conn && conn.open && meId) conn.send({ t: 'act', a }); },
      setDeck(deck) { pendingDeck = deck; if (conn && conn.open && meId) conn.send({ t: 'deck', deck }); },
      leave() { closed = true; clearTimeout(timer); if (peer) peer.destroy(); },
    };
  };
})();
