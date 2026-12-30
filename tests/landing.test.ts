import { describe, it, expect } from 'vitest';
import type { Biome } from '../src/worldgen/biomes';
import type { GeneratedWorld } from '../src/worldgen/generator';
import { generateWorld } from '../src/worldgen/generator';
import { POCKET_REGION } from '../src/worldgen/params';
import {
  landingSuitability,
  landingSuitabilityBreakdown,
  DEFAULT_LANDING_WEIGHTS,
  DEFAULT_LANDING_IDEAL_TEMPERATURE,
  LANDING_WATER_SCORES,
} from '../src/worldgen/landing';
import { PLANET_PROFILES } from '../src/worldgen/planetProfiles';
import { MIN_LANDING_SUITABILITY } from '../src/worldgen/validation';
import type { PlanetKind } from '../src/colony/zones';
import type { WorldGenParams } from '../src/worldgen/params';

/** 5x5-Fixture: alle Tiles GRASSLAND, Felder einzeln setzbar. */
function makeFixture(overrides: {
  planetKind?: PlanetKind;
  biome?: Biome;
  elevation?: number;
  rainfall?: number;
  temperature?: number;
  ore?: number;
} = {}): GeneratedWorld {
  const width = 5, height = 5, n = width * height;
  const params: WorldGenParams = {
    ...POCKET_REGION,
    ...(overrides.planetKind ? { planetKind: overrides.planetKind } : {}),
  };
  return {
    params,
    seeds: { raw: 'fixture', world: 0, history: 0, name: 0, creature: 0 },
    fields: {
      width, height,
      elevation: new Int32Array(n).fill(overrides.elevation ?? 150),
      rainfall: new Int32Array(n).fill(overrides.rainfall ?? 60),
      temperature: new Int32Array(n).fill(overrides.temperature ?? 50),
      drainage: new Int32Array(n).fill(50),
      volcanism: new Int32Array(n).fill(10),
      savagery: new Int32Array(n).fill(10),
    },
    biomes: Array.from({ length: n }, () => overrides.biome ?? 'GRASSLAND') as Biome[],
    river: new Uint8Array(n),
    lake: new Uint8Array(n),
    geology: Array.from({ length: n }, () => ({
      rockName: 'Granit', rockClass: 'SEDIMENTARY',
      oreRichness: overrides.ore ?? 50, flux: false, aquifer: false,
    })) as unknown as GeneratedWorld['geology'],
    affinity: new Int16Array(n),
    subregions: new Int32Array(n),
    peaks: [], volcanoes: [], mountainCaves: [], otherCaves: [],
    attempts: 1,
    rejectionLog: [],
    stats: {} as GeneratedWorld['stats'],
  };
}

describe('Landeignung (Phase 2)', () => {
  it('Grenzen 0..100; OCEAN/GLACIER/LAVA liefern 0', () => {
    for (const biome of ['OCEAN', 'GLACIER', 'LAVA'] as Biome[]) {
      const w = makeFixture({ biome });
      const b = landingSuitabilityBreakdown(w, 12);
      expect(b.total).toBe(0);
      expect(landingSuitability(w, 12)).toBe(0);
    }
    const w = makeFixture();
    for (let i = 0; i < 25; i++) {
      const b = landingSuitabilityBreakdown(w, i);
      for (const key of ['temperature', 'position', 'relief', 'water', 'ore', 'total'] as const) {
        expect(b[key]).toBeGreaterThanOrEqual(0);
        expect(b[key]).toBeLessThanOrEqual(100);
      }
    }
  });

  it('breakdown.total === landingSuitability und deterministisch ohne RNG', () => {
    const w = makeFixture();
    w.river[12] = 1;
    w.fields.elevation[12] = 220;
    w.fields.temperature[12] = 42;
    w.geology[12].oreRichness = 73;
    const origRandom = Math.random;
    Math.random = () => { throw new Error('RNG darf nicht genutzt werden'); };
    try {
      const a = landingSuitabilityBreakdown(w, 12);
      const b = landingSuitabilityBreakdown(w, 12);
      expect(b).toEqual(a);
      expect(a.total).toBe(landingSuitability(w, 12));
      expect(a.position).toBeLessThan(100);
      expect(a.temperature).toBeLessThan(100);
    } finally {
      Math.random = origRandom;
    }
  });

  it('Temperatur-Monotonie und Planetentyp-Idealwert', () => {
    const w = makeFixture();
    const setTemp = (temp: number) => {
      w.fields.temperature[12] = temp;
      return landingSuitabilityBreakdown(w, 12);
    };
    const ideal = landingSuitabilityBreakdown(makeFixture({ temperature: DEFAULT_LANDING_IDEAL_TEMPERATURE }), 12);
    expect(ideal.temperature).toBe(100);
    expect(setTemp(60).temperature).toBeLessThan(ideal.temperature);
    expect(setTemp(80).temperature).toBeLessThan(setTemp(60).temperature);
    expect(landingSuitability(w, 12)).toBe(landingSuitabilityBreakdown(w, 12).total);

    // ICE mag kältere Temperaturen als EARTH_LIKE.
    const iceCold = landingSuitabilityBreakdown(makeFixture({ planetKind: 'ICE', temperature: 32 }), 12);
    const earthCold = landingSuitabilityBreakdown(makeFixture({ planetKind: 'EARTH_LIKE', temperature: 32 }), 12);
    expect(iceCold.idealTemperature).toBe(PLANET_PROFILES.ICE.landingIdealTemperature);
    expect(iceCold.temperature).toBeGreaterThan(earthCold.temperature);
  });

  it('Wasser-Monotonie: eigen > Fluss/See-Nachbar > Ozean-Nachbar > Regen > trocken', () => {
    const own = makeFixture();
    own.river[12] = 1;
    expect(landingSuitabilityBreakdown(own, 12).water).toBe(LANDING_WATER_SCORES.own);

    const adjacentRiver = makeFixture();
    adjacentRiver.river[11] = 1;
    expect(landingSuitabilityBreakdown(adjacentRiver, 12).water).toBe(LANDING_WATER_SCORES.adjacentRiverOrLake);

    const adjacentLake = makeFixture();
    adjacentLake.lake[13] = 1;
    expect(landingSuitabilityBreakdown(adjacentLake, 12).water).toBe(LANDING_WATER_SCORES.adjacentRiverOrLake);

    const adjacentOcean = makeFixture();
    adjacentOcean.biomes[7] = 'OCEAN';
    expect(landingSuitabilityBreakdown(adjacentOcean, 12).water).toBe(LANDING_WATER_SCORES.adjacentOcean);

    const rainy = makeFixture({ rainfall: 60 });
    expect(landingSuitabilityBreakdown(rainy, 12).water).toBe(LANDING_WATER_SCORES.rainy);

    const dry = makeFixture({ rainfall: 10 });
    expect(landingSuitabilityBreakdown(dry, 12).water).toBe(LANDING_WATER_SCORES.dry);
    expect(landingSuitabilityBreakdown(own, 12).water)
      .toBeGreaterThan(landingSuitabilityBreakdown(adjacentRiver, 12).water);
    expect(landingSuitabilityBreakdown(adjacentRiver, 12).water)
      .toBeGreaterThan(landingSuitabilityBreakdown(adjacentOcean, 12).water);
    expect(landingSuitabilityBreakdown(adjacentOcean, 12).water)
      .toBeGreaterThan(landingSuitabilityBreakdown(rainy, 12).water);
    expect(landingSuitabilityBreakdown(rainy, 12).water)
      .toBeGreaterThan(landingSuitabilityBreakdown(dry, 12).water);
  });

  it('Relief-, Erz- und Positions-Monotonie', () => {
    const flat = makeFixture();
    const cliff = makeFixture();
    cliff.fields.elevation[11] = 300;
    cliff.fields.elevation[13] = 300;
    cliff.fields.elevation[7] = 300;
    cliff.fields.elevation[17] = 300;
    const flatB = landingSuitabilityBreakdown(flat, 12);
    const cliffB = landingSuitabilityBreakdown(cliff, 12);
    expect(flatB.relief).toBe(100);
    expect(cliffB.relief).toBeLessThan(flatB.relief);

    const lowOre = makeFixture({ ore: 10 });
    const highOre = makeFixture({ ore: 90 });
    expect(landingSuitabilityBreakdown(highOre, 12).ore)
      .toBeGreaterThan(landingSuitabilityBreakdown(lowOre, 12).ore);

    const mid = landingSuitabilityBreakdown(makeFixture({ elevation: 150 }), 12);
    const high = landingSuitabilityBreakdown(makeFixture({ elevation: 300 }), 12);
    expect(mid.position).toBe(100);
    expect(high.position).toBeLessThan(mid.position);
  });

  it('Profil-Gewichte überschreiben die Defaults; fehlendes Profil nutzt EARTH_LIKE', () => {
    const w = makeFixture({ planetKind: 'LAVA', biome: 'HILLS' });
    const b = landingSuitabilityBreakdown(w, 12);
    expect(b.weights).toEqual(PLANET_PROFILES.LAVA.landingWeights);
    expect(b.idealTemperature).toBe(PLANET_PROFILES.LAVA.landingIdealTemperature);
    const earth = landingSuitabilityBreakdown(makeFixture(), 12);
    expect(earth.weights).toEqual(DEFAULT_LANDING_WEIGHTS);
  });

  it('alle Planetentyp-Profile haben nach Generierung gültige Landeplätze', () => {
    const kinds: PlanetKind[] = ['ROCKY', 'LAVA', 'DESERT', 'ICE', 'EARTH_LIKE', 'OCEAN'];
    for (const kind of kinds) {
      const w = generateWorld({ ...POCKET_REGION, planetKind: kind }, 'landing-profile');
      expect(w.validation, kind).toBeDefined();
      expect(w.validation!.ok, kind).toBe(true);
      expect(w.validation!.bestSuitability, kind).toBeGreaterThanOrEqual(MIN_LANDING_SUITABILITY);
      expect(w.validation!.landingSites, kind).toBeGreaterThanOrEqual(1);
    }
  }, 120_000);
});
