import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, placeRoad, placeRail, roadComponents, finishConstruction,
  isBridgeableCell, isCanyonCell, canBridgeAt, RAIL_COST_ORE,
  type ColonyState,
} from '../src/colony/simulation';

/** Karte mit Fluss-Spalte(n) und einer Schlucht-Spalte (tiefes Band zwischen hohen Bändern). */
function syntheticMap(riverCols: number[]): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
    const isRiver = riverCols.includes(x);
    const isCanyon = x === 10; // Elevation 20 (Ebene −2) zwischen 200er-Land (Ebene +1)
    tiles.push({
      x, y,
      elevation: isRiver ? 120 : isCanyon ? 20 : 200,
      rainfall: 50, temperature: 55, drainage: 50,
      volcanism: 10, savagery: 10, biome: 'GRASSLAND',
      water: isRiver ? 'RIVER' : 'NONE',
      rockName: 'Granit', flux: false, aquifer: false, oreRichness: 50,
    });
  }
  return {
    width: 14, height: 14, parentTileIndex: 0,
    parentTileX: 0, parentTileY: 0, parentBiome: 'GRASSLAND', tiles,
  };
}

describe('Brücken (Straßen & Schienen)', () => {
  it('Ein-Feld-Fluss: Brückenzelle ist baubar (Straße)', () => {
    const local = syntheticMap([5]);
    const c = newColony();
    expect(isBridgeableCell(local, 5, 5)).toBe(true);
    expect(canBridgeAt(local, 5, 5)).toBe(true);
    expect(placeRoad(c, local, 5, 5).ok).toBe(true);
  });

  it('Zwei-Feld-Fluss: beide Brückenzellen baubar, Uferstraßen schließen die Verbindung', () => {
    const local = syntheticMap([5, 6]);
    const c = newColony();
    expect(placeRoad(c, local, 4, 5).ok).toBe(true);
    expect(placeRoad(c, local, 5, 5).ok).toBe(true);
    expect(placeRoad(c, local, 6, 5).ok).toBe(true);
    expect(placeRoad(c, local, 7, 5).ok).toBe(true);
    // Gebäude beiderseits verbunden: Wohnhaus links, Lager rechts von der Brücke.
    expect(placeBuilding(c, local, 'HABITAT', 3, 5).ok).toBe(true);
    expect(placeBuilding(c, local, 'STORAGE', 8, 5).ok).toBe(true);
    finishConstruction(c);
    const conn = roadComponents(c).connected;
    expect(conn.size).toBe(c.buildings.length);
  });

  it('Drei-Feld-Fluss: zu breit — BRIDGE_TOO_LONG an jeder Flusszelle', () => {
    const local = syntheticMap([5, 6, 7]);
    const c = newColony();
    for (const x of [5, 6, 7]) {
      expect(canBridgeAt(local, x, 5)).toBe(false);
      const r = placeRoad(c, local, x, 5);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toBe('BRIDGE_TOO_LONG');
    }
    expect(c.roads).toHaveLength(0);
  });

  it('See/Ozean bleibt unüberquerbar (WATER), Fluss nicht', () => {
    const local = syntheticMap([]);
    local.tiles[5 * 14 + 5] = { ...local.tiles[5 * 14 + 5], water: 'LAKE' };
    local.tiles[5 * 14 + 6] = { ...local.tiles[5 * 14 + 6], water: 'OCEAN' };
    const c = newColony();
    expect(isBridgeableCell(local, 5, 5)).toBe(false);
    expect(placeRoad(c, local, 5, 5).ok).toBe(false);
    expect(placeRoad(c, local, 6, 5).ok).toBe(false);
  });

  it('Schlucht: tiefe Spalte ist brückenfähig (1 Feld), breite Schlucht nicht', () => {
    const local = syntheticMap([]);
    const c = newColony();
    expect(isCanyonCell(local, 10, 5)).toBe(true);
    expect(isBridgeableCell(local, 10, 5)).toBe(true);
    expect(canBridgeAt(local, 10, 5)).toBe(true);
    expect(placeRoad(c, local, 10, 5).ok).toBe(true);
  });

  it('Schienen: Kosten 2 Erz, Brückenregel wie Straße, verbinden Gebäude', () => {
    const local = syntheticMap([5, 6]);
    const c = newColony();
    const ore0 = c.ore;
    expect(placeRail(c, local, 4, 5).ok).toBe(true);
    expect(c.ore).toBe(ore0 - RAIL_COST_ORE);
    expect(placeRail(c, local, 5, 5).ok).toBe(true);
    expect(placeRail(c, local, 6, 5).ok).toBe(true);
    expect(placeRail(c, local, 7, 5).ok).toBe(true);
    expect(placeBuilding(c, local, 'HABITAT', 3, 5).ok).toBe(true);
    expect(placeBuilding(c, local, 'STORAGE', 8, 5).ok).toBe(true);
    finishConstruction(c);
    expect(roadComponents(c).connected.size).toBe(c.buildings.length);
    // Gleiche Zelle nicht doppelt (Straße auf Schiene):
    expect(placeRoad(c, local, 5, 5).ok).toBe(false);
    expect(placeRail(c, local, 5, 5).ok).toBe(false);
  });

  it('Drei-Feld-Fluss blockiert auch Schienen', () => {
    const local = syntheticMap([5, 6, 7]);
    const c = newColony();
    const r = placeRail(c, local, 6, 5);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('BRIDGE_TOO_LONG');
  });
});
