/**
 * Reine Landeignungs-Logik (0..100) für Welt-Tiles — Phase 2.
 *
 * Die Eignung ist eine gewichtete Summe aus fünf nachvollziehbaren Teilscores
 * (Temperatur, Höhenlage, lokale Neigung, Wasserzugang, Erzreichtum). Gewichte
 * und ideale Temperatur kommen aus dem Planetentyp-Profil
 * (`planetProfiles.ts`); fehlende Profile/Overrides fallen auf die
 * EARTH_LIKE-Defaults zurück. Kein RNG, keine Mutation — Validator, UI und
 * Overlays teilen sich exakt dieselbe Berechnung.
 */
import { clamp } from '../core/util';
import type { PlanetKind } from '../colony/zones';
import type { GeneratedWorld } from './generator';
import { PLANET_PROFILES } from './planetProfiles';

export interface LandingWeights {
  temperature: number;
  position: number;
  relief: number;
  water: number;
  ore: number;
}

export interface LandingBreakdown {
  /** Abstand zur idealen Temperatur des Planetentyps (0..100). */
  temperature: number;
  /** Höhenlage relativ zu 150 (0..100). */
  position: number;
  /** Lokale Neigung aus den 4-Nachbar-Höhen (0..100). */
  relief: number;
  /** Eigenes/angrenzendes Gewässer bzw. Regenfall (0..100). */
  water: number;
  /** Erzreichtum (0..100). */
  ore: number;
  /** Gerundete gewichtete Summe (0..100). */
  total: number;
  weights: LandingWeights;
  idealTemperature: number;
}

/**
 * EARTH_LIKE-Defaults: die alte 30/30/20/20-Gewichtung, deren Höhenanteil
 * hälftig in Höhenlage (position) und lokale Neigung (relief) aufgeteilt ist.
 */
export const DEFAULT_LANDING_WEIGHTS: LandingWeights = {
  temperature: 0.3,
  position: 0.15,
  relief: 0.15,
  water: 0.2,
  ore: 0.2,
};
export const DEFAULT_LANDING_IDEAL_TEMPERATURE = 50;
/** Abzug je Höheneinheit mittlerer Nachbardifferenz im Relief-Score. */
export const LANDING_RELIEF_PENALTY_PER_ELEVATION = 1.0;
/** Abzug je Grad Abweichung von der idealen Temperatur. */
export const LANDING_TEMPERATURE_PENALTY_PER_UNIT = 2.2;
/** Abzug je Höheneinheit Abweichung von 150 im Positions-Score. */
export const LANDING_POSITION_PENALTY_PER_ELEVATION = 0.35;

export const LANDING_WATER_SCORES = {
  own: 100,
  adjacentRiverOrLake: 85,
  adjacentOcean: 75,
  rainy: 70,
  dry: 40,
  rainThreshold: 40,
} as const;

function profileForWorld(world: GeneratedWorld): { weights: LandingWeights; idealTemperature: number } {
  const kind = world.params.planetKind;
  const profile = kind && kind in PLANET_PROFILES ? PLANET_PROFILES[kind as PlanetKind] : undefined;
  return {
    weights: profile?.landingWeights ?? DEFAULT_LANDING_WEIGHTS,
    idealTemperature: profile?.landingIdealTemperature ?? DEFAULT_LANDING_IDEAL_TEMPERATURE,
  };
}

/** Volle, rein lesende Landeignungs-Aufschlüsselung (0..100 je Teilstück). */
export function landingSuitabilityBreakdown(world: GeneratedWorld, tileIndex: number): LandingBreakdown {
  const biome = world.biomes[tileIndex];
  const { weights, idealTemperature } = profileForWorld(world);
  if (biome === 'OCEAN' || biome === 'GLACIER' || biome === 'LAVA') {
    return {
      temperature: 0, position: 0, relief: 0, water: 0, ore: 0, total: 0,
      weights: { ...weights }, idealTemperature,
    };
  }

  const f = world.fields;
  const w = f.width;
  const h = f.height;
  const x = tileIndex % w;
  const y = Math.floor(tileIndex / w);

  const temperature = clamp(
    100 - Math.abs(f.temperature[tileIndex] - idealTemperature) * LANDING_TEMPERATURE_PENALTY_PER_UNIT,
    0, 100,
  );
  const position = clamp(
    100 - Math.abs(f.elevation[tileIndex] - 150) * LANDING_POSITION_PENALTY_PER_ELEVATION,
    0, 100,
  );

  // Relief: mittlere absolute Höhendifferenz zu vorhandenen 4-Nachbarn.
  let diffSum = 0;
  let neighbors = 0;
  const ownElev = f.elevation[tileIndex];
  const consider = (nx: number, ny: number) => {
    if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
    diffSum += Math.abs(ownElev - f.elevation[ny * w + nx]);
    neighbors++;
  };
  consider(x - 1, y);
  consider(x + 1, y);
  consider(x, y - 1);
  consider(x, y + 1);
  const meanDiff = neighbors > 0 ? diffSum / neighbors : 0;
  const relief = clamp(100 - meanDiff * LANDING_RELIEF_PENALTY_PER_ELEVATION, 0, 100);

  // Wasser: eigenes Gewässer > angrenzender Fluss/See > angrenzender Ozean >
  // Regenfall-Schwelle (bisheriges Verhalten).
  let adjacentRiverOrLake = false;
  let adjacentOcean = false;
  const checkNeighbor = (nx: number, ny: number) => {
    if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
    const ni = ny * w + nx;
    if (world.river[ni] || world.lake[ni]) adjacentRiverOrLake = true;
    else if (world.biomes[ni] === 'OCEAN') adjacentOcean = true;
  };
  checkNeighbor(x - 1, y);
  checkNeighbor(x + 1, y);
  checkNeighbor(x, y - 1);
  checkNeighbor(x, y + 1);
  let water: number;
  if (world.river[tileIndex] || world.lake[tileIndex]) water = LANDING_WATER_SCORES.own;
  else if (adjacentRiverOrLake) water = LANDING_WATER_SCORES.adjacentRiverOrLake;
  else if (adjacentOcean) water = LANDING_WATER_SCORES.adjacentOcean;
  else water = f.rainfall[tileIndex] >= LANDING_WATER_SCORES.rainThreshold
    ? LANDING_WATER_SCORES.rainy
    : LANDING_WATER_SCORES.dry;

  const ore = clamp(world.geology[tileIndex]?.oreRichness ?? 0, 0, 100);

  const totalRaw = weights.temperature * temperature
    + weights.position * position
    + weights.relief * relief
    + weights.water * water
    + weights.ore * ore;
  const total = clamp(Math.round(totalRaw), 0, 100);

  return { temperature, position, relief, water, ore, total, weights: { ...weights }, idealTemperature };
}

/** DF-Embark-Analogie: Eignung eines Welt-Tiles als Landeplatz (0..100). */
export function landingSuitability(world: GeneratedWorld, tileIndex: number): number {
  return landingSuitabilityBreakdown(world, tileIndex).total;
}
