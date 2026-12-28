/**
 * Hydrologie: Senkenfüllung (Priority-Flood), Fließrichtung (D8),
 * Flow Accumulation, Seen, Flussnetz (Strahler/Ordnung, Breite, Eintiefung).
 *
 * Baut auf dem bestehenden Höhenfeld auf (Landmasse wird nicht verändert;
 * `fields.ts` bleibt unberührt). Ersetzt das frühere `rivers.ts`-Provisorium:
 * dort wurde je Quelle ein Steepest-Descent auf dem *Original*-Feld getraced —
 * Flüsse endeten im ersten lokalen Minimum („im Nichts“), Senken wurden zu
 * 1-Tile-Punkten ohne Becken/Abfluss, und es gab weder Akkumulation
 * (Breite/Ordnung) noch eine Verbindung von Zusammenflüssen.
 *
 * Ablauf (deterministisch, gleiche Eingabe => gleiche Ausgabe):
 *  1. Priority-Flood von Kartenrand + Ozean mit Epsilon-Gefälle: jede Zelle
 *     bekommt eine gefüllte Höhe `filled` und einen Elternzeiger zum Auslass.
 *     Lokale Minima sind danach nie mehr Endpunkte — Wasser läuft über den
 *     tiefsten Rand (Spill) weiter; Zellen mit `filled > elev` sind
 *     überschwemmte Senken (potenzielle Seen).
 *  2. Fließrichtung D8 auf `filled` (strikt fallend konstruiert). Auf
 *     Plateaus/Gefällen ohne steileren Nachbarn greift der PF-Elternzeiger.
 *     Bei kleinem Gefälle stört ein deterministischer Hash-Noise die reine
 *     Steigung (Mäander-Neigung); bei steilem Gefälle gilt reine Steigung.
 *  3. Flow Accumulation absteigend nach `filled` (topologisch, da Fluss
 *     immer auf strikt niedrigere `filled` zeigt). Zellbeitrag ist
 *     regenbewichtet, damit feuchte Einzugsgebiete stärker akkumulieren.
 *  4. Seen: Senken-Komponenten mit Grundfläche/Tiefe über Schwelle. Genau
 *     ein Abfluss je See (erzwungen, s. `enforceSingleOutlet`); ist das Becken
 *     im Mittel trocken (`dryLakeRainMax`), wird der Abfluss gekappt —
 *     abflussloser See, in den Flüsse enden.
 *  5. Flussnetz: Zellen mit Accumulation >= Schwelle (Land, kein See).
 *     Ohne explizite Schwelle wird sie so gewählt, dass die Zahl der
 *     Quell-Gerinnen im Fenster aus `riverMins` (× `riverDensity`) liegt.
 *  6. Strahler-Ordnung + Breite (∝ √Acc) + Eintiefung als separates
 *     `channelDepth`/`carvedElevation` — das Höhenfeld bleibt unangetastet
 *     (Tiles sind ganze Embark-Tiles; Einschneiden würde Höhenbänder und
 *     Peaks korrumpieren). Optional per `applyIncision` doch mutierbar.
 *
 * Kein Chunking: Die Welt ist ein einzelnes endliches Grid (17×17 bzw.
 * 129×129). Priority-Flood/Accumulation sind globale Pässe; bei künftigen
 * Chunks müssten sie global gelöst oder mit Halo + Randbedingungen zur
 * Nachbarlösung konsistent gemacht werden (s. docs/hydrology.md).
 */
import { BIOME_THRESHOLDS } from './biomes';
import type { FieldMaps } from './fields';

export interface HydrologyParams {
  /** Explizite Accumulation-Schwelle. `null` = automatisch aus `riverMins`. */
  flowThreshold: number | null;
  /** Faktor auf das `RIVER_MINS`-Fenster (Flussdichte). */
  riverDensity: number;
  /** Mindest-Grundfläche eines Sees (Zellen). */
  minLakeCells: number;
  /** Mindest-Tiefe je See-Zelle unter dem Füllstand (Elevationseinheiten, `filled - elev`); darunter ist es nur geflutetes Plateau, kein See. */
  minLakeDepth: number;
  /** Becken mit mittlerem Rainfall darunter gelten als abflusslos. */
  dryLakeRainMax: number;
  /** Fixer Runoff-Beitrag je Landzelle (unabhängig vom Regen). */
  baseRunoff: number;
  /** Beitragsgewicht des Felds `rainfall` (normiert /100). */
  rainfallWeight: number;
  /** 0..1: seitliche Streuung der Fließrichtung bei flachem Gefälle. */
  meanderStrength: number;
  /** Gefälle (Elevation/Zelle), ab dem rein steilster Abstieg gilt. */
  steepSlopeRef: number;
  /** Epsilon-Gefälle (Elevation/Zelle) der Senkenfüllung auf Plateaus. */
  epsilon: number;
  /** Eintiefungs-Stärke: Tiefe = Stärke · log10(1 + Acc/Schwelle). */
  erosionStrength: number;
  maxChannelDepth: number;
  /** Wenn true, wird `fields.elevation` mit der Eintiefung mutiert. */
  applyIncision: boolean;
}

export const DEFAULT_HYDROLOGY_PARAMS: HydrologyParams = {
  flowThreshold: null,
  riverDensity: 1,
  minLakeCells: 3,
  minLakeDepth: 2,
  dryLakeRainMax: 20,
  baseRunoff: 0.25,
  rainfallWeight: 1,
  meanderStrength: 0.6,
  steepSlopeRef: 5,
  epsilon: 1e-4,
  erosionStrength: 2.5,
  maxChannelDepth: 8,
  applyIncision: false,
};

/** Fließrichtung: -1 = kein Fluss (Ozean), -2 = Austritt (Ozean/Rand), -3 = abflussloser See (Senke), >=0 = Nachbarindex. */
export const FLOW_NONE = -1;
export const FLOW_EXIT = -2;
export const FLOW_SINK = -3;

export type HydrologyMode = 'NONE' | 'LAVA' | 'DRY_CHANNELS' | 'FROZEN' | 'NORMAL' | 'OCEAN';

export interface HydrologyResult {
  river: Uint8Array;
  lake: Uint8Array;
  /** Anzahl Quell-Gerinnen (Flussstartpunkte) — s. `riverCountSemantik` in docs/hydrology.md. */
  riverCount: number;
  /** Anzahl See-Komponenten. */
  lakeCount: number;
  /** Anzahl See-Zellen. */
  lakeTiles: number;
  flowDir: Int32Array;
  flowAccumulation: Float32Array;
  filledElevation: Float32Array;
  streamOrder: Uint8Array;
  riverWidth: Float32Array;
  channelDepth: Float32Array;
  carvedElevation: Float32Array;
  /** Tatsächlich verwendete Accumulation-Schwelle. */
  flowThreshold: number;
  params: Required<HydrologyParams>;
  /** Trockene Erosionsgräben (Wüsten): Geländemerkmal, kein Wasser (river/lake bleiben 0). */
  dryChannels: Uint8Array;
  /** Lavaflüsse/-seen (Lavaplanet): geologisches Merkmal, keine Wasserhydrologie. */
  lavaFlows: Uint8Array;
  /** Gefrorene Gewässer (Eisplanet): river/lake wie normal, hier als Maske für die Eis-Darstellung. */
  frozenWater: Uint8Array;
}

export interface HydrologyOptions {
  riverMins?: [number, number];
  params?: Partial<HydrologyParams>;
  seed?: number;
  /** Planetentyp-Modus (s. planetProfiles.ts); Default NORMAL wie bisher. */
  mode?: HydrologyMode;
}

const DIRS8: ReadonlyArray<readonly [number, number]> = [
  [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1],
];

function dirNoise(seed: number, idx: number, dirIdx: number): number {
  let x = (idx ^ (seed >>> 0) ^ Math.imul(dirIdx + 1, 0x9e3779b1)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

interface MinHeap { items: number[]; }

function heapLess(filled: Float64Array, a: number, b: number): boolean {
  return filled[a] < filled[b] || (filled[a] === filled[b] && a < b);
}
function heapPush(heap: MinHeap, filled: Float64Array, v: number): void {
  const a = heap.items;
  a.push(v);
  let i = a.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!heapLess(filled, a[i], a[p])) break;
    [a[i], a[p]] = [a[p], a[i]];
    i = p;
  }
}
function heapPop(heap: MinHeap, filled: Float64Array): number {
  const a = heap.items;
  const top = a[0];
  const last = a.pop()!;
  if (a.length > 0) {
    a[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < a.length && heapLess(filled, a[l], a[m])) m = l;
      if (r < a.length && heapLess(filled, a[r], a[m])) m = r;
      if (m === i) break;
      [a[i], a[m]] = [a[m], a[i]];
      i = m;
    }
  }
  return top;
}

/** Priority-Flood: `filled` + Elternzeiger (zum Auslass). Saaten: Rand + Ozean. */
function priorityFlood(
  fields: FieldMaps, isOcean: (i: number) => boolean, epsilon: number,
): { filled: Float64Array; parent: Int32Array } {
  const { width: w, height: h, elevation } = fields;
  const n = w * h;
  const filled = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const visited = new Uint8Array(n);
  const heap: MinHeap = { items: [] };
  const seed = (i: number) => {
    if (visited[i]) return;
    visited[i] = 1;
    filled[i] = elevation[i];
    parent[i] = -1;
    heapPush(heap, filled, i);
  };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  for (let i = 0; i < n; i++) if (isOcean(i)) seed(i);

  while (heap.items.length > 0) {
    const cur = heapPop(heap, filled);
    const cx = cur % w, cy = Math.floor(cur / w);
    for (const [dx, dy] of DIRS8) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const nb = ny * w + nx;
      if (visited[nb]) continue;
      visited[nb] = 1;
      filled[nb] = elevation[nb] > filled[cur] ? elevation[nb] : filled[cur] + epsilon;
      parent[nb] = cur;
      heapPush(heap, filled, nb);
    }
  }
  return { filled, parent };
}

export function computeHydrology(fields: FieldMaps, options: HydrologyOptions = {}): HydrologyResult {
  const params: Required<HydrologyParams> = { ...DEFAULT_HYDROLOGY_PARAMS, ...(options.params ?? {}) };
  const seed = (options.seed ?? 0) >>> 0;
  const { width: w, height: h, elevation, rainfall } = fields;
  const n = w * h;
  const oceanLevel = BIOME_THRESHOLDS.oceanBelowOrEqual;
  const isOcean = (i: number) => elevation[i] <= oceanLevel;

  const { filled, parent } = priorityFlood(fields, isOcean, params.epsilon);

  // --- Seen-Kandidaten: überschwemmte Senken (filled > elev) ---
  const lakeMask = new Uint8Array(n);
  const rawLake = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    // Nur Zellen, die deutlich unter dem Füllstand liegen, sind See;
    // seichte Epsilon-Flutung auf Plateaus (Tiefe ~0..2) ist kein See.
    if (!isOcean(i) && filled[i] - elevation[i] > params.minLakeDepth) rawLake[i] = 1;
  }
  interface LakeComp { cells: number[]; endorheic: boolean; outlet: number; }
  const lakes: LakeComp[] = [];
  {
    const seen = new Uint8Array(n);
    const stack: number[] = [];
    for (let s = 0; s < n; s++) {
      if (!rawLake[s] || seen[s]) continue;
      const cells: number[] = [];
      let maxDepth = 0;
      let rainSum = 0;
      seen[s] = 1;
      stack.push(s);
      while (stack.length) {
        const c = stack.pop()!;
        cells.push(c);
        maxDepth = Math.max(maxDepth, filled[c] - elevation[c]);
        rainSum += rainfall[c];
        const cx = c % w, cy = Math.floor(c / w);
        for (const [dx, dy] of DIRS8) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nb = ny * w + nx;
          if (rawLake[nb] && !seen[nb]) { seen[nb] = 1; stack.push(nb); }
        }
      }
      if (cells.length >= params.minLakeCells && maxDepth >= params.minLakeDepth) {
        for (const c of cells) lakeMask[c] = 1;
        const meanRain = rainSum / cells.length;
        lakes.push({ cells, endorheic: meanRain < params.dryLakeRainMax, outlet: -1 });
      }
    }
  }

  // --- Fließrichtung (Land außerhalb Seen; Seen danach erzwungen) ---
  const flowDir = new Int32Array(n).fill(FLOW_NONE);
  const steepest = (i: number, restrictToLake: boolean): number => {
    const x = i % w, y = Math.floor(i / w);
    let best = -1, bestScore = -Infinity, bestFilled = Infinity;
    for (let d = 0; d < DIRS8.length; d++) {
      const [dx, dy] = DIRS8[d];
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const nb = ny * w + nx;
      if (restrictToLake && !lakeMask[nb]) continue;
      if (!(filled[nb] < filled[i])) continue;
      const dist = dx !== 0 && dy !== 0 ? Math.SQRT2 : 1;
      const slope = (filled[i] - filled[nb]) / dist;
      const flat = Math.min(1, Math.max(0, 1 - slope / Math.max(1e-9, params.steepSlopeRef)));
      const noise = dirNoise(seed, i, d);
      const score = slope * (1 + params.meanderStrength * flat * (noise - 0.5));
      if (score > bestScore || (score === bestScore && filled[nb] < bestFilled)) {
        bestScore = score; bestFilled = filled[nb]; best = nb;
      }
    }
    if (best >= 0) return best;
    const p = parent[i];
    if (p >= 0 && filled[p] < filled[i] && (!restrictToLake || lakeMask[p])) return p;
    return FLOW_EXIT;
  };

  // (Flussrichtungen der Nicht-See-Zellen werden nach der See-Behandlung
  // berechnet — deren Neu-Neigung kann `filled` um Epsilon-Schritte ändern.)

  // --- See-Abflüsse erzwingen: genau einer je See (0 bei abflusslos) ---
  const lakeIdOf = new Int32Array(n).fill(-1);
  lakes.forEach((lake, id) => lake.cells.forEach((c) => { lakeIdOf[c] = id; }));
  for (const lake of lakes) {
    // Natürliche Austritte bestimmen.
    const exits: number[] = [];
    const natural = new Map<number, number>();
    for (const c of lake.cells) {
      const t = steepest(c, false);
      natural.set(c, t);
      if (t === FLOW_EXIT || t < 0 || lakeIdOf[t] !== lakeIdOf[c]) exits.push(c);
    }
    exits.sort((a, b) => filled[a] - filled[b] || a - b);
    const outlet = exits.length > 0 ? exits[0] : [...lake.cells].sort((a, b) => filled[a] - filled[b] || a - b)[0];
    lake.outlet = outlet;
    if (exits.length > 1) {
      // Zweiter Sattel gleicher Höhe: Seefläche zum gewählten Abfluss hin
      // mit Epsilon-Gefälle neu neigen, damit alle Zellen dorthin entwässern.
      const dist = new Int32Array(n).fill(-1);
      const queue: number[] = [outlet];
      dist[outlet] = 0;
      for (let q = 0; q < queue.length; q++) {
        const c = queue[q];
        const cx = c % w, cy = Math.floor(c / w);
        for (const [dx, dy] of DIRS8) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nb = ny * w + nx;
          if (lakeIdOf[nb] === lakeIdOf[c] && dist[nb] < 0) { dist[nb] = dist[c] + 1; queue.push(nb); }
        }
      }
      const base = filled[outlet];
      for (const c of lake.cells) filled[c] = base + params.epsilon * Math.max(0, dist[c]);
    }
    for (const c of lake.cells) {
      if (c === outlet) {
        flowDir[c] = lake.endorheic ? FLOW_SINK : natural.get(c)!;
        if (flowDir[c] === FLOW_NONE) flowDir[c] = FLOW_EXIT;
      } else {
        const t = steepest(c, true);
        flowDir[c] = t >= 0 ? t : ((): number => {
          // Fallback: Nachbar im See mit kleinster gefüllter Höhe.
          const cx = c % w, cy = Math.floor(c / w);
          let best = -1, bf = Infinity;
          for (const [dx, dy] of DIRS8) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const nb = ny * w + nx;
            if (lakeMask[nb] && filled[nb] < bf) { bf = filled[nb]; best = nb; }
          }
          return best;
        })();
      }
    }
  }

  for (let i = 0; i < n; i++) {
    if (isOcean(i) || lakeMask[i]) continue;
    flowDir[i] = steepest(i, false);
  }

  // --- Flow Accumulation (absteigend nach filled = topologisch) ---
  const orderDesc = Array.from({ length: n }, (_, i) => i)
    .sort((a, b) => filled[b] - filled[a] || a - b);
  const acc = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (isOcean(i)) continue;
    const rain = Math.min(100, Math.max(0, rainfall[i]));
    acc[i] = params.baseRunoff + params.rainfallWeight * (rain / 100);
  }
  const upstream: number[][] = Array.from({ length: n }, () => []);
  for (const i of orderDesc) {
    const t = flowDir[i];
    if (t >= 0) { acc[t] += acc[i]; upstream[t].push(i); }
  }

  // --- Schwelle wählen ---
  const isChannelCandidate = (i: number) => !isOcean(i) && !lakeMask[i];
  const countSources = (thr: number): number => {
    let count = 0;
    for (let i = 0; i < n; i++) {
      if (!isChannelCandidate(i) || acc[i] < thr) continue;
      if (!upstream[i].some((u) => isChannelCandidate(u) && acc[u] >= thr)) count++;
    }
    return count;
  };
  let thr: number;
  if (params.flowThreshold !== null && params.flowThreshold !== undefined) {
    thr = params.flowThreshold;
  } else {
    const mins = options.riverMins ?? [0, 0];
    const lo = mins[0] > 0 ? Math.max(1, Math.round(mins[0] * params.riverDensity)) : 0;
    const hi = mins[1] > 0 ? Math.max(lo, Math.round(mins[1] * params.riverDensity)) : Infinity;
    // Heuristischer Anker: channels ~0,4 % der Zellen Einzugsgebiet.
    const candidateCount = acc.reduce((s, a, i) => s + (isChannelCandidate(i) ? 1 : 0), 0);
    const anchor = Math.max(6, candidateCount * 0.004) / Math.max(0.01, params.riverDensity);
    if (lo === 0 || candidateCount === 0) {
      thr = anchor;
    } else {
      // Die Quellenzahl ist nicht streng monoton in der Schwelle (das
      // Schließen einer Lücke kann zwei Gerinnen zu einem verschmelzen),
      // daher keine Binärsuche: geometrische Leiter auswerten und die
      // Schwelle mit der geringsten Fenster-Strafe wählen. Unterhalb von
      // `lo` ist die Strafe schwer (Rejection `LACK OF RIVERS`), oberhalb
      // von `hi` nur weich (Dichte-Ziel). Gleichstand -> näher am Anker.
      let minAcc = Infinity, maxAcc = 0;
      for (let i = 0; i < n; i++) {
        if (!isChannelCandidate(i)) continue;
        if (acc[i] < minAcc) minAcc = acc[i];
        if (acc[i] > maxAcc) maxAcc = acc[i];
      }
      // `hi` ist nur Dichte-Ziel (die Rejection prüft nur das Minimum):
      // Überschreitung wird daher weich bestraft, damit z. B. POCKET mit
      // Fenster [1,1] nicht auf ein einziges Segment bei Maximal-Schwelle
      // zusammenfällt, sondern ein sichtbares Netz am Anker behält.
      const penalty = (c: number) => (c < lo ? 1e6 + (lo - c) * 100 : c > hi ? (c - hi) * 0.1 : 0);
      let bestThr = anchor;
      let bestScore = Infinity;
      let bestAnchorDist = Infinity;
      const evaluate = (t: number) => {
        if (!(t > 0) || !Number.isFinite(t)) return;
        const c = countSources(t);
        const anchorDist = Math.abs(Math.log(t / anchor));
        const score = penalty(c) + anchorDist;
        if (score < bestScore || (score === bestScore && anchorDist < bestAnchorDist)) {
          bestScore = score; bestAnchorDist = anchorDist; bestThr = t;
        }
      };
      evaluate(anchor);
      evaluate(maxAcc);
      evaluate(minAcc);
      for (let t = Math.max(minAcc, 1e-6); t < maxAcc; t *= 1.25) evaluate(t);
      thr = bestThr;
    }
  }

  const river = new Uint8Array(n);
  const streamOrder = new Uint8Array(n);
  const riverWidth = new Float32Array(n);
  const channelDepth = new Float32Array(n);
  const carvedElevation = new Float32Array(n);
  for (let i = 0; i < n; i++) carvedElevation[i] = elevation[i];

  for (let i = 0; i < n; i++) {
    if (!isChannelCandidate(i) || !(acc[i] >= thr)) continue;
    river[i] = 1;
    riverWidth[i] = Math.min(4, 0.4 + 0.55 * Math.sqrt(acc[i] / thr));
    channelDepth[i] = Math.min(
      params.maxChannelDepth,
      params.erosionStrength * Math.log10(1 + acc[i] / thr),
    );
    carvedElevation[i] = Math.max(0, elevation[i] - channelDepth[i]);
    if (params.applyIncision) fields.elevation[i] = Math.round(carvedElevation[i]);
  }
  // Strahler: `orderDesc` (hohe filled-Höhe zuerst = stromaufwärts) stellt
  // sicher, dass Zuflüsse vor ihrem Vorfluter nummeriert sind.
  let riverCount = 0;
  for (let k = 0; k < n; k++) {
    const i = orderDesc[k];
    if (!river[i]) continue;
    const ups = upstream[i].filter((u) => river[u]);
    if (ups.length === 0) { streamOrder[i] = 1; riverCount++; continue; }
    const maxOrd = Math.max(...ups.map((u) => streamOrder[u]));
    const nMax = ups.filter((u) => streamOrder[u] === maxOrd).length;
    streamOrder[i] = nMax >= 2 ? maxOrd + 1 : maxOrd;
  }

  let lakeTiles = lakeMask.reduce((s, v) => s + v, 0);
  let lakeCountOut = lakes.length;
  let riverCountOut = riverCount;

  // --- Modus-Nachbearbeitung: unzulässige Gewässer entstehen gar nicht erst im Ergebnis.
  // Die interne Akkumulation dient nur noch der Lokalisierung von Trockengräben/Lavaflüssen.
  const mode: HydrologyMode = options.mode ?? 'NORMAL';
  const dryChannels = new Uint8Array(n);
  const lavaFlows = new Uint8Array(n);
  const frozenWater = new Uint8Array(n);
  if (mode === 'FROZEN') {
    for (let i = 0; i < n; i++) if (river[i] || lakeMask[i]) frozenWater[i] = 1;
  } else if (mode === 'DRY_CHANNELS' || mode === 'LAVA') {
    const target = mode === 'DRY_CHANNELS' ? dryChannels : lavaFlows;
    for (let i = 0; i < n; i++) if (river[i] || lakeMask[i]) target[i] = 1;
    river.fill(0);
    lakeMask.fill(0);
    acc.fill(0);
    streamOrder.fill(0);
    riverWidth.fill(0);
    channelDepth.fill(0);
    for (let i = 0; i < n; i++) carvedElevation[i] = elevation[i];
    riverCountOut = 0; lakeCountOut = 0; lakeTiles = 0;
  } else if (mode === 'NONE') {
    riverCountOut = 0; lakeCountOut = 0; lakeTiles = 0;
    river.fill(0);
    lakeMask.fill(0);
    acc.fill(0);
    streamOrder.fill(0);
    riverWidth.fill(0);
    channelDepth.fill(0);
    for (let i = 0; i < n; i++) carvedElevation[i] = elevation[i];
  }

  return {
    river,
    lake: lakeMask,
    riverCount: riverCountOut,
    lakeCount: lakeCountOut,
    lakeTiles,
    flowDir,
    flowAccumulation: acc,
    filledElevation: Float32Array.from(filled),
    streamOrder,
    riverWidth,
    channelDepth,
    carvedElevation,
    flowThreshold: thr,
    params,
    dryChannels,
    lavaFlows,
    frozenWater,
  };
}

/**
 * Prüft die physikalischen Invarianten eines Hydrologie-Ergebnisses.
 * Rückgabe: Liste von Verletzungen (leer = gültig).
 */
export function validateHydrology(fields: FieldMaps, res: HydrologyResult): string[] {
  const { width: w, height: h, elevation } = fields;
  const n = w * h;
  const oceanLevel = BIOME_THRESHOLDS.oceanBelowOrEqual;
  const isOcean = (i: number) => elevation[i] <= oceanLevel;
  const violations: string[] = [];

  for (let i = 0; i < n; i++) {
    const t = res.flowDir[i];
    if (t >= 0) {
      if (!(res.filledElevation[t] < res.filledElevation[i])) {
        violations.push(`Anstieg/Zyklus bei Zelle ${i} -> ${t}`);
      }
      const tx = t % w, ty = Math.floor(t / w), ix = i % w, iy = Math.floor(i / w);
      if (Math.max(Math.abs(tx - ix), Math.abs(ty - iy)) !== 1) {
        violations.push(`Flussrichtung kein Nachbar bei Zelle ${i} -> ${t}`);
      }
    }
    if (res.river[i] && (isOcean(i) || res.lake[i])) {
      violations.push(`Flusszelle auf Ozean/See bei Zelle ${i}`);
    }
  }

  // Jede Flusszelle muss in Meer, See (inkl. abflussloser Senke) oder über
  // den Kartenrand terminieren — stromabwärts folgt man nur Flusszellen.
  for (let s = 0; s < n; s++) {
    if (!res.river[s]) continue;
    let cur = s;
    let ok = false;
    for (let step = 0; step <= n; step++) {
      const t = res.flowDir[cur];
      if (t === FLOW_EXIT || t === FLOW_SINK) { ok = true; break; }
      if (t < 0) break;
      if (isOcean(t) || res.lake[t]) { ok = true; break; }
      if (!res.river[t]) break; // endet auf trockener Landzelle: „im Nichts“
      cur = t;
    }
    if (!ok) violations.push(`Fluss bei Zelle ${s} terminiert nicht in Meer/See/Rand`);
  }

  // Jeder See: höchstens ein Abfluss (Zelle, deren Fluss den See verlässt).
  const lakeId = new Int32Array(n).fill(-1);
  let lid = 0;
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (!res.lake[s] || lakeId[s] >= 0) continue;
    lakeId[s] = lid;
    stack.push(s);
    while (stack.length) {
      const c = stack.pop()!;
      const cx = c % w, cy = Math.floor(c / w);
      for (const [dx, dy] of DIRS8) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nb = ny * w + nx;
        if (res.lake[nb] && lakeId[nb] < 0) { lakeId[nb] = lid; stack.push(nb); }
      }
    }
    lid++;
  }
  const exits = new Array<number>(lid).fill(0);
  const sinks = new Array<boolean>(lid).fill(false);
  for (let i = 0; i < n; i++) {
    if (!res.lake[i]) continue;
    const t = res.flowDir[i];
    if (t === FLOW_SINK) sinks[lakeId[i]] = true;
    if (t === FLOW_EXIT || t < 0 || lakeId[t] !== lakeId[i]) exits[lakeId[i]]++;
  }
  for (let i = 0; i < lid; i++) {
    if (exits[i] > 1) violations.push(`See ${i} hat ${exits[i]} Abflüsse (max. 1 erlaubt)`);
    if (exits[i] === 0 && !sinks[i]) violations.push(`See ${i} hat weder Abfluss noch Senken-Markierung`);
  }
  return violations;
}
