# StarColony

Interaktive Weltraum- und Koloniesimulation (Web-App, TypeScript + Canvas).

Ablauf: **Sonnensystem** prozedural erzeugen → Planeten anklicken →
Planetenoberfläche wird mit der **parametertreu analysierten Dwarf-Fortress-
Weltgenerierung** erzeugt → Landeplatz auf der Weltkarte wählen (Embark-artig)
→ lokale Strategiekarte (48×48 aus dem Eltern-Tile) → Kolonie aufbauen
(Minen, Fabriken, Kraftwerke, Lager, Wohngebäude) mit Ressourcenförderung,
Produktion und Energiebilanz. Spielstand per JSON-Datei + Browser-Speicher.

## Starten

```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm test           # alle Modultests (Vitest)
npm run build      # Produktions-Build nach dist/
```

## Architektur (modular)

```
src/core/      rng.ts (Seed-Ableitung, 4 Streams wie DF-UI), util.ts
src/system/    starSystem.ts — Sterne/Planeten/Monde, deterministisch
src/galaxy/    galaxy.ts — Galaxie-Seed, 48 Systeme (Spiralarme), Hyperraum-Links,
               Entdeckung/Scan, Routen/Reisezeit; galaxySession.ts — Mehrsystem-
               Sitzung (Stash/Restore, Lazy-Generierung, Uhr-Ankunft, Tick)
src/planet/    planetAdapter.ts — Planet -> DF-Weltgen-Parameter + Seeds
src/worldgen/  params.ts (DF-Schema + exakte Presets), fields.ts (Feldkern,
               Schnittstelle FieldGenerator), biomes.ts, hydrology.ts
               (Priority-Flood, Flow Accumulation, Seen, Flussnetz),
               rivers.ts (Kompat-Fassade), geology.ts (DF-Gesteinsliste),
               rejection.ts (24 DF-Gründe), validation.ts (Welt-Validator),
               landing.ts (Landeignung + Teilscores),
               regions.ts/namePools.ts (benannte Regionen),
               pois.ts/poiDefs.ts (POIs, rein visuell),
               mapImport.ts (optionaler Höhenkarten-Import),
               generator.ts (DF-Phasen-Treiber + Rejection-Schleife)
src/local/     localMap.ts — Tile-Expansion der Embark-Karte (konsistent),
               ecology.ts — lokale, rein visuelle Ökologieschicht
src/colony/    simulation.ts — Gebäude, Energie, Produktion, Ticks
src/time/      simulationClock.ts — globale Simulationsuhr, Tag/Nacht,
               Jahreszeiten (Rotation/Kepler/Achsneigung), Tagesgrenzen
src/save/      savegame.ts — vollständiger Spielstand (JSON)
src/ui/        galaxyView3d.ts (Three.js-3D-Galaxiekarte), galaxyView.ts (2D-Fallback),
               systemView.ts, systemView3d.ts (Three.js-Sonnensystem),
               orbitView3d.ts (Three.js-Orbit), worldView.ts, colonyView.ts (Canvas),
               tileset.ts (CrunchyTile-Blob-Autotiling über Layer-Stapel),
               landscape.ts (Landschafts-Deko + Profil aus den Landeplatz-Feldern),
               camera.ts (Zoom/Schwenk für Welt- und Kolonieansicht),
               zlevels.ts (Höhen-Ebenen −3…+5 der Koloniekarte),
               resources.ts (Erz-Stufen für die Ressourcen-Hervorhebung)
src/main.ts    App-Steuerung, Panels, Speichern/Laden
tests/         rng, params, biomes, worldgen, hydrology, system,
               local/colony/save, tileset, landscape, camera, local-water,
               zlevels, resources
public/tilesets/  Oberflächen-Sheets (CC0) + manifest.json
tools/         generate-tilesets.mjs — Sheets aus CrunchyTile-Presets erzeugen
```

## Globale Simulation & Zeit (Phase 1)

Eine zentrale, deterministische **Simulationsuhr** (`GameState.simTime.days`,
`src/time/simulationClock.ts`) läuft unabhängig von der aktiven Ansicht in
festen 50-ms-Schritten: Pause / ×1 / ×2 / ×3 entsprechen 0 / 1 / 2 / 3
simulierten Tagen pro Sekunde. Jede überschrittene Tagesgrenze löst den
Tages-Scheduler für **alle** Kolonien aus (Transporte → Kolonie-Tick → Zonen
→ Orbit-Nachschub); „Nächster Tag“ springt auf dieselbe Grenze und nutzt
denselben Pfad. Die globale Zeit wird im Spielstand gespeichert; Alt-Spielstände
ohne `simTime` starten beim höchsten Kolonien-Tick (Migrationsregeln:
[`docs/SAVE_SCHEMA.md`](docs/SAVE_SCHEMA.md)).

Alle Ansichten lesen nur noch diese Uhr: Sonnensystem (Kepler-Bahnen, Achse,
Rotation, Monde) und Orbit (Rotation, Wolken, Monde) leiten ihre Bewegung aus
`simDays` ab, Weltkarte/Bauplatz nutzen sie für Fahrzeuge und Shuttles. Aus
Planetenrotation (deterministisch je Seed/Planet), Umlaufbahn (Kepler
`T = a^1,5 Jahre`) und Achsneigung werden **Tag/Nacht** (lokale Sonnenzeit,
Tageslicht) und **Jahreszeiten** (Frühling/Sommer/Herbst/Winter, Jahr,
Einstrahlungsfaktor) berechnet und in der Topbar, im Kolonie-Panel/der
Verwaltung, in den Orbit-/Welt-Panels sowie als dezente Tag/Nacht- und
Klima-Tönung der Bauplatzkarte sichtbar gemacht.

## Galaxie & Erforschung (Phase 2)

Der Spielstand enthält eine deterministische **Galaxie** (`GameState.galaxy`,
`src/galaxy/galaxy.ts`) mit 48 Systemen auf vier Spiralarmen, Hyperraum-
Verbindungen, Entdeckungs-/Besuchszustand und optional einer laufenden Reise.
Jedes System hat einen Seed; das Heimatsystem nutzt den Start-Seed. **Lazy
Generation:** Volle Sonnensysteme, Planetenoberflächen und Kolonien werden
erst beim Besuch erzeugt und dann unter `GameState.systemStates` gespeichert
(Entscheidung Phase 2: 48 Systeme, ferne Systeme abstrahiert, besuchte/aktive
voll simuliert). Nicht aktive Systeme laufen mit der globalen Uhr weiter
(Handel, Kolonien, Zonen, Orbit).

Die **3D-Galaxiekarte** (`src/ui/galaxyView3d.ts`, Three.js) zeigt echte
3D-Sternkugeln mit Leucht-Sprites, Verbindungen, HTML-Labels (nur für
entdeckte Systeme), Auswahl-/Standortringe, Reiseroute und Schiff; Kamera
Pan/Zoom, Doppelklick startet Reise oder öffnet per Fokusübergang das
bestehende 3D-Sonnensystem. Ohne WebGL greift die 2D-Karte (`galaxyView.ts`).
Reisen sind nur zu entdeckten Systemen über Hyperraum-Links möglich
(Tempo 2,5 Lj/Tag auf der globalen Uhr, Ankunft schaltet das Zielsystem
aktiv); nach Ankunft werden Nachbarn und Systeme in Scan-Reichweite
(85 Lj) entdeckt. Alt-Spielstände ohne Galaxie werden aus dem bisherigen
System-Seed migriert (Heimatsystem = bisheriges System).

## Oberflächen-Tilesets (CrunchyTile, CC0)

Welt- und lokale Karte zeichnen Texturen statt Farbflächen: 11 Sheets
(Ozean, Flachwasser, Strand, Plains, Wüste, Gletscher, Tundra, Sumpf, Wald,
Hügel, Berge) aus den Overhead-Presets von https://crunchytile.com,
als transparent geränderte Layer gestapelt (jeder Biotop-Stapel in
`src/ui/tileset.ts`, nach dem `WORLD_STACK`-Prinzip der Website), Blob-47-
Autotiling plus Varianten- und Spiegelungs-Hash gegen Wiederholung.
Neu erzeugen (Module werden von crunchytile.com gecacht):

```bash
node tools/generate-tilesets.mjs   # schreibt public/tilesets/*.png + manifest.json
```

Alles Generierte ist CC0 (siehe `public/tilesets/README.txt`). Fallback:
Zellen < 8 px oder noch nicht geladene Sheets zeichnen die alten Biom-Farbflächen.

Wasser am Landeplatz wird lokal sichtbar: Flüsse als Mäander (inkl.
Durchfluss von/zu Fluss-Nachbartiles), Seen als Teich um die Tile-Mitte
(relatives See-Level + Radius) bzw. Ufer-Ellipse bei See-Nachbarn, Ozean
über Höhen-Schwelle plus Uferstreifen bei Ozean-Nachbarn (`localMap.ts`).

**GUI der Kolonieansicht** (nach Skizze): links das **Baumenu** (alle
Gebäudetypen mit Kosten/Grundfläche, darunter Werkzeuge
Straße/Logistikroute/Abriss + Ressourcen-Overlay), rechts Boxen
**Karte** (Zoom + Ebenen durchschalten), **Zelle** (Boden/Ressourcen/
Gebäude zur Mausposition), **Spielgeschwindigkeit** (Pause/×1/×2/×3
+ Nächster Tag, ganz oben über der Karten-Box) und **Kontext** (erscheint kontextbezogen — am
Logistikzentrum dessen Routing-Schalter für Export/Import).
Oben in der Kopfleiste steht bei mehreren Kolonien ein
**Kolonie-Pulldown** zum Auswählen der jeweiligen Kolonie.

Gebäude brauchen neben Energie auch **Personal** (Bevölkerung):
Kraftwerk 2, Hydroponik 3, Mine 2, Fabrik 4, Logistikzentrum 2
(Wohnhaus/Lager sind passiv). Die Zuteilung erfolgt priorisiert
(Kraftwerk → Hydroponik → Mine → Fabrik → Logistik, dann
Bau-Reihenfolge); unbesetzte Gebäude arbeiten nicht (keine Energie/
Förderung/Produktion/Nahrung, kein Hub-Bonus) und zeigen ein ⚠-Badge.
Personal-Stand („5/11 · ⚠ 2 unbesetzt“) steht im Kolonie-Panel —
Bevölkerungswachstum (Wohnhäuser + Nahrung) besetzt sie nach und nach.

Die Kopfzeile zeigt je Ressource Bestand **und Tagesbilanz**
(„Erz 97+4“, grün +, rot −, inkl. Handels-Vorschau des
Versorgungsnetzes). Auch im Kolonie-Panel als „Tagesbilanz
(ohne Handel)“.

Jede Kolonie startet mit **150 Erz · 80 Güter · 100 Nahrung**
(Basis-Lager 300). Das **Koloniezentrum** (3×3, passiv) ist das
Pflicht-Erstgebäude der allerersten Kolonie des Planeten und ihre
Hauptstadt — es darf pro Planet **nur einmal** gebaut werden
(planetweite Prüfung inkl. Geisterbild-Rot + Meldung) und gibt
**+2 Nahrung/Tag** passiv; übrige Gebäude sind erst danach freigeschaltet
(Palette gesperrt, Platzierung abgelehnt). Jede weitere Kolonie wird
stattdessen über einen **Außenposten** (2×2, passiv, Pflicht-Erstgebäude)
gegründet und gibt **+1 Nahrung/Tag** passiv. Auf der Weltkarte trägt die
Hauptstadt einen Goldstern; Panel/Pulldown beschriften Hauptstadt bzw.
Außenposten. Bei **Pause** (Stufe 0) stehen auch Fahrzeuge und Shuttles
still — die Anzeige-Uhr läuft nur mit der Spielgeschwindigkeit (×1–×3).
Warn-Ausrufezeichen an Gebäuden bleiben; zusätzlich gibt es ein zentrales
**Meldungsfenster** (Panel „⚠️ Meldungen“: Nahrung, Energie, Lager,
Wohnraum, Gründungsstatus + je Gebäude die Blockade-Gründe) und per Klick
auf ein Gebäude (Info-Werkzeug 🔍 oder Bau-Werkzeug auf dem Gebäude) ein
**Gebäude-Statusfenster** mit Produktion (effektiv/Soll), Bedürfnissen
(Personal, Straße, Energie, Erz) und Gründen (`buildingStatus`/
`colonyNotifications` in `src/colony/simulation.ts`).
Gebäude lassen sich mit **R** um 90° rotieren (Grundfläche dreht mit,
Platzierungsprüfung inklusive). Fahrzeuge folgen der Produktionskette:
Mine → Industrie/Lager, Industrie → Lager, Nahrung → Gewerbe/Lager,
Lager → Logistikzentrum/Gewerbe/Wohnhäuser.
Gebäude werden in **Bauphasen** errichtet (Bodenplatten → Grundgerüst →
Rohbau → fertig, je nach Typ 2–4 Tage, Fortschrittsbalken an der Baustelle;
im Pause-Modus bleibt ein neues Gebäude auf „Bodenplatten“ stehen) und
arbeiten — Produktion, Energie, Wohnraum, Lager, Personal — erst nach
Fertigstellung. Die Kolonie gründet mit 100 Nahrung (kein Hunger-Alarm in
der Bauphase; die Meldung kommt erst bei ≤ 5 Tagen Reserve) und einer
**Einführungsration**: Die Nahrungsbilanz startet bei ±0 (Ration deckt die
6 Start-Kolonisten), bis das erste Wohnhaus fertig ist — danach gilt die
normale Basis (+2 Hauptstadt / +1 Außenposten) und Wachstum muss per
Hydroponik ernährt werden. **Bindende Bilanzregel:** Neue Kolonisten ziehen
nur ein, wenn die tägliche Nahrungsbilanz (Produktion + Einfuhr − Verbrauch
− Ausfuhr) **positiv** ist — ein voller Speicher gleicht das nicht aus; bei
Bilanz 0 oder negativ stoppt das Wachstum (Warnmeldung), bei Vorrat unter
einem Tagesverbrauch greift die **Notrationierung** (Verbrauch 50 %,
Zufriedenheit sinkt, Hysterese gegen Pendeln). Je Planetentyp gibt es ein
eigenes Nahrungsgebäude (Lava: Geothermische Hydroponik, Wüste:
Klimatisiertes Gewächshaus, Erdähnlich: Landwirtschaft, Ozean: Algenfarm,
Eis: Thermisches Gewächshaus; Stein: Hydroponik) sowie 5 Forschungstechnologien
(Panel „Forschung“). Nahrung wird gehandelt (Puffer-Regel: Export nur
oberhalb von 5 Tagesverbräuchen, Hub verdoppelt auf 8/Tag). Details:
`RESSOURCEN.md`.
Zonen: Wohnhaus/Fabrik entstehen nicht mehr manuell, sondern über das
**Zonensystem** (Werkzeuge 🏠/🏪/🏭 ziehen): Grundstücke als Wohn-, Gewerbe-
oder Industriegebiet ausweisen — Gebäude entstehen automatisch nach
RCI-Nachfrage, Versorgung (Nahrung/Energie/Wohnraum/Jobs/Güter/Straßen),
Planettyp-Modifikatoren und Ressourcen, durchlaufen die Bauphasen und
steigen über 4 Stufen (Provisorisch → Hochwertig) auf oder ab
(`src/colony/zones.ts`, Anzeige „Zonen & Nachfrage“ im Kolonie-Panel).

Mehrere Kolonien pro Welt sind **persistent**: Jede Landung an einem
neuen Tile gründet eine eigene Kolonie (eigene lokale Karte + Zustand),
Landung am selben Tile öffnet sie wieder — nichts wird überschrieben.
Kolonien per Umschalter im Kolonie-Panel oder „Öffnen“ in der
Welt-Panel-Liste wechseln. Der Tag-Tick läuft über **alle** Kolonien.

Führt eine Straße bis an den Rand der lokalen Karte (48×48), entsteht
dort eine **Anschlussstelle (Tor)** zur Planetenoberfläche
(`src/planet/planetNetwork.ts`): Cyan-Pfeilring an der Randzelle,
Torstation (Ring) am Kolonie-Tile auf der Planet/Embark-Karte.
Kolonien mit Toren bilden ein **Versorgungsnetz**: paarweise Routen
(gestrichelte Bögen, Shuttle pendelt darauf) und tägliche
Erz-/Güter-Ströme zwischen Überschuss- und Mangel-Kolonien
(gedeckelt, deterministisch). **Logistikzentrum** (neu): Hier wird
je Ressource Export/Import ein-/ausschaltbar (`routing`-Flags) und
die Versandkapazität verdoppelt (8 Erz / 6 Güter je Route);
ohne Zentrum gelten Standard-Richtlinien in Basis-Kapazität.
Optisch simulieren Fahrzeuge den Warenverkehr: lokal Trucks auf
Straßen zwischen verbundenen Gebäuden (Mine→Fabrik/Lager/Logistik
ore, Fabrik→Wohnhaus/Lager goods, Hydroponik→Wohnhaus food) — **alle**
Verbraucher im Straßen-Netz werden angefahren, Fahrzeuge fahren
**ausschließlich auf Straßen** und erreichen Gebäude an deren
Straßenkante (Andockzelle), nie durch Grundflächen. Zusätzlich lassen
sich **manuelle Logistikrouten** anlegen (Werkzeug „Logistikroute“:
Quelle → Ziel klicken; nur mit existierendem Straßenpfad, Liste +
Entfernen im Panel). Auf Planetenrouten pendeln Shuttles — alles
deterministische Funktionen der Zeit (`src/ui/vehicles.ts`).
Bodenfahrzeuge sind **nur auf ihrer Boden-Ebene sichtbar** (Zelle trägt
die Fahrt: Oberfläche = ihre Ebene) — im Nebel darüber, im Himmel und
unterirdisch bleiben sie ausgeblendet (Flug-/Untergrundfahrzeuge sind
eigene, noch nicht implementierte Kategorien; Planeten-Shuttles sind
davon ausgenommen und fliegen immer auf den Routen).
Routen-Status steht im Welt-Panel („Kolonien & Planetennetz“) und
im Kolonie-Panel („Tor-Anschluss“).

Die Planet/Embark-Karte zeigt die gegründete Kolonie als Cyan-Symbol
(Rhombus mit Kern; Flagge + „Kolonie“-Label bei Zellen ≥ 12 px) am
Landeplatz-Tile, solange die Kolonie existiert. Im Panel steht dazu
ein Hinweis (inkl. Warnung, dass erneutes Landen die Kolonie zurücksetzt).

Welt- und Kolonieansicht sind zoom- und schwenkbar: Strg+Mausrad
(cursorstabil), Ziehen, Buttons im Panel, `+`/`-`/`0`, Doppelklick =
zurücksetzen. Gezoomte Weltkarten (Zellen ≥ 8 px) nutzen dann auch die
Tileset-Texturen.

Die Koloniekarte hat zusätzlich Höhen-Ebenen wie in Dwarf Fortress
(`src/ui/zlevels.ts`): **Mausrad blättert die Ebene** (−3 bis +5, per
Vorgabe begrenzt), Strg+Mausrad zoomt. Jede Zelle hat eine
Oberflächen-Ebene aus ihrer DF-Elevation (Bänder 0–99/100–299/300–400,
Gebirge bis +5; Ozean-Oberfläche = 0): Auf ihr zeigt die Karte die
Landschaft, darunter Gestein (Boden/Stein/Tiefe mit Erz- und
Aquifer-Sichtbarkeit), darüber Himmel. Bauen/Abriss geht nur auf der
Oberflächen-Ebene der Zelle (mit Hinweismeldung sonst). Start-Ebene =
Oberfläche der Mittelzelle; Buttons Ebene ↑/↓ im Panel, Tasten
Bild↑/Bild↓ oder `,`/`.`.
Liegt eine Oberfläche eine Ebene unter der
Ansicht (Klippenkante), wird sie **neblig** statt schwarz gezeigt
(gedämpftes Gelände unter Nebelschicht); zwei oder mehr Ebenen
darunter bleibt Himmel. Mausrad: 1 Notch = 1 Ebene.

Erzvorkommen sind auf der Koloniekarte farblich gestaffelt hervorgehoben
(Rhombus-Marker: Bernstein = mäßig 40–59/gut 60–79 abbaubar, leuchtendes
Cyan mit weißem Kern = reich 80+; unterirdisch dieselben Stufenfarben).
Das optionale **Ressourcen-Overlay** (Checkbox im Kolonie-Panel) rahmt
alle abbaubaren Zellen zusätzlich als helle Baken. Legende + Erz-Stufe
in der Zellinfo (`src/ui/resources.ts`).

Gebäude haben echte Grundflächen mit eigenem Tile-Motiv je Typ
(Fabrik/Kraftwerk/Lager/Logistikzentrum **4×4**, Mine **2×2**,
Wohnhaus **1×1**, Hydroponik **3×2**;
Klickzelle = Anker oben-links, alle Flächenzellen müssen Land +
unbelegt sein, Mine-Anker braucht Erz ≥ 40 wie bisher). Motive (Top-Down-SciFi über der Grundfläche):
Fabrik = Panel-Dachraster mit leuchtenden Oberlicht-Bändern,
Abluft-Stapeln und Silo; Kraftwerk = Fusionsreaktor (konzentrische
Ringe, Glow-Kern, radiale Kühlfinnen, Leitung zur Kuppel, Solarfeld);
Lager = Hallendach mit Lüfterboxen + Containerfeld mit Bay-Markierung
und Fahrspur; Mine = Bohrplattform + Terrassen-Grube mit leuchtenden
Adern, Förderband und Lorenwagen von oben; Wohnhaus = Kuppel-Habitat
mit Ringfundament, Fensterpunkten und Schleuse; Hydroponik =
Gewächshaus mit Pflanzrinnen, LED-Streifen und Wassertank (erzeugt
6 Nahrung/Tag bei Straßenverbindung; Bevölkerung isst 1/Kopf/Tag —
ohne Nahrung kein Wachstum, mit Hunger Rückgang). Beim Zeigen mit einem
Bauwerkzeug erscheint ein Geisterbild der Grundfläche (grün =
platzierbar, rot = belegt/Wasser/Ebene/Kosten). Abriss per Klick auf
eine beliebige Zelle der Fläche. Kosten/Effekte pro Gebäude
unverändert. (`src/colony/simulation.ts`, Zeichnung in
`src/ui/colonyView.ts: drawBuildingArt`.)

**Straßen** verbinden Gebäude für den Warenaustausch (Werkzeug
„Straße“, Ziehen malt Zellen, 1 Erz/Zelle; Abriss per Abriss-Werkzeug
auf der Zelle). Verbunden = über Straßen (und direkt berührende
Grundflächen) erreichbar, 4-Nachbarschaft. Regeln pro Tag:
Mine fördert nur angebunden; Fabrik produziert nur, wenn ihre
Komponente eine Mine enthält **und** Energieüberschuss besteht;
Bevölkerung wächst nur mit angebundenem Wohnhaus. Energie- und
Lagerkapazität gelten global (kein Straßenbedarf). Unverbundene
Mine/Fabrik/Wohnhaus zeigen ein ⚠-Badge an der Grundflächen-Ecke;
Status (Straßen-Zellen, verbundene Gebäude) steht im Panel.
(`roadComponents`/`placeRoad` in `src/colony/simulation.ts`.)

Die Kolonieansicht ist zusätzlich eine Landschaft: Höhenrelief (Hillshade)
und Deko (Nadel-/Laubbäume, Sträucher, Felsen, Erzkristalle, Kakteen,
Schilf, Grasbüschel, Schneeverwehungen) folgen den Zellenfeldern des
Landeplatzes (`src/ui/landscape.ts`) — Vegetation aus Regen/Temperatur,
Fels aus Elevation/Vulkanismus, Kristalle aus Erzreichtum. Das Kolonie-
Panel zeigt das abgeleitete Landschaftsprofil (Eltern-Biom, Höhenbereich,
Klima, Gewässer).

## Zur Weltgenerierung — wichtig

Die DF-Mechaniken (Parameter-Schema mit exakten Preset-Werten, sechs Felder,
Höhenbänder 0–99/100–299/300–400, Phasenfolge, 24 Rejection-Gründe,
Biom-Bedingungen aus den Hilfetexten, Geologie-Klassen, Skalierung aller
Zähl-Minima mit der Tilezahl) sind aus der REA-Analyse von Dwarf Fortress
53.16 übernommen. **Der Kernalgorithmus der Feldgenerierung ist in DF nicht
dekompiliert** (kein Ghidra auf dem Analyserechner) und hier als klar
gekennzeichneter, austauschbarer Ersatz (`ProvisionalMeshFieldGenerator`)
hinter der `FieldGenerator`-Schnittstelle implementiert. Details und
Entscheidungslage: [`docs/REA_GAPS.md`](docs/REA_GAPS.md),
Architektur: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md),
Save-Schema & Migrationen: [`docs/SAVE_SCHEMA.md`](docs/SAVE_SCHEMA.md).
Erweiterungen nach der DF-Rejection (Welt-Validator mit garantierter
Landeplatz-Prüfung, verfeinerte Landeignung, benannte Regionen, rein visuelle
POIs, optionaler Höhenkarten-Import Variante A, lokale Ökologie; Bodenrouten
geparkt, Shuttle-Direktrouten bleiben Hauptlogistik; Referenz-Hashes):
[`docs/worldgen-extensions.md`](docs/worldgen-extensions.md).
Gebündelte Analyse & Sitzungsverlauf:
[`docs/dwarf-fortress-decompile/`](docs/dwarf-fortress-decompile/README.md)
(DF-Funde, Evidenz-Exporte, Umsetzung, Session 2026-12-09).

## Experiment: Integrierte Kolonieverwaltung (nur in dieser Kopie)

Diese Kopie testet ein neues Ansichtskonzept: **Sonnensystem → Orbit-Ansicht → Planetenoberfläche**.
In der Orbit-Ansicht werden Raumdocks, Orbitalstationen (+1 Gut/Tag an die Hauptstadt) und
Orbitalsolarparks (+6 Energie/Tag) je Planet gebaut/verwaltet (`src/orbit/orbital.ts`), unabhängig
von der Oberflächenkolonie. Die bisherige lokale Kolonieansicht ist aus der Navigation entfernt —
Kolonien werden auf der Planetenkarte mit 3×3-Einflussgebiet (gelb) gezeigt, ein Klick auf die
Kolonie öffnet die zentrale **Kolonieverwaltung** (Kennzahlen, Bevölkerung, Nahrung, Ressourcen,
Produktion/Verbrauch, Baumenü mit automatischer Bauplatzsuche, Bauaufträge, Zonen-Ausweisung am
Zentrum). Die lokale 48×48-Karte bleibt als Simulationsraum im Hintergrund bestehen (der alte
`ColonyView`-Code ist in dieser Kopie nur noch dormant, nicht mehr erreichbar).
