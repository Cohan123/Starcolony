import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, placeRoad, buildingStatus, colonyNotifications, finishConstruction,
  type ColonyState,
} from '../src/colony/simulation';

function syntheticMap(oreAt = (x: number, y: number) => (x === 8 && y === 2 ? 100 : 20)): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
    tiles.push({
      x, y, elevation: 200, rainfall: 50, temperature: 55, drainage: 50,
      volcanism: 10, savagery: 10, biome: 'GRASSLAND', water: 'NONE',
      rockName: 'Granit', flux: false, aquifer: false, oreRichness: oreAt(x, y),
    });
  }
  return {
    width: 14, height: 14, parentTileIndex: 0,
    parentTileX: 0, parentTileY: 0, parentBiome: 'GRASSLAND', tiles,
  };
}

function roadRow(c: ColonyState, local: LocalMap, x0: number, x1: number, y: number): void {
  for (let x = x0; x <= x1; x++) expect(placeRoad(c, local, x, y).ok).toBe(true);
}

describe('Gebäude-Statusfenster (buildingStatus)', () => {
  it('Mine: nominal aus Erzreichtum; blockiert ohne Personal/Straße, läuft sonst', () => {
    const local = syntheticMap();
    const c = newColony();
    const mine = placeBuilding(c, local, 'MINE', 8, 2);
    expect(mine.ok).toBe(true);
    if (!mine.ok) return;
    // Isoliert + (pop 6 reicht für Mine allein) nur Straßen-Grund:
    let st = buildingStatus(c, local, mine.building);
    expect(st.nominalPerDay).toBe(5); // Reichtum 100 -> 5/Tag (80-100-Staffel)
    expect(st.oreRichness).toBe(100);
    expect(st.productionPerDay).toBe(0);
    expect(st.reasons.some((r) => r.includes('Straßenverbindung'))).toBe(true);
    // Nachbar-Gebäude berühren lassen = verbunden (ohne Straße)
    expect(placeBuilding(c, local, 'POWER_PLANT', 10, 2).ok).toBe(true);
    finishConstruction(c); // Baustellen fertig -> Produktion läuft
    st = buildingStatus(c, local, mine.building);
    expect(st.connected).toBe(true);
    expect(st.productionPerDay).toBe(5);
    expect(st.reasons).toEqual([]);
    // Ohne Personal blockiert:
    c.population = 0;
    st = buildingStatus(c, local, mine.building);
    expect(st.staffed).toBe(false);
    expect(st.productionPerDay).toBe(0);
    expect(st.reasons.some((r) => r.includes('Kein Personal'))).toBe(true);
  });

  it('Fabrik: braucht Personal, Mine im Netz, Energie und ≥3 Erz', () => {
    const local = syntheticMap();
    const c = newColony();
    c.population = 20;
    const mine = placeBuilding(c, local, 'MINE', 8, 2);
    const fac = placeBuilding(c, local, 'FACTORY', 4, 2);
    const pow = placeBuilding(c, local, 'POWER_PLANT', 0, 0);
    expect(mine.ok && fac.ok && pow.ok).toBe(true);
    c.ore = 2; // erst nach dem Bauen verknappen
    finishConstruction(c);
    if (!fac.ok) return;
    // Fabrik (4..7) berührt Mine (8..9); Kraftwerk isoliert separat.
    let st = buildingStatus(c, local, fac.building);
    expect(st.reasons.some((r) => r.includes('Erz auf Lager'))).toBe(true);
    expect(st.productionPerDay).toBe(0);
    c.ore = 10;
    st = buildingStatus(c, local, fac.building);
    expect(st.reasons).toEqual([]);
    expect(st.productionPerDay).toBe(2);
    expect(st.producedKind).toBe('goods');
    // Mine weg (Abriss simuliert per Splice über removeBuilding-Pfad nicht nötig):
    c.buildings = c.buildings.filter((b) => b.type !== 'MINE');
    st = buildingStatus(c, local, fac.building);
    expect(st.reasons.some((r) => r.includes('Keine Mine'))).toBe(true);
  });

  it('Kraftwerk/Hydroponik: Produktion nur besetzt (+ verbunden bei Hydro)', () => {
    const local = syntheticMap();
    const c = newColony(); // pop 6
    const pow = placeBuilding(c, local, 'POWER_PLANT', 0, 0);
    const hyd = placeBuilding(c, local, 'HYDROPONICS', 5, 0);
    expect(pow.ok && hyd.ok).toBe(true);
    finishConstruction(c);
    if (!pow.ok || !hyd.ok) return;
    expect(buildingStatus(c, local, pow.building).energyProduceEffective).toBe(12);
    let st = buildingStatus(c, local, hyd.building);
    expect(st.productionPerDay).toBe(0); // Lücke x=4: nicht verbunden
    roadRow(c, local, 4, 4, 0);
    st = buildingStatus(c, local, hyd.building);
    expect(st.productionPerDay).toBe(6);
    expect(st.producedKind).toBe('food');
    c.population = 0;
    expect(buildingStatus(c, local, pow.building).energyProduceEffective).toBe(0);
  });

  it('Passive Gebäude: Zentrum/Außenposten ohne Blockaden, Lager/Wohnhaus-Besonderheiten', () => {
    const local = syntheticMap();
    const c = newColony();
    const center = placeBuilding(c, local, 'COLONY_CENTER', 1, 1);
    expect(center.ok).toBe(true);
    if (!center.ok) return;
    finishConstruction(c);
    const st = buildingStatus(c, local, center.building);
    expect(st.productionPerDay).toBe(2);
    expect(st.reasons).toEqual([]);
    const sto = placeBuilding(c, local, 'STORAGE', 6, 6);
    expect(sto.ok).toBe(true);
    if (sto.ok) expect(buildingStatus(c, local, sto.building).special).toContain('+200');
  });
});

describe('Kolonie-Meldungen (colonyNotifications)', () => {
  it('Energiemangel + Nahrung leer sind Fehler an erster Stelle', () => {
    const local = syntheticMap();
    const c = newColony();
    c.population = 6;
    // Verbraucher ohne Erzeuger: Fabrik -> Netto negativ (erst bauen, dann verknappen)
    expect(placeBuilding(c, local, 'FACTORY', 0, 0).ok).toBe(true);
    // Fertiges Wohnhaus beendet die Einführungsration -> Bilanz negativ (vor dem Verknappen bauen).
    expect(placeBuilding(c, local, 'HABITAT', 5, 5).ok).toBe(true);
    finishConstruction(c);
    c.food = 0;
    c.ore = 0;
    const notifs = colonyNotifications(c, local);
    expect(notifs[0].severity).toBe('error');
    expect(notifs.some((n) => n.title === 'Energiemangel')).toBe(true);
    expect(notifs.some((n) => n.title === 'Nahrungsbilanz negativ')).toBe(true);
    expect(notifs.some((n) => n.title === 'Energiemangel')).toBe(true);
  });

  it('Nahrung schrumpft: Warnung mit Reichweite; Gründungshinweis; Gebäude-Gründe mit buildingId', () => {
    const local = syntheticMap();
    const c = newColony();
    c.population = 6;
    c.food = 5; // Verbrauch 6, Basis +1 -> Bilanz -5, <1 Tag Reserve -> error-nah
    const mine = placeBuilding(c, local, 'MINE', 8, 2);
    expect(mine.ok).toBe(true);
    // Fertiges Wohnhaus beendet die Einführungsration -> Bilanz negativ bei Nahrung 5.
    expect(placeBuilding(c, local, 'HABITAT', 1, 1).ok).toBe(true);
    finishConstruction(c);
    const notifs = colonyNotifications(c, local, { foundingRequired: 'COLONY_CENTER' });
    expect(notifs.some((n) => n.title === 'Gründung ausstehend')).toBe(true);
    expect(notifs.some((n) => n.title === 'Nahrungsbilanz negativ')).toBe(true);
    const mineNotif = mine.ok ? notifs.find((n) => n.buildingId === mine.building.id) : undefined;
    expect(mineNotif).toBeDefined();
    expect(mineNotif?.message).toContain('Straßenverbindung');
    // Sortierung: Fehler vor Warnungen
    const severities = notifs.map((n) => n.severity);
    const firstWarn = severities.indexOf('warning');
    const lastError = severities.lastIndexOf('error');
    expect(lastError === -1 || firstWarn === -1 || lastError < firstWarn).toBe(true);
  });

  it('Volle Kolonie ohne Meldungen: keine Fehler (nur ggf. Hinweise)', () => {
    const local = syntheticMap();
    const c = newColony();
    c.food = 100;
    expect(placeBuilding(c, local, 'COLONY_CENTER', 1, 1).ok).toBe(true);
    // Zentrum verbraucht 1 Energie — Kraftwerk daneben, sonst Energiemangel-Fehlermeldung zu Recht.
    expect(placeBuilding(c, local, 'POWER_PLANT', 4, 1).ok).toBe(true);
    const notifs = colonyNotifications(c, local, { foundingRequired: null });
    expect(notifs.filter((n) => n.severity === 'error')).toEqual([]);
  });
});
