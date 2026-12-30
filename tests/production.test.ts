import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  PRODUCTION_DEFS, runProduction, type ProductionType, type Stock,
} from '../src/colony/production';
import {
  BUILDING_DEFS, newColony, placeBuilding, tickColony, dailyBalance, finishConstruction,
  buildingStatus, stockOf, type ColonyState,
} from '../src/colony/simulation';
import { newGame, serializeGame, deserializeGame, syncLegacyFields } from '../src/save/savegame';

function syntheticMap(oreAt: (x: number, y: number) => number = () => 80): LocalMap {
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

function newProductionColony(): ColonyState {
  return newColony();
}

describe('Neue Förder- und Produktionsstätten: Daten', () => {
  it('alle Typen aus PRODUCTION_DEFS sind in BUILDING_DEFS abgeleitet', () => {
    const types = Object.keys(PRODUCTION_DEFS) as ProductionType[];
    expect(types.length).toBeGreaterThanOrEqual(12);
    for (const pt of types) {
      const p = PRODUCTION_DEFS[pt];
      const d = BUILDING_DEFS[pt];
      expect(d.productionType).toBe(pt);
      expect(d.labelDe).toBe(p.name);
      expect([d.costOre, d.costGoods]).toEqual([p.cost.ore, p.cost.goods]);
      expect([d.buildDays, d.footprintW, d.footprintH]).toEqual([p.buildDays, p.size[0], p.size[1]]);
      expect([d.populationUse, d.energyUse, d.energyProduce]).toEqual([p.workers, p.energy, 0]);
      expect(d.description.length).toBeGreaterThan(10);
    }
  });
});

describe('Neue Produktionsstätten: Speichern/Laden', () => {
  it('alter Spielstand ohne stock lädt und tickt ohne Fehler', () => {
    const local = syntheticMap();
    const state = newGame('old-save-seed');
    state.colonies = [{ tileIndex: 0, local, colony: newColony() }];
    state.activeColonyIndex = 0;
    syncLegacyFields(state);
    const raw = JSON.parse(serializeGame(state));
    delete raw.colonies[0].colony.stock;
    const loaded = deserializeGame(JSON.stringify(raw));
    expect(loaded.colony).toBeTruthy();
    expect(loaded.colony!.stock).toBeUndefined();
    const before = loaded.colony!.tick;
    expect(() => tickColony(loaded.colony!, loaded.local!)).not.toThrow();
    expect(loaded.colony!.tick).toBe(before + 1);
    expect(stockOf(loaded.colony!, 'water')).toBe(0);
  });

  it('stock übersteht Speichern und Laden', () => {
    const local = syntheticMap();
    const state = newGame('stock-save-seed');
    state.colonies = [{ tileIndex: 0, local, colony: newColony() }];
    state.activeColonyIndex = 0;
    syncLegacyFields(state);
    state.colony!.stock = { water: 12, metal: 5, electronics: 1 };
    const loaded = deserializeGame(serializeGame(state));
    expect(loaded.colony!.stock).toEqual({ water: 12, metal: 5, electronics: 1 });
  });
});

describe('Neue Produktionsstätten: runProduction', () => {
  it('ROCKY, leerer Bestand, Deckel 300, 10 Tage: goods 80, water 20, gas 10', () => {
    const active: ProductionType[] = [
      'CONSUMER_FACTORY', 'CONSUMER_FACTORY', 'CHEMICAL_PLANT',
      'PLANTATION', 'WATER_EXTRACTOR', 'GAS_EXTRACTOR',
    ];
    let stock: Stock = {};
    for (let day = 0; day < 10; day++) stock = runProduction(stock, active, 'ROCKY', 300);
    expect(stock.goods).toBe(80);
    expect(stock.water).toBe(20);
    expect(stock.gas).toBe(10);
  });

  it('ohne Eingangsmaterial oder bei vollem Ausgangslager wird nichts verbraucht', () => {
    const noInput = runProduction({ ore: 0 }, ['SMELTER'], 'EARTH_LIKE', 300);
    expect(noInput.ore).toBe(0);
    expect(noInput.metal ?? 0).toBe(0);

    const partial = runProduction({ crops: 5, chemicals: 0 }, ['CONSUMER_FACTORY'], 'EARTH_LIKE', 300);
    expect(partial.crops).toBe(5);
    expect(partial.chemicals ?? 0).toBe(0);
    expect(partial.goods ?? 0).toBe(0);

    const full = runProduction({ ore: 10, metal: 300 }, ['SMELTER'], 'EARTH_LIKE', 300);
    expect(full.ore).toBe(10);
    expect(full.metal).toBe(300);

    const smelt = runProduction({ ore: 10 }, ['SMELTER'], 'EARTH_LIKE', 300);
    expect(smelt.ore).toBe(7);
    expect(smelt.metal).toBe(2);
  });
});

describe('Neue Produktionsstätten: Tick-Bedingungen', () => {
  function placeExtractorWithStorage(finish = true): { c: ColonyState; local: LocalMap } {
    const local = syntheticMap();
    const c = newProductionColony();
    c.orbitalEnergyBonus = 10;
    expect(placeBuilding(c, local, 'WATER_EXTRACTOR', 0, 0).ok).toBe(true);
    expect(placeBuilding(c, local, 'STORAGE', 2, 0).ok).toBe(true);
    if (finish) finishConstruction(c);
    return { c, local };
  }

  it('läuft nur fertig, besetzt, verbunden und bei Energiebilanz >= 0', () => {
    // Positivkontrolle: fertig, besetzt, verbunden, Energie >= 0 → 4 Wasser/Tag.
    const run = placeExtractorWithStorage();
    tickColony(run.c, run.local, { planetKind: 'ROCKY' });
    expect(run.c.stock?.water).toBe(4);

    // Unfertig: Baustelle produziert nichts.
    const building = placeExtractorWithStorage(false);
    tickColony(building.c, building.local, { planetKind: 'ROCKY' });
    expect(building.c.stock?.water ?? 0).toBe(0);

    // Negative Energiebilanz: nichts.
    const noEnergy = placeExtractorWithStorage();
    noEnergy.c.orbitalEnergyBonus = 0;
    tickColony(noEnergy.c, noEnergy.local, { planetKind: 'ROCKY' });
    expect(noEnergy.c.stock?.water ?? 0).toBe(0);

    // Kein Personal: nichts.
    const noStaff = placeExtractorWithStorage();
    noStaff.c.population = 0;
    tickColony(noStaff.c, noStaff.local, { planetKind: 'ROCKY' });
    expect(noStaff.c.stock?.water ?? 0).toBe(0);

    // Keine Verbindung: nichts.
    const local = syntheticMap();
    const isolated = newProductionColony();
    isolated.orbitalEnergyBonus = 10;
    expect(placeBuilding(isolated, local, 'WATER_EXTRACTOR', 0, 0).ok).toBe(true);
    finishConstruction(isolated);
    tickColony(isolated, local, { planetKind: 'ROCKY' });
    expect(isolated.stock?.water ?? 0).toBe(0);
  });
});

describe('Neue Produktionsstätten: dailyBalance', () => {
  it('sagt Erz und Güter mit Schmelzhütte und Konsumgüterfabrik korrekt voraus (keine Mutation)', () => {
    const local = syntheticMap(() => 80);
    const c = newProductionColony();
    c.population = 20;
    c.ore = 100;
    c.goods = 80;
    c.food = 100;
    c.stock = { crops: 10, chemicals: 10 };
    expect(placeBuilding(c, local, 'POWER_PLANT', 0, 0).ok).toBe(true);     // 0..3
    expect(placeBuilding(c, local, 'MINE', 4, 0).ok).toBe(true);            // 4..5
    expect(placeBuilding(c, local, 'SMELTER', 6, 0).ok).toBe(true);         // 6..8
    expect(placeBuilding(c, local, 'CONSUMER_FACTORY', 9, 0).ok).toBe(true); // 9..12
    finishConstruction(c);
    const snapshot = {
      ore: c.ore, goods: c.goods, food: c.food, tick: c.tick,
      stock: { ...c.stock }, buildings: c.buildings.map((b) => ({ ...b })),
    };
    const bal = dailyBalance(c, local, 0, 0, 0, 'EARTH_LIKE');
    // Mine (Reichtum 80) +5 Erz, Schmelzhütte −3 Erz → +2; Konsumgüterfabrik +4 Güter.
    expect(bal.ore).toBe(2);
    expect(bal.goods).toBe(4);
    expect({ ore: c.ore, goods: c.goods, food: c.food, tick: c.tick }).toEqual({
      ore: snapshot.ore, goods: snapshot.goods, food: snapshot.food, tick: snapshot.tick,
    });
    expect(c.stock).toEqual(snapshot.stock);
    expect(c.buildings.map((b) => ({ ...b }))).toEqual(snapshot.buildings);

    const oreBefore = c.ore;
    const goodsBefore = c.goods;
    tickColony(c, local, { planetKind: 'EARTH_LIKE' });
    expect(c.ore - oreBefore).toBe(bal.ore);
    expect(c.goods - goodsBefore).toBe(bal.goods);
    expect(c.stock?.metal).toBe(2);
  });
});

describe('Neue Produktionsstätten: buildingStatus', () => {
  it('zeigt Rezept, Ertrag und Blockadegründe für einen neuen Typ', () => {
    const local = syntheticMap();
    const c = newProductionColony();
    c.population = 10;
    c.orbitalEnergyBonus = 10;
    const sm = placeBuilding(c, local, 'SMELTER', 0, 0);
    const storage = placeBuilding(c, local, 'STORAGE', 3, 0);
    expect(sm.ok && storage.ok).toBe(true);
    finishConstruction(c);
    if (!sm.ok || !storage.ok) return;
    c.ore = 10;

    let st = buildingStatus(c, local, sm.building, 'ROCKY');
    expect(st.producedKind).toBe('metal');
    expect(st.nominalPerDay).toBe(2);
    expect(st.productionPerDay).toBe(2);
    expect(st.special).toContain('Verarbeitet 3 Erz');
    expect(st.special).toContain('2 Metall/Tag');
    expect(st.reasons).toEqual([]);

    c.ore = 2;
    st = buildingStatus(c, local, sm.building, 'ROCKY');
    expect(st.productionPerDay).toBe(0);
    expect(st.reasons.some((r) => r.includes('Nur 2 Erz auf Lager'))).toBe(true);

    c.ore = 10;
    c.stock = { metal: 500 };
    st = buildingStatus(c, local, sm.building, 'ROCKY');
    expect(st.productionPerDay).toBe(0);
    expect(st.reasons.some((r) => r.includes('Lager voll'))).toBe(true);

    c.stock = {};
    c.orbitalEnergyBonus = 0;
    st = buildingStatus(c, local, sm.building, 'ROCKY');
    expect(st.reasons.some((r) => r.includes('Energiemangel'))).toBe(true);

    c.orbitalEnergyBonus = 10;
    c.population = 0;
    st = buildingStatus(c, local, sm.building, 'ROCKY');
    expect(st.reasons.some((r) => r.includes('Kein Personal'))).toBe(true);

    c.population = 10;
    c.buildings = c.buildings.filter((b) => b.id !== storage.building.id);
    st = buildingStatus(c, local, sm.building, 'ROCKY');
    expect(st.reasons.some((r) => r.includes('Straßenverbindung'))).toBe(true);
  });
});
