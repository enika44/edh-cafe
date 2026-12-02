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
    return game;
  }

  const pub = (game, iid) => { const c = game.cards[iid]; return { iid, name: c.name, img: c.img, back: c.back, art: c.art, artBack: c.artBack, cmd: c.cmd, land: !!c.land, landBack: !!c.landBack, morph: c.morph || null, tax: (game.casts && game.casts[iid]) || 0 }; };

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
        if (act.to === 'battlefield') {
          const faceDown = act.faceDown === true && !!game.cards[act.iid].morph;   // verdeckt nur Morph/Megamorph/Disguise
          const area = AREAS.includes(act.area) ? act.area : (game.cards[act.iid].land && !faceDown ? 'land' : 'main');
          const spot = act.x == null ? freeSpot(z, area) : { x: clamp01(act.x), y: area === 'land' ? 0 : clamp01(act.y) };
          z.battlefield.push({ iid: act.iid, x: spot.x, y: spot.y, tapped: old ? old.tapped : false, faceDown, fd: faceDown ? game.cards[act.iid].morph : null,
            flipped: act.flipped === undefined ? !!(old && old.flipped) : act.flipped === true && !!game.cards[act.iid].back, area });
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
        // Verdeckte Karten: Gegner erfahren nur, dass dort eine verdeckte Karte liegt – Name und Bild werden nicht verschickt
        battlefield: z.battlefield.map((b) => {
          const pos = { x: b.x, y: b.y, tapped: !!b.tapped, area: b.area || 'main' };
          if (b.faceDown && pid !== viewer) return { iid: b.iid, name: 'Verdeckt', img: null, back: null, faceDown: true, fd: b.fd || 'morph', ...pos };
          return { ...pub(game, b.iid), flipped: !!b.flipped, faceDown: !!b.faceDown, fd: b.faceDown ? (b.fd || 'morph') : null, ...pos };
        }),
        graveyard: z.graveyard.map((iid) => pub(game, iid)),
        exile: z.exile.map((iid) => pub(game, iid)),
        command: z.command.map((iid) => pub(game, iid)),
      };
    }
    return { v: game.v, order: game.order, zones };
  }

  return { create, viewFor, apply, ZONES };
})();
