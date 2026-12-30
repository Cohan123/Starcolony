/**
 * POI-Platzierung (Phase 4) — deterministisch, rein visuell/Daten.
 *
 * Algorithmus (eigene Heuristik):
 * - Kandidaten: Land-Tiles in erlaubten Biomen, nicht Regionszentrum.
 * - Score = Klima-Gewicht (Planetentyp-Affinität × Nähe zu Ideal-Temperatur/
 *   -Regen) × Terrain-Gewicht (Biom) × Terrainwert (Erzreichtum + Wasserzugang).
 * - Erwartete Anzahl aus Landfläche × Typ-Dichte (Pocket/Medium skalieren).
 * - Gewichtete Zufallsauswahl ohne Zurücklegen aus dem eigenen RNG-Strom
 *   `worldRng.fork('pois')`; Mindestabstand (Chebyshev) je Typ, global keine
 *   doppelten Tiles und Regionsdeckel `maxPerRegion`. Kollisionen werden
 *   deterministisch übersprungen; jede Ziehung entfernt einen Kandidaten, daher
 *   kein Endlos-Loop.
 * - Keine Gameplay-Wirkung.
 */
import { Rng, deriveSeeds } from '../core/rng';
import type { Biome } from './biomes';
import type { PlanetKind } from '../colony/zones';
import type { BiomeName } from './params';
import type { GeneratedWorld } from './generator';
import type { RegionLayer } from './regions';
import {
  POI_DEFS, POI_KINDS, POI_NAME_POOLS,
  type PoiDef, type PoiKind,
} from './poiDefs';

export interface WorldPoi {
  id: number;
  kind: PoiKind;
  x: number;
  y: number;
  name: string;
  regionId: number;
  biome: BiomeName;
  label?: string;
}

export interface PoiGenerationOptions {
  /** Eigener RNG-Strom (Default: `worldRng.fork('pois')` aus dem Welt-Seed). */
  rng?: Rng;
  /** Skaliert die erwartete Anzahl (Default 1). */
  countScale?: number;
  /** Überschreibt einzelne Definitionen (Tests/Debug). */
  defs?: Partial<Record<PoiKind, PoiDef>>;
}

/**
 * Klima-Gewicht eines Tiles für einen POI-Typ: Planetentyp-Affinität mal
 * Gauß-Ähnlichkeit an Ideal-Temperatur/Regen (0..affinity).
 */
export function poiClimateWeight(
  def: PoiDef,
  planetKind: PlanetKind,
  temperature: number,
  rainfall: number,
): number {
  const affinity = def.planetAffinity[planetKind] ?? 1;
  if (affinity <= 0) return 0;
  const dt = (temperature - def.idealTemperature) / Math.max(1, def.temperatureSpread);
  const dr = (rainfall - def.idealRainfall) / Math.max(1, def.rainfallSpread);
  return affinity * (0.1 + 0.9 * Math.exp(-0.5 * (dt * dt + dr * dr)));
}

function resolvePlanetKind(world: GeneratedWorld): PlanetKind {
  const kind = world.params.planetKind;
  return kind === 'ROCKY' || kind === 'LAVA' || kind === 'DESERT'
    || kind === 'ICE' || kind === 'EARTH_LIKE' || kind === 'OCEAN'
    ? kind : 'EARTH_LIKE';
}

interface Candidate {
  tile: number;
  x: number;
  y: number;
  weight: number;
  regionId: number;
  biome: BiomeName;
}

/** Erzeugt POIs für eine akzeptierte Welt (nach den Regionen). */
export function generatePois(
  world: GeneratedWorld,
  regions: RegionLayer,
  options: PoiGenerationOptions = {},
): WorldPoi[] {
  const { width: w, height: h } = world.fields;
  const n = w * h;
  const planetKind = resolvePlanetKind(world);
  const worldSeed = world.seeds.world || deriveSeeds(world.seeds.raw).world;
  const rng = options.rng ?? new Rng(worldSeed).fork('pois');
  const namesRng = rng.fork('names');
  const defs: Record<PoiKind, PoiDef> = {
    RUIN: options.defs?.RUIN ?? POI_DEFS.RUIN,
    CAMP: options.defs?.CAMP ?? POI_DEFS.CAMP,
    RESOURCE_OUTPOST: options.defs?.RESOURCE_OUTPOST ?? POI_DEFS.RESOURCE_OUTPOST,
    LANDMARK: options.defs?.LANDMARK ?? POI_DEFS.LANDMARK,
  };

  const regionCentres = new Set<number>();
  for (const r of regions.regions) regionCentres.add(r.centre.y * w + r.centre.x);

  let landCount = 0;
  for (let i = 0; i < n; i++) if (regions.regionOfTile[i] >= 0) landCount++;

  // Vorberechnete Kandidatenbasis (Land, Gewässerzugang, Erz).
  const isLand = (biome: Biome): boolean => biome !== 'OCEAN' && biome !== 'LAVA';
  const isWaterLike = (i: number): boolean =>
    !!world.river[i] || !!world.lake[i] || world.biomes[i] === 'OCEAN';
  const waterAccess = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!isLand(world.biomes[i])) continue;
    if (world.river[i] || world.lake[i]) {
      waterAccess[i] = 1;
      continue;
    }
    const x = i % w, y = Math.floor(i / w);
    const touches = (x > 0 && isWaterLike(i - 1))
      || (x < w - 1 && isWaterLike(i + 1))
      || (y > 0 && isWaterLike(i - w))
      || (y < h - 1 && isWaterLike(i + w));
    waterAccess[i] = touches ? 0.6 : 0;
  }

  const usedTiles = new Set<number>();
  const usedNames = new Set<string>();
  const pois: WorldPoi[] = [];
  let nextId = 0;

  const makeName = (kind: PoiKind): string => {
    const pool = POI_NAME_POOLS[kind];
    for (let attempt = 0; attempt < 64; attempt++) {
      const name = namesRng.pick(pool);
      if (!usedNames.has(name)) {
        usedNames.add(name);
        return name;
      }
    }
    const base = namesRng.pick(pool);
    let suffix = 2;
    while (usedNames.has(`${base} ${suffix}`)) suffix++;
    const name = `${base} ${suffix}`;
    usedNames.add(name);
    return name;
  };

  const scale = options.countScale ?? 1;
  for (const kind of POI_KINDS) {
    const def = defs[kind];
    const allowed = new Set<BiomeName>(def.allowedBiomes);
    const expected = Math.max(0, Math.round(def.densityPer1000Tiles * landCount / 1000 * scale));
    if (expected <= 0) continue;

    const pool: Candidate[] = [];
    for (let i = 0; i < n; i++) {
      const biome = world.biomes[i];
      if (!isLand(biome)) continue;
      if (!allowed.has(biome as BiomeName)) continue;
      if (regionCentres.has(i)) continue;
      const regionId = regions.regionOfTile[i];
      if (regionId < 0) continue;
      const climate = poiClimateWeight(
        def, planetKind, world.fields.temperature[i], world.fields.rainfall[i],
      );
      if (climate <= 0) continue;
      const terrainWeight = def.terrainWeights[biome as BiomeName] ?? 0.5;
      if (terrainWeight <= 0) continue;
      const ore = world.geology[i]?.oreRichness ?? 0;
      const terrainValue = 0.45 + 0.35 * (ore / 100) + 0.2 * waterAccess[i];
      const weight = climate * terrainWeight * terrainValue;
      if (weight <= 0) continue;
      pool.push({
        tile: i,
        x: i % w,
        y: Math.floor(i / w),
        weight,
        regionId,
        biome: biome as BiomeName,
      });
    }

    const selected: Candidate[] = [];
    const perRegion = new Map<number, number>();
    // Jede Ziehung entfernt genau einen Kandidaten => höchstens pool.length Durchläufe.
    while (selected.length < expected && pool.length > 0) {
      let total = 0;
      for (const c of pool) total += c.weight;
      if (total <= 0) break;
      let r = rng.nextFloat() * total;
      let idx = pool.length - 1;
      for (let k = 0; k < pool.length; k++) {
        r -= pool[k].weight;
        if (r <= 0) { idx = k; break; }
      }
      const cand = pool[idx];
      pool[idx] = pool[pool.length - 1];
      pool.pop();
      if (usedTiles.has(cand.tile)) continue;
      if ((perRegion.get(cand.regionId) ?? 0) >= def.maxPerRegion) continue;
      const spacingOk = selected.every(
        (s) => Math.max(Math.abs(s.x - cand.x), Math.abs(s.y - cand.y)) >= def.minSpacing,
      );
      if (!spacingOk) continue;
      selected.push(cand);
      usedTiles.add(cand.tile);
      perRegion.set(cand.regionId, (perRegion.get(cand.regionId) ?? 0) + 1);
    }

    // Stabile Reihenfolge (Tile-Index) für deterministische IDs/Namen.
    selected.sort((a, b) => a.tile - b.tile);
    for (const c of selected) {
      pois.push({
        id: nextId++,
        kind,
        x: c.x,
        y: c.y,
        name: makeName(kind),
        regionId: c.regionId,
        biome: c.biome,
        label: def.labelDe,
      });
    }
  }

  return pois;
}
