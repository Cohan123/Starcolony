import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, tickColony, dailyBalance, foodOf,
  hasColonyCenter, hasOutpost, hasFoundingBuilding, foundingRequiredFor, finishConstruction,
  passiveFoodBonus, BUILDING_DEFS, storageCapacity,
  START_ORE, START_GOODS, START_FOOD, BASE_STORAGE_CAPACITY,
  CAPITAL_FOOD_PER_DAY, OUTPOST_FOOD_PER_DAY, type ColonyState,
} from '../src/colony/simulation';
import { refreshPlanetNetwork, planetHasColonyCenter } from '../src/planet/planetNetwork';

function syntheticMap(parentX = 0, parentY = 0): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
    tiles.push({
      x, y, elevation: 200, rainfall: 50, temperature: 55, drainage: 50,
      volcanism: 10, savagery: 10, biome: 'GRASSLAND', water: 'NONE',
      rockName: 'Granit', flux: false, aquifer: false, oreRichness: 20,
    });
  }
  return {
    width: 14, height: 14, parentTileIndex: parentY * 129 + parentX,
    parentTileX: parentX, parentTileY: parentY, parentBiome: 'GRASSLAND', tiles,
  };
}

describe('Koloniezentrum (Hauptstadt, 1× pro Planet)', () => {
  it('Def: 3×3, passiv (kein Personal), gibt es nur über COLONY_CENTER', () => {
    expect([BUILDING_DEFS.COLONY_CENTER.footprintW, BUILDING_DEFS.COLONY_CENTER.footprintH]).toEqual([3, 3]);
    expect(BUILDING_DEFS.COLONY_CENTER.populationUse).toBe(0);
    expect(CAPITAL_FOOD_PER_DAY).toBe(2);
    expect(OUTPOST_FOOD_PER_DAY).toBe(1);
  });

  it('Nur eines pro Kolonie (zweites abgelehnt) und planetweit erkannt', () => {
    const a = newColony();
    const b = newColony();
    const local = syntheticMap();
    expect(placeBuilding(a, local, 'COLONY_CENTER', 1, 1).ok).toBe(true);
    expect(hasColonyCenter(a)).toBe(true);
    const again = placeBuilding(a, local, 'COLONY_CENTER', 6, 6);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error).toBe('COLONY_CENTER_EXISTS');
    // Andere Kolonie (Außenposten desselben Planeten): lokal erlaubt, planetweit erkannt
    expect(placeBuilding(b, local, 'COLONY_CENTER', 1, 1).ok).toBe(true);
    expect(planetHasColonyCenter([{ colony: a }, { colony: b }])).toBe(true);
    expect(planetHasColonyCenter([{ colony: newColony() }])).toBe(false);
  });

  it('Passive Nahrung: Einführungsration ±0 bis zum ersten fertigen Wohnhaus, dann Hauptstadt +2 / Außenposten +1', () => {
    const local = syntheticMap();
    const cap = newColony(); cap.population = 6; cap.food = 10;
    expect(placeBuilding(cap, local, 'COLONY_CENTER', 1, 1).ok).toBe(true);
    finishConstruction(cap);
    // Noch kein Wohnhaus: Einführungsration deckt die 6 Kolonisten exakt (Bilanz ±0).
    expect(passiveFoodBonus(cap)).toBe(6);
    tickColony(cap, local);
    expect(foodOf(cap)).toBe(10); // 10 + 6 - 6
    expect(dailyBalance(cap, local, 0, 0).food).toBe(0);
    // Erstes fertiges Wohnhaus -> normale Hauptstadt-Basis +2.
    expect(placeBuilding(cap, local, 'HABITAT', 6, 6).ok).toBe(true);
    finishConstruction(cap);
    expect(passiveFoodBonus(cap)).toBe(2);
    expect(dailyBalance(cap, local, 0, 0).food).toBe(2 - 6);

    const out = newColony(); out.population = 6; out.food = 10;
    // Außenposten-Kolonie: Gründungsgebäude ist der Außenposten (Hauptstadt existiert).
    expect(placeBuilding(out, local, 'OUTPOST', 1, 1, { planetHasCapital: true }).ok).toBe(true);
    expect(passiveFoodBonus(out)).toBe(6); // Einführungsration, noch kein Wohnhaus
    tickColony(out, local);
    expect(foodOf(out)).toBe(10); // 10 + 6 - 6
    expect(placeBuilding(out, local, 'HABITAT', 6, 6).ok).toBe(true);
    finishConstruction(out);
    expect(passiveFoodBonus(out)).toBe(1);
    expect(dailyBalance(out, local, 0, 0).food).toBe(1 - 6);
  });

  it('refreshPlanetNetwork markiert genau die Hauptstadt-Kolonie', () => {
    const localA = syntheticMap(10, 10);
    const localB = syntheticMap(100, 20);
    const a = newColony();
    const b = newColony();
    expect(placeBuilding(b, localB, 'COLONY_CENTER', 1, 1).ok).toBe(true);
    const pcs = refreshPlanetNetwork(
      [{ local: localA, colony: a }, { local: localB, colony: b }], 77,
    );
    expect(pcs[0].isCapital).toBe(false);
    expect(pcs[1].isCapital).toBe(true);
    expect(pcs.filter((c) => c.isCapital)).toHaveLength(1);
  });

  it('Startresourcen erhöht und unter der Lagerkapazität (kein Klemm-Verlust im 1. Tick)', () => {
    const c = newColony();
    expect(c.ore).toBe(START_ORE);
    expect(c.goods).toBe(START_GOODS);
    expect(c.food).toBe(START_FOOD);
    expect([START_ORE, START_GOODS, START_FOOD]).toEqual([150, 80, 100]);
    expect(storageCapacity(c)).toBe(BASE_STORAGE_CAPACITY);
    expect(BASE_STORAGE_CAPACITY).toBeGreaterThanOrEqual(Math.max(START_ORE, START_GOODS, START_FOOD));
  });

  it('Gründungsreihenfolge erste Kolonie: erst Koloniezentrum, dann alles andere', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(hasFoundingBuilding(c)).toBe(false);
    expect(foundingRequiredFor(c, false)).toBe('COLONY_CENTER');
    const r = placeBuilding(c, local, 'POWER_PLANT', 5, 5, { planetHasCapital: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('NEEDS_COLONY_CENTER');
    const o = placeBuilding(c, local, 'OUTPOST', 5, 5, { planetHasCapital: false });
    expect(o.ok).toBe(false);
    if (!o.ok) expect(o.error).toBe('NEEDS_COLONY_CENTER');
    expect(placeBuilding(c, local, 'COLONY_CENTER', 1, 1, { planetHasCapital: false }).ok).toBe(true);
    expect(foundingRequiredFor(c, false)).toBeNull();
    expect(placeBuilding(c, local, 'POWER_PLANT', 5, 5, { planetHasCapital: false }).ok).toBe(true);
  });

  it('Gründungsreihenfolge weitere Kolonie: erst Außenposten, kein zweites Zentrum', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(foundingRequiredFor(c, true)).toBe('OUTPOST');
    const mine = placeBuilding(c, local, 'HABITAT', 5, 5, { planetHasCapital: true });
    expect(mine.ok).toBe(false);
    if (!mine.ok) expect(mine.error).toBe('NEEDS_OUTPOST');
    const center = placeBuilding(c, local, 'COLONY_CENTER', 1, 1, { planetHasCapital: true });
    expect(center.ok).toBe(false);
    if (!center.ok) expect(center.error).toBe('COLONY_CENTER_EXISTS');
    expect(placeBuilding(c, local, 'OUTPOST', 1, 1, { planetHasCapital: true }).ok).toBe(true);
    expect(hasOutpost(c)).toBe(true);
    expect(hasFoundingBuilding(c)).toBe(true);
    expect(foundingRequiredFor(c, true)).toBeNull();
    // Danach frei; zweiter Außenposten abgelehnt.
    expect(placeBuilding(c, local, 'HABITAT', 5, 5, { planetHasCapital: true }).ok).toBe(true);
    const again = placeBuilding(c, local, 'OUTPOST', 8, 8, { planetHasCapital: true });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error).toBe('OUTPOST_EXISTS');
    // Außenposten-Def: 2×2, passiv.
    expect([BUILDING_DEFS.OUTPOST.footprintW, BUILDING_DEFS.OUTPOST.footprintH]).toEqual([2, 2]);
    expect(BUILDING_DEFS.OUTPOST.populationUse).toBe(0);
  });
});
