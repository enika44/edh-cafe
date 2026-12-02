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
    const game = { v: 1, cards: {}, zones: {}, order: [] };
    let n = 0;
    const add = (owner, c, cmd) => {
      const iid = 'c' + (++n);
      game.cards[iid] = { cid: c.id, owner, name: c.name || '', img: c.img || null, back: c.back || null, cmd: !!cmd };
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
    return game;
  }

  const pub = (game, iid) => { const c = game.cards[iid]; return { iid, name: c.name, img: c.img, back: c.back, cmd: c.cmd, tax: (game.casts && game.casts[iid]) || 0 }; };

  // ---------------------------------------------------------------------------
  // Aktionen (Etappe 4). Jeder darf nur seine eigenen Karten anfassen.
  //   { a: 'draw', n }                     – n Karten ziehen
  //   { a: 'move', iid, to, x, y, pos }    – Karte in eine Zone legen (pos 'top'|'bottom' für die Bibliothek)
  //   { a: 'pos', iid, x, y }              – Karte auf dem Spielfeld verschieben
  //   { a: 'tap', iid }                    – tappen/enttappen
  //   { a: 'untapAll' }                    – alle eigenen Karten enttappen
  //   { a: 'shuffle' }                     – Bibliothek mischen
  //   { a: 'tax', iid, d }                 – Commander-Steuer von Hand korrigieren (d = +1/−1 Wirkung, je 2 Mana)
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

  // freien Platz für eine neu ausgespielte Karte (Reihen von links nach rechts)
  function freeSpot(z) {
    const n = z.battlefield.length;
    return { x: 0.01 + (n % 10) * 0.095, y: 0.03 + (Math.floor(n / 10) % 3) * 0.32 };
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
        if (act.to === 'battlefield') {
          const spot = act.x == null ? freeSpot(z) : { x: clamp01(act.x), y: clamp01(act.y) };
          z.battlefield.push({ iid: act.iid, x: spot.x, y: spot.y, tapped: old ? old.tapped : false });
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
        b.x = clamp01(act.x); b.y = clamp01(act.y);
        z.battlefield.push(b);   // nach oben legen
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
        hand: pid === viewer ? z.hand.map((iid) => pub(game, iid)) : z.hand.length,
        battlefield: z.battlefield.map((b) => ({ ...pub(game, b.iid), x: b.x, y: b.y, tapped: !!b.tapped })),
        graveyard: z.graveyard.map((iid) => pub(game, iid)),
        exile: z.exile.map((iid) => pub(game, iid)),
        command: z.command.map((iid) => pub(game, iid)),
      };
    }
    return { v: game.v, order: game.order, zones };
  }

  return { create, viewFor, apply, ZONES };
})();
