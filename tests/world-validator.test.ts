import { describe, it, expect } from 'vitest';
import type { Biome } from '../src/worldgen/biomes';
import type { GeneratedWorld } from '../src/worldgen/generator';
import { generateWorld, WorldGenerationError } from '../src/worldgen/generator';
import { POCKET_REGION, MEDIUM_REGION, BIOME_NAMES } from '../src/worldgen/params';
import { worldValidation, MIN_LANDING_SUITABILITY } from '../src/worldgen/validation';
import { landingSuitability } from '../src/local/localMap';
import { landingSuitability as landingDirect } from '../src/worldgen/landing';
import { fnv1a } from '../src/core/util';
import type { PlanetKind } from '../src/colony/zones';

function fixtureWorld(width: number, height: number, biomes: Biome[]): GeneratedWorld {
  const n = width * height;
  return {
    params: POCKET_REGION,
    seeds: { raw: 'fixture', world: 0, history: 0, name: 0, creature: 0 },
    fields: {
      width, height,
      elevation: new Int32Array(n).fill(150),
      rainfall: new Int32Array(n).fill(50),
      temperature: new Int32Array(n).fill(50),
      drainage: new Int32Array(n).fill(50),
      volcanism: new Int32Array(n).fill(10),
      savagery: new Int32Array(n).fill(10),
    },
    biomes,
    river: new Uint8Array(n),
    lake: new Uint8Array(n),
    geology: Array.from({ length: n }, () => ({
      rockName: 'Granit', rockClass: 'SEDIMENTARY', oreRichness: 50, flux: false, aquifer: false,
    })) as unknown as GeneratedWorld['geology'],
    affinity: new Int16Array(n),
    subregions: new Int32Array(n),
    peaks: [], volcanoes: [], mountainCaves: [], otherCaves: [],
    attempts: 1,
    rejectionLog: [],
    stats: {} as GeneratedWorld['stats'],
  };
}

function filled(biome: Biome, n: number): Biome[] {
  return Array.from({ length: n }, () => biome);
}

describe('Welt-Validator (Phase 1)', () => {
  it('reine Funktion: keine Mutation, deterministisch, kein RNG', () => {
    const w = generateWorld(POCKET_REGION, 'seed-alpha');
    const before = JSON.stringify({
      elevation: Array.from(w.fields.elevation),
      rainfall: Array.from(w.fields.rainfall),
      temperature: Array.from(w.fields.temperature),
      biomes: w.biomes, river: Array.from(w.river), lake: Array.from(w.lake),
    });
    const a = worldValidation(w);
    const b = worldValidation(w);
    expect(b).toEqual(a);
    const after = JSON.stringify({
      elevation: Array.from(w.fields.elevation),
      rainfall: Array.from(w.fields.rainfall),
      temperature: Array.from(w.fields.temperature),
      biomes: w.biomes, river: Array.from(w.river), lake: Array.from(w.lake),
    });
    expect(after).toBe(before);
    expect(w.validation).toEqual(a);
    // localMap re-exportiert dieselbe Funktion.
    expect(landingSuitability).toBe(landingDirect);
  });

  it('nur Ozean/Lava: ok false, keine Landmasse', () => {
    const biomes = ['OCEAN', 'LAVA', 'OCEAN', 'LAVA', 'OCEAN', 'LAVA', 'OCEAN', 'LAVA', 'OCEAN'] as Biome[];
    const v = worldValidation(fixtureWorld(3, 3, biomes));
    expect(v.ok).toBe(false);
    expect(v.reason).toContain('Landeplätze');
    expect(v.landingSites).toBe(0);
    expect(v.bestSuitability).toBe(0);
    expect(v.landComponentCount).toBe(0);
    expect(v.largestLandComponentTiles).toBe(0);
    expect(v.landingSitesOnLargestLandComponent).toBe(0);
    expect(v.threshold).toBe(MIN_LANDING_SUITABILITY);
  });

  it('genau ein landbares Tile: ok bei Minimum 1, nicht bei Minimum 2', () => {
    const biomes = filled('OCEAN', 9);
    biomes[4] = 'GRASSLAND';
    const w = fixtureWorld(3, 3, biomes);
    const v1 = worldValidation(w);
    expect(v1.ok).toBe(true);
    expect(v1.landingSites).toBe(1);
    expect(v1.bestSuitability).toBeGreaterThanOrEqual(MIN_LANDING_SUITABILITY);
    expect(v1.landComponentCount).toBe(1);
    expect(v1.largestLandComponentTiles).toBe(1);
    expect(v1.landingSitesOnLargestLandComponent).toBe(1);

    const v2 = worldValidation(w, { minLandingSites: 2 });
    expect(v2.ok).toBe(false);
    expect(v2.landingSites).toBe(1);
    expect(v2.reason).toBeDefined();
  });

  it('zwei getrennte Landmassen: korrekte Komponenten- und Largest-Kennzahlen', () => {
    // 5x3: linke Landmasse (0,0)+(1,0), einzelne Insel (4,2), Rest Ozean/Lava.
    const biomes = filled('OCEAN', 15);
    biomes[0] = 'GRASSLAND';
    biomes[1] = 'FOREST';
    biomes[14] = 'HILLS';
    biomes[7] = 'LAVA'; // Lava zählt nicht als Land
    const v = worldValidation(fixtureWorld(5, 3, biomes));
    expect(v.ok).toBe(true);
    expect(v.landingSites).toBe(3);
    expect(v.landComponentCount).toBe(2);
    expect(v.largestLandComponentTiles).toBe(2);
    expect(v.landingSitesOnLargestLandComponent).toBe(2);
  });

  it('alle Planetentyp-Profile bestehen die Standardregeln (Pocket)', () => {
    const kinds: PlanetKind[] = ['ROCKY', 'LAVA', 'DESERT', 'ICE', 'EARTH_LIKE', 'OCEAN'];
    for (const kind of kinds) {
      const w = generateWorld({ ...POCKET_REGION, planetKind: kind }, 'validator-profile');
      expect(w.validation, kind).toBeDefined();
      expect(w.validation!.ok, kind).toBe(true);
      expect(w.validation!.landingSites, kind).toBeGreaterThanOrEqual(1);
      expect(w.validation!.bestSuitability, kind).toBeGreaterThanOrEqual(MIN_LANDING_SUITABILITY);
    }
  }, 120_000);

  it('erzwungener Fehlschlag (minLandingSites hoch) führt zu Retry und Fehlermeldung', () => {
    let err: unknown = null;
    try {
      generateWorld(POCKET_REGION, 'seed-alpha', { maxAttempts: 2, minLandingSites: 1000 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(WorldGenerationError);
    const e = err as WorldGenerationError;
    expect(e.validationLog).toHaveLength(2);
    expect(e.validationReason).toContain('Landeplätze');
    expect(e.message).toContain('nach 2 Versuchen');
    expect(e.message).toContain('Validierung');
    expect(e.log).toHaveLength(0); // Rejection-Log bleibt unberührt
  });

  it('Referenz-Hashes und attempts bestehender Testwelten bleiben unverändert', () => {
    const cases: Array<{
      name: string; params: typeof POCKET_REGION; seed: string;
      elevation: string; rainfall: string; temperature: string; drainage: string;
      volcanism: string; savagery: string; biomes: string; attempts: number;
    }> = [
      { name: 'POCKET', params: POCKET_REGION, seed: 'seed-alpha', elevation: 'f2b211fd', rainfall: '94733ff5', temperature: 'f2d6774b', drainage: '0f6b1e6b', volcanism: '8e0dd86d', savagery: '7c4e02be', biomes: '298f125d', attempts: 1 },
      { name: 'MEDIUM', params: MEDIUM_REGION, seed: 'seed-alpha', elevation: '290c33ab', rainfall: '5c6da132', temperature: '27030d2f', drainage: '0eb775a9', volcanism: 'ac899bb2', savagery: '4efc4866', biomes: '503d30db', attempts: 2 },
      { name: 'MEDIUM', params: MEDIUM_REGION, seed: 'seed-beta', elevation: '7c2c8db5', rainfall: '790b8465', temperature: 'd6f71ef9', drainage: '23cf4a77', volcanism: '3c0ece37', savagery: 'c82ee9d6', biomes: 'b6f98a6f', attempts: 1 },
      { name: 'MEDIUM', params: MEDIUM_REGION, seed: 'seed-gamma', elevation: '48c5cd3d', rainfall: '60447fd9', temperature: '36fdba51', drainage: '34ff44e2', volcanism: '5bdc3b10', savagery: 'f86acb4e', biomes: 'ecbc873a', attempts: 1 },
      { name: 'MEDIUM', params: MEDIUM_REGION, seed: 'seed-1', elevation: 'c314cf9d', rainfall: 'c06bba7d', temperature: '6a47d184', drainage: 'c9350897', volcanism: '2f3476e0', savagery: '241e9e56', biomes: 'febaa115', attempts: 1 },
    ];
    for (const c of cases) {
      const w = generateWorld(c.params, c.seed);
      const b = Array.from(w.biomes, (x) => BIOME_NAMES.indexOf(x));
      expect({
        elevation: fnv1a(w.fields.elevation),
        rainfall: fnv1a(w.fields.rainfall),
        temperature: fnv1a(w.fields.temperature),
        drainage: fnv1a(w.fields.drainage),
        volcanism: fnv1a(w.fields.volcanism),
        savagery: fnv1a(w.fields.savagery),
        biomes: fnv1a(b),
        attempts: w.attempts,
      }, `${c.name} ${c.seed}`).toEqual({
        elevation: c.elevation, rainfall: c.rainfall, temperature: c.temperature,
        drainage: c.drainage, volcanism: c.volcanism, savagery: c.savagery,
        biomes: c.biomes, attempts: c.attempts,
      });
      expect(w.validation?.ok, `${c.name} ${c.seed}`).toBe(true);
    }
  }, 600_000);
});
