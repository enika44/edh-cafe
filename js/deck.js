// Decks laden: aus EDH Bakery (gleicher Browser-Speicher, weil beide unter enika44.github.io liegen)
// oder als eingefügte Deckliste. Ergebnis ist ein „fertiges Deck“ mit Kartendaten von Scryfall.
window.OG = window.OG || {};

OG.deck = (function () {
  const BAKERY_KEY = 'da.decks.v1';   // Format aus EDH Bakery: [{ id, name, text, commander, partner, theme, savedAt }]
  const LAST_KEY = 'og.lastdeck.v1';  // zuletzt im Café verwendetes Deck: { name, text, commanders: [Namen] }

  function load(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }

  // Gespeicherte Bakery-Decks (nur lesen – das Café verändert die Bakery-Daten nie)
  function bakeryDecks() {
    const list = load(BAKERY_KEY, []);
    if (!Array.isArray(list)) return [];
    return list.filter((d) => d && typeof d.text === 'string' && d.text.trim())
      .map((d) => ({ id: String(d.id), name: String(d.name || 'Unbenanntes Deck'), text: d.text, commanders: [d.commander, d.partner].filter(Boolean), savedAt: d.savedAt || null }));
  }

  const lastDeck = () => load(LAST_KEY, null);
  function rememberDeck(deck) {
    try { localStorage.setItem(LAST_KEY, JSON.stringify({ name: deck.name, text: deck.text, commanders: deck.commanders.map((c) => c.name) })); } catch (e) { /* egal */ }
  }

  // Land nach der Vorderseite (für die feste Länderreihe auf dem Spielfeld)
  const isLand = (card) => /\bLand\b/.test((card.typeLine || '').split(' // ')[0]);
  const isLandBack = (card) => /\bLand\b/.test((card.typeLine || '').split(' // ')[1] || '');   // Rückseite (z. B. modale doppelseitige Karten)
  // Kartentypen, wie sie im Friedhof zählen (für Tarmogoyf/Delirium): Split-Karten mit beiden Hälften,
  // alle anderen mehrteiligen Karten (doppelseitig, Abenteuer, Flip) nur mit dem ersten Teil (Vorderseite)
  const TYPE_WORDS = { Artifact: 'artifact', Battle: 'battle', Creature: 'creature', Enchantment: 'enchantment', Instant: 'instant', Kindred: 'kindred', Tribal: 'kindred', Land: 'land', Planeswalker: 'planeswalker', Sorcery: 'sorcery' };
  function cardTypes(card) {
    const parts = String(card.typeLine || '').split(' // ');
    const use = card.layout === 'split' ? parts : parts.slice(0, 1);
    const out = new Set();
    use.forEach((p) => p.split(/\s+[—-]\s+/)[0].split(/\s+/).forEach((w) => { if (TYPE_WORDS[w]) out.add(TYPE_WORDS[w]); }));
    return [...out];
  }
  // Verdeckt spielbar als 2/2 (Nutzerwunsch: nur echte Morph-Karten; Megamorph zählt dazu, Disguise ist dasselbe mit Ward 2)
  function morphKind(card) {
    const kw = card.keywords || [];
    if (kw.includes('Morph') || kw.includes('Megamorph')) return 'morph';
    if (kw.includes('Disguise')) return 'disguise';
    return null;
  }

  function canBeCommander(card) {
    const t = (card.typeLine || '').split(' // ')[0];
    return (/Legendary/.test(t) && /(Creature|Background)/.test(t)) || /can be your commander/i.test(card.oracle || '');
  }

  // Commander erkennen: Vorgabe (z. B. aus der Bakery) → Abschnitt „Commander“ → MTGO-Format (letzter Block nach Leerzeile)
  function guessCommanders(rows, blocks, preset) {
    const byName = (n) => rows.find((r) => OG.scryfall.norm(r.card.name) === OG.scryfall.norm(n));
    if (preset && preset.length) {
      const hit = preset.map(byName).filter(Boolean);
      if (hit.length) return hit;
    }
    const sec = rows.filter((r) => r.section === 'commander');
    if (sec.length) return sec.slice(0, 2);
    if (blocks > 1) {
      const last = rows.filter((r) => r.block === blocks - 1);
      if (last.length && last.length <= 2 && last.every((r) => r.qty === 1 && canBeCommander(r.card))) return last;
    }
    return [];   // unklar → Spieler wählt selbst
  }

  // text: Deckliste; opts: { name, commanders: [Namen], onProgress(done, total) }
  // Rückgabe: { name, text, rows: [{ qty, card }], commanders: [card], candidates: [card], total, notFound }
  async function build(text, opts = {}) {
    const parsed = OG.parseDeckList(text);
    if (!parsed.entries.length) throw new Error('In der Liste wurden keine Karten erkannt.');
    const { found, notFound } = await OG.scryfall.resolveEntries(parsed.entries, opts.onProgress);

    // gleiche Druckversion zusammenfassen
    const byId = new Map();
    for (const e of parsed.entries) {
      const card = found.get(e.key);
      if (!card) continue;
      const prev = byId.get(card.id);
      if (prev) { prev.qty += e.qty; if (e.section === 'commander') prev.section = 'commander'; }
      else byId.set(card.id, { qty: e.qty, card, section: e.section, block: e.block });
    }
    const rows = [...byId.values()];
    const commanders = guessCommanders(rows, parsed.blocks, opts.commanders).map((r) => r.card);
    const candidates = rows.filter((r) => canBeCommander(r.card)).map((r) => r.card)
      .sort((a, b) => a.name.localeCompare(b.name));
    const name = (opts.name || '').trim() || (commanders[0] && commanders[0].name) || 'Unbenanntes Deck';
    return {
      name, text,
      rows: rows.map((r) => ({ qty: r.qty, card: r.card })),
      commanders, candidates,
      total: rows.reduce((s, r) => s + r.qty, 0),
      notFound,
    };
  }

  // Was an den Gastgeber geht: alle Karten (Scryfall-ID, Name, Bild-Adressen) + Commander. Die Bilder selbst lädt jeder Browser direkt von Scryfall.
  function forNetwork(deck) {
    const cmdIds = new Set(deck.commanders.map((c) => c.id));
    return {
      name: deck.name.slice(0, 60),
      commanders: deck.commanders.map((c) => ({ id: c.id, name: c.name, img: c.img, imgSmall: c.imgSmall, back: c.imgBack, art: c.art, artBack: c.artBack, pt: c.pt, pt2: c.pt2, loy: c.loy, loy2: c.loy2, types: cardTypes(c) })),
      cards: deck.rows.map((r) => ({ id: r.card.id, qty: cmdIds.has(r.card.id) ? r.qty - 1 : r.qty, name: r.card.name, img: r.card.img, back: r.card.imgBack, art: r.card.art, artBack: r.card.artBack, land: isLand(r.card), landBack: isLandBack(r.card), morph: morphKind(r.card), pt: r.card.pt, pt2: r.card.pt2, loy: r.card.loy, loy2: r.card.loy2, types: cardTypes(r.card) }))
        .filter((r) => r.qty > 0),
      total: deck.total,
    };
  }

  return { bakeryDecks, lastDeck, rememberDeck, build, forNetwork, canBeCommander };
})();
