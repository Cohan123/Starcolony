import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, placeRoad, tickColony, buildingStatus,
  energyBalance, mineYieldPerDay, finishConstruction,
  BUILDING_DEFS, START_ORE, START_GOODS, START_FOOD,
  type ColonyState,
} from '../src/colony/simulation';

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

describe('Balance: Definitionen & Startwerte', () => {
  it('Start: 150 Erz, 80 Güter, 100 Nahrung, 6 Kolonisten, Energiebilanz 0', () => {
    const c = newColony();
    expect([START_ORE, START_GOODS, START_FOOD]).toEqual([150, 80, 100]);
    expect([c.ore, c.goods, c.food, c.population]).toEqual([150, 80, 100, 6]);
    expect(energyBalance(c).net).toBe(0);
  });

  it('Personal/Energie je Typ exakt wie spezifiziert', () => {
    const d = BUILDING_DEFS;
    // [Personal, EnergieVerbrauch, EnergieErzeugung]
    expect([d.MINE.populationUse, d.MINE.energyUse, d.MINE.energyProduce]).toEqual([1, 2, 0]);
    expect([d.FACTORY.populationUse, d.FACTORY.energyUse, d.FACTORY.energyProduce]).toEqual([2, 3, 0]);
    expect([d.POWER_PLANT.populationUse, d.POWER_PLANT.energyUse, d.POWER_PLANT.energyProduce]).toEqual([2, 0, 12]);
    expect([d.HYDROPONICS.populationUse, d.HYDROPONICS.energyUse, d.HYDROPONICS.energyProduce]).toEqual([2, 2, 0]);
    expect([d.LOGISTICS_HUB.populationUse, d.LOGISTICS_HUB.energyUse, d.LOGISTICS_HUB.energyProduce]).toEqual([1, 2, 0]);
    for (const t of ['STORAGE', 'HABITAT', 'COLONY_CENTER', 'OUTPOST'] as const) {
      expect([d[t].populationUse, d[t].energyUse, d[t].energyProduce]).toEqual([0, 0, 0]);
    }
    expect(d.HABITAT.housing).toBe(10);
    expect(d.HYDROPONICS.foodProduce).toBe(6);
  });

  it('Mine: Ertrags-Staffel 40–59→3, 60–79→4, 80–100→5', () => {
    expect(mineYieldPerDay(40)).toBe(3);
    expect(mineYieldPerDay(59)).toBe(3);
    expect(mineYieldPerDay(60)).toBe(4);
    expect(mineYieldPerDay(79)).toBe(4);
    expect(mineYieldPerDay(80)).toBe(5);
    expect(mineYieldPerDay(100)).toBe(5);
  });
});

describe('Balance: Produktion & Verbrauch im Tick', () => {
  it('Mine fördert gestaffelt (Reichtum 80 → 5 Erz/Tag), Fabrik stellt Energiebilanz 12−2−3=+7 her', () => {
    const local = syntheticMap(() => 80);
    const c = newColony();
    c.population = 10;
    const pow = placeBuilding(c, local, 'POWER_PLANT', 0, 0);
    const mine = placeBuilding(c, local, 'MINE', 8, 0);
    const fac = placeBuilding(c, local, 'FACTORY', 4, 4);
    expect(pow.ok && mine.ok && fac.ok).toBe(true);
    finishConstruction(c);
    // Straßen: Kraftwerk↔Mine (y=0, x=4..7), Mine↔Fabrik (x=7, y=1..3)
    for (let x = 4; x <= 7; x++) expect(placeRoad(c, local, x, 0).ok).toBe(true);
    for (let y = 1; y <= 3; y++) expect(placeRoad(c, local, 7, y).ok).toBe(true);
    expect(energyBalance(c).net).toBe(12 - 2 - 3);
    if (mine.ok) {
      const st = buildingStatus(c, local, mine.building);
      expect([st.nominalPerDay, st.productionPerDay, st.producedKind]).toEqual([5, 5, 'ore']);
      expect(st.workersRequired).toBe(1);
    }
    if (fac.ok) {
      const st = buildingStatus(c, local, fac.building);
      expect([st.productionPerDay, st.workersAssigned, st.energyUseEffective]).toEqual([2, 2, 3]);
    }
    const oreBefore = c.ore, goodsBefore = c.goods;
    const rep = tickColony(c, local);
    expect(rep.minedOre).toBe(5);
    expect(rep.producedGoods).toBe(2);
    expect(c.ore - oreBefore).toBe(5 - 3); // Förderung − Fabrik-Eingang
    expect(c.goods - goodsBefore).toBe(2);
  });

  it('Nahrung wird täglich verrechnet: Hydroponik +6, Basis +1 (nach Wohnhaus), Essen −6', () => {
    const local = syntheticMap();
    const c = newColony(); // Pop 6
    expect(placeBuilding(c, local, 'POWER_PLANT', 0, 0).ok).toBe(true);
    expect(placeBuilding(c, local, 'HYDROPONICS', 5, 0).ok).toBe(true);
    expect(placeBuilding(c, local, 'HABITAT', 4, 4).ok).toBe(true); // berührt Kraftwerk, beendet Einführungsration
    finishConstruction(c);
    expect(placeRoad(c, local, 4, 0).ok).toBe(true);
    c.food = 10;
    const rep = tickColony(c, local);
    expect(rep.foodProduced).toBe(6 + 1); // Hydroponik + Außenposten-Basis (kein Zentrum)
    expect(rep.foodEaten).toBe(6);
    expect(c.food).toBe(10 + 7 - 6);
  });

  it('Passive Gebäude verbrauchen keine Energie (Bilanz 0 ohne Kraftwerk)', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'COLONY_CENTER', 0, 0).ok).toBe(true);
    expect(placeBuilding(c, local, 'HABITAT', 4, 0).ok).toBe(true);
    expect(placeBuilding(c, local, 'STORAGE', 0, 4).ok).toBe(true);
    finishConstruction(c);
    const e = energyBalance(c);
    expect([e.produced, e.used, e.net]).toEqual([0, 0, 0]);
  });
});

describe('Balance: Bevölkerungswachstum (max. +1/Tag)', () => {
  function growthColony(food: number, goods: number, pop = 6): { c: ColonyState; local: LocalMap } {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'HABITAT', 1, 1).ok).toBe(true);
    expect(placeBuilding(c, local, 'POWER_PLANT', 2, 0).ok).toBe(true); // berührt Wohnhaus (2,1)~(1,1)
    expect(placeBuilding(c, local, 'HYDROPONICS', 6, 0).ok).toBe(true); // berührt Kraftwerk (5,0)|(6,0): Bilanz +1 bei Pop 6
    finishConstruction(c);
    c.population = pop;
    c.food = food;
    c.goods = goods;
    return { c, local };
  }

  it('Wächst um 1 bei positiver Bilanz; bei Bilanz 0 (Pop 7) kein weiterer Zuzug', () => {
    const { c, local } = growthColony(100, 10);
    // Tag 1: Produktion 1 (Basis) + 6 (Hydro) − Verbrauch 6 = +1 -> Zuwachs.
    expect(tickColony(c, local).populationDelta).toBe(1);
    expect(c.population).toBe(7);
    // Tag 2: Bilanz 7 − 7 = 0 -> ausdrücklich KEIN Zuzug (Vorrat gleicht das nicht aus).
    expect(tickColony(c, local).populationDelta).toBe(0);
    expect(c.population).toBe(7);
  });

  it('Kein Wachstum ohne Gut', () => {
    const { c, local } = growthColony(100, 0);
    expect(tickColony(c, local).populationDelta).toBe(0);
    expect(c.population).toBe(6);
  });

  it('Kein Wachstum bei vollem Wohnraum', () => {
    const { c, local } = growthColony(100, 10, 16); // Basis 6 + Wohnhaus 10 = 16
    expect(tickColony(c, local).populationDelta).toBe(0);
    expect(c.population).toBe(16);
  });

  it('Kein Wachstum, wenn nach dem Essen keine Nahrung übrig wäre', () => {
    const { c, local } = growthColony(0, 10);
    c.buildings = c.buildings.filter((b) => b.type !== 'HYDROPONICS'); // Produktion nur Basis +1
    // Produktion (Basis +1, kein Zentrum) deckt Essen (6) nicht -> Notrationierung, kein Zuwachs.
    const rep = tickColony(c, local);
    expect(rep.populationDelta).toBeLessThanOrEqual(0);
    expect(c.population).toBeLessThanOrEqual(6);
  });
});
