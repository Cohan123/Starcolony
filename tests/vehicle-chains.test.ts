import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, placeRoad, finishConstruction, type ColonyState,
} from '../src/colony/simulation';
import { localTrips } from '../src/ui/vehicles';

function syntheticMap(): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
    tiles.push({
      x, y, elevation: 200, rainfall: 50, temperature: 55, drainage: 50,
      volcanism: 10, savagery: 10, biome: 'GRASSLAND', water: 'NONE',
      rockName: 'Granit', flux: false, aquifer: false, oreRichness: 80,
    });
  }
  return {
    width: 14, height: 14, parentTileIndex: 0,
    parentTileX: 0, parentTileY: 0, parentBiome: 'GRASSLAND', tiles,
  };
}

function roadRow(c: ColonyState, local: LocalMap, y: number, x0: number, x1: number): void {
  for (let x = x0; x <= x1; x++) {
    const r = placeRoad(c, local, x, y);
    expect(r.ok || (!r.ok && r.error === 'ALREADY_ROAD')).toBe(true);
  }
}

/**
 * Produktionskette im Testgelände:
 * Mine(8,0) → Fabrik(4,4) → Lager(10,4) → Logistikzentrum(10,10)
 * Hydroponik(0,10) → Gewerbe COM_STORE(4,12) + Lager; Lager → Wohnhaus(0,4).
 */
function setup(): { c: ColonyState; local: LocalMap } {
  const local = syntheticMap();
  const c = newColony();
  expect(placeBuilding(c, local, 'MINE', 8, 0).ok).toBe(true);
  expect(placeBuilding(c, local, 'FACTORY', 4, 4).ok).toBe(true);
  expect(placeBuilding(c, local, 'STORAGE', 10, 4).ok).toBe(true);
  expect(placeBuilding(c, local, 'LOGISTICS_HUB', 10, 10).ok).toBe(true);
  expect(placeBuilding(c, local, 'HYDROPONICS', 0, 10).ok).toBe(true);
  expect(placeBuilding(c, local, 'COM_STORE', 4, 12).ok).toBe(true);
  expect(placeBuilding(c, local, 'HABITAT', 0, 4).ok).toBe(true);
  finishConstruction(c);
  roadRow(c, local, 0, 4, 7);          // Mine/oben
  roadRow(c, local, 1, 7, 7);
  roadRow(c, local, 2, 7, 7);
  roadRow(c, local, 3, 2, 9);          // Fabrik-oben + Wohnhaus-Anschluss
  roadRow(c, local, 4, 1, 1);          // Wohnhaus-Andockzelle
  for (let y = 2; y <= 10; y++) roadRow(c, local, y, 9, 9); // Säule Mine→Lager→Hub
  roadRow(c, local, 10, 3, 9);         // Hydroponik → Hub-Säule
  roadRow(c, local, 4, 8, 9);          // (bereits Säule) Fabrik→Lager Querung
  expect(placeRoad(c, local, 4, 11).ok).toBe(true); // Gewerbe-Andockzelle
  expect(placeRoad(c, local, 1, 3).ok).toBe(true); // Wohnhaus-Weg Ecke
  return { c, local };
}

describe('Fahrzeug-Produktionsketten', () => {
  it('Mine→Industrie & Mine→Lager; Industrie→Lager (kein Direkt-Hub)', () => {
    const { c, local } = setup();
    const trips = localTrips(c, local);
    const byType = (from: string, to: string, kind?: string) =>
      trips.filter((t) =>
        c.buildings.find((b) => b.id === t.fromId)?.type === from
        && c.buildings.find((b) => b.id === t.toId)?.type === to
        && (!kind || t.kind === kind));
    expect(byType('MINE', 'FACTORY', 'ore').length).toBeGreaterThanOrEqual(1);
    expect(byType('MINE', 'STORAGE', 'ore').length).toBeGreaterThanOrEqual(1);
    expect(byType('FACTORY', 'STORAGE', 'goods').length).toBeGreaterThanOrEqual(1);
    expect(byType('FACTORY', 'LOGISTICS_HUB')).toHaveLength(0);
    expect(byType('MINE', 'LOGISTICS_HUB')).toHaveLength(0);
  });

  it('Nahrung: Hydroponik→Gewerbe & →Lager; Lager→Logistikzentrum/Gewerbe/Wohnhaus', () => {
    const { c, local } = setup();
    const trips = localTrips(c, local);
    const has = (from: string, to: string, kind: string) =>
      trips.some((t) =>
        c.buildings.find((b) => b.id === t.fromId)?.type === from
        && c.buildings.find((b) => b.id === t.toId)?.type === to
        && t.kind === kind);
    expect(has('HYDROPONICS', 'COM_STORE', 'food')).toBe(true);
    expect(has('HYDROPONICS', 'STORAGE', 'food')).toBe(true);
    expect(has('STORAGE', 'LOGISTICS_HUB', 'goods')).toBe(true);
    expect(has('STORAGE', 'COM_STORE', 'goods')).toBe(true);
    expect(has('STORAGE', 'HABITAT', 'goods')).toBe(true);
    expect(has('HYDROPONICS', 'LOGISTICS_HUB', 'food')).toBe(false);
  });
});
