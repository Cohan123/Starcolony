import { describe, it, expect } from 'vitest';
import {
  extractGreenHeight, resampleHeightBilinear, prepareHeightMap, isSquareImage,
  heightMapValueAt, applyHeightOffset, type HeightMapOption,
} from '../src/worldgen/mapImport';
import { generateWorld, WorldGenerationError } from '../src/worldgen/generator';
import { POCKET_REGION } from '../src/worldgen/params';
import { fnv1a } from '../src/core/util';

function rgbaFromGreen(values: number[], size: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(values.length * 4);
  values.forEach((g, i) => {
    out[i * 4] = 10;        // Rot ignoriert
    out[i * 4 + 1] = g;     // Grünkanal
    out[i * 4 + 2] = 240;   // Blau ignoriert
    out[i * 4 + 3] = 255;
  });
  return out;
}

describe('Höhenkarten-Import (Phase 6)', () => {
  it('Grünkanal-Extraktion: 0 → −1, 255 → +1, 128 ≈ 0; andere Kanäle ignoriert', () => {
    const rgba = rgbaFromGreen([0, 255, 128, 127], 2);
    const values = extractGreenHeight(rgba, 2, 2);
    expect(values).toHaveLength(4);
    expect(values[0]).toBe(-1);
    expect(values[1]).toBe(1);
    expect(values[2]).toBeCloseTo((128 / 255) * 2 - 1, 6);
    expect(values[3]).toBeCloseTo((127 / 255) * 2 - 1, 6);
  });

  it('Quadrat-Validierung und Längenprüfung', () => {
    expect(isSquareImage(4, 4)).toBe(true);
    expect(isSquareImage(4, 3)).toBe(false);
    expect(() => extractGreenHeight(new Uint8ClampedArray(4 * 3 * 4), 4, 3)).toThrow(/quadratisch/);
    expect(() => extractGreenHeight(new Uint8ClampedArray(10), 2, 2)).toThrow(/unvollständig/);
    expect(() => resampleHeightBilinear(new Float32Array(3), 2, 2, 4, 4)).toThrow(/Höhenkartenlänge/);
  });

  it('bilineare Skalierung: vertikaler Gradient und Konstante', () => {
    const src = new Float32Array([-1, -1, 1, 1]); // 2×2: oben -1, unten +1
    const out = resampleHeightBilinear(src, 2, 2, 4, 4);
    expect(out).toHaveLength(16);
    const rows = [0, 1, 2, 3].map((y) => out[y * 4]);
    expect(rows[0]).toBeCloseTo(-1, 6);
    expect(rows[1]).toBeCloseTo(-0.5, 6);
    expect(rows[2]).toBeCloseTo(0.5, 6);
    expect(rows[3]).toBeCloseTo(1, 6);
    for (let y = 0; y < 4; y++) {
      for (let x = 1; x < 4; x++) expect(out[y * 4 + x]).toBeCloseTo(out[y * 4], 6);
    }
    const constant = resampleHeightBilinear(new Float32Array([0.25]), 1, 1, 5, 5);
    expect(Array.from(constant).every((v) => Math.abs(v - 0.25) < 1e-6)).toBe(true);
    // Vorzeichen-/Wertebereich bleibt -1..+1.
    for (const v of out) { expect(v).toBeGreaterThanOrEqual(-1); expect(v).toBeLessThanOrEqual(1); }
  });

  it('prepareHeightMap: RGBA → Grünkanal → Zielgröße; deterministisch; Klemmung', () => {
    const rgba = rgbaFromGreen([0, 0, 0, 255, 255, 255, 0, 255, 255], 3);
    const a = prepareHeightMap(rgba, 3, 3, 17, 17);
    const b = prepareHeightMap(rgba, 3, 3, 17, 17);
    expect(a).toHaveLength(289);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Math.min(...a)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...a)).toBeLessThanOrEqual(1);
    expect(heightMapValueAt(new Float32Array([2]), 0)).toBe(1);
    expect(heightMapValueAt(new Float32Array([-2]), 0)).toBe(-1);
    expect(heightMapValueAt(new Float32Array([NaN]), 0)).toBe(0);

    // Offset-Klemmung auf DF-Höhenwerte 1..400.
    const elev = Int32Array.from([50, 400, 150]);
    applyHeightOffset(elev, new Float32Array([1, -1, 0]), 100);
    expect(Array.from(elev)).toEqual([150, 300, 150]);
    applyHeightOffset(elev, new Float32Array([1, -1, 0]), 1000);
    expect(Array.from(elev)).toEqual([400, 1, 150]);
  });

  it('ohne Import identische Referenz-Hashes', () => {
    const a = generateWorld(POCKET_REGION, 'seed-alpha');
    const b = generateWorld(POCKET_REGION, 'seed-alpha', { heightMap: undefined });
    expect(fnv1a(a.fields.elevation)).toBe('f2b211fd');
    expect(fnv1a(b.fields.elevation)).toBe('f2b211fd');
    expect(a.attempts).toBe(b.attempts);
  });

  it('hoher Grünwert hebt die Höhe an, niedriger senkt sie; deterministisch; Extrem scheitert reproduzierbar', () => {
    const n = POCKET_REGION.dimX * POCKET_REGION.dimY;
    const mk = (v: number): HeightMapOption => ({ data: new Float32Array(n).fill(v), strength: 12 });
    const base = generateWorld(POCKET_REGION, 'seed-alpha');
    const high = generateWorld(POCKET_REGION, 'seed-alpha', { heightMap: mk(1) });
    const low = generateWorld(POCKET_REGION, 'seed-alpha', { heightMap: mk(-1) });
    const avg = (arr: Int32Array): number => arr.reduce((s, v) => s + v, 0) / arr.length;
    expect(avg(high.fields.elevation)).toBeGreaterThan(avg(base.fields.elevation));
    expect(avg(low.fields.elevation)).toBeLessThan(avg(base.fields.elevation));
    const high2 = generateWorld(POCKET_REGION, 'seed-alpha', { heightMap: mk(1) });
    expect(fnv1a(high2.fields.elevation)).toBe(fnv1a(high.fields.elevation));
    expect(Array.from(high.fields.elevation).every((v) => v >= 0 && v <= 400)).toBe(true);

    // Variante A: Rejection bleibt aktiv; zu starke Karte scheitert reproduzierbar.
    const extremeOption: HeightMapOption = {
      data: new Float32Array(n).fill(1), strength: 1000,
    };
    let first: unknown = null;
    let second: unknown = null;
    try { generateWorld(POCKET_REGION, 'seed-alpha', { heightMap: extremeOption, maxAttempts: 3 }); } catch (e) { first = e; }
    try { generateWorld(POCKET_REGION, 'seed-alpha', { heightMap: extremeOption, maxAttempts: 3 }); } catch (e) { second = e; }
    expect(first).toBeInstanceOf(WorldGenerationError);
    expect(second).toBeInstanceOf(WorldGenerationError);
    expect((first as WorldGenerationError).message).toBe((second as WorldGenerationError).message);
  });

  it('falsche Kartenlänge wird verständlich abgelehnt', () => {
    expect(() => generateWorld(POCKET_REGION, 'seed-alpha', {
      heightMap: { data: new Float32Array(4), strength: 50 },
    })).toThrow(/Höhenkarte/);
  });
});
