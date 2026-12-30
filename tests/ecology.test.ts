import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import { expandLandingTile } from '../src/local/localMap';
import {
  applyLocalEcology, computeEcologyAt, ensureLocalEcology, ecologyTierDe,
  type EcologyFields,
} from '../src/local/ecology';
import { generateWorld } from '../src/worldgen/generator';
import { POCKET_REGION } from '../src/worldgen/params';
import {
  newGame, enterPlanet, landAt, serializeGame, deserializeGame,
  type GameState,
} from '../src/save/savegame';
import type { Biome } from '../src/worldgen/biomes';

function syntheticMap(
  biome: Biome,
  overrides: Partial<LocalTile> = {},
  size = 5,
): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      tiles.push({
        x, y, elevation: 180, rainfall: 55, temperature: 55, drainage: 50,
        volcanism: 10, savagery: 10, biome, water: 'NONE',
        rockName: 'Granit', flux: false, aquifer: false, oreRichness: 10,
        ...overrides,
      });
    }
  }
  return {
    width: size, height: size, parentTileIndex: 7,
    parentTileX: 1, parentTileY: 1, parentBiome: biome, tiles,
  };
}

describe('Lokale Ökologie (Phase 7)', () => {
  it('expandLandingTile befüllt alle Zellen deterministisch im Bereich 0..100', () => {
    const world = generateWorld(POCKET_REGION, 'eco-seed');
    const idx = world.biomes.findIndex((b) => b !== 'OCEAN' && b !== 'LAVA');
    expect(idx).toBeGreaterThanOrEqual(0);
    const a = expandLandingTile(world, idx, 24);
    const b = expandLandingTile(world, idx, 24);
    for (let i = 0; i < a.tiles.length; i++) {
      const ta = a.tiles[i], tb = b.tiles[i];
      expect(ta.fertility).toBeDefined();
      expect(ta.moisture).toBeDefined();
      expect(ta.forestDensity).toBeDefined();
      expect(Number.isInteger(ta.fertility)).toBe(true);
      expect(Number.isInteger(ta.moisture)).toBe(true);
      expect(Number.isInteger(ta.forestDensity)).toBe(true);
      expect(ta.fertility!).toBeGreaterThanOrEqual(0);
      expect(ta.fertility!).toBeLessThanOrEqual(100);
      expect(ta.moisture!).toBeGreaterThanOrEqual(0);
      expect(ta.moisture!).toBeLessThanOrEqual(100);
      expect(ta.forestDensity!).toBeGreaterThanOrEqual(0);
      expect(ta.forestDensity!).toBeLessThanOrEqual(100);
      expect([ta.fertility, ta.moisture, ta.forestDensity])
        .toEqual([tb.fertility, tb.moisture, tb.forestDensity]);
    }
  });

  it('Weltfelder rainfall/drainage bleiben unverändert (keine Rückwirkung auf DF-Felder)', () => {
    const world = generateWorld(POCKET_REGION, 'eco-seed');
    const idx = world.biomes.findIndex((b) => b !== 'OCEAN');
    const rainBefore = Array.from(world.fields.rainfall);
    const drainBefore = Array.from(world.fields.drainage);
    expandLandingTile(world, idx, 16);
    expect(Array.from(world.fields.rainfall)).toEqual(rainBefore);
    expect(Array.from(world.fields.drainage)).toEqual(drainBefore);
  });

  it('Wasserzellen: Feuchtigkeit 100, Fruchtbarkeit/Wald 0', () => {
    const local = syntheticMap('OCEAN', { water: 'OCEAN' });
    applyLocalEcology(local);
    for (const t of local.tiles) {
      expect(t.moisture).toBe(100);
      expect(t.fertility).toBe(0);
      expect(t.forestDensity).toBe(0);
    }
    const river = syntheticMap('FOREST', { water: 'RIVER' });
    applyLocalEcology(river);
    for (const t of river.tiles) {
      expect(t.moisture).toBe(100);
      expect(t.fertility).toBe(0);
      expect(t.forestDensity).toBe(0);
    }
  });

  it('Biomordnung: Wald hat mehr Waldbedeckung als Grasland, Wüste am wenigsten; Grasland fruchtbarer als Wüste', () => {
    const forest = syntheticMap('FOREST');
    const grass = syntheticMap('GRASSLAND');
    const desert = syntheticMap('DESERT');
    applyLocalEcology(forest); applyLocalEcology(grass); applyLocalEcology(desert);
    const mean = (m: LocalMap, key: keyof EcologyFields): number =>
      m.tiles.reduce((s, t) => s + (t[key] as number), 0) / m.tiles.length;
    expect(mean(forest, 'forestDensity')).toBeGreaterThan(mean(grass, 'forestDensity'));
    expect(mean(grass, 'forestDensity')).toBeGreaterThan(mean(desert, 'forestDensity'));
    expect(mean(grass, 'fertility')).toBeGreaterThan(mean(desert, 'fertility'));

    const dry = syntheticMap('GRASSLAND', { rainfall: 5 });
    const wet = syntheticMap('GRASSLAND', { rainfall: 90 });
    const d = computeEcologyAt(dry, 2, 2);
    const w = computeEcologyAt(wet, 2, 2);
    expect(w.moisture).toBeGreaterThan(d.moisture);
    expect(w.fertility).toBeGreaterThan(d.fertility);
  });

  it('Wasserzugang erhöht Feuchtigkeit und Fruchtbarkeit gegenüber trockenem Umfeld', () => {
    const dry = syntheticMap('GRASSLAND');
    const wet = syntheticMap('GRASSLAND');
    // Flusszelle als Nachbar von (2,2) platzieren.
    wet.tiles[2 * 5 + 1].water = 'RIVER';
    applyLocalEcology(dry); applyLocalEcology(wet);
    // Testzelle (2,2) direkt neben dem Fluss; gleicher Hash-Salt → Jitter identisch.
    const d = dry.tiles[2 * 5 + 2];
    const w = wet.tiles[2 * 5 + 2];
    expect(w.moisture!).toBeGreaterThan(d.moisture!);
    expect(w.fertility!).toBeGreaterThan(d.fertility!);
  });

  it('Luv/Lee-Effekt: höheres Tile gegenüber NW-Luv erhält mehr Feuchte als Regenschatten-Lage', () => {
    const windward = syntheticMap('GRASSLAND');
    // Ziel (2,2) hoch, Luv (0,0) niedrig → Hebung.
    windward.tiles[2 * 5 + 2] = { ...windward.tiles[2 * 5 + 2], elevation: 320 };
    windward.tiles[0].elevation = 80;
    const lee = syntheticMap('GRASSLAND');
    // Ziel (2,2) niedrig, Luv (0,0) hoch → Regenschatten.
    lee.tiles[2 * 5 + 2] = { ...lee.tiles[2 * 5 + 2], elevation: 80 };
    lee.tiles[0].elevation = 320;
    const w = computeEcologyAt(windward, 2, 2);
    const l = computeEcologyAt(lee, 2, 2);
    expect(w.moisture).toBeGreaterThan(l.moisture);
  });

  it('Alt-Save-Fallback: fehlende Felder werden deterministisch ergänzt, vorhandene bleiben erhalten', () => {
    const local = syntheticMap('FOREST');
    applyLocalEcology(local);
    const expected = local.tiles.map((t) => [t.fertility, t.moisture, t.forestDensity]);
    // Felder entfernen (Altstand).
    for (const t of local.tiles) {
      delete t.fertility; delete t.moisture; delete t.forestDensity;
    }
    expect(ensureLocalEcology(local)).toBe(true);
    expect(local.tiles.map((t) => [t.fertility, t.moisture, t.forestDensity])).toEqual(expected);
    expect(ensureLocalEcology(local)).toBe(false);

    // Vorhandene Werte werden nicht überschrieben.
    local.tiles[0].fertility = 42;
    delete local.tiles[1].moisture;
    expect(ensureLocalEcology(local)).toBe(true);
    expect(local.tiles[0].fertility).toBe(42);
    expect(local.tiles[1].moisture).toBe(expected[1][1]);
  });

  it('deserializeGame ergänzt Ökologie bei Alt-Spielständen (ohne Felder) deterministisch', () => {
    const seed = 'ECO-SAVE';
    const state = newGame(seed);
    const planet = state.system.planets.find((p) => p.landable);
    expect(planet).toBeTruthy();
    enterPlanet(state, planet!.id);
    expect(state.world).toBeTruthy();
    const w = state.world!;
    const tileIndex = w.biomes.findIndex((b) => b !== 'OCEAN' && b !== 'LAVA');
    expect(tileIndex).toBeGreaterThanOrEqual(0);
    const local = landAt(state, tileIndex);
    const expected = local.tiles.map((t) => [t.fertility, t.moisture, t.forestDensity]);
    expect(expected.every(([f, m, wd]) => f !== undefined && m !== undefined && wd !== undefined)).toBe(true);

    // Alt-Save simulieren: Ökologiefelder aus dem JSON entfernen.
    const parsed = JSON.parse(serializeGame(state)) as GameState;
    for (const c of parsed.colonies) {
      for (const t of c.local.tiles) {
        delete t.fertility; delete t.moisture; delete t.forestDensity;
      }
    }
    expect(parsed.colonies[0].local.tiles[0].fertility).toBeUndefined();
    const loaded = deserializeGame(JSON.stringify(parsed));
    const loadedLocal = loaded.colonies[0].local;
    expect(loadedLocal.tiles.map((t) => [t.fertility, t.moisture, t.forestDensity])).toEqual(expected);
    expect(loaded.local!.tiles[0].fertility).toBe(expected[0][0]);
  });

  it('Ökologie-Tier-Labels', () => {
    expect(ecologyTierDe(undefined)).toBe('—');
    expect(ecologyTierDe(5)).toBe('karg');
    expect(ecologyTierDe(25)).toBe('gering');
    expect(ecologyTierDe(45)).toBe('mittel');
    expect(ecologyTierDe(65)).toBe('hoch');
    expect(ecologyTierDe(90)).toBe('sehr hoch');
  });
});
