# Hydrologie (Flüsse, Seen, Mündungen)

Umgesetzt 2026-12-17. Modul: `src/worldgen/hydrology.ts`
(`computeHydrology`, `validateHydrology`); `rivers.ts` ist nur noch
Kompat-Fassade. Die Landmassen-/Höhengenerierung (`fields.ts`, `params.ts`,
`biomes.ts`) wurde **nicht** verändert.

## Warum die alte Lösung unrealistisch war

Alt (`rivers.ts` bis `f138db1`): pro Quelle ein Steepest-Descent (D8 auf dem
*Original*-Höhenfeld) von den höchsten Land-Tiles abwärts, bis Ozean oder
erstes lokales Minimum. Senken-Tiles ohne niedrigeren Nachbarn wurden einzeln
als „See“ markiert.

1. **Enden im Nichts:** Der Pfad brach am ersten lokalen Minimum ab; die
   Senke selbst war als Fluss markiert (also kein See), ein Weiterfluss
   existierte nicht. Baseline POCKET/`seed-alpha`: 3 Fluss-Tiles in 3
   Einzelkomponenten, Ende in der Senke.
2. **Keine Seen:** 1-Tile-Punkte ohne Becken, Wasserstand oder definierten
   Abfluss (Baseline MEDIUM: 99 verstreute Lake-Tiles, 326 Fluss-Komponenten).
3. **Keinerlei Flow Accumulation:** Quellen unabhängig getraced,
   übereinander gelegte Pfade kollidieren zufällig; Breite binär 1 Tile
   überall gleich; keine Ordnung, Zusammenfluss nicht erzwungen.
4. **Quellen nur nach Höhe:** Rainfall ignoriert — Flüsse konnten im
   trockenen/flachen Land starten, sobald das Hochland verbraucht war.
5. **Schnurgerade Treppen:** Reiner Greedy-Abstieg auf geglättetem Mesh.
   (Die Mäanderung in `localMap.ts` wirkte nur innerhalb des Embark-Tiles.)
6. **Generator-Reihenfolge:** `ensureBiomeMinima()` lief *nach* den Flüssen
   und konnte Elevationen noch anheben (Mountains ≥ 320) — jede
   Höhen-Garantie eines Flusslaufs wäre danach hinfällig gewesen.

## Neuer Ablauf

1. **Priority-Flood** (Min-Heap) mit Epsilon-Gefälle; Saaten = Kartenrand +
   Ozean. Ergebnis `filledElevation` (nie Endpunkt in einer Senke mehr) und
   Elternzeiger zum Auslass. Fließrichtung strikt fallend auf `filled`.
2. **Fließrichtung D8** auf `filled`; auf Plateaus/Ebenen greift der
   PF-Elternzeiger. Bei flachem Gefälle stört Hash-Noise (seed-abhängig,
   `meanderStrength`) die reine Steigung → Mäander-Neigung; steil = reine
   Steigung (schnell/gerade). Wasserscheiden werden nie überquert, weil nur
   strikt abwärts geflossen wird (auf dem gefüllten Feld).
3. **Flow Accumulation** absteigend nach `filled` (topologisch). Zellbeitrag
   regenbewichtet: `baseRunoff + rainfallWeight · rainfall/100`. Quellen
   entstehen also bevorzugt in Hoch-/Nasslagen; trockene Gebiete
   akkumulieren langsamer und bekommen kürzere/keine Gerinne.
4. **Seen:** Zellen mit `filled − elev > minLakeDepth` (Default 2) in
   Komponenten ≥ `minLakeCells` (3) sind See. Genau **ein** Abfluss je See
   (Zelle, deren Fluss das Becken verlässt); bei mehreren gleichhohen
   Sätteln wird die Seefläche zum gewählten Abfluss hin neu geneigt
   (Epsilon-Gradient), bis auf den kanonischen Abfluss konvergiert alles
   dorthin. Mittlerer Rainfall `< dryLakeRainMax` ⇒ abflusslos
   (`FLOW_SINK`, -3): Flüsse enden im See, Akkumulation läuft nicht weiter.
   Seichte Plateau-Flutung (Tiefe ≲ 2, z. B. Epsilon-Steigen auf dem
   360er-Hochplateau) ist **kein** See.
5. **Flussnetz:** Landzelle ohne See mit Accumulation ≥ Schwelle.
   Schwellenwahl s. u. Strahler-Ordnung aus den Zufluss-Ordnungen
   (zwei Gleiche ⇒ +1), Breite `0.4 + 0.55·√(Acc/Schwelle)` (gedeckelt 4),
   Eintiefung `erosionStrength·log10(1+Acc/Schwelle)` (gedeckelt) als
   separates `channelDepth`/`carvedElevation`.
6. **Generator:** Hydrologie läuft **nach** `ensureBiomeMinima` (endgültiges
   Feld), vor Biom-Klassifikation. Statusphasen unverändert
   (`Running rivers…` → `Forming lakes and minerals…`).

Jede Flusszelle terminiert per Konstruktion in Ozean, See (inkl. abflusslos)
oder Kartenrand — `validateHydrology()` prüft zusätzlich: kein Anstieg/
Zyklus auf `filled`, Flusszelle nie auf Ozean/See, kein Enden auf
trockenem Land, ≤ 1 Abfluss je See.

## Parameter (`HydrologyParams`, Default in `hydrology.ts`)

| Parameter | Default | Wirkung |
|---|---|---|
| `flowThreshold` | `null` (auto) | Explizite Accumulation-Schwelle. |
| `riverDensity` | 1 | Faktor auf das `RIVER_MINS`-Ziel-Fenster (Flussdichte). |
| `minLakeCells` / `minLakeDepth` | 3 / 2 | See-Mindestgröße/-tiefe je Zelle. |
| `dryLakeRainMax` | 20 | Becken mit mittlerem Rainfall darunter: abflusslos. |
| `baseRunoff` / `rainfallWeight` | 0.25 / 1 | Zellbeitrag zur Accumulation. |
| `meanderStrength` | 0.6 | Seitliche Streuung bei flachem Gefälle (0 = rein steilster Abstieg). |
| `steepSlopeRef` | 5 | Gefälle/Zelle, ab dem Mäander aussetzt. |
| `epsilon` | 1e-4 | Gefälle der Senkenfüllung. |
| `erosionStrength` / `maxChannelDepth` | 2.5 / 8 | Eintiefungsprofil. |
| `applyIncision` | false | Wenn true, wird `fields.elevation` mutiert (Default aus, s. u.). |

Übergabe: `generateWorld(params, seed, { hydrology: { … } })` oder direkt
`computeHydrology(fields, { riverMins, seed, params })`.

## `riverCount`-Semantik (bewusste Änderung)

Alt: zusammenhängende Fluss-Komponenten (4-Nachbarschaft).
Neu: **Quell-Gerinnen** (Flusszellen ohne Fluss-Zufluss) — das entspricht
DFs `RIVER_MINS`-Semantik („river start points“, Hilfetext zu den Mountain
Squares). Ein echtes, vernetztes Netz hat nur wenige Komponenten (je
Einzugsgebiet eines); mit Komponenten-Zählung würde MEDIUM (`RIVER_MINS`
[100,100]) praktisch immer an `LACK OF RIVERS` scheitern. Die
Komponenten-Zählung bleibt als `countRiverComponents()` für Alt-Spielstände
erhalten (`recomputeWorldStats`).

**Schwellen-Auto-Wahl:** Ohne explizite Schwelle wird eine geometrische
Leiter Kandidaten-Schwellen auswerten (Start: Anker
`max(6, Kandidaten·0.004)/riverDensity`) und die mit geringster Strafe
wählen: unterhalb `RIVER_MINS[0]` schwer (Rejection-relevant), oberhalb
`RIVER_MINS[1]` nur weich (×0.1) plus Anker-Distanz. Weich deshalb, damit
POCKET mit Fenster [1,1] nicht auf ein einzelnes Segment bei
Maximalschwelle zusammenfällt, sondern ein sichtbares Netz behält. Ergebnis
2026-12-17: POCKET/`seed-alpha` 9 Gerinnen (Fenster [1,1] weich
überschritten, Minimum erfüllt), MEDIUM/`seed-medium` 126 Gerinnen
(Fenster [100,100] annähernd getroffen).

## Bewusste Abweichungen

- **Erosion mutiert das Terrain nicht (Default).** Ein Welt-Tile ist ein
  ganzes Embark-Tile; Einschneiden um bis zu 8 Einheiten würde Höhenbänder
  (100/300) und Peaks (Test: Elevation exakt 400) korrumpieren. Tiefe liegt
  als `channelDepth`/`carvedElevation` bereit; `applyIncision: true`
  mutiert optional (nur Flusszellen).
- **Weltkarte bleibt 1 Zelle = 1 Tile.** Breite/Ordnung sind Felder für
  Rendering (`worldView.ts`-Overlay, Fluss-Punktgröße aus `riverWidth`) und
  künftige lokale Tiefe; das Fluss-*Raster* ist 1 Tile breit (Expansion in
  `localMap.ts` unverändert, Mäander dort weiter lokal).
- **Keine Deltas** als Raster-Artefakt: Verzweigung nur über die
  Mündungszellen (Abfluss erreicht Ozean/See/Rand); ein mehrzelliges Delta
  ließe sich aus `flowDir`+`streamOrder` ableiten, ist hier nicht
  materialisiert.
- **Land-Eltern am See** nutzen in `localMap.ts` jetzt den echten
  Füllstand (`filledElevation`) bzw. nur noch Uferstreifen, wenn das
  Eltern-Tile nicht selbst im See liegt (sonst summieren sich Ellipse +
  alle Nachbarstreifen zur Flut).

## Chunking

Nicht vorhanden: Die Welt ist ein einzelnes endliches Grid (17×17 bzw.
129×129). Priority-Flood und Accumulation sind globale Pässe. Bei künftigen
Chunks müssten sie global gelöst werden — oder pro Chunk mit Halo, wobei
Rand-Fließrichtungen/Akumulationen aus der Nachbarlösung vorgeprägt werden
müssten, sonst entstehen Quellen/Senken an Chunk-Grenzen. Die lokale
Expansion (`localMap.ts`) ist davon unberührt: sie liest nur Eltern-Tile +
8-Nachbarschaft.

## Debug-Ansicht

Weltansicht → Auswahl „Hydrologie“ im Panel:

- **Flow Accumulation:** Heatmap (log ¶ Accumulation).
- **Flussnetz (Strahler):** Farbe = Ordnung, Punktgröße = Breite.
- **Fließrichtung:** Pfeil-Segmente je Landzelle (ab Zellgröße 5).

Bei geladenen Alt-Spielständen (`deserializeWorld`, ohne `hydrology`) ist
die Auswahl deaktiviert; `river`/`lake`-Arrays bleiben rückwärtskompatibel
gespeichert.

## Prüfung

`tests/hydrology.test.ts` (10 Tests): Hang→Ozean (monoton, Accumulation
wächst), Determinismus (Array-Gleichheit), feuchtes Becken (See, genau 1
Abfluss), trockenes Becken (abflusslos, `FLOW_SINK`), 1-Zellen-Senke kein
See, V-Tal (Ordnung ≥ 2, Breite ∝ Accumulation), Parameter-Effekte
(Schwelle/Dichte), optionale Eintiefung, Integration POCKET+MEDIUM
(`validateHydrology` leer, `riverCount ≥ RIVER_MINS[0]`, Peaks unverändert
400). Gesamt-Suite: 131/131 grün (vorher 121/121).

Performance (Median von 5, `generateWorld`, gleiche Seeds):

| | vorher | nachher |
|---|---|---|
| POCKET 17×17 | 2,2 ms | 4,1 ms |
| MEDIUM 129×129 | 578,9 ms | 716,8 ms (+24 %) |

Der MEDIUM-Aufschlag ist v. a. die Schwellen-Leiter (≈ 50
`countSources`-Durchläufe) × Rejection-Versuche (hier 9) — ein einzelner
`computeHydrology`-Lauf auf der fertigen Welt dauert ≈ 18 ms.

## Nebenbefund (vorbestehend, nicht behoben)

`generateWorld(MEDIUM_REGION, 'seed-beta')` wirft auch mit dem Originalcode
(`f138db1`) nach 60 Versuchen `GRASSLAND REJECTION`
(`ensureBiomeMinima` erreicht das GRASSLAND-Minimum nicht). Liegt an der
Reihenfolge der Rejection-Prüfung *vor* der Flussprüfung und ist von der
Hydrologie unabhängig; bewusst nicht angefasst (Landmasse).
