// Hilfe-Fenster: Bedienung des EDH Café auf einen Blick (Knopf „Hilfe“ in der Raumleiste und auf der Startseite).
window.OG = window.OG || {};

OG.help = (function () {
  const rows = (list) => `<table class="help-table">${list.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`;

  const html = () => `
    <div class="pile-dialog help-dialog">
      <div class="pile-dialog-head"><h2>${OG.icon('circle-question-mark')} So funktioniert das EDH Café</h2><button data-hclose>${OG.icon('circle-x')} Schließen</button></div>
      <div class="help-body">
        <section>
          <h3>Los geht's</h3>
          <p>Einer eröffnet einen Raum und schickt den <b>Einladungslink</b> (z. B. per Discord). Jeder wählt ein Deck – aus EDH Bakery oder als eingefügte Liste. Der Gastgeber klickt <b>„Spiel starten“</b>. Die App prüft keine Regeln: gespielt wird wie am echten Tisch, auf Ehrenwort.</p>
          <p><b>Goldfishing – allein testen:</b> Knopf auf der Startseite – Deck wählen, und das Spiel ohne Mitspieler startet sofort (Starthand, Mulligan, ein paar Züge). Goldfishing-Partien werden nicht gespeichert, eine unterbrochene echte Partie bleibt also zum Fortsetzen erhalten. Aus EDH Bakery („Im Café spielen“) ist das Deck schon gewählt.</p>
          <p class="muted">Der Gastgeber sollte sein Fenster offen lassen. Lädt er neu oder fliegt raus, kann er die Partie auf der Startseite mit <b>„Fortsetzen“</b> wiederherstellen; die anderen verbinden sich dann automatisch neu (bis zu 2 Minuten) oder treten mit demselben Namen wieder bei.</p>
        </section>
        <section>
          <h3>Karten</h3>
          ${rows([
            ['<b>Ziehen</b> mit der Maus', 'Karte auf Spielfeld, Hand, Bibliothek, Friedhof, Exil oder Commander-Zone legen. Auf dem Spielfeld rastet sie in halben Kartenschritten ein (seitlich und in der Höhe halb überlappen möglich, nie genau übereinander); mit <kbd>Alt</kbd> frei ablegen.'],
            ['<b>Klick</b>', 'Spielfeldkarte tappen/enttappen · Bibliothek: 1 Karte ziehen (<b>lange drücken</b> = Anzahl wählen) · Friedhof/Exil: alle Karten ansehen (auch beim Gegner)'],
            ['<b>Doppelklick</b>', 'Handkarte oder Commander ausspielen (Länder kommen automatisch in die Länderreihe)'],
            ['<b>Rechtsklick</b>', 'Menü mit allem Weiteren: Zonen, Marken, Kopie als Spielstein, Morph, Karte umdrehen, allen zeigen …'],
            ['<b>Maus darüber</b>', 'Karte groß am Rand ansehen – auch die kleinen Karten der Gegner'],
            ['<b>Mausrad</b> über deiner Hand', 'Hand seitlich verschieben, wenn nicht alle Karten Platz haben (die Seite selbst scrollt nie)'],
          ])}
        </section>
        <section>
          <h3>Bibliothek (Rechtsklick)</h3>
          ${rows([
            ['Oberste Karten ansehen', 'Scry/Surveil: für jede Karte Oben, Unten, Hand oder Friedhof wählen'],
            ['Durchsuchen', 'Tutor mit Namensfilter, danach wird gemischt'],
            ['Mulligan', 'Zu Beginn erscheint ein Fenster „Deine Starthand“ mit deinen 7 Karten groß: Behalten oder Mulligan (7 neue Karten). Bis du behältst, kannst du keine Karten spielen. Der erste Mulligan ist frei; beim Behalten wählst du so viele Karten zum Unterlegen, wie du Mulligans genommen hast, minus eins. Nach dem Behalten gibt es keinen Mulligan mehr.'],
            ['Manifest / Cloak', 'Oberste Karte verdeckt als 2/2 aufs Feld'],
            ['Oberste Karte allen zeigen', 'alle sehen sie in einem Fenster'],
          ])}
        </section>
        <section>
          <h3>Zähler</h3>
          ${rows([
            ['Leben', 'Schmale Leiste ganz links: <b>Klick +1, Rechtsklick −1</b>, gedrückt halten zählt in 5er-Schritten (links hoch, rechts runter)'],
            ['Gift, Storm, Energie, Erfahrung', 'Felder darunter (nur Symbol + Zahl, Name im Tooltip): Klick +1, Rechtsklick −1. Storm gilt für alle und springt beim Zugwechsel auf 0.'],
            ['Mana-Pool', 'Mana-Symbole in der Leiste links – Klick +1, Rechtsklick −1, × leert. Leert sich beim Zugwechsel; die anderen sehen deinen Pool.'],
            ['Marken', 'Rechtsklick auf Spielfeldkarte → Marke dazu. Danach auf der Plakette: Klick +1, Rechtsklick −1'],
            ['Stärke/Widerstand', 'Rechts unten auf jeder Kreatur (auch bei den Gegnern). +1/+1- und −1/−1-Marken sind eingerechnet: grün = stärker, rot = schwächer als aufgedruckt. Andere Effekte (z. B. „bis Ende des Zuges +3/+3“) rechnet die App nicht mit.'],
            ['Kartentypen im Friedhof', 'Neben jedem Friedhof (deinem und bei den Gegnern) steht, wie viele verschiedene Kartentypen darin liegen – z. B. für Delirium; Maus darüber zeigt welche. In der Leiste links (Fingerabdruck-Symbol) steht die Zahl für <b>alle Friedhöfe zusammen</b>, doppelte Typen zählen einmal – das ist der Wert für Tarmogoyf. Doppelseitige Karten zählen nur mit der Vorderseite, Abenteuer-Karten nur als Kreatur, Split-Karten mit beiden Hälften.'],
            ['Loyalität','Dunkles Schild rechts unten auf Planeswalkern, startet beim aufgedruckten Wert. Bei deinen: Klick +1, Rechtsklick −1.'],
            ['Commander-Schaden', 'In der Kopfzeile jedes Gegners ⚔ (neben den Lebenspunkten): Schaden, den dir sein Commander gemacht hat. Klick +1 (zieht 1 Leben ab), Rechtsklick −1. Ab 21 rot.'],
            ['Spielsteine', 'Knopf mit dem Quadrat-Plus in der Leiste links: suchen, Schnellwahl oder zuletzt benutzt; Anzahl einstellbar'],
            ['Monarch / Initiative', 'Bist du Monarch oder hast die Initiative, steht das golden direkt unter deinen Lebenspunkten; bei den Gegnern in der Kopfzeile. Werden oder abgeben über den Knopf „…“ unten in der Leiste links. Als Monarch erinnert dich „Zug beenden“ an die Karte, die du am Ende deines Zuges ziehst (mit Knopf „Karte ziehen und Zug beenden“).'],
            ['Enttappen, Spielstein, Monarch/Initiative', 'Symbol-Knöpfe unten in der Leiste links (Pfeil = alles enttappen, Quadrat-Plus = Spielstein, … = Monarch/Initiative/von dir aus zielen). Ziehen: Klick auf deine Bibliothek, lange drücken = mehrere.'],
          ])}
        </section>
        <section>
          <h3>Ziel-Pfeile (Fähigkeiten und Zauber)</h3>
          ${rows([
            ['Von einer Karte', 'Rechtsklick auf deine Karte (Spielfeld oder Commander-Zone) → „Auf Ziel zeigen“, dann das Ziel anklicken'],
            ['Zauber aus der Hand', 'Rechtsklick auf die Handkarte → „Zauber auf Ziel richten“ – der Pfeil startet bei dir, der Kartenname steht daneben'],
            ['Von dir selbst', 'Knopf „…“ in der Leiste links → „Von mir aus zielen“ (z. B. für Embleme)'],
            ['Ziele', 'jede Karte auf einem Spielfeld oder ein Spieler (Kopfzeile eines Gegners, deine Leiste). Esc bricht ab.'],
            ['Weg damit', 'Knopf „Pfeile weg“ oben oder automatisch beim Zugwechsel. Jeder Spieler hat seine Farbe.'],
          ])}
        </section>
        <section>
          <h3>Zug, Würfel (oben in der Leiste), Protokoll (unten)</h3>
          ${rows([
            ['Zug beenden', 'Der nächste Spieler ist dran; der aktive Spieler ist lila umrandet. Storm und Mana-Pools werden geleert.'],
            ['Rückgängig', 'Knopf oben oder <kbd>Strg</kbd>+<kbd>Z</kbd>: nimmt deine letzte Aktion zurück (mehrmals möglich) – aber nur, solange seitdem niemand sonst etwas gemacht hat. Nach Mischen, Würfeln, Mulligan, Scry/Suche oder Aufdecken geht es nicht mehr zurück. Alle sehen es im Protokoll.'],
            ['Protokoll', 'Eigene Leiste ganz unten: so viele der letzten Aktionen, wie in die Breite passen, die neueste links. Klick klappt die letzten 50 auf, Esc klappt zu. Verdeckte Karten werden nie genannt.'],
            ['Würfeln', 'W6, W20, Münze oder zufälliger Startspieler – alle sehen das Ergebnis'],
          ])}
        </section>
        <section>
          <h3>Ansicht</h3>
          ${rows([
            ['Gegner oben / seitlich', 'Knopf „Ansicht“ oben. Seitlich passt für sehr breite Bildschirme (Ultrawide): die Gegner stehen rechts untereinander, ihre Karten werden größer. Ohne eigene Wahl entscheidet die App nach der Fenstergröße.'],
            ['Gegner am Zug vergrößern', 'Wer dran ist, bekommt doppelt so viel Platz (abschaltbar im selben Menü)'],
            ['Karten der Gegner', 'Getappte Karten sind abgedunkelt und tragen ein Dreh-Symbol. Gleiche Karten (z. B. 5 Goblin-Spielsteine) liegen als eine Karte mit „×5“ – getappte und ungetappte getrennt, Karten mit Marken immer einzeln.'],
            ['Commander der Gegner','Maus auf den Namen in der Kopfzeile zeigt den Commander groß. Spielt er ihn aus, liegt er normal auf dem Spielfeld.'],
          ])}
        </section>
        <section>
          <h3>Was die anderen sehen</h3>
          <p>Deine Hand und deine Bibliothek sieht niemand außer dir – sie werden gar nicht erst verschickt, nur die Anzahl. Morph-/Manifest-Karten sehen die anderen nur als Spielstein. Wenn du deine Bibliothek ansiehst oder durchsuchst, steht das bei den anderen im Kopf.</p>
        </section>
      </div>
    </div>`;

  function open() {
    let m = document.getElementById('help-modal');
    if (!m) { m = document.createElement('div'); m.id = 'help-modal'; m.className = 'pile-modal'; document.body.appendChild(m); }
    m.innerHTML = html();
    m.hidden = false;
    m.onclick = (e) => { if (e.target === m || e.target.closest('[data-hclose]')) m.remove(); };
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { const m = document.getElementById('help-modal'); if (m) m.remove(); } });

  return { open };
})();
