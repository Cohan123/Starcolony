import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, placeRoad, tickColony, finishConstruction,
  type ColonyState,
} from '../src/colony/simulation';
import {
  setZone, zoneAt, computeZoneDemand, computeSupplyInfo, developZones,
  classifyPlanetKind, PLANET_ZONE_MODIFIERS,
} from '../src/colony/zones';

function syntheticMap(waterAt?: (x: number, y: number) => boolean): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
    tiles.push({
      x, y, elevation: 200, rainfall: 50, temperature: 55, drainage: 50,
      volcanism: 10, savagery: 10, biome: 'GRASSLAND',
      water: waterAt?.(x, y) ? 'LAKE' : 'NONE',
      rockName: 'Granit', flux: false, aquifer: false, oreRichness: 80,
    });
  }
  return {
    width: 14, height: 14, parentTileIndex: 0,
    parentTileX: 0, parentTileY: 0, parentBiome: 'GRASSLAND', tiles,
  };
}

function roadRow(c: ColonyState, local: LocalMap, y: number, x0: number, x1: number): void {
  for (let x = x0; x <= x1; x++) expect(placeRoad(c, local, x, y).ok).toBe(true);
}

function zoneRect(c: ColonyState, local: LocalMap, x0: number, y0: number, x1: number, y1: number, type: 'RESIDENTIAL' | 'COMMERCIAL' | 'INDUSTRIAL'): void {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    expect(setZone(c, local, x, y, type).ok).toBe(true);
  }
}

describe('Zonen: Ausweisung', () => {
  it('setzen, ändern, freigeben; Wasser/Gebäude/Straße abgelehnt', () => {
    const local = syntheticMap((x, y) => x === 0 && y === 0);
    const c = newColony();
    expect(setZone(c, local, 2, 2, 'RESIDENTIAL').ok).toBe(true);
    expect(zoneAt(c, 2, 2)).toBe('RESIDENTIAL');
    expect(setZone(c, local, 2, 2, 'INDUSTRIAL').ok).toBe(true);
    expect(zoneAt(c, 2, 2)).toBe('INDUSTRIAL');
    expect(setZone(c, local, 2, 2, null).ok).toBe(true);
    expect(zoneAt(c, 2, 2)).toBeUndefined();
    const wet = setZone(c, local, 0, 0, 'RESIDENTIAL');
    expect(wet.ok).toBe(false);
    if (!wet.ok) expect(wet.error).toBe('WATER');
    expect(placeBuilding(c, local, 'STORAGE', 5, 5).ok).toBe(true);
    const occ = setZone(c, local, 5, 5, 'COMMERCIAL');
    expect(occ.ok).toBe(false);
    roadRow(c, local, 8, 0, 2);
    const rd = setZone(c, local, 1, 8, 'COMMERCIAL');
    expect(rd.ok).toBe(false);
    if (!rd.ok) expect(rd.error).toBe('ROAD');
  });
});

describe('Zonen: Planetklassifikation & Modifikatoren', () => {
  it('leitet die Klasse aus Temperatur/Hydrologie/Tektonik ab', () => {
    expect(classifyPlanetKind({ meanTempK: 288, hydrology: 90, tectonicActivity: 50 })).toBe('OCEAN');
    expect(classifyPlanetKind({ meanTempK: 360, hydrology: 20, tectonicActivity: 80 })).toBe('LAVA');
    expect(classifyPlanetKind({ meanTempK: 240, hydrology: 30, tectonicActivity: 50 })).toBe('ICE');
    expect(classifyPlanetKind({ meanTempK: 300, hydrology: 10, tectonicActivity: 50 })).toBe('DESERT');
    expect(classifyPlanetKind({ meanTempK: 290, hydrology: 60, tectonicActivity: 50 })).toBe('EARTH_LIKE');
    expect(classifyPlanetKind({ meanTempK: 288, hydrology: 20, tectonicActivity: 50 })).toBe('ROCKY');
  });

  it('Steinplanet begünstigt Industrie (Nachfrage +15, Kosten ×0.8)', () => {
    expect(PLANET_ZONE_MODIFIERS.ROCKY.demand.INDUSTRIAL).toBe(15);
    expect(PLANET_ZONE_MODIFIERS.ROCKY.costFactor.INDUSTRIAL).toBe(0.8);
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'MINE', 8, 0).ok).toBe(true);
    finishConstruction(c);
    c.goods = 10;
    const earth = computeZoneDemand(c, local, 'EARTH_LIKE');
    const rocky = computeZoneDemand(c, local, 'ROCKY');
    expect(rocky.industrial).toBeGreaterThan(earth.industrial);
  });
});

describe('Zonen: Nachfrage (RCI)', () => {
  it('Wohnnachfrage hoch bei vollem Haus, negativ bei viel Leerstand', () => {
    const local = syntheticMap();
    const c = newColony(); // Pop 6, Wohnraum 6 (voll)
    const before = computeZoneDemand(c, local, 'EARTH_LIKE');
    expect(before.residential).toBeGreaterThan(40);
    expect(placeBuilding(c, local, 'HABITAT', 1, 1).ok).toBe(true);
    finishConstruction(c); // Wohnraum 16, Leerstand 10/16 = 62 %
    const after = computeZoneDemand(c, local, 'EARTH_LIKE');
    expect(after.residential).toBeLessThan(0);
    expect(after.freeHousing).toBe(10);
  });

  it('Industrienachfrage steigt mit Mine, niedrigen Gütern und Erzvorrat', () => {
    const local = syntheticMap();
    const mk = (withMine: boolean, goods: number): ColonyState => {
      const c = newColony();
      if (withMine) {
        expect(placeBuilding(c, local, 'MINE', 8, 0).ok).toBe(true);
        finishConstruction(c);
      }
      c.goods = goods;
      c.ore = 60;
      return c;
    };
    const withMineLowGoods = computeZoneDemand(mk(true, 10), local, 'EARTH_LIKE').industrial;
    const noMineLowGoods = computeZoneDemand(mk(false, 10), local, 'EARTH_LIKE').industrial;
    const withMineFullGoods = computeZoneDemand(mk(true, 100), local, 'EARTH_LIKE').industrial;
    expect(withMineLowGoods).toBeGreaterThan(noMineLowGoods);
    expect(withMineLowGoods).toBeGreaterThan(withMineFullGoods);
  });

  it('Versorgungswert reagiert auf Energiemangel', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'FACTORY', 0, 0).ok).toBe(true); // Verbraucher ohne Kraftwerk
    finishConstruction(c);
    c.population = 10;
    const supply = computeSupplyInfo(c, local, 'EARTH_LIKE');
    expect(supply.energy).toBeLessThan(25); // Energiemangel drückt den Teilwert (Netto −3)
    expect(supply.score).toBeLessThan(75);
  });
});

describe('Zonen: automatische Bebauung', () => {
  it('Wohnhaus entsteht in Wohnzone an der Straße (Stufe 1, Bauphase, Kosten abgezogen)', () => {
    const local = syntheticMap();
    const c = newColony();
    roadRow(c, local, 5, 0, 6);
    zoneRect(c, local, 2, 2, 5, 4, 'RESIDENTIAL');
    const oreBefore = c.ore, goodsBefore = c.goods;
    const dev = developZones(c, local);
    expect(dev.placed).toHaveLength(1);
    const b = dev.placed[0];
    expect(b.type).toBe('HABITAT');
    expect(b.zone).toBe('RESIDENTIAL');
    expect(b.zoneLevel).toBe(1);
    expect(b.constructionRemaining).toBe(2); // Wohnhaus-Bauzeit
    expect(c.ore).toBe(oreBefore - 12);
    expect(c.goods).toBe(goodsBefore - 8);
  });

  it('Ohne Infrastruktur (keine Straße, kein Gebäude daneben) entsteht nichts', () => {
    const local = syntheticMap();
    const c = newColony();
    zoneRect(c, local, 8, 2, 11, 4, 'RESIDENTIAL');
    const dev = developZones(c, local);
    expect(dev.placed).toHaveLength(0);
  });

  it('Ohne Ressourcen entsteht nichts', () => {
    const local = syntheticMap();
    const c = newColony();
    roadRow(c, local, 5, 0, 6);
    zoneRect(c, local, 2, 2, 5, 4, 'RESIDENTIAL');
    c.ore = 0; c.goods = 0;
    expect(developZones(c, local).placed).toHaveLength(0);
  });

  it('Gewerbe-Kiosk entsteht bei Nachfrage mit Kraftwerk (Energie/Personal frei)', () => {
    const local = syntheticMap();
    const c = newColony(); // Pop 6
    expect(placeBuilding(c, local, 'POWER_PLANT', 0, 6).ok).toBe(true);
    finishConstruction(c);
    roadRow(c, local, 5, 0, 6);
    zoneRect(c, local, 2, 2, 5, 4, 'COMMERCIAL');
    const dev = developZones(c, local);
    expect(dev.placed.some((b) => b.type === 'COM_KIOSK' && b.zone === 'COMMERCIAL')).toBe(true);
  });

  it('Industrie entsteht nicht ohne Mine (Rohstoffbasis fehlt)', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'POWER_PLANT', 0, 6).ok).toBe(true);
    finishConstruction(c);
    roadRow(c, local, 5, 0, 6);
    zoneRect(c, local, 2, 2, 5, 4, 'INDUSTRIAL');
    c.goods = 5; c.ore = 60;
    const dev = developZones(c, local);
    expect(dev.placed.filter((b) => b.zone === 'INDUSTRIAL')).toHaveLength(0);
  });
});

describe('Zonen: Auf- und Abstieg', () => {
  it('Aufstieg nach 3 Tagen mit Nachfrage+Versorgung: Wohnhaus → Familienhaus', () => {
    const local = syntheticMap();
    const c = newColony();
    zoneRect(c, local, 1, 1, 5, 5, 'RESIDENTIAL');
    const hab = placeBuilding(c, local, 'HABITAT', 1, 1);
    const pow = placeBuilding(c, local, 'POWER_PLANT', 5, 0); // per Straße (Zeile 0) verbunden, außerhalb der 2×2-Aufstiegsfläche
    expect(hab.ok && pow.ok).toBe(true);
    roadRow(c, local, 0, 1, 4);
    if (!hab.ok) return;
    hab.building.zone = 'RESIDENTIAL';
    hab.building.zoneLevel = 1;
    finishConstruction(c);
    c.population = 16; // Wohnraum 16 voll -> Wohnnachfrage hoch
    c.food = 200; c.goods = 50; c.ore = 80;
    let upgraded = false;
    for (let day = 0; day < 3 && !upgraded; day++) {
      const dev = developZones(c, local);
      upgraded = dev.upgraded.length > 0;
      if (upgraded) {
        expect(dev.upgraded[0].to.type).toBe('RES_HOUSE');
        expect(dev.upgraded[0].to.zoneLevel).toBe(2);
        expect(dev.upgraded[0].to.constructionRemaining).toBe(3);
      }
    }
    expect(upgraded).toBe(true);
    expect(c.buildings.some((b) => b.type === 'RES_HOUSE')).toBe(true);
  });

  it('Rückstufung bei negativer Nachfrage nach 5 Tagen: Familienhaus → Wohnhaus', () => {
    const local = syntheticMap();
    const c = newColony(); // Pop 6, großer Leerstand
    zoneRect(c, local, 1, 1, 4, 4, 'RESIDENTIAL');
    const house = placeBuilding(c, local, 'RES_HOUSE', 1, 1);
    expect(house.ok).toBe(true);
    if (!house.ok) return;
    house.building.zone = 'RESIDENTIAL';
    house.building.zoneLevel = 2;
    finishConstruction(c);
    c.food = 100; c.goods = 50;
    let downgraded = false;
    for (let day = 0; day < 5 && !downgraded; day++) {
      const dev = developZones(c, local);
      downgraded = dev.downgraded.length > 0;
      if (downgraded) {
        expect(dev.downgraded[0].to.type).toBe('HABITAT');
        expect(dev.downgraded[0].to.zoneLevel).toBe(1);
      }
    }
    expect(downgraded).toBe(true);
  });

  it('Wachstum läuft auch über Zonenhäuser (Familienhaus +10…24 Wohnraum, verbunden)', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'RES_HOUSE', 1, 1).ok).toBe(true);
    expect(placeBuilding(c, local, 'POWER_PLANT', 5, 1).ok).toBe(true);
    expect(placeBuilding(c, local, 'HYDROPONICS', 1, 3).ok).toBe(true); // berührt RES_HOUSE unten: Bilanz +1 -> Wachstum
    expect(placeRoad(c, local, 3, 1).ok).toBe(true);
    expect(placeRoad(c, local, 4, 1).ok).toBe(true);
    finishConstruction(c);
    c.food = 100; c.goods = 10; c.population = 6;
    const rep = tickColony(c, local);
    expect(rep.populationDelta).toBe(1);
    expect(c.population).toBe(7);
  });

  it('Gewerbe verbraucht Güter zur Versorgung (Tick)', () => {
    const local = syntheticMap();
    const c = newColony();
    c.population = 10;
    expect(placeBuilding(c, local, 'POWER_PLANT', 0, 0).ok).toBe(true);
    const store = placeBuilding(c, local, 'COM_STORE', 4, 0); // berührt Kraftwerk (x3|4)
    expect(store.ok).toBe(true);
    finishConstruction(c);
    c.goods = 10; c.food = 100;
    tickColony(c, local);
    expect(c.goods).toBe(9); // 1 Gut Warenversorgung (kein Wachstum ohne Wohnhaus)
  });
});
