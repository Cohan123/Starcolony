/**
 * Fluss-/Seebildung — Kompatibilitäts-Fassade.
 *
 * Die eigentliche Hydrologie (Priority-Flood, Flow Accumulation, Seen mit
 * genau einem Abfluss, Strahler-Ordnung, Breite/Eintiefung) liegt in
 * `hydrology.ts` (`computeHydrology`). Diese Datei hält nur die alte
 * Signatur `formRiversAndLakes(fields, riverMins, rng)` für übrige Aufrufer
 * und die Komponenten-Zählung (`countRiverComponents`) für Statistiken
 * bereits bestehender Spielstände.
 */
import type { Rng } from '../core/rng';
import type { FieldMaps } from './fields';
import { computeHydrology, type HydrologyResult } from './hydrology';

export type RiverResult = Pick<HydrologyResult, 'river' | 'lake' | 'riverCount' | 'lakeCount'>;

export function formRiversAndLakes(
  fields: FieldMaps,
  riverMins: [number, number],
  rng: Rng,
): RiverResult {
  void rng; // Magistral-Hash (s. hydrology.ts) ist seed-unabhängig deterministisch.
  const res = computeHydrology(fields, { riverMins });
  return { river: res.river, lake: res.lake, riverCount: res.riverCount, lakeCount: res.lakeCount };
}

/** Zählt zusammenhängende Fluss-Systeme (4-Nachbarschaft). Nur noch für Alt-Spielstände/Stats. */
export function countRiverComponents(grid: Uint8Array, w: number, h: number): number {
  return countComponents(grid, w, h);
}

function countComponents(grid: Uint8Array, w: number, h: number): number {
  const visited = new Uint8Array(w * h);
  let components = 0;
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!grid[i] || visited[i]) continue;
    components++;
    stack.push(i);
    visited[i] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      const x = c % w, y = Math.floor(c / w);
      const nb = [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, y > 0 ? c - w : -1, y < h - 1 ? c + w : -1];
      for (const nn of nb) {
        if (nn >= 0 && grid[nn] && !visited[nn]) { visited[nn] = 1; stack.push(nn); }
      }
    }
  }
  return components;
}
