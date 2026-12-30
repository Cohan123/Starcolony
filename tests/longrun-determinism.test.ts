import { describe, it, expect } from 'vitest';
import { generateWorld } from '../src/worldgen/generator';
import { POCKET_REGION } from '../src/worldgen/params';
import { expandLandingTile, type LocalMap } from '../src/local/localMap';
import { newColony, tickColony, type ColonyState } from '../src/colony/simulation';
import { newGame, enterPlanet, landAt, serializeGame, deserializeGame } from '../src/save/savegame';

function cloneColony(c: ColonyState): ColonyState {
  return JSON.parse(JSON.stringify(c)) as ColonyState;
}

function runDays(c: ColonyState, local: LocalMap, days: number): void {
  for (let i = 0; i < days; i++) tickColony(c, local);
}

describe('Langzeit- & Determinismus-Basis (Phase 0)', () => {
  it('100 Tage auf einer festen Welt laufen ohne Startzustand zweimal identisch', () => {
    const world = generateWorld(POCKET_REGION, 'longrun-seed');
    const idx = world.biomes.findIndex((b) => b !== 'OCEAN' && b !== 'GLACIER');
    const local = expandLandingTile(world, idx, 12);
    const a = newColony();
    const b = newColony();
    runDays(a, local, 100);
    runDays(b, local, 100);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.tick).toBe(100);
  });

  it('Save/Load in der Mitte des Laufs führt zum identischen Endzustand wie ohne Speichern', () => {
    const world = generateWorld(POCKET_REGION, 'longrun-save-seed');
    const idx = world.biomes.findIndex((b) => b !== 'OCEAN' && b !== 'GLACIER');
    const local = expandLandingTile(world, idx, 12);
    const direct = newColony();
    runDays(direct, local, 45);
    const snapshot = cloneColony(direct);
    runDays(direct, local, 55);

    const split = newColony();
    runDays(split, local, 45);
    const loaded = JSON.parse(JSON.stringify(snapshot)) as ColonyState;
    runDays(loaded, local, 55);
    expect(JSON.stringify(loaded)).toBe(JSON.stringify(direct));
  });

  it('Spielstand-Roundtrip bleibt über viele Tage stabil (neues Spiel → Welt → Kolonie → 60 Tage)', () => {
    const state = newGame('longrun-game-seed');
    const planet = state.system.planets.find((p) => p.landable)!;
    const world = enterPlanet(state, planet.id);
    const tile = world.biomes.findIndex((b) => b !== 'OCEAN' && b !== 'GLACIER');
    landAt(state, tile);
    const rec = state.colonies[0];
    runDays(rec.colony, rec.local, 30);
    const mid = deserializeGame(serializeGame(state));
    runDays(mid.colonies[0].colony, mid.colonies[0].local, 30);
    runDays(rec.colony, rec.local, 30);
    expect(mid.colonies[0].colony.tick).toBe(rec.colony.tick);
    expect(JSON.stringify(mid.colonies[0].colony)).toBe(JSON.stringify(rec.colony));
    expect(mid.systemSeed).toBe(state.systemSeed);
  });
});
