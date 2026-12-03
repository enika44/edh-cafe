// Scryfall-Anbindung: Kartennamen auflösen, Ergebnisse 7 Tage im Browser zwischenspeichern.
// Abgespeckte Fassung der Datei aus EDH Bakery (deckanalyse/js/scryfall.js): nur was der Spieltisch braucht.
// API-Regeln: /cards/collection und /cards/named höchstens 2 Anfragen pro Sekunde, bis zu 75 Karten pro Sammelanfrage.
window.OG = window.OG || {};

OG.scryfall = (function () {
  const API = 'https://api.scryfall.com';
  const CACHE_KEY = 'og.cardcache.v4';   // v4: mit Stärke/Widerstand und Loyalität (v3: Schlüsselwörter, Artwork-Ausschnitt)
  const TTL = 7 * 24 * 60 * 60 * 1000;   // Kartentexte/Bilder ändern sich kaum (anders als Preise in der Bakery)
  const GAP_MS = 550;

  let cache = loadCache();
  let lastSlot = 0;
  let blockedUntil = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim();
  }

  function loadCache() {
    try { localStorage.removeItem('og.cardcache.v1'); localStorage.removeItem('og.cardcache.v2'); localStorage.removeItem('og.cardcache.v3'); } catch (e) { /* alte Zwischenspeicher mit weniger Feldern */ }
    try {
      const data = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
      const now = Date.now();
      for (const k of Object.keys(data)) if (now - data[k].t > TTL) delete data[k];
      return data;
    } catch (e) { return {}; }
  }
  function saveCache() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); }
    catch (e) { try { localStorage.removeItem(CACHE_KEY); } catch (e2) { /* kein Speicher */ } }
  }

  async function request(url, opts = {}) {
    if (Date.now() < blockedUntil) throw new Error('Scryfall-Abfragelimit erreicht – bitte ca. 30 Sekunden warten und nochmal versuchen.');
    const slot = Math.max(Date.now(), lastSlot + GAP_MS);
    lastSlot = slot;
    if (slot > Date.now()) await sleep(slot - Date.now());
    const headers = { Accept: 'application/json' };
    if (opts.body) headers['Content-Type'] = 'application/json';
    let res;
    try { res = await fetch(url, { ...opts, headers }); }
    catch (e) {
      blockedUntil = Date.now() + 31000;   // 429 kommt im Browser oft als Netzwerkfehler an
      throw new Error('Scryfall ist gerade nicht erreichbar (Internet weg oder zu viele Abfragen). Bitte ca. 30 Sekunden warten.');
    }
    if (res.status === 429) { blockedUntil = Date.now() + 31000; throw new Error('Scryfall-Abfragelimit erreicht – bitte ca. 30 Sekunden warten.'); }
    const data = await res.json().catch(() => null);
    if (!res.ok && res.status !== 404) throw new Error((data && data.details) || ('Scryfall-Fehler ' + res.status));
    return { status: res.status, data };
  }

  const ptOf = (o) => (o && o.power != null && o.toughness != null ? o.power + '/' + o.toughness : null);
  // Nur die Felder, die der Spieltisch braucht
  function slim(c) {
    const faces = c.card_faces || [];
    const img = c.image_uris || (faces[0] && faces[0].image_uris) || {};
    const back = !c.image_uris && faces[1] && faces[1].image_uris ? faces[1].image_uris : null;
    return {
      id: c.id,
      name: c.name,
      set: c.set || null,
      cn: c.collector_number || null,
      layout: c.layout || null,
      manaCost: c.mana_cost != null ? c.mana_cost : faces.map((f) => f.mana_cost).filter(Boolean).join(' // '),
      cmc: c.cmc || 0,
      typeLine: c.type_line || faces.map((f) => f.type_line).join(' // '),
      oracle: c.oracle_text != null ? c.oracle_text : faces.map((f) => f.oracle_text || '').join('\n—\n'),
      colorIdentity: c.color_identity || [],
      keywords: c.keywords || [],
      img: img.normal || null,
      imgSmall: img.small || null,
      imgBack: back ? back.normal : null,
      imgBackSmall: back ? back.small : null,
      art: img.art_crop || null,             // nur das Artwork (für die kleinen Gegnerkarten)
      artBack: back ? back.art_crop || null : null,
      // Stärke/Widerstand und Loyalität (Vorder- und Rückseite) für die Plakette rechts unten auf dem Spielfeld
      pt: ptOf(c) || ptOf(faces[0]), pt2: faces.length > 1 ? ptOf(faces[1]) : null,
      loy: c.loyalty || (faces[0] && faces[0].loyalty) || null, loy2: faces.length > 1 ? faces[1].loyalty || null : null,
    };
  }

  const keysOf = (c) => [c.name, ...(c.card_faces || []).map((f) => f.name)].map(norm);
  const keysOfSlim = (c) => [c.name, ...c.name.split(' // ')].map(norm);
  const frontName = (n) => n.split(/\s+\/\/?\s+/)[0];
  const printKey = (set, cn) => 'p:' + String(set).toLowerCase() + '/' + String(cn).toLowerCase();
  const nameKey = (n) => 'n:' + norm(n);

  async function collection(items, onChunk) {
    const hits = new Map();
    for (let i = 0; i < items.length; i += 75) {
      const chunk = items.slice(i, i + 75);
      const { data } = await request(API + '/cards/collection', { method: 'POST', body: JSON.stringify({ identifiers: chunk.map((it) => it.ident) }) });
      const byKey = new Map();
      for (const c of (data && data.data) || []) {
        const s = slim(c);
        byKey.set(printKey(c.set, c.collector_number), s);
        for (const k of keysOf(c)) byKey.set('n:' + k, s);
      }
      for (const it of chunk) { const s = it.match(byKey); if (s) hits.set(it.id, s); }
      onChunk && onChunk(chunk.length);
    }
    return hits;
  }

  // entries: [{ key, name, set, cn }] aus OG.parseDeckList.
  // Mit Edition + Nummer wird genau diese Druckversion geladen (eigenes Kartenbild!), sonst die Standardversion.
  // Rückgabe: { found: Map(entry.key -> card), notFound: [Kartennamen] }
  async function resolveEntries(entries, onProgress) {
    const found = new Map();
    const now = Date.now();
    const fresh = (k) => { const h = cache[k]; return h && now - h.t < TTL ? h.c : null; };
    const put = (k, c) => { cache[k] = { t: now, c }; };
    let done = 0;
    const report = (n) => { done += n || 0; onProgress && onProgress(Math.min(done, entries.length), entries.length); };

    const wantPrint = [], wantName = [];
    for (const e of entries) {
      if (e.set && e.cn) {
        const c = fresh(printKey(e.set, e.cn));
        if (c) { found.set(e.key, c); report(1); } else wantPrint.push(e);
      } else wantName.push(e);
    }
    const printHits = await collection(wantPrint.map((e) => ({
      id: e.key, ident: { set: e.set, collector_number: e.cn }, match: (m) => m.get(printKey(e.set, e.cn)),
    })), report);
    for (const e of wantPrint) {
      const c = printHits.get(e.key);
      if (c && keysOfSlim(c).some((k) => k === norm(e.name) || k === norm(frontName(e.name)))) {
        found.set(e.key, c); put(printKey(e.set, e.cn), c);
      } else { wantName.push(e); done--; }
    }

    const byName = [];
    for (const e of wantName) {
      const c = fresh(nameKey(e.name));
      if (c) { found.set(e.key, c); report(1); } else byName.push(e);
    }
    const nameHits = await collection(byName.map((e) => ({
      id: e.key, ident: { name: e.name }, match: (m) => m.get('n:' + norm(e.name)) || m.get('n:' + norm(frontName(e.name))),
    })), report);

    const notFound = [];
    for (const e of byName) {
      let c = nameHits.get(e.key);
      if (!c) {   // Tippfehler / andere Schreibweise: unscharfe Suche einzeln
        const { status, data } = await request(API + '/cards/named?fuzzy=' + encodeURIComponent(frontName(e.name)));
        if (status === 200 && data && data.object === 'card') c = slim(data);
      }
      if (c) { found.set(e.key, c); put(nameKey(e.name), c); } else notFound.push(e.name);
    }
    saveCache();
    return { found, notFound };
  }

  // Spielsteine (Tokens) suchen, z. B. „goblin“, „treasure“, „1/1 soldier“. Ein Bild pro Artwork, erste Ergebnisseite.
  async function searchTokens(text) {
    const q = `t:token ${String(text || '').trim()}`;
    const { status, data } = await request(API + '/cards/search?' + new URLSearchParams({ q, include_extras: 'true', unique: 'art', order: 'released', dir: 'desc' }).toString());
    if (status !== 200 || !data || !data.data) return [];
    return data.data.map(slim).filter((c) => c.img).slice(0, 60);
  }

  return { resolveEntries, searchTokens, norm };
})();
