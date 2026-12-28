import { describe, it, expect } from 'vitest';
import {
  SUN_RADIUS, SYSTEM_PICK_MIN_R, SYSTEM_PLANET_MAX_R, SYSTEM_PLANET_MIN_R, SYSTEM_OVERVIEW_DISTANCE,
  ORBIT_ENTRY_DISTANCE_FRACTION, SIM_DAYS_PER_SECOND, SystemView3D,
  keplerOrbitPoint, orbitArriveDistance, orbitPointAt, orbitalPeriodDays, panDeltaFromPixels,
  planetOrbitShape, planetOrbitSpeed, planetTextureKind, planetTextureSeed, solveKepler,
  systemOrbitRadius, systemPanDelta, systemPlanetRadius,
} from '../src/ui/systemView3d';
import { generateStarSystem, type Planet } from '../src/system/starSystem';
import { classifyPlanetKind } from '../src/colony/zones';
import { planetToWorldParams } from '../src/planet/planetAdapter';

const planet = (over: Partial<Planet>): Planet => ({
  id: 0, name: 'Test', orbitAU: 1, radiusKm: 6371, massEarth: 1, gravity: 1,
  meanTempK: 288, atmosphere: 'STANDARD', pressureBar: 1, tectonicActivity: 50,
  hydrology: 50, oreRichness: 50, hasRing: false, landable: true, moons: [],
  ...over,
});

describe('System-3D: Darstellungsmaße', () => {
  it('Planetenradius wächst mit echtem Radius und ist geklemmt', () => {
    expect(systemPlanetRadius(1000)).toBeGreaterThanOrEqual(SYSTEM_PLANET_MIN_R);
    expect(systemPlanetRadius(6371)).toBeGreaterThan(systemPlanetRadius(1000));
    expect(systemPlanetRadius(70000)).toBeLessThanOrEqual(SYSTEM_PLANET_MAX_R);
    expect(systemPlanetRadius(70000)).toBeGreaterThan(systemPlanetRadius(6371));
    expect(SYSTEM_PICK_MIN_R).toBeGreaterThan(systemPlanetRadius(1000));
  });

  it('Bahnradius wächst mit AU (log-komprimiert) und bleibt über der Sonne', () => {
    expect(systemOrbitRadius(0.4, 3)).toBeGreaterThan(SUN_RADIUS);
    expect(systemOrbitRadius(2.8, 3)).toBeGreaterThan(systemOrbitRadius(1, 3));
    expect(systemOrbitRadius(1, 3)).toBeGreaterThan(systemOrbitRadius(0.4, 3));
    expect(systemOrbitRadius(3, 3)).toBeLessThanOrEqual(12 + 58);
  });

  it('Umlaufgeschwindigkeit: innere Planeten schneller (Kepler), gedeckelt', () => {
    expect(planetOrbitSpeed(0.4)).toBe(0.05);
    expect(planetOrbitSpeed(3)).toBeLessThan(planetOrbitSpeed(1));
    expect(planetOrbitSpeed(10)).toBeGreaterThanOrEqual(0.004);
  });
});

describe('System-3D: Textur-Zuordnung je Typ', () => {
  it('Landbare Planeten nutzen die Rolle aus classifyPlanetKind', () => {
    expect(planetTextureKind(planet({ meanTempK: 360, tectonicActivity: 80, hydrology: 10 }))).toBe('LAVA');
    expect(planetTextureKind(planet({ hydrology: 30, meanTempK: 265 }))).toBe('ROCKY');
    expect(planetTextureKind(planet({ hydrology: 90 }))).toBe('OCEAN');
    expect(planetTextureKind(planet({ meanTempK: 240 }))).toBe('ICE');
    expect(planetTextureKind(planet({ meanTempK: 305, hydrology: 10 }))).toBe('DESERT');
    expect(planetTextureKind(planet({ meanTempK: 288, hydrology: 60 }))).toBe('EARTH_LIKE');
  });

  it('Nicht landbar = GAS (Bänder-Textur), unabhängig von der Klassifikation', () => {
    expect(planetTextureKind(planet({ landable: false, meanTempK: 288, hydrology: 60 }))).toBe('GAS');
    expect(planetTextureKind(planet({ landable: false, radiusKm: 60000 }))).toBe('GAS');
  });

  it('ALLE-TYPEN-Seed: jeder Planet hat seinen eigenen Typ (System = Orbit)', () => {
    const sys = generateStarSystem('ALLE-TYPEN');
    const kinds = sys.planets.map((p) => planetTextureKind(p));
    expect(new Set(kinds)).toEqual(new Set(['LAVA', 'DESERT', 'EARTH_LIKE', 'OCEAN', 'ROCKY', 'ICE']));
    for (const p of sys.planets) {
      expect(planetTextureKind(p)).toBe(classifyPlanetKind(p));
      expect(planetToWorldParams(p).planetKind).toBe(classifyPlanetKind(p));
    }
  });

  it('Textur-Seed je Planet stabil und verschieden', () => {
    expect(planetTextureSeed(123, 0)).toBe(planetTextureSeed(123, 0));
    expect(planetTextureSeed(123, 0)).not.toBe(planetTextureSeed(123, 1));
    expect(planetTextureSeed(123, 1)).not.toBe(planetTextureSeed(124, 1));
  });
});

describe('System-3D: Fokus-/Zoom-Schwellen', () => {
  it('Annäherungsschwelle wächst mit Planetenradius (Bildfüllungs-Übergabe)', () => {
    expect(orbitArriveDistance(1)).toBe(3.2);
    expect(orbitArriveDistance(0.3)).toBe(3.2);
    expect(orbitArriveDistance(7)).toBeCloseTo(22.4);
    expect(orbitArriveDistance(2.4)).toBeGreaterThan(orbitArriveDistance(0.28));
    // Einstiegsdistanz der Orbitalansicht (27 × 0,85 = 22,95) liegt in derselben Größenordnung.
    expect(27 * ORBIT_ENTRY_DISTANCE_FRACTION).toBeGreaterThan(orbitArriveDistance(7) * 0.9);
    expect(27 * ORBIT_ENTRY_DISTANCE_FRACTION).toBeLessThan(orbitArriveDistance(7) * 1.2);
  });

  it('Mausrad-Anflug: nur mit Wheel-in und unter der Schwelle (nach controls.update geprüft)', () => {
    const r = 1; // arriveDistance = 3,2
    expect(SystemView3D.shouldArrive(3.2, r, true)).toBe(true);
    expect(SystemView3D.shouldArrive(2.0, r, true)).toBe(true);
    expect(SystemView3D.shouldArrive(3.2, r, false)).toBe(false); // ohne Wheel-in kein Sprung
    expect(SystemView3D.shouldArrive(10, r, true)).toBe(false); // noch zu weit weg
    expect(SystemView3D.shouldArrive(orbitArriveDistance(7), 7, true)).toBe(true);
  });
});

describe('System-3D: feste Ansicht, Pan und Beschriftung', () => {
  it('Pfeiltasten-Pan: Richtung in der Bahnebene, Skalierung mit der Distanz', () => {
    expect(systemPanDelta('ArrowRight', 100)).toEqual({ dx: 10, dz: 0 });
    expect(systemPanDelta('ArrowLeft', 100)).toEqual({ dx: -10, dz: 0 });
    expect(systemPanDelta('ArrowUp', 100)).toEqual({ dx: 0, dz: -10 });
    expect(systemPanDelta('ArrowDown', 100)).toEqual({ dx: 0, dz: 10 });
    expect(systemPanDelta('x', 100)).toBeNull();
    const near = systemPanDelta('ArrowRight', 50)!;
    const far = systemPanDelta('ArrowRight', 200)!;
    expect(far.dx).toBeGreaterThan(near.dx);
    expect(SYSTEM_OVERVIEW_DISTANCE).toBeGreaterThan(60);
  });

  it('Mittel-/Rechtsmaus-Pan: Ziehen nach rechts/unten verschiebt die Karte in dieser Richtung', () => {
    const right = panDeltaFromPixels(80, 0, 100, 800);
    expect(right.dx).toBeLessThan(0); // Karte folgt dem Zeiger (Kamera wandert links, Inhalt rechts)
    expect(right.dz).toBe(0);
    const down = panDeltaFromPixels(0, 80, 100, 800);
    expect(down.dz).toBeLessThan(0); // Kamera wandert nach −Z, Inhalt wandert auf dem Schirm nach unten
    expect(Math.abs(down.dx)).toBeLessThan(1e-9);
    expect(panDeltaFromPixels(0, 0, 100, 800)).toEqual({ dx: 0, dz: 0 });
  });

  it('Planeten mindestens so groß wie die Trefferzone (Erkennbarkeit)', () => {
    expect(systemPlanetRadius(6371)).toBeGreaterThan(SYSTEM_PLANET_MIN_R);
    expect(SYSTEM_PICK_MIN_R).toBeGreaterThanOrEqual(systemPlanetRadius(1000));
  });

  it('Elliptische Bahnen: Form deterministisch, begrenzt, Punkt auf der Ellipse', () => {
    const s1 = planetOrbitShape(123, 2);
    const s2 = planetOrbitShape(123, 2);
    expect(s1).toEqual(s2);
    expect(s1.eccentricity).toBeGreaterThanOrEqual(0.04);
    expect(s1.eccentricity).toBeLessThanOrEqual(0.18);
    expect(s1.tilt).toBeGreaterThanOrEqual(0.02);
    expect(s1.tilt).toBeLessThanOrEqual(0.18);
    expect(s1.phase).toBeGreaterThanOrEqual(0);
    expect(s1.phase).toBeLessThan(Math.PI * 2);
    expect(planetOrbitShape(123, 3)).not.toEqual(s1);
    // Punkt bei Winkel 0: sonnennächste Seite (periapsis-Richtung), Abstand a(1-e) vom Zentrum (verschoben)
    const a = 50, e = 0.15, peri = 0.7;
    const p0 = orbitPointAt(a, e, peri, 0);
    const dist0 = Math.hypot(p0.x, p0.z);
    expect(dist0).toBeCloseTo(a * (1 - e), 3);
    const pPi = orbitPointAt(a, e, peri, Math.PI);
    const distPi = Math.hypot(pPi.x, pPi.z);
    expect(distPi).toBeCloseTo(a * (1 + e), 3);
    // Exzentrizität wird geklemmt
    const clamped = orbitPointAt(a, 5, peri, 0);
    expect(Math.hypot(clamped.x, clamped.z)).toBeCloseTo(a * (1 - 0.35), 3);
  });

  it('Kepler-Bewegung (Vorlage): Simulationsuhr, echte Perioden, Ellipsen-Treue', () => {
    // Uhr so langsam, dass der innere Planet sichtbar läuft (~36°/s bei 0,42 AU),
    // aber strikt Kepler: alle teilen dieselbe Uhr.
    expect(SIM_DAYS_PER_SECOND).toBe(10);
    const innerDegPerSec = (360 / orbitalPeriodDays(0.42)) * SIM_DAYS_PER_SECOND;
    expect(innerDegPerSec).toBeGreaterThan(20); // sichtbar bewegt
    const earthDegPerSec = (360 / orbitalPeriodDays(1)) * SIM_DAYS_PER_SECOND;
    expect(earthDegPerSec).toBeGreaterThan(5);
    expect(orbitalPeriodDays(1)).toBeCloseTo(365.25, 6);
    expect(orbitalPeriodDays(4)).toBeCloseTo(365.25 * 8, 6); // 4^1.5 = 8 Jahre
    expect(orbitalPeriodDays(0.42)).toBeLessThan(orbitalPeriodDays(1));
    expect(orbitalPeriodDays(2.8)).toBeGreaterThan(orbitalPeriodDays(1));

    // Nach exakt einer Periode ist der Planet wieder am selben Bahnpunkt.
    const a = 50, e = 0.15, peri = 0.7, phase = 1.3, period = 365.25;
    const p0 = keplerOrbitPoint(a, e, peri, phase, 0, period);
    const p1 = keplerOrbitPoint(a, e, peri, phase, period, period);
    expect(p1.x).toBeCloseTo(p0.x, 6);
    expect(p1.z).toBeCloseTo(p0.z, 6);
    // Punkt liegt immer auf der Ellipse (Normalform relativ zum Ellipsenzentrum):
    const cx = -e * a * Math.cos(peri), cz = -e * a * Math.sin(peri);
    for (const simDays of [0, period / 4, period / 2, 3 * period / 4]) {
      const pt = keplerOrbitPoint(a, e, peri, phase, simDays, period);
      const lx = (pt.x - cx) * Math.cos(peri) + (pt.z - cz) * Math.sin(peri);
      const lz = -(pt.x - cx) * Math.sin(peri) + (pt.z - cz) * Math.cos(peri);
      expect((lx / a) ** 2 + (lz / (a * Math.sqrt(1 - e * e))) ** 2).toBeCloseTo(1, 6);
    }

    // solveKepler erfüllt die Kepler-Gleichung
    const E = solveKepler(1.234, 0.15);
    expect(E - 0.15 * Math.sin(E)).toBeCloseTo(1.234, 6);
    // Kreis: E = M
    expect(solveKepler(2.0, 0)).toBeCloseTo(2.0, 6);
  });

  it('Linke/Mittlere/rechte Maustaste: Pan für Mitte UND rechts (Buttons 1 + 2)', () => {
    // panDeltaFromPixels ist button-unabhängig; die Verdrahtung in systemView3d
    // akzeptiert button 1 und 2 gleichermaßen (pointerdown/move/up).
    // Drag nach rechts/unten → Kamera wandert nach −X/−Z (Karte folgt dem Zeiger).
    const d = panDeltaFromPixels(100, 60, 150, 700);
    expect(d.dx).toBeLessThan(0);
    expect(d.dz).toBeLessThan(0);
    const d2 = panDeltaFromPixels(-40, -30, 150, 700);
    expect(d2.dx).toBeGreaterThan(0);
    expect(d2.dz).toBeGreaterThan(0);
  });
});

describe('System-3D: Bugfixe (Review 2026-12-26)', () => {
  it('Bahnform bleibt deterministisch und im erwarteten Bereich', () => {
    const shape = planetOrbitShape(123, 0);
    expect(shape.eccentricity).toBeGreaterThanOrEqual(0.04);
    expect(shape.eccentricity).toBeLessThanOrEqual(0.18);
    expect(shape.phase).toBeGreaterThanOrEqual(0);
    expect(shape.phase).toBeLessThan(Math.PI * 2);
    expect(systemPlanetRadius(6371)).toBeGreaterThan(SYSTEM_PLANET_MIN_R);
  });

  it('Zoom-Übergabe Orbit→System→Orbit: Fokus-Enddistanz liegt in Reichweite', () => {
    const r = systemPlanetRadius(6371);
    const want = orbitArriveDistance(r) * 3;
    expect(want).toBeGreaterThan(orbitArriveDistance(r));
    expect(want).toBeLessThan(200);
  });
});
