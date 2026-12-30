import { describe, it, expect } from 'vitest';
import type { Biome } from '../src/worldgen/biomes';
import type { GeneratedWorld } from '../src/worldgen/generator';
import { generateWorld } from '../src/worldgen/generator';
import { POCKET_REGION, MEDIUM_REGION } from '../src/worldgen/params';
import {
  generateRegions, serializeRegionLayer, deserializeRegionLayer,
  regionNameCategory, type RegionLayer,
} from '../src/worldgen/regions';
import {
  serializeWorld, deserializeWorld, type SerializedWorld,
} from '../src/save/savegame';
import { fnv1a } from '../src/core/util';

function fixtureWorld(width: number, height: number, biomes: Biome[]): GeneratedWorld {
  const n = width * height;
  return {
    params: POCKET_REGION,
    seeds: { raw: 'region-fixture', world: 123456, history: 0, name: 0, creature: 0 },
    fields: {
      width, height,
      elevation: new Int32Array(n).fill(150),
      rainfall: new Int32Array(n).fill(55),
      temperature: new Int32Array(n).fill(50),
      drainage: new Int32Array(n).fill(50),
      volcanism: new Int32Array(n).fill(10),
      savagery: new Int32Array(n).fill(10),
    },
    biomes,
    river: new Uint8Array(n),
    lake: new Uint8Array(n),
    geology: Array.from({ length: n }, () => ({
      rockName: 'Granit', rockClass: 'SEDIMENTARY', oreRichness: 55, flux: false, aquifer: false,
    })) as unknown as GeneratedWorld['geology'],
    affinity: new Int16Array(n),
    subregions: new Int32Array(n),
    peaks: [], volcanoes: [], mountainCaves: [], otherCaves: [],
    attempts: 1,
    rejectionLog: [],
    stats: {} as GeneratedWorld['stats'],
  };
}

function assertLayerInvariants(world: GeneratedWorld, layer: RegionLayer): void {
  const { width: w, height: h } = world.fields;
  const ids = new Set<number>();
  for (const r of layer.regions) {
    ids.add(r.id);
    expect(r.tileCount).toBeGreaterThanOrEqual(1);
    expect(r.name.length).toBeGreaterThan(0);
    const cx = r.centre.x, cy = r.centre.y;
    expect(cx).toBeGreaterThanOrEqual(0);
    expect(cy).toBeGreaterThanOrEqual(0);
    expect(cx).toBeLessThan(w);
    expect(cy).toBeLessThan(h);
    const cIdx = cy * w + cx;
    expect(world.biomes[cIdx]).not.toBe('OCEAN');
    expect(world.biomes[cIdx]).not.toBe('LAVA');
    expect(layer.regionOfTile[cIdx]).toBe(r.id);
    expect(r.bounds.x0).toBeLessThanOrEqual(cx);
    expect(r.bounds.x1).toBeGreaterThanOrEqual(cx);
    expect(r.bounds.y0).toBeLessThanOrEqual(cy);
    expect(r.bounds.y1).toBeGreaterThanOrEqual(cy);
  }
  expect(ids.size).toBe(layer.regions.length);
  for (let i = 0; i < w * h; i++) {
    const biome = world.biomes[i];
    const r = layer.regionOfTile[i];
    if (biome === 'OCEAN' || biome === 'LAVA') expect(r).toBe(-1);
    else expect(layer.regionOfTile[i]).toBeGreaterThanOrEqual(0);
  }
  for (const r of layer.regions) {
    let count = 0;
    const shareSum = Object.values(r.biomeShares).reduce((a, b) => a + b, 0);
    expect(shareSum).toBeCloseTo(1, 5);
    for (let i = 0; i < w * h; i++) if (layer.regionOfTile[i] === r.id) count++;
    expect(count).toBe(r.tileCount);
  }
}

describe('Benannte Regionen (Phase 3)', () => {
  it('deterministisch und ohne Störung der Weltfelder', () => {
    const world = generateWorld(POCKET_REGION, 'seed-alpha');
    expect(world.regions).toBeDefined();
    const after = fnv1a(world.fields.elevation);
    const a = generateRegions(world);
    const b = generateRegions(world);
    expect(serializeRegionLayer(b)).toEqual(serializeRegionLayer(a));
    expect(serializeRegionLayer(world.regions!)).toEqual(serializeRegionLayer(a));
    expect(fnv1a(world.fields.elevation)).toBe(after);
  });

  it('jede Landzelle ist zugeordnet, Ozean/Lava bleiben -1; Metadaten gültig', () => {
    const world = generateWorld(POCKET_REGION, 'seed-alpha');
    assertLayerInvariants(world, world.regions!);
    const names = world.regions!.regions.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
    expect(world.regions!.regions.every((r) => r.island === false)).toBe(true);
  });

  it('getrennte Landmassen (Inseln) ergeben getrennte Regionen mit Insel-Kennzeichnung', () => {
    const biomes = Array.from({ length: 81 }, () => 'OCEAN') as Biome[];
    // Insel 1: (1,1),(2,1) — Insel 2: (6,6),(6,7)
    biomes[1 * 9 + 1] = 'GRASSLAND';
    biomes[1 * 9 + 2] = 'FOREST';
    biomes[6 * 9 + 6] = 'HILLS';
    biomes[7 * 9 + 6] = 'HILLS';
    const world = fixtureWorld(9, 9, biomes);
    const layer = generateRegions(world);
    assertLayerInvariants(world, layer);
    expect(layer.regions).toHaveLength(2);
    expect(layer.regions.every((r) => r.island)).toBe(true);
    expect(layer.regions.every((r) => r.name.endsWith('-Insel'))).toBe(true);
    expect(layer.regionOfTile[1 * 9 + 1]).not.toBe(layer.regionOfTile[6 * 9 + 6]);
    expect(layer.regionOfTile[0]).toBe(-1);
  });

  it('RNG-freies Wachstum: Lava/Wasser blockieren, alle Land-Tiles zugeordnet', () => {
    const biomes = Array.from({ length: 25 }, () => 'GRASSLAND') as Biome[];
    biomes[2] = 'LAVA';
    biomes[12] = 'OCEAN';
    const world = fixtureWorld(5, 5, biomes);
    const layer = generateRegions(world, { minCentreDistance: 2 });
    assertLayerInvariants(world, layer);
    expect(layer.regionOfTile[2]).toBe(-1);
    expect(layer.regionOfTile[12]).toBe(-1);
    // Name-Kategorien aus Anteilen.
    expect(regionNameCategory({ ...layer.regions[0].biomeShares, FOREST: 0.6 }, false, 0)).toBe('FOREST');
    expect(regionNameCategory({ ...layer.regions[0].biomeShares, MOUNTAINS: 0.6 }, false, 0)).toBe('MOUNTAIN');
    expect(regionNameCategory({ ...layer.regions[0].biomeShares, DESERT: 0.6 }, false, 0)).toBe('DESERT');
  });

  it('Save/Load-Roundtrip erhält Regionen identisch; Alt-Save ohne Feld lädt und rechnet nach', () => {
    const world = generateWorld(POCKET_REGION, 'seed-alpha');
    const serialized = serializeWorld(world, 'seed-alpha');
    const loaded = deserializeWorld(serialized);
    expect(serialized.regions).toBeDefined();
    expect(serializeRegionLayer(loaded.regions!)).toEqual(serializeRegionLayer(world.regions!));

    // Alt-Save: Feld entfernen.
    const oldSave = { ...serialized } as SerializedWorld;
    delete oldSave.regions;
    const oldLoaded = deserializeWorld(oldSave);
    expect(oldLoaded.regions).toBeDefined();
    expect(serializeRegionLayer(oldLoaded.regions!)).toEqual(serializeRegionLayer(world.regions!));
  });

  it('Pocket- und Medium-Welten erzeugen plausible Regionszahlen', () => {
    for (const [params, seed] of [[POCKET_REGION, 'seed-alpha'], [MEDIUM_REGION, 'seed-alpha']] as const) {
      const world = generateWorld(params, seed);
      const layer = world.regions!;
      assertLayerInvariants(world, layer);
      const land = world.biomes.filter((b) => b !== 'OCEAN' && b !== 'LAVA').length;
      expect(layer.regions.length).toBeGreaterThanOrEqual(2);
      expect(layer.regions.length).toBeLessThan(Math.max(30, land / 8));
      expect(layer.regions.length).toBeLessThanOrEqual(params.dimX * params.dimY / 2);
    }
  }, 120_000);
});
