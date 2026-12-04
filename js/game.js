// Spielstand – läuft nur beim Gastgeber. Die App kennt keine Magic-Regeln, sie verwaltet nur,
// welche Karte in welcher Zone liegt (Ehrensystem wie am echten Tisch).
//
// Aufbau:
//   game = { v, cards: { iid: { cid, owner, name, img, back, cmd } }, zones: { pid: { library, hand, battlefield, graveyard, exile, command } } }
//   Zonen sind Listen von Karten-Nummern (iid); battlefield-Einträge sind { iid, x, y, tapped }.
//   v zählt jede Änderung hoch, damit die Mitspieler nur bei echten Änderungen neu zeichnen.
// Verdeckt: Bibliothek (Reihenfolge kennt niemand außer dem Gastgeber-Browser) und Hand (nur der Besitzer).
window.OG = window.OG || {};

OG.game = (function () {
  const ZONES = ['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command'];
  const OPENING_HAND = 7;

  // Echter Zufall aus dem Browser (crypto) statt Math.random – fürs Mischen wichtig
  // Zufallszahl 0 … n−1 aus dem Browser-Zufall (für Würfel, Münze, Startspieler)
  function rnd(n) { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; }

  function shuffle(list) {
    const a = list.slice();
    const rnd = new Uint32Array(1);
    for (let i = a.length - 1; i > 0; i--) {
      crypto.getRandomValues(rnd);
      const j = rnd[0] % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Kartentypen (für den Typen-Zähler am Friedhof, z. B. Tarmogoyf/Delirium)
  const CARD_TYPES = ['artifact', 'battle', 'creature', 'enchantment', 'instant', 'kindred', 'land', 'planeswalker', 'sorcery'];
  // Stärke/Widerstand ("2/3", auch "*/*" oder "1+*/2") und Loyalität ("4", "X") – nur kurze, harmlose Texte annehmen
  const okStat = (s, pt) => typeof s === 'string' && s.length <= (pt ? 11 : 4) && (pt ? /^[0-9*+\-X½.?∞]+\/[0-9*+\-X½.?∞]+$/ : /^[0-9*+\-X½?]+$/).test(s);
  function statsOf(c) {
    c = c || {};
    const types = Array.isArray(c.types) ? [...new Set(c.types.filter((t) => CARD_TYPES.includes(t)))] : [];
    return { pt: okStat(c.pt, true) ? c.pt : null, pt2: okStat(c.pt2, true) ? c.pt2 : null, loy: okStat(c.loy) ? c.loy : null, loy2: okStat(c.loy2) ? c.loy2 : null, types };
  }

  // players: [{ id, deck: { commanders: [{id,name,img,back}], cards: [{id,qty,name,img,back}] } }] (nur Spieler mit Deck)
  function create(players) {
    const game = { v: 1, cards: {}, zones: {}, order: [], n: 0, dmg: {} };   // dmg[opfer][commander-iid] = Commander-Schaden
    const add = (owner, c, cmd) => {
      const iid = 'c' + (++game.n);
      game.cards[iid] = { cid: c.id, owner, name: c.name || '', img: c.img || null, back: c.back || null, art: c.art || null, artBack: c.artBack || null, cmd: !!cmd, land: !!c.land, landBack: !!c.landBack, morph: c.morph || null, ...statsOf(c) };
      return iid;
    };
    for (const p of players) {
      const z = { library: [], hand: [], battlefield: [], graveyard: [], exile: [], command: [] };
      for (const c of p.deck.commanders) z.command.push(add(p.id, c, true));
      const lib = [];
      for (const c of p.deck.cards) for (let i = 0; i < c.qty; i++) lib.push(add(p.id, c, false));
      z.library = shuffle(lib);
      z.hand = z.library.splice(0, OPENING_HAND);
      z.kept = false;      // Starthand noch nicht behalten (Mulligan-Abfrage)
      game.zones[p.id] = z;
      game.order.push(p.id);
    }
    // Zug: zufälliger Startspieler; Storm-Zähler; Spielerzähler (Energie/Erfahrung); Monarch/Initiative; letzter Würfelwurf
    game.turn = { pid: game.order[rnd(game.order.length)], n: 1 };
    game.storm = 0; game.pc = {}; game.monarch = null; game.initiative = null; game.roll = null;
    return game;
  }

  const pub = (game, iid) => { const c = game.cards[iid]; return { iid, name: c.name, img: c.img, back: c.back, art: c.art, artBack: c.artBack, cmd: c.cmd, land: !!c.land, landBack: !!c.landBack, morph: c.morph || null, token: !!c.token, tax: (game.casts && game.casts[iid]) || 0, pt: c.pt || null, pt2: c.pt2 || null, loy: c.loy || null, loy2: c.loy2 || null, types: c.types || [] }; };

  // Bilder nur von Scryfall annehmen (Daten kommen von anderen Rechnern)
  const okUrl = (s) => typeof s === 'string' && s.startsWith('https://cards.scryfall.io/') && s.length < 300;
  // Markenarten: feste Kürzel oder eigener Name (kurz, nur Text)
  const counterKind = (k) => String(k || '').replace(/[<>"'&]/g, '').trim().slice(0, 20);

  // ---------------------------------------------------------------------------
  // Aktionen (Etappe 4). Jeder darf nur seine eigenen Karten anfassen.
  //   { a: 'draw', n }                     – n Karten ziehen
  //   { a: 'move', iid, to, x, y, area, pos } – Karte in eine Zone legen (pos 'top'|'bottom' für die Bibliothek)
  //   { a: 'pos', iid, x, y, area }          – Karte auf dem Spielfeld verschieben
  //   area: 'land' = feste Länderreihe unten, 'main' = Bereich darüber (je eigenes Koordinatensystem 0..1);
  //         fehlt area beim Ausspielen, entscheidet der Kartentyp (Land → Länderreihe)
  //   { a: 'tap', iid }                    – tappen/enttappen
  //   { a: 'face', iid }                   – verdeckt/aufdecken (move kennt auch faceDown: true = verdeckt ausspielen)
  //   { a: 'manifest', kind, x, y }        – oberste Bibliothekskarte verdeckt als 2/2 aufs Feld (kind 'manifest' | 'cloak')
  //   { a: 'flip', iid }                 – doppelseitige Karte umdrehen (move kennt auch flipped: true = Rückseite oben)
  //   { a: 'untapAll' }                    – alle eigenen Karten enttappen
  //   { a: 'shuffle' }                     – Bibliothek mischen
  //   { a: 'tax', iid, d }                 – Commander-Steuer von Hand korrigieren (d = +1/−1 Wirkung, je 2 Mana)
  //   { a: 'token', card, n, x, y }         – Spielstein(e) erzeugen (Bild von Scryfall)
  //   { a: 'copy', iid, x, y }              – Kopie einer Spielfeldkarte als Spielstein (Klon-Effekte)
  //   { a: 'counter', iid, kind, d }        – Marke +1/−1 (kind z. B. '+1/+1', '-1/-1', 'Ladung' oder eigener Name)
  //   { a: 'cmdDmg', cmd, d }               – erhaltenen Commander-Schaden +1/−1 (Leben passt net.js an)
  //   { a: 'peek', n } / { a: 'arrange', top, bottom, hand, grave } / { a: 'peekEnd' }  – oberste n ansehen und verteilen (Scry/Surveil)
  //   { a: 'search' } / { a: 'searchEnd', shuffle }   – Bibliothek durchsuchen (Karten danach per move herausnehmen)
  //   { a: 'mulligan' } / { a: 'keep', bottom } – London-Mulligan nur vor dem Behalten; beim Behalten (Mulligans − 1) Karten unter die Bibliothek
  //   { a: 'reveal', iids | top }           – Karten aus der Hand bzw. oberste Bibliothekskarte allen zeigen
  //   { a: 'endTurn' } / { a: 'storm', d }      – Zug beenden (wer dran ist oder Gastgeber), Storm-Zähler ±1 (setzt sich beim Zugwechsel zurück)
  //   { a: 'pcount', kind, d }              – eigene Zähler 'energy' | 'exp'
  //   { a: 'mana', color, d } / { a: 'manaClear' } – eigener Mana-Pool (W U B R G C), leert sich beim Zugwechsel
  //   { a: 'arrow', from, to, label } / { a: 'arrowClear' } – Ziel-Pfeil (von eigener Karte oder sich selbst auf Karte/Spieler), weg beim Zugwechsel
  //   { a: 'designate', what, take }        – Monarch/Initiative nehmen (take) oder abgeben
  //   { a: 'roll', kind }                   – 'd6' | 'd20' | 'coin' | 'first' (zufälliger Startspieler)
  // Rückgabe: Text für das Spielprotokoll (später) oder null, wenn nichts passiert ist.
  // ---------------------------------------------------------------------------
  const clamp01 = (v) => Math.min(Math.max(Number(v) || 0, 0), 0.97);

  function locate(z, iid) {
    for (const zone of ZONES) {
      if (zone === 'battlefield') { const i = z.battlefield.findIndex((b) => b.iid === iid); if (i >= 0) return { zone, i }; }
      else { const i = z[zone].indexOf(iid); if (i >= 0) return { zone, i }; }
    }
    return null;
  }

  const AREAS = ['main', 'land'];

  // freier Platz für eine neu ausgespielte Karte (Ersatz, falls der Browser keine Position schickt)
  function freeSpot(z, area) {
    const n = z.battlefield.filter((b) => (b.area || 'main') === area).length;
    return area === 'land' ? { x: Math.min(0.01 + n * 0.06, 0.95), y: 0 } : { x: 0.01 + (n % 10) * 0.095, y: 0.03 + (Math.floor(n / 10) % 3) * 0.32 };
  }

  // Karten, die beim Behalten unter die Bibliothek müssen: London-Mulligan, erster Mulligan im Mehrspieler frei
  const mulliganBottom = (z) => Math.max((z.mulligans || 0) - 1, 0);

  function apply(game, pid, act) {
    const z = game.zones[pid];
    if (!z || !act || typeof act !== 'object') return null;
    // Vor dem Behalten der Starthand nur Mulligan/Behalten (Nutzerwunsch 2026-12-04); Würfeln und Zug beenden bleiben erlaubt
    if (z.kept === false && !['mulligan', 'keep', 'roll', 'endTurn'].includes(act.a)) return null;
    const own =(iid) => typeof iid === 'string' && game.cards[iid] && game.cards[iid].owner === pid;
    game.casts = game.casts || {};
    let changed = false;
    // Vorher-Zustand für das Spielprotokoll (wo lag die Karte, war sie verdeckt?)
    const pre = {};
    if (typeof act.iid === 'string' && game.cards[act.iid]) {
      pre.name = game.cards[act.iid].name;
      pre.from = locate(z, act.iid);
      const b = z.battlefield.find((x) => x.iid === act.iid);
      pre.faceDown = !!(b && b.faceDown);
      pre.tapped = !!(b && b.tapped);
    }

    switch (act.a) {
      case 'draw': {
        const n = Math.min(Math.max(Math.trunc(Number(act.n)) || 1, 1), 20);
        const got = z.library.splice(0, n);
        z.hand.push(...got);
        changed = got.length > 0;
        break;
      }
      case 'move': {
        if (!own(act.iid) || !ZONES.includes(act.to)) return null;
        const from = locate(z, act.iid);
        if (!from) return null;
        if (from.zone === act.to && act.to !== 'battlefield' && act.to !== 'library') return null;
        const old = from.zone === 'battlefield' ? z.battlefield.splice(from.i, 1)[0] : (z[from.zone].splice(from.i, 1), null);
        if (game.cards[act.iid].token && act.to !== 'battlefield') {
          delete game.cards[act.iid];   // Spielsteine hören auf zu existieren, sobald sie das Spielfeld verlassen
          changed = true;
          break;
        }
        if (act.to === 'battlefield') {
          const faceDown = act.faceDown === true && !!game.cards[act.iid].morph;   // verdeckt nur Morph/Megamorph/Disguise
          const area = AREAS.includes(act.area) ? act.area : (game.cards[act.iid].land && !faceDown ? 'land' : 'main');
          const spot = act.x == null ? freeSpot(z, area) : { x: clamp01(act.x), y: area === 'land' ? 0 : clamp01(act.y) };
          z.battlefield.push({ iid: act.iid, x: spot.x, y: spot.y, tapped: old ? old.tapped : false, faceDown, fd: faceDown ? game.cards[act.iid].morph : null,
            flipped: act.flipped === undefined ? !!(old && old.flipped) : act.flipped === true && !!game.cards[act.iid].back, area,
            counters: old && old.counters ? old.counters : undefined });
          if (from.zone === 'command') game.casts[act.iid] = (game.casts[act.iid] || 0) + 1;   // aus der Commander-Zone gewirkt
        } else if (act.to === 'library') {
          if (act.pos === 'bottom') z.library.push(act.iid); else z.library.unshift(act.iid);
        } else {
          z[act.to].push(act.iid);
        }
        changed = true;
        break;
      }
      case 'pos': {
        if (!own(act.iid)) return null;
        const i = z.battlefield.findIndex((b) => b.iid === act.iid);
        if (i < 0) return null;
        const b = z.battlefield.splice(i, 1)[0];
        if (AREAS.includes(act.area)) b.area = act.area;
        b.x = clamp01(act.x); b.y = b.area === 'land' ? 0 : clamp01(act.y);
        z.battlefield.push(b);   // nach oben legen
        changed = true;
        break;
      }
      case 'flip': {   // doppelseitige Karte auf dem Spielfeld umdrehen
        if (!own(act.iid) || !game.cards[act.iid].back) return null;
        const b = z.battlefield.find((x) => x.iid === act.iid);
        if (!b) return null;
        b.flipped = !b.flipped;
        delete b.loy;   // andere Seite: Loyalität beginnt wieder beim aufgedruckten Wert
        changed = true;
        break;
      }
      case 'face': {   // Morph: verdeckt (2/2) ↔ aufgedeckt
        if (!own(act.iid)) return null;
        const b = z.battlefield.find((x) => x.iid === act.iid);
        if (!b) return null;
        if (!b.faceDown && !game.cards[act.iid].morph) return null;   // verdecken nur bei Morph-Karten
        b.faceDown = !b.faceDown;
        b.fd = b.faceDown ? game.cards[act.iid].morph : null;
        changed = true;
        break;
      }
      case 'manifest': {   // oberste Bibliothekskarte verdeckt als 2/2 aufs Feld (Manifest; Cloak = zusätzlich Ward 2)
        const kind = act.kind === 'cloak' ? 'cloak' : 'manifest';
        const iid = z.library.shift();
        if (!iid) return null;
        const spot = act.x == null ? freeSpot(z, 'main') : { x: clamp01(act.x), y: clamp01(act.y) };
        z.battlefield.push({ iid, x: spot.x, y: spot.y, tapped: false, faceDown: true, fd: kind, flipped: false, area: 'main' });
        changed = true;
        break;
      }
      case 'tap': {
        if (!own(act.iid)) return null;
        const b = z.battlefield.find((x) => x.iid === act.iid);
        if (!b) return null;
        b.tapped = !b.tapped;
        changed = true;
        break;
      }
      case 'untapAll':
        z.battlefield.forEach((b) => { if (b.tapped) { b.tapped = false; changed = true; } });
        break;
      case 'shuffle':
        z.library = shuffle(z.library);
        changed = z.library.length > 1;
        break;
      case 'token':      // Spielstein(e) erzeugen: { card: { name, img, back }, n, x, y }
      case 'copy': {     // Kopie einer Karte vom Spielfeld (auch vom Gegner) als Spielstein: { iid, x, y }
        let src;
        if (act.a === 'copy') {
          for (const p of game.order) {
            const b = game.zones[p].battlefield.find((x) => x.iid === act.iid);
            if (b && (!b.faceDown || p === pid)) src = game.cards[act.iid];
          }
          if (!src) return null;
        } else {
          const c = act.card || {};
          if (!okUrl(c.img) || (c.back != null && !okUrl(c.back))) return null;
          src = { name: String(c.name || 'Spielstein').slice(0, 150), img: c.img, back: c.back || null, ...statsOf(c) };
        }
        const n = act.a === 'copy' ? 1 : Math.min(Math.max(Math.trunc(Number(act.n)) || 1, 1), 20);
        const base = act.x == null ? freeSpot(z, 'main') : { x: clamp01(act.x), y: clamp01(act.y) };
        for (let i = 0; i < n; i++) {
          const iid = 'c' + (++game.n);
          game.cards[iid] = { cid: null, owner: pid, name: src.name, img: src.img, back: src.back || null, cmd: false, land: false, landBack: false, morph: null, token: true, ...statsOf(src) };
          // mehrere Spielsteine leicht versetzt nebeneinander (≈ ein Rasterplatz)
          z.battlefield.push({ iid, x: clamp01(base.x + (i % 10) * 0.0612), y: clamp01(base.y + Math.floor(i / 10) * 0.08), tapped: false, area: 'main' });
        }
        changed = true;
        break;
      }
      case 'counter': {  // Marke auf eigener Spielfeldkarte: { iid, kind, d }
        if (!own(act.iid)) return null;
        const b = z.battlefield.find((x) => x.iid === act.iid);
        const kind = counterKind(act.kind);
        if (!b || !kind) return null;
        b.counters = b.counters || {};
        const next = Math.min(Math.max((b.counters[kind] || 0) + (act.d > 0 ? 1 : -1), 0), 99);
        if (next === (b.counters[kind] || 0)) return null;
        if (next) b.counters[kind] = next; else delete b.counters[kind];
        changed = true;
        break;
      }
      case 'loy': {      // Loyalität eines eigenen Planeswalkers: { iid, d } – startet beim aufgedruckten Wert der oben liegenden Seite
        if (!own(act.iid)) return null;
        const b = z.battlefield.find((x) => x.iid === act.iid);
        if (!b || b.faceDown) return null;
        const c = game.cards[act.iid];
        const base = parseInt(b.flipped ? c.loy2 : c.loy, 10);
        if (b.loy == null && !(base >= 0)) b.loy = 0;   // „X“-Loyalität beginnt bei 0
        const cur = b.loy != null ? b.loy : base;
        const d = Math.trunc(Number(act.d));
        if (!d || Math.abs(d) > 20) return null;
        const next = Math.min(Math.max(cur + d, 0), 99);
        if (next === cur) return null;
        b.loy = next;
        changed = true;
        break;
      }
      case 'cmdDmg': {   // Commander-Schaden, den ICH von einem Commander bekommen habe: { cmd, d }
        const c = game.cards[act.cmd];
        if (!c || !c.cmd) return null;
        game.dmg[pid] = game.dmg[pid] || {};
        const cur = game.dmg[pid][act.cmd] || 0;
        const next = Math.min(Math.max(cur + (act.d > 0 ? 1 : -1), 0), 99);
        if (next === cur) return null;
        game.dmg[pid][act.cmd] = next;
        changed = true;
        break;
      }
      // ----- Etappe 6: Bibliothek -----
      case 'peek': {     // oberste n Karten ansehen (Scry/Surveil): nur der Besitzer bekommt sie zu sehen
        const n = Math.min(Math.max(Math.trunc(Number(act.n)) || 1, 1), 20, z.library.length);
        if (!n) return null;
        z.peek = n; z.search = false;
        changed = true;
        break;
      }
      case 'arrange': {  // Ergebnis von „oberste n ansehen“: { top: [...], bottom: [...], hand: [...], grave: [...] }
        if (!z.peek) return null;
        const seen = z.library.slice(0, z.peek);
        const lists = { top: [], bottom: [], hand: [], grave: [] };
        const used = new Set();
        for (const k of Object.keys(lists)) {
          for (const iid of Array.isArray(act[k]) ? act[k] : []) {
            if (seen.includes(iid) && !used.has(iid)) { lists[k].push(iid); used.add(iid); }
          }
        }
        for (const iid of seen) if (!used.has(iid)) lists.top.push(iid);   // nicht zugeordnete bleiben oben
        z.library = [...lists.top, ...z.library.slice(z.peek), ...lists.bottom];
        z.hand.push(...lists.hand);
        z.graveyard.push(...lists.grave);
        z.peek = 0;
        changed = true;
        break;
      }
      case 'peekEnd':
        if (!z.peek) return null;
        z.peek = 0; changed = true;
        break;
      case 'search':     // Bibliothek durchsuchen (Tutor): Besitzer sieht alle Karten
        z.search = true; z.peek = 0; changed = true;
        break;
      case 'searchEnd':
        if (!z.search) return null;
        z.search = false;
        if (act.shuffle) z.library = shuffle(z.library);
        changed = true;
        break;
      case 'mulligan': { // London-Mulligan (Nutzerwunsch Regeln): Hand zurück, mischen, 7 neue – nur solange die Starthand nicht behalten ist
        if (z.kept !== false) return null;
        z.library = shuffle(z.library.concat(z.hand));
        z.hand = z.library.splice(0, OPENING_HAND);
        z.mulligans = (z.mulligans || 0) + 1;
        changed = true;
        break;
      }
      case 'keep': {     // Starthand behalten: so viele Karten unter die Bibliothek wie Mulligans, der erste ist frei (Mehrspieler-Commander)
        if (z.kept !== false) return null;
        const need = mulliganBottom(z);
        const bottom = (Array.isArray(act.bottom) ? act.bottom : []).filter((iid, i, a) => z.hand.includes(iid) && a.indexOf(iid) === i);
        if (bottom.length !== need) return null;
        z.hand = z.hand.filter((iid) => !bottom.includes(iid));
        z.library.push(...bottom);
        z.kept = true;
        z.keptBottom = need;
        changed = true;
        break;
      }
      case 'reveal': {   // Karten allen zeigen: { iids: [...] } aus der Hand oder { top: true } = oberste Bibliothekskarte
        let iids = act.top ? z.library.slice(0, 1) : (Array.isArray(act.iids) ? act.iids : []).filter((iid) => z.hand.includes(iid));
        iids = iids.slice(0, 20);
        if (!iids.length) return null;
        game.reveal = { id: (game.reveal ? game.reveal.id : 0) + 1, pid, iids, top: !!act.top };
        changed = true;
        break;
      }
      // ----- Feinschliff: Zug, Storm, Zähler, Monarch/Initiative, Würfel -----
      case 'endTurn': {  // nur wer dran ist (oder der Gastgeber, falls jemand fehlt) beendet den Zug
        if (!game.turn || (game.turn.pid !== pid && pid !== 'host')) return null;
        const i = game.order.indexOf(game.turn.pid);
        game.turn = { pid: game.order[(i + 1) % game.order.length], n: game.turn.n + 1 };
        game.storm = 0;   // Storm zählt Zauber pro Zug
        game.mana = {};   // Mana-Pools leeren sich spätestens beim Zugwechsel
        game.arrows = []; // Ziel-Pfeile gelten nur für den laufenden Zug
        changed = true;
        break;
      }
      case 'storm': {    // Storm-Zähler (gemeinsam, jeder darf zählen)
        const next = Math.min(Math.max((game.storm || 0) + (act.d > 0 ? 1 : -1), 0), 999);
        if (next === (game.storm || 0)) return null;
        game.storm = next; changed = true;
        break;
      }
      case 'arrow': {    // Ziel-Pfeil: { from: {iid}|{pid}, to: {iid}|{pid}, label } – alle sehen ihn
        const onField = (iid) => game.order.some((p) => game.zones[p].battlefield.some((b) => b.iid === iid));
        const f = act.from || {}, t = act.to || {};
        let from;
        if (typeof f.iid === 'string') {
          if (!own(f.iid) || !(onField(f.iid) || z.command.includes(f.iid))) return null;   // eigene Karte auf dem Feld / in der Commander-Zone
          from = { iid: f.iid };
        } else from = { pid };                                                            // sonst vom Spieler selbst
        let to;
        if (typeof t.iid === 'string' && game.cards[t.iid] && onField(t.iid)) to = { iid: t.iid };
        else if (typeof t.pid === 'string' && game.order.includes(t.pid)) to = { pid: t.pid };
        else return null;
        game.arrows = (game.arrows || []).slice(-11);   // höchstens 12 gleichzeitig
        game.arrowN = (game.arrowN || 0) + 1;
        game.arrows.push({ id: game.arrowN, by: pid, from, to, label: String(act.label || '').slice(0, 40) });
        changed = true;
        break;
      }
      case 'arrowClear': {  // eigene Pfeile entfernen
        const before = (game.arrows || []).length;
        game.arrows = (game.arrows || []).filter((a) => a.by !== pid);
        if (game.arrows.length === before) return null;
        changed = true;
        break;
      }
      case 'mana': {     // eigener Mana-Pool (z. B. aus Rituals): { color: W|U|B|R|G|C, d }
        const col = ['W', 'U', 'B', 'R', 'G', 'C'].includes(act.color) ? act.color : null;
        if (!col) return null;
        game.mana = game.mana || {};
        const pool = game.mana[pid] = game.mana[pid] || {};
        const next = Math.min(Math.max((pool[col] || 0) + (act.d > 0 ? 1 : -1), 0), 99);
        if (next === (pool[col] || 0)) return null;
        if (next) pool[col] = next; else delete pool[col];
        changed = true;
        break;
      }
      case 'manaClear':
        if (!game.mana || !game.mana[pid] || !Object.keys(game.mana[pid]).length) return null;
        delete game.mana[pid];
        changed = true;
        break;
      case 'pcount': {   // eigene Spielerzähler: Energie, Erfahrung
        const kind = act.kind === 'exp' ? 'exp' : act.kind === 'energy' ? 'energy' : null;
        if (!kind) return null;
        game.pc = game.pc || {};
        const mine = game.pc[pid] = game.pc[pid] || {};
        const next = Math.min(Math.max((mine[kind] || 0) + (act.d > 0 ? 1 : -1), 0), 999);
        if (next === (mine[kind] || 0)) return null;
        mine[kind] = next; changed = true;
        break;
      }
      case 'designate': { // Monarch / Initiative: selbst nehmen oder abgeben
        const what = act.what === 'initiative' ? 'initiative' : act.what === 'monarch' ? 'monarch' : null;
        if (!what) return null;
        if (act.take) { if (game[what] === pid) return null; game[what] = pid; }
        else { if (game[what] !== pid) return null; game[what] = null; }
        changed = true;
        break;
      }
      case 'roll': {     // Würfel/Münze/Startspieler – Zufall beim Gastgeber, Ergebnis sehen alle
        const kind = ['d6', 'd20', 'coin', 'first'].includes(act.kind) ? act.kind : 'd6';
        let result;
        if (kind === 'd6') result = 1 + rnd(6);
        else if (kind === 'd20') result = 1 + rnd(20);
        else if (kind === 'coin') result = rnd(2) ? 'Kopf' : 'Zahl';
        else { result = game.order[rnd(game.order.length)]; game.turn = { pid: result, n: 1 }; game.storm = 0; }
        game.roll = { id: (game.roll ? game.roll.id : 0) + 1, pid, kind, result };
        changed = true;
        break;
      }
      case 'tax': {
        if (!own(act.iid) || !game.cards[act.iid].cmd) return null;
        const d = act.d > 0 ? 1 : -1;
        game.casts[act.iid] = Math.max((game.casts[act.iid] || 0) + d, 0);
        changed = true;
        break;
      }
      default:
        return null;
    }
    if (changed) {
      game.v++;
      const text = describe(game, pid, act, pre);
      if (text) addLog(game, pid, text);
    }
    return changed;
  }

  // ---------------------------------------------------------------------------
  // Spielprotokoll: kurze Zeilen „<Name> spielt Sol Ring“. Der Name des Spielers wird erst im Browser eingesetzt
  // (Feld pid); andere Spieler in einem Text stehen als @pid@. Verdecktes (Hand, Bibliothek, Morph) wird nie genannt.
  // ---------------------------------------------------------------------------
  const LOG_MAX = 80;
  function addLog(game, pid, text, key) {
    game.log = game.log || [];
    game.logN = game.logN || 0;
    const last = game.log[game.log.length - 1];
    // schnelle Wiederholungen zusammenfassen (z. B. Leben −1, −1, −1 → „Leben 40 → 37“)
    if (key && last && last.key === key && last.pid === pid && Date.now() - last.at < 5000) {
      last.text = text(last.from); last.at = Date.now(); last.id = ++game.logN;
      return;
    }
    const entry = { id: ++game.logN, pid, at: Date.now() };
    if (key) { entry.key = key; entry.from = text.from; entry.text = text(text.from); } else entry.text = text;
    game.log.push(entry);
    if (game.log.length > LOG_MAX) game.log.splice(0, game.log.length - LOG_MAX);
  }
  // für Lebens-/Giftänderungen aus net.js: von → nach, schnelle Klicks werden zusammengefasst
  function logCounter(game, pid, key, label, from, to) {
    const fn = (start) => `${label} ${start} → ${to}`;
    fn.from = from;
    addLog(game, pid, fn, key);
  }

  const ZONE_TXT = { graveyard: 'in den Friedhof', exile: 'ins Exil', hand: 'auf die Hand', command: 'in die Commander-Zone', battlefield: 'aufs Spielfeld' };
  const FROM_TXT = { graveyard: 'aus dem Friedhof', exile: 'aus dem Exil', library: 'aus der Bibliothek', command: 'aus der Commander-Zone', battlefield: 'vom Spielfeld', hand: 'aus der Hand' };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function describe(game, pid, act, pre) {
    const z = game.zones[pid];
    const name = pre.name || 'eine Karte';
    const from = pre.from ? pre.from.zone : null;
    // war die Karte vorher für alle sichtbar? (Hand und Bibliothek sind verdeckt, verdeckte Spielfeldkarten auch)
    const wasPublic = from && from !== 'hand' && from !== 'library' && !pre.faceDown;
    switch (act.a) {
      case 'draw': return `zieht ${plural(Math.min(Math.max(Math.trunc(Number(act.n)) || 1, 1), 20), 'Karte', 'Karten')}`;
      case 'move': {
        const b = z.battlefield.find((x) => x.iid === act.iid);
        if (!game.cards[act.iid]) return `entfernt Spielstein ${name}`;
        if (act.to === 'battlefield') {
          if (b && b.faceDown) return `spielt eine Karte verdeckt (${b.fd === 'disguise' ? 'Disguise' : 'Morph'})`;
          if (from === 'battlefield') return null;
          if (from === 'hand') return `spielt ${name}`;
          if (from === 'command') return `wirkt den Commander ${name}`;
          return `bringt ${name} ${FROM_TXT[from] || ''} aufs Spielfeld`;
        }
        if (act.to === 'library') {
          const where = act.pos === 'bottom' ? 'unter die Bibliothek' : 'oben auf die Bibliothek';
          return wasPublic ? `legt ${name} ${where}` : `legt eine Karte ${FROM_TXT[from] || ''} ${where}`;
        }
        if (act.to === 'hand') return wasPublic ? `nimmt ${name} ${FROM_TXT[from]} auf die Hand` : `nimmt eine Karte ${FROM_TXT[from] || ''} auf die Hand`;
        if (act.to === 'graveyard' && from === 'hand') return `wirft ${name} ab`;
        return `legt ${name} ${FROM_TXT[from] || ''} ${ZONE_TXT[act.to] || ''}`.replace(/\s+/g, ' ');
      }
      case 'untapAll': return 'enttappt alle Karten';
      case 'shuffle': return 'mischt die Bibliothek';
      case 'flip': return `dreht ${name} um`;
      case 'face': {
        const b = z.battlefield.find((x) => x.iid === act.iid);
        return b && b.faceDown ? `verdeckt ${name} wieder` : `deckt ${name} auf`;
      }
      case 'manifest': return act.kind === 'cloak' ? 'cloakt die oberste Karte der Bibliothek (2/2, Ward 2)' : 'manifestiert die oberste Karte der Bibliothek (2/2)';
      case 'token': {
        const n = Math.min(Math.max(Math.trunc(Number(act.n)) || 1, 1), 20);
        return `erzeugt ${n > 1 ? n + '× ' : ''}Spielstein ${String((act.card || {}).name || '').slice(0, 60)}`;
      }
      case 'copy': return `erzeugt eine Kopie von ${name}`;
      case 'loy': {
        const b = z.battlefield.find((x) => x.iid === act.iid);
        return `Loyalität von ${name}: jetzt ${b ? b.loy : '?'}`;
      }
      case 'counter': {
        const b = z.battlefield.find((x) => x.iid === act.iid);
        const k = String(act.kind || '').slice(0, 20);
        const n = (b && b.counters && b.counters[k]) || 0;
        return `${k}-Marke ${act.d > 0 ? 'auf' : 'weg von'} ${name} (jetzt ${n})`;
      }
      case 'cmdDmg': {
        const c = game.cards[act.cmd];
        return `Commander-Schaden von ${c ? c.name : '?'}: jetzt ${(game.dmg[pid] || {})[act.cmd] || 0}`;
      }
      case 'peek': return `schaut die obersten ${plural(z.peek, 'Karte', 'Karten')} der Bibliothek an`;
      case 'arrange': {
        const parts = [];
        const cnt = (k) => (Array.isArray(act[k]) ? act[k].length : 0);
        if (cnt('top')) parts.push(`${cnt('top')} oben`);
        if (cnt('bottom')) parts.push(`${cnt('bottom')} unten`);
        if (cnt('hand')) parts.push(`${cnt('hand')} auf die Hand`);
        const grave = (Array.isArray(act.grave) ? act.grave : []).map((iid) => (game.cards[iid] || {}).name).filter(Boolean);
        if (grave.length) parts.push(`in den Friedhof: ${grave.join(', ')}`);
        return `verteilt die angesehenen Karten (${parts.join(', ') || 'alle oben'})`;
      }
      case 'peekEnd': return 'legt die angesehenen Karten unverändert zurück';
      case 'search': return 'durchsucht die Bibliothek';
      case 'searchEnd': return act.shuffle ? 'beendet die Suche und mischt die Bibliothek' : 'beendet die Suche (ohne Mischen)';
      case 'mulligan': return `nimmt einen Mulligan (${z.mulligans}.${z.mulligans === 1 ? ', frei' : ''})`;
      case 'keep': return `behält die Starthand (${z.mulligans ? plural(z.mulligans, 'Mulligan', 'Mulligans') : 'ohne Mulligan'}${z.keptBottom ? ', ' + plural(z.keptBottom, 'Karte', 'Karten') + ' unter die Bibliothek' : ''})`;
      case 'reveal': return `zeigt allen: ${(game.reveal.iids || []).map((iid) => (game.cards[iid] || {}).name).join(', ')}`;
      case 'endTurn': return `beendet den Zug – @${game.turn.pid}@ ist dran`;
      case 'manaClear': return 'leert den Mana-Pool';
      case 'arrowClear': return 'entfernt seine Pfeile';
      case 'arrow': {
        const a = game.arrows[game.arrows.length - 1];
        const cardName = (iid) => {
          for (const p of game.order) { const b = game.zones[p].battlefield.find((x) => x.iid === iid); if (b) return b.faceDown ? 'eine verdeckte Karte' : game.cards[iid].name; }
          return game.cards[iid] ? game.cards[iid].name : '?';
        };
        const src = a.from.iid ? cardName(a.from.iid) : (a.label || '');
        const dst = a.to.pid ? (a.to.pid === pid ? 'sich selbst' : '@' + a.to.pid + '@') : cardName(a.to.iid);
        return src ? `zielt mit ${src} auf ${dst}` : `zielt auf ${dst}`;
      }
      case 'pcount': return `${act.kind === 'exp' ? 'Erfahrung' : 'Energie'}: jetzt ${(game.pc[pid] || {})[act.kind] || 0}`;
      case 'designate': return act.what === 'monarch' ? (act.take ? 'wird Monarch' : 'gibt den Monarch ab') : (act.take ? 'nimmt die Initiative' : 'gibt die Initiative ab');
      case 'roll': {
        const r = game.roll;
        if (r.kind === 'first') return `lost den Startspieler aus: @${r.result}@ beginnt`;
        return `${{ d6: 'würfelt W6', d20: 'würfelt W20', coin: 'wirft eine Münze' }[r.kind]}: ${r.result}`;
      }
      case 'tax': return `korrigiert die Commander-Steuer von ${name}`;
      default: return null;   // tap, pos, storm: zu kleinteilig fürs Protokoll
    }
  }

  // Was ein bestimmter Spieler sehen darf (viewer = Spieler-ID; Zuschauer bekommen nur Offenes)
  function viewFor(game, viewer) {
    const zones = {};
    for (const pid of game.order) {
      const z = game.zones[pid];
      zones[pid] = {
        library: z.library.length,
        // Bibliothek ansehen/durchsuchen: Karten nur für den Besitzer; alle sehen, DASS geschaut wird
        looking: z.search ? 'search' : z.peek ? 'peek' : null,
        peekN: z.peek || 0,
        mulligans: z.mulligans || 0,
        kept: z.kept !== false,          // ältere Speicherstände ohne Feld gelten als behalten
        mulliganBottom: mulliganBottom(z),
        libTop: pid === viewer && z.peek ? z.library.slice(0, z.peek).map((iid) => pub(game, iid)) : undefined,
        libAll: pid === viewer && z.search ? z.library.map((iid) => pub(game, iid)).sort((a, b) => a.name.localeCompare(b.name)) : undefined,
        hand: pid === viewer ? z.hand.map((iid) => pub(game, iid)) : z.hand.length,
        // Verdeckte Karten: Gegner erfahren nur, dass dort eine verdeckte Karte liegt – Name und Bild werden nicht verschickt
        battlefield: z.battlefield.map((b) => {
          const pos = { x: b.x, y: b.y, tapped: !!b.tapped, area: b.area || 'main' };
          if (b.faceDown && pid !== viewer) return { iid: b.iid, name: 'Verdeckt', img: null, back: null, faceDown: true, fd: b.fd || 'morph', counters: b.counters, ...pos };
          return { ...pub(game, b.iid), flipped: !!b.flipped, faceDown: !!b.faceDown, fd: b.faceDown ? (b.fd || 'morph') : null, counters: b.counters, loyNow: b.loy != null ? b.loy : null, ...pos };
        }),
        graveyard: z.graveyard.map((iid) => pub(game, iid)),
        exile: z.exile.map((iid) => pub(game, iid)),
        command: z.command.map((iid) => pub(game, iid)),
      };
    }
    // zuletzt allen gezeigte Karten (jeder Browser blendet sie einmal ein)
    const reveal = game.reveal ? { id: game.reveal.id, by: game.reveal.pid, top: game.reveal.top, cards: game.reveal.iids.filter((iid) => game.cards[iid]).map((iid) => pub(game, iid)) } : null;
    return { v: game.v, order: game.order, zones, dmg: game.dmg || {}, reveal,
      log: (game.log || []).slice(-50).map((e) => ({ id: e.id, pid: e.pid, text: e.text })),
      arrows: game.arrows || [],
      mana: game.mana || {},
      turn: game.turn || null, storm: game.storm || 0, pc: game.pc || {}, monarch: game.monarch || null, initiative: game.initiative || null, roll: game.roll || null };
  }

  return { create, viewFor, apply, logCounter, addLog, statsOf, ZONES };
})();
