/**
 * Welt-Validator (Phase 1): reine, mutierungsfreie Diagnose nach der
 * DF-Rejection. Garantiert mindestens einen landbaren Platz (harte Regel);
 * Landmassen-/Erreichbarkeitskennzahlen sind nur Diagnose und lehnen nicht ab.
 * Kein RNG, kein Terrain-Carving.
 */
import type { GeneratedWorld } from './generator';
import { landingSuitability } from './landing';

/**
 * Schwelle für einen gültigen Landeplatz (0..100). Phase 2: auf die
 * gewichtete 5-Score-Skala kalibriert; alle Planetentyp-Profile liegen mit
 * ihren besten Plätzen deutlich darüber (Tests: `landing.test.ts`).
 */
export const MIN_LANDING_SUITABILITY = 20;
/** Mindestzahl gültiger Landeplätze (harte Regel). */
export const DEFAULT_MIN_LANDING_SITES = 1;

export interface WorldValidationOptions {
  /** Eignungs-Schwelle (0..100), Default `MIN_LANDING_SUITABILITY`. */
  threshold?: number;
  /** Mindestzahl Landeplätze, Default `DEFAULT_MIN_LANDING_SITES`. */
  minLandingSites?: number;
}

export interface WorldValidation {
  ok: boolean;
  /** Grund bei hartem Fehlschlag (deutsch, für Diagnose/Fehlermeldung). */
  reason?: string;
  threshold: number;
  minLandingSites: number;
  landingSites: number;
  bestSuitability: number;
  /** Erster Tile-Index mit der besten Eignung (-1 wenn keine existiert). */
  bestTileIndex: number;
  landComponentCount: number;
  largestLandComponentTiles: number;
  landingSitesOnLargestLandComponent: number;
}

/** Prüft eine Welt rein lesend (keine Mutation, kein RNG). */
export function worldValidation(
  world: GeneratedWorld,
  options: WorldValidationOptions = {},
): WorldValidation {
  const width = world.fields.width;
  const height = world.fields.height;
  const n = width * height;
  const threshold = options.threshold ?? MIN_LANDING_SUITABILITY;
  const minLandingSites = options.minLandingSites ?? DEFAULT_MIN_LANDING_SITES;

  // Eignung je Tile; Ozean/Lava zählen nicht als Land.
  const land = new Uint8Array(n);
  const suitable = new Uint8Array(n);
  let landingSites = 0;
  let bestSuitability = 0;
  let bestTileIndex = -1;
  for (let i = 0; i < n; i++) {
    const biome = world.biomes[i];
    const isLand = biome !== 'OCEAN' && biome !== 'LAVA';
    if (isLand) land[i] = 1;
    const s = landingSuitability(world, i);
    if (s > bestSuitability || bestTileIndex < 0) {
      bestSuitability = s;
      bestTileIndex = i;
    }
    if (isLand && s >= threshold) {
      suitable[i] = 1;
      landingSites++;
    }
  }

  // Zusammenhangskomponenten der Land-Tiles (BFS, 4-Nachbarn).
  const component = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let landComponentCount = 0;
  let largestLandComponentTiles = 0;
  let landingSitesOnLargestLandComponent = 0;
  for (let start = 0; start < n; start++) {
    if (!land[start] || component[start] >= 0) continue;
    const compId = landComponentCount++;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    component[start] = compId;
    let size = 0;
    let sites = 0;
    while (head < tail) {
      const cur = queue[head++];
      size++;
      if (suitable[cur]) sites++;
      const x = cur % width;
      const y = (cur - x) / width;
      if (x > 0) {
        const nb = cur - 1;
        if (land[nb] && component[nb] < 0) { component[nb] = compId; queue[tail++] = nb; }
      }
      if (x < width - 1) {
        const nb = cur + 1;
        if (land[nb] && component[nb] < 0) { component[nb] = compId; queue[tail++] = nb; }
      }
      if (y > 0) {
        const nb = cur - width;
        if (land[nb] && component[nb] < 0) { component[nb] = compId; queue[tail++] = nb; }
      }
      if (y < height - 1) {
        const nb = cur + width;
        if (land[nb] && component[nb] < 0) { component[nb] = compId; queue[tail++] = nb; }
      }
    }
    if (size > largestLandComponentTiles) {
      largestLandComponentTiles = size;
      landingSitesOnLargestLandComponent = sites;
    }
  }

  const ok = landingSites >= minLandingSites;
  return {
    ok,
    ...(ok ? {} : {
      reason: `Zu wenige Landeplätze: ${landingSites} < ${minLandingSites} (Schwelle ${threshold})`,
    }),
    threshold,
    minLandingSites,
    landingSites,
    bestSuitability,
    bestTileIndex,
    landComponentCount,
    largestLandComponentTiles,
    landingSitesOnLargestLandComponent,
  };
}
