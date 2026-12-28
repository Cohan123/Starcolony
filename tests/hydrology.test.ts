import { describe, it, expect } from 'vitest';
import { computeHydrology, validateHydrology, FLOW_SINK } from '../src/worldgen/hydrology';
import type { FieldMaps } from '../src/worldgen/fields';
import { generateWorld } from '../src/worldgen/generator';
import { POCKET_REGION, MEDIUM_REGION } from '../src/worldgen/params';

function fields(w: number, h: number, elev: (x: number, y: number) => number, rain: number | ((x: number, y: number) => number) = 60): FieldMaps {
  const n = w * h;
  const elevation = new Int32Array(n);
  const rainfall = new Int32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    elevation[y * w + x] = elev(x, y);
    rainfall[y * w + x] = typeof rain === 'number' ? rain : rain(x, y);
  }
  return {
    width: w, height: h, elevation, rainfall,
    temperature: new Int32Array(n).fill(50),
    drainage: new Int32Array(n).fill(50),
    volcanism: new Int32Array(n),
    savagery: new Int32Array(n),
  };
}

const slopeToOcean = () => fields(9, 9, (_x, y) => 180 - y * 25, 60);

/** Becken mit Ringwall (Chebyshev-Abstand 3 um (5,4)), Sattel (8,7)=95 im Südosten. */
function bowl(rain: number): FieldMaps {
  return fields(11, 11, (x, y) => {
    const d = Math.max(Math.abs(x - 5), Math.abs(y - 4));
    if (x === 8 && y === 7) return 95; // tiefster Sattel des Walls
    if (d === 3) return 190; // Ringwall
    if (d < 3) return 65; // Beckenboden
    return 40 + (10 - y) * 10; // Außenbereich, fällt nach Süden
  }, rain);
}

function lakeExits(f: FieldMaps, res: ReturnType<typeof computeHydrology>): number {
  const { width: w } = f;
  let exits = 0;
  for (let i = 0; i < res.lake.length; i++) {
    if (!res.lake[i]) continue;
    const t = res.flowDir[i];
    if (t >= 0 && !res.lake[t]) exits++;
    else if (t === -2) exits++;
  }
  void w;
  return exits;
}

describe('Hydrologie (Priority-Flood, D8, Flow Accumulation)', () => {
  it('Hang zum Ozean: kein Anstieg, Akkumulation wächst zur Mündung, Fluss terminiert im Meer', () => {
    const f = slopeToOcean();
    const res = computeHydrology(f, { params: { flowThreshold: 3 }, seed: 7 });
    expect(validateHydrology(f, res)).toEqual([]);
    const riverTiles = res.river.reduce((s, v) => s + v, 0);
    expect(riverTiles).toBeGreaterThan(0);
    const top = 0 * 9 + 4, mouthLand = 6 * 9 + 4;
    expect(res.flowAccumulation[mouthLand]).toBeGreaterThan(res.flowAccumulation[top]);
    // Höhenfeld bleibt unverändert (Eintiefung nur als separates Feld).
    expect(f.elevation[top]).toBe(180);
    expect(res.carvedElevation[top]).toBeLessThanOrEqual(180);
  });

  it('Determinismus: gleiche Eingabe => identische Arrays', () => {
    const f = slopeToOcean();
    const a = computeHydrology(f, { params: { flowThreshold: 3 }, seed: 7 });
    const b = computeHydrology(f, { params: { flowThreshold: 3 }, seed: 7 });
    expect([...a.river]).toEqual([...b.river]);
    expect([...a.lake]).toEqual([...b.lake]);
    expect([...a.flowDir]).toEqual([...b.flowDir]);
    expect([...a.flowAccumulation]).toEqual([...b.flowAccumulation]);
    expect([...a.streamOrder]).toEqual([...b.streamOrder]);
  });

  it('Senke wird See mit genau einem Abfluss (feuchtes Becken)', () => {
    const f = bowl(60);
    const res = computeHydrology(f, { params: { flowThreshold: 3 }, seed: 3 });
    expect(res.lakeCount).toBeGreaterThanOrEqual(1);
    expect(res.lakeTiles).toBeGreaterThan(0);
    expect(lakeExits(f, res)).toBe(1);
    expect(validateHydrology(f, res)).toEqual([]);
  });

  it('Trockenes Becken: abflussloser See (Fluss endet in der Senke)', () => {
    const f = bowl(5);
    const res = computeHydrology(f, { params: { flowThreshold: 3 }, seed: 3 });
    expect(res.lakeTiles).toBeGreaterThan(0);
    const hasSink = [...res.flowDir].some((t) => t === FLOW_SINK);
    expect(hasSink).toBe(true);
    expect(lakeExits(f, res)).toBe(0);
    expect(validateHydrology(f, res)).toEqual([]);
  });

  it('Winzige Senke (1 Zelle) wird nicht zum See, entwässert aber über die Füllung', () => {
    const f = fields(9, 9, (x, y) => 200 - y * 10 - (x === 4 && y === 4 ? 30 : 0), 60);
    const res = computeHydrology(f, { params: { flowThreshold: 3 }, seed: 5 });
    expect(res.lakeTiles).toBe(0);
    expect(validateHydrology(f, res)).toEqual([]);
  });

  it('V-Tal: Zusammenfluss => Ordnung > 1 und Breite wächst mit Accumulation', () => {
    const f = fields(15, 15, (x, y) => 120 - y * 8 + Math.abs(x - 7) * 18, 80);
    const res = computeHydrology(f, { params: { flowThreshold: 2 }, seed: 11 });
    expect(validateHydrology(f, res)).toEqual([]);
    expect(Math.max(...res.streamOrder)).toBeGreaterThanOrEqual(2);
    let minWidth = Infinity, maxWidth = 0, minAcc = Infinity, maxAcc = 0;
    for (let i = 0; i < res.river.length; i++) {
      if (!res.river[i]) continue;
      minWidth = Math.min(minWidth, res.riverWidth[i]);
      maxWidth = Math.max(maxWidth, res.riverWidth[i]);
      minAcc = Math.min(minAcc, res.flowAccumulation[i]);
      maxAcc = Math.max(maxAcc, res.flowAccumulation[i]);
    }
    expect(maxAcc).toBeGreaterThan(minAcc);
    expect(maxWidth).toBeGreaterThan(minWidth);
    expect(res.riverCount).toBeGreaterThanOrEqual(1);
  });

  it('Parameter: höhere Schwelle => weniger Flusszellen; höhere Dichte => mehr Gerinnen', () => {
    const f = fields(15, 15, (x, y) => 120 - y * 8 + Math.abs(x - 7) * 18, 80);
    const low = computeHydrology(f, { params: { flowThreshold: 2 }, seed: 11 });
    const high = computeHydrology(f, { params: { flowThreshold: 60 }, seed: 11 });
    const count = (r: typeof low) => r.river.reduce((s, v) => s + v, 0);
    expect(count(low)).toBeGreaterThan(count(high));
    const d1 = computeHydrology(f, { riverMins: [3, 3], seed: 11 });
    const d3 = computeHydrology(f, { riverMins: [3, 3], seed: 11, params: { riverDensity: 3 } });
    expect(d3.riverCount).toBeGreaterThanOrEqual(d1.riverCount);
    expect(count(d3)).toBeGreaterThanOrEqual(count(d1));
  });

  it('Optionale Eintiefung ins Terrain (applyIncision) senkt nur Flusszellen', () => {
    const f = slopeToOcean();
    const before = Int32Array.from(f.elevation);
    const res = computeHydrology(f, { params: { flowThreshold: 3, applyIncision: true }, seed: 7 });
    let lowered = 0;
    for (let i = 0; i < f.elevation.length; i++) {
      if (res.river[i]) { if (f.elevation[i] < before[i]) lowered++; }
      else expect(f.elevation[i]).toBe(before[i]);
    }
    expect(lowered).toBeGreaterThan(0);
  });

  it('Integration POCKET: deterministisch, valide Invarianten, riverCount erfüllt Rejection', () => {
    const a = generateWorld(POCKET_REGION, 'seed-alpha');
    const b = generateWorld(POCKET_REGION, 'seed-alpha');
    expect(a.hydrology).toBeDefined();
    expect([...a.river]).toEqual([...b.river]);
    expect([...a.lake]).toEqual([...b.lake]);
    expect([...a.hydrology!.flowAccumulation]).toEqual([...b.hydrology!.flowAccumulation]);
    expect(a.stats.riverCount).toBeGreaterThanOrEqual(POCKET_REGION.riverMins[0]);
    expect(validateHydrology(a.fields, a.hydrology!)).toEqual([]);
    // Terrain (Elevation) wurde von der Hydrologie nicht mutiert:
    expect(a.peaks.every((i) => a.fields.elevation[i] === 400)).toBe(true);
  });

  it('Integration MEDIUM: Invarianten + riverCount >= RIVER_MINS[0]', () => {
    const w = generateWorld(MEDIUM_REGION, 'seed-medium');
    expect(w.hydrology).toBeDefined();
    expect(w.stats.riverCount).toBeGreaterThanOrEqual(MEDIUM_REGION.riverMins[0]);
    expect(Math.max(...w.hydrology!.streamOrder)).toBeGreaterThanOrEqual(2);
    expect(validateHydrology(w.fields, w.hydrology!)).toEqual([]);
  }, 120_000);
});
