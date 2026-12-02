# EDH Café
Name: **EDH Café** (Nutzerwunsch 2026-12-02), Untertitel „Gemeinsam am Tisch, auch online“, solange nur der Test steht mit Etikett „Verbindungstest“ in der Kopfzeile. Bezug zur Schwester-App **EDH Bakery**: In der Bäckerei werden die Decks gebacken, im Café spielt man sie gemeinsam. Symbol: Lucide `coffee` in Lila #7a4fd0 (wie der Donut der Bakery). Der Projektordner heißt weiterhin `edh-onlinegame`. **Online:** GitHub-Repo `enika44/edh-cafe` (öffentlich, Branch `main`, GitHub Pages aus dem Hauptordner) → https://enika44.github.io/edh-cafe/ (seit 2026-12-02). Git-Absender nur in diesem Repo: `enika44` mit GitHub-noreply-Adresse (wie bei EDH Bakery). Jede weitere Veröffentlichung (push) nur nach ausdrücklicher Rückfrage. Idee für später: Knopf „Im Café spielen“ in der Bakery.

Virtueller Spieltisch für Magic: The Gathering **Commander (EDH)**, auf dem 3–4 Freunde von zuhause aus gemeinsam spielen.
Der Nutzer programmiert nicht selbst: Erklärungen auf Deutsch, ohne Fachjargon. Kritisch beraten, Unsicherheiten offen benennen.
Nie eigenständig zu GitHub hochladen (commit/push/Pages), vorher immer ausdrücklich fragen.

## Zweck und Abgrenzung (geklärt 2026-12-02)
- **Virtueller Tisch ohne Regelprüfung.** Die App bewegt nur Karten und Zähler, die Regeln kennt sie nicht; gespielt wird auf Ehrenwort. Eine automatische Regelprüfung ist bewusst ausgeschlossen (viel zu groß).
- **Warum ein eigener Tisch, obwohl es Untap.in, playEDH, Cockatrice usw. gibt:** (1) Decks direkt aus der Schwester-App **EDH Bakery** übernehmen, (2) einfacher und **ohne Konto/Anmeldung**.
- **Kein Nachbau** eines bestehenden Programms: keine Oberfläche, Grafiken oder Namen von MTG Arena, Cockatrice, Untap & Co. Eigenes Design im Stil von EDH Bakery.
- **Nur PC/Laptop** (Nutzerwunsch: am Handy ist der Bildschirm zu klein). Keine Handy-Optimierung. Mindestbreite etwa 1280 px.
- **Mitspieler:** 3–4, verteilt übers Internet. Sprache läuft **extern (Discord o. Ä.)**, kein Sprach- oder Videochat in der App.

## Umfang Version 1
1. **Grundtisch:** Deck laden, mischen, ziehen, eigene Hand (nur für den Besitzer sichtbar), Karten ausspielen und frei auf dem eigenen Spielfeld verschieben, tappen/enttappen, Friedhof, Exil, Commander-Zone (inkl. Commander-Steuer), Lebenspunkte (Start 40).
2. **Marken & Zähler:** Spielsteine (Tokens) erzeugen, Marken auf Karten (+1/+1 usw.), Gift, Commander-Schaden pro Gegner.
3. **Bibliothek-Aktionen:** oberste X ansehen (Scry), Bibliothek durchsuchen (Tutor) mit anschließendem Mischen, Mulligan, Karte aufdecken/allen zeigen.

Später (nicht Version 1): Chat und Spielprotokoll, Rückgängig, Zuschauer, Spielstand speichern/fortsetzen, Zufallswerkzeuge (Würfel, Münze), Karten zwischen Spielern übergeben (Kontrolle wechseln).

## Architektur (Entscheidungen)
- Wie EDH Bakery: **reines HTML/CSS/JavaScript, kein Build-Schritt, kein Node** (auf dem PC nicht installiert), klassische `<script>`-Tags, globaler Namensraum (geplant `window.OG`). Online über **GitHub Pages**.
- **Kein eigener Server, keine Anmeldung.** Die Browser verbinden sich **direkt miteinander** (WebRTC) über die Bibliothek **PeerJS** (per CDN, feste Version). Für den Verbindungsaufbau nutzt PeerJS seinen kostenlosen öffentlichen Vermittlungsdienst; danach laufen die Spieldaten direkt zwischen den Geräten.
- **Raum-Prinzip:** Wer ein Spiel eröffnet, ist **Gastgeber** und bekommt einen kurzen Raum-Code, den die anderen eingeben (oder per Link öffnen).
- **Der Gastgeber führt den Spielstand** (Sternform: alle reden nur mit dem Gastgeber). Mitspieler schicken Aktionen („ziehe 1 Karte“), der Gastgeber prüft nur die Zuständigkeit (eigene Karten), wendet sie an und schickt jedem den neuen Stand.
  - **Verdeckte Infos:** Handkarten und Bibliotheksreihenfolge bekommt nur ihr Besitzer zugeschickt; die anderen sehen nur Anzahlen. Ehrlicher Hinweis: Der Gastgeber-Browser kennt technisch alles, gegen Schummeln durch einen Technik-Profi schützt das nicht. Unter Freunden reicht das.
  - Verlässt der Gastgeber das Spiel, endet es für alle (später ggf.: Stand speichern und fortsetzen).
- **Kartendaten und Bilder:** von **Scryfall** (wie EDH Bakery), Bilder direkt von Scryfall geladen, nicht kopiert. Jeder Browser lädt die Bilder selbst; über die Verbindung gehen nur Karten-IDs.
- **Deck-Import:** (a) Deckliste einfügen (Moxfield-/MTGO-Text, Parser aus EDH Bakery übernehmen), (b) Decks direkt aus EDH Bakery. EDH Bakery und dieses Spiel liegen beide unter `enika44.github.io` und teilen sich damit den Browser-Speicher (`localStorage`); das Spiel könnte die gespeicherten Bakery-Decks (`da.*`-Schlüssel) also direkt lesen. Wie genau, wird bei der Umsetzung geprüft (Format der Bakery-Schlüssel darf sich dann nicht unbemerkt ändern).
- **Design:** dunkel als Standard, Symbole **Lucide** wie in EDH Bakery, keine Emojis in der Oberfläche.

## Bekannte Risiken
- **Verbindung klappt nicht bei jedem Internetanschluss.** Manche Router/Mobilfunk-Anschlüsse verhindern direkte Verbindungen; dafür bräuchte es einen Weiterleitungsdienst (TURN), den es kostenlos kaum zuverlässig gibt. Wie oft das bei der Gruppe passiert, ist unbekannt, deshalb **zuerst ein Verbindungstest** mit allen Mitspielern. Notlösung später: eigener Weiterleitungsdienst auf dem angedachten Raspberry Pi.
- Der öffentliche PeerJS-Vermittlungsdienst ist kostenlos und ohne Zusage; fällt er aus, kann man vorübergehend keine Räume eröffnen.
- Großer Umfang: Version 1 ist trotz Beschränkung ein mehrwöchiges Projekt in Etappen.

## Etappenplan
1. Verbindungstest: Raum eröffnen/beitreten, Spielernamen, Lebenspunkte live geteilt. Mit der echten Gruppe testen.
2. Deck-Import (Text + EDH Bakery) und Kartendaten von Scryfall.
3. Spieltisch-Ansicht: eigenes Feld groß, Gegner kleiner, Zonen, Hand.
4. Grundaktionen (ziehen, ausspielen, tappen, Zonen wechseln, Lebenspunkte, Commander-Zone).
5. Marken, Tokens, Gift, Commander-Schaden.
6. Bibliothek-Aktionen (Scry, Tutor, Mulligan, Aufdecken).
7. Feinschliff, GitHub Pages (nur nach Rückfrage).

## Dateien
- `index.html`: Seitengerüst (Startseite: Name, Raum eröffnen/beitreten; Raumansicht). Lädt PeerJS **1.5.4** von unpkg.
- `css/style.css`: dunkles Design mit den Farbwerten von EDH Bakery, `body` mindestens 960 px breit (nur PC).
- `js/icons.js`: Lucide-Symbole (`OG.icon`, `<i data-icon>`). Achtung: Die Symbole hat Claude ausgesucht und eingetragen, nicht der Nutzer (anders als bei EDH Bakery), bei Bedarf austauschen.
- `js/net.js`: Verbindung. `OG.host(name, cb)` / `OG.join(code, name, cb)`, Raum-Code aus 5 Zeichen (ohne 0/O/1/I), PeerJS-Name `edh-og-<CODE>`, höchstens 4 Spieler. Nachrichten: `hello`, `welcome`, `state`, `life`, `ping`/`pong`, `reject`. Der Gastgeber misst alle 3 s die Laufzeit und ermittelt den Verbindungsweg (`lokal`/`direkt`/`umweg` = TURN) über `getStats()`. Rückkehrer (gleiche Kennung `og.client.v1` in `sessionStorage`, also gleicher Tab nach Neuladen) bekommen ihren Platz zurück.
- `js/parser.js`: **Kopie** von `deckanalyse/js/parser.js` (nur `DA` → `OG`), `OG.parseDeckList(text)`. Bei Änderungen in der Bakery ggf. nachziehen.
- `js/scryfall.js`: abgespeckte Fassung der Bakery-Datei, `OG.scryfall.resolveEntries()`: genaue Druckversion bei Edition + Nummer (eigenes Kartenbild), sonst nach Namen, dann unscharfe Suche (Tippfehler). Max. 2 Anfragen/s. Eigener Cache `og.cardcache.v1` (7 Tage, nicht mit der Bakery geteilt, weil andere Felder).
- `js/deck.js`: `OG.deck`. `bakeryDecks()` liest `da.decks.v1` der Bakery **nur lesend** (Felder `name`, `text`, `commander`, `partner`); `build(text, {name, commanders})` → fertiges Deck; Commander-Erkennung: Vorgabe aus der Bakery → Abschnitt „Commander“ → MTGO-Format (letzter Block nach Leerzeile, 1–2 legendäre Kreaturen) → sonst wählt der Spieler. Kartenzahl ≠ 100 und nicht gefundene Karten sind nur Hinweise (keine Regelprüfung). Zuletzt verwendetes Deck in `og.lastdeck.v1`. `forNetwork(deck)`: Name, Commander (ID, Name, Bild-Adressen), Bibliothek als `[{id, qty}]` ohne Commander.
- Netz-Nachricht `deck {deck}` (oder `null` = kein Deck): Der Gastgeber prüft die Daten (Scryfall-IDs, Bilder nur von `cards.scryfall.io`, höchstens 250 Einträge), **behält die volle Liste** für den späteren Spieltisch und verteilt an alle nur Name, Commander und Kartenzahl.
- `js/game.js`: `OG.game` – Spielstand, **nur beim Gastgeber**. `create(players)`: jede Karte bekommt eine Nummer (`iid`), Commander in die Commander-Zone, Bibliothek mit `crypto.getRandomValues` gemischt, 7 Startkarten auf die Hand (Mulligan kommt in Etappe 6). `viewFor(game, spielerId)`: was dieser Spieler sehen darf: eigene Hand mit Karten, fremde Hände und alle Bibliotheken nur als Anzahl. Spielfeld-Einträge `{iid, x, y, tapped}`, x/y als Anteil (0..1) der Feldgröße. `v` zählt Änderungen.
- `js/table.js`: `OG.table.render()` zeichnet den Tisch: oben die Gegner in Sitzreihenfolge (Leben, Anzahlen Hand/Bibliothek/Friedhof/Exil, Commander, verkleinertes Spielfeld), unten links eigene Leben/Commander-Zone/Bibliothek/Friedhof/Exil, rechts das eigene Spielfeld, darunter die Hand. Eigene Kartenrückseite (lila mit Kaffeetasse, bewusst nicht die echte Magic-Rückseite). Große Kartenvorschau beim Darüberfahren (bei doppelseitigen Karten beide Seiten). Der Tisch passt sich der Fensterhöhe an (getestet mit 1600×950).
- Netz: `state` enthält jetzt pro Empfänger `game` (= `viewFor` für genau diesen Spieler); Verbindungswerte (Laufzeit, Weg) kommen getrennt als kleine `net`-Nachricht alle 3 s, damit der Tisch nicht ständig neu gezeichnet wird. Gastgeber: `startGame()` (alle verbundenen Spieler mit Commander spielen mit, der Rest schaut zu), `endGame()` (zurück in den Vorraum, Leben auf 40, Decks bleiben gewählt). Deck-Karten tragen jetzt auch Name und Bild-Adressen mit.
- `js/app.js`: Oberfläche: Verbindungstest + Deckwahl im Raum + „Spiel starten“ (nur Gastgeber) / „Spiel beenden“ (Bakery-Liste, „zuletzt im Café“, Liste einfügen, Commander/Partner per Auswahlfeld änderbar). Spielerkarten zeigen Commander-Bilder. Name gespeichert in `og.name.v1`. Einladungslink `?raum=CODE` (nur online, nicht bei file://).
- `tools/testserver.ps1` + `.claude/launch.json`: lokaler Testserver (http://localhost:8765/) nur zum Ausprobieren durch Claude. PeerJS lädt in der Vorschau per file:// nicht. Per Doppelklick im normalen Browser sollte `index.html` funktionieren (nicht geprüft).

## Stand
- 2026-12-02: Idee geklärt, Plan und diese Datei angelegt.
- 2026-12-02: **Etappe 1 (Verbindungstest) gebaut** und lokal mit zwei Browser-Tabs geprüft: Raum eröffnen, per Link beitreten, Lebenspunkte live in beide Richtungen, Neuladen behält den Platz, Gastgeber geht → Mitspieler bekommt Meldung, falscher Code → verständliche Meldung. **Noch nicht geprüft: Verbindung über das echte Internet zwischen verschiedenen Haushalten.** Seit 2026-12-02 online (siehe oben). **2026-12-02: Test mit Freunden an verschiedenen Standorten erfolgreich, Verbindungsweg „direkt“** (laut Nutzer). Das größte technische Risiko ist für diese Gruppe damit ausgeräumt; der Umweg-Dienst (TURN) wird nicht gebraucht. 
- 2026-12-02: **Etappe 2 (Deck-Import) gebaut** und lokal mit zwei Tabs geprüft: eingefügte Liste mit Abschnitten, MTGO-Format mit zwei Partnern am Ende, Tippfehler wird korrigiert, unbekannte Karte gemeldet, Bakery-Deck (nachgestellt) mit vorgegebenem Commander, Partner nachträglich gewählt, Commander-Bilder erscheinen beim anderen Spieler. Online mit echten Bakery-Decks geprüft (2 Decks, im eingebauten Browser in der Bakery gespeichert): beide in der Liste, je 100 Karten, Commander richtig, keine fehlenden Karten.
- 2026-12-02: **Etappe 3 (Spieltisch-Ansicht) gebaut** und lokal mit zwei Tabs geprüft: Start, Kartenzahlen stimmen (Bibliothek = Deck − Commander − 7), fremde Handkarten werden nicht übertragen, Commander-Zone, Lebenspunkte im Spiel kommen beim Gegner an, „Spiel beenden“ führt beide zurück in den Vorraum. Spielfeld mit Karten (auch getappt) und die Vorschau nur mit künstlich eingesetztem Stand geprüft, weil man Karten erst ab Etappe 4 bewegen kann. Bekannte Grenzen: verlässt der Gastgeber die Seite, ist die Partie weg; das Gegnerfeld ist breiter als das eigene, Positionen wirken dort etwas gestreckt. Nächste Etappe: 4 (Grundaktionen).
- Hinweis aus dem Code-Wissen (nicht geprüft): PeerJS 1.5 bringt in seiner Grundeinstellung neben Google-STUN auch eigene kostenlose TURN-Weiterleitungen mit. Das könnte das Router-Risiko abmildern; wie zuverlässig die sind, ist unbekannt. Der Test zeigt es pro Spieler („über Umweg“).
