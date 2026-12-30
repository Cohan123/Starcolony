# Weltgenerierungs-Erweiterungen (Roadmap aus Songs-of-Syx-Ideen)

Stand: 2026-12-29. Grundlage: Joplin-Notiz `Weltengenerierung_to_do`
(überarbeitet 2026-12-29) und der StarColony-Arbeitsstand nach Schritt 2.
**Umgesetzt:** Phase 0, 1, 2, 3, 4, 6, 7 — 44 Testdateien / 328/328 Tests,
Typecheck und Build grün, Working Tree uncommittet. **Geparkt:** Phase 5
(Entscheidung: Shuttle-Direktrouten bleiben Hauptlogistik).

## Leitplanken

- **DF-Kern unverändert:** `FieldMaps`, `WorldGenParams`, Rejection-Reihenfolge
  und Phasenfolge bleiben. Neue Schichten sind optional und nachgelagert; die
  Referenz-Hashes der Testwelten dürfen sich nicht ändern.
- **Determinismus:** neue Generatoren bekommen einen eigenen
  `Rng.fork('…')`-Strom; kein `Math.random`; read-only Helfer (Validator,
  Anzeige) ziehen keinen RNG.
- **Keine Songs-of-Syx-Übernahme:** nur eigene Algorithmen, Formeln, Namen und
  Texte.
- **Savegame-Kompatibilität:** neue Felder in `SerializedWorld`/`GeneratedWorld`
  sind optional; Altstände laden weiter, fehlende abgeleitete Daten werden bei
  Bedarf neu berechnet.
- **Kein Commit/Push** ohne ausdrückliche Zustimmung.

## Entscheidungen (2026-12-29)

- Bestehender uncommitteter Stand bleibt uncommittet; Themen-Commits nur auf
  ausdrückliche Zustimmung.
- Regionen (Phase 3) ergänzen `subregions` zusätzlich, ersetzen sie nicht.
- POIs (Phase 4) zunächst rein visuell/Daten, ohne Gameplay-Wirkung.
- Phase 5 (Bodenrouten) geparkt; Shuttle-Direktrouten bleiben Hauptlogistik.
- Phase 6 (Höhenkarten-Import) umgesetzt als Variante A: additiver
  Höhenoffset auf der DF-Welt, Rejection bleibt aktiv.
- Phase 7 (Ökologie) umgesetzt nur lokal/visuell; wirtschaftliche Nutzung nur
  nach separater Balance-Entscheidung.
- Phase 5 (Bodenrouten) bleibt geparkt; Shuttle-Direktrouten bleiben
  Hauptlogistik.

## Verifikation nach Phase 2–7 (2026-12-29)

- `npm run typecheck`: grün.
- `npm test`: 44 Dateien, 328/328 Tests grün.
- `npm run build`: grün (Vite-Warnung zur Chunk-Größe, unverändert).
- Referenz-Hashes und `attempts` der Testwelten unverändert (siehe Tabelle
  oben und `tests/world-validator.test.ts`).
- Regions-/POI-Namen auf Deutsch.

## Baseline (Phase 0, 2026-12-29)

- `npm run typecheck`: grün.
- `npm test`: 38 Dateien, 285/285 Tests grün (vor Phase-0/1-Änderungen:
  nach Schritt 2 „Transporte mit Laufzeit“).
- `npm run build`: grün (Vite-Warnung zur Chunk-Größe, unverändert).
- Referenz-Hashes (`fnv1a` über das jeweilige Feld; Biome als Indizes in
  `BIOME_NAMES`; Hashes vor der Validator-Integration erhoben):

| Welt | Seed | Elevation | Rainfall | Temperature | Drainage | Volcanism | Savagery | Biomes | attempts |
|---|---|---|---|---|---|---|---|---|---|
| POCKET | `seed-alpha` | `f2b211fd` | `94733ff5` | `f2d6774b` | `0f6b1e6b` | `8e0dd86d` | `7c4e02be` | `298f125d` | 1 |
| MEDIUM | `seed-alpha` | `290c33ab` | `5c6da132` | `27030d2f` | `0eb775a9` | `ac899bb2` | `4efc4866` | `503d30db` | 2 |
| MEDIUM | `seed-beta` | `7c2c8db5` | `790b8465` | `d6f71ef9` | `23cf4a77` | `3c0ece37` | `c82ee9d6` | `b6f98a6f` | 1 |
| MEDIUM | `seed-gamma` | `48c5cd3d` | `60447fd9` | `36fdba51` | `34ff44e2` | `5bdc3b10` | `f86acb4e` | `ecbc873a` | 1 |
| MEDIUM | `seed-1` | `c314cf9d` | `c06bba7d` | `6a47d184` | `c9350897` | `2f3476e0` | `241e9e56` | `febaa115` | 1 |

- Performance-Budget (Phase 0.7): Pocket `17×17 = 289` Tiles, Medium
  `129×129 = 16.641` Tiles. Neue Schichten sollen pro Welt im niedrigen
  Millisekundenbereich bleiben und nicht pro UI-Frame laufen (Cache/abgeleitet).
  Der Validator läuft einmal pro Generierungsversuch (nach der Rejection) und
  ist rein lesend; er ist O(Tiles).

## Phase 1 – Welt-Validator & Landeplatz-Garantie (umgesetzt 2026-12-29)

### Datenmodell

`src/worldgen/landing.ts` enthält die unveränderte, reine
`landingSuitability(world, tileIndex)` (0..100). `src/local/localMap.ts`
re-exportiert sie, bestehende Importe bleiben gültig.

`src/worldgen/validation.ts` exportiert:

- `MIN_LANDING_SUITABILITY = 1` (entspricht `> 0`)
- `DEFAULT_MIN_LANDING_SITES = 1`
- `worldValidation(world, { threshold?, minLandingSites? })` → `WorldValidation`
  mit `ok`, `reason?`, `threshold`, `minLandingSites`, `landingSites`,
  `bestSuitability`, `bestTileIndex`, `landComponentCount`,
  `largestLandComponentTiles`, `landingSitesOnLargestLandComponent`.

Regeln:

- Land-Tiles = alles außer `OCEAN` und `LAVA` (Gletscher bleibt Land, hat aber
  Eignung 0).
- Landeplatz = Land-Tile mit `landingSuitability >= threshold`.
- Harte Regel: `landingSites >= minLandingSites` (Default 1). Fehlschlag →
  `ok: false` mit deutschem `reason`.
- Weiche Diagnose: Landmassen (4-Nachbar-BFS) und Landeplätze auf der größten
  Landmasse werden nur gemeldet, nie hart abgelehnt.
- Keine Mutation, kein RNG, kein Terrain-Carving.

### Generator-Integration (`src/worldgen/generator.ts`)

- `GenerateOptions` hat neu `minLandingSites?` und `landingThreshold?`.
- Der Validator läuft nach bestandenem `checkRejection()` und nach allen
  Zufallsziehungen des Versuchs. Bei Fehlschlag wird der Versuch verworfen und
  der Grund in einem separaten `validationLog` gesammelt; `rejectionLog` und
  `RejectionReason` bleiben unverändert.
- `WorldGenerationError` hat optional `validationReason?` und `validationLog?`;
  die Meldung nennt die tatsächliche Versuchszahl.
- `GeneratedWorld.validation?: WorldValidation` wird bei neuen Welten gesetzt.
  Es wird **nicht serialisiert**; `deserializeWorld` lässt es weg, Aufrufer
  berechnen es bei Bedarf mit `worldValidation(w)` neu.

### UI

Im Planeten-Panel (Weltfakten) steht eine Diagnosezeile „Landeplätze · beste
Eignung · Landmassen“. Sie nutzt `world.validation`, für Altstände einmalig
`worldValidation(w)`.

### Tests (`tests/world-validator.test.ts`)

Reinheit/Determinismus, nur Ozean/Lava, genau ein landbares Tile (Minimum 1/2),
zwei getrennte Landmassen, alle sechs Planetentyp-Profile (Pocket),
erzwungener Fehlschlag mit Retry/Fehlermeldung sowie die Referenz-Hashes und
`attempts` der Testwelten (siehe Tabelle).

## Phase 2 – Landeignung verfeinern (umgesetzt 2026-12-29)

### Formel & Datenmodell (`src/worldgen/landing.ts`)

`landingSuitabilityBreakdown(world, tileIndex)` liefert:

- `temperature`, `position`, `relief`, `water`, `ore`: Teilscores `0..100`
- `total`: `clamp(Math.round(gewichtete Summe), 0, 100)`
- `weights`: aktive Gewichte, `idealTemperature`: aktive Ideal-Temperatur

`landingSuitability()` gibt `breakdown.total` zurück. `OCEAN`, `GLACIER`
und `LAVA` liefern weiterhin `0` (alle Teilscores 0).

Teilscores (eigene Heuristik):

| Score | Formel |
|---|---|
| `temperature` | `clamp(100 - |temperature - idealTemperature| * 2.2, 0, 100)` |
| `position` | `clamp(100 - |elevation - 150| * 0.35, 0, 100)` |
| `relief` | `clamp(100 - mittlere 4-Nachbar-Höhendifferenz * 1.0, 0, 100)` |
| `water` | eigenes Gewässer `100`; angrenzender Fluss/See `85`; angrenzender Ozean `75`; sonst Regen `>= 40 → 70`, sonst `40` |
| `ore` | `clamp(oreRichness, 0, 100)` |

### Profile (`src/worldgen/planetProfiles.ts`)

Optionale Felder `landingWeights` und `landingIdealTemperature` je Planetentyp;
Defaults/Konstanten in `landing.ts`:

| Planetentyp | Temperatur | Position | Relief | Wasser | Erz | Ideal-Temp |
|---|---|---|---|---|---|---|
| `EARTH_LIKE` | 0.30 | 0.15 | 0.15 | 0.20 | 0.20 | 50 |
| `ROCKY` | 0.20 | 0.15 | 0.15 | 0.15 | 0.35 | 45 |
| `LAVA` | 0.20 | 0.15 | 0.20 | 0.05 | 0.40 | 80 |
| `DESERT` | 0.25 | 0.15 | 0.15 | 0.25 | 0.20 | 60 |
| `ICE` | 0.25 | 0.15 | 0.15 | 0.25 | 0.20 | 32 |
| `OCEAN` | 0.25 | 0.10 | 0.10 | 0.35 | 0.20 | 50 |

`MIN_LANDING_SUITABILITY = 20` (in `validation.ts` verwendet) ist so
kalibriert, dass alle Profile/Seeds deutlich Landeplätze besitzen.

### UI & Tests

- Tile-Info-Panel (`main.ts`) zeigt die Teilscores unter „Landeignung“.
- `src/local/localMap.ts` re-exportiert `landingSuitabilityBreakdown` und die
  Typen (`LandingBreakdown`, `LandingWeights`).
- `tests/landing.test.ts` (7 Tests): Grenzen/0-Profile, Monotonie,
  Gewässernachbarschaft, `breakdown.total === landingSuitability()`,
  Determinismus ohne RNG, Landeplätze aller Planetentyp-Profile.

## Phase 3 – Benannte Regionen (umgesetzt 2026-12-29)

### Datenmodell (`src/worldgen/regions.ts`)

- `WorldRegion`: `id`, `name`, `centre: {x, y}`, `tileCount`,
  `bounds: {x0, y0, x1, y1}`, `dominantBiome`, `biomeShares`, `coastal`,
  `island`.
- `RegionLayer`: `regions: WorldRegion[]`, `regionOfTile: Int32Array`
  (`-1` für Ozean/Lava/nicht zugeordnet).
- `subregions` bleibt unverändert erhalten (Regionen sind eine zusätzliche
  Ebene).

### Algorithmus

1. Kandidatenzentren je Landmasse aus hoher `landingSuitability` mit
   Mindestabstand (kartenmaßstabsabhängig); Fallback: bestes Land-Tile der
   Landmasse, damit jede Landzelle zugeordnet wird.
2. Multi-Source-Dijkstra (nur Land-Tiles; Ozean/Lava blockieren) mit eigenen
   Kantenkosten `{ base: 1, biomeChange: 5, highland: 3, waterCrossing: 4 }`
   (Wasserquerung = Fluss/See; konfigurierbar).
3. Zentren-Nachjustierung deterministisch auf ein „gutes“ Tile innerhalb der
   Region (ohne RNG).
4. Inseln mit eigenem Kandidaten erhalten eigene Region; Metadaten
   (`coastal`, `island`, `dominantBiome`, `biomeShares`) werden aus den
   Regionstiles berechnet.
5. Eigene deutsche Namen aus Silbenlisten (`src/worldgen/namePools.ts`,
   `REGION_NAME_POOLS`) je Namenskategorie (Berg/Wald/Fluss/See/Küste/
   Grasland/Hügel/Tundra/Eis/Sumpf/Wüste/Lava), Insel-Präfix/Suffix,
   Eindeutigkeit mit Nummern-Suffix. Eigener RNG-Strom
   `worldRng.fork('regions').fork('names')`.

### Integration, Save & UI

- Berechnung nur für akzeptierte Welten (nach Rejection + Validator) in
  `generator.ts`, eigenes Feld `GeneratedWorld.regions?`.
- `SerializedWorld.regions?: SerializedRegionLayer`; `deserializeWorld`
  rekonstruiert Alt-Saves ohne Feld deterministisch über
  `generateRegions(full)` (nutzt `deriveSeeds(seedRaw).world`).
- `worldView`: Checkbox „Regionen (Grenzen & Namen)“ (Default aus), Overlay
  mit Grenzen, Zentren und Labels ab `cell >= 18`; Tile-Info und linkes
  Parcel-Panel zeigen die Region.
- `tests/regions.test.ts` (6 Tests): Determinismus/Hashes, vollständige
  Zuordnung der Landzellen, Wasser/Lava `-1`, gültige Zentren/Namen,
  Insel-Fall, Save/Load + Alt-Save, plausible Regionszahlen (Pocket 14/15,
  Medium 12/13 bei `seed-alpha`/`seed-beta`).

## Phase 4 – POIs (umgesetzt 2026-12-29)

### Datenmodell (`src/worldgen/poiDefs.ts`, `src/worldgen/pois.ts`)

- `PoiKind = 'RUIN' | 'CAMP' | 'RESOURCE_OUTPOST' | 'LANDMARK'`.
- `PoiDef`: `labelDe`, `allowedBiomes`, `planetAffinity` je Planetentyp,
  Ideal-Temperatur/Regen + Streuung, `terrainWeights` je Biom,
  `densityPer1000Tiles`, `minSpacing` (Chebyshev), `maxPerRegion`.
- `WorldPoi`: `id`, `kind`, `x`, `y`, `name`, `regionId`, `biome`, optional
  `label`. Deutsche Namenslisten `POI_NAME_POOLS` (eigene Namen).
- Bewusst **keine Gameplay-Wirkung** (kein Handel/Ressourcen/NPCs); spätere
  Nutzung nur nach eigener Entscheidung.

### Platzierung

- Kandidaten: Land-Tiles in erlaubten Biomen, nicht Regionszentrum.
- `score = poiClimateWeight(...) * terrainWeight(biome) * terrainValue`
  (`terrainValue = 0.45 + 0.35*ore/100 + 0.2*waterAccess`).
- Erwartete Anzahl `round(densityPer1000Tiles * Landfläche / 1000 * countScale)`.
- Gewichtete Zufallsauswahl ohne Zurücklegen aus `worldRng.fork('pois')`
  (Namen aus `fork('names')`), Kollisionen werden deterministisch
  übersprungen; Mindestabstand je Typ, keine doppelten Tiles,
  Regionsdeckel `maxPerRegion`, stabile ID-/Namensreihenfolge nach Tile-Index.
- Pocket `seed-alpha`/`seed-beta` = je 6 POIs; Medium = 316/318 POIs
  (Generierung inkl. Regionen ca. 130–340 ms, außerhalb der Testpflicht-
  Laufzeit).

### Save, UI & Tests

- `GeneratedWorld.pois?` und `SerializedWorld.pois?` optional; Alt-Saves
  ohne Feld werden in `deserializeWorld` nach `generatePois(full, regions)`
  deterministisch nachberechnet.
- `worldView`: dezente Marker je Typ (Quadrat/Ruine, Dreieck/Lager, Raute/
  Außenposten, Kreis/Landmarke, eigene Farben) mit Checkbox „POIs“ (Default
  an), Landmarken-Namen ab `cell >= 22`; Tile-Info zeigt Name/Typ/Region.
- `tests/pois.test.ts` (7 Tests): Determinismus/Seeds, erlaubte Biome,
  Mindestabstand/keine Doppeltiles/eindeutige Namen, Regionsdeckel,
  Klima-Gewicht, Flächenskalierung Pocket/Medium, Save/Load + Alt-Save.

## Phase 5 – Terrainbewusste Routen (geparkt, 2026-12-29)

Entscheidung: **Shuttle-Direktrouten bleiben die Hauptlogistik; keine
Bodenrouten/terrainbewussten Routen in diesem Auftrag.** Schritt-2-
Sendungsmodell (`Shipment`, `PlannedShipment`, `planShipments`,
`runTradeDay`, `previewTradeDay`) und Tor-Logik bleiben unverändert.
Kein `routeCost.ts` angelegt. Bei neuem Auftrag wäre mit eigenem
Feature-Flag (Default aus), Least-Cost-Pfad und unverändertem
Standardverhalten zu starten.

## Phase 6 – Höhenkarten-Import, Variante A (umgesetzt 2026-12-29)

- `src/worldgen/mapImport.ts` (DOM-frei):
  - `isSquareImage(width, height)` prüft quadratische Bildmaße.
  - `extractGreenHeight(rgba, width, height)` liest den Grünkanal
    (`g/255 → -1..+1`), prüft Quadrat und RGBA-Länge.
  - `resampleHeightBilinear(values, srcW, srcH, dstW, dstH)` skaliert
    bilinear auf die Weltgröße (`-1..1`, geklemmt).
  - `prepareHeightMap(rgba, width, height, dimX, dimY)` kompletter Pfad.
  - `heightMapValueAt` klemmt/normalisiert Einzelwerte (nicht-finite = 0).
  - `applyHeightOffset(elevation, data, strength)` addiert
    `round(value * strength)` und klemmt auf `1..400`; wirft bei falscher
    Länge.
- `GenerateOptions.heightMap?: { data: Float32Array; strength: number }`.
  Der Offset wird in `generator.ts` **nach** `fieldGen.generate` (nach der
  Bandformung) auf `fields.elevation` angewandt, **vor**
  `placeOceans`/Biom-Minima/Hydrologie. Ohne Option bleibt der Pfad
  identisch (Referenz-Hashes unverändert). Die DF-Rejection bleibt aktiv;
  zu starke Karten scheitern reproduzierbar (z. B. `LACK OF EDGE OCEANS`
  bzw. Höhen-Rejection).
- UI: Im Planeten-Panel ein optionaler Bild-Picker (PNG/JPEG; Browser
  dekodiert per `createImageBitmap`, MIME-Prüfung, Quadrat-Prüfung),
  Stärke-Regler (`± Höhen`, 0..400, Default 100) und „Entfernen“. Die Datei
  wird erst beim Betreten des Planeten angewandt; Save speichert die
  generierten Felder wie bisher (kein Quellbild nötig). Neue Welten mit
  Import starten leere Kolonienliste (Terrain ändert sich trotz Seed).
- `tests/map-import.test.ts` (7 Tests): Grünkanal-Extraktion, Quadrat-/
  Längenprüfung, Bilinear-Skalierung, Klemmung/`applyHeightOffset`,
  Referenz-Hash ohne Import, Höhenanstieg/-absenkung + Determinismus,
  reproduzierbares Scheitern extremer Karten, falsche Kartenlänge.

## Phase 7 – Lokale Ökologie, rein visuell (umgesetzt 2026-12-29)

- `src/local/ecology.ts`: `EcologyFields { fertility, moisture, forestDensity }`
  (jeweils `0..100`), `computeEcologyAt(local, x, y)`,
  `applyLocalEcology(local)`, `ensureLocalEcology(local)`, `ecologyTierDe`.
- `LocalTile` um optionale Felder `fertility?`, `moisture?`,
  `forestDensity?` erweitert; `expandLandingTile` ruft `applyLocalEcology`
  deterministisch auf (eigener Hash-Jitter, **keine** zusätzliche
  RNG-Ziehung im Landeplatz-Stream → Wasser/Erz-Layout unverändert).
- Formel (eigene Heuristik):
  - Wasserzelle: `moisture = 100`, `fertility = 0`, `forestDensity = 0`.
  - `moisture = clampInt(rainfall*0.72 + drainage*0.12 + orographic
    + (Gewässernachbar ? 10 : 0) + jitter[-6..6], 0, 100)`, wobei
    `orographic = ((clamp((elev - upwindNW2)/100, -1..1)) * 14)` (Luv/Lee
    durch Vergleich mit dem 2 Zellen entfernten NW-Tile) — lokaler
    Regenschatten-Effekt.
  - `fertility = BiomBasis * (0.5+0.5*moisture/100) * (0.5+0.5*tempSuit)`
    `+ (Gewässernachbar ? 7 : 0) - Höhenabzug ab 280 + jitter`, geklemmt.
  - `forestDensity = BiomWaldpotenzial * (0.3+0.7*moisture/100) *
    (0.4+0.6*tempForest) + jitter`, geklemmt.
  - Die DF-Weltfelder `rainfall`/`drainage` bleiben **unangetastet**.
- Alt-Save-Fallback: `deserializeGame` ruft für alle Kolonien
  `ensureLocalEcology`; fehlende Felder werden deterministisch ergänzt,
  vorhandene Werte nicht überschrieben.
- UI: Zelle-Panel zeigt „Ökologie: Boden … Feuchte … Wald …“ mit Tier-
  Labels; `decorForCell` in `ui/landscape.ts` nutzt `forestDensity` (falls
  vorhanden) für Baumdichte in Wald/Grasland/Hügel, synthetische Karten ohne
  Feld behalten die alte Regen-Regel.
- `tests/ecology.test.ts` (9 Tests): Determinismus/Bereiche, unveränderte
  Weltfelder, Wasserzellen, Biomordnung, Wasserzugang, Luv/Lee, Alt-Save-
  Fallback/Erhalt vorhandener Werte, `deserializeGame`-Alt-Save,
  Tier-Labels.

## RNG-Ströme

- Weltgenerierung Kern: unveränderte DF-Ströme.
- Regionen: `worldRng.fork('regions')`, Namen: `…fork('names')`.
- POIs: `worldRng.fork('pois')`, Namen: `…fork('names')`.
- Lokale Ökologie: rein hash-basiert (kein neuer RNG-Stream).
- UI/Abgeleitete Helfer: kein RNG.
