/**
 * Zentrale Planetary Generation Profiles: alle planetentypabhängigen
 * Generierungsregeln an einem Ort (Feld-Bereiche, Höhenbänder, erlaubte
 * Biome, Hydrologie-Modus, Ozeananteil, unterirdisches Wasser, Geologie).
 *
 * Die Planetentyp-Erkennung selbst (aus Temperatur/Hydrologie/Tektonik,
 * `classifyPlanetKind` in colony/zones.ts) und alle wirtschaftlichen
 * Modifikatoren bleiben unverändert — die Profile steuern nur, wie die
 * Oberfläche daraus erzeugt wird. `EARTH_LIKE` ist das bisherige Verhalten
 * (alle Overrides null); direkte `generateWorld(Preset, …)`-Aufrufe ohne
 * `planetKind` verhalten sich exakt wie bisher.
 */
import type { PlanetKind } from '../colony/zones';
import type { BiomeName, FieldRange, WorldGenParams } from './params';
import type { LandingWeights } from './landing';

export type HydrologyMode = 'NONE' | 'LAVA' | 'DRY_CHANNELS' | 'FROZEN' | 'NORMAL' | 'OCEAN';

export interface PlanetaryGenerationProfile {
  kind: PlanetKind;
  labelDe: string;
  /** Feld-Overrides (null = Preset-/Adapter-Wert behalten). */
  rainfall: FieldRange | null;
  temperature: FieldRange | null;
  volcanism: FieldRange | null;
  /** Ziel-Gewichte der Höhenbänder [tief, mittel, hoch] (Anteile, Summe beliebig); null = Preset-Ranges. */
  elevationBandWeights: [number, number, number] | null;
  /** Ozean-Kachelziel als Anteil aller Tiles (null = Preset-RegionCounts.OCEAN). */
  oceanFraction: number | null;
  /** Anteil der Land-Biome-Mindestanzahlen (Ozeanwelt: nur Inseln). */
  regionMinimaScale: number;
  allowedBiomes: BiomeName[];
  hydrologyMode: HydrologyMode;
  /** Wahrscheinlichkeit für Aquifer-Grundwasser in der Geologie (null = wie bisher aus dem Gestein). */
  aquiferChance: number | null;
  /** Erzreichtums-Faktor der Geologie (1 = neutral). */
  oreRichnessFactor: number;
  /** Landeignungs-Gewichte (Phase 2); fehlt = EARTH_LIKE-Defaults in `landing.ts`. */
  landingWeights?: LandingWeights;
  /** Ideale Temperatur (0..100) für den Temperatur-Teilscore; fehlt = 50. */
  landingIdealTemperature?: number;
  features: {
    craters?: boolean;
    dunes?: boolean;
    dryChannels?: boolean;
    lavaFields?: boolean;
    iceCaps?: boolean;
    islands?: boolean;
  };
}

const ALL_BIOMES: BiomeName[] = ['SWAMP', 'DESERT', 'FOREST', 'MOUNTAINS', 'OCEAN', 'GLACIER', 'TUNDRA', 'GRASSLAND', 'HILLS'];

export const PLANET_PROFILES: Record<PlanetKind, PlanetaryGenerationProfile> = {
  ROCKY: {
    kind: 'ROCKY',
    labelDe: 'Steinplanet',
    rainfall: [0, 8, 200, 200],
    temperature: null,
    volcanism: null,
    elevationBandWeights: [30, 45, 25],
    oceanFraction: 0.05,
    regionMinimaScale: 1,
    allowedBiomes: ['OCEAN', 'MOUNTAINS', 'HILLS', 'DESERT', 'TUNDRA', 'GLACIER'],
    hydrologyMode: 'NONE',
    aquiferChance: 0.08,
    oreRichnessFactor: 1.3,
    landingWeights: { temperature: 0.2, position: 0.15, relief: 0.15, water: 0.15, ore: 0.35 },
    landingIdealTemperature: 45,
    features: { craters: true },
  },
  LAVA: {
    kind: 'LAVA',
    labelDe: 'Lava-Planet',
    rainfall: [0, 5, 200, 200],
    temperature: [55, 95, 200, 200],
    volcanism: [60, 100, 200, 200],
    elevationBandWeights: [25, 35, 40],
    oceanFraction: 0.03,
    regionMinimaScale: 1,
    allowedBiomes: ['LAVA', 'MOUNTAINS', 'HILLS'],
    hydrologyMode: 'LAVA',
    aquiferChance: 0.05,
    oreRichnessFactor: 1.25,
    landingWeights: { temperature: 0.2, position: 0.15, relief: 0.2, water: 0.05, ore: 0.4 },
    landingIdealTemperature: 80,
    features: { lavaFields: true, craters: true },
  },
  DESERT: {
    kind: 'DESERT',
    labelDe: 'Wüstenplanet',
    rainfall: [0, 12, 200, 200],
    temperature: [35, 75, 200, 200],
    volcanism: null,
    elevationBandWeights: [35, 40, 25],
    oceanFraction: 0.02,
    regionMinimaScale: 1,
    allowedBiomes: ['OCEAN', 'MOUNTAINS', 'HILLS', 'DESERT'],
    hydrologyMode: 'DRY_CHANNELS',
    aquiferChance: 0.35,
    oreRichnessFactor: 1,
    landingWeights: { temperature: 0.25, position: 0.15, relief: 0.15, water: 0.25, ore: 0.2 },
    landingIdealTemperature: 60,
    features: { dunes: true, dryChannels: true },
  },
  ICE: {
    kind: 'ICE',
    labelDe: 'Eisplanet',
    rainfall: [10, 70, 200, 200],
    temperature: [5, 38, 200, 200],
    volcanism: null,
    elevationBandWeights: [30, 40, 30],
    oceanFraction: 0.25,
    regionMinimaScale: 1,
    allowedBiomes: ['OCEAN', 'MOUNTAINS', 'HILLS', 'GLACIER', 'TUNDRA'],
    hydrologyMode: 'FROZEN',
    aquiferChance: 0.25,
    oreRichnessFactor: 1,
    landingWeights: { temperature: 0.25, position: 0.15, relief: 0.15, water: 0.25, ore: 0.2 },
    landingIdealTemperature: 32,
    features: { iceCaps: true },
  },
  EARTH_LIKE: {
    kind: 'EARTH_LIKE',
    labelDe: 'Erdähnlicher Planet',
    rainfall: null,
    temperature: null,
    volcanism: null,
    elevationBandWeights: null,
    oceanFraction: null,
    regionMinimaScale: 1,
    allowedBiomes: ALL_BIOMES,
    hydrologyMode: 'NORMAL',
    aquiferChance: null,
    oreRichnessFactor: 1,
    landingWeights: { temperature: 0.3, position: 0.15, relief: 0.15, water: 0.2, ore: 0.2 },
    landingIdealTemperature: 50,
    features: {},
  },
  OCEAN: {
    kind: 'OCEAN',
    labelDe: 'Ozeanplanet',
    rainfall: [40, 100, 200, 200],
    temperature: null,
    volcanism: null,
    elevationBandWeights: [80, 15, 5],
    oceanFraction: 0.75,
    regionMinimaScale: 0.15,
    allowedBiomes: ALL_BIOMES,
    hydrologyMode: 'OCEAN',
    aquiferChance: 0.15,
    oreRichnessFactor: 0.9,
    landingWeights: { temperature: 0.25, position: 0.1, relief: 0.1, water: 0.35, ore: 0.2 },
    landingIdealTemperature: 50,
    features: { islands: true },
  },
};

export function getPlanetProfile(kind: PlanetKind): PlanetaryGenerationProfile {
  return PLANET_PROFILES[kind];
}

/**
 * Erzeugt die für Generierung/Rejection verwendete Parameterkopie:
 * Feld-Overrides, Höhenband-Zielwerte und Regions-Minima aus dem Profil.
 * Für EARTH_LIKE (und ohne planetKind) wird das Original unverändert zurückgegeben.
 */
export function adjustedWorldParams(params: WorldGenParams, profile: PlanetaryGenerationProfile): WorldGenParams {
  if (profile.kind === 'EARTH_LIKE') return params;
  const n = params.dimX * params.dimY;
  const out: WorldGenParams = { ...params, regionCounts: { ...params.regionCounts } };
  if (profile.rainfall) out.rainfall = [...profile.rainfall] as FieldRange;
  if (profile.temperature) out.temperature = [...profile.temperature] as FieldRange;
  if (profile.volcanism) out.volcanism = [...profile.volcanism] as FieldRange;
  if (profile.elevationBandWeights) {
    const [a, b, c] = profile.elevationBandWeights;
    const sum = a + b + c;
    const low = Math.round((n * a) / sum);
    const mid = Math.round((n * b) / sum);
    // 20 % Toleranz: die nachfolgende Ozean-Flutung frisst erfahrungsgemäß einige
    // Mittelband-Kacheln an den Rändern (das Verhältnis der Formung bleibt gleich).
    out.elevationRanges = [Math.floor(low * 0.8), Math.floor(mid * 0.8), Math.floor((n - low - mid) * 0.8)];
  }
  // Regions-Minima: ausgeschlossene Biome auf 0, übrige mit Profil-Skalierung.
  (Object.keys(out.regionCounts) as BiomeName[]).forEach((biome) => {
    const [min, rMin, rMax] = out.regionCounts[biome];
    if (!profile.allowedBiomes.includes(biome)) {
      out.regionCounts[biome] = [0, 0, 0];
    } else if (biome !== 'OCEAN' && profile.regionMinimaScale !== 1) {
      out.regionCounts[biome] = [Math.round(min * profile.regionMinimaScale), rMin, rMax];
    }
  });
  // Ohne Oberflächenwasser darf die Rejection keine Flüsse verlangen
  // (Trockengräben/Lavaflüsse werden über die Akkumulation lokalisiert, nicht als Flüsse gezählt).
  if (profile.hydrologyMode === 'NONE' || profile.hydrologyMode === 'LAVA' || profile.hydrologyMode === 'DRY_CHANNELS') {
    out.riverMins = [0, 0];
  }
  if (profile.oceanFraction !== null && profile.oceanFraction <= 0.05) {
    // Trockenplaneten: keine Kanten-Ozeane erzwingen (Flutung bleibt über
    // regionCounts.OCEAN/LAVA unten gesteuert).
    out.partialOceanEdgeMin = 0;
    out.completeOceanEdgeMin = 0;
  }
  if (profile.oceanFraction !== null) {
    const target = Math.round(n * profile.oceanFraction);
    if (profile.kind === 'LAVA') {
      // Tiefland ist Lava statt Ozean: Lava-Minimum = Flutungsziel, Ozean-Minimum 0.
      out.regionCounts.OCEAN = [0, 0, 0];
      out.regionCounts.LAVA = [target, 1, 1];
    } else {
      const [, rMin, rMax] = out.regionCounts.OCEAN;
      out.regionCounts.OCEAN = [target, rMin, rMax];
    }
  }
  return out;
}
