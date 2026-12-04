// Spieltisch-Ansicht und Bedienung mit der Maus.
// Oben die Gegner (kleiner), unten das eigene Feld groß, ganz unten die eigene Hand.
// Positionen auf dem Spielfeld sind Anteile (0..1) der Feldgröße, damit dasselbe Feld groß und klein gleich aussieht.
//
// Bedienung (nur eigene Karten):
//   Ziehen & Ablegen  – Karte auf Spielfeld, Hand, Bibliothek, Friedhof, Exil oder Commander-Zone ziehen
//                       (Spielfeld mit Rasterfang; Alt gedrückt = frei ablegen)
//   Klick             – Karte auf dem Spielfeld tappen/enttappen; Klick auf die Bibliothek = 1 Karte ziehen
//   Doppelklick       – Handkarte ausspielen (nächster freier Rasterplatz)
//   Rechtsklick       – Menü mit allen Möglichkeiten
//   Klick auf Friedhof/Exil (auch bei Gegnern) – alle Karten darin ansehen
window.OG = window.OG || {};

OG.table = (function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Rasterfang auf dem eigenen Spielfeld (Pixel): Kartenbreite 86 + Abstand, senkrecht halbe Kartenhöhe zum versetzten Stapeln
  // Raster (Nutzerwunsch): halbe Kartenbreite waagerecht, halbe Kartenhöhe senkrecht → Karten lassen sich seitlich und
  // in der Höhe halb überlappen. SLOT_W = ein ganzer Kartenplatz (für „nächster freier Platz“), CARD_W/H = Kartengröße.
  const GRID_W = 48, GRID_H = 60, GRID_PAD = 6, SLOT_W = 96, CARD_W = 86, CARD_H = 120;
  // Arten verdeckter 2/2-Kreaturen (Spielstein-Beschriftung)
  // img: offizielle Erinnerungskarten von Scryfall (Nutzerwunsch); Disguise und Cloak teilen sich „A Mysterious Creature“.
  // Lädt ein Bild nicht, bleibt der eigene Spielstein darunter sichtbar.
  const FD_KIND = {
    morph: { label: 'Morph', icon: 'drama', img: 'https://cards.scryfall.io/normal/front/5/4/5430da88-b72e-4d64-bd3c-b21062cac1c2.jpg' },        // tmkc/30
    disguise: { label: 'Disguise', icon: 'venetian-mask', ward: true, img: 'https://cards.scryfall.io/normal/front/2/4/241b3b6d-a25f-4a43-b5d6-1d1079e7e498.jpg' }, // tmkm/21
    manifest: { label: 'Manifest', icon: 'eye-off', img: 'https://cards.scryfall.io/normal/front/0/1/01104ab1-84e1-4c78-853d-637c6554bdf9.jpg' },  // tdsk/18
    cloak: { label: 'Cloak', icon: 'venetian-mask', ward: true, img: 'https://cards.scryfall.io/normal/front/2/4/241b3b6d-a25f-4a43-b5d6-1d1079e7e498.jpg' },    // tmkm/21
  };
  const MANA = [['W', 'Weiß'], ['U', 'Blau'], ['B', 'Schwarz'], ['R', 'Rot'], ['G', 'Grün'], ['C', 'Farblos']];
  // Mana-Symbole von Scryfall (Nutzerwunsch); lädt eines nicht, steht der Buchstabe da
  const manaSym = (c) => `<img class="mana-sym" src="https://svgs.scryfall.io/card-symbols/${c}.svg" alt="${c}" draggable="false" onerror="this.replaceWith(document.createTextNode('${c}'))">`;
  const LAND_X0 = GRID_PAD; // Länderreihe beginnt ganz links wie das Spielfeld darüber (seit 2026-12-04 keine Beschriftung mehr, nur Wasserzeichen) – beide Raster liegen genau übereinander
  const ZONE_NAME = { hand: 'Hand', library: 'Bibliothek', battlefield: 'Spielfeld', graveyard: 'Friedhof', exile: 'Exil', command: 'Commander-Zone' };

  let st = { view: null, players: [], meId: null, act: () => {}, openPile: null };

  // Eigene Kartenrückseite (bewusst nicht die echte Magic-Rückseite)
  const back = () => `<div class="card back">${OG.icon('coffee')}</div>`;

  // zone: nur bei eigenen Karten gesetzt → macht sie bedienbar
  // art: true = „Kartenkopf“ (oberer Teil der Karte: Rahmen, Name, Artwork) für die Gegneransicht – spart Platz;
  // die Vorschau beim Darüberfahren zeigt trotzdem die ganze Karte
  function card(c, zone, art) {
    if (!c) return '';
    if (art && !c.faceDown) {
      const full = c.flipped && c.back ? { img: c.back, back: c.img } : { img: c.img, back: c.back };
      const tax = c.cmd && c.tax ? `<span class="tax">+${c.tax * 2}</span>` : '';
      return `<div class="card art" data-iid="${esc(c.iid)}" data-img="${esc(full.img || '')}" data-back="${esc(full.back || '')}" title="${esc(c.name)}">${full.img ? `<img src="${esc(full.img)}" alt="${esc(c.name)}" loading="lazy" draggable="false">` : `<span class="card-name">${esc(c.name)}</span>`}${tax}${ctrs(c, false)}${statBadge(c, false)}</div>`;
    }
    if (art && c.faceDown) return card(c, zone).replace('class="card morph-token', 'class="card art morph-token');
    if (c.faceDown) {
      // Morph-Spielstein (eigenes Design): verdeckte 2/2-Kreatur. Alle sehen den Spielstein;
      // nur der Besitzer bekommt die echte Karte als Vorschau beim Darüberfahren.
      const k = FD_KIND[c.fd || c.morph] || FD_KIND.morph;
      const peek = c.img ? ` data-img="${esc(c.img)}" data-back=""` : '';
      const title = c.img ? `${esc(c.name)} – verdeckt als ${k.label} (2/2)` : `${k.label}: verdeckte 2/2-Kreatur${k.ward ? ' mit Ward 2' : ''}`;
      return `<div class="card morph-token${zone ? ' own' : ''}" data-iid="${esc(c.iid)}"${zone ? ` data-zone="${zone}"` : ''}${peek} title="${title}">
        <span class="mt-name">${k.label}</span>
        <span class="mt-icon">${OG.icon(k.icon)}</span>
        ${k.ward ? '<span class="mt-ward">Ward 2</span>' : ''}
        ${k.img ? `<img class="mt-img" src="${esc(k.img)}" alt="${k.label}" loading="lazy" draggable="false" onerror="this.remove()">${k.ward ? `<span class="mt-tag">${k.label}</span>` : ''}` : ''}
        ${c.area ? statBadge(c, zone === 'battlefield') : '<span class="mt-pt">2/2</span>'}
        ${ctrs(c, zone === 'battlefield')}
      </div>`;
    }
    if (c.flipped && c.back) c = { ...c, img: c.back, back: c.img };   // Rückseite oben (doppelseitige Karten)
    const img = c.img ?`<img src="${esc(c.img)}" alt="${esc(c.name)}" loading="lazy" draggable="false">` : `<span class="card-name">${esc(c.name)}</span>`;
    const tax = c.cmd && c.tax ? `<span class="tax" title="Commander-Steuer: so oft aus der Commander-Zone gewirkt">+${c.tax * 2}</span>` : '';
    return `<div class="card${zone ? ' own' : ''}" data-iid="${esc(c.iid)}"${zone ? ` data-zone="${zone}"` : ''} data-img="${esc(c.img || '')}" data-back="${esc(c.back || '')}" title="${esc(c.name)}">${img}${tax}${ctrs(c, zone === 'battlefield')}${statBadge(c, zone === 'battlefield')}</div>`;
  }

  // Stärke/Widerstand bzw. Loyalität rechts unten (Nutzerwunsch, auf allen Spielfeldern gut lesbar).
  // +1/+1- und −1/−1-Marken werden eingerechnet (grün = höher, rot = niedriger als aufgedruckt).
  // Loyalität: eigene Planeswalker per Klick +1 / Rechtsklick −1 (Aktion „loy“). Nur für Karten auf dem Spielfeld.
  function statBadge(c, own) {
    if (!c || !c.area) return '';
    const fd = !!c.faceDown;
    const back = c.flipped && !fd;
    const loy = fd ? null : back ? c.loy2 : c.loy;
    if (loy != null) {
      const base = parseInt(loy, 10);
      const now = c.loyNow != null ? c.loyNow : (base >= 0 ? base : 0);
      const cls = c.loyNow != null && base >= 0 ? (now > base ? ' up' : now < base ? ' down' : '') : '';
      return `<span class="stat loy${own ? ' own' : ''}${cls}" data-loy title="Loyalität ${now} (aufgedruckt ${esc(loy)})${own ? ' – Klick +1, Rechtsklick −1' : ''}">${now}</span>`;
    }
    const pt = fd ? '2/2' : back ? c.pt2 : c.pt;
    if (!pt) return '';
    const ctr = c.counters || {};
    const d = (ctr['+1/+1'] || 0) - (ctr['-1/-1'] || 0);
    const [p, t] = pt.split('/');
    const mod = (v) => (d && /^-?\d+$/.test(v) ? String(Number(v) + d) : v);   // „*“ usw. bleibt, wie es ist
    return `<span class="stat pt${d > 0 ? ' up' : d < 0 ? ' down' : ''}" title="Stärke/Widerstand${d ? ` (aufgedruckt ${esc(pt)}, mit Marken)` : ''}">${esc(mod(p))}/${esc(mod(t))}</span>`;
  }

  // Marken auf einer Karte als kleine Plaketten; eigene: Klick = +1, Rechtsklick = −1
  function ctrs(c, own) {
    const list = Object.entries(c.counters || {}).filter(([, n]) => n > 0);
    if (!list.length) return '';
    const label = (k, n) => (k === '+1/+1' ? `+${n}/+${n}` : k === '-1/-1' ? `−${n}/−${n}` : `${esc(k)} ${n}`);
    return `<span class="ctrs">${list.map(([k, n]) => `<span class="ctr${own ? ' own' : ''}${k === '+1/+1' ? ' plus' : k === '-1/-1' ? ' minus' : ''}" data-ctr="${esc(k)}" title="${esc(k)}-Marken: ${n}${own ? ' – Klick +1, Rechtsklick −1' : ''}">${label(k, n)}</span>`).join('')}</span>`;
  }

  function slots(list, own, area) {
    if (!own) {
      // Gegnerfeld: Karten der Reihe nach nebeneinander (Reihenfolge wie beim Besitzer: oben links → unten rechts),
      // Größe passt fitMini() nach dem Zeichnen an, damit sich nichts überlappt
      const sorted = list.slice().sort((a, b) => (area === 'land' ? 0 : Math.round(a.y * 10) - Math.round(b.y * 10)) || a.x - b.x);
      // Gleiche Karten (gleiches Bild, gleich getappt/umgedreht/verdeckt, ohne Marken) als eine Karte mit „×n“ (Nutzerwunsch, spart Platz)
      const groups = [], byKey = new Map();
      sorted.forEach((c) => {
        const hasCtr = c.counters && Object.values(c.counters).some((n) => n);
        const key = hasCtr ? null : [c.name, c.img, !!c.flipped, !!c.tapped, c.faceDown ? (c.fd || 'fd') : '', !!c.token, c.loyNow].join('|');
        const g = key && byKey.get(key);
        if (g) g.push(c); else { const ng = [c]; groups.push(ng); if (key) byKey.set(key, ng); }
      });
      // Getappt (Nutzerwunsch): aufrecht lassen, abdunkeln + Symbol – quer gedrehte halbe Karten sahen komisch aus
      return groups.map((g) => {
        const c = g[0];
        const n = g.length > 1 ? `<span class="stack-n" title="${g.length} gleiche Karten">×${g.length}</span>` : '';
        const tap = c.tapped ? `<span class="tap-mark" title="getappt">${OG.icon('rotate-cw')}</span>` : '';
        return `<div class="bf-slot flow${c.tapped ? ' tapped' : ''}${g.length > 1 ? ' stacked' : ''}" data-iids="${esc(g.map((x) => x.iid).join(' '))}">${card(c, null, true)}${tap}${n}</div>`;
      }).join('');
    }
    return list.map((c) => {
      const x = Math.min(Math.max(Number(c.x) || 0, 0), 1), y = Math.min(Math.max(Number(c.y) || 0, 0), 1);
      const top = area === 'land' ? 'top:50%' : `top:${(y * 100).toFixed(2)}%`;   // Länder senkrecht mittig in ihrer Reihe
      return `<div class="bf-slot${c.tapped ? ' tapped' : ''}" style="left:${(x * 100).toFixed(2)}%;${top}">${card(c, 'battlefield')}</div>`;
    }).join('');
  }

  // ---------------------------------------------------------------------------
  // Ansicht (Nutzerwunsch): Gegner oben oder seitlich (Ultrawide), Fokus auf den Gegner am Zug.
  // Gilt nur im eigenen Browser (og.view.v1); beim ersten Mal automatisch nach Bildschirmform.
  // ---------------------------------------------------------------------------
  const VIEW_KEY = 'og.view.v1';
  function viewPrefs() {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(VIEW_KEY) || 'null'); } catch (e) { /* egal */ }
    if (!v) v = { layout: window.innerWidth / window.innerHeight > 2.1 ? 'side' : 'top', focus: true, auto: true };
    return v;
  }
  function setViewPrefs(v) {
    try { localStorage.setItem(VIEW_KEY, JSON.stringify({ layout: v.layout, focus: v.focus })); } catch (e) { /* egal */ }
    applyViewClass();
    if (st.view) render(document.getElementById('table'), st.view, st.players, st.meId);
  }
  function applyViewClass() {
    const v = viewPrefs();
    document.body.classList.toggle('view-side', v.layout === 'side');
  }
  function viewMenu(x, y) {
    const v = viewPrefs();
    const mark = (on) => (on ? 'circle-check-big' : 'circle-x');
    openMenu(x, y, [
      { label: 'Gegner oben', icon: v.layout === 'top' ? 'circle-check-big' : 'panel-top', run: () => setViewPrefs({ ...v, layout: 'top' }) },
      { label: 'Gegner seitlich (breite Bildschirme)', icon: v.layout === 'side' ? 'circle-check-big' : 'panel-right', run: () => setViewPrefs({ ...v, layout: 'side' }) },
      '-',
      { label: `Gegner am Zug vergrößern: ${v.focus ? 'an' : 'aus'}`, icon: mark(v.focus), run: () => setViewPrefs({ ...v, focus: !v.focus }) },
    ]);
  }

  // Getappte Karten sind quer breiter als ihr Platz (ragen links und rechts je ca. 17 px hinaus).
  // Liegen sie ganz am Rand, würde der Rahmen sie abschneiden → nur zur Anzeige nach innen schieben (Nutzerhinweis 2026-12-04).
  function fitTapped(root) {
    root.querySelectorAll('.bf-big .bf-slot').forEach((s) => {
      s.style.translate = '';
      if (!s.classList.contains('tapped')) return;
      const over = (s.offsetHeight - s.offsetWidth) / 2, W = s.parentElement.clientWidth, L = s.offsetLeft;
      if (over <= 0) return;
      const dx = Math.max(0, over - L) - Math.max(0, L + s.offsetWidth + over - W);
      if (dx) s.style.translate = `${Math.round(dx)}px 0`;
    });
  }

  // Linke Zählerleiste: Inhalt gleichmäßig verkleinern, bis er in die verfügbare Höhe passt – nie scrollen (Nutzerwunsch)
  function fitStrip(root) {
    const strip = root.querySelector('.me-strip'), inner = strip && strip.querySelector('.strip-inner');
    if (!inner) return;
    inner.style.zoom = 1;
    const cs = getComputedStyle(strip);
    const avail = strip.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const need = inner.scrollHeight;
    inner.style.zoom = need > avail && avail > 0 ? Math.max(avail / need, 0.4).toFixed(3) : 1;
  }

  // Gegnerfelder: Kartenkopf-Größe je Bereich so wählen, dass alle Karten ohne Überlappung passen
  // (oben mehrere Reihen, Länder eine Reihe). Unter MINI_MIN px wird nicht weiter verkleinert, dann überlappen sie.
  // In der Ansicht „seitlich“ ist viel mehr Platz, dort dürfen die Kartenköpfe größer werden.
  const MINI_MAX = 80, MINI_MAX_SIDE = 130, MINI_MIN = 30, MINI_GAP = 3, HEAD_RATIO = 380 / 488;   // Kartenkopf = obere 380 von 680 px der Karte
  function fitMini(root) {
    root.querySelectorAll('.bf-small .bf-zone').forEach((zone) => {
      const n = zone.querySelectorAll('.bf-slot').length;
      const W = zone.clientWidth - MINI_GAP * 2, H = zone.clientHeight - MINI_GAP * 2;
      const oneRow = zone.classList.contains('bf-lands');
      let w = document.body.classList.contains('view-side') ? MINI_MAX_SIDE : MINI_MAX;
      for (; w > MINI_MIN; w--) {
        const cols = Math.floor((W + MINI_GAP) / (w + MINI_GAP));
        const rows = oneRow ? 1 : Math.max(Math.floor((H + MINI_GAP) / (w * HEAD_RATIO + MINI_GAP)), 1);
        if (cols * rows >= n) break;
      }
      if (oneRow) w = Math.min(w, Math.floor(H / HEAD_RATIO));   // Länderreihe: Höhe begrenzt die Größe
      zone.style.setProperty('--mini-cw', w + 'px');
      // passen trotz Mindestgröße nicht alle hin: in der Reihe zusammenschieben statt umbrechen
      const cols = Math.floor((W + MINI_GAP) / (w + MINI_GAP));
      const rows = oneRow ? 1 : Math.max(Math.floor((H + MINI_GAP) / (w * HEAD_RATIO + MINI_GAP)), 1);
      const crowded = n > cols * rows;
      zone.classList.toggle('crowded', crowded);
      if (crowded) {
        const per = Math.ceil(n / rows);   // Karten pro Reihe
        zone.style.setProperty('--mini-shift', (Math.floor((W - per * w) / Math.max(per - 1, 1)) - MINI_GAP) + 'px');
      }
    });
  }

  // Spielfeld in zwei Bereiche: oben alles außer Ländern, unten die feste Länderreihe (je eigenes Koordinatensystem)
  function battlefield(list, own) {
    const lands = list.filter((c) => c.area === 'land'), main = list.filter((c) => c.area !== 'land');
    const drop = (area) => own ? ` data-drop="battlefield" data-area="${area}"` : '';
    return `<div class="bf-zone bf-main"${drop('main')}>${slots(main, own, 'main')}${own && !list.length ? '<div class="bf-empty muted">Dein Spielfeld – Karten hierher ziehen</div>' : ''}</div>
      <div class="bf-zone bf-lands"${drop('land')}>${own ? `<span class="bf-lands-mark" title="Länder">${OG.icon('mountain')}</span>` : ''}${slots(lands, own, 'land')}</div>`;
  }

  // Stapel (Friedhof/Exil): oberste Karte sichtbar + Anzahl; Klick öffnet die Liste
  function pile(pid, zone, list, icon, own) {
    const top = list.length ? list[list.length - 1] : null;
    return `<div class="pile" data-drop="${own ? zone : ''}" data-pile="${pid}:${zone}" title="${ZONE_NAME[zone]}: ${list.length} – anklicken zum Ansehen">
      <div class="pile-card">${top ? card(top, own ? zone : null) : '<div class="card empty"></div>'}</div>
      <div class="pile-label">${OG.icon(icon)} <b>${list.length}</b>${zone === 'graveyard' ? graveTypeChip(list) : ''}</div>
    </div>`;
  }

  // Gegneransicht (Nutzerwunsch): links eine schmale Info-Spalte (Name, Leben, Anzahlen, Plaketten, Commander),
  // rechts das Spielfeld über die ganze Höhe – keine Kopfzeile mehr, damit oben und links kein Platz verloren geht
  function opponent(pid, p, z) {
    const hand = typeof z.hand === 'number' ? z.hand : z.hand.length;
    const active = st.view.turn && st.view.turn.pid === pid;
    const chips = [
      z.looking ? `<span class="opp-looking" title="${z.looking === 'search' ? 'durchsucht gerade die Bibliothek' : `schaut gerade die obersten ${z.peekN} Karten an`}">${OG.icon(z.looking === 'search' ? 'search' : 'eye')}${z.looking === 'search' ? '' : ' ' + z.peekN}</span>` : '',
      z.mulligans && z.kept !== false ? `<span class="opp-mull" title="Anzahl Mulligans">Mull. ${z.mulligans}</span>` : '',   // während der Entscheidung steht es im Spielfeld
      statusChips(pid), manaChips(pid),
      p.poison ? `<span class="opp-poison" title="Giftmarken">${OG.icon('skull')} ${p.poison}</span>` : '',
    ].join('');
    // Commander nicht als eigene Karte (Nutzerwunsch, kompakter): Maus auf den Namen zeigt ihn groß in der Vorschau.
    // Partner: zwei Bilder nebeneinander; doppelseitiger Commander: beide Seiten.
    const cmds = (p.deck && p.deck.commanders) || [];
    const pv = cmds.length > 1 ? { img: cmds[0].img, back: cmds[1].img } : cmds.length ? { img: cmds[0].img, back: cmds[0].back } : {};
    const inZone = z.command.map((c) => c.name);
    const taxed = z.command.filter((c) => c.tax);
    const cmdTitle = cmds.length ? `Commander: ${cmds.map((c) => c.name).join(' + ')}${inZone.length ? ` – in der Commander-Zone: ${inZone.join(', ')}` : ''}` : '';
    const tax = taxed.map((c) => `<span class="opp-tax" title="Commander-Steuer für ${esc(c.name)}">+${c.tax * 2}</span>`).join('');
    return `<div class="opp${p.online ? '' : ' offline'}${active ? ' active' : ''}" data-target-pid="${esc(pid)}">
      <div class="opp-head">
        <span class="opp-name"${pv.img ? ` data-img="${esc(pv.img)}" data-back="${esc(pv.back || '')}"` : ''} data-cmd="${esc(z.command.map((c) => c.iid).join(' '))}" title="${esc(p.name)}${cmdTitle ? ' · ' + esc(cmdTitle) : ''}">${esc(p.name)}</span>
        <span class="opp-life" title="Lebenspunkte">${OG.icon('heart')} ${p.life}</span>${cmdDamageChips(pid, z)}
        <span class="opp-counts">
          <span title="Handkarten">${OG.icon('hand')} ${hand}</span>
          <span title="Bibliothek">${OG.icon('layers')} ${z.library}</span>
          <button class="link" data-pile="${pid}:graveyard" title="Friedhof ansehen">${OG.icon('tombstone')} ${z.graveyard.length}</button>${graveTypeChip(z.graveyard)}
          <button class="link" data-pile="${pid}:exile" title="Exil ansehen">${OG.icon('ban')} ${z.exile.length}</button>
        </span>
        ${tax}${chips}
      </div>
      <div class="bf bf-small">${battlefield(z.battlefield, false)}${z.kept === false ? `<div class="opp-deciding">${OG.icon('hand')} wählt Starthand …${z.mulligans ? ` <span>(Mulligan ${z.mulligans})</span>` : ''}</div>` : ''}</div>
      ${p.online ? '' : `<div class="opp-gone">${OG.icon('wifi-off')} getrennt<span>Platz bleibt reserviert – mit demselben Namen wieder beitreten</span></div>`}
    </div>`;
  }
  // ---------------------------------------------------------------------------
  // Starthand / Mulligan (Nutzerwunsch Regeln): London-Mulligan, erster im Mehrspieler frei, nur bis „Behalten“
  // ---------------------------------------------------------------------------
  // Eigenes Fenster über dem Tisch mit der Starthand groß (Nutzerwunsch 2026-12-04); bis „Behalten“ ist der Tisch gesperrt
  function syncMulligan(z) {
    if (!z || z.kept !== false) { dropModal('mull-start'); return; }
    const n = z.mulligans || 0, need = z.mulliganBottom || 0;
    const info = n === 0 ? 'Noch kein Mulligan. Der erste ist frei.'
      : `${n} Mulligan${n > 1 ? 's' : ''} genommen${n === 1 ? ' (frei)' : ''}. ` + (need ? `Beim Behalten legst du ${need} Karte${need > 1 ? 'n' : ''} unter die Bibliothek.` : 'Beim Behalten musst du nichts unterlegen.');
    const nextNeed = n;   // nach einem weiteren Mulligan wären es (n+1) − 1 = n Karten
    const html = `<div class="pile-dialog mull-dialog">
      <div class="mull-title">${OG.icon('hand')} Deine Starthand</div>
      <div class="muted small">${info}</div>
      <div class="mull-cards">${z.hand.map((c) => card(c)).join('')}</div>
      <div class="mull-actions">
        <button class="primary" data-mull="keep">${OG.icon('circle-check-big')} Behalten</button>
        <button data-mull="again" title="Hand zurückmischen und 7 neue Karten ziehen${nextNeed ? ` – danach ${nextNeed} Karte${nextNeed > 1 ? 'n' : ''} unterlegen` : ' (frei)'}">${OG.icon('refresh')} Mulligan${n === 0 ? ' (frei)' : ''}</button>
      </div>
    </div>`;
    const m = modal('mull-start');
    if (m.dataset.html !== html) { m.innerHTML = html; m.dataset.html = html; }   // nur neu zeichnen, wenn sich etwas geändert hat (Bilder flackern sonst)
  }

  // Karten zum Unterlegen auswählen (Reihenfolge = Reihenfolge unter der Bibliothek)
  function chooseBottom(z, need) {
    let picked = [];
    const m = modal('mull-modal');
    const draw = () => {
      m.innerHTML = `<div class="pile-dialog lib-dialog">
        <div class="pile-dialog-head"><h2>${OG.icon('hand')} ${need} Karte${need > 1 ? 'n' : ''} unter die Bibliothek legen</h2></div>
        <div class="muted small">Karten anklicken (nochmal klicken = abwählen). Die zuerst gewählte kommt zuunterst. Nur du siehst diese Karten.</div>
        <div class="pile-cards">${z.hand.map((c) => `<div class="pick-wrap${picked.includes(c.iid) ? ' picked' : ''}" data-pick="${esc(c.iid)}">${card(c)}${picked.includes(c.iid) ? `<span class="pick-n">${picked.indexOf(c.iid) + 1}</span>` : ''}</div>`).join('')}</div>
        <div class="lib-foot"><button data-pick-cancel>Zurück</button><button class="primary" data-pick-ok ${picked.length === need ? '' : 'disabled'}>Unter die Bibliothek (${picked.length}/${need})</button></div>
      </div>`;
    };
    draw();
    m.onclick = (e) => {
      const p = e.target.closest('[data-pick]');
      if (p) {
        const iid = p.dataset.pick;
        picked = picked.includes(iid) ? picked.filter((x) => x !== iid) : (picked.length < need ? [...picked, iid] : picked);
        draw();
        return;
      }
      if (e.target.closest('[data-pick-cancel]')) { m.remove(); return; }
      if (e.target.closest('[data-pick-ok]') && picked.length === need) { st.act({ a: 'keep', bottom: picked }); m.remove(); }
    };
  }

  function initMulligan() {
    document.addEventListener('click', (e) => {
      const b = e.target.closest('#mull-start [data-mull]');
      if (!b) return;
      const z = st.view && st.view.zones[st.meId];
      if (!z || z.kept !== false) return;
      if (b.dataset.mull === 'again') { st.act({ a: 'mulligan' }); return; }
      const need = z.mulliganBottom || 0;
      if (!need) st.act({ a: 'keep', bottom: [] }); else chooseBottom(z, need);
    });
  }

  // kleines Zählerfeld in der linken Spalte: Klick +1, Rechtsklick −1 (Nutzerwunsch, spart Knöpfe)
  // Kartentypen im Friedhof (Nutzerwunsch, z. B. Delirium) und in allen Friedhöfen zusammen (Tarmogoyf)
  const TYPE_DE = { artifact: 'Artefakt', battle: 'Kampf', creature: 'Kreatur', enchantment: 'Verzauberung', instant: 'Spontanzauber', kindred: 'Kindred', land: 'Land', planeswalker: 'Planeswalker', sorcery: 'Hexerei' };
  const graveTypes = (lists) => { const s = new Set(); lists.forEach((l) => (l || []).forEach((c) => (c.types || []).forEach((t) => s.add(t)))); return [...s].sort((a, b) => (TYPE_DE[a] || a).localeCompare(TYPE_DE[b] || b, 'de')); };
  const typeList = (types) => (types.length ? types.map((t) => TYPE_DE[t] || t).join(', ') : 'keine');
  function graveTypeChip(list) {
    if (!list || !list.length) return '';
    const t = graveTypes([list]);
    return `<span class="grave-types" title="Verschiedene Kartentypen in diesem Friedhof: ${t.length} (${typeList(t)})">${OG.icon('fingerprint-pattern')}${t.length}</span>`;
  }

  function cntChip(kind, icon, label, n, title) {
    return `<button class="cnt-chip${n ? ' some' : ''}" data-cnt="${kind}" title="${title} – Klick +1, Rechtsklick −1">${OG.icon(icon)}<span>${label}</span><b>${n}</b></button>`;
  }

  // ---------------------------------------------------------------------------
  // Ziel-Pfeile (Nutzerwunsch): Zielen starten → Ziel anklicken (Karte auf einem Spielfeld oder Spieler)
  // ---------------------------------------------------------------------------
  const ARROW_COLORS = ['#a885f0', '#f2b45a', '#6fcf97', '#7ab8f5'];
  let aim = null;   // { from: {iid}|{}, label }

  function startAim(from, label) {
    aim = { from, label: label || '' };
    document.body.classList.add('aiming');
    closeMenu();
    showToast(`${OG.icon('crosshair')} <span>Ziel anklicken: eine Karte auf einem Spielfeld oder einen Spieler · <b>Esc</b> bricht ab</span>`);
  }
  function stopAim() {
    aim = null;
    document.body.classList.remove('aiming');
    const t = document.getElementById('table-toast'); if (t) t.hidden = true;
  }

  // Mittelpunkt eines Pfeil-Endes auf dem Bildschirm (Karte oder Spielerbereich); null = gerade nicht sichtbar
  function anchor(end, viewerSide) {
    let el = null;
    if (end.iid) el = document.querySelector(`#table .bf .card[data-iid="${CSS.escape(end.iid)}"], #table .me-cmd .card[data-iid="${CSS.escape(end.iid)}"]`) || document.querySelector(`#table .bf-slot[data-iids~="${CSS.escape(end.iid)}"] .card`)   // gestapelte Gegnerkarte
        || document.querySelector(`#table .opp-name[data-cmd~="${CSS.escape(end.iid)}"]`);   // Gegner-Commander in der Commander-Zone: auf den Namen zeigen
    else if (end.pid) el = document.querySelector(`#table [data-target-pid="${CSS.escape(end.pid)}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width) return null;
    // Spieler: Pfeil auf die Kopfzeile bzw. das Leben zeigen, nicht auf die Mitte des ganzen Bereichs
    if (end.pid) {
      const head = el.querySelector('.opp-life, .life-big');
      if (head) { const h = head.getBoundingClientRect(); return { x: h.left + h.width / 2, y: h.top + h.height / 2 }; }
    }
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  function drawArrows() {
    let svg = document.getElementById('arrow-layer');
    const arrows = (st.view && st.view.arrows) || [];
    if (!arrows.length || !document.body.classList.contains('in-game')) { if (svg) svg.remove(); return; }
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'arrow-layer';
      document.body.appendChild(svg);
    }
    const order = st.view.order || [];
    let defs = '<defs>';
    ARROW_COLORS.forEach((c, i) => { defs += `<marker id="ah${i}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${c}"/></marker>`; });
    defs += '</defs>';
    const parts = arrows.map((a) => {
      const p1 = anchor(a.from), p2 = anchor(a.to);
      if (!p1 || !p2) return '';
      const ci = Math.max(order.indexOf(a.by), 0) % ARROW_COLORS.length, col = ARROW_COLORS[ci];
      // leicht gebogen, damit sich Pfeile zwischen denselben Punkten nicht verdecken
      const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2, dx = p2.x - p1.x, dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy) || 1, bend = Math.min(60, len / 4);
      const cx = mx - (dy / len) * bend, cy = my + (dx / len) * bend;
      const label = a.label ? `<text x="${cx}" y="${cy - 6}" text-anchor="middle" class="arrow-label" fill="${col}">${esc(a.label)}</text>` : '';
      return `<path d="M${p1.x},${p1.y} Q${cx},${cy} ${p2.x},${p2.y}" stroke="${col}" marker-end="url(#ah${ci})" class="arrow-path"/>
        <circle cx="${p1.x}" cy="${p1.y}" r="5" fill="${col}"/>${label}`;
    }).join('');
    svg.innerHTML = defs + parts;
  }

  function initAim() {
    // Klick während des Zielens: Ziel übernehmen (vor allen anderen Klick-Wirkungen)
    document.addEventListener('pointerdown', (e) => {
      if (!aim || e.button !== 0) return;
      const card = e.target.closest('#table .bf .card[data-iid]');
      const player = !card && e.target.closest('#table [data-target-pid]');
      if (!card && !player) return;
      e.preventDefault(); e.stopPropagation();
      const to = card ? { iid: card.dataset.iid } : { pid: player.dataset.targetPid };
      st.act({ a: 'arrow', from: aim.from, to, label: aim.label });
      stopAim();
      swallowClick = true;   // der folgende Klick soll nichts anderes auslösen (z. B. Commander-Schaden im Gegnerkopf)
    }, true);
    let swallowClick = false;
    document.addEventListener('click', (e) => {
      if (swallowClick) { swallowClick = false; e.stopPropagation(); return; }
      if (e.target.closest('#table [data-ui="aim"]')) { startAim({}); e.stopPropagation(); return; }
      if (aim) e.stopPropagation();   // während des Zielens lösen andere Klicks nichts aus
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && aim) stopAim(); });
    window.addEventListener('resize', drawArrows);
  }

  // Mana-Pool eines Gegners (nur wenn etwas drin ist)
  function manaChips(pid) {
    const pool = ((st.view && st.view.mana) || {})[pid] || {};
    const list = MANA.filter(([c]) => pool[c]);
    if (!list.length) return '';
    return `<span class="opp-mana" title="Mana-Pool">${list.map(([c, label]) => `<span class="mana-pip" title="${label}">${manaSym(c)}<b>${pool[c]}</b></span>`).join('')}</span>`;
  }

  // Commander-Schaden, den ICH vom Commander dieses Gegners bekommen habe (je Commander ein Zähler, Partner getrennt).
  // Klick +1 (zieht auch 1 Leben ab), Rechtsklick −1. Ab 21 rot.
  function cmdDamageChips(pid, z) {
    if (!st.view || !st.view.order.includes(st.meId)) return '';
    const cmds = new Map();
    for (const k of ['command', 'battlefield', 'graveyard', 'exile']) for (const c of z[k] || []) if (c.cmd && !c.faceDown) cmds.set(c.iid, c.name);
    const mine = (st.view.dmg || {})[st.meId] || {};
    return [...cmds].map(([iid, name]) => {
      const n = mine[iid] || 0;
      return `<button class="cmd-dmg${n >= 21 ? ' lethal' : n ? ' some' : ''}" data-cmd="${esc(iid)}" title="Commander-Schaden von ${esc(name)} an dir: ${n}${n >= 21 ? ' – ab 21 hast du verloren' : ''}. Klick +1 (zieht auch 1 Leben ab), Rechtsklick −1">${OG.icon('swords')} ${n}</button>`;
    }).join('');
  }

  // view: OG.game.viewFor(...), players: Spielerliste aus dem Netz, meId: eigene ID
  function render(root, view, players, meId) {
    applyViewClass();
    st.view = view; st.players = players; st.meId = meId;
    const byId = new Map(players.map((p) => [p.id, p]));
    const seated = view.order.includes(meId);
    const idx = seated ? view.order.indexOf(meId) : -1;
    const others = view.order.slice(idx + 1).concat(view.order.slice(0, Math.max(idx, 0))).filter((id) => id !== meId);

    // Fokus (Ansicht-Einstellung): der Gegner am Zug bekommt doppelt so viel Platz wie die anderen
    const v = viewPrefs();
    const sizes = others.map((id) => (v.focus && others.length > 1 && view.turn && view.turn.pid === id ? '2fr' : '1fr')).join(' ');
    const oppStyle = others.length ? ` style="${v.layout === 'side' ? 'grid-template-rows' : 'grid-template-columns'}:${sizes}"` : '';
    const opps = `<div class="opps opps-${others.length}"${oppStyle}>${others.map((id) => opponent(id, byId.get(id) || { name: '?', life: 0, online: false }, view.zones[id])).join('')}</div>`;
    if (!seated) {
      root.innerHTML = opps + '<div class="panel muted">Du schaust zu (kein Deck beim Spielstart).</div>';
      fitMini(root);
      renderPile();
      renderTurnBar();
      renderReveal();
      return;
    }
    const me = byId.get(meId) || { life: 0 };
    const z = view.zones[meId];
    // Eigener Bereich (Nutzerwunsch): oben das Spielfeld über die volle Breite; darunter links eine Spalte mit
    // Leben, Gift, Storm, Mana-Pool und Knöpfen, rechts daneben die Länderreihe und die Leiste mit Commander, Hand, Stapeln
    const lands = z.battlefield.filter((c) => c.area === 'land'), main = z.battlefield.filter((c) => c.area !== 'land');
    const pool = (view.mana || {})[meId] || {};
    const handScroll = (root.querySelector('.hand') || {}).scrollLeft || 0;
    root.innerHTML = `${opps}
      <div class="me-area bf-big${view.turn && view.turn.pid === meId ? ' active' : ''}">
        <div class="me-strip" data-target-pid="${esc(meId)}" title="Deine Zähler: Klick +1, Rechtsklick −1"><div class="strip-inner">
          <button class="life-big" data-life-box title="Deine Lebenspunkte – Klick +1, Rechtsklick −1, gedrückt halten: in 5er-Schritten">${OG.icon('heart')}<b>${me.life}</b></button>
          ${view.monarch === meId ? `<div class="strip-status" title="Du bist Monarch: ziehst am Ende deines Zuges eine Karte (abgeben über …)">${OG.icon('crown')}<span>Monarch</span></div>` : ''}
          ${view.initiative === meId ? `<div class="strip-status" title="Du hast die Initiative (Undercity, abgeben über …)">${OG.icon('castle')}<span>Initiative</span></div>` : ''}
          ${cntChip('poison', 'skull', 'Gift', me.poison || 0, 'Deine Giftmarken (ab 10 verloren)')}
          ${cntChip('storm', 'tornado', 'Storm', view.storm || 0, 'Storm: Zauber in diesem Zug – gemeinsam für alle, springt beim Zugwechsel auf 0')}
          ${cntChip('energy', 'zap', 'Energie', ((view.pc || {})[meId] || {}).energy || 0, 'Deine Energie')}
          ${cntChip('exp', 'graduation-cap', 'Erfahrung', ((view.pc || {})[meId] || {}).exp || 0, 'Deine Erfahrungsmarken')}
          ${(() => { const t = graveTypes(view.order.map((id) => (view.zones[id] || {}).graveyard)); return `<div class="cnt-chip type-total${t.length ? ' some' : ''}" title="Verschiedene Kartentypen in allen Friedhöfen zusammen (z. B. für Tarmogoyf): ${t.length} – ${typeList(t)}">${OG.icon('fingerprint-pattern')}<span>Typen</span><b>${t.length}</b></div>`; })()}
          <div class="strip-sep"></div>
          ${MANA.map(([c, label]) => `<button class="mana${pool[c] ? ' some' : ''}" data-mana="${c}" title="Mana ${label}: Klick +1, Rechtsklick −1 (leert sich beim Zugwechsel)">${manaSym(c)}${pool[c] ? `<b>${pool[c]}</b>` : ''}</button>`).join('')}
          <button class="mana-clear" data-mana-clear title="Mana-Pool leeren">${OG.icon('circle-x')}</button>
          <div class="strip-sep"></div>
          <button class="strip-btn" data-act="untapAll" title="Alle deine Karten enttappen">${OG.icon('rotate-ccw')}</button>
          <button class="strip-btn" data-ui="tokens" title="Spielstein (Token) erzeugen">${OG.icon('square-plus-corner')}</button>
          <button class="strip-btn" data-ui="more" title="Monarch, Initiative, von dir aus zielen">${OG.icon('ellipsis')}</button></div>
        </div>
        <div class="bf bf-own">
          <div class="bf-zone bf-main" data-drop="battlefield" data-area="main">${slots(main, true, 'main')}${z.battlefield.length || z.kept === false ? '' : '<div class="bf-empty muted">Dein Spielfeld – Karten hierher ziehen</div>'}</div>
          <div class="bf-zone bf-lands" data-drop="battlefield" data-area="land"><span class="bf-lands-mark" title="Länder">${OG.icon('mountain')}</span>${slots(lands, true, 'land')}</div>
        </div>
        <div class="me-bar">
          <div class="bar-block me-cmd" data-drop="command" title="Commander-Zone">${z.command.map((c) => card(c, 'command')).join('') || '<div class="card empty"></div>'}</div>
          <div class="hand-area" data-drop="hand" title="Deine Hand – sehen nur du. Doppelklick = ausspielen, Rechtsklick = Menü, Maus darüber = groß ansehen">
            <div class="hand-count">${OG.icon('hand')}<b>${z.hand.length}</b></div>
            <div class="hand">${z.hand.map((c) => card(c, 'hand')).join('')}</div>
          </div>
          <div class="bar-block me-piles">
            <div class="pile lib" data-drop="library" title="Bibliothek: ${z.library} – Klick = 1 Karte ziehen, Rechtsklick = mehr">
              <div class="pile-card">${z.library ? back() : '<div class="card empty"></div>'}</div>
              <div class="pile-label">${OG.icon('layers')} <b>${z.library}</b></div>
            </div>
            ${pile(meId, 'graveyard', z.graveyard, 'tombstone', true)}
            ${pile(meId, 'exile', z.exile, 'ban', true)}
          </div>
        </div>
      </div>`;
    { const h = root.querySelector('.hand'); if (h) h.scrollLeft = handScroll; }   // Handposition nach dem Neuzeichnen behalten
    syncMulligan(z);
    fitStrip(root); fitTapped(root);
    fitMini(root);
    renderPile();
    renderLib();
    renderReveal();
    renderTurnBar();
    drawArrows();
  }

  // ---------------------------------------------------------------------------
  // Friedhof/Exil ansehen (Fenster bleibt bei neuen Ständen offen und wird aktualisiert)
  // ---------------------------------------------------------------------------
  function renderPile() {
    const box = document.getElementById('pile-modal');
    if (!box) return;
    if (!st.openPile || !st.view || !st.view.zones[st.openPile.pid]) { box.hidden = true; return; }
    const { pid, zone } = st.openPile;
    const own = pid === st.meId;
    const list = st.view.zones[pid][zone] || [];
    const p = st.players.find((x) => x.id === pid);
    box.innerHTML = `<div class="pile-dialog">
      <div class="pile-dialog-head">
        <h2>${ZONE_NAME[zone]} von ${esc(p ? p.name : '?')} (${list.length})</h2>
        <button data-close>${OG.icon('circle-x')} Schließen</button>
      </div>
      ${own ? '<div class="muted small">Rechtsklick auf eine Karte = Menü (z. B. zurück auf die Hand). Karten lassen sich auch direkt aufs Spielfeld ziehen.</div>' : ''}
      <div class="pile-cards">${list.slice().reverse().map((c) => card(c, own ? zone : null)).join('') || '<span class="muted">leer</span>'}</div>
    </div>`;
    box.hidden = false;
  }

  // ---------------------------------------------------------------------------
  // Etappe 6: Bibliothek ansehen (Scry/Surveil), durchsuchen (Tutor), gezeigte Karten
  // ---------------------------------------------------------------------------
  const DEST = { top: 'Oben', bottom: 'Unten', hand: 'Hand', grave: 'Friedhof' };

  function modal(id) {
    let m = document.getElementById(id);
    if (!m) { m = document.createElement('div'); m.id = id; m.className = 'pile-modal'; document.body.appendChild(m); }
    return m;
  }
  const dropModal = (id) => { const m = document.getElementById(id); if (m) m.remove(); };

  function renderLib() {
    const z = st.view && st.view.zones[st.meId];
    // oberste n ansehen
    if (z && z.libTop) {
      const key = z.libTop.map((c) => c.iid).join(',');
      if (!st.peek || st.peek.key !== key) st.peek = { key, order: z.libTop.map((c) => c.iid), dest: {} };
      const byIid = new Map(z.libTop.map((c) => [c.iid, c]));
      const m = modal('lib-modal');
      m.innerHTML = `<div class="pile-dialog lib-dialog">
        <div class="pile-dialog-head"><h2>${OG.icon('eye')} Oberste ${z.libTop.length} Karte${z.libTop.length > 1 ? 'n' : ''} deiner Bibliothek</h2></div>
        <div class="muted small">Links = ganz oben. Für jede Karte wählen, wohin sie kommt; Reihenfolge mit ◀ ▶ ändern. Nur du siehst diese Karten.</div>
        <div class="peek-cards">${st.peek.order.map((iid, i) => {
          const d = st.peek.dest[iid] || 'top';
          return `<div class="peek-item">
            ${card(byIid.get(iid))}
            <div class="peek-move"><button data-pm="${i}:-1" ${i ? '' : 'disabled'}>◀</button><span>${i + 1}.</span><button data-pm="${i}:1" ${i < st.peek.order.length - 1 ? '' : 'disabled'}>▶</button></div>
            <div class="peek-dest">${Object.entries(DEST).map(([k, l]) => `<button data-pd="${esc(iid)}:${k}" class="${d === k ? 'on' : ''}">${l}</button>`).join('')}</div>
          </div>`;
        }).join('')}</div>
        <div class="lib-foot"><button data-pcancel>Abbrechen (alles bleibt oben)</button><button data-pdone class="primary">Fertig</button></div>
      </div>`;
    } else if (z && z.libAll) {
      // durchsuchen
      const f = (st.libFilter || '').toLowerCase();
      const list = z.libAll.filter((c) => !f || c.name.toLowerCase().includes(f));
      const m = modal('lib-modal');
      const had = m.querySelector('#lib-filter');
      const caret = had && document.activeElement === had ? had.selectionStart : null;
      m.innerHTML = `<div class="pile-dialog lib-dialog">
        <div class="pile-dialog-head"><h2>${OG.icon('search')} Bibliothek durchsuchen (${z.libAll.length} Karten)</h2></div>
        <div class="token-form"><input id="lib-filter" placeholder="Name filtern …" value="${esc(st.libFilter || '')}" autocomplete="off"></div>
        <div class="muted small">Karte anklicken = Menü (Hand, Spielfeld, Friedhof …). Nur du siehst die Karten, die anderen sehen, dass du suchst.</div>
        <div class="pile-cards">${list.map((c) => card(c, 'library')).join('') || '<span class="muted">nichts gefunden</span>'}</div>
        <div class="lib-foot"><label><input type="checkbox" id="lib-shuffle" checked> danach mischen</label><button data-sdone class="primary">Fertig</button></div>
      </div>`;
      const inp = m.querySelector('#lib-filter');
      if (caret !== null || !had) { inp.focus(); if (caret !== null) inp.setSelectionRange(caret, caret); }
    } else {
      dropModal('lib-modal');
      st.peek = null;
    }
  }

  function initLib() {
    document.addEventListener('click', (e) => {
      const m = e.target.closest('#lib-modal');
      if (!m) return;
      const pm = e.target.closest('button[data-pm]');
      if (pm) {
        const [i, d] = pm.dataset.pm.split(':').map(Number);
        const o = st.peek.order, j = i + d;
        [o[i], o[j]] = [o[j], o[i]];
        renderLib();
        return;
      }
      const pd = e.target.closest('button[data-pd]');
      if (pd) { const [iid, k] = pd.dataset.pd.split(':'); st.peek.dest[iid] = k; renderLib(); return; }
      if (e.target.closest('[data-pcancel]')) { st.act({ a: 'peekEnd' }); return; }
      if (e.target.closest('[data-pdone]')) {
        const by = (k) => st.peek.order.filter((iid) => (st.peek.dest[iid] || 'top') === k);
        st.act({ a: 'arrange', top: by('top'), bottom: by('bottom'), hand: by('hand'), grave: by('grave') });
        return;
      }
      if (e.target.closest('[data-sdone]')) { st.act({ a: 'searchEnd', shuffle: m.querySelector('#lib-shuffle').checked }); return; }
      const c = e.target.closest('.card.own[data-zone="library"]');
      if (c) openMenu(e.clientX, e.clientY, cardMenu(c.dataset.iid, 'library'));
    });
    document.addEventListener('input', (e) => {
      if (e.target.id === 'lib-filter') { st.libFilter = e.target.value; renderLib(); }
    });
  }

  // ---------------------------------------------------------------------------
  // Feinschliff: Zugleiste (oben in der Raumleiste), Status-Plaketten, Würfel, „Mehr“-Menü
  // ---------------------------------------------------------------------------
  const nameOf = (pid) => (st.players.find((p) => p.id === pid) || {}).name || '?';

  // Monarch, Initiative, Energie, Erfahrung eines Spielers als kleine Plaketten
  function statusChips(pid, noCounts) {   // noCounts: Energie/Erfahrung weglassen (eigene stehen in der linken Spalte)
    const v = st.view || {};
    const pc = (v.pc || {})[pid] || {};
    const out = [];
    if (v.monarch === pid) out.push(`<span class="st-chip gold" title="Monarch: zieht am Ende des Zuges eine Karte">${OG.icon('crown')} Monarch</span>`);
    if (v.initiative === pid) out.push(`<span class="st-chip gold" title="Hat die Initiative (Undercity)">${OG.icon('castle')} Initiative</span>`);
    if (pc.energy && !noCounts) out.push(`<span class="st-chip" title="Energie">${OG.icon('zap')} ${pc.energy}</span>`);
    if (pc.exp && !noCounts) out.push(`<span class="st-chip" title="Erfahrung">${OG.icon('graduation-cap')} ${pc.exp}</span>`);
    return out.join('');
  }

  function renderTurnBar() {
    const bar = document.getElementById('turn-bar');
    if (!bar) return;
    const v = st.view;
    if (!v || !v.turn) { bar.innerHTML = ''; renderLogBar(); return; }
    const mine = v.turn.pid === st.meId;
    const me = st.players.find((p) => p.id === st.meId) || {};
    const activeP = st.players.find((p) => p.id === v.turn.pid) || {};
    const canPass = mine || (me.host && !activeP.online);   // Gastgeber darf weitergeben, wenn der aktive Spieler weg ist
    bar.innerHTML = `
      <span class="tb-turn${mine ? ' mine' : ''}">Zug ${v.turn.n} · ${mine ? '<b>Du bist dran</b>' : `<b>${esc(nameOf(v.turn.pid))}</b> ist dran`}</span>
      ${canPass ? `<button class="tb-end primary" data-tb="end" title="Zug beenden – der nächste Spieler ist dran, Storm wird zurückgesetzt">${OG.icon('skip-forward')} Zug beenden</button>` : ''}
      <button data-tb="undo"${v.canUndo ? '' : ' disabled'} title="${v.canUndo ? 'Deine letzte Aktion zurücknehmen (Strg+Z)' : 'Rückgängig geht nur für deine eigene letzte Aktion, solange seitdem niemand sonst etwas gemacht hat (nicht nach Mischen, Würfeln, Mulligan, Scry/Suche oder Aufdecken)'}">${OG.icon('undo-2')} Rückgängig</button>
      <button data-tb="dice" title="Würfeln, Münze werfen, Startspieler auslosen">${OG.icon('dices')} Würfeln</button>
      ${(v.arrows || []).some((a) => a.by === st.meId) ? `<button data-tb="arrows" title="Deine Pfeile entfernen">${OG.icon('crosshair')} Pfeile weg</button>` : ''}`;
    renderLogPop(); renderLogBar();
    // Würfelergebnis einmal einblenden
    const r = v.roll;
    if (st.rollSeen === undefined) st.rollSeen = r ? r.id : 0;
    else if (r && r.id !== st.rollSeen) {
      st.rollSeen = r.id;
      const self = r.pid === st.meId;
      const what = self
        ? { d6: 'würfelst W6', d20: 'würfelst W20', coin: 'wirfst eine Münze', first: 'lost den Startspieler aus' }[r.kind]
        : { d6: 'würfelt W6', d20: 'würfelt W20', coin: 'wirft eine Münze', first: 'lost den Startspieler aus' }[r.kind];
      const res = r.kind === 'first' ? (r.result === st.meId ? 'du beginnst' : `${esc(nameOf(r.result))} beginnt`) : esc(r.result);
      showToast(`${OG.icon('dices')} <span>${self ? 'Du' : esc(nameOf(r.pid))} ${what}: <b>${res}</b></span>`);
    }
  }

  // Spielprotokoll: Leiste ganz unten (renderLogBar), Klick öffnet die letzten 50 (neueste unten)
  function logLine(e) {
    const who = esc(nameOf(e.pid));   // auch bei eigenen Zeilen der Name ("Du spielt" wäre falsches Deutsch)
    const text = esc(e.text).replace(/@([a-z0-9]+)@/g, (m, id) => esc(nameOf(id)));
    return `<b>${who}</b> ${text}`;
  }
  // Protokoll-Leiste ganz unten: so viele Einträge nebeneinander, wie in die Breite passen (neuester links, ältere blasser), Klick klappt die Liste auf
  function renderLogBar() {
    const bar = document.getElementById('log-bar');
    if (!bar) return;
    const v = st.view;
    if (!v || !v.turn) { bar.hidden = true; bar.innerHTML = ''; return; }
    const log = (v.log || []).slice(-20).reverse();   // so viele, wie in die Breite passen (Rest wird unten ausgeblendet)
    bar.hidden = false;
    bar.title = 'Spielprotokoll öffnen (letzte 50 Aktionen)';
    bar.innerHTML = `${OG.icon('scroll')}${log.length ? log.map((e, i) => `<span class="lb-item lb-i${Math.min(i + 1, 4)}">${logLine(e)}</span>`).join(`<span class="lb-sep">${OG.icon('chevron-left')}</span>`) : '<span class="lb-item">Spielprotokoll – noch nichts passiert</span>'}`;
    // Einträge, die nicht mehr ganz in die Leiste passen, samt Trennpunkt davor ausblenden (keine halben Einträge)
    const right = bar.getBoundingClientRect().right - 10;
    let cut = false;
    bar.querySelectorAll('.lb-item').forEach((it, i) => {
      if (i && (cut || it.getBoundingClientRect().right > right)) { cut = true; it.hidden = true; if (it.previousElementSibling) it.previousElementSibling.hidden = true; }
    });
    const first = bar.querySelector('.lb-item');   // nur der neueste Eintrag darf gekürzt werden, wenn er allein zu lang ist
    if (first && first.getBoundingClientRect().right > right) first.classList.add('lb-shrink');
  }
  function renderLogPop() {
    const pop = document.getElementById('log-pop');
    if (!st.logOpen || !st.view) { if (pop) pop.remove(); return; }
    const box = pop || Object.assign(document.createElement('div'), { id: 'log-pop', className: 'log-pop' });
    if (!pop) document.body.appendChild(box);
    const log = (st.view.log || []).slice();   // älteste oben, neueste unten (nah an der Leiste)
    box.innerHTML = `<div class="log-head"><b>Spielprotokoll</b><button data-logclose title="Schließen">${OG.icon('circle-x')}</button></div>
      <ol class="log-list">${log.map((e) => `<li>${logLine(e)}</li>`).join('') || '<li class="muted">Noch nichts passiert.</li>'}</ol>`;
    const ol = box.querySelector('.log-list'); if (ol) ol.scrollTop = ol.scrollHeight;
  }

  function showToast(html) {
    let t = document.getElementById('table-toast');
    if (!t) { t = document.createElement('div'); t.id = 'table-toast'; t.className = 'table-toast'; document.body.appendChild(t); }
    t.innerHTML = html;
    t.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { t.hidden = true; }, 6000);
  }

  function initTurnBar() {
    document.addEventListener('click', (e) => { if (e.target.closest('#log-pop [data-logclose]')) { st.logOpen = false; renderLogPop(); renderLogBar(); } });
    document.addEventListener('click', (e) => { if (e.target.closest('#log-bar')) { st.logOpen = !st.logOpen; renderLogPop(); renderLogBar(); } });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.logOpen) { st.logOpen = false; renderLogPop(); renderLogBar(); } });
    document.addEventListener('click', (e) => {
      const b = e.target.closest('#turn-bar [data-tb]');
      if (!b) return;
      const k = b.dataset.tb;
      if (k === 'log') { st.logOpen = !st.logOpen; renderLogPop(); return; }
      if (k === 'arrows') { st.act({ a: 'arrowClear' }); return; }
      if (k === 'undo') { st.act({ a: 'undo' }); return; }
      if (k === 'end') {
        // Monarch: Erinnerung, dass am Ende des Zuges eine Karte gezogen wird (Nutzerwunsch 2026-12-04, kein automatisches Ziehen)
        const v = st.view || {};
        if (v.monarch === st.meId && v.turn && v.turn.pid === st.meId) {
          OG.ui.choose({ title: 'Du bist Monarch', text: 'Am Ende deines Zuges ziehst du eine Karte.', buttons: [{ label: 'Nur Zug beenden', value: 'end' }, { label: 'Karte ziehen und Zug beenden', value: 'draw', primary: true }] })
            .then((c) => { if (!c) return; if (c === 'draw') st.act({ a: 'draw', n: 1 }); st.act({ a: 'endTurn' }); });
        } else st.act({ a: 'endTurn' });
      }
      else if (k === 'storm+') st.act({ a: 'storm', d: 1 });
      else if (k === 'storm-') st.act({ a: 'storm', d: -1 });
      else if (k === 'dice') {
        const r = b.getBoundingClientRect();
        openMenu(r.left, r.bottom + 4, [
          { label: 'W6 würfeln', icon: 'dices', run: () => st.act({ a: 'roll', kind: 'd6' }) },
          { label: 'W20 würfeln', icon: 'dices', run: () => st.act({ a: 'roll', kind: 'd20' }) },
          { label: 'Münze werfen', icon: 'dices', run: () => st.act({ a: 'roll', kind: 'coin' }) },
          '-',
          { label: 'Startspieler auslosen (setzt Zug 1)', icon: 'play', run: () => st.act({ a: 'roll', kind: 'first' }) },
        ]);
      }
    });
  }

  function moreMenu(x, y) {
    const v = st.view || {};
    const act = st.act;
    openMenu(x, y, [
      v.monarch === st.meId
        ? { label: 'Monarch abgeben', icon: 'crown', run: () => act({ a: 'designate', what: 'monarch', take: false }) }
        : { label: 'Ich werde Monarch', icon: 'crown', run: () => act({ a: 'designate', what: 'monarch', take: true }) },
      v.initiative === st.meId
        ? { label: 'Initiative abgeben', icon: 'castle', run: () => act({ a: 'designate', what: 'initiative', take: false }) }
        : { label: 'Ich nehme die Initiative', icon: 'castle', run: () => act({ a: 'designate', what: 'initiative', take: true }) },
      '-',
      { label: 'Von mir aus zielen (Pfeil) …', icon: 'crosshair', run: () => startAim({}) },   // Effekte ohne Karte, z. B. Emblem
    ]);
  }

  // Karten, die jemand allen zeigt: jeder Browser blendet sie einmal ein
  function renderReveal() {
    const r = st.view && st.view.reveal;
    if (st.revealSeen === undefined) { st.revealSeen = r ? r.id : 0; return; }   // beim (Wieder-)Beitreten Altes nicht erneut zeigen
    if (!r || r.id === st.revealSeen || !r.cards.length) return;
    const who = r.by === st.meId ? 'Du zeigst' : `${esc((st.players.find((p) => p.id === r.by) || {}).name || '?')} zeigt`;
    const m = modal('reveal-modal');
    m.innerHTML = `<div class="pile-dialog reveal-dialog">
      <div class="pile-dialog-head"><h2>${OG.icon('megaphone')} ${who} allen${r.top ? ' (oberste Bibliothekskarte)' : ''}:</h2><button data-rclose>OK</button></div>
      <div class="pile-cards">${r.cards.map((c) => card(c)).join('')}</div>
    </div>`;
    m.onclick = (e) => { if (e.target.closest('[data-rclose]') || e.target === m) { st.revealSeen = r.id; m.remove(); } };
  }

  // ---------------------------------------------------------------------------
  // Rechtsklick-Menü
  // ---------------------------------------------------------------------------
  function closeMenu() { const m = document.getElementById('ctx-menu'); if (m) m.remove(); }

  function openMenu(x, y, items) {
    closeMenu();
    const m = document.createElement('div');
    m.id = 'ctx-menu';
    m.className = 'ctx-menu';
    m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button data-i="${i}">${it.icon ? OG.icon(it.icon) : ''} ${esc(it.label)}</button>`).join('');
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
    m.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
    m.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      closeMenu();
      items[Number(b.dataset.i)].run();
    });
  }

  function cardMenu(iid, zone) {
    const act = st.act;
    const moveTo = (to, extra) => () => act({ a: 'move', iid, to, ...extra });
    const items = [];
    const dfc = findCard(iid);
    if (zone === 'battlefield') {
      items.push({ label: 'Tappen / Enttappen', icon: 'rotate-cw', run: () => act({ a: 'tap', iid }) });
      items.push({ label: 'Auf Ziel zeigen (Pfeil) …', icon: 'crosshair', run: () => startAim({ iid }) });
      const kw = (FD_KIND[(dfc && (dfc.fd || dfc.morph)) || 'morph'] || FD_KIND.morph).label;
      if (dfc && dfc.faceDown) items.push({ label: `Aufdecken (${kw} umdrehen)`, icon: 'eye', run: () => act({ a: 'face', iid }) });
      else {
        if (dfc && dfc.back) items.push({ label: 'Karte umdrehen (andere Seite)', icon: 'repeat', run: () => act({ a: 'flip', iid }) });
        if (dfc && dfc.morph) items.push({ label: `Wieder verdecken (${kw})`, icon: 'eye-off', run: () => act({ a: 'face', iid }) });
      }
      items.push('-',
        { label: '+1/+1-Marke dazu', icon: 'plus', run: () => act({ a: 'counter', iid, kind: '+1/+1', d: 1 }) },
        { label: '−1/−1-Marke dazu', icon: 'minus', run: () => act({ a: 'counter', iid, kind: '-1/-1', d: 1 }) },
        { label: 'Andere Marke dazu …', icon: 'tag', run: async () => {
          const kind = await OG.ui.ask({ title: 'Welche Marke?', text: 'z. B. Ladung, Loyalität, Schild, Zeit, Wissen', value: 'Ladung', ok: 'Marke dazu' });
          if (kind) act({ a: 'counter', iid, kind: kind.slice(0, 20), d: 1 });
        } },
        { label: 'Kopie als Spielstein', icon: 'copy', run: () => act({ a: 'copy', iid, ...freeMainSpot() }) },
        '-');
      if (dfc && dfc.token) {
        items.push({ label: 'Spielstein entfernen', icon: 'circle-x', run: moveTo('graveyard') });
        return items;   // Spielsteine verschwinden beim Verlassen des Spielfelds – andere Zonen ergeben keinen Sinn
      }
    }
    if (zone !== 'battlefield') {
      items.push({ label: 'Aufs Spielfeld', icon: 'play', run: () => playToFreeSpot(iid) });
      if (dfc && dfc.morph) items.push({ label: `Als ${dfc.morph === 'disguise' ? 'Disguise' : 'Morph'} ausspielen (verdeckt 2/2)`, icon: 'drama', run: () => playFaceDown(iid) });
    }
    if (zone === 'command') items.push({ label: 'Auf Ziel zeigen (Pfeil) …', icon: 'crosshair', run: () => startAim({ iid }) }, '-');
    if (zone === 'hand') {
      items.push({ label: 'Zauber auf Ziel richten (Pfeil) …', icon: 'crosshair', run: () => startAim({}, (dfc && dfc.name) || '') });
      items.push({ label: 'Allen zeigen', icon: 'megaphone', run: () => act({ a: 'reveal', iids: [iid] }) },
        { label: 'Ganze Hand allen zeigen', icon: 'megaphone', run: () => act({ a: 'reveal', iids: (st.view.zones[st.meId].hand || []).map((c) => c.iid) }) }, '-');
    }
    if (zone !== 'hand') items.push({ label: 'Auf die Hand', icon: 'hand', run: moveTo('hand') });
    if (zone !== 'graveyard') items.push({ label: 'In den Friedhof', icon: 'tombstone', run: moveTo('graveyard') });
    if (zone !== 'exile') items.push({ label: 'Ins Exil', icon: 'ban', run: moveTo('exile') });
    items.push({ label: 'Oben auf die Bibliothek', icon: 'arrow-up', run: moveTo('library', { pos: 'top' }) });
    items.push({ label: 'Unter die Bibliothek', icon: 'arrow-down', run: moveTo('library', { pos: 'bottom' }) });
    const c = findCard(iid);
    if (zone !== 'command') items.push({ label: 'In die Commander-Zone', icon: 'crown', run: moveTo('command') });
    if (c && c.cmd) {
      items.push('-',
        { label: 'Commander-Steuer +2', icon: 'plus', run: () => act({ a: 'tax', iid, d: 1 }) },
        { label: 'Commander-Steuer −2', icon: 'minus', run: () => act({ a: 'tax', iid, d: -1 }) });
    }
    return items;
  }

  function libraryMenu() {
    const act = st.act;
    return [
      { label: '1 Karte ziehen', icon: 'hand', run: () => act({ a: 'draw', n: 1 }) },
      { label: 'Mehrere Karten ziehen …', icon: 'layers', run: async () => {
        const n = await OG.ui.ask({ title: 'Wie viele Karten ziehen?', value: 2, number: true, min: 1, max: 20, ok: 'Ziehen' });
        if (n) act({ a: 'draw', n });
      } },
      '-',
      { label: 'Oberste Karten ansehen (Scry/Surveil) …', icon: 'eye', run: async () => {
        const n = await OG.ui.ask({ title: 'Wie viele oberste Karten ansehen?', value: 1, number: true, min: 1, max: 20, ok: 'Ansehen' });
        if (n) act({ a: 'peek', n });
      } },
      { label: 'Bibliothek durchsuchen …', icon: 'search', run: () => { st.libFilter = ''; act({ a: 'search' }); } },
      { label: 'Oberste Karte allen zeigen', icon: 'megaphone', run: () => act({ a: 'reveal', top: true }) },
      // Mulligan nur, solange die Starthand nicht behalten ist (sonst kein Menüpunkt)
      ...(((st.view.zones[st.meId] || {}).kept === false) ? [{ label: 'Mulligan (neue Starthand)', icon: 'refresh', run: () => act({ a: 'mulligan' }) }] : []),
      '-',
      { label: 'Oberste Karte manifestieren (verdeckt 2/2)', icon: 'eye-off', run: () => act({ a: 'manifest', kind: 'manifest', ...freeMainSpot() }) },
      { label: 'Oberste Karte cloaken (verdeckt 2/2, Ward 2)', icon: 'venetian-mask', run: () => act({ a: 'manifest', kind: 'cloak', ...freeMainSpot() }) },
      '-',
      { label: 'Bibliothek mischen', icon: 'shuffle', run: () => act({ a: 'shuffle' }) },
    ];
  }

  function findCard(iid) {
    const z = st.view && st.view.zones[st.meId];
    if (!z) return null;
    for (const k of ['hand', 'battlefield', 'graveyard', 'exile', 'command', 'libAll', 'libTop']) {
      const c = (Array.isArray(z[k]) ? z[k] : []).find((x) => x.iid === iid);
      if (c) return c;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Rasterfang
  // ---------------------------------------------------------------------------
  function snap(px, step, max) {
    const v = Math.round((px - GRID_PAD) / step) * step + GRID_PAD;
    return Math.min(Math.max(v, GRID_PAD), Math.max(max, GRID_PAD));
  }

  // ---------------------------------------------------------------------------
  // Doppelseitige Karten: beim Ausspielen Seite wählen (Nutzerwunsch)
  // ---------------------------------------------------------------------------
  function closeFace() { const m = document.getElementById('face-pick'); if (m) m.remove(); }
  function chooseFace(c, done) {
    closeFace();
    const m = document.createElement('div');
    m.id = 'face-pick';
    m.className = 'face-pick';
    m.innerHTML = `<div class="face-dialog">
      <div class="muted">Welche Seite soll oben liegen? <span class="small">(Esc = abbrechen)</span></div>
      <div class="face-options">
        <button data-face="0"><img src="${esc(c.img)}" alt=""><span>Vorderseite</span></button>
        <button data-face="1"><img src="${esc(c.back)}" alt=""><span>Rückseite</span></button>
        ${c.morph ? `<button data-face="down">${card({ iid: '', faceDown: true, morph: c.morph })}<span>Als ${c.morph === 'disguise' ? 'Disguise' : 'Morph'}</span></button>` : ''}
      </div></div>`;
    document.body.appendChild(m);
    m.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-face]');
      if (!b && e.target.closest('.face-dialog')) return;
      closeFace();
      if (b) done(b.dataset.face === 'down' ? 'down' : b.dataset.face === '1');
    });
  }

  // ---------------------------------------------------------------------------
  // Spielsteine (Tokens) erzeugen: Suche bei Scryfall, Schnellwahl, zuletzt benutzte
  // ---------------------------------------------------------------------------
  const RECENT_TOKENS = 'og.tokens.v1';
  const QUICK_TOKENS = ['Treasure', 'Food', 'Clue', 'Soldier', 'Goblin', 'Zombie', 'Spirit', 'Saproling', 'Elf Warrior', 'Thopter', 'Beast', 'Angel', 'Dragon', 'Insect'];
  let tokenResults = [];

  function loadRecent() { try { return JSON.parse(localStorage.getItem(RECENT_TOKENS) || '[]'); } catch (e) { return []; } }
  function closeTokens() { const m = document.getElementById('token-modal'); if (m) m.remove(); }

  function openTokens() {
    closeTokens();
    const m = document.createElement('div');
    m.id = 'token-modal';
    m.className = 'pile-modal';
    m.innerHTML = `<div class="pile-dialog token-dialog">
      <div class="pile-dialog-head"><h2>${OG.icon('square-plus-corner')} Spielstein erzeugen</h2><button data-tclose>${OG.icon('circle-x')} Schließen</button></div>
      <div class="token-form">
        <input id="tok-q" placeholder="Suche, z. B. goblin, treasure, 2/2 zombie …" autocomplete="off">
        <label class="tok-n">Anzahl <input id="tok-n" type="number" min="1" max="20" value="1"></label>
        <button id="tok-go" class="primary">Suchen</button>
      </div>
      <div class="token-quick">${QUICK_TOKENS.map((q) => `<button data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <div class="muted small" id="tok-status">${loadRecent().length ? 'Zuletzt benutzt – anklicken zum Erzeugen:' : 'Suchbegriff eingeben oder oben einen häufigen Spielstein wählen.'}</div>
      <div class="pile-cards" id="tok-results"></div>
    </div>`;
    document.body.appendChild(m);
    showTokens(loadRecent());
    const q = m.querySelector('#tok-q');
    q.focus();
    const go = async (text) => {
      if (!text.trim()) return;
      m.querySelector('#tok-status').textContent = 'Suche bei Scryfall …';
      try {
        const list = await OG.scryfall.searchTokens(text);
        m.querySelector('#tok-status').textContent = list.length ? `${list.length} Treffer – anklicken zum Erzeugen:` : 'Nichts gefunden. Englischen Namen versuchen (z. B. „soldier“ statt „Soldat“).';
        showTokens(list);
      } catch (err) { m.querySelector('#tok-status').textContent = err.message; }
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(q.value); });
    m.addEventListener('click', (e) => {
      if (e.target.closest('[data-tclose]') || e.target === m) { closeTokens(); return; }
      if (e.target.closest('#tok-go')) { go(q.value); return; }
      const qb = e.target.closest('button[data-q]');
      if (qb) { q.value = qb.dataset.q; go(qb.dataset.q); return; }
      const t = e.target.closest('[data-tok]');
      if (t) {
        const c = tokenResults[Number(t.dataset.tok)];
        const n = Math.min(Math.max(parseInt(m.querySelector('#tok-n').value, 10) || 1, 1), 20);
        const tok = { name: c.name, img: c.img, back: c.imgBack || c.back || null, pt: c.pt || null, pt2: c.pt2 || null, loy: c.loy || null, loy2: c.loy2 || null };
        st.act({ a: 'token', card: tok, n, ...freeMainSpot() });
        try { localStorage.setItem(RECENT_TOKENS, JSON.stringify([tok, ...loadRecent().filter((x) => x.img !== tok.img)].slice(0, 10))); } catch (err) { /* egal */ }
        closeTokens();
      }
    });
  }

  function showTokens(list) {
    tokenResults = list;
    const box = document.getElementById('tok-results');
    if (box) box.innerHTML = list.map((c, i) => `<div class="card tok-pick" data-tok="${i}" data-img="${esc(c.img)}" data-back="${esc(c.imgBack || c.back || '')}" title="${esc(c.name)}"><img src="${esc(c.img)}" alt="${esc(c.name)}" loading="lazy"></div>`).join('');
  }

  // als Morph/Disguise verdeckt ausspielen – immer in den oberen Bereich
  function playFaceDown(iid) { placeFree(iid, 'main', (a) => st.act({ ...a, faceDown: true })); }

  // nächster freier Rasterplatz (für Doppelklick / „Aufs Spielfeld“): Länder in die Länderreihe, Rest darüber
  function playToFreeSpot(iid, flipped) {
    const c = findCard(iid);
    if (c && c.back && flipped === undefined) { chooseFace(c, (f) => (f === 'down' ? playFaceDown(iid) : playToFreeSpot(iid, f))); return; }
    const area = c && (flipped ? c.landBack : c.land) ? 'land' : 'main';
    placeFree(iid, area, (a) => st.act({ ...a, flipped: !!flipped }));   // gewählte Seite mitschicken
  }

  function placeFree(iid, area, go) {
    const zone = document.querySelector(area === 'land' ? '.bf-big .bf-lands' : '.bf-big .bf-main');
    if (!zone) { go({ a: 'move', iid, to: 'battlefield', area }); return; }
    const W = zone.clientWidth, H = zone.clientHeight;
    const mine = (st.view.zones[st.meId].battlefield || []).filter((b) => (b.area || 'main') === area);
    if (area === 'land') {
      // erster Platz, an dem kein Land (auch kein halb versetztes) im Weg liegt
      const x0 = LAND_X0;   // ganze Kartenplätze wie im Spielfeld darüber, ab ganz links (keine Beschriftung mehr)
      const cols = Math.max(Math.floor((W - x0 - 90) / SLOT_W) + 1, 1);
      const pxs = mine.map((b) => b.x * W);
      for (let col = 0; col < cols; col++) {
        const x = col * SLOT_W + x0;
        if (pxs.every((bx) => Math.abs(bx - x) >= CARD_W)) { go({ a: 'move', iid, to: 'battlefield', area, x: x / W, y: 0 }); return; }
      }
      // Reihe voll: halb versetzt dazulegen, aber nie genau auf ein anderes Land
      const p = avoidStack('land', LAND_X0, 0, null, W, 1);
      go({ a: 'move', iid, to: 'battlefield', area, x: p.x / W, y: 0 });
      return;
    }
    go({ a: 'move', iid, to: 'battlefield', area, ...freeMainSpot() });
  }

  // erster freier Platz im oberen Bereich (keine Überlappung mit eigenen Karten) als Anteile {x, y}
  function freeMainSpot() {
    const zone = document.querySelector('.bf-big .bf-main');
    if (!zone || !st.view) return {};
    const W = zone.clientWidth, H = zone.clientHeight;
    const pts = (st.view.zones[st.meId].battlefield || []).filter((b) => (b.area || 'main') === 'main').map((b) => [b.x * W, b.y * H]);
    const cols = Math.max(Math.floor((W - 90) / SLOT_W) + 1, 1);
    for (let row = 0; row < 20; row += 2) {        // Reihen im Abstand einer ganzen Kartenhöhe
      for (let col = 0; col < cols; col++) {
        const x = col * SLOT_W + GRID_PAD, y = row * GRID_H + GRID_PAD;
        if (y > H - 120) break;
        if (pts.every(([bx, by]) => Math.abs(bx - x) >= CARD_W || Math.abs(by - y) >= CARD_H)) return { x: x / W, y: y / H };
      }
    }
    // alles belegt: irgendwo, aber nie genau auf einer anderen Karte
    const p = avoidStack('main', GRID_PAD, GRID_PAD, null, W, H);
    return { x: p.x / W, y: p.y / H };
  }

  // Nie zwei Karten exakt übereinander (Nutzerwunsch): liegt an (x, y) schon eine eigene Karte, den nächsten
  // freien Rasterpunkt in der Nähe suchen (halbe Kartenbreite/-höhe weiter). x/y und Ergebnis in Pixeln.
  function avoidStack(area, x, y, skipIid, W, H) {
    const pts = (st.view.zones[st.meId].battlefield || [])
      .filter((b) => (b.area || 'main') === area && b.iid !== skipIid)
      .map((b) => [b.x * W, area === 'land' ? 0 : b.y * H]);
    const taken = (px, py) => pts.some(([bx, by]) => Math.abs(bx - px) < 6 && Math.abs(by - py) < 6);
    if (!taken(x, y)) return { x, y };
    const maxX = Math.max(W - 90, 0), maxY = area === 'land' ? 0 : Math.max(H - 120, 0);
    const minX = area === 'land' ? LAND_X0 : GRID_PAD;
    for (let r = 1; r < 40; r++) {
      const cands = [];
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = (area === 'land' ? 0 : -r); dy <= (area === 'land' ? 0 : r); dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const px = x + dx * GRID_W, py = y + dy * GRID_H;
          if (px < minX - 1 || px > maxX + 1 || py < (area === 'land' ? 0 : GRID_PAD) - 1 || py > maxY + 1) continue;
          cands.push([Math.abs(dx) + Math.abs(dy) + (dx < 0 ? 0.1 : 0) + (dy !== 0 ? 0.05 : 0) + (dy < 0 ? 0.2 : 0), px, py]);   // lieber halb nach rechts, dann nach unten
        }
      }
      cands.sort((a, b) => a[0] - b[0]);
      const hit = cands.find(([, px, py]) => !taken(px, py));
      if (hit) return { x: hit[1], y: hit[2] };
    }
    return { x, y };
  }

  // ---------------------------------------------------------------------------
  // Maus: Ziehen & Ablegen, Klick, Doppelklick, Rechtsklick
  // ---------------------------------------------------------------------------
  // hooks: { life(d), poison(d) } – Leben und Gift laufen nicht über Spielaktionen, sondern direkt über die Verbindung
  function initInteractions(act, hooks = {}) {
    st.act = act;
    initLib();
    initTurnBar();
    initAim();
    initMulligan();
    document.addEventListener('click', (e) => { const b = e.target.closest('#btn-view'); if (b) { const r = b.getBoundingClientRect(); viewMenu(r.left, r.bottom + 4); } });
    let drag = null;   // { iid, zone, el, sx, sy, ox, oy, ghost, started }
    // Zählerfelder der linken Spalte
    function countBy(kind, d) {
      if (kind === 'poison') { if (hooks.poison) hooks.poison(d); }
      else if (kind === 'storm') act({ a: 'storm', d });
      else if (kind === 'energy' || kind === 'exp') act({ a: 'pcount', kind, d });
    }

    // Leben: Klick +1 / Rechtsklick −1, gedrückt halten = nach 0,5 s alle 0,4 s ±5 (Nutzerwunsch, spart Knöpfe)
    let hold = null;
    const endHold = () => { if (!hold) return; clearTimeout(hold.t); if (!hold.repeated && hooks.life) hooks.life(hold.d); hold = null; };
    document.addEventListener('pointerdown', (e) => {
      const lb = (e.button === 0 || e.button === 2) && e.target.closest('#table [data-life-box]');
      if (!lb) return;
      const d = e.button === 2 ? -1 : 1;   // links = mehr, rechts = weniger
      hold = { d, repeated: false };
      const rep = () => { if (!hold) return; hold.repeated = true; if (hooks.life) hooks.life(d * 5); hold.t = setTimeout(rep, 400); };
      hold.t = setTimeout(rep, 500);
    });
    document.addEventListener('pointerup', endHold);

    // Bibliothek: kurzer Klick = 1 Karte ziehen, langer Linksklick (0,5 s) = Fenster „Wie viele Karten ziehen?“ (Nutzerwunsch)
    let libTimer = null, libLong = false;
    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.target.closest('#table .pile.lib')) return;
      libLong = false;
      clearTimeout(libTimer);
      libTimer = setTimeout(async () => {
        libLong = true;
        const n = await OG.ui.ask({ title: 'Wie viele Karten ziehen?', value: 2, number: true, min: 1, max: 20, ok: 'Ziehen' });
        if (n) act({ a: 'draw', n });
      }, 500);
    });
    ['pointerup', 'pointercancel'].forEach((ev) => document.addEventListener(ev, () => clearTimeout(libTimer)));
    document.addEventListener('pointercancel', () => { if (hold) { clearTimeout(hold.t); hold = null; } });
    window.addEventListener('blur', () => { if (hold) { clearTimeout(hold.t); hold = null; } });

    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (!e.target.closest('#ctx-menu')) closeMenu();
      if (e.target.closest('.ctr.own, .stat.loy.own')) return;   // Klick auf eine Marke/Loyalität zählt hoch, kein Ziehen/Tappen
      const el = e.target.closest('.card.own');
      if (!el || !el.closest('#table, #pile-modal')) return;
      const r = el.getBoundingClientRect();
      drag = { iid: el.dataset.iid, zone: el.dataset.zone, el, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, w: r.width, started: false };
    });

    document.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (!drag.started) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return;
        drag.started = true;
        const g = drag.el.cloneNode(true);
        g.classList.add('ghost');
        g.style.width = drag.w + 'px';
        document.body.appendChild(g);
        drag.ghost = g;
        drag.el.classList.add('dragging-src');
        document.body.classList.add('dragging');
        document.getElementById('preview').hidden = true;
      }
      drag.ghost.style.left = (e.clientX - drag.ox) + 'px';
      drag.ghost.style.top = (e.clientY - drag.oy) + 'px';
      document.querySelectorAll('.drop-hover').forEach((n) => n.classList.remove('drop-hover'));
      const t = dropTarget(e);
      if (t) t.classList.add('drop-hover');
    });

    document.addEventListener('pointerup', (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (!d.started) {
        // einfacher Klick
        if (d.zone === 'battlefield') act({ a: 'tap', iid: d.iid });
        return;
      }
      d.ghost.remove();
      d.el.classList.remove('dragging-src');
      document.body.classList.remove('dragging');
      document.querySelectorAll('.drop-hover').forEach((n) => n.classList.remove('drop-hover'));
      const t = dropTarget(e);
      if (!t) return;
      const to = t.dataset.drop;
      if (to === 'battlefield') {
        const r = t.getBoundingClientRect();
        const area = t.dataset.area === 'land' ? 'land' : 'main';
        let x = e.clientX - d.ox - r.left, y = e.clientY - d.oy - r.top;
        if (area === 'land') {
          // Länderreihe: nur waagerecht, Raster beginnt rechts neben der Beschriftung
          if (!e.altKey) x = Math.min(Math.max(Math.round((x - LAND_X0) / GRID_W), 0) * GRID_W + LAND_X0, Math.max(r.width - 90, LAND_X0));
          y = 0;
        } else if (!e.altKey) { x = snap(x, GRID_W, r.width - 90); y = snap(y, GRID_H, r.height - 120); }
        ({ x, y } = avoidStack(area, x, y, d.iid, r.width, r.height));   // nie genau auf eine andere Karte
        const pos = { x: Math.max(x, 0) / r.width, y: Math.max(y, 0) / r.height, area };
        if (d.zone === 'battlefield') { act({ a: 'pos', iid: d.iid, ...pos }); return; }
        const c = findCard(d.iid);
        if (c && c.back) {
          chooseFace(c, (f) => act(f === 'down'
            ? { a: 'move', iid: d.iid, to: 'battlefield', ...pos, area: 'main', faceDown: true }
            : { a: 'move', iid: d.iid, to: 'battlefield', ...pos, flipped: f }));
        }
        else act({ a: 'move', iid: d.iid, to: 'battlefield', ...pos });
      } else if (to !== d.zone) {
        act({ a: 'move', iid: d.iid, to, pos: 'top' });
      }
    });

    function dropTarget(e) {
      const ghost = drag && drag.ghost;
      if (ghost) ghost.style.display = 'none';
      const under = document.elementFromPoint(e.clientX, e.clientY);
      if (ghost) ghost.style.display = '';
      const t = under && under.closest('[data-drop]');
      return t && t.dataset.drop ? t : null;
    }

    document.addEventListener('dblclick', (e) => {
      const el = e.target.closest('.card.own');
      if (el && (el.dataset.zone === 'hand' || el.dataset.zone === 'command')) playToFreeSpot(el.dataset.iid);   // Hand oder Commander-Zone
    });

    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) { st.openPile = null; renderPile(); return; }
      if (e.target.closest('#pile-modal') && !e.target.closest('.pile-dialog')) { st.openPile = null; renderPile(); return; }   // Klick daneben
      if (!e.target.closest('#table')) return;
      const ctr = e.target.closest('.ctr.own');
      if (ctr) { act({ a: 'counter', iid: ctr.closest('.card').dataset.iid, kind: ctr.dataset.ctr, d: 1 }); return; }
      const loy = e.target.closest('.stat.loy.own');
      if (loy) { act({ a: 'loy', iid: loy.closest('.card').dataset.iid, d: 1 }); return; }
      const dmg = e.target.closest('button[data-cmd]');
      if (dmg) { act({ a: 'cmdDmg', cmd: dmg.dataset.cmd, d: 1 }); return; }
      const cnt = e.target.closest('button[data-cnt]');
      if (cnt) { countBy(cnt.dataset.cnt, 1); return; }
      const mana = e.target.closest('button[data-mana]');
      if (mana) { act({ a: 'mana', color: mana.dataset.mana, d: 1 }); return; }
      if (e.target.closest('button[data-mana-clear]')) { act({ a: 'manaClear' }); return; }
      const storm = e.target.closest('button[data-storm]');
      if (storm) { act({ a: 'storm', d: Number(storm.dataset.storm) }); return; }
      if (e.target.closest('button[data-ui="tokens"]')) { openTokens(); return; }
      const more = e.target.closest('button[data-ui="more"]');
      if (more) { const r = more.getBoundingClientRect(); moreMenu(r.left, r.top - 4); return; }
      const b = e.target.closest('button[data-act]');
      if (b) { act({ a: b.dataset.act, n: 1 }); return; }
      if (e.target.closest('.pile.lib')) { if (libLong) { libLong = false; return; } act({ a: 'draw', n: 1 }); return; }   // langes Drücken öffnet stattdessen die Auswahl
      const p = e.target.closest('[data-pile]');
      if (p) { const [pid, zone] = p.dataset.pile.split(':'); st.openPile = { pid, zone }; renderPile(); }
    });

    document.addEventListener('contextmenu', (e) => {
      if (!e.target.closest('#table, #pile-modal, #lib-modal')) return;
      const ctr = e.target.closest('.ctr.own');
      if (ctr) { e.preventDefault(); act({ a: 'counter', iid: ctr.closest('.card').dataset.iid, kind: ctr.dataset.ctr, d: -1 }); return; }
      const loy = e.target.closest('.stat.loy.own');
      if (loy) { e.preventDefault(); act({ a: 'loy', iid: loy.closest('.card').dataset.iid, d: -1 }); return; }
      const dmg = e.target.closest('button[data-cmd]');
      if (dmg) { e.preventDefault(); act({ a: 'cmdDmg', cmd: dmg.dataset.cmd, d: -1 }); return; }
      const mana = e.target.closest('button[data-mana]');
      if (mana) { e.preventDefault(); act({ a: 'mana', color: mana.dataset.mana, d: -1 }); return; }
      const cnt = e.target.closest('button[data-cnt]');
      if (cnt) { e.preventDefault(); countBy(cnt.dataset.cnt, -1); return; }
      if (e.target.closest('[data-life-box]')) { e.preventDefault(); return; }   // Rechtsklick aufs Leben zählt runter (siehe pointerdown)
      const el = e.target.closest('.card.own');
      if (el) { e.preventDefault(); openMenu(e.clientX, e.clientY, cardMenu(el.dataset.iid, el.dataset.zone)); return; }
      // Gegnerkarte auf dem Spielfeld: nur „Kopie als Spielstein“ (Klon-Effekte)
      const other = e.target.closest('.bf .card[data-iid]:not(.morph-token)');
      if (other && other.dataset.iid) {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, [{ label: 'Kopie als Spielstein (bei dir)', icon: 'copy', run: () => act({ a: 'copy', iid: other.dataset.iid, ...freeMainSpot() }) }]);
        return;
      }
      if (e.target.closest('.pile.lib')) { e.preventDefault(); openMenu(e.clientX, e.clientY, libraryMenu()); }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeMenu(); closeFace(); closeTokens();if (st.openPile) { st.openPile = null; renderPile(); } }
      // Strg+Z = eigene letzte Aktion rückgängig (nicht beim Tippen in einem Eingabefeld)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && document.body.classList.contains('in-game')
        && !e.target.closest('input, textarea, select') && st.view && st.view.turn) { e.preventDefault(); st.act({ a: 'undo' }); }
    });

    // Mausrad über der eigenen Leiste (Hand): schiebt die Handkarten seitlich, die Seite selbst scrollt nie (Nutzerwunsch)
    document.addEventListener('wheel', (e) => {
      if (!document.body.classList.contains('in-game')) return;
      const bar = e.target.closest('#table .me-bar');
      if (bar) {
        const hand = bar.querySelector('.hand');
        if (hand && hand.scrollWidth > hand.clientWidth) hand.scrollLeft += (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX);
        e.preventDefault();
        return;
      }
      // sonst nur in Fenstern/Listen scrollen lassen, die selbst scrollen können
      if (!e.target.closest('.pile-modal, .log-pop, .ctx-menu, .me-strip, .ui-modal')) e.preventDefault();
    }, { passive: false });
  }

  // Große Vorschau beim Darüberfahren (für alle Karten mit Bild)
  function initPreview(box) {
    // Größe des Tischs beobachten (Fenster, Leisten, Zoom): Gegnerfelder und Zählerleiste neu einpassen
    const refit = () => {
      const t = document.getElementById('table');
      if (!t || t.hidden) return;
      // Automatik: Fenster wurde z. B. auf einen breiten Bildschirm gezogen → Ansicht neu wählen und neu zeichnen
      const was = document.body.classList.contains('view-side');
      if (st.view && (viewPrefs().layout === 'side') !== was) { render(t, st.view, st.players, st.meId); return; }
      fitMini(t); fitStrip(t); fitTapped(t); renderLogBar();
    };
    window.addEventListener('resize', refit);
    if (window.ResizeObserver) new ResizeObserver(refit).observe(document.getElementById('table'));
    document.addEventListener('mouseover', (e) => {
      if (document.body.classList.contains('dragging')) return;
      const el = e.target.closest('.card[data-img], .opp-name[data-img]');
      if (!el || !el.dataset.img ||!el.closest('#table, #pile-modal, #token-modal, #lib-modal, #reveal-modal, #mull-start, #mull-modal')) return;
      const backImg = el.dataset.back;
      box.innerHTML = `<img src="${esc(el.dataset.img)}" alt="">` + (backImg ? `<img src="${esc(backImg)}" alt="">` : '');
      box.classList.toggle('left', e.clientX > window.innerWidth / 2);   // Vorschau auf der anderen Seite als die Maus
      box.hidden = false;
    });
    document.addEventListener('mouseout', (e) => {
      const el = e.target.closest('.card[data-img], .opp-name[data-img]');
      if (el && !el.contains(e.relatedTarget)) box.hidden = true;
    });
  }

  function reset() { st.openPile = null; stopAim(); { const s = document.getElementById('arrow-layer'); if (s) s.remove(); } st.logOpen = false; renderLogPop(); { const lb = document.getElementById('log-bar'); if (lb) { lb.hidden = true; lb.innerHTML = ''; } } st.rollSeen = undefined; { const tb = document.getElementById('turn-bar'); if (tb) tb.innerHTML = ''; } renderPile(); closeMenu(); closeTokens(); closeFace(); dropModal('lib-modal'); dropModal('reveal-modal'); dropModal('mull-modal'); dropModal('mull-start'); st.peek = null; st.revealSeen = undefined; }

  return { render, initPreview, initInteractions, reset };
})();
