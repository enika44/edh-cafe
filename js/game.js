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

  // players: [{ id, deck: { commanders: [{id,name,img,back}], cards: [{id,qty,name,img,back}] } }] (nur Spieler mit Deck)
  function create(players) {
    const game = { v: 1, cards: {}, zones: {}, order: [], n: 0, dmg: {} };   // dmg[opfer][commander-iid] = Commander-Schaden
    const add = (owner, c, cmd) => {
      const iid = 'c' + (++game.n);
      game.cards[iid] = { cid: c.id, owner, name: c.name || '', img: c.img || null, back: c.back || null, art: c.art || null, artBack: c.artBack || null, cmd: !!cmd, land: !!c.land, landBack: !!c.landBack, morph: c.morph || null };
      return iid;
    };
    for (const p of players) {
      const z = { library: [], hand: [], battlefield: [], graveyard: [], exile: [], command: [] };
      for (const c of p.deck.commanders) z.command.push(add(p.id, c, true));
      const lib = [];
      for (const c of p.deck.cards) for (let i = 0; i < c.qty; i++) lib.push(add(p.id, c, false));
      z.library = shuffle(lib);
      z.hand = z.library.splice(0, OPENING_HAND);
      game.zones[p.id] = z;
      game.order.push(p.id);
    }
    // Zug: zufälliger Startspieler; Storm-Zähler; Spielerzähler (Energie/Erfahrung); Monarch/Initiative; letzter Würfelwurf
    game.turn = { pid: game.order[rnd(game.order.length)], n: 1 };
    game.storm = 0; game.pc = {}; game.monarch = null; game.initiative = null; game.roll = null;
    return game;
  }

  const pub = (game, iid) => { const c = game.cards[iid]; return { iid, name: c.name, img: c.img, back: c.back, art: c.art, artBack: c.artBack, cmd: c.cmd, land: !!c.land, landBack: !!c.landBack, morph: c.morph || null, token: !!c.token, tax: (game.casts && game.casts[iid]) || 0 }; };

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
  //   { a: 'mulligan' }                     – Hand zurück, mischen, 7 neue
  //   { a: 'reveal', iids | top }           – Karten aus der Hand bzw. oberste Bibliothekskarte allen zeigen
  //   { a: 'endTurn' } / { a: 'storm', d }      – Zug beenden (wer dran ist oder Gastgeber), Storm-Zähler ±1 (setzt sich beim Zugwechsel zurück)
  //   { a: 'pcount', kind, d }              – eigene Zähler 'energy' | 'exp'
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

  function apply(game, pid, act) {
    const z = game.zones[pid];
    if (!z || !act || typeof act !== 'object') return null;
    const own = (iid) => typeof iid === 'string' && game.cards[iid] && game.cards[iid].owner === pid;
    game.casts = game.casts || {};
    let changed = false;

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
          src = { name: String(c.name || 'Spielstein').slice(0, 150), img: c.img, back: c.back || null };
        }
        const n = act.a === 'copy' ? 1 : Math.min(Math.max(Math.trunc(Number(act.n)) || 1, 1), 20);
        const base = act.x == null ? freeSpot(z, 'main') : { x: clamp01(act.x), y: clamp01(act.y) };
        for (let i = 0; i < n; i++) {
          const iid = 'c' + (++game.n);
          game.cards[iid] = { cid: null, owner: pid, name: src.name, img: src.img, back: src.back || null, cmd: false, land: false, landBack: false, morph: null, token: true };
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
      case 'mulligan': { // Hand zurück, mischen, 7 neue Karten (London-Mulligan: danach selbst Karten unter die Bibliothek legen)
        z.library = shuffle(z.library.concat(z.hand));
        z.hand = z.library.splice(0, OPENING_HAND);
        z.mulligans = (z.mulligans || 0) + 1;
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
        changed = true;
        break;
      }
      case 'storm': {    // Storm-Zähler (gemeinsam, jeder darf zählen)
        const next = Math.min(Math.max((game.storm || 0) + (act.d > 0 ? 1 : -1), 0), 999);
        if (next === (game.storm || 0)) return null;
        game.storm = next; changed = true;
        break;
      }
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
    if (changed) game.v++;
    return changed;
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
        libTop: pid === viewer && z.peek ? z.library.slice(0, z.peek).map((iid) => pub(game, iid)) : undefined,
        libAll: pid === viewer && z.search ? z.library.map((iid) => pub(game, iid)).sort((a, b) => a.name.localeCompare(b.name)) : undefined,
        hand: pid === viewer ? z.hand.map((iid) => pub(game, iid)) : z.hand.length,
        // Verdeckte Karten: Gegner erfahren nur, dass dort eine verdeckte Karte liegt – Name und Bild werden nicht verschickt
        battlefield: z.battlefield.map((b) => {
          const pos = { x: b.x, y: b.y, tapped: !!b.tapped, area: b.area || 'main' };
          if (b.faceDown && pid !== viewer) return { iid: b.iid, name: 'Verdeckt', img: null, back: null, faceDown: true, fd: b.fd || 'morph', counters: b.counters, ...pos };
          return { ...pub(game, b.iid), flipped: !!b.flipped, faceDown: !!b.faceDown, fd: b.faceDown ? (b.fd || 'morph') : null, counters: b.counters, ...pos };
        }),
        graveyard: z.graveyard.map((iid) => pub(game, iid)),
        exile: z.exile.map((iid) => pub(game, iid)),
        command: z.command.map((iid) => pub(game, iid)),
      };
    }
    // zuletzt allen gezeigte Karten (jeder Browser blendet sie einmal ein)
    const reveal = game.reveal ? { id: game.reveal.id, by: game.reveal.pid, top: game.reveal.top, cards: game.reveal.iids.filter((iid) => game.cards[iid]).map((iid) => pub(game, iid)) } : null;
    return { v: game.v, order: game.order, zones, dmg: game.dmg || {}, reveal,
      turn: game.turn || null, storm: game.storm || 0, pc: game.pc || {}, monarch: game.monarch || null, initiative: game.initiative || null, roll: game.roll || null };
  }

  return { create, viewFor, apply, ZONES };
})();
