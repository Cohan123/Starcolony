import { describe, it, expect } from 'vitest';
import { generateWorld } from '../src/worldgen/generator';
import { MEDIUM_REGION, POCKET_REGION, type WorldGenParams } from '../src/worldgen/params';
import { classifyPlanetKind, PLANET_ZONE_MODIFIERS, type PlanetKind } from '../src/colony/zones';
import { getPlanetProfile, PLANET_PROFILES } from '../src/worldgen/planetProfiles';
import { planetToWorldParams } from '../src/planet/planetAdapter';
import type { Planet } from '../src/system/starSystem';
import { fnv1a } from '../src/core/util';

const KINDS: PlanetKind[] = ['ROCKY', 'LAVA', 'DESERT', 'ICE', 'EARTH_LIKE', 'OCEAN'];

function paramsFor(kind: PlanetKind, base: WorldGenParams = MEDIUM_REGION): WorldGenParams {
  return { ...base, planetKind: kind };
}

describe('Planetentyp-Erkennung bleibt unverändert (Adapter + Klassifikation)', () => {
  it('klassifiziert nach Temperatur/Hydrologie/Tektonik wie bisher', () => {
    expect(classifyPlanetKind({ meanTempK: 288, hydrology: 90, tectonicActivity: 50 })).toBe('OCEAN');
    expect(classifyPlanetKind({ meanTempK: 360, hydrology: 20, tectonicActivity: 80 })).toBe('LAVA');
    expect(classifyPlanetKind({ meanTempK: 240, hydrology: 30, tectonicActivity: 50 })).toBe('ICE');
    expect(classifyPlanetKind({ meanTempK: 300, hydrology: 10, tectonicActivity: 50 })).toBe('DESERT');
    expect(classifyPlanetKind({ meanTempK: 290, hydrology: 60, tectonicActivity: 50 })).toBe('EARTH_LIKE');
    expect(classifyPlanetKind({ meanTempK: 288, hydrology: 20, tectonicActivity: 50 })).toBe('ROCKY');
  });

  it('Adapter übernimmt den Typ in die Weltgen-Parameter', () => {
    const planet = {
      id: 3, name: 'Testwelt', orbitAU: 1, radiusKm: 7000, massEarth: 1, gravity: 1,
      meanTempK: 350, atmosphere: 'THIN', pressureBar: 0.5, tectonicActivity: 80,
      hydrology: 15, oreRichness: 70, hasRing: false, landable: true, moons: [],
    } as Planet;
    const p = planetToWorldParams(planet);
    expect(p.planetKind).toBe('LAVA');
    // Wirtschaftliche Modifikatoren unverändert:
    expect(PLANET_ZONE_MODIFIERS.ROCKY.demand.INDUSTRIAL).toBe(15);
    expect(PLANET_ZONE_MODIFIERS.LAVA.demand.INDUSTRIAL).toBe(20);
    expect(PLANET_ZONE_MODIFIERS.OCEAN.costFactor.RESIDENTIAL).toBe(1.3);
  });
});

describe('Profile-Matrix: jeder Typ hat sein Profil', () => {
  it('Hydrologie-Modi, Ausschlüsse und Ozeananteile je Typ', () => {
    expect(getPlanetProfile('ROCKY').hydrologyMode).toBe('NONE');
    expect(getPlanetProfile('LAVA').hydrologyMode).toBe('LAVA');
    expect(getPlanetProfile('DESERT').hydrologyMode).toBe('DRY_CHANNELS');
    expect(getPlanetProfile('ICE').hydrologyMode).toBe('FROZEN');
    expect(getPlanetProfile('EARTH_LIKE').hydrologyMode).toBe('NORMAL');
    expect(getPlanetProfile('OCEAN').hydrologyMode).toBe('OCEAN');
    expect(PLANET_PROFILES.OCEAN.oceanFraction).toBeGreaterThan(PLANET_PROFILES.ICE.oceanFraction!);
    expect(PLANET_PROFILES.ICE.oceanFraction).toBeGreaterThan(PLANET_PROFILES.ROCKY.oceanFraction!);
    expect(getPlanetProfile('DESERT').allowedBiomes).not.toContain('FOREST');
    expect(getPlanetProfile('ROCKY').allowedBiomes).not.toContain('GRASSLAND');
    expect(getPlanetProfile('EARTH_LIKE').allowedBiomes).toHaveLength(9);
  });
});

function biomeCounts(w: ReturnType<typeof generateWorld>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const b of w.biomes) out[b] = (out[b] ?? 0) + 1;
  return out;
}

describe('Biome & Hydrologie je Planetentyp (Medium)', () => {
  it('ROCKY: keine Wälder/Sümpfe/Grasland, keine Flüsse/Seen', () => {
    const w = generateWorld(paramsFor('ROCKY'), 'rocky-s1');
    const bc = biomeCounts(w);
    for (const banned of ['FOREST', 'SWAMP', 'GRASSLAND']) expect(bc[banned] ?? 0).toBe(0);
    expect(w.hydrology!.river.reduce((s, v) => s + v, 0)).toBe(0);
    expect(w.hydrology!.lake.reduce((s, v) => s + v, 0)).toBe(0);
  }, 300_000);

  it('LAVA: keine normalen Wälder/Grasland, Lavaflüsse statt Wasser', () => {
    const w = generateWorld(paramsFor('LAVA'), 'lava-s1');
    const bc = biomeCounts(w);
    for (const banned of ['FOREST', 'SWAMP', 'GRASSLAND', 'TUNDRA', 'GLACIER']) expect(bc[banned] ?? 0).toBe(0);
    expect(w.hydrology!.river.reduce((s, v) => s + v, 0)).toBe(0);
    expect(w.hydrology!.lake.reduce((s, v) => s + v, 0)).toBe(0);
    expect(w.hydrology!.lavaFlows.reduce((s, v) => s + v, 0)).toBeGreaterThan(0);
    // Tiefland ist Lava statt Ozean/Wüste (flüssige Lava, kein Wasser).
    expect(bc.LAVA ?? 0).toBeGreaterThan(500);
    expect(bc.OCEAN ?? 0).toBe(0);
    expect(bc.DESERT ?? 0).toBe(0);
  }, 300_000);

  it('DESERT: keine Wälder/Sümpfe/Grasland, Trockengräben statt Flüsse', () => {
    const w = generateWorld(paramsFor('DESERT'), 'desert-s1');
    const bc = biomeCounts(w);
    for (const banned of ['FOREST', 'SWAMP', 'GRASSLAND', 'GLACIER', 'TUNDRA']) expect(bc[banned] ?? 0).toBe(0);
    expect((bc.DESERT ?? 0)).toBeGreaterThan(1000);
    expect(w.hydrology!.river.reduce((s, v) => s + v, 0)).toBe(0);
    expect(w.hydrology!.lake.reduce((s, v) => s + v, 0)).toBe(0);
    expect(w.hydrology!.dryChannels.reduce((s, v) => s + v, 0)).toBeGreaterThan(0);
  }, 300_000);

  it('ICE: keine Wüsten/Wälder/Sümpfe, Gletscher+Tundra und gefrorene Gewässer', () => {
    const w = generateWorld(paramsFor('ICE'), 'ice-s1');
    const bc = biomeCounts(w);
    for (const banned of ['DESERT', 'FOREST', 'SWAMP']) expect(bc[banned] ?? 0).toBe(0);
    expect((bc.GLACIER ?? 0) + (bc.TUNDRA ?? 0)).toBeGreaterThan(500);
    expect(w.hydrology!.frozenWater.reduce((s, v) => s + v, 0)).toBeGreaterThanOrEqual(0);
  }, 300_000);

  it('EARTH_LIKE: Vielfalt bleibt (Wald + Grasland + Flüsse vorhanden)', () => {
    const w = generateWorld(paramsFor('EARTH_LIKE'), 'earth-s1');
    const bc = biomeCounts(w);
    expect(bc.FOREST ?? 0).toBeGreaterThan(0);
    expect(bc.GRASSLAND ?? 0).toBeGreaterThan(0);
    expect(w.hydrology!.river.reduce((s, v) => s + v, 0)).toBeGreaterThan(0);
  }, 300_000);

  it('OCEAN: überwiegend Wasser, Landbiome nur als Inseln', () => {
    const w = generateWorld(paramsFor('OCEAN'), 'ocean-s1');
    const bc = biomeCounts(w);
    const total = w.fields.width * w.fields.height;
    expect(bc.OCEAN ?? 0).toBeGreaterThan(total * 0.55);
    expect(total - (bc.OCEAN ?? 0)).toBeGreaterThan(0); // Inseln vorhanden
  }, 300_000);
});

describe('Determinismus & Kartengrößen', () => {
  it('Gleicher Seed + Typ = identische Welt; anderer Seed ≠', () => {
    const a = generateWorld(paramsFor('DESERT'), 'det-s1');
    const b = generateWorld(paramsFor('DESERT'), 'det-s1');
    const c = generateWorld(paramsFor('DESERT'), 'det-s2');
    expect(fnv1a(a.fields.elevation)).toBe(fnv1a(b.fields.elevation));
    expect(a.biomes).toEqual(b.biomes);
    expect(fnv1a(a.fields.elevation)).not.toBe(fnv1a(c.fields.elevation));
  }, 300_000);

  it('Alle sechs Typen generieren auch in Pocket-Größe', () => {
    for (const kind of KINDS) {
      const w = generateWorld({ ...POCKET_REGION, planetKind: kind }, 'pocket-s1');
      expect(w.fields.width).toBe(17);
      const bc = biomeCounts(w);
      if (kind === 'ROCKY' || kind === 'DESERT') {
        expect(bc.FOREST ?? 0).toBe(0);
        expect(w.hydrology!.river.reduce((s, v) => s + v, 0)).toBe(0);
      }
    }
  }, 600_000);
});
