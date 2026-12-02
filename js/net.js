// Verbindung zwischen den Browsern (WebRTC über die Bibliothek PeerJS).
// Prinzip: Wer ein Spiel eröffnet, ist Gastgeber und führt den Spielstand.
// Alle anderen reden nur mit dem Gastgeber (Sternform): Sie schicken Aktionen,
// der Gastgeber wendet sie an und schickt allen den neuen Stand.
//
// Nachrichten Mitspieler → Gastgeber: hello {name, clientId}, life {delta}, poison {delta}, deck {deck}, act {a}, pong {ts}
// Nachrichten Gastgeber → Mitspieler: welcome {you}, state {players, game}, net {net}, reject {reason}, ping {ts}
window.OG = window.OG || {};

(function () {
  const ID_PREFIX = 'edh-og-';                 // PeerJS-Namen sind weltweit – Vorsilbe gegen Zusammenstöße
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // ohne leicht verwechselbare Zeichen (0/O, 1/I)
  const MAX_PLAYERS = 4;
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
  OG.host = function (name, cb) {
    const me = { id: 'host', name, life: START_LIFE, online: true, host: true, route: 'selbst', ms: null };
    const players = [me];
    const conns = new Map();   // playerId → DataConnection
    let peer, code, tries = 0, pingTimer = null, closed = false;
    let game = null;           // Spielstand (OG.game) oder null = Vorraum

    const pub = () => players.map((p) => ({ id: p.id, name: p.name, life: p.life, poison: p.poison || 0, online: p.online, host: !!p.host, route: p.route, ms: p.ms,
      deck: p.deck ? { name: p.deck.name, commanders: p.deck.commanders, total: p.deck.total } : null }));
    function broadcast() {
      const list = pub();
      conns.forEach((c, pid) => { if (c.open) c.send({ t: 'state', players: list, game: game ? OG.game.viewFor(game, pid) : null }); });
      cb.onState(list, me.id, game ? OG.game.viewFor(game, me.id) : null);
    }

    // Spiel starten: alle verbundenen Spieler mit Deck nehmen teil
    function startGame() {
      const seats = players.filter((p) => p.online && p.deck && p.deck.commanders.length);
      if (!seats.length) return 'Noch niemand hat ein Deck gewählt.';
      game = OG.game.create(seats);
      broadcast();
      return null;
    }
    // Spielaktion eines Spielers anwenden (Prüfung in OG.game.apply)
    function act(p, a) {
      if (!game || !OG.game.apply(game, p.id, a)) return;
      // Commander-Schaden ist auch Lebensverlust: Leben gleich mitändern (wie bei üblichen Lebenspunkte-Zählern)
      if (a.a === 'cmdDmg') p.life += a.d > 0 ? -1 : 1;
      broadcast();
    }
    function endGame() { game = null; players.forEach((p) => { p.life = START_LIFE; p.poison = 0; }); broadcast(); }

    function start() {
      code = randomCode();
      peer = newPeer(ID_PREFIX + code);
      peer.on('open', () => { cb.onOpen(code); broadcast(); });
      peer.on('connection', accept);
      peer.on('disconnected', () => { if (!closed) { cb.onInfo('Vermittlungsdienst kurz weg – verbinde neu …'); peer.reconnect(); } });
      peer.on('error', (err) => {
        if (err.type === 'unavailable-id' && tries++ < 5) { peer.destroy(); start(); return; }  // Code schon vergeben → neuer Code
        cb.onError(errorText(err));
      });
    }

    function accept(conn) {
      let player = null;
      conn.on('data', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.t === 'hello') {
          const cid = String(msg.clientId || '').slice(0, 20);
          const pname = String(msg.name || 'Unbekannt').trim().slice(0, 24) || 'Unbekannt';
          player = players.find((p) => p.cid === cid) || null;   // Rückkehrer (z. B. nach Neuladen)?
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
            player = { id: 'p' + Math.random().toString(36).slice(2, 8), cid, life: START_LIFE, route: null, ms: null };
            players.push(player);
          }
          player.name = pname;
          player.online = true;
          conns.set(player.id, conn);
          conn.send({ t: 'welcome', you: player.id });
          broadcast();
          routeOf(conn).then((r) => { if (r) { player.route = r; broadcast(); } });
          setTimeout(() => routeOf(conn).then((r) => { if (r && r !== player.route) { player.route = r; broadcast(); } }), 3000);
          return;
        }
        if (!player) return;
        if (msg.t === 'life') { changeLife(player, msg.delta); return; }
        if (msg.t === 'poison') { changePoison(player, msg.delta); return; }
        if (msg.t === 'deck') { setDeck(player, msg.deck); return; }
        if (msg.t === 'act') { act(player, msg.a); return; }
        if (msg.t === 'pong' && typeof msg.ts === 'number') { player.ms = Math.round(performance.now() - msg.ts); return; }
      });
      conn.on('close', () => {
        if (player && conns.get(player.id) === conn) {
          player.online = false; player.ms = null; conns.delete(player.id);
          cb.onInfo(`${player.name} hat die Verbindung verloren.`);
          broadcast();
        }
      });
      conn.on('error', () => { /* close folgt */ });
    }

    function changePoison(p, delta) {
      const next = Math.min(Math.max((p.poison || 0) + (delta > 0 ? 1 : -1), 0), 99);
      if (next === (p.poison || 0)) return;
      p.poison = next;
      broadcast();
    }

    function changeLife(p, delta) {
      delta = Math.trunc(Number(delta));
      if (!delta || Math.abs(delta) > 100) return;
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
      const cardOf = (c) => ({ id: c.id, qty: c.qty, name: String(c.name || '').slice(0, 150), img: okUrl(c.img) ? c.img || null : null, back: okUrl(c.back) ? c.back || null : null, art: okUrl(c.art) ? c.art || null : null, artBack: okUrl(c.artBack) ? c.artBack || null : null, land: c.land === true, landBack: c.landBack === true, morph: c.morph === 'morph' || c.morph === 'disguise' ? c.morph : null });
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
    pingTimer = setInterval(() => {
      conns.forEach((c) => { if (c.open) c.send({ t: 'ping', ts: performance.now() }); });
      if (conns.size) sendNet();
    }, 3000);

    try { start(); } catch (e) { cb.onError(e.message); }

    return {
      changeLife: (delta) => changeLife(me, delta),
      changePoison: (delta) => changePoison(me, delta),
      setDeck: (deck) => setDeck(me, deck),
      act: (a) => act(me, a),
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
    let peer, conn, meId = null, closed = false, timer, pendingDeck;
    function fail(text) { clearTimeout(timer); if (!closed) { closed = true; if (peer) peer.destroy(); cb.onError(text); } }

    try { peer = newPeer(); } catch (e) { cb.onError(e.message); return { changeLife() {}, changePoison() {}, setDeck() {}, act() {}, leave() {} }; }
    timer = setTimeout(() => fail('Keine Antwort vom Gastgeber. Entweder ist der Raum zu oder die direkte Verbindung wird blockiert (Router/Firewall).'), CONNECT_TIMEOUT_MS);

    peer.on('open', () => {
      conn = peer.connect(ID_PREFIX + code, { reliable: true });
      conn.on('open', () => { conn.send({ t: 'hello', name, clientId: clientId() }); });
      conn.on('data', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.t === 'welcome') {
          clearTimeout(timer); meId = msg.you; cb.onOpen(code);
          if (pendingDeck !== undefined) conn.send({ t: 'deck', deck: pendingDeck });   // schon gewähltes Deck nachreichen
          return;
        }
        if (msg.t === 'state') { if (meId) cb.onState(msg.players, meId, msg.game || null); return; }
        if (msg.t === 'net') { if (meId) cb.onNet(msg.net); return; }
        if (msg.t === 'ping') { conn.send({ t: 'pong', ts: msg.ts }); return; }
        if (msg.t === 'reject') { fail(msg.reason); return; }
      });
      conn.on('close', () => {
        if (!closed) { closed = true; clearTimeout(timer); peer.destroy(); cb.onClosed('Die Verbindung zum Gastgeber ist weg – vermutlich wurde das Spiel beim Gastgeber geschlossen.'); }
      });
    });
    peer.on('disconnected', () => { /* Vermittlung weg ist egal, solange die direkte Verbindung steht */ });
    peer.on('error', (err) => { if (!meId) fail(errorText(err)); else cb.onInfo(errorText(err)); });

    return {
      changeLife(delta) { if (conn && conn.open) conn.send({ t: 'life', delta }); },
      changePoison(delta) { if (conn && conn.open) conn.send({ t: 'poison', delta }); },
      act(a) { if (conn && conn.open && meId) conn.send({ t: 'act', a }); },
      setDeck(deck) { pendingDeck = deck; if (conn && conn.open && meId) conn.send({ t: 'deck', deck }); },
      leave() { closed = true; clearTimeout(timer); if (peer) peer.destroy(); },
    };
  };
})();
