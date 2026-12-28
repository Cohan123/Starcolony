/**
 * Orbitale Infrastruktur (Experiment): Raumdocks, Orbitalstationen und
 * Orbitalsolarparks je Planet — unabhängig von den Oberflächenkolonien
 * verwaltet (eigene Liste im Spielstand, keyed by Planet-ID).
 *
 * Regeln (Prototyp): Bau nur mit vorhandener Hauptstadt (Koloniezentrum
 * auf der Oberfläche) und wird aus deren Ressourcen bezahlt. Raumdock ist
 * Voraussetzung für die übrigen Strukturen. Wirkung: Orbitalsolarpark
 * +6 Energie/Tag für die Hauptstadt-Kolonie (`orbitalEnergyBonus`),
 * Orbitalstation +1 Gut/Tag an die Hauptstadt (in main.ts im Tag-Tick).
 */
import { hasColonyCenter, type ColonyState } from '../colony/simulation';

export type OrbitalBuildingType = 'SPACE_DOCK' | 'ORBITAL_STATION' | 'SOLAR_ARRAY';

export interface OrbitalStructure {
  id: number;
  type: OrbitalBuildingType;
  /** Slot-Index für die Orbit-Darstellung (Reihenfolge der Errichtung). */
  slot: number;
}

export interface OrbitalDef {
  type: OrbitalBuildingType;
  labelDe: string;
  description: string;
  costOre: number;
  costGoods: number;
}

export const ORBITAL_DEFS: Record<OrbitalBuildingType, OrbitalDef> = {
  SPACE_DOCK: {
    type: 'SPACE_DOCK', labelDe: 'Raumdock',
    description: 'Andock- und Wartungsstation im Orbit. Voraussetzung für Orbitalstationen und Orbitalsolarparks.',
    costOre: 40, costGoods: 20,
  },
  ORBITAL_STATION: {
    type: 'ORBITAL_STATION', labelDe: 'Orbitalstation',
    description: 'Bemannte Station: +1 Gut/Tag Nachschub an die Hauptstadt-Kolonie.',
    costOre: 60, costGoods: 30,
  },
  SOLAR_ARRAY: {
    type: 'SOLAR_ARRAY', labelDe: 'Orbitalsolarpark',
    description: '+6 Energie/Tag für die Hauptstadt-Kolonie (Energiebilanz).',
    costOre: 35, costGoods: 15,
  },
};

export const SOLAR_ENERGY_BONUS = 6;
export const STATION_GOODS_PER_DAY = 1;

/** Minimale Spielstand-Ansicht, die die Orbit-Helfer brauchen (GameState erfüllt sie strukturell). */
export interface OrbitalHostState {
  colonies: Array<{ colony: ColonyState }>;
  orbitalStructures?: Record<number, OrbitalStructure[]>;
  nextOrbitalId?: number;
}

export function structuresForPlanet(state: OrbitalHostState, planetId: number): OrbitalStructure[] {
  return state.orbitalStructures?.[planetId] ?? [];
}

export function capitalColonyOf(state: OrbitalHostState): ColonyState | null {
  return state.colonies.find((r) => hasColonyCenter(r.colony))?.colony ?? null;
}

export type BuildOrbitalError = 'NO_CAPITAL' | 'NEEDS_DOCK' | 'INSUFFICIENT_ORE' | 'INSUFFICIENT_GOODS';
export type BuildOrbitalResult =
  | { ok: true; structure: OrbitalStructure }
  | { ok: false; error: BuildOrbitalError };

export function buildOrbitalStructure(
  state: OrbitalHostState, planetId: number, type: OrbitalBuildingType,
): BuildOrbitalResult {
  const capital = capitalColonyOf(state);
  if (!capital) return { ok: false, error: 'NO_CAPITAL' };
  const existing = structuresForPlanet(state, planetId);
  if (type !== 'SPACE_DOCK' && !existing.some((s) => s.type === 'SPACE_DOCK')) {
    return { ok: false, error: 'NEEDS_DOCK' };
  }
  const def = ORBITAL_DEFS[type];
  if (capital.ore < def.costOre) return { ok: false, error: 'INSUFFICIENT_ORE' };
  if (capital.goods < def.costGoods) return { ok: false, error: 'INSUFFICIENT_GOODS' };
  capital.ore -= def.costOre;
  capital.goods -= def.costGoods;
  if (type === 'SOLAR_ARRAY') capital.orbitalEnergyBonus = (capital.orbitalEnergyBonus ?? 0) + SOLAR_ENERGY_BONUS;
  state.orbitalStructures ??= {};
  const list = (state.orbitalStructures[planetId] ??= []);
  const id = state.nextOrbitalId ??= 1;
  state.nextOrbitalId = id + 1;
  const structure: OrbitalStructure = { id, type, slot: list.length };
  list.push(structure);
  return { ok: true, structure };
}

export function removeOrbitalStructure(
  state: OrbitalHostState, planetId: number, structureId: number,
): boolean {
  const list = structuresForPlanet(state, planetId);
  const idx = list.findIndex((s) => s.id === structureId);
  if (idx < 0) return false;
  const [removed] = list.splice(idx, 1);
  const capital = capitalColonyOf(state);
  if (capital) {
    const def = ORBITAL_DEFS[removed.type];
    capital.ore += Math.floor(def.costOre / 2);
    capital.goods += Math.floor(def.costGoods / 2);
    if (removed.type === 'SOLAR_ARRAY') {
      capital.orbitalEnergyBonus = Math.max(0, (capital.orbitalEnergyBonus ?? 0) - SOLAR_ENERGY_BONUS);
    }
  }
  return true;
}

