# Save-Schema & Migrationen (Phase 0)

StarColony speichert einen Spielstand als JSON (`serializeGame` /
`deserializeGame` in `src/save/savegame.ts`) im Browser-Speicher und als
Download-Datei. Die Welt wird dabei vollständig gespeichert (Felder, Biome,
Geologie, Regionen, POIs); Laden erzeugt sie NICHT neu aus dem Seed.

## Aktuelle Version

- `GameState.version = 1` (einzige aktuell unterstützte Version).
- Unbekannte Versionen werden beim Laden mit einer klaren Fehlermeldung
  abgelehnt (`Unbekannte Speicher-Version: …`).
- Neue Felder werden **additiv und optional** eingeführt. Leser müssen
  fehlende optionale Felder deterministisch aus vorhandenen Daten oder aus
  dem Seed nachberechnen. Ein Versionssprung auf `2` erfolgt nur bei
  inkompatiblen (nicht mehr migrierbaren) Strukturänderungen.

## Pflichtfelder (Version 1)

| Feld | Bedeutung |
|---|---|
| `version` | Schema-Version, aktuell `1`. |
| `systemSeed` | Eingabe-Seed des Sonnensystems. |
| `system` | Vollständiges `StarSystem` (Stern, Planeten, Monde). |
| `selectedPlanetId` | Markierter Planet oder `null`. |
| `world` | Serialisierte Oberflächenwelt oder `null`. |
| `colonies` | Liste der Kolonien (`tileIndex`, `local`, `colony`). |
| `activeColonyIndex` | Index der aktiven Kolonie oder `null`. |

## Optionale Felder (additiv)

Diese Felder fehlen in älteren Ständen und werden beim Laden ergänzt bzw.
deterministisch nachberechnet:

- `shipments`: laufende Warensendungen (fehlt → `[]`).
- `orbitalStructures` / `nextOrbitalId`: orbitale Infrastruktur pro Planet.
- `world.regions` / `world.pois`: benannte Regionen und POIs (fehlen →
  deterministisch aus dem Welt-Seed nachberechnet).
- `simTime`: globale Simulationszeit als `{ days: number }` (kontinuierliche
  simulierte Standardtage seit Spielbeginn, seit Phase 1; fehlt oder
  ungültig → aus dem höchsten Kolonien-Tick abgeleitet, damit alte
  Spielstände nicht neu starten). Neue Spiele starten bei `{ days: 0 }`.
- `galaxy`: Galaxie (Phase 2) mit `seed`, `systems` (48 leichte Knoten:
  `id`, `name`, `seed`, `x`/`y`/`z` in Lj, `star`-Übersicht), `links`
  (`{a,b}`), `discovery` (`Record<id,{discovered,visited}>`),
  `currentSystemId` und `travel` (`fromId`, `toId`, `path`, `distanceLy`,
  `departedDay`, `arrivalDay`) oder `null`. Fehlt sie, wird sie beim Laden
  deterministisch aus `systemSeed` erzeugt (Heimatsystem = bisheriges System,
  alle anderen unentdeckt); unbekannte/fehlende Discovery-Einträge werden
  sicher ergänzt. Laufende Reisen werden nur übernommen, wenn Ziel entdeckt,
  Pfad gültig und Zeiten endlich sind.
- `systemStates`: gespeicherte Zustände weiterer besuchter Systeme
  (`Record<System-ID, SystemStateRecord>` mit `system`, `selectedPlanetId`,
  `worldPlanetId`, `world`, `colonies`, `shipments`, `orbitalStructures`,
  `nextOrbitalId`, `activeColonyIndex`). Das aktive System steht weiterhin in
  den Top-Level-Feldern; Einträge für das aktive System werden beim Laden
  verworfen. Fehlt das Feld → `{}`; volle Systeme/Welten anderer Systeme
  werden erst beim Besuch lazy erzeugt.
- `worldPlanetId`: Planet, dessen Oberfläche in `world` geladen ist (Phase 2,
  für Planetentyp/Tick gespeicherter Systeme). Fehlt es → aus
  `world.seedRaw` (`:planet:<id>`) oder `selectedPlanetId` abgeleitet.
- Kolonieinterne optionale Felder (u. a. `stock`, `routing`, `zones`,
  `rails`, `research`, `emergencyRationing`, lokale Ökologiefelder) werden in
  `deserializeGame`/`ensureLocalEcology` migriert oder mit Defaults ergänzt.

## Bereits implementierte Migrationen

1. **Legacy-Einkolonien-Stand:** Fehlt `colonies`, aber `local`, `colony` und
   `landingTileIndex` sind vorhanden, wird daraus `colonies[0]` mit
   `activeColonyIndex = 0`.
2. **Legacy-Felder:** `landingTileIndex`, `local` und `colony` werden beim
   Laden/Synchronisieren auf die aktive Kolonie gespiegelt.
3. **Ökologie (Phase 7 Weltgen):** Fehlende lokale Ökologiefelder werden
   deterministisch aus den lokalen Feldern nachberechnet (`ensureLocalEcology`).
4. **Regionen/POIs (Phase 3/4 Weltgen):** Fehlende Schichten werden aus dem
   Seed bzw. der deserialisierten Welt nachberechnet.
5. **Globale Zeit (Phase 1):** Fehlendes/ungültiges `simTime` wird beim Laden
   über `normalizeSimulationTime` aus dem größten `colony.tick` abgeleitet
   (Fallback, bereits gespielte Tage werden nicht erneut durchgetickt).
6. **Galaxie & Mehrsystem (Phase 2):** Fehlende/defekte `galaxy` wird über
   `normalizeGalaxy` aus `systemSeed` aufgebaut (Heimatsystem-ID 0 =
   bisheriges System, entdeckt/besucht + Umgebung gescannt; übrige 47 Systeme
   unentdeckt). Fehlende `systemStates` → `{}`; gespeicherte Systeme werden
   normalisiert (Sendungen/aktive Kolonie/Ökologie). `systemSeed` des aktiven
   Systems wird mit dem Seed des aktiven Galaxieknotens synchronisiert.
   `worldPlanetId` wird aus dem Welt-Seed abgeleitet, falls es fehlt.

## Regeln für neue Felder

- **Determinismus:** Nachberechnung darf ausschließlich aus bereits im
  Spielstand vorhandenen Daten oder aus dem Seed erfolgen; kein `Math.random`,
  keine neue RNG-Ziehung für bestehende Welten (eigene Fork-Ströme verwenden).
- **Rückwärtskompatibilität:** Alte Stände müssen ohne Datenverlust ladbar
  bleiben; Tests decken jede Migration mit einem konstruierten Altstand ab.
- **Serialisierung:** Nur JSON-taugliche Werte speichern (keine `Map`/`Set`,
  keine abgeleiteten UI-Felder wie `validation?`).
- **Tests & Doku:** Jede Schema-Erweiterung aktualisiert diese Datei und
  ergänzt einen Save/Load- bzw. Migrations-Test.
