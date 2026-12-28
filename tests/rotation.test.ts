import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, footprintCells, footprintDimsFor, rotateQuarterTurns,
  buildingAtCell, roadComponents, placeRoad,
} from '../src/colony/simulation';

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

describe('Gebäude-Rotation (R-Taste)', () => {
  it('Maße tauschen bei ungerader Drehung (Hydroponik 3×2 → 2×3)', () => {
    expect(footprintDimsFor('HYDROPONICS', 0)).toEqual({ w: 3, h: 2 });
    expect(footprintDimsFor('HYDROPONICS', 1)).toEqual({ w: 2, h: 3 });
    expect(footprintDimsFor('HYDROPONICS', 2)).toEqual({ w: 3, h: 2 });
    expect(footprintDimsFor('HYDROPONICS', 3)).toEqual({ w: 2, h: 3 });
    expect(footprintDimsFor('HABITAT', 1)).toEqual({ w: 1, h: 1 });
  });

  it('rotateQuarterTurns zykliert 0→1→2→3→0 und normalisiert', () => {
    expect(rotateQuarterTurns(undefined)).toBe(1);
    expect(rotateQuarterTurns(0)).toBe(1);
    expect(rotateQuarterTurns(1)).toBe(2);
    expect(rotateQuarterTurns(3)).toBe(0);
    expect(rotateQuarterTurns(7)).toBe(0);
  });

  it('Platzierung rotiert: passt nur gedreht ans rechte Randfeld, Rotation wird gespeichert', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'COLONY_CENTER', 0, 10).ok).toBe(true); // Gründung steht (Kontext-Regel)
    // x=12: ungedreht 12+3=15 > 14 (OUT_OF_BOUNDS), gedreht 12+2=14 passt.
    const bad = placeBuilding(c, local, 'HYDROPONICS', 12, 0, { rotation: 0, planetHasCapital: true });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toBe('OUT_OF_BOUNDS');
    const ok = placeBuilding(c, local, 'HYDROPONICS', 12, 0, { rotation: 1, planetHasCapital: true });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.building.rotation).toBe(1);
      const cells = footprintCells(ok.building.type, ok.building.x, ok.building.y, ok.building.rotation);
      expect(cells).toHaveLength(6);
      expect(cells.every((cl) => cl.x >= 12 && cl.x <= 13 && cl.y <= 2)).toBe(true);
      expect(buildingAtCell(c, 13, 2)?.id).toBe(ok.building.id);
      expect(buildingAtCell(c, 13, 3)).toBeUndefined();
    }
  });

  it('Kollision & Verbindung nutzen die rotierte Grundfläche', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'COLONY_CENTER', 10, 10).ok).toBe(true); // Gründung steht
    const h = placeBuilding(c, local, 'HYDROPONICS', 4, 4, { rotation: 1, planetHasCapital: true }); // 2×3: x4..5, y4..6
    expect(h.ok).toBe(true);
    // Wohnhaus an (6,4): berührt die rotierte Fläche bei x5|6 -> verbunden.
    expect(placeBuilding(c, local, 'HABITAT', 6, 4).ok).toBe(true);
    expect(roadComponents(c).connected.size).toBe(2);
    // Straße kann nicht durch die rotierte Fläche gebaut werden:
    expect(placeRoad(c, local, 5, 6).ok).toBe(false);
    expect(placeRoad(c, local, 4, 6).ok).toBe(false);
  });
});
