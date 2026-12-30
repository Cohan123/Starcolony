---
tags:
  - projekt
  - iststand
status: aktiv
aktualisiert: 2026-12-30
---

# StarColony – Iststand

> Verknüpft aus [[Projekte/StarColony]]. Vollständige Werte-Tabellen: `RESSOURCEN.md` im Repo-Hauptverzeichnis. Diese Notiz liegt zusätzlich als `Iststand.md` im Repo-Hauptverzeichnis (`~/Dokumente/Programmierprojekte/StarColonie/Iststand.md`).
>
> **Nachtrag 2026-12-30 (Phase 2 – Galaxie & Erforschung):** Umgesetzt: `src/galaxy/galaxy.ts` (deterministische Galaxie aus Seed: 48 Systeme auf 4 Spiralarmen mit 3D-Positionen x/y/z in Lj, Hyperraum-Links, Scan-Reichweite 85 Lj, Dijkstra-Routen, Reisezeit 2,5 Lj/Tag, Entdeckungs-/Besuchszustand, Normalisierung), `src/galaxy/galaxySession.ts` (Mehrsystem-Sitzung: Stash/Restore von System/Welt/Kolonien/Sendungen/Orbit, Lazy-Generierung voller Systeme beim Besuch, Reiseankunft über globale Uhr, Tages-Tick auch für gespeicherte Systeme), Save-Integration (`GameState.galaxy?`, `systemStates?`, `worldPlanetId?`, Alt-Save-Migration aus `systemSeed`, Roundtrip mehrerer Systeme/Welten), 3D-Galaxiekarte mit Three.js (`src/ui/galaxyView3d.ts`: 3D-Sternkugeln + Glow, Links, HTML-Labels, Pan/Zoom, Auswahl, Reiseroute/Schiff, Fokusübergang ins 3D-Sonnensystem) + 2D-Fallback (`src/ui/galaxyView.ts`), Navigation „🌌 Galaxie“ (Startansicht), Galaxie-Panel (Systeminfo, Entdeckungs-/Reisestatus, Reise starten, Sonnensystem öffnen, Fokus, Darstellung), Reiseankunft im Uhr-Takt und bei „Nächster Tag“. Entscheidung Phase 2: **48 Systeme; nur besuchte/aktive Systeme voll simuliert, ferne Systeme abstrahiert (leichte Sternübersicht), Lazy Generation beim Besuch**. Tests: `tests/galaxy.test.ts` (10), Gesamt-Suite 47 Dateien / 354 Tests grün, Typecheck/Build grün. Details: `docs/ARCHITECTURE.md`, `docs/SAVE_SCHEMA.md`, Joplin `Umsetzungsplan`.
>
> **Nachtrag 2026-12-30 (Phase 0 + Phase 1):** Phase 0 abgeschlossen: Ausgangsstand `051ea58` auf GitHub gepusht, Referenz-Tag `phase0-baseline-2026-12-30`, Systemgrenzen in `docs/ARCHITECTURE.md`, Save-Schema/Migrationsregeln in `docs/SAVE_SCHEMA.md`, Langzeit-/Determinismustests (`tests/longrun-determinism.test.ts`). Phase 1 umgesetzt: globale Simulationsuhr (`src/time/simulationClock.ts`, `GameState.simTime = { days }`, 50-ms-Takt, ×1/×2/×3 = 1/2/3 Tage/s, Pause), Tages-Scheduler für alle Kolonien unabhängig von der Ansicht, `SystemView3D`/`OrbitView3D` und Fahrzeug-/Shuttle-Anzeige lesen die globale Zeit, Tag/Nacht aus Planetrotation, Jahreszeiten aus Kepler-Umlauf + Achsneigung mit Anzeige in Topbar/Panels und Karten-Tönung, Alt-Save-Migration `simTime` aus höchstem `colony.tick`. Stand: 46 Testdateien / 342/342 Tests, Typecheck/Build grün, Referenz-Hashes unverändert, gepusht. Details: `docs/ARCHITECTURE.md`, `docs/SAVE_SCHEMA.md`, Joplin `Umsetzungsplan`.
>
> **Nachtrag 2026-12-29:** Die Abschnitte unten beschreiben den Stand 2026-12-22 und sind in Teilen überholt. Aktuell: Schritt 1 (13 Produktionsstätten in `production.ts`), Schritt 2 (Transporte mit Laufzeit: `Shipment`/`planShipments`/`runTradeDay`/`previewTradeDay` statt `applyPlanetTrade`, `GameState.shipments`, Routing-Sperrlisten) und die Weltgen-Roadmap-Phasen 0–4, 6, 7 sind umgesetzt (Phase 5 Bodenrouten geparkt, Shuttle-Direktrouten bleiben Standard): Phase 0/1 Welt-Validator + Landeplatz-Garantie (`landing.ts`, `validation.ts`, Referenz-Hashes), Phase 2 verfeinerte Landeignung (`landingSuitabilityBreakdown`, Gewichte/Idealtemperaturen je Planetentyp, Schwelle 20), Phase 3 benannte Regionen (`regions.ts`, `namePools.ts`, `world.regions?`, Save/Load, UI-Overlay), Phase 4 POIs (`pois.ts`/`poiDefs.ts`, rein visuell, `world.pois?`), Phase 6 Höhenkarten-Import Variante A (`mapImport.ts`, optionaler Offset nach Bandformung, Rejection bleibt), Phase 7 lokale Ökologie (`local/ecology.ts`, optionale `fertility`/`moisture`/`forestDensity`, Alt-Save-Fallback, rein visuell). Stand: 44 Testdateien / 328/328 Tests, Typecheck/Build grün, Referenz-Hashes unverändert, alles uncommittet. Details: `docs/worldgen-extensions.md` und Joplin `Weltengenerierung_to_do`.

## 1. Aktueller Stand (2026-12-22)

- **Arbeitsverzeichnis:** `~/Dokumente/Programmierprojekte/StarColonie` (Branch `main`, Remote `Cohan123/StarColony_Demo`).
- **Letzter Commit:** `f138db1` „Koloniezentrum: Hauptstadt 1x pro Planet, Aussenposten +1 Nahrung“ — **alles Weitere ist uncommittet** (22 geänderte Dateien, +3.036/−435 Zeilen, 17 neue Dateien inkl. `zones.ts`, `orbital.ts`, `orbitView3d.ts`, Hydrologie, 8 neue Test-Dateien, `RESSOURCEN.md`, GUI-Vorlagen in `Grafiken/GUI/`).
- **Tests:** 217/217 grün (33 Test-Dateien), Typecheck (`tsc --noEmit`) fehlerfrei; Build `dist/` vorhanden, Server zuletzt HTTP 200 auf Port 4173.
- **Experiment-Kopie** `StarColonie-Experiment` ist ein Backup-Stand **vor** der Kolonien-Benennung (diese Änderung liegt nur im Original).
- **Stack:** TypeScript pur + Vite (keine Runtime-Dependencies außer Three.js für die Orbit-3D-Ansicht), Canvas-2D für Welt-/Bauplatzkarte, Three.js für die Orbit-Ansicht, DOM/CSS für Panels/Modals.

### Ansichten & Navigation

1. **Sonnensystem** — Sterne/Planeten (2D), Planet auswählen, Welt wird erzeugt.
2. **🛰 Orbit** — Planet in 3D (Three.js, Retro-Pixeloptik, Rotation, Monde, Stadtlichter), Orbit-Infrastruktur bauen/verwalten. 2D-Orbit bleibt Fallback ohne WebGL.
3. **Planetenoberfläche** — Weltkarte (129×129 bzw. 17×17): Embark/Landung, Kolonie-Marker mit gelbem 3×3-Einflussgebiet (nur Markierung, keine Expansions-Logik), Handelsrouten. Klick auf eine Kolonie öffnet die **Kolonieverwaltung** (Modal).
4. **🏗 Bauplatz** — die lokale 48×48-Karte wie in der Ursprungsversion: freies Bauen, Straßen/Zonen zeichnen, Fahrzeuge, Bauanimation. Verwaltungs-Modal und Bauplatz sind jederzeit gegeneinander austauschbar (Buttons in beiden Richtungen).

## 2. Wirtschaftssystem im Überblick

Es gibt **ein** Wirtschaftssystem für alles: Gebäude — ob manuell platziert oder automatisch aus Zonen — sind dieselben `PlacedBuilding`-Objekte mit denselben Definitionen (`BUILDING_DEFS` in `src/colony/simulation.ts`) und werden in Energie-, Personal-, Wohnraum- und Produktionsbilanzen einheitlich verrechnet. Es gibt keine Parallel-Ökonomie für Zonen oder Orbit.

**Ressourcen je Kolonie:** Erz, Güter, Nahrung (Bestände, gedeckelt durch Lagerkapazität), Energie (kein Bestand, nur Tagesbilanz), Bevölkerung/Personal, Wohnraum, Zufriedenheit (0–100, Start 80).

**Startwerte je Neugründung:** 150 Erz · 80 Güter · 100 Nahrung · 6 Kolonisten · Wohnraum 6 · Lager 300.

### Tagesablauf (ein Tick = ein Tag, Reihenfolge verbindlich)

1. **Transporte** zwischen Tor-Kolonien (`runTradeDay`: Ankünfte → neue Sendungen, vor dem Tick; mutiert Bestände und `GameState.shipments`).
2. **Baufortschritt:** Baustellen rücken um 1 Tag vor (im Pause-Modus kein Tick → neue Gebäude bleiben in Stufe „Bodenplatten“).
3. **Straßennetz** wird neu berechnet (Komponenten aus Straßen + berührenden Gebäudeflächen).
4. **Personalzuteilung** dynamisch nach Priorität (s. u.).
5. **Förderung:** Minen fördern Erz (nur verbunden + besetzt).
6. **Güterproduktion:** Fabrik/Industrie verbraucht Erz → Güter (nur besetzt + verbunden + Mine in derselben Komponente + Energiebilanz ≥ 0).
7. **Gewerbeverbrauch:** Gewerbezonen verbrauchen Güter zur Warenversorgung.
8. **Nahrung:** Produktion → Bilanzprüfung → Notrationierung → Essen → Wachstum/Hunger (s. Abschnitt 3).
9. **Zonenentwicklung** (`developZones`): automatische Bebauung/Auf-/Abstieg nach Nachfrage & Versorgung.
10. **Orbit-Nachschub:** Jede Orbitalstation liefert +1 Gut an die Hauptstadt.

Geschwindigkeit (Pause/×1/×2/×3 in der Kopfleiste) steuert die globale Simulationsuhr in festen 50-ms-Schritten (0/1/2/3 Tage pro Sekunde, Phase 1) und damit Tages-Scheduler, Ansichten und Fahrzeug-/Shuttle-Anzeige; der Simulationszustand wird beim Umschalten **nicht** zurückgesetzt. Fahrzeuge/Shuttles sind reine Anzeige (Funktion der Zeit), verkehren exakt entlang der Produktionskette: Mine→Industrie/Lager, Industrie→Lager, Nahrung→Gewerbe/Lager, Lager→Logistikzentrum/Gewerbe/Wohnhäuser (manuelle Routen zusätzlich frei legbar).

## 3. Nahrung, Wachstum, Notrationierung, Zufriedenheit

**Tägliche Nahrungsbilanz (bindend):**

```
Bilanz = Produktion (Basis + Nahrungsgebäude) + Einfuhren (Handel)
         − Normalverbrauch (1/Kolonist/Tag) − Ausfuhren
```

- **Wachstum (max. +1/Tag) nur bei Bilanz > 0** — zusätzlich: verbundenes fertiges Wohngebäude, freier Wohnraum, ≥ 1 Gut, keine aktive Notrationierung. Ein voller Speicher gleicht eine negative/ausgeglichene Bilanz **nicht** aus.
- **Bilanz = 0:** kein Zuzug, Bevölkerung bleibt.
- **Bilanz < 0:** kein Zuzug + Warnmeldung („Nahrungsbilanz negativ“ mit Defizit).
- **Notrationierung:** Aktiv, wenn der Vorrat nach der Produktion unter dem Tagesverbrauch liegt → Verbrauch auf **50 %**, Zufriedenheit −5/Tag, Wachstum gestoppt, **kein Bevölkerungsverlust am ersten Tag** (Grace). Deaktiviert erst ab ≥ 2 Tagesverbräuchen (Hysterese gegen Pendeln). Reicht der Vorrat nicht einmal für die Ration, Rückgang um 1/Tag; bei Zufriedenheit 0 in anhaltender Krise schleichend −1/Tag.
- **Zufriedenheit:** startet bei 80, −5/Tag in Rationierung, +2/Tag sonst (max. 100).
- **Passive Basis:** Einführungsration +6/Tag bis zum ersten fertigen Wohnhaus (Bilanz ±0 beim Start mit 6 Kolonisten), danach fertige Hauptstadt +2, sonst +1.
- Reichweite = Vorrat ÷ Normalverbrauch (bei Verbrauch 0: „∞“), angezeigt in der Versorgungs-Box und im Meldungsfenster.

**Nahrungsproduzenten** (alle: fertig + besetzt + Produkt steigt nur mit Straßenverbindung): Hydroponik überall (6/Tag), Lava Geothermische Hydroponik (7), Wüste Klimatisiertes Gewächshaus (5), Erdähnlich Landwirtschaft (10), Ozean Algenfarm (9), Eis Thermisches Gewächshaus (6), Stein = Hydroponik. Planetgebäude sind nur auf passendem Planetentyp baubar (`WRONG_PLANET`).

## 4. Produktion, Energie, Personal

**Personal** wird jeden Tick/Blick neu nach Priorität zugeteilt (nur fertige Gebäude): Kraftwerk → Nahrungsgebäude (2) → Mine (3) → Industrie (4) → Logistik/Gewerbe (5) → Lager (6) → Passive (7: Wohnhäuser, Zentrum, Außenposten). Innerhalb einer Priorität gilt die Bau-Reihenfolge. Zugeteilt wird nur, wenn der volle Bedarf gedeckt ist. **Freie Kolonisten** = Bevölkerung − zugeteilt (Kopfleiste „· N frei“, Panel Personal-Zeile). Forschung „Automatisierte Nahrungsproduktion“ senkt den Bedarf aller Nahrungsgebäude um 1 (min. 0).

**Energie** ist eine Tagesbilanz, kein Lager: Erzeugung = Kraftwerk (12, besetzt) + Orbitalsolarpark (+6 je Stück, an der Hauptstadt-Kolonie gutgeschrieben); Verbrauch = Summe aller besetzten fertigen Gebäude (`effectiveEnergyUse`, Klima-Forschung −1 bei Wüsten-/Eis-Gewächshäusern). **Nur die Güterproduktion ist energiegegated** (Netto < 0 → Fabriken/Industrie stehen); Minen und Nahrungsgebäude produzieren auch bei negativer Bilanz weiter, solange Personal + Straße stehen (Bestandsregel).

**Straßenverbindung** brauchen Mine, Güterproduzenten, Nahrungsgebäude, Wohnhäuser (fürs Wachstum) und Gewerbe; berührende Grundflächen zählen als Verbindung. Kraftwerk, Lager, Logistikzentrum, Zentrum, Außenposten sind backbone-frei.

### Produktionsketten (live aus den Gebäudedaten, auch im ?-Fenster)

- **Erz → Güter:** Mine (3–5/Tag nach Reichtum 40–59/60–79/80–100) → Industrie (Werkstatt 2 Erz→1 Gut, Fabrik 3→2, Komplex 5→4, Hub 7→6) → Lager → Gewerbe/Bevölkerungswachstum (1 Gut je Zuwachs) → Logistikzentrum/Handel.
- **Nahrung:** Basis (Ration/Zentrum/Außenposten) + Nahrungsgebäude → Bevölkerung (1/Person/Tag) → Gewerbe (Versorgung über Güter) + Lager/Handel.
- **Energie:** Kraftwerk/Orbitalsolar → alle Verbraucher (je nach Typ 1–4/Tag).
- **Wohnen/Arbeit:** Wohnhäuser (Wohnraum) + Bevölkerungswachstum (nur bei positiver Nahrungsbilanz) → freie Kolonisten → Personalzuteilung.

Gebäudetabellen mit allen Kosten, Bauzeiten, Energie-/Personalwerten, Erträgen und Zonengebäuden stehen in `RESSOURCEN.md` (Abschnitte 1–3); die Werte dort und hier kommen aus derselben Quelle (`BUILDING_DEFS`).

## 5. Zonen & Entwicklung

Drei Zonentypen (Wohnen/Gewerbe/Industrie), je vier Stufen (Provisorisch → Etabliert → Fortgeschritten → Hochwertig) als **echte Gebäudetypen**:

| Zone | Stufen-Gebäude (Kapazität/Erzeugung) |
|---|---|
| Wohnen | Wohnhaus +10 → Familienhaus +24 → Wohnblock +40 → Wohnturm +64 (Wohnraum) |
| Gewerbe | Kiosk (1 AP) → Laden (2) → Markt (3) → Einkaufszentrum (4); Verbrauch 0/1/1/2 Güter/Tag |
| Industrie | Werkstatt (1 Gut/2 Erz) → Fabrik (2/3) → Komplex (4/5) → Hub (6/7) |

**Nachfrage (RCI, −100…+100)** wird täglich neu berechnet aus Bevölkerung/Wachstum, Leerstand vs. Zielbelegung (85 %), Arbeitsplatz-Lücken (Gewerbe-Ziel 1 Job/5 EW, Industrie 1/8), freien Kolonisten, Güter-/Erzbeständen, Energiebilanz, vorhandener Mine und Straßenanbindung der Zonengebäude — plus Planet-Modifikatoren. **Versorgungswert (0–100)** aus Teilwerten Nahrung (25) + Energie (25) + Wohnraum (20) + Beschäftigung (15) + Güter (10) + Straßen (5) − Planet-Strafe. Aufstieg: Nachfrage ≥ 25 + Versorgung ≥ 40/60/80 (Stufe 2/3/4) + verbunden, **3 Tage gehalten**; Rückstufung nach 5 Tagen schlechter Lage, Aufgabe auf Stufe 1 nach 8. Neubebauung nur Stufe 1, nur bei Nachfrage ≥ 25 + Versorgung ≥ 20 + Infrastruktur (Straße/Gebäude angrenzend) + Personal + Energieüberschuss + Ressourcen; Baukosten mit Planet-Faktor, Aufstiegskosten voll, Rückstufung kostenlos (neue Bauphase). Die Grundfläche der nächsten Stufe wird bei Neubebauung freigehalten.

**Planetklassen** (aus Temperatur/Hydrologie/Tektonik abgeleitet): Stein (Industrie +15, Kosten ×0,8), Lava (Industrie +20, Wohnen −20), Wüste (Versorgung −10), Eis (Versorgung −10), Erdähnlich (Wohnen +10, Gewerbe +5), Ozean (Nachfrage −10, Kosten ×1,3). Zentral konfigurierbar in `PLANET_ZONE_MODIFIERS` (`src/colony/zones.ts`).

## 6. Handel, Forschung, Orbit

**Handel** (Tor-Kolonien = Straße bis zum lokalen Kartenrand, paarweise Routen): je Route Erz 4 / Güter 3 / Nahrung 4 pro Tag, mit besetztem Logistikzentrum ×2 (8/6/8). Abbuchung sequentiell (keine Doppelreservierung). Erz: Versand ab Bestand ≥ 4, Menge gedeckelt; Güter: nur Bestand > 20; **Nahrung: Export nur oberhalb eines 5-Tage-Puffers** (5 × Bevölkerung), Empfänger nur unter diesem Puffer. Richtlinien (Export/Import je Ressource) wirken nur mit besetztem Logistikzentrum, sonst Defaults. Der Netto-Nahrungssaldo fließt in die bindende Bilanz ein.

**Forschung** (je Kolonie, Sofortkauf aus Erz/Gütern, einmalig): Optimierte Hydroponik +20 % (Hydro + Geo), Optimierte Nutzpflanzen +20 % (Farm), Industrielle Algenzucht +20 % (Algen), Automatisierung −1 Arbeiter (alle Nahrungsgebäude), Effiziente Klimatisierung −1 Energie (Wüsten-/Eis-Gewächshäuser). Kein Forschungsgebäude/-zeit-System — bewusst kleinste Erweiterung.

**Orbit** (je Planet getrennt im Spielstand): Raumdock (Voraussetzung, 40/20), Orbitalstation (60/30, +1 Gut/Tag an Hauptstadt), Orbitalsolarpark (35/15, +6 Energie/Tag an Hauptstadt). Bau nur mit vorhandener Hauptstadt, Kosten von ihr, Abriss 50 % zurück.

## 7. Bauen, Fahrzeugverkehr, Meldungen

- **Bau:** Kosten werden bei Platzierung abgezogen; Bauzeiten 2–5 Tage (Bodenplatten → Grundgerüst → Rohbau → fertig); keine Arbeit/Boni (Wohnraum/Lager/Energie/Personal) vor Fertigstellung; Rotation per **R** (Grundfläche dreht mit, Prüfung inklusive). Gründungsregel: erste Kolonie → Koloniezentrum (1×/Planet), jede weitere → Außenposten als erstes Gebäude.
- **Fahrzeuge** fahren nur auf Straßen und entlang der Produktionskette (Mine→Industrie/Lager, Industrie→Lager, Nahrung→Gewerbe/Lager, Lager→Logistik/Gewerbe/Wohnhäuser; manuelle Routen frei legbar).
- **Meldungen** werden live aus dem Koloniezustand abgeleitet (kein Ereignis-Log): Nahrung (Bilanz negativ/kritisch), Energie, Lager voll, Wohnraum, Gründung, je Gebäude dessen Blockade-Gründe (Personal/Straße/Energie/Erz/Güter). Kopfleiste zeigt **ungelesene** Anzahl (gelesene IDs im Session-State), Klick springt zum Gebäude bzw. zur Verwaltung; Ausrufezeichen an Gebäuden in der Bauplatzansicht unverändert.

## 8. Weltgenerierung & Spielstand

- **Welt:** DF-Parameter-Schema (Presets Pocket 17×17 / Medium 129×129 verbatim aus DF-Exporten), Felder über `ProvisionalMeshFieldGenerator` (dokumentierter Ersatz, REA-Lücke, s. `docs/REA_GAPS.md`), Peaks/Vulkane, Ozean-Platzierung, Rejection-Schleife (24 DF-Gründe). Hydrologie: Priority-Flood + D8 + Flow Accumulation (Flüsse enden in Meer/See/Rand, Seen mit genau einem Abfluss, 4 Strahler-Ordnungen, Breite/Tiefe aus Akkumulation; Feld `filledElevation` für Debug-Overlay).
- **Speichern:** JSON (localStorage + Datei-Download), Version 1; Welt (Felder/Biome/Geologie/Flüsse/Seen), Kolonien (Zustand inkl. Zonen, Forschung, Zufriedenheit, Rationierung, Namen), Orbit-Strukturen je Planet, globale Simulationszeit `simTime { days }` (Alt-Save-Fallback = höchster Kolonien-Tick). Neue optionale Felder migrieren Altstände per Defaults (z. B. Zufriedenheit 80, Routing-Food-Flags an, Bau-Feld fehlend = fertig). Verbindliche Regeln: `docs/SAVE_SCHEMA.md`.

## 9. Bekannte Einschränkungen & offene Punkte

1. **Gesamter Stand uncommittet** — als Nächstes sachdienlich in Themen-Commits (Hydrologie, Gründung/Pause/Startresourcen, Fenster/Meldungen, Zonen, Nahrungs-/Balance-Umbau, GUI/Umbauten) überführen; `Grafiken/GUI/*.psd` (15 MB Vorlagen) ggf. separat handhaben.
2. **Vorbestehender Bug (auch auf `f138db1`):** `generateWorld(MEDIUM_REGION, 'seed-beta')` wirft nach 60 Versuchen `GRASSLAND REJECTION`.
   - **Update 2026-12-23 (nur Experiment-Kopie, Commit `714ef5a`):** behoben — `ensureBiomeMinima` sperrt jetzt je Biom die Minimum-Tiles, sodass spätere Konvertierungen sie nicht mehr auffressen; Regressionstests inkl. Seed-Matrix. Im Original noch nicht übertragen.
3. **Bewusst vereinfacht:** Hydroponik/Minenerträge sind **nicht** energiegegated (nur Fabriken/Industrie); Forschung ist Sofortkauf ohne Gebäude/Zeit; Orbit→Oberfläche-Effekte sind nur Station-Güter + Solar-Energie; Einflussgebiet 3×3 ist derzeit nur Markierung (keine Expansion/Sperrung); Zonen-Gebäude in der Verwaltung werden automatisch platziert, freihändiges Zeichnen nur in der Bauplatzansicht.
4. **Weltgen-Kern** bleibt dokumentierter DF-Ersatz (`FieldGenerator`-Schnittstelle austauschbar).

## 10. Zentrale Dateien

| Datei | Inhalt |
|---|---|
| `src/colony/simulation.ts` | Gebäudedefinitionen, Tick, Bilanzen, Nahrung/Rationierung, Personal/Energie, Forschung, Status/Meldungen |
| `src/colony/zones.ts` | Zonen, Nachfrage (RCI), Versorgungswert, Planet-Modifikatoren, Auto-Bebauung/Auf-/Abstieg, Einflussgebiet |
| `src/worldgen/hydrology.ts` | Priority-Flood, Fließrichtung, Akkumulation, Seen, Flussnetz |
| `src/worldgen/{generator,fields,params,biomes,geology,rejection}.ts` | DF-Weltgen-Treiber, Feld-/Preset-Schema, Biome, Geologie, Ablehnungsgründe |
| `src/planet/planetNetwork.ts` | Tore, Handelsrouten, Handel (Erz/Güter/Nahrung) |
| `src/orbit/orbital.ts` + `src/ui/orbitView3d.ts` | Orbit-Strukturen, Kosten/Wirkungen; Three.js-Orbitansicht (Texturen, Stadtlichter, Monde, Raycast) |
| `src/ui/vehicles.ts` | Fahrzeug-Ketten (Produktionswege), Shuttle-Animation |
| `src/main.ts` | Ansichten (System/Orbit/Oberfläche/Bauplatz), Panels, Modals (Verwaltung, Meldungen, Hilfe/Ketten, Forschung, Gebäude), Bauleiste |
| `tests/` (33 Dateien, 217 Tests) | u. a. `food-supply`, `balance`, `zones`, `construction`, `vehicle-chains`, `orbit3d`, `colony-name` |

## Nachtrag 2026-12-23: Planetentypabhängige Weltgenerierung

Zentrale `src/worldgen/planetProfiles.ts` (Profile je Typ: Feld-Overrides, Höhenband-Gewichte, Ozeananteil, erlaubte Biome, Hydrologie-Modus, Aquifer-Chance, Erz-Faktor) — Verdrahtung über `planetKind` im Adapter (Erkennung unverändert), angepasste Parameter (`adjustedWorldParams`) für Generierung **und** Rejection, profilbewusste `classifyBiome` (Ausschlüsse werden per Feldformung vermieden, Remap nur als Sicherheitsnetz), Hydrologie-Modi als Masken im Ergebnis (`dryChannels`, `lavaFlows`, `frozenWater`; ROCKY/LAVA/DESERT erzeugen keine Gewässer, ICE behält gefrorene Gewässer), Geologie mit Aquifer-Chance + Erz-Faktor je Typ. `EARTH_LIKE`/Profil-lose Direktaufrufe verhalten sich exakt wie bisher (Referenzwelten unverändert). Beispiel-Montage (18 Welten, Biome-Farben): `docs/planet-worlds-montage.png`. Tests: `tests/planet-profiles.test.ts` (11, inkl. Determinismus + beide Kartengrößen je Typ); Gesamt-Suite 226+11 grün. GRASSLAND-Fix (`lockBiomeMinimum`, Experiment-Commit `714ef5a`) ist in beiden Ständen enthalten (Original per Patch).

## Nachtrag 2026-12-23: Lava-Biom statt Ozean/Wüste auf Lavaplaneten

Neues Biom `LAVA` (Tiefland auf Lavaplaneten wird flüssige Lava statt Ozean/Wüste; `classifyBiome` mit `planetKind`, Profil `allowedBiomes` des Lava-Planeten = LAVA/MOUNTAINS/HILLS, Lava-Regionsminimum aus dem Flutungsziel). Neue Magma-Textur `magma.png` (flüssige Lava, Stapel nur `magma` — kein Wasser/Sand darunter); Zoom-out-Fallbackfarben (`biomeBaseColor`) an planetentypische Stapel angepasst (Lavaplanet Basalt dunkel, Steinplanet Felsgrau). Lokale Karte: keine Wasserzellen auf Lavawelten, `LAVA` als Landeplatz ungeeignet. Ergebnis (visuell geprüft, Medium-Seed): Lava-Planet 7904 Lava-/6657 Gebirgs-/2080 Hügel-Tiles, 0 Ozean/Wüste. Tests 245/245.

## Nachtrag 2026-12-26: 3D-Sonnensystem mit nahtlosem Zoom

Neue `src/ui/systemView3d.ts`: Drei-d-Sonnensystem (Three.js, Retro-Pixeloptik wie die Orbitansicht) ersetzt die 2D-Systemansicht (2D bleibt WebGL-Fallback). Zentralstern (Spektralklassen-Farbe + Glow), Planeten als Low-Poly-Kugeln mit den prozeduralen Typ-Texturen aus `makePlanetTextures` (ROCKY/LAVA/DESERT/ICE/EARTH_LIKE/OCEAN, GAS für Gasriesen) — Textur-Seed je Planet identisch in System- und Orbitansicht (`planetTextureSeed`). Darstellungsbahnen log-komprimiert, Kepler-Tempo, Achsneigung/-rotation, Monde auf eigenen Bahnen, Namensschilder. Auswahl per Raycast inkl. unsichtbaren Trefferzonen (Hover-Ring blau, Auswahlring orange). **Nahtloser Zoom:** „🛰 Zum Orbit fliegen (Zoom)“-Button startet einen ~2,2-s-Kameraflug, der die Bahnbewegung des Zielplaneten mitführt; sobald der Planet das Bild füllt, übernimmt `OrbitView3D` (gleicher Planet, gleiche Textur) — über `btn-goto-system` zurück mit Kamera-Reset in die Übersicht. Tests: `tests/system3d.test.ts` (7, Maße/Zuordnung/`ALLE-TYPEN`-Matrix); Gesamt-Suite 252/252 grün, Server neu gestartet (:4173), weiterhin uncommittet, kein Commit ohne Zustimmung.

## Nachtrag 2026-12-26: Sitzung PC-Herunterfahren

Zu Sitzungsende wurde der PC auf Wunsch heruntergefahren (vorher Gedächtnis geschrieben + `sync`).

## Nachtrag 2026-12-26: Fokus + Mausrad-Zoom System ↔ Orbit, Sonnen-Glow entfernt

Neuer Ablauf statt Button-Flug: Planet anklicken → `focusPlanet()` in `systemView3d.ts` wandert das Kamera-Ziel sanft (~0,9 s) auf den Planeten, danach folgt das Ziel seiner Bahn (Kamera bleibt relativ). Mausrad zoomt heran; bei `orbitArriveDistance` (max(R×3,2, 3,2)) übernimmt `OrbitView3D` (`onArrive`), Einstiegsdistanz dort 0,85×27≈22,95 — ähnliche Bildfüllung, nahtlose Übergabe. Umgekehrt: Mausrad-Zoom-out in der Orbitalansicht über die Obergrenze löst `onZoomOut` aus → Sonnensystem mit Fokus auf denselben Planeten; weiter herauszoomen fährt (über Fokus-Folge + Wheel) bis zur Gesamtansicht zurück. Gleiches Verhalten für den „← Sonnensystem“-Button. Der Strahlen-/Glow-Sprite des Zentralsterns wurde entfernt (nur glühende Kugel + Namensschild bleiben). Tests: `tests/system3d.test.ts` (+1 Schwellen-Test), Gesamt-Suite 253/253 grün, Server neu gestartet (:4173), weiterhin uncommittet, kein Commit ohne Zustimmung.

## Nachtrag 2026-12-26: Zoom-out aus der Orbitansicht gefixt (Timing)

Bug: Aus der Orbitalansicht ließ sich weder per Mausrad zurückzoomen noch (gefühltes „Schalten“) ins Sonnensystem wechseln. Ursache war das Timing der Zoom-out-Prüfung in `orbitView3d.ts`: `checkZoomOut()` lief synchron im Wheel-Event — zu diesem Zeitpunkt hatte `OrbitControls.update()` die Distanz des laufenden Gestes noch nicht geclampt/angewandt (Abstandswert vom Vor-Frame), sodass `dist >= maxDistance*0.99` an der Obergrenze nie zuverlässig erfüllt wurde. Fix: Wheel-Handler (capture, nur `deltaY > 0`) merkt jetzt nur die Absicht (`zoomOutWheelPending`) vor; die eigentliche Prüfung läuft im Frame NACH `controls.update()` in `show()` (reine Logik `OrbitView3D.shouldZoomOut`). Gleiches Timing-Muster symmetrisch im Systemzoom (`SystemView3D.shouldArrive` + `arriveWheelPending`) korrigiert — dort wäre der Hinflug sonst ebenfalls vom ungesclampten Vor-Frame-Distanzwert abhingig gewesen. Der „← Sonnensystem“-Button im Orbit-Panel war unverändert verdrahtet, hängt aber ebenfalls am `focusPlanet()`-Übergang. Regressionstests in `tests/orbit3d.test.ts`/`tests/system3d.test.ts` (+3): Schwellenlogik beider Richtungen. Gesamt-Suite 256/256 grün, Server neu gestartet (:4173), weiterhin uncommittet, kein Commit ohne Zustimmung.

## Nachtrag 2026-12-26: Systemansicht fest (Schrägansicht), Beschriftungen, Pan

Die 3D-Systemansicht (`systemView3d.ts`) ist jetzt **fest und nicht kipp-/rotierbar** (wie die ehemalige 2D-Ansicht): `OrbitControls.enableRotate = false`, Polarwinkel fix auf ~24° (`SYSTEM_VIEW_TILT`), freies Schwenken aus. Planeten deutlich größer dargestellt (`SYSTEM_PLANET_MIN_R` 0,28→0,55, Max 2,4→3,2, Steigung 0,55→0,85). **Beschriftungen wie in 2D wieder da:** je Planet zweizeilig — Name (fett, weiß) + Typzeile darunter (`<Typ> · <Temp> K · <AU> AE`, Typ aus `PLANET_ZONE_MODIFIERS`) und Sternname über der Sonne. **Pan:** Pfeiltasten (links/rechts/hoch/runter) verschieben die Karte in der Bahnebene (`systemPanDelta`, distanzskaliert; verdrahtet in `main.ts onKeyDown` bei sichtbarer 3D-Systemansicht) und **mittlere Maustaste** zieht die Karte mit dem Zeiger (`panDeltaFromPixels`, Pointer-Capture, Autoscroll unterdrückt). Manuelles Pannen löst die Fokus-Folge (Bahnbegleitung des Ziels bei Fokussierung). Tests: `tests/system3d.test.ts` (+3: Pfeil-Pan, Mittelmaus-Pan, Erkennbarkeit); Gesamt-Suite 259/259 grün, Server neu gestartet (:4173), weiterhin uncommittet, kein Commit ohne Zustimmung.

## Nachtrag 2026-12-26: Referenz-Empfehlungen im 3D-Sonnensystem umgesetzt

Vorbild war die AllSkyKamera-3D-Lab-Seite (edu.allskykamera.space/3d_vis_lab/vis/solar_system_threejs): HTML-Labels über dem Canvas, Darstellungs-Schalter, Körper-Dropdown, Info-Panel, didaktisch skalierte Kepler-Bahnen. Übernommen in `src/ui/systemView3d.ts` + `main.ts`/`style.css`/`index.html`: **HTML-Labels** (Layer `#system-label-layer` über dem Canvas, je Frame projiziert; Name immer, Typ·Temp·AE-Zusatzzeile bei Hover/Auswahl; Labels klickbar → Auswahl+Fokus; Sternname als HTML-Label). **Anzeige-Schalter** im Systempanel: Labels, Bahnen, Planeten vergrößert (Radien-Skalierung ohne Neubau). **Körper-Dropdown** im Systempanel (alle Planeten mit Typ, synchronisiert Auswahl+Fokus). **Elliptische Bahnen** leicht geneigt (`planetOrbitShape`/`orbitPointAt`, deterministisch je Seed/ID, e≈0,04–0,18; Linie aus 96 Punkten, Planet läuft auf derselben Ellipse um den Pivot). Bewusst NICHT übernommen: freie OrbitControls-Rotation (feste Schrägansicht bleibt), externe API (lokale prozedurale Spieldaten bleiben), echte HARTE//JPL-Ephemeriden (komprimierte Spielbahnen bleiben). Tests: `tests/system3d.test.ts` (+1 Ellipsen-Test); Gesamt-Suite 260/260 grün, Server neu gestartet (:4173), weiterhin uncommittet, kein Commit ohne Zustimmung.

## Nachtrag 2026-12-26: Kepler-Bahnen (1 Tag/Sekunde) + Rechtsklick-Pan

Bahnbewegung wie in der AllSkyKamera-Vorlage: Die Planeten laufen jetzt mit echter Kepler-Bewegung auf ihren elliptischen Bahnen (`systemView3d.ts`: `solveKepler`, `orbitalPeriodDays`, `keplerOrbitPoint`); die Simulationsuhr läuft mit **1 Tag/Sekunde** (`SIM_DAYS_PER_SECOND`, aus der Vorlage) und pausiert, wenn die Systemansicht nicht sichtbar ist. Perioden aus den echten AU (T = a^1,5 Jahre) — innere Planeten daher sichtbar schneller als äußere. Die Carrier-Gruppen liegen direkt auf der Ellipse (keine reine Rotations-Näherung mehr); Anfangsphasen deterministisch je Seed/ID verteilt (`planetOrbitShape.phase`). Zusätzlich: **Pan auch mit gedrückter rechter Maustaste** (Button 2, neben der mittleren Maustaste); Kontextmenü auf der 3D-Canvas wird unterdrückt. Cursor grab/grabbing wie in der Vorlage (`style.css`). Tests: `tests/system3d.test.ts` (+2: Kepler/Periode/Ellipsen-Treue, Pan-Buttons); Gesamt-Suite 262/262 grün, Server neu gestartet (:4173), weiterhin uncommittet, kein Commit ohne Zustimmung.

## Nachtrag 2026-12-26: Kepler-Bewegung sichtbar (Uhr 10 Tage/s) + Orbit-Button in der Menüleiste repariert

Zwei gemeldete Fehler gefixt: (1) **Planeten bewegten sich (gefühl) nicht** — die Kepler-Uhr lief mit 1 Tag/Sekunde: bei echten Perioden (0,42–2,8 AU ≈ 99–1711 Tage) sind das 0,2–3,6°/s, äußere Planeten quasi still. Die Simulationsuhr (`SIM_DAYS_PER_SECOND` in `systemView3d.ts`) läuft jetzt mit **10 Tagen/Sekunde** (innerste ~36°/s, 1-AU-Planet ~10°/s, äußerste ~2°/s) — weiterhin strikt Kepler-synchron über eine gemeinsame Uhr, Perioden unverändert aus den echten AU. (2) **„🛰 Orbit“-Button in der oberen Menüleiste** war ohne generierte Welt dauerhaft deaktiviert (`updateNav`: `orbit` an `!state.world` gekoppelt) — ein markierter Planet reichte nicht. Jetzt ist der Orbit-Button ab Planetenwahl aktiv (direkt neben dem Seamless-Zoom schaltbar); „Planetoberfläche“ bleibt an die generierte Welt gekoppelt, „Zur Planetenoberfläche“-Button im Orbit-Panel entsprechend deaktiviert ohne Welt. Rückweg über die Menüleiste fokussiert wie der Zoom den Planeten. Tests: `tests/system3d.test.ts` (Uhr-Geschwindigkeitsassertionen); Gesamt-Suite 262/262 grün, Server neu gestartet (:4173), weiterhin uncommittet, kein Commit ohne Zustimmung.

## Nachtrag 2026-12-27: Code-Review-Bugs in System-/Orbit-3D behoben

- **Wheel-Zoom-Übergabe repariert:** `setVisible(true)` wird pro Frame aufgerufen; das Zurücksetzen von `arriveWheelPending`/`zoomOutWheelPending` passiert jetzt nur noch beim Übergang versteckt→sichtbar (sonst wurde jedes echte Wheel-Event im nächsten Frame gelöscht).
- **Skalierung „Planeten vergrößert“:** Planet, Wolken, Ring, Trefferzone und Monde skalieren proportional (`baseRadius`=Aufbaureihe); die Bahnlinie um die Sonne bleibt bewusst unscaliert (Kepler-Position passt sonst nicht mehr).
- **Fokus-Übergang:** Distanz wird sanft über die 0,9 s interpoliert (kein Snap/Fights), Fokus-Zeit nutzt dieselbe gedeckelte Frame-Zeit wie Kepler-Uhr/Rotation; `panCamera` bricht Fokus sauber ab und löscht Wheel-Absicht; `cancelFocus` ebenso.
- **HTML-Labels:** 3D-Versatz über dem Planetenrand + Pixel-Offset statt Radius als Pixelwert.
- **Orbit-Ansicht:** `applyEntryDistance` setzt Ziel auf Planetenmittelpunkt; Zoom-out scharfschalten erfolgt über Sichtbarkeits-Übergang.
- **Nav-Button:** Orbit bleibt an gültige Planetenmarkierung gekoppelt.
- Verifikation: Typecheck, 264/264 Tests, Build, Server :4173 neu gestartet (HTTP 200), weiterhin uncommittet.

## Nachtrag 2026-12-27 (2): Kepler-Bewegung lief nicht — Rebuild-Schlüssel-Mismatch

`SystemView3D.show()` verglich den System-Schlüssel `${seed}|${planeten.length}|${ansichtsSeed}`, `rebuildSystem()` setzte ihn aber auf `${seed}|${ids}`. Dadurch wurde das System **in jedem Frame neu gebaut** und `simDays` jedes Mal auf 0 zurückgesetzt — die Planeten standen praktisch still (und Geometrie/Texturen/Labels wurden 30×/s neu erzeugt). Jetzt wird der Schlüssel nur in `show()` gebildet und gesetzt (`system.seed|seed|ids`); `rebuildSystem()` setzt ihn nicht mehr. Typecheck, 264/264 Tests, Build, Server :4173 (HTTP 200), uncommittet.

## Nachtrag 2026-12-27 (4): Rechtsklick-Pan in Planetenoberfläche und Bauplatzansicht

`onMouseDown/onMouseUp/onMouseMove` in `main.ts`: Rechte Maustaste (Button 2) startet in `world` und `colony` (Bauplatzansicht) einen Pan-Drag über `activeCamera().panBy` — unabhängig vom aktiven Werkzeug (Zonen/Straßen bleiben links). Kontextmenü auf dem Canvas wird in diesen Ansichten unterdrückt; `panButton` wird bei mouseup/verlorenem Button-Status zurückgesetzt. 264/264 Tests, Build, Server :4173 (HTTP 200), uncommittet.

## Nachtrag 2026-12-29: Weltgen-Roadmap Phase 2–7 (Phase 5 geparkt)

- **Phase 2 – Landeignung verfeinert:** `landingSuitabilityBreakdown` in `src/worldgen/landing.ts` (Teilscores Temperatur/Position/Relief/Wasser/Erz + Gewichte + `idealTemperature`, `total = clamp(Math.round(gewichtete Summe), 0, 100)`), `landingWeights`/`landingIdealTemperature` je Planetentyp in `planetProfiles.ts`, `MIN_LANDING_SUITABILITY = 20` in `validation.ts` kalibriert, Teilscores im Tile-Info-Panel; `tests/landing.test.ts` (7).
- **Phase 3 – Benannte Regionen:** `src/worldgen/regions.ts` + `src/worldgen/namePools.ts`; Kandidatenzentren je Landmasse (Fallback bestes Land-Tile), Multi-Source-Dijkstra mit eigenen Kantenkosten (`base 1`, `biomeChange 5`, `highland 3`, `waterCrossing 4`), Zentren-Nachjustierung, Insel-/Küsten-/Biomanteile, deutsche Namen aus eigenen Silbenlisten (`fork('regions').fork('names')`); `world.regions?` zusätzlich zu `subregions`, Save/Load + Alt-Save-Nachberechnung, UI-Checkbox/Overlay/Labels, Tile-Info; `tests/regions.test.ts` (6).
- **Phase 4 – POIs:** `src/worldgen/poiDefs.ts` + `src/worldgen/pois.ts` (`RUIN`/`CAMP`/`RESOURCE_OUTPOST`/`LANDMARK`), gewichtete deterministische Auswahl (`fork('pois')`, Klima × Terrain × Erz/Wasser), Mindestabstand je Typ, keine Doppeltiles, Regionsdeckel, deutsche Namen; `world.pois?`, Save/Load + Alt-Save, Kartenfilter + Marker + Tile-Info; rein visuell/Daten ohne Gameplay-Wirkung; `tests/pois.test.ts` (7).
- **Phase 5 – Terrainrouten:** geparkt; Entscheidung dokumentiert (Shuttle-Direktrouten bleiben Hauptlogistik, keine Bodenrouten in diesem Auftrag, Schritt-2-Sendungsmodell unberührt).
- **Phase 6 – Höhenkarten-Import (Variante A):** `src/worldgen/mapImport.ts` (Grünkanal `g/255 → -1..+1`, Quadratprüfung, bilineare Skalierung auf `dimX×dimY`, Offset-Klemmung `1..400`); `GenerateOptions.heightMap?`, Offset nach Bandformung vor Ozeanplatzierung/Biom-Minima/Hydrologie, ohne Import identische Pfade/Hashes, DF-Rejection bleibt aktiv; UI-Datei-Picker (PNG/JPEG, MIME + Bilddekodierung), Stärke-Regler, Entfernen; `tests/map-import.test.ts` (7).
- **Phase 7 – Lokale Ökologie (rein visuell):** `src/local/ecology.ts` (`fertility`/`moisture`/`forestDensity` 0..100, lokaler Luv/Lee-Effekt, Wasserzugang, deterministischer Hash-Jitter ohne neue RNG-Ziehung), optionale Felder auf `LocalTile`, `expandLandingTile` befüllt deterministisch, `deserializeGame`-Fallback für Alt-Saves, Zelle-Panel-Anzeige + `decorForCell` nutzt `forestDensity`; DF-Felder `rainfall`/`drainage` unangetastet; `tests/ecology.test.ts` (9).
- **Verifikation:** `npm test` 44 Dateien / 328/328 Tests grün, `npm run typecheck` grün, `npm run build` grün, Referenz-Hashes/`attempts` unverändert; weiterhin alles uncommittet (kein Commit/Push ohne Zustimmung).
