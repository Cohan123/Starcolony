import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, placeRoad, findFreeBuildSpot, energyBalance,
  finishConstruction, type ColonyState,
} from '../src/colony/simulation';
import {
  buildOrbitalStructure, removeOrbitalStructure, structuresForPlanet,
  ORBITAL_DEFS, type OrbitalHostState,
} from '../src/orbit/orbital';
import { influenceAreaForTile } from '../src/colony/zones';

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

function stateWithCapital(): { state: OrbitalHostState; colony: ColonyState; local: LocalMap } {
  const local = syntheticMap();
  const colony = newColony();
  expect(placeBuilding(colony, local, 'COLONY_CENTER', 0, 0).ok).toBe(true);
  finishConstruction(colony);
  const state: OrbitalHostState = { colonies: [{ colony }] };
  return { state, colony, local };
}

describe('Orbit-Infrastruktur (Experiment)', () => {
  it('Ohne Hauptstadt kein Orbit-Bau', () => {
    const state: OrbitalHostState = { colonies: [{ colony: newColony() }] };
    const r = buildOrbitalStructure(state, 2, 'SPACE_DOCK');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('NO_CAPITAL');
  });

  it('Station/Solar brauchen zuerst ein Raumdock; Kosten werden der Hauptstadt abgezogen', () => {
    const { state, colony } = stateWithCapital();
    const early = buildOrbitalStructure(state, 2, 'ORBITAL_STATION');
    expect(early.ok).toBe(false);
    if (!early.ok) expect(early.error).toBe('NEEDS_DOCK');
    const ore0 = colony.ore, goods0 = colony.goods;
    const dock = buildOrbitalStructure(state, 2, 'SPACE_DOCK');
    expect(dock.ok).toBe(true);
    expect(colony.ore).toBe(ore0 - ORBITAL_DEFS.SPACE_DOCK.costOre);
    expect(colony.goods).toBe(goods0 - ORBITAL_DEFS.SPACE_DOCK.costGoods);
    if (dock.ok) expect(dock.structure.slot).toBe(0);
    expect(structuresForPlanet(state, 2)).toHaveLength(1);
    expect(structuresForPlanet(state, 3)).toHaveLength(0); // je Planet getrennt
    const station = buildOrbitalStructure(state, 2, 'ORBITAL_STATION');
    expect(station.ok).toBe(true);
    if (station.ok) expect(station.structure.slot).toBe(1);
  });

  it('Orbitalsolarpark gibt +6 Energie in der Hauptstadt-Bilanz; Abriss erstattet 50 % und nimmt Bonus zurück', () => {
    const { state, colony } = stateWithCapital();
    expect(buildOrbitalStructure(state, 2, 'SPACE_DOCK').ok).toBe(true);
    const before = energyBalance(colony).net;
    const solar = buildOrbitalStructure(state, 2, 'SOLAR_ARRAY');
    expect(solar.ok).toBe(true);
    expect(energyBalance(colony).net).toBe(before + 6);
    const ore1 = colony.ore;
    if (solar.ok) expect(removeOrbitalStructure(state, 2, solar.structure.id)).toBe(true);
    expect(energyBalance(colony).net).toBe(before);
    expect(colony.ore).toBe(ore1 + Math.floor(ORBITAL_DEFS.SOLAR_ARRAY.costOre / 2));
    expect(structuresForPlanet(state, 2).some((s) => s.type === 'SOLAR_ARRAY')).toBe(false);
  });
});

describe('Einflussgebiet (3×3)', () => {
  it('Innen: 9 Kacheln um das Landetile; Rand/Ecke werden geklemmt', () => {
    const mid = influenceAreaForTile(65, 17, 17); // (14,3) -> x13..15, y2..4
    expect(mid).toHaveLength(9);
    expect(mid).toContainEqual({ x: 14, y: 3 });
    const corner = influenceAreaForTile(0, 17, 17);
    expect(corner).toHaveLength(4);
    expect(corner).toContainEqual({ x: 0, y: 0 });
  });
});

describe('Freier Bauplatz (Baumenü-Automatik)', () => {
  it('findet erste freie Fläche und respektiert Bestand/Rotation', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'STORAGE', 0, 0).ok).toBe(true); // 4×4 belegt
    expect(findFreeBuildSpot(c, local, 'HABITAT')).toEqual({ x: 4, y: 0 });
    expect(findFreeBuildSpot(c, local, 'HYDROPONICS', 1)).toEqual({ x: 4, y: 0 }); // gedreht 2×3 ab x=4 frei
  });

  it('kein Platz, wenn alles verstraßt ist', () => {
    const local = syntheticMap();
    const c = newColony();
    c.ore = 100000;
    for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) placeRoad(c, local, x, y);
    expect(findFreeBuildSpot(c, local, 'HABITAT')).toBeNull();
  });
});
