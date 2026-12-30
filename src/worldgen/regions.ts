/**
 * Benannte, terrainbewusste Regionen (Phase 3).
 *
 * Zusätzliche, rein lesende Ebene über der Planetenoberfläche:
 * - Kandidatenzentren aus Land-Tiles mit hoher `landingSuitability`, mit
 *   Mindestabstand; jede Landmasse (4-Nachbar-Komponente) bekommt mindestens
 *   ein Zentrum (Fallback: bestes Land-Tile der Komponente).
 * - Regionswachstum als Multi-Source-Dijkstra (Voronoi) nur über Land-Tiles
 *   (`OCEAN`/`LAVA` blockieren). Kantenkosten sind eine eigene, konfigurierbare
 *   Heuristik (Basis, Biomwechsel, Hochland, Fluss-/Seequerung) — nicht aus
 *   Songs of Syx kopiert.
 * - Namen deterministisch aus eigenen deutschen Silbenlisten
 *   (`namePools.ts`), Kategorie aus den Landbedeckungsanteilen; Inseln
 *   erhalten ein Suffix.
 * - Eigener RNG-Strom `worldRng.fork('regions')`; `subregions` bleibt
 *   unangetastet. Kein RNG in Wachstum/Metadaten, nur für Namenswahl.
 */
import { Rng, deriveSeeds } from '../core/rng';
import { BIOME_NAMES, type BiomeName } from './params';
import type { GeneratedWorld } from './generator';
import { landingSuitability } from './landing';
import { MIN_LANDING_SUITABILITY } from './validation';
import { REGION_NAME_POOLS, type RegionNameCategory } from './namePools';

export interface RegionBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface WorldRegion {
  id: number;
  name: string;
  centre: { x: number; y: number };
  tileCount: number;
  bounds: RegionBounds;
  dominantBiome: BiomeName;
  /** Anteile der Biome an den Land-Tiles der Region (Summe 1). */
  biomeShares: Record<BiomeName, number>;
  /** Grenzt an mindestens ein Ozean-Tile (4-Nachbar). */
  coastal: boolean;
  /** Liegt auf einer Landmasse, die den Kartenrand nicht berührt. */
  island: boolean;
}

export interface RegionLayer {
  regions: WorldRegion[];
  /** Regions-ID je Tile; -1 für Ozean/Lava. */
  regionOfTile: Int32Array;
}

export interface SerializedRegionLayer {
  regions: WorldRegion[];
  regionOfTile: number[];
}

export interface RegionCostOptions {
  /** Grundkosten je Schritt auf ein Nachbar-Tile. */
  base: number;
  /** Zuschlag, wenn sich das Biom ändert. */
  biomeChange: number;
  /** Zuschlag beim Betreten von Berg-/Hügelland. */
  highland: number;
  /** Zuschlag beim Betreten eines Fluss-/See-Tiles. */
  waterCrossing: number;
}

export const DEFAULT_REGION_COSTS: RegionCostOptions = {
  base: 1,
  biomeChange: 5,
  highland: 3,
  waterCrossing: 4,
};

export interface RegionGenerationOptions {
  /** Mindest-Eignung für Kandidatenzentren (Default `MIN_LANDING_SUITABILITY`). */
  threshold?: number;
  /** Mindestabstand zwischen Zentren derselben Landmasse (Chebyshev, Default aus Kartenmaßstab). */
  minCentreDistance?: number;
  /** Überschreibt einzelne Kantenkosten. */
  cost?: Partial<RegionCostOptions>;
}

/** Kategorie der Regionsnamen aus Landbedeckung/Wasser/Küste ableiten. */
export function regionNameCategory(
  shares: Record<BiomeName, number>,
  coastal: boolean,
  waterFraction: number,
): RegionNameCategory {
  const get = (b: BiomeName): number => shares[b] ?? 0;
  if (get('LAVA') >= 0.4) return 'LAVA';
  if (get('MOUNTAINS') >= 0.4) return 'MOUNTAIN';
  if (get('SWAMP') >= 0.35) return 'SWAMP';
  if (get('DESERT') >= 0.4) return 'DESERT';
  if (get('GLACIER') + get('TUNDRA') >= 0.45) return 'TUNDRA';
  if (get('FOREST') >= 0.35) return 'FOREST';
  if (waterFraction >= 0.2) return 'WETLAND';
  if (coastal) return 'COAST';
  return 'GRASSLAND';
}

interface HeapNode {
  tile: number;
  dist: number;
  region: number;
}

/** Kleiner deterministischer Binary-Min-Heap (dist, tile, region). */
class RegionHeap {
  private readonly data: HeapNode[] = [];

  private less(a: HeapNode, b: HeapNode): boolean {
    if (a.dist !== b.dist) return a.dist < b.dist;
    if (a.tile !== b.tile) return a.tile < b.tile;
    return a.region < b.region;
  }

  push(node: HeapNode): void {
    const d = this.data;
    d.push(node);
    let i = d.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(d[i], d[p])) break;
      [d[i], d[p]] = [d[p], d[i]];
      i = p;
    }
  }

  pop(): HeapNode | undefined {
    const d = this.data;
    if (!d.length) return undefined;
    const top = d[0];
    const last = d.pop()!;
    if (d.length) {
      d[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < d.length && this.less(d[l], d[m])) m = l;
        if (r < d.length && this.less(d[r], d[m])) m = r;
        if (m === i) break;
        [d[i], d[m]] = [d[m], d[i]];
        i = m;
      }
    }
    return top;
  }

  get size(): number {
    return this.data.length;
  }
}

function emptyBiomeShares(): Record<BiomeName, number> {
  return Object.fromEntries(BIOME_NAMES.map((b) => [b, 0])) as Record<BiomeName, number>;
}

function biomeOrder(biome: BiomeName): number {
  const idx = BIOME_NAMES.indexOf(biome);
  return idx < 0 ? BIOME_NAMES.length : idx;
}

/** Erzeugt die Regionsebene rein deterministisch aus einer Welt. */
export function generateRegions(world: GeneratedWorld, options: RegionGenerationOptions = {}): RegionLayer {
  const { width: w, height: h } = world.fields;
  const n = w * h;
  const biomes = world.biomes;
  const isLand = (i: number): boolean => biomes[i] !== 'OCEAN' && biomes[i] !== 'LAVA';

  // 1. Landmassen (4-Nachbar-Komponenten) + Rand-Berührung für Insel-Erkennung.
  const component = new Int32Array(n).fill(-1);
  const componentTiles: number[][] = [];
  const componentIsland: boolean[] = [];
  for (let start = 0; start < n; start++) {
    if (!isLand(start) || component[start] >= 0) continue;
    const compId = componentTiles.length;
    const tiles: number[] = [];
    const queue: number[] = [start];
    component[start] = compId;
    let touchesBorder = false;
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      tiles.push(cur);
      const x = cur % w, y = Math.floor(cur / w);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesBorder = true;
      const push = (ni: number) => {
        if (component[ni] < 0 && isLand(ni)) {
          component[ni] = compId;
          queue.push(ni);
        }
      };
      if (x > 0) push(cur - 1);
      if (x < w - 1) push(cur + 1);
      if (y > 0) push(cur - w);
      if (y < h - 1) push(cur + w);
    }
    componentTiles.push(tiles);
    componentIsland.push(!touchesBorder);
  }

  // 2. Kandidatenzentren je Landmasse (Eignung absteigend, Mindestabstand).
  const threshold = options.threshold ?? MIN_LANDING_SUITABILITY;
  const minDist = Math.max(1, Math.round(
    options.minCentreDistance ?? Math.max(2, Math.min(w, h) / 4),
  ));
  const suitability = new Int32Array(n);
  for (let i = 0; i < n; i++) if (isLand(i)) suitability[i] = landingSuitability(world, i);

  const centreTiles: number[] = [];
  for (const tiles of componentTiles) {
    const suitable = tiles.filter((i) => suitability[i] >= threshold);
    const pool = (suitable.length ? suitable : tiles).slice().sort(
      (a, b) => suitability[b] - suitability[a] || a - b,
    );
    const chosen: number[] = [];
    for (const cand of pool) {
      const cx = cand % w, cy = Math.floor(cand / w);
      const ok = chosen.every((c) => {
        const dx = Math.abs((c % w) - cx);
        const dy = Math.abs(Math.floor(c / w) - cy);
        return Math.max(dx, dy) >= minDist;
      });
      if (ok) chosen.push(cand);
    }
    // Jede Landmasse hat mindestens ein Zentrum (Pool ist nie leer).
    if (chosen.length === 0 && pool.length > 0) chosen.push(pool[0]);
    centreTiles.push(...chosen);
  }

  // 3. Multi-Source-Dijkstra nur über Land-Tiles.
  const costs: RegionCostOptions = { ...DEFAULT_REGION_COSTS, ...(options.cost ?? {}) };
  const regionOfTile = new Int32Array(n).fill(-1);
  const dist = new Float64Array(n).fill(Infinity);
  const heap = new RegionHeap();
  for (let r = 0; r < centreTiles.length; r++) {
    const tile = centreTiles[r];
    dist[tile] = 0;
    regionOfTile[tile] = r;
    heap.push({ tile, dist: 0, region: r });
  }
  const eps = 1e-9;
  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (cur.dist > dist[cur.tile] + eps) continue;
    if (regionOfTile[cur.tile] !== cur.region) continue;
    const x = cur.tile % w, y = Math.floor(cur.tile / w);
    const relax = (ni: number) => {
      if (!isLand(ni)) return;
      let edge = costs.base;
      if (biomes[ni] !== biomes[cur.tile]) edge += costs.biomeChange;
      if (biomes[ni] === 'MOUNTAINS' || biomes[ni] === 'HILLS') edge += costs.highland;
      if (world.river[ni] || world.lake[ni]) edge += costs.waterCrossing;
      const nd = cur.dist + edge;
      const currentRegion = regionOfTile[ni];
      if (nd < dist[ni] - eps
        || (Math.abs(nd - dist[ni]) <= eps && (currentRegion < 0 || cur.region < currentRegion))) {
        dist[ni] = nd;
        regionOfTile[ni] = cur.region;
        heap.push({ tile: ni, dist: nd, region: cur.region });
      }
    };
    if (x > 0) relax(cur.tile - 1);
    if (x < w - 1) relax(cur.tile + 1);
    if (y > 0) relax(cur.tile - w);
    if (y < h - 1) relax(cur.tile + w);
  }

  // 4. Metadaten je Region sammeln.
  const count = centreTiles.length;
  const counts = Array.from({ length: count }, () => emptyBiomeShares());
  const tileCounts = new Int32Array(count);
  const boundsList: RegionBounds[] = Array.from({ length: count }, () => ({
    x0: w, y0: h, x1: -1, y1: -1,
  }));
  const coastalList = new Uint8Array(count);
  const waterCounts = new Int32Array(count);
  const islandList: boolean[] = new Array(count).fill(false);
  for (let i = 0; i < n; i++) {
    const r = regionOfTile[i];
    if (r < 0) continue;
    const x = i % w, y = Math.floor(i / w);
    tileCounts[r]++;
    counts[r][biomes[i] as BiomeName]++;
    const b = boundsList[r];
    if (x < b.x0) b.x0 = x;
    if (y < b.y0) b.y0 = y;
    if (x > b.x1) b.x1 = x;
    if (y > b.y1) b.y1 = y;
    if (world.river[i] || world.lake[i]) waterCounts[r]++;
    if (!coastalList[r]) {
      const touchesOcean = (x > 0 && biomes[i - 1] === 'OCEAN')
        || (x < w - 1 && biomes[i + 1] === 'OCEAN')
        || (y > 0 && biomes[i - w] === 'OCEAN')
        || (y < h - 1 && biomes[i + w] === 'OCEAN');
      if (touchesOcean) coastalList[r] = 1;
    }
  }
  for (let r = 0; r < count; r++) {
    const compId = component[centreTiles[r]];
    islandList[r] = compId >= 0 && componentIsland[compId];
  }

  // 5. Zentren deterministisch auf das beste Tile der Region nachjustieren
  //    (höchste Eignung, Tie-Break: Nähe zum alten Zentrum, dann Index).
  const centres: Array<{ x: number; y: number }> = new Array(count);
  for (let r = 0; r < count; r++) {
    const orig = centreTiles[r];
    const ox = orig % w, oy = Math.floor(orig / w);
    let bestTile = -1;
    let bestSuit = -1;
    let bestDist = Infinity;
    for (let i = 0; i < n; i++) {
      if (regionOfTile[i] !== r) continue;
      const s = suitability[i];
      const ix = i % w, iy = Math.floor(i / w);
      const d = (ix - ox) ** 2 + (iy - oy) ** 2;
      if (s > bestSuit || (s === bestSuit && (d < bestDist || (d === bestDist && i < bestTile)))) {
        bestSuit = s;
        bestDist = d;
        bestTile = i;
      }
    }
    if (bestTile < 0) bestTile = orig;
    centres[r] = { x: bestTile % w, y: Math.floor(bestTile / w) };
  }

  // 6. Namen aus eigenem RNG-Strom (worldRng.fork('regions').fork('names')).
  const worldSeed = world.seeds.world || deriveSeeds(world.seeds.raw).world;
  const namesRng = new Rng(worldSeed).fork('regions').fork('names');
  const usedNames = new Set<string>();
  const regions: WorldRegion[] = [];
  for (let r = 0; r < count; r++) {
    const tileCount = Math.max(1, tileCounts[r]);
    const shares = emptyBiomeShares();
    let dominantBiome: BiomeName = 'GRASSLAND';
    let dominantCount = -1;
    for (const biome of BIOME_NAMES) {
      const c = counts[r][biome];
      shares[biome] = c / tileCount;
      if (c > dominantCount || (c === dominantCount && biomeOrder(biome) < biomeOrder(dominantBiome))) {
        dominantCount = c;
        dominantBiome = biome;
      }
    }
    const coastal = coastalList[r] === 1;
    const island = islandList[r];
    const category = regionNameCategory(shares, coastal, waterCounts[r] / tileCount);
    const pool = REGION_NAME_POOLS[category];
    let name = '';
    for (let attempt = 0; attempt < 64; attempt++) {
      const candidate = `${namesRng.pick(pool.bases)}${namesRng.pick(pool.suffixes)}${island ? '-Insel' : ''}`;
      if (!usedNames.has(candidate)) {
        name = candidate;
        break;
      }
    }
    if (!name) {
      const baseName = `${namesRng.pick(pool.bases)}${namesRng.pick(pool.suffixes)}${island ? '-Insel' : ''}`;
      let suffix = 2;
      while (usedNames.has(`${baseName} ${suffix}`)) suffix++;
      name = `${baseName} ${suffix}`;
    }
    usedNames.add(name);
    regions.push({
      id: r,
      name,
      centre: centres[r],
      tileCount,
      bounds: boundsList[r],
      dominantBiome,
      biomeShares: shares,
      coastal,
      island,
    });
  }

  return { regions, regionOfTile };
}

export function serializeRegionLayer(layer: RegionLayer): SerializedRegionLayer {
  return {
    regions: layer.regions.map((r) => ({ ...r, centre: { ...r.centre }, bounds: { ...r.bounds }, biomeShares: { ...r.biomeShares } })),
    regionOfTile: Array.from(layer.regionOfTile),
  };
}

export function deserializeRegionLayer(data: SerializedRegionLayer): RegionLayer {
  return {
    regions: data.regions.map((r) => ({
      ...r,
      centre: { ...r.centre },
      bounds: { ...r.bounds },
      biomeShares: { ...r.biomeShares },
    })),
    regionOfTile: Int32Array.from(data.regionOfTile),
  };
}

/** Liefert vorhandene Regionen oder berechnet sie für Altstände einmalig nach. */
export function ensureWorldRegions(world: GeneratedWorld): RegionLayer {
  if (!world.regions) world.regions = generateRegions(world);
  return world.regions;
}
