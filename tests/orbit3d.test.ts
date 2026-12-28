import { describe, it, expect } from 'vitest';
import {
  OrbitView3D,
  cityLightCountForPopulation, colonyLightPositions, colonySurfacePosition, moonOrbitSpeed, moonSceneRadius, moonSceneScale,
  type ColonyLightSource,
} from '../src/ui/orbitView3d';

const colony = (pop: number, tileX = 64, tileY = 64): ColonyLightSource =>
  ({ index: 0, tileX, tileY, population: pop, width: 129, height: 129 });

describe('Stadtlichter (Orbit-3D)', () => {
  it('Anzahl wächst mit der Bevölkerung und ist gedeckelt', () => {
    expect(cityLightCountForPopulation(0)).toBe(24);
    expect(cityLightCountForPopulation(6)).toBe(34);
    expect(cityLightCountForPopulation(50)).toBe(104);
    expect(cityLightCountForPopulation(10000)).toBe(280);
    expect(cityLightCountForPopulation(50)).toBeGreaterThan(cityLightCountForPopulation(6));
  });

  it('Keine Kolonie = keine Lichter; mehr Kolonien = mehr Punkte', () => {
    expect(colonyLightPositions([], 10, 42)).toHaveLength(0);
    const one = colonyLightPositions([colony(6)], 10, 42);
    const two = colonyLightPositions([colony(6), colony(20, 10, 100)], 10, 42);
    expect(two.length).toBeGreaterThan(one.length);
  });

  it('Punkte liegen auf der Kugeloberfläche und sind deterministisch', () => {
    const a = colonyLightPositions([colony(30)], 10, 7);
    const b = colonyLightPositions([colony(30)], 10, 7);
    expect([...a]).toEqual([...b]);
    const c = colonyLightPositions([colony(30)], 10, 8);
    expect([...a]).not.toEqual([...c]);
    for (let i = 0; i < a.length; i += 3) {
      const len = Math.hypot(a[i], a[i + 1], a[i + 2]);
      expect(len).toBeCloseTo(10 * 1.015, 6);
    }
  });

  it('Cluster liegt um die Kolonie-Kachel (Mittelwert nahe der Kachelposition)', () => {
    const pos = colonyLightPositions([colony(200, 0, 64)], 10, 3); // westlicher Rand: lon ~0
    let sx = 0, sz = 0, n = 0;
    for (let i = 0; i < pos.length; i += 3) { sx += pos[i]; sz += pos[i + 2]; n++; }
    const mx = sx / n, mz = sz / n;
    // lon≈0 -> x≈+R, z≈0 (Mittelwert der Streuung nahe 0)
    expect(mx).toBeGreaterThan(9);
    expect(Math.abs(mz)).toBeLessThan(2.5);
  });
});

describe('Mondbahnen (Orbit-3D)', () => {
  it('Bahnhöhe wächst mit der Orbitdistanz (komprimiert)', () => {
    expect(moonSceneRadius(20000)).toBeCloseTo(17);
    expect(moonSceneRadius(400000)).toBeCloseTo(30);
    expect(moonSceneRadius(100000)).toBeGreaterThan(moonSceneRadius(20000));
    expect(moonSceneRadius(100000)).toBeLessThan(moonSceneRadius(400000));
  });

  it('Umlauftempo: nahe Monde schnell, ferne langsam (Kepler-Verhältnis), gedeckelt', () => {
    expect(moonOrbitSpeed(20000)).toBe(0.35);
    expect(moonOrbitSpeed(160000)).toBeLessThan(moonOrbitSpeed(20000));
    expect(moonOrbitSpeed(400000)).toBeGreaterThanOrEqual(0.015);
    expect(moonOrbitSpeed(400000)).toBeLessThan(moonOrbitSpeed(50000));
  });

  it('Mondgröße skaliert mit Radiusverhältnis und ist geklemmt', () => {
    expect(moonSceneScale(6371, 6371)).toBeCloseTo(10 * 2.2 > 2.2 ? 2.2 : 10); // Verhältnis 1 -> Deckel 2,2
    expect(moonSceneScale(1000, 6371)).toBeCloseTo(10 * (1000 / 6371));
    expect(moonSceneScale(100, 6371)).toBe(0.4); // Minimum
  });
});

describe('Kolonie-Klickziele (Orbit-3D)', () => {
  it('Oberflächenposition liegt auf der Kugel und ist deterministisch/kachelabhängig', () => {
    const a = colonySurfacePosition(colony(10, 0, 64), 10);
    const b = colonySurfacePosition(colony(10, 0, 64), 10);
    const c = colonySurfacePosition(colony(10, 64, 64), 10);
    expect(a.distanceTo(b)).toBeCloseTo(0);
    expect(a.length()).toBeCloseTo(10);
    expect(a.distanceTo(c)).toBeGreaterThan(5);
    // Westrand (tileX 0) zeigt Richtung +X (lon 0):
    expect(a.x).toBeCloseTo(10);
    expect(Math.abs(a.z)).toBeLessThan(0.01);
  });
});

describe('Zoom-out aus der Orbitansicht (Rückweg ins Sonnensystem)', () => {
  const MAX = 80; // PLANET_RADIUS (10) * 8

  it('An der Obergrenze + Wheel-out → zurück (Regression: Prüfung muss nach controls.update laufen)', () => {
    expect(OrbitView3D.shouldZoomOut(MAX, MAX, true)).toBe(true);
    expect(OrbitView3D.shouldZoomOut(MAX * 0.995, MAX, true)).toBe(true);
    expect(OrbitView3D.shouldZoomOut(MAX, MAX, false)).toBe(false); // ohne Wheel-out kein Wechsel
  });

  it('Unterhalb der Obergrenze kein Wechsel (normales Herauszoomen bleibt Orbit)', () => {
    expect(OrbitView3D.shouldZoomOut(MAX * 0.5, MAX, true)).toBe(false);
    expect(OrbitView3D.shouldZoomOut(MAX * 0.9, MAX, true)).toBe(false);
    expect(OrbitView3D.shouldZoomOut(20, MAX, true)).toBe(false);
  });
});
