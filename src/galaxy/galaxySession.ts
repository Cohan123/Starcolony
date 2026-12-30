/**
 * Mehrsystem-Sitzung (Phase 2): wechselt das aktive Sonnensystem, sichert
 * den Zustand des verlassenen Systems (Welt, Kolonien, Sendungen, Orbit)
 * und stellt ihn beim Zurückkehren wieder her. Reisen werden über die
 * globale Simulationszeit abgeschlossen.
 */
import { syncLegacyFields, type GameState, type SystemStateRecord } from '../save/savegame';
import { generateStarSystem } from '../system/starSystem';
import {
  createGalaxy, discoverFromSystem, galaxyNode, normalizeGalaxy,
  resolveGalaxyArrival,
  type Galaxy, type GalaxySystemNode,
} from './galaxy';
import { classifyPlanetKind } from '../colony/zones';
import { hasColonyCenter, storageCapacity, tickColony } from '../colony/simulation';
import { developZones } from '../colony/zones';
import { runTradeDay } from '../planet/planetNetwork';
import { STATION_GOODS_PER_DAY } from '../orbit/orbital';

export function ensureGalaxy(state: GameState): Galaxy {
  if (!state.galaxy || !Array.isArray(state.galaxy.systems) || state.galaxy.systems.length === 0) {
    state.galaxy = normalizeGalaxy(state.galaxy, state.systemSeed);
  }
  if (!state.systemStates) state.systemStates = {};
  return state.galaxy;
}

/** Aktuellen (aktiven) Systemzustand als speicherbaren Datensatz erfassen. */
export function snapshotActiveSystem(state: GameState): SystemStateRecord {
  return {
    system: state.system,
    selectedPlanetId: state.selectedPlanetId,
    worldPlanetId: state.worldPlanetId ?? state.selectedPlanetId ?? null,
    world: state.world,
    colonies: state.colonies,
    shipments: state.shipments ?? [],
    orbitalStructures: state.orbitalStructures ?? {},
    nextOrbitalId: state.nextOrbitalId,
    activeColonyIndex: state.activeColonyIndex,
  };
}

function stashActiveSystem(state: GameState, systemId: number): void {
  const states = (state.systemStates ??= {});
  states[systemId] = snapshotActiveSystem(state);
}

/**
 * Lädt ein System in die aktiven Top-Level-Felder. Vorhandener Zustand
 * (Welt/Kolonien) wird wiederhergestellt; sonst wird das volle Sternsystem
 * lazy aus dem Knoten-Seed erzeugt (leere Welt, keine Kolonien).
 */
function loadSystemRecord(state: GameState, systemId: number): { node: GalaxySystemNode; newlyDiscovered: number[] } | null {
  const galaxy = ensureGalaxy(state);
  const node = galaxyNode(galaxy, systemId);
  if (!node) return null;
  const states = (state.systemStates ??= {});
  const stored = states[systemId];
  if (stored) delete states[systemId];
  const rec: SystemStateRecord = stored ?? {
    system: generateStarSystem(node.seed),
    selectedPlanetId: null,
    worldPlanetId: null,
    world: null,
    colonies: [],
    shipments: [],
    orbitalStructures: {},
    nextOrbitalId: 1,
    activeColonyIndex: null,
  };
  state.systemSeed = node.seed;
  state.system = rec.system;
  state.selectedPlanetId = rec.selectedPlanetId ?? null;
  state.worldPlanetId = rec.worldPlanetId ?? rec.selectedPlanetId ?? null;
  state.world = rec.world ?? null;
  state.colonies = rec.colonies ?? [];
  state.shipments = rec.shipments ?? [];
  state.orbitalStructures = rec.orbitalStructures ?? {};
  state.nextOrbitalId = rec.nextOrbitalId ?? 1;
  state.activeColonyIndex = rec.activeColonyIndex ?? null;
  galaxy.currentSystemId = systemId;
  galaxy.discovery[systemId] = { discovered: true, visited: true };
  const newlyDiscovered = discoverFromSystem(galaxy, systemId);
  syncLegacyFields(state);
  return { node, newlyDiscovered };
}

export type EnterGalaxyResult =
  | { ok: true; node: GalaxySystemNode; changed: boolean; newlyDiscovered: number[] }
  | { ok: false; error: 'UNKNOWN_SYSTEM_ID' | 'UNDISCOVERED' | 'TRAVELLING' };

/** Wechselt zum gewählten (entdeckten) System; das aktive System wird gesichert. */
export function enterGalaxySystem(state: GameState, systemId: number): EnterGalaxyResult {
  const galaxy = ensureGalaxy(state);
  const node = galaxyNode(galaxy, systemId);
  if (!node) return { ok: false, error: 'UNKNOWN_SYSTEM_ID' };
  if (galaxy.travel) return { ok: false, error: 'TRAVELLING' };
  if (galaxy.currentSystemId === systemId) {
    galaxy.discovery[systemId] = { discovered: true, visited: true };
    const newlyDiscovered = discoverFromSystem(galaxy, systemId);
    return { ok: true, node, changed: false, newlyDiscovered };
  }
  const disc = galaxy.discovery[systemId];
  if (!disc?.discovered) return { ok: false, error: 'UNDISCOVERED' };
  const oldId = galaxy.currentSystemId;
  stashActiveSystem(state, oldId);
  const loaded = loadSystemRecord(state, systemId);
  if (!loaded) return { ok: false, error: 'UNKNOWN_SYSTEM_ID' };
  return { ok: true, node: loaded.node, changed: true, newlyDiscovered: loaded.newlyDiscovered };
}

export interface GalaxyTravelArrival {
  fromId: number;
  toId: number;
  node: GalaxySystemNode;
  newlyDiscovered: number[];
  distanceLy: number;
}

/**
 * Prüft die laufende Reise gegen die globale Simulationszeit. Ist das Ziel
 * erreicht, wird das alte System gesichert und das Zielsystem aktiv geladen.
 */
export function advanceGalaxyTravel(state: GameState, simDays: number): GalaxyTravelArrival | null {
  const galaxy = ensureGalaxy(state);
  const travel = galaxy.travel;
  if (!travel) return null;
  if (simDays + 1e-9 < travel.arrivalDay) return null;
  const node = galaxyNode(galaxy, travel.toId);
  if (!node) {
    galaxy.travel = null;
    return null;
  }
  const oldId = galaxy.currentSystemId;
  stashActiveSystem(state, oldId);
  const arrival = resolveGalaxyArrival(galaxy, simDays);
  const loaded = loadSystemRecord(state, node.id);
  if (!loaded) return null;
  return {
    fromId: oldId,
    toId: node.id,
    node: loaded.node,
    newlyDiscovered: arrival?.newlyDiscovered ?? [],
    distanceLy: travel.distanceLy,
  };
}

/**
 * Tages-Tick für alle nicht aktiven, gespeicherten Systeme: Handel, Kolonien,
 * Zonen und Orbit-Stationen laufen mit der globalen Uhr weiter (deterministisch).
 */
export function tickStoredSystemsDay(state: GameState): {
  systems: number; colonies: number; minedOre: number; producedGoods: number;
} {
  const galaxy = ensureGalaxy(state);
  let systems = 0, colonies = 0, minedOre = 0, producedGoods = 0;
  for (const [key, rec] of Object.entries(state.systemStates ?? {})) {
    const sysId = Number(key);
    if (sysId === galaxy.currentSystemId) continue;
    if (!rec || !rec.colonies?.length) continue;
    systems++;
    const pid = rec.worldPlanetId ?? rec.selectedPlanetId ?? 0;
    const planet = rec.system.planets.find((p) => p.id === pid) ?? rec.system.planets[0];
    const planetKind = planet ? classifyPlanetKind(planet) : 'EARTH_LIKE';
    const trade = runTradeDay(
      rec.colonies.map((r) => ({ local: r.local, colony: r.colony })),
      rec.shipments ?? [],
    );
    rec.shipments = trade.shipments;
    for (const c of rec.colonies) {
      const tile = c.local.parentTileIndex;
      const rep = tickColony(c.colony, c.local, {
        foodTradeDelta: trade.foodTradeDelta.get(tile) ?? 0,
        planetKind,
      });
      colonies++;
      minedOre += rep.minedOre;
      producedGoods += rep.producedGoods;
    }
    for (const c of rec.colonies) developZones(c.colony, c.local, { planetKind });
    const stations = (rec.orbitalStructures?.[pid] ?? []).filter((s) => s.type === 'ORBITAL_STATION').length;
    if (stations > 0) {
      const capital = rec.colonies.find((r) => hasColonyCenter(r.colony))?.colony
        ?? rec.colonies[0]?.colony;
      if (capital) {
        capital.goods = Math.min(storageCapacity(capital), capital.goods + stations * STATION_GOODS_PER_DAY);
      }
    }
  }
  return { systems, colonies, minedOre, producedGoods };
}
