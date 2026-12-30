# Architektur

Entscheidungen (2026-12-09, Nutzer): Hybrid-Ansatz (Gerüst jetzt, DF-Kern
später exakt austauschbar), Web-App TypeScript+Canvas, Projektort
`~/Projekte/StarColony`.

## Datenfluss

```
System-Seed ──► StarSystem (Sterne/Planeten/Monde)
Planet ──► planetToWorldParams() ──► WorldGenParams (DF-Schema)
System-Seed + Planet-ID ──► Welt-Seed ──► generateWorld()
  Felder ──► Peaks/Vulkane ──► Ozean ──► Flüsse/Seen ──► Biome
  ──► Geologie ──► Good/Evil ──► Höhlen ──► Subregionen ──► Rejection?
  (≤60 Versuche, deterministische Versuch-Seeds, DF-Grund als Log)
Welt-Tile ──► expandLandingTile() ──► LocalMap (48×48, Felder interpoliert,
  Geologie 1:1 vom Eltern-Tile, Erz = Elternwert ± Jitter)
LocalMap + ColonyState ──► tickColony() (Mine→Erz, Fabrik→Güter nur bei
  Energieüberschuss, Bevölkerung bei Wohnraum+Gütern)
GameState ──► JSON (Download + localStorage), Laden ohne Neu-Würfelung
```

## Systemgrenzen (Phase 0)

Damit spätere Phasen nicht ineinander wachsen, gelten feste Zuständigkeiten:

| Bereich | Verantwortung | Kernmodule |
|---|---|---|
| **Zeit** | Globale Simulationsuhr, Tag-/Nacht- und Jahreszeitenmodell, deterministischer Tages-Scheduler. Ansichten lesen die Uhr nur, sie besitzen keine eigene Spielzeit. | `src/time/simulationClock.ts`, `src/save/savegame.ts` (`simTime`) |
| **Welt** | Deterministische Erzeugung und Schichten der Planetenoberfläche (DF-Kern, Rejection, Biome, Hydrologie, Regionen, POIs, lokale Ökologie). Keine Spielzeit, kein UI-Zustand. | `src/worldgen/*`, `src/local/*`, `src/planet/*` |
| **Kolonie** | Gebäude, Zonen, Personal, Produktion, Energie, Nahrung, Forschung; Zustandstransition ausschließlich über `tickColony`/`developZones` pro Tag. | `src/colony/*` |
| **Verkehr** | Warensendungen und Tor-Routen zwischen Kolonien sowie orbitale Strukturen/Nachschub; wird vom Tages-Scheduler vor den Kolonien getickt. | `src/planet/planetNetwork.ts`, `src/orbit/orbital.ts` |
| **Galaxie** | Deterministische Galaxie (Seed, Positionen, Links, Entdeckung), Routen-/Reisezeitberechnung, Mehrsystem-Sitzung (Stash/Restore, Lazy-Generierung, Ankunft über globale Uhr). Reine Mathematik ohne UI; gespeicherte Systeme ticken im Tages-Scheduler mit. | `src/galaxy/galaxy.ts`, `src/galaxy/galaxySession.ts` |
| **Ereignisse** | Planetentypische Ereignisse, POI-Interaktionen und Chronik (ab Phase 3/10). Sie lesen Zeit/Welt und wirken über klar definierte Hooks auf Kolonien/Verkehr. | später `src/events/*`, `src/history/*` |
| **Darstellung** | Canvas-/Three.js-Ansichten und Panels; rein lesend gegenüber Simulation, Eingaben werden über `src/main.ts` an die Kernmodule delegiert. | `src/ui/*`, `src/main.ts` |

## Simulationszeit & Scheduler (Phase 1)

- **Eine Uhr:** `GameState.simTime = { days }` speichert die kontinuierlichen
  simulierten Standardtage seit Spielbeginn. `src/time/simulationClock.ts`
  ist reine, deterministische Mathematik (kein `Date.now`, kein
  `Math.random`).
- **Fester Takt:** Die App treibt die Uhr in `CLOCK_STEP_MS = 50 ms` an.
  Pro Schritt vergehen `speedLevel × 0.05` Tage, also ×1/×2/×3 = 1/2/3 Tage
  pro Sekunde; Pause (Stufe 0) stoppt den Timer. `advanceClock` liefert die
  in diesem Schritt überschrittenen ganzen Tagesgrenzen.
- **Tages-Scheduler:** Jede Tagesgrenze ruft `runDayTick` einmal auf und
  tickt alle Kolonien in fester Reihenfolge: Transporte (`runTradeDay`) →
  `tickColony` je Kolonie → `developZones` → Orbit-Nachschub. Das läuft
  unabhängig von der aktiven Ansicht; „Nächster Tag“ (`advanceToNextDay`)
  springt auf dieselbe Tagesgrenze und nutzt denselben Scheduler.
- **Ansichten lesen nur:** `SystemView3D` erhält `simDays` (Kepler-Bahnen,
  Achse, Rotation, Monde absolut daraus), `OrbitView3D` Rotationswinkel/
  Achsneigung/`simDays`, Welt-/Kolonieansicht `timeSec = simTime.days`
  (Fahrzeuge/Shuttles). Keine Ansicht besitzt mehr eine eigene Spielzeit.
- **Tag/Nacht & Jahreszeiten:** Rotationsperiode und Achsneigung sind
  deterministisch je System-Seed + Planet-ID abgeleitet; die Umlaufperiode
  folgt Kepler (`T = a^1,5 Jahre`). `planetLocalState` liefert lokale
  Sonnenzeit, Tageslicht, Jahreszeit und Einstrahlungsfaktor. Topbar,
  Kolonie-Panel/Verwaltung, Orbit-/Welt-Panel sowie die Tag/Nacht- und
  Jahreszeiten-Tönung der Koloniekarte zeigen den Zustand an.
- **Alt-Save-Migration:** Fehlt `simTime`, wird es beim Laden auf den
  höchsten `colony.tick` gesetzt (bereits gespielte Tage werden nicht
  erneut durchgetickt).

## Galaxie & Mehrsystem-Sitzung (Phase 2)

- **Entscheidung Detailgrad:** 48 Systeme (4 Spiralarme, Radius 360 Lj,
  Mindestabstand 26 Lj, Link-Reichweite 140 Lj, Scan 85 Lj, Reise 2,5 Lj/Tag).
  Systeme existieren zunächst als leichte Knoten (Position + Sternübersicht
  via `generateStarSummary`, die exakt dieselben RNG-Züge wie
  `generateStarSystem` nutzt). Volle Sternsysteme, Welten und Kolonien
  entstehen **lazy** beim Besuch (`enterGalaxySystem`/`advanceGalaxyTravel`)
  und werden in `GameState.systemStates` gespeichert; ferne Systeme bleiben
  abstrahiert.
- **Determinismus:** Galaxie-Positionen/Links nutzen eigene Fork-Streams
  (`${seed}:galaxy:positions`, `hashStringToUint32`), System-Seeds sind
  `${galaxySeed}:sys:${id}` (Heimatsystem-ID 0 = Start-Seed). Kein
  `Math.random`, kein `Date.now` in Galaxie-Modulen.
- **Entdeckung & Reisen:** Start deckt das Heimatsystem, alle direkten Links
  und Systeme in Scan-Reichweite auf. `findGalaxyPath` (Dijkstra) routet nur
  über entdeckte Systeme; `startGalaxyTravel` erlaubt nur entdeckte Ziele und
  speichert Route/Abflug-/Ankunfts-Simulationszeit. `advanceGalaxyTravel`
  prüft die Ankunft gegen `simTime.days` (in `main.ts` bei jedem Uhrschritt
  und bei „Nächster Tag“) und wechselt dann das aktive System (Stash des
  alten Systems inkl. Welt/Kolonien/Sendungen/Orbit, Restore oder Lazy-
  Erzeugung des Ziels). Während einer Reise ist kein Systemwechsel möglich.
- **Weiterlauf gespeicherter Systeme:** `tickStoredSystemsDay` tickt nicht
  aktive Systeme einmal pro Tagesgrenze (Handel, `tickColony`,
  `developZones`, Orbit-Stationen) deterministisch mit der globalen Uhr.
  Aktive Top-Level-Felder (`systemSeed`, `system`, `world`, `colonies`, …)
  bleiben das aktuelle System; `galaxy`, `systemStates`, `worldPlanetId` sind
  additive optionale Felder.
- **Darstellung:** `src/ui/galaxyView3d.ts` (Three.js: 3D-Sternkugeln, Glow-
  Sprites, Links, HTML-Labels, Pan/Zoom, Auswahlringe, Route/Schiff,
  Fokusübergang) mit 2D-Fallback `src/ui/galaxyView.ts`. UI-Texte deutsch.

## Save-Schema & Migrationen

Verbindliche Regeln, Pflicht-/Optionalfelder und alle bisherigen Migrationen
stehen in [`docs/SAVE_SCHEMA.md`](SAVE_SCHEMA.md).

## Determinismus

- Alles Zufällige kommt aus `Rng` (mulberry32) mit aus Seed-Strings
  abgeleiteten Uint32-Werten (`deriveSeeds`: world/history/name/creature).
- Weltgen-Versuche nutzen `fork('attempt-N')` — gleiche Eingabe, gleiche Welt,
  gleiche Versuchsfolge (Tests verifizieren Hash-Gleichheit).
- System-/Planeten-Seeds: `planetSeedString(systemSeed, planetId)`.

## Konsistenz Sonnensystem → Welt → Lokal

- Planeten-Eigenschaften (Radius, Temperatur, Gravitation, Hydrologie,
  Tektonik, Erzreichtum) werden im Adapter auf DF-Feldskalen abgebildet
  (dokumentierte Spiel-Regeln in `planetAdapter.ts`).
- Lokale Karte tastet dieselben Welt-Felder bilineare ab; Gestein/Flux/
  Aquifer unverändert vom Eltern-Tile; Biome per denselben Regeln klassifiziert.

## Austauschbarkeit des DF-Kerns (REA)

`FieldGenerator`-Interface in `fields.ts`. Die Treiber-Logik (Phasen,
Rejection, Biome, Geologie, Platzierung) bleibt bei einem späteren
echten REA-Kern unverändert; nur die Klasse wird ersetzt. Siehe REA_GAPS.md.
