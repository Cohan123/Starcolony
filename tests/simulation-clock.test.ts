import { describe, it, expect } from 'vitest';
import {
  CLOCK_STEP_MS, SIM_STEP_DAYS, SEASON_LABELS_DE,
  newSimulationTime, normalizeSimulationTime, clockWholeDay, clockDayFraction,
  advanceClock, advanceToNextDay,
  planetRotationPeriodDays, planetAxialTiltRad, planetRotationAngle,
  planetOrbitalPeriodDays, planetSeasonState, planetLocalState,
  latitudeFromWorldTile, longitudeFromWorldTile, formatLocalHour,
} from '../src/time/simulationClock';
import { newGame, enterPlanet, landAt, serializeGame, deserializeGame } from '../src/save/savegame';

describe('Globale Simulationsuhr (Phase 1)', () => {
  it('feste Schrittweite: ×1 = 1 Tag/s bei 20 Schritten/s, Pause hält an', () => {
    expect(CLOCK_STEP_MS).toBe(50);
    expect(SIM_STEP_DAYS).toBe(0.05);
    const paused = advanceClock(newSimulationTime(5), 0, 20);
    expect(paused.time.days).toBe(5);
    expect(paused.elapsedDays).toBe(0);
    expect(paused.dayBoundaries).toEqual([]);

    const oneDay = advanceClock(newSimulationTime(0), 1, 20);
    expect(oneDay.time.days).toBe(1);
    expect(oneDay.elapsedDays).toBe(1);
    expect(oneDay.dayBoundaries).toEqual([1]);

    const three = advanceClock(newSimulationTime(0), 3, 20);
    expect(three.time.days).toBe(3);
    expect(three.dayBoundaries).toEqual([1, 2, 3]);
  });

  it('Tagesgrenzen werden deterministisch und ohne Doppel-Tick überschritten', () => {
    let time = newSimulationTime(0);
    const boundaries: number[] = [];
    for (let i = 0; i < 80; i++) {
      const r = advanceClock(time, 1, 1);
      time = r.time;
      boundaries.push(...r.dayBoundaries);
    }
    expect(time.days).toBe(4);
    expect(boundaries).toEqual([1, 2, 3, 4]);
    expect(clockWholeDay(3.999)).toBe(3);
    expect(clockWholeDay(4)).toBe(4);
    expect(clockDayFraction(2.25)).toBeCloseTo(0.25, 9);
  });

  it('Nächster Tag springt auf die nächste ganze Tagesgrenze', () => {
    expect(advanceToNextDay(newSimulationTime(10.25))).toEqual({ time: { days: 11 }, day: 11 });
    expect(advanceToNextDay(newSimulationTime(10))).toEqual({ time: { days: 11 }, day: 11 });
  });

  it('Normalisierung: fehlendes/kaputtes simTime nutzt Fallback (Alt-Save-Migration)', () => {
    expect(normalizeSimulationTime(undefined, 42)).toEqual({ days: 42 });
    expect(normalizeSimulationTime({ days: -3 }, 12)).toEqual({ days: 12 });
    expect(normalizeSimulationTime({ days: 7.5 }, 0)).toEqual({ days: 7.5 });
  });

  it('Taktfolge (50 ms) ist deterministisch: 40 Schritte ×1 = 2 Tage, Grenzen genau [1,2]', () => {
    const run = () => {
      let time = newSimulationTime(0);
      const bounds: number[] = [];
      for (let step = 0; step < 40; step++) {
        const r = advanceClock(time, 1, 1);
        time = r.time;
        bounds.push(...r.dayBoundaries);
      }
      return { time, bounds };
    };
    const a = run();
    const b = run();
    expect(a).toEqual(b);
    expect(a.time.days).toBe(2);
    expect(a.bounds).toEqual([1, 2]);
    // ×3 über 20 Schritte: 3 Tage in 1 Sekunde.
    let t = newSimulationTime(0);
    const fast: number[] = [];
    for (let i = 0; i < 20; i++) { const r = advanceClock(t, 3, 1); t = r.time; fast.push(...r.dayBoundaries); }
    expect(t.days).toBe(3);
    expect(fast).toEqual([1, 2, 3]);
  });
});

describe('Tag/Nacht & Jahreszeiten aus Rotation und Orbit', () => {
  const seed = 12345;
  const planetId = 2;
  const orbitAU = 1;

  it('Rotation und Achsneigung sind deterministisch und im sinnvollen Bereich', () => {
    const rot = planetRotationPeriodDays(seed, planetId);
    expect(rot).toBeGreaterThanOrEqual(6);
    expect(rot).toBeLessThanOrEqual(16);
    expect(planetRotationPeriodDays(seed, planetId)).toBe(rot);
    expect(planetRotationPeriodDays(seed, planetId + 1)).not.toBe(rot);
    const tilt = planetAxialTiltRad(seed, planetId);
    expect(tilt).toBeGreaterThanOrEqual(0.08);
    expect(tilt).toBeLessThanOrEqual(0.55);
    expect(planetRotationAngle(seed, planetId, rot)).toBeCloseTo(0, 9);
    expect(planetRotationAngle(seed, planetId, rot / 2)).toBeCloseTo(Math.PI, 9);
  });

  it('Jahreszeiten folgen der Kepler-Umlaufperiode und wiederholen sich jährlich', () => {
    const year = planetOrbitalPeriodDays(1);
    expect(year).toBeCloseTo(365.25, 6);
    expect(planetOrbitalPeriodDays(4)).toBeCloseTo(365.25 * 8, 6);
    const tilt = planetAxialTiltRad(seed, planetId);
    const at = (frac: number) => planetSeasonState(frac * year, 1, tilt);
    expect(at(0).season).toBe('SPRING');
    expect(at(0.25).season).toBe('SUMMER');
    expect(at(0.5).season).toBe('AUTUMN');
    expect(at(0.75).season).toBe('WINTER');
    expect(at(1.25).season).toBe('SUMMER');
    expect(at(1.25).year).toBe(1);
    // Sommer > Winter in der Nordhalbkugel-Ainstrahlung.
    expect(at(0.25).seasonalFactor).toBeGreaterThan(at(0.75).seasonalFactor);
    expect(SEASON_LABELS_DE.SPRING).toBe('Frühling');
    // Stärkere Achsneigung → stärkerer Jahreszeiten-Effekt.
    const low = planetSeasonState(0.25 * year, 1, 0.05);
    const high = planetSeasonState(0.25 * year, 1, 0.5);
    expect(high.seasonalFactor).toBeGreaterThan(low.seasonalFactor);
  });

  it('Lokalzeit und Tageslicht: Mittag hell, Mitternacht dunkel, Rotation periodisch', () => {
    const rot = planetRotationPeriodDays(seed, planetId);
    const noon = planetLocalState({
      seed, planetId, orbitAU, simDays: rot * 0.5, longitudeFraction: 0, latitudeRad: 0,
    });
    expect(noon.localHour).toBeCloseTo(12, 6);
    expect(noon.isDay).toBe(true);
    // Am Mittag nahezu volle Einstrahlung (Achsneigung drückt minimal).
    expect(noon.daylight).toBeGreaterThan(0.99);
    expect(noon.daylight).toBeLessThanOrEqual(1);

    const midnight = planetLocalState({
      seed, planetId, orbitAU, simDays: 0, longitudeFraction: 0, latitudeRad: 0,
    });
    expect(midnight.localHour).toBeCloseTo(0, 6);
    expect(midnight.isDay).toBe(false);
    expect(midnight.daylight).toBe(0);

    // Nach einer vollen Rotationsperiode herrscht dieselbe Lokalzeit.
    const nextCycle = planetLocalState({
      seed, planetId, orbitAU, simDays: rot, longitudeFraction: 0, latitudeRad: 0,
    });
    expect(nextCycle.localHour).toBeCloseTo(midnight.localHour, 6);
    expect(nextCycle.daylight).toBeCloseTo(midnight.daylight, 6);

    // Östlicherer Längengrad hat später/andere Lokalzeit.
    const shifted = planetLocalState({
      seed, planetId, orbitAU, simDays: rot * 0.5, longitudeFraction: 0.25, latitudeRad: 0,
    });
    expect(shifted.localHour).toBeCloseTo(18, 6);
  });

  it('Breitengrad beeinflusst die Tageslänge im Sommer (Achsneigung)', () => {
    const rot = planetRotationPeriodDays(seed, planetId);
    const summer = planetOrbitalPeriodDays(orbitAU) * 0.25;
    // Auf 60° Nord ist es am Sommer-Sonnenwenden-Mitternacht eher hell als am Äquator.
    const northMidnight = planetLocalState({
      seed, planetId, orbitAU, simDays: summer, longitudeFraction: 0, latitudeRad: (60 * Math.PI) / 180,
    });
    const equatorMidnight = planetLocalState({
      seed, planetId, orbitAU, simDays: summer, longitudeFraction: 0, latitudeRad: 0,
    });
    expect(northMidnight.solarAltitude).toBeGreaterThan(equatorMidnight.solarAltitude);
    expect(rot).toBeGreaterThan(0);
  });

  it('Weltkarten-Helfer und Uhrformatierung sind deterministisch', () => {
    expect(latitudeFromWorldTile(0, 100)).toBeGreaterThan(0);
    expect(latitudeFromWorldTile(99, 100)).toBeLessThan(0);
    expect(longitudeFromWorldTile(0, 100)).toBeCloseTo(0.005, 6);
    expect(formatLocalHour(8.5)).toBe('08:30');
    expect(formatLocalHour(23.999)).toBe('23:59');
    expect(formatLocalHour(24.5)).toBe('00:30');
  });
});

describe('Globale Zeit im Spielstand (Save/Migration)', () => {
  it('newGame startet bei Tag 0, Save/Load erhält auch gebrochene Tage', () => {
    const state = newGame('clock-save-seed');
    expect(state.simTime).toEqual({ days: 0 });
    state.simTime = { days: 12.5 };
    const loaded = deserializeGame(serializeGame(state));
    expect(loaded.simTime).toEqual({ days: 12.5 });
  });

  it('Alt-Save ohne simTime übernimmt den höchsten Kolonien-Tick', () => {
    const state = newGame('clock-legacy-seed');
    const planet = state.system.planets.find((p) => p.landable)!;
    const world = enterPlanet(state, planet.id);
    const tile = world.biomes.findIndex((b) => b !== 'OCEAN' && b !== 'GLACIER');
    landAt(state, tile);
    state.colonies[0].colony.tick = 37;
    const raw = JSON.parse(serializeGame(state)) as Record<string, unknown>;
    delete raw.simTime;
    const loaded = deserializeGame(JSON.stringify(raw));
    expect(loaded.simTime).toEqual({ days: 37 });
  });

  it('Alt-Save mit mehreren Kolonien nutzt den höchsten Tick (nicht den aktiven)', () => {
    const state = newGame('clock-legacy-multi');
    const planet = state.system.planets.find((p) => p.landable)!;
    const world = enterPlanet(state, planet.id);
    const tiles = world.biomes
      .map((b, i) => (b !== 'OCEAN' && b !== 'GLACIER' ? i : -1))
      .filter((i) => i >= 0);
    landAt(state, tiles[0]);
    landAt(state, tiles[Math.min(10, tiles.length - 1)]);
    state.colonies[0].colony.tick = 9;
    state.colonies[1].colony.tick = 24;
    state.activeColonyIndex = 0;
    const raw = JSON.parse(serializeGame(state)) as Record<string, unknown>;
    delete raw.simTime;
    const loaded = deserializeGame(JSON.stringify(raw));
    expect(loaded.simTime).toEqual({ days: 24 });
  });
});
