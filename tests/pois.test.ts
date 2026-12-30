import { describe, it, expect } from 'vitest';
import { generateWorld } from '../src/worldgen/generator';
import { POCKET_REGION, MEDIUM_REGION } from '../src/worldgen/params';
import { generatePois, poiClimateWeight, type WorldPoi } from '../src/worldgen/pois';
import { POI_DEFS, POI_KINDS } from '../src/worldgen/poiDefs';
import {
  serializeWorld, deserializeWorld, type SerializedWorld,
} from '../src/save/savegame';

function poiKey(p: WorldPoi): string {
  return `${p.kind}@${p.x},${p.y}:${p.name}`;
}

describe('POIs (Phase 4)', () => {
  it('deterministisch: gleicher Seed ⇒ gleiche POIs, anderer Seed ⇒ andere', () => {
    const a = generateWorld(POCKET_REGION, 'seed-alpha');
    const b = generateWorld(POCKET_REGION, 'seed-alpha');
    const c = generateWorld(POCKET_REGION, 'seed-beta');
    expect(a.pois!.map(poiKey)).toEqual(b.pois!.map(poiKey));
    expect(a.pois!.length).toBeGreaterThan(0);
    expect(c.pois!.map(poiKey)).not.toEqual(a.pois!.map(poiKey));
    expect(generatePois(a, a.regions!).map(poiKey)).toEqual(a.pois!.map(poiKey));
  });

  it('nur erlaubte Land-Biome, nicht auf OCEAN/LAVA oder Regionszentren', () => {
    const world = generateWorld(POCKET_REGION, 'seed-gamma');
    const { width: w } = world.fields;
    const layer = world.regions!;
    const centres = new Set(layer.regions.map((r) => r.centre.y * w + r.centre.x));
    for (const poi of world.pois!) {
      const idx = poi.y * w + poi.x;
      const biome = world.biomes[idx];
      expect(biome).not.toBe('OCEAN');
      expect(biome).not.toBe('LAVA');
      expect(poi.biome).toBe(biome);
      expect(POI_DEFS[poi.kind].allowedBiomes).toContain(biome);
      expect(centres.has(idx)).toBe(false);
      expect(layer.regionOfTile[idx]).toBe(poi.regionId);
      expect(layer.regions[poi.regionId]).toBeDefined();
      expect(poi.name.length).toBeGreaterThan(0);
    }
  });

  it('Mindestabstand je Typ, keine doppelten Tiles, eindeutige Namen', () => {
    for (const seed of ['seed-alpha', 'seed-beta']) {
      const world = generateWorld(POCKET_REGION, seed);
      const pois = world.pois!;
      const tiles = new Set(pois.map((p) => p.y * world.fields.width + p.x));
      expect(tiles.size).toBe(pois.length);
      expect(new Set(pois.map((p) => p.name)).size).toBe(pois.length);
      for (const kind of POI_KINDS) {
        const list = pois.filter((p) => p.kind === kind);
        const minSpacing = POI_DEFS[kind].minSpacing;
        for (let i = 0; i < list.length; i++) {
          for (let j = i + 1; j < list.length; j++) {
            const dist = Math.max(Math.abs(list[i].x - list[j].x), Math.abs(list[i].y - list[j].y));
            expect(dist, `${seed} ${kind}`).toBeGreaterThanOrEqual(minSpacing);
          }
        }
      }
    }
  });

  it('Regionsdeckel wird eingehalten (auch bei hoher Dichte)', () => {
    const world = generateWorld(POCKET_REGION, 'seed-alpha');
    const cap = 1;
    const pois = generatePois(world, world.regions!, {
      countScale: 1000,
      defs: { RUIN: { ...POI_DEFS.RUIN, maxPerRegion: cap } },
    });
    const ruin = pois.filter((p) => p.kind === 'RUIN');
    expect(ruin.length).toBeGreaterThan(0);
    const perRegion = new Map<number, number>();
    for (const p of ruin) perRegion.set(p.regionId, (perRegion.get(p.regionId) ?? 0) + 1);
    for (const n of perRegion.values()) expect(n).toBeLessThanOrEqual(cap);
  });

  it('Klima-Gewicht reagiert auf Planetentyp und Temperatur/Regen', () => {
    const def = POI_DEFS.CAMP;
    expect(poiClimateWeight(def, 'EARTH_LIKE', def.idealTemperature, def.idealRainfall))
      .toBeGreaterThan(poiClimateWeight(def, 'EARTH_LIKE', 0, 0));
    expect(poiClimateWeight(def, 'EARTH_LIKE', def.idealTemperature, def.idealRainfall))
      .toBeGreaterThan(poiClimateWeight(def, 'LAVA', def.idealTemperature, def.idealRainfall));
  });

  it('Flächenskalierung Pocket vs. Medium plausibel', () => {
    const pocket = generateWorld(POCKET_REGION, 'seed-alpha');
    const medium = generateWorld(MEDIUM_REGION, 'seed-alpha');
    expect(pocket.pois!.length).toBeGreaterThanOrEqual(1);
    expect(medium.pois!.length).toBeGreaterThan(pocket.pois!.length * 3);
    expect(medium.pois!.length).toBeLessThan(2000);
  }, 120_000);

  it('Save/Load-Roundtrip; Alt-Save ohne POIs lädt und rechnet deterministisch nach', () => {
    const world = generateWorld(POCKET_REGION, 'seed-alpha');
    const serialized = serializeWorld(world, 'seed-alpha');
    expect(serialized.pois).toBeDefined();
    const loaded = deserializeWorld(serialized);
    expect(loaded.pois).toEqual(world.pois);

    const oldSave = { ...serialized } as SerializedWorld;
    delete oldSave.pois;
    delete oldSave.regions;
    const oldLoaded = deserializeWorld(oldSave);
    expect(oldLoaded.regions).toBeDefined();
    expect(oldLoaded.pois!.map(poiKey)).toEqual(world.pois!.map(poiKey));
  });
});
