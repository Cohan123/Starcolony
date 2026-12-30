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
| **Zeit** | Globale Simulationsuhr, Tag-/Nacht- und Jahreszeitenmodell, deterministischer Tages-Scheduler. Ansichten lesen die Uhr nur, sie besitzen keine eigene Spielzeit. | `src/time/*` (ab Phase 1), `src/save/savegame.ts` (`simTime`) |
| **Welt** | Deterministische Erzeugung und Schichten der Planetenoberfläche (DF-Kern, Rejection, Biome, Hydrologie, Regionen, POIs, lokale Ökologie). Keine Spielzeit, kein UI-Zustand. | `src/worldgen/*`, `src/local/*`, `src/planet/*` |
| **Kolonie** | Gebäude, Zonen, Personal, Produktion, Energie, Nahrung, Forschung; Zustandstransition ausschließlich über `tickColony`/`developZones` pro Tag. | `src/colony/*` |
| **Verkehr** | Warensendungen und Tor-Routen zwischen Kolonien sowie orbitale Strukturen/Nachschub; wird vom Tages-Scheduler vor den Kolonien getickt. | `src/planet/planetNetwork.ts`, `src/orbit/orbital.ts` |
| **Ereignisse** | Planetentypische Ereignisse, POI-Interaktionen und Chronik (ab Phase 3/10). Sie lesen Zeit/Welt und wirken über klar definierte Hooks auf Kolonien/Verkehr. | später `src/events/*`, `src/history/*` |
| **Darstellung** | Canvas-/Three.js-Ansichten und Panels; rein lesend gegenüber Simulation, Eingaben werden über `src/main.ts` an die Kernmodule delegiert. | `src/ui/*`, `src/main.ts` |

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
