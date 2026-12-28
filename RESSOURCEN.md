# StarColony – Ressourcen & Gebäude

> Stand: 2026-12-17 · Quelle: `src/colony/simulation.ts` (`BUILDING_DEFS`) und `src/planet/planetNetwork.ts`
> Alle Werte gelten **pro Kolonie**. Gebäude arbeiten erst nach Fertigstellung (Bodenplatten → Grundgerüst → Rohbau → fertig) und nur mit zugeteiltem Personal bzw. — wo nötig — Straßenverbindung.

## 1. Ressourcen im Überblick

| Ressource | Startwert | Wozu / wohin | Obergrenze |
|---|---|---|---|
| **Erz** ⬡ | 150 | Baumaterial (Gebäude, Straßen), Eingang der Fabrik (3 Erz → 2 Güter/Tag), Handelsgut | Lagerkapazität (Basis 300, +200 je fertigem Lager) |
| **Güter** ⚙ | 80 | Baumaterial (Gebäude), Bevölkerungswachstum (1 Gut je +1 Kolonist), Handelsgut | Lagerkapazität |
| **Nahrung** 🌿 | 100 | Verbrauch: 1/Kolonist/Tag. Ohne Nahrung kein Wachstum bzw. Rückgang (−1/Tag) | Lagerkapazität |
| **Energie** ⚡ | 0 (Bilanz) | Wird pro Tag erzeugt/verbraucht (kein Lager). Fabriken laufen nur bei Bilanz ≥ 0 | — |
| **Bevölkerung** 👥 | 6 Kolonisten | Arbeitskraft für Gebäude (Personal) und Esser (1 Nahrung/Tag) | Wohnraum (Basis 6, +10 je fertigem Wohnhaus) |
| **Wohnraum** | 6 Plätze | Begrenzt die Bevölkerung; Wachstum nur mit angebundenem Wohnhaus + Nahrung | — |
| **Lagerkapazität** | 300 | Deckel für Erz, Güter und Nahrung zusammen je Ressource | +200 je fertigem Lager |

**Wichtigste Verbrauchswerte außerhalb der Gebäude:**

| Posten | Verbrauch |
|---|---|
| Straße (je Zelle) | 1 Erz |
| Bevölkerung | 1 Nahrung / Kolonist / Tag |
| Bevölkerungswachstum | 1 Gut je +1 Kolonist (nur mit verbundenem, fertigem Wohnhaus, freiem Wohnraum und Nahrung nach dem Essen) |
| Fabrik-Eingang | 3 Erz / Tag → 2 Güter / Tag |

**Passive Nahrungsbasis (ohne Gebäudearbeit):**

| Situation | Nahrung/Tag |
|---|---|
| Einführungsration (bis zum ersten fertigen Wohnhaus) | **+6** → Nahrungsbilanz startet bei ±0 (6 Kolonisten × 1) |
| Danach, fertiges Koloniezentrum (Hauptstadt) | +2 |
| Danach, Außenposten-Kolonie | +1 |

## 2. Gebäudetypen

| Gebäude | Fläche | Baukosten (Erz / Güter) | Bauzeit | Energie Verbrauch / Erzeugung | Personal | Produktion / Ertrag pro Tag | Eingang / Verbrauch pro Tag | Bonus / Wirkung |
|---|---|---|---|---|---|---|---|---|
| **Mine** | 2×2 | 10 / 5 | 2 Tage | 2 / 0 | 1 | **Erz**: 3 (Reichtum 40–59), 4 (60–79), 5 (80–100) | — | Braucht Anker-Erzreichtum ≥ 40, Straßenverbindung |
| **Fabrik** | 4×4 | 25 / 10 | 4 Tage | 3 / 0 | 2 | **2 Güter** | **3 Erz** | Nur bei Energiebilanz ≥ 0, Straßenverbindung und Mine im selben Netz |
| **Kraftwerk** | 4×4 | 15 / 15 | 3 Tage | 0 / **12** | 2 | **12 Energie** | — | Versorgt alle Verbraucher der Kolonie |
| **Lager** | 4×4 | 8 / 2 | 2 Tage | 0 / 0 | 0 (passiv) | — | — | **+200 Lagerkapazität** (Erz/Güter/Nahrung) |
| **Wohnhaus** | 1×1 | 12 / 8 | 2 Tage | 0 / 0 | 0 (passiv) | — | 1 Gut je neuem Kolonisten (Wachstum) | **+10 Wohnraum**; Wachstum nur verbunden |
| **Hydroponik** | 3×2 | 18 / 8 | 3 Tage | 2 / 0 | 2 | **6 Nahrung** | — | Braucht Straßenverbindung |
| **Logistikzentrum** | 4×4 | 30 / 15 | 3 Tage | 2 / 0 | 1 | — (Handel) | — | Export/Import je Ressource einstellbar; besetzt: Versandkapazität je Route ×2 (Erz 8 statt 4, Güter 6 statt 3 pro Tag) |
| **Koloniezentrum** | 3×3 | 20 / 10 | 3 Tage | 0 / 0 | 0 (passiv) | **2 Nahrung** (passiv, nach Fertigstellung) | — | **Pflicht-Erstgebäude der 1. Kolonie = Hauptstadt** (nur 1× pro Planet); übrige Gebäude erst danach |
| **Außenposten** | 2×2 | 10 / 5 | 2 Tage | 0 / 0 | 0 (passiv) | **1 Nahrung** (passiv, nach Fertigstellung) | — | **Pflicht-Erstgebäude jeder weiteren Kolonie**, sobald eine Hauptstadt existiert; übrige Gebäude erst danach |

### Zonengebäude (automatisch errichtet, nicht manuell platzierbar)

| Gebäude | Zone/Stufe | Fläche | Baukosten (Erz / Güter) | Bauzeit | Energie | Personal (= Arbeitsplätze) | Produktion / Verbrauch pro Tag | Bonus |
|---|---|---|---|---|---|---|---|---|
| Wohnhaus (HABITAT) | Wohnen 1 | 1×1 | 12 / 8 | 2 | 0 | 0 | — | +10 Wohnraum |
| Familienhaus (RES_HOUSE) | Wohnen 2 | 2×2 | 16 / 10 | 3 | 1 | 0 | — | +24 Wohnraum |
| Wohnblock (RES_APARTMENT) | Wohnen 3 | 3×3 | 30 / 18 | 4 | 2 | 0 | — | +40 Wohnraum |
| Wohnturm (RES_TOWER) | Wohnen 4 | 3×3 | 45 / 25 | 5 | 3 | 0 | — | +64 Wohnraum |
| Kiosk (COM_KIOSK) | Gewerbe 1 | 1×1 | 6 / 3 | 2 | 1 | 1 | Versorgung (0 Güter) | 1 Arbeitsplatz |
| Laden (COM_STORE) | Gewerbe 2 | 2×2 | 12 / 6 | 3 | 1 | 2 | −1 Gut (Versorgung) | 2 Arbeitsplätze |
| Markt (COM_MARKET) | Gewerbe 3 | 3×2 | 20 / 10 | 3 | 2 | 3 | −1 Gut (Versorgung) | 3 Arbeitsplätze |
| Einkaufszentrum (COM_MALL) | Gewerbe 4 | 3×3 | 30 / 15 | 4 | 3 | 4 | −2 Güter (Versorgung) | 4 Arbeitsplätze |
| Werkstatt (IND_WORKSHOP) | Industrie 1 | 2×2 | 12 / 6 | 2 | 1 | 1 | **+1 Gut** aus 2 Erz | 1 Arbeitsplatz |
| Fabrik (FACTORY) | Industrie 2 | 4×4 | 25 / 10 | 4 | 3 | 2 | **+2 Güter** aus 3 Erz | 2 Arbeitsplätze |
| Industriekomplex (IND_COMPLEX) | Industrie 3 | 3×3 | 35 / 18 | 4 | 3 | 3 | **+4 Güter** aus 5 Erz | 3 Arbeitsplätze |
| Industriehub (IND_HUB) | Industrie 4 | 4×4 | 50 / 25 | 5 | 4 | 4 | **+6 Güter** aus 7 Erz | 4 Arbeitsplätze |

Aufstieg nur bei Nachfrage ≥ 25 und Versorgungswert (40/60/80 für Stufe 2/3/4) über 3 Tage; Rückstufung nach 5 Tagen schlechter Versorgung/Nachfrage, Aufgabe auf Stufe 1 nach 8 Tagen. Planet-Modifikatoren (Stein/Lava/Wüste/Eis/Erdähnlich/Ozean) passen Nachfrage, Baukosten und Versorgung an (`PLANET_ZONE_MODIFIERS` in `src/colony/zones.ts`).

### Hinweise zu den Werten

- **Energie** zählt nur von fertigen, besetzten Gebäuden: Erzeugung (Kraftwerk 12) minus Verbrauch aller besetzten Gebäude. Die Fabrik steht bei negativer Bilanz still.
- **Personal** wird nach Priorität zugeteilt: Kraftwerk → Hydroponik → Mine → Fabrik → Logistikzentrum → übrige. Gebäude mit Personalbedarf 0 (Lager, Wohnhaus, Koloniezentrum, Außenposten) sind passiv. Baustellen bekommen kein Personal.
- **Straßenverbindung** brauchen Mine, Fabrik, Hydroponik und Wohnhaus (für Wachstum). Berührende Grundflächen zählen als Verbindung, ohne dass eine Straße dazwischen liegen muss. Kraftwerk, Lager, Logistikzentrum, Koloniezentrum und Außenposten brauchen keine Straße.
- **Bauzeit** läuft in Tag-Ticks (Bodenplatten → Grundgerüst → Rohbau → fertig); im Pause-Modus (Stufe 0) bleibt ein frisch platziertes Gebäude in Stufe „Bodenplatten“ stehen.
- **Handel** (Tor-Kolonien, `src/planet/planetNetwork.ts`): je Route bis 4 Erz / 3 Güter pro Tag (Basis), mit besetztem Logistikzentrum 8 Erz / 6 Güter; Versand nur aus Überschüssen (Erz-Versand ab Bestand ≥ 4, Güter nur bei Bestand > 20) und nur in den erlaubten Richtungen (Routing).

## Nahrung: Bilanz, Notrationierung, Planetgebäude, Forschung, Handel

**Bindende Regel:** Bevölkerungswachstum nur bei **positiver** täglicher Nahrungsbilanz
(Produktion + Einfuhr − Verbrauch − Ausfuhr). Bilanz 0 oder negativ → kein Zuzug
(Vorrat gleicht das **nicht** aus); bei negativer Bilanz Warnmeldung. Verbrauch: 1 Nahrung/Kolonist/Tag.

| Zustand | Bedingung | Wirkung |
|---|---|---|
| Ausreichend | Bilanz > 0 | Wachstum möglich (mit Wohnraum + Gut) |
| Ausgeglichen | Bilanz = 0 | Kein Zuzug, Bevölkerung bleibt |
| Unterversorgung | Bilanz < 0 | Zuzug gestoppt, Warnmeldung mit Defizit |
| Kritisch (Notrationierung) | Vorrat nach Produktion < 1 Tagesverbrauch | Verbrauch **50 %**, Zufriedenheit −5/Tag, Wachstum gestoppt, kein Bevölkerungsverlust am ersten Tag; Ende bei ≥ 2 Tagesverbrauch (Hysterese) |

Länger kritisch (Zufriedenheit 0) → schleichender Bevölkerungsrückgang (−1/Tag).

**Planetenspezifische Nahrungsgebäude** (nur auf passendem Planetentyp baubar; Hydroponik überall):

| Planetentyp | Gebäude | Nahrung/Tag | Personal | Energie/Tag | Kosten (Erz/Güter) |
|---|---|---:|---:|---:|---|
| Stein | Hydroponikanlage (HYDROPONICS) | 6 | 2 | 2 | 18 / 8 |
| Lava | Geothermische Hydroponik | 7 | 2 | 1 | 20 / 10 |
| Wüste | Klimatisiertes Gewächshaus | 5 | 2 | 4 | 22 / 10 |
| Erdähnlich | Landwirtschaftsbetrieb | 10 | 3 | 2 | 16 / 8 |
| Ozean | Algenfarm | 9 | 3 | 2 | 20 / 10 |
| Eis | Thermisches Gewächshaus | 6 | 2 | 3 | 20 / 10 |

**Forschung** (Panel „Forschung“, einmalig je Kolonie, Kosten in Erz/Gütern):

| Technologie | Effekt | Kosten |
|---|---|---|
| Optimierte Hydroponik | +20 % Hydroponik & Geothermische Hydroponik | 30 / 15 |
| Genetisch optimierte Nutzpflanzen | +20 % Landwirtschaft | 30 / 15 |
| Automatisierte Nahrungsproduktion | −1 Arbeiter bei allen Nahrungsgebäuden | 60 / 30 |
| Effiziente Klimatisierung | −1 Energie bei Wüsten-/Eis-Gewächshäusern | 40 / 20 |
| Industrielle Algenzucht | +20 % Algenfarmen | 30 / 15 |

**Nahrungshandel:** Kapazität 4/Tag je Route, mit besetztem Logistikzentrum 8/Tag. Export nur aus
Überschuss oberhalb eines **5-Tage-Puffers** (5 × Bevölkerungszahl); Empfänger nur unter diesem Puffer.
Sequentielle Abbuchung verhindert Doppelreservierung. Handelssaldo fließt in die Nahrungsbilanz ein.

## 3. Schnellreferenz: Verbrauch je Gebäude (fertig & besetzt)

| Gebäude | Erz/Tag | Güter/Tag | Nahrung/Tag | Energie/Tag | Personal |
|---|---:|---:|---:|---:|---:|
| Mine | **+3 bis +5** (nach Reichtum) | — | — | −2 | 1 |
| Fabrik | **−3** | **+2** | — | −3 | 2 |
| Kraftwerk | — | — | — | **+12** | 2 |
| Lager | — | — | — | 0 | 0 |
| Wohnhaus | — | −1 (nur bei Wachstum) | — | 0 | 0 |
| Hydroponik | — | — | **+6** | −2 | 2 |
| Logistikzentrum | — | — | — | −2 | 1 |
| Koloniezentrum | — | — | **+2** (passiv) | 0 | 0 |
| Außenposten | — | — | **+1** (passiv) | 0 | 0 |
| Bevölkerung (je Kolonist) | — | — | −1 | — | — |
| Straße (einmalig je Zelle) | −1 | — | — | — | — |
