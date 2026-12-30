/**
 * Lokale Ökologie (Phase 7) — rein abgeleitet, rein visuell.
 *
 * Die Ökologie wird NICHT in die Weltgenerierung zurückgeschrieben: die
 * DF-Felder `rainfall`/`drainage` der Weltkarte bleiben unangetastet. Pro
 * lokaler Zelle werden drei Werte (0..100) aus den vorhandenen Zellfeldern
 * und der lokalen Nachbarschaft abgeleitet:
 *  - moisture:       Regen + Drainage + Wasserzugang + lokaler Luv/Lee-Effekt
 *                    (Vergleich der Höhe mit dem 2 Zellen entfernten Luv-Tile
 *                    bei NW-Wind) + kleiner deterministischer Jitter.
 *  - fertility:      Biom-Basis × Feuchte × Temperatur-Eignung, Bonus an
 *                    Gewässerrändern, Abzug in großer Höhe, Jitter.
 *  - forestDensity:  biom-spezifisches Waldpotenzial × Feuchte × Temperatur,
 *                    Jitter.
 *
 * Wasserzellen selbst haben Feuchtigkeit 100 und keine Land-Fruchtbarkeit/
 * -Waldbedeckung. Der Jitter stammt aus einem eigenen deterministischen Hash
 * (kein `Math.random`, keine zusätzliche RNG-Ziehung im Landeplatz-Stream),
 * damit bestehende lokale Karten (Wasser/Erz) unverändert bleiben.
 */
import type { LocalMap, LocalTile } from './localMap';
import type { Biome } from '../worldgen/biomes';

export interface EcologyFields {
  /** Bodenfruchtbarkeit 0..100. */
  fertility: number;
  /** Lokale Feuchtigkeit 0..100. */
  moisture: number;
  /** Waldbedeckung 0..100. */
  forestDensity: number;
}

const FERTILITY_BASE: Record<Biome, number> = {
  GRASSLAND: 78,
  FOREST: 72,
  SWAMP: 64,
  HILLS: 46,
  DESERT: 14,
  TUNDRA: 18,
  MOUNTAINS: 20,
  GLACIER: 4,
  LAVA: 0,
  OCEAN: 0,
};

const FOREST_BASE: Record<Biome, number> = {
  FOREST: 85,
  SWAMP: 48,
  HILLS: 30,
  GRASSLAND: 24,
  TUNDRA: 12,
  MOUNTAINS: 8,
  DESERT: 2,
  GLACIER: 0,
  LAVA: 0,
  OCEAN: 0,
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

/** Eigener deterministischer Hash → [0,1) (gleicher Seed/x/y/Salz = gleicher Wert). */
function ecologyHash(seed: number, x: number, y: number, salt: number): number {
  let h = (seed | 0) * 2654435761 | 0;
  h ^= (x * 374761393) | 0;
  h ^= (y * 668265263) | 0;
  h ^= (salt * 2246822519) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function isWater(t: LocalTile): boolean {
  return t.water !== 'NONE';
}

/** Rohwerte einer lokalen Zelle ohne Mutation (für Tests/Alt-Save-Fallback). */
export function computeEcologyAt(local: LocalMap, x: number, y: number): EcologyFields {
  const w = local.width, h = local.height;
  const t = local.tiles[y * w + x];
  if (!t || isWater(t)) {
    return { fertility: 0, moisture: 100, forestDensity: 0 };
  }

  const at = (cx: number, cy: number): LocalTile =>
    local.tiles[Math.min(h - 1, Math.max(0, cy)) * w + Math.min(w - 1, Math.max(0, cx))];

  // Wasserzugang in der 8er-Nachbarschaft (Fluss/See/Ozean).
  let nearWater = false;
  for (let dy = -1; dy <= 1 && !nearWater; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (isWater(local.tiles[ny * w + nx])) { nearWater = true; break; }
    }
  }

  // Lokaler Luv/Lee-Effekt bei NW-Anströmung: höher als das 2 Zellen
  // stromaufwärts gelegene Tile = orographische Hebung (+Feuchte), tiefer =
  // Regenschatten (−Feuchte).
  const upwind = at(x - 2, y - 2);
  const lift = clamp01((t.elevation - upwind.elevation) / 100) * 2 - 1; // -1..+1
  const orographic = lift * 14;

  const jM = (ecologyHash(local.parentTileIndex, x, y, 1) * 2 - 1) * 6;
  const jF = (ecologyHash(local.parentTileIndex, x, y, 2) * 2 - 1) * 6;
  const jW = (ecologyHash(local.parentTileIndex, x, y, 3) * 2 - 1) * 6;

  const moisture = clampInt(
    t.rainfall * 0.72 + t.drainage * 0.12 + orographic + (nearWater ? 10 : 0) + jM,
    0, 100,
  );

  const tempSuit = clamp01(1 - Math.abs(t.temperature - 55) / 55);
  const fBase = FERTILITY_BASE[t.biome] ?? 0;
  let fertility = 0;
  if (fBase > 0) {
    fertility = fBase
      * (0.5 + 0.5 * moisture / 100)
      * (0.5 + 0.5 * tempSuit);
    if (nearWater) fertility += 7;
    if (t.elevation > 280) fertility -= (t.elevation - 280) * 0.3;
    fertility = Math.max(0, fertility + jF);
  }

  const tempForest = clamp01(1 - Math.abs(t.temperature - 45) / 75);
  const wBase = FOREST_BASE[t.biome] ?? 0;
  let forestDensity = 0;
  if (wBase > 0) {
    forestDensity = wBase
      * (0.3 + 0.7 * moisture / 100)
      * (0.4 + 0.6 * tempForest);
    forestDensity = Math.max(0, forestDensity + jW);
  }

  return {
    fertility: clampInt(fertility, 0, 100),
    moisture,
    forestDensity: clampInt(forestDensity, 0, 100),
  };
}

/** Befüllt alle Ökologie-Felder einer frischen lokalen Karte (deterministisch). */
export function applyLocalEcology(local: LocalMap): void {
  for (let y = 0; y < local.height; y++) {
    for (let x = 0; x < local.width; x++) {
      const e = computeEcologyAt(local, x, y);
      const t = local.tiles[y * local.width + x];
      t.fertility = e.fertility;
      t.moisture = e.moisture;
      t.forestDensity = e.forestDensity;
    }
  }
}

/**
 * Alt-Save-Fallback: ergänzt fehlende Ökologie-Felder, ohne vorhandene
 * (ggf. gespeicherte) Werte zu überschreiben. Liefert true, wenn ergänzt wurde.
 */
export function ensureLocalEcology(local: LocalMap): boolean {
  let changed = false;
  for (let y = 0; y < local.height; y++) {
    for (let x = 0; x < local.width; x++) {
      const t = local.tiles[y * local.width + x];
      if (t.fertility !== undefined && t.moisture !== undefined && t.forestDensity !== undefined) continue;
      const e = computeEcologyAt(local, x, y);
      if (t.fertility === undefined) t.fertility = e.fertility;
      if (t.moisture === undefined) t.moisture = e.moisture;
      if (t.forestDensity === undefined) t.forestDensity = e.forestDensity;
      changed = true;
    }
  }
  return changed;
}

/** Lesbare Einordnung für die lokale UI (0..100). */
export function ecologyTierDe(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (value < 15) return 'karg';
  if (value < 35) return 'gering';
  if (value < 55) return 'mittel';
  if (value < 75) return 'hoch';
  return 'sehr hoch';
}
