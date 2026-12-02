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

  const pub = (game, iid) => { const c = game.cards[iid]; return { iid, name: c.name, img: c.img, back: c.back, cmd: c.cmd }; };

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

  return { create, viewFor, ZONES };
})();
