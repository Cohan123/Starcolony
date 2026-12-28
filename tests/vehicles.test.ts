import { describe, it, expect } from 'vitest';
import { advanceVehicleClock, vehiclePose, shuttlePose, type VehicleTrip } from '../src/ui/vehicles';
import type { PlanetRoute } from '../src/planet/planetNetwork';

describe('Fahrzeug-Uhr (Pause hält Fahrzeuge an)', () => {
  it('Stufe 0 (Pause): Uhr steht — keine Bewegung über beliebig lange reale Zeit', () => {
    expect(advanceVehicleClock(10, 5, 0)).toBe(10);
    expect(advanceVehicleClock(10, 3600, 0)).toBe(10);
  });

  it('Stufen 1..3 skalieren die Anzeigezeit wie die Spielgeschwindigkeit', () => {
    expect(advanceVehicleClock(10, 2, 1)).toBe(12);
    expect(advanceVehicleClock(10, 2, 2)).toBe(14);
    expect(advanceVehicleClock(10, 2, 3)).toBe(16);
  });

  it('Negative/NaN-Dt wird ignoriert, Stufe wird geklemmt', () => {
    expect(advanceVehicleClock(10, -3, 2)).toBe(10);
    expect(advanceVehicleClock(10, Number.NaN, 2)).toBe(10);
    expect(advanceVehicleClock(10, 1, 99)).toBe(13);
    expect(advanceVehicleClock(10, 1, -5)).toBe(10);
  });

  it('Pose bei stehender Uhr identisch (kein Vorrücken)', () => {
    const trip: VehicleTrip = {
      fromId: 1, toId: 2, kind: 'ore',
      path: [{ x: 0.5, y: 0.5 }, { x: 5.5, y: 0.5 }],
      totalLength: 5, periodSec: 4, offset: 0.1,
    };
    const t = advanceVehicleClock(3.3, 60, 0);
    expect(vehiclePose(trip, t)).toEqual(vehiclePose(trip, 3.3));
    expect(vehiclePose(trip, 3.3 + 2)).not.toEqual(vehiclePose(trip, 3.3));
    const route: PlanetRoute = {
      a: 0, b: 1, points: [{ x: 0, y: 0 }, { x: 10, y: 4 }],
    } as unknown as PlanetRoute;
    expect(shuttlePose(route, t, 7)).toEqual(shuttlePose(route, 3.3, 7));
  });
});
