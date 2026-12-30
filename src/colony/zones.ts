/**
 * Dynamisches Zonensystem (Wohnen / Gewerbe / Industrie) — Grundsystem.
 *
 * Der Spieler weist Grundstücke (Zellen der lokalen Karte) einer Zone zu;
 * das Spiel bebaut sie automatisch mit Gebäuden der bestehenden Simulation
 * (kein zweites Wirtschaftssystem): Zonengebäude sind normale
 * `PlacedBuilding`s mit `zone`/`zoneLevel`, laufen durch dieselben
 * Bauphasen und werden in Energie-, Personal-, Wohnraum- und
 * Produktionsbilanzen wie alle anderen Gebäude verrechnet.
 *
 * Entwicklung: Neue Zonen-Gebäude starten auf Stufe 1 (Provisorisch).
 * Aufstieg zur nächsten Stufe nur, wenn Nachfrage (RCI) und
 * Versorgungswert über 3 Tage gehalten werden; bei dauerhaft schlechter
 * Versorgung / fehlender Nachfrage Rückstufung (5 Tage) bzw. Aufgabe (8 Tage).
 *
 * Planetenbedingungen: Aus den Planeten-Eigenschaften (Temperatur,
 * Hydrologie, Tektonik) wird eine Klasse abgeleitet (STEIN/LAVA/WÜSTE/EIS/
 * ERDÄHNLICH/OZEAN); zentrale Modifikatoren beeinflussen Nachfrage,
 * Baukosten und den Versorgungswert.
 */
import type { LocalMap } from '../local/localMap';
import {
  BUILDING_DEFS, buildingAtCell, dailyBalance, energyBalance,
  footprintCells, housingCapacity, railList, isUnderConstruction, roadComponents, roadList,
  staffingSummary, type BuildingType, type ColonyState, type PlacedBuilding,
} from './simulation';

export type ZoneType = 'RESIDENTIAL' | 'COMMERCIAL' | 'INDUSTRIAL';
export const ZONE_TYPES: ZoneType[] = ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL'];
export const ZONE_LABELS_DE: Record<ZoneType, string> = {
  RESIDENTIAL: 'Wohngebiet',
  COMMERCIAL: 'Gewerbegebiet',
  INDUSTRIAL: 'Industriegebiet',
};
/** Index 0 = Stufe 1 … Index 3 = Stufe 4. */
export const ZONE_LEVEL_LABELS_DE = ['Provisorisch', 'Etabliert', 'Fortgeschritten', 'Hochwertig'] as const;

/** Gebäudetyp je Zone und Stufe (1–4). Stufe 1 nutzt die Bestands-Typen HABITAT/FACTORY. */
export const ZONE_BUILDING_TYPES: Record<ZoneType, [BuildingType, BuildingType, BuildingType, BuildingType]> = {
  RESIDENTIAL: ['HABITAT', 'RES_HOUSE', 'RES_APARTMENT', 'RES_TOWER'],
  COMMERCIAL: ['COM_KIOSK', 'COM_STORE', 'COM_MARKET', 'COM_MALL'],
  INDUSTRIAL: ['IND_WORKSHOP', 'FACTORY', 'IND_COMPLEX', 'IND_HUB'],
};

/** Versorgungswert (0–100), der für das Erreichen der Stufe nötig ist. */
export function requiredSupplyForLevel(level: number): number {
  return level <= 1 ? 0 : level === 2 ? 40 : level === 3 ? 60 : 80;
}

export const UPGRADE_DAYS = 3;
export const DOWNGRADE_DAYS = 5;
export const ABANDON_DAYS = 8;
export const PLACEMENT_MIN_DEMAND = 25;
export const PLACEMENT_MIN_SUPPLY = 20;

// ---------- Planetenklassen & Modifikatoren (zentral konfigurierbar) ----------

export type PlanetKind = 'ROCKY' | 'LAVA' | 'DESERT' | 'ICE' | 'EARTH_LIKE' | 'OCEAN';

export interface PlanetZoneModifiers {
  labelDe: string;
  demand: Record<ZoneType, number>;
  /** Abzug vom Versorgungswert (harte Bedingungen). */
  supplyPenalty: number;
  /** Baukosten-Faktor je Zone. */
  costFactor: Record<ZoneType, number>;
}

export const PLANET_ZONE_MODIFIERS: Record<PlanetKind, PlanetZoneModifiers> = {
  ROCKY: {
    labelDe: 'Steinplanet',
    demand: { RESIDENTIAL: 0, COMMERCIAL: 0, INDUSTRIAL: 15 },
    supplyPenalty: 0,
    costFactor: { RESIDENTIAL: 1, COMMERCIAL: 1, INDUSTRIAL: 0.8 },
  },
  LAVA: {
    labelDe: 'Lava-Planet',
    demand: { RESIDENTIAL: -20, COMMERCIAL: -5, INDUSTRIAL: 20 },
    supplyPenalty: 5,
    costFactor: { RESIDENTIAL: 1.1, COMMERCIAL: 1, INDUSTRIAL: 0.9 },
  },
  DESERT: {
    labelDe: 'Wüstenplanet',
    demand: { RESIDENTIAL: -12, COMMERCIAL: 0, INDUSTRIAL: 5 },
    supplyPenalty: 10,
    costFactor: { RESIDENTIAL: 1.2, COMMERCIAL: 1.1, INDUSTRIAL: 1 },
  },
  ICE: {
    labelDe: 'Eisplanet',
    demand: { RESIDENTIAL: -5, COMMERCIAL: 0, INDUSTRIAL: 0 },
    supplyPenalty: 10,
    costFactor: { RESIDENTIAL: 1.1, COMMERCIAL: 1.1, INDUSTRIAL: 1 },
  },
  EARTH_LIKE: {
    labelDe: 'Erdähnlicher Planet',
    demand: { RESIDENTIAL: 10, COMMERCIAL: 5, INDUSTRIAL: 0 },
    supplyPenalty: 0,
    costFactor: { RESIDENTIAL: 1, COMMERCIAL: 1, INDUSTRIAL: 1 },
  },
  OCEAN: {
    labelDe: 'Ozeanplanet',
    demand: { RESIDENTIAL: -10, COMMERCIAL: 0, INDUSTRIAL: -10 },
    supplyPenalty: 5,
    costFactor: { RESIDENTIAL: 1.3, COMMERCIAL: 1.3, INDUSTRIAL: 1.3 },
  },
};

/** Planetenspezifisches Nahrungsgebäude (ROCKY nutzt die universelle Hydroponik). */
export const PLANET_FOOD_BUILDING: Record<PlanetKind, BuildingType | null> = {
  ROCKY: null,
  LAVA: 'GEO_HYDRO',
  DESERT: 'CLIMATE_GREENHOUSE',
  EARTH_LIKE: 'FARM',
  OCEAN: 'ALGAE_FARM',
  ICE: 'THERMAL_GREENHOUSE',
};

export interface PlanetLike {
  meanTempK: number;
  hydrology: number;
  tectonicActivity: number;
  atmosphere?: string;
}

export function classifyPlanetKind(p: PlanetLike): PlanetKind {
  if (p.hydrology >= 80) return 'OCEAN';
  if (p.meanTempK >= 340 && p.tectonicActivity >= 55) return 'LAVA';
  if (p.meanTempK <= 252) return 'ICE';
  if (p.hydrology <= 22 && p.meanTempK >= 292) return 'DESERT';
  if (Math.abs(p.meanTempK - 288) <= 28 && p.hydrology >= 35) return 'EARTH_LIKE';
  return 'ROCKY';
}

// ---------- Zonen auf der Karte verwalten ----------

export type SetZoneError = 'OUT_OF_BOUNDS' | 'WATER' | 'OCCUPIED_BUILDING' | 'ROAD';
export type SetZoneResult = { ok: true } | { ok: false; error: SetZoneError };

export function zoneList(s: ColonyState): Array<{ x: number; y: number; type: ZoneType }> {
  if (!Array.isArray(s.zones)) s.zones = [];
  return s.zones;
}

/** Einflussgebiet einer gegründeten Kolonie: 3×3 Kacheln um ihr Landetile (auf der Planetenkarte gelb markiert). */
export function influenceAreaForTile(tileIndex: number, width: number, height: number): Array<{ x: number; y: number }> {
  const cx = tileIndex % width, cy = Math.floor(tileIndex / width);
  const cells: Array<{ x: number; y: number }> = [];
  for (let y = cy - 1; y <= cy + 1; y++) {
    for (let x = cx - 1; x <= cx + 1; x++) {
      if (x >= 0 && y >= 0 && x < width && y < height) cells.push({ x, y });
    }
  }
  return cells;
}

export function zoneAt(s: ColonyState, x: number, y: number): ZoneType | undefined {
  return (s.zones ?? []).find((z) => z.x === x && z.y === y)?.type;
}

/** Grundstück einer Zone zuweisen (type) oder freigeben (null). Nur freie Landzellen ohne Straße/Gebäude. */
export function setZone(
  s: ColonyState, local: LocalMap, x: number, y: number, type: ZoneType | null,
): SetZoneResult {
  if (x < 0 || y < 0 || x >= local.width || y >= local.height) return { ok: false, error: 'OUT_OF_BOUNDS' };
  const zones = zoneList(s);
  const idx = zones.findIndex((z) => z.x === x && z.y === y);
  if (type === null) {
    if (idx >= 0) zones.splice(idx, 1);
    return { ok: true };
  }
  if (buildingAtCell(s, x, y)) return { ok: false, error: 'OCCUPIED_BUILDING' };
  if (local.tiles[y * local.width + x].water !== 'NONE') return { ok: false, error: 'WATER' };
  if (roadList(s).some((r) => r.x === x && r.y === y)) return { ok: false, error: 'ROAD' };
  if (idx >= 0) zones[idx].type = type;
  else zones.push({ x, y, type });
  return { ok: true };
}

// ---------- Nachfrage (RCI) & Versorgung ----------

export interface ZoneDemandInfo {
  residential: number;
  commercial: number;
  industrial: number;
  population: number;
  housingCapacity: number;
  freeHousing: number;
  jobs: number;
  commercialJobs: number;
  industrialJobs: number;
  freeColonists: number;
  goods: number;
  ore: number;
  energyNet: number;
  foodBalance: number;
  /** Anteil fertiger Zonengebäude mit Straßenverbindung (0..1). */
  connectedRatio: number;
  supplyScore: number;
  planetKind: PlanetKind;
}

export interface SupplyInfo {
  score: number;
  food: number;
  energy: number;
  housing: number;
  employment: number;
  goods: number;
  road: number;
}

const clamp100 = (v: number): number => Math.max(-100, Math.min(100, Math.round(v)));

function zonedBuildings(s: ColonyState, type?: ZoneType): PlacedBuilding[] {
  return s.buildings.filter((b) => b.zone && (!type || b.zone === type) && !isUnderConstruction(b));
}

function jobsOf(s: ColonyState, type?: ZoneType): number {
  return zonedBuildings(s, type).reduce((sum, b) => sum + (BUILDING_DEFS[b.type].jobs ?? BUILDING_DEFS[b.type].populationUse), 0);
}

export function computeSupplyInfo(s: ColonyState, local: LocalMap, planetKind: PlanetKind = 'EARTH_LIKE'): SupplyInfo {
  const bal = dailyBalance(s, local, 0, 0, 0, planetKind);
  const energy = energyBalance(s);
  const pop = s.population;
  const housing = housingCapacity(s);
  const staffing = staffingSummary(s);

  let food = 0;
  if (bal.food >= 0) food = 25;
  else if (bal.food < 0 && Math.floor(s.food / -bal.food) >= 5) food = 12;

  let energyScore = 0;
  if (energy.net >= 0) energyScore = 25;
  else if (energy.net >= -5) energyScore = 10;

  let housingScore = 0;
  if (housing > 0) {
    const vacancy = (housing - pop) / housing;
    if (vacancy >= 0.05 && vacancy <= 0.3) housingScore = 20;
    else if (vacancy > 0.3) housingScore = 8;
    else if (vacancy >= 0) housingScore = 12;
  }

  const employment = pop > 0 ? 15 * Math.min(1, staffing.assigned / pop) : 10;
  const goodsScore = s.goods >= Math.max(10, pop) ? 10 : s.goods >= 10 ? 6 : s.goods > 0 ? 3 : 0;
  const { connected } = roadComponents(s);
  const roadScore = s.buildings.length ? 5 * (connected.size / s.buildings.length) : 0;

  const penalty = PLANET_ZONE_MODIFIERS[planetKind].supplyPenalty;
  const raw = food + energyScore + housingScore + employment + goodsScore + roadScore - penalty;
  return {
    score: Math.max(0, Math.min(100, Math.round(raw))),
    food, energy: energyScore, housing: housingScore, employment: Math.round(employment), goods: goodsScore, road: Math.round(roadScore),
  };
}

export function computeZoneDemand(
  s: ColonyState, local: LocalMap, planetKind: PlanetKind = 'EARTH_LIKE',
): ZoneDemandInfo {
  const pop = s.population;
  const housing = housingCapacity(s);
  const freeHousing = housing - pop;
  const staffing = staffingSummary(s);
  const energy = energyBalance(s);
  const bal = dailyBalance(s, local, 0, 0, 0, planetKind);
  const mods = PLANET_ZONE_MODIFIERS[planetKind];

  const comJobs = jobsOf(s, 'COMMERCIAL');
  const indJobs = jobsOf(s, 'INDUSTRIAL');
  const jobs = comJobs + indJobs;
  const zoned = zonedBuildings(s);
  const { connected } = roadComponents(s);
  const connectedRatio = zoned.length ? zoned.filter((b) => connected.has(b.id)).length / zoned.length : 0;
  const roadFactor = 0.6 + 0.4 * connectedRatio;

  // Wohnen: Leerstand steuert die Nachfrage.
  const vacancyRate = housing > 0 ? freeHousing / housing : 1;
  let residential = vacancyRate > 0.35 ? -40 : vacancyRate > 0.2 ? 0 : vacancyRate > 0.1 ? 30 : 70;
  const desiredHousing = pop > 0 ? Math.ceil(pop / 0.85) : housing;
  if (desiredHousing > housing) residential += Math.min(25, (desiredHousing - housing) * 3);
  if (bal.food < 0) residential -= 20;
  if (energy.net < 0) residential -= 15;
  residential = residential > 0 ? residential * roadFactor : residential;

  // Gewerbe: Kunden (Bevölkerung) gegenüber vorhandenen Arbeitsplätzen.
  const desiredComJobs = Math.ceil(pop / 5);
  const comGap = desiredComJobs - comJobs;
  let commercial = comGap > 0 ? Math.min(85, comGap * 9) : Math.max(-60, comGap * 6);
  if (pop > 0 && staffing.free > 0) commercial += Math.min(20, Math.round((staffing.free / pop) * 30));
  if (s.goods <= 0) commercial -= 10;
  else if (s.goods >= 30) commercial += 5;
  if (energy.net < 0) commercial -= 15;
  commercial = commercial > 0 ? commercial * roadFactor : commercial;

  // Industrie: Güterknappheit + Rohstoffe + Energie.
  const desiredIndJobs = Math.ceil(pop / 8);
  const indGap = desiredIndJobs - indJobs;
  let industrial = indGap > 0 ? Math.min(80, indGap * 10) : Math.max(-50, indGap * 5);
  if (s.goods < 30) industrial += 20;
  else if (s.goods > 80) industrial -= 20;
  if (s.ore < 10) industrial -= 15;
  else if (s.ore >= 50) industrial += 10;
  if (energy.net < 0) industrial -= 25;
  else if (energy.net >= 5) industrial += 10;
  const hasFinishedMine = s.buildings.some((b) => b.type === 'MINE' && !isUnderConstruction(b));
  if (!hasFinishedMine) industrial -= 30;
  industrial = industrial > 0 ? industrial * roadFactor : industrial;

  return {
    residential: clamp100(residential + mods.demand.RESIDENTIAL),
    commercial: clamp100(commercial + mods.demand.COMMERCIAL),
    industrial: clamp100(industrial + mods.demand.INDUSTRIAL),
    population: pop,
    housingCapacity: housing,
    freeHousing,
    jobs,
    commercialJobs: comJobs,
    industrialJobs: indJobs,
    freeColonists: staffing.free,
    goods: Math.floor(s.goods),
    ore: Math.floor(s.ore),
    energyNet: energy.net,
    foodBalance: bal.food,
    connectedRatio,
    supplyScore: computeSupplyInfo(s, local, planetKind).score,
    planetKind,
  };
}

// ---------- Automatische Bebauung & Entwicklung ----------

export interface ZoneDevSummary {
  placed: PlacedBuilding[];
  upgraded: Array<{ from: PlacedBuilding; to: PlacedBuilding }>;
  downgraded: Array<{ from: PlacedBuilding; to: PlacedBuilding }>;
  abandoned: PlacedBuilding[];
}

export interface ZoneDevOptions {
  planetKind?: PlanetKind;
}

function zonedTypeAt(s: ColonyState, local: LocalMap, x: number, y: number): ZoneType | undefined {
  void local;
  return zoneAt(s, x, y);
}

function footprintFits(
  s: ColonyState, local: LocalMap, type: BuildingType, ax: number, ay: number,
  zoneType: ZoneType, allowBuildingId?: number,
): boolean {
  const def = BUILDING_DEFS[type];
  if (ax < 0 || ay < 0 || ax + def.footprintW > local.width || ay + def.footprintH > local.height) return false;
  const roadSet = new Set([...roadList(s), ...railList(s)].map((r) => `${r.x},${r.y}`));
  for (let dy = 0; dy < def.footprintH; dy++) {
    for (let dx = 0; dx < def.footprintW; dx++) {
      const x = ax + dx, y = ay + dy;
      if (zonedTypeAt(s, local, x, y) !== zoneType) return false;
      if (local.tiles[y * local.width + x].water !== 'NONE') return false;
      if (roadSet.has(`${x},${y}`)) return false;
      const occ = buildingAtCell(s, x, y);
      if (occ && occ.id !== allowBuildingId) return false;
    }
  }
  return true;
}

function hasInfrastructureAdjacency(s: ColonyState, local: LocalMap, type: BuildingType, ax: number, ay: number): boolean {
  const def = BUILDING_DEFS[type];
  const roadSet = new Set([...roadList(s), ...railList(s)].map((r) => `${r.x},${r.y}`));
  const buildingCells = new Set<string>();
  for (const b of s.buildings) {
    if (isUnderConstruction(b)) continue;
    for (const c of footprintCells(b.type, b.x, b.y, b.rotation)) buildingCells.add(`${c.x},${c.y}`);
  }
  for (let y = ay - 1; y <= ay + def.footprintH; y++) {
    for (let x = ax - 1; x <= ax + def.footprintW; x++) {
      if (x >= ax && x < ax + def.footprintW && y >= ay && y < ay + def.footprintH) continue;
      if (x < 0 || y < 0 || x >= local.width || y >= local.height) continue;
      if (roadSet.has(`${x},${y}`) || buildingCells.has(`${x},${y}`)) return true;
    }
  }
  return false;
}

function zoneCost(type: BuildingType, zoneType: ZoneType, planetKind: PlanetKind): { ore: number; goods: number } {
  const def = BUILDING_DEFS[type];
  const f = PLANET_ZONE_MODIFIERS[planetKind].costFactor[zoneType];
  return { ore: Math.max(1, Math.round(def.costOre * f)), goods: Math.max(1, Math.round(def.costGoods * f)) };
}

function makeZonedBuilding(s: ColonyState, type: BuildingType, zoneType: ZoneType, level: number, x: number, y: number): PlacedBuilding {
  const b: PlacedBuilding = {
    id: s.nextBuildingId++,
    type, x, y,
    constructionRemaining: BUILDING_DEFS[type].buildDays,
    zone: zoneType,
    zoneLevel: level,
    upgradeTimer: 0,
    downgradeTimer: 0,
  };
  s.buildings.push(b);
  return b;
}

/**
 * Ein Entwicklungsschritt (wird nach dem Tages-Tick aufgerufen):
 * Auf-/Abstieg bestehender Zonengebäude nach Nachfrage + Versorgung über
 * mehrere Tage, danach automatische Bebauung freier Zonengrundstücke
 * (höchstens 1–2 Gebäude je Typ und Tag, nur bei Nachfrage, Versorgung,
 * Infrastruktur, Personal und Ressourcen).
 */
export function developZones(s: ColonyState, local: LocalMap, opts: ZoneDevOptions = {}): ZoneDevSummary {
  const planetKind = opts.planetKind ?? 'EARTH_LIKE';
  const demand = computeZoneDemand(s, local, planetKind);
  const supply = computeSupplyInfo(s, local, planetKind);
  const summary: ZoneDevSummary = { placed: [], upgraded: [], downgraded: [], abandoned: [] };
  const { connected } = roadComponents(s);
  const demandOf = (z: ZoneType): number =>
    z === 'RESIDENTIAL' ? demand.residential : z === 'COMMERCIAL' ? demand.commercial : demand.industrial;

  // 1) Auf-/Abstieg bestehender Zonengebäude.
  for (const b of [...s.buildings]) {
    if (!b.zone || isUnderConstruction(b)) continue;
    if (zonedTypeAt(s, local, b.x, b.y) !== b.zone) continue; // Zone entfernt/geändert: Entwicklung ruht
    const level = b.zoneLevel ?? 1;
    const typeDemand = demandOf(b.zone);
    const isConnected = connected.has(b.id);

    const canUpgrade = level < 4 && isConnected && typeDemand >= 25
      && supply.score >= requiredSupplyForLevel(level + 1);
    b.upgradeTimer = canUpgrade ? (b.upgradeTimer ?? 0) + 1 : 0;

    const isBad = supply.score < 35 || typeDemand < -20;
    b.downgradeTimer = isBad ? (b.downgradeTimer ?? 0) + 1 : 0;

    if (canUpgrade && (b.upgradeTimer ?? 0) >= UPGRADE_DAYS) {
      const nextType = ZONE_BUILDING_TYPES[b.zone][level]; // level 1 -> Index 1 = Stufe 2
      const cost = zoneCost(nextType, b.zone, planetKind);
      if (footprintFits(s, local, nextType, b.x, b.y, b.zone, b.id) && s.ore >= cost.ore && s.goods >= cost.goods) {
        s.ore -= cost.ore; s.goods -= cost.goods;
        const from = b;
        s.buildings = s.buildings.filter((x) => x.id !== b.id);
        const to = makeZonedBuilding(s, nextType, b.zone, level + 1, from.x, from.y);
        summary.upgraded.push({ from, to });
        continue;
      }
    }
    if ((b.downgradeTimer ?? 0) >= DOWNGRADE_DAYS) {
      if (level > 1) {
        const prevType = ZONE_BUILDING_TYPES[b.zone][level - 2];
        if (footprintFits(s, local, prevType, b.x, b.y, b.zone, b.id)) {
          const from = b;
          s.buildings = s.buildings.filter((x) => x.id !== b.id);
          const to = makeZonedBuilding(s, prevType, b.zone, level - 1, from.x, from.y);
          summary.downgraded.push({ from, to });
          continue;
        }
      } else if ((b.downgradeTimer ?? 0) >= ABANDON_DAYS) {
        s.buildings = s.buildings.filter((x) => x.id !== b.id);
        summary.abandoned.push(b);
      }
    }
  }

  // 2) Automatische Bebauung freier Grundstücke (Stufe 1).
  if (supply.score < PLACEMENT_MIN_SUPPLY) return summary;
  for (const zoneType of ZONE_TYPES) {
    const d = demandOf(zoneType);
    const maxPlace = d >= 60 ? 2 : d >= PLACEMENT_MIN_DEMAND ? 1 : 0;
    const l1Type = ZONE_BUILDING_TYPES[zoneType][0];
    const def = BUILDING_DEFS[l1Type];
    for (let placedCount = 0; placedCount < maxPlace; placedCount++) {
      // Kandidaten: Zonenzellen nach Straßen-/Gebäudenähe, dann Zeile/Spalte (deterministisch).
      const candidates: Array<{ x: number; y: number; road: boolean; nearBuilding: boolean }> = [];
      for (const z of zoneList(s)) {
        if (z.type !== zoneType) continue;
        candidates.push({
          x: z.x, y: z.y,
          road: hasInfrastructureAdjacency(s, local, l1Type, z.x, z.y),
          nearBuilding: false,
        });
      }
      candidates.sort((a, b) => Number(b.road) - Number(a.road) || a.y - b.y || a.x - b.x);
      // Grundflächen der nächsten Stufe fertiger Zonengebäude freihalten,
      // damit neue Stufe-1-Gebäude einen anstehenden Aufstieg nicht verbauen.
      const reserved = new Set<string>();
      for (const b of s.buildings) {
        if (!b.zone || isUnderConstruction(b)) continue;
        const lvl = b.zoneLevel ?? 1;
        if (lvl >= 4) continue;
        const nextDef = BUILDING_DEFS[ZONE_BUILDING_TYPES[b.zone][lvl]];
        for (let dy = 0; dy < nextDef.footprintH; dy++) {
          for (let dx = 0; dx < nextDef.footprintW; dx++) reserved.add(`${b.x + dx},${b.y + dy}`);
        }
      }
      let placed: PlacedBuilding | null = null;
      for (const cand of candidates) {
        if (!hasInfrastructureAdjacency(s, local, l1Type, cand.x, cand.y)) continue;
        if (!footprintFits(s, local, l1Type, cand.x, cand.y, zoneType)) continue;
        const def1 = BUILDING_DEFS[l1Type];
        let hitsReserved = false;
        for (let dy = 0; dy < def1.footprintH && !hitsReserved; dy++) {
          for (let dx = 0; dx < def1.footprintW; dx++) {
            if (reserved.has(`${cand.x + dx},${cand.y + dy}`)) { hitsReserved = true; break; }
          }
        }
        if (hitsReserved) continue;
        const cost = zoneCost(l1Type, zoneType, planetKind);
        if (s.ore < cost.ore || s.goods < cost.goods) break;
        if (staffingSummary(s).free < def.populationUse) break;
        if (energyBalance(s).net - def.energyUse < 0) break;
        s.ore -= cost.ore; s.goods -= cost.goods;
        placed = makeZonedBuilding(s, l1Type, zoneType, 1, cand.x, cand.y);
        break;
      }
      if (!placed) break;
      summary.placed.push(placed);
    }
  }
  return summary;
}

/** Warum ein Zonengebäude (noch) nicht aufsteigen kann bzw. was ihm droht — für das Gebäudefenster. */
export function zoneDevelopmentHint(
  s: ColonyState, local: LocalMap, building: PlacedBuilding, opts: ZoneDevOptions = {},
): string[] {
  if (!building.zone) return [];
  const planetKind = opts.planetKind ?? 'EARTH_LIKE';
  const level = building.zoneLevel ?? 1;
  const hints: string[] = [];
  hints.push(`Zone: ${ZONE_LABELS_DE[building.zone]} · Stufe ${level} (${ZONE_LEVEL_LABELS_DE[level - 1]})`);
  if (zonedTypeAt(s, local, building.x, building.y) !== building.zone) {
    hints.push('Die Zone am Grundstück wurde entfernt/geändert — keine weitere Entwicklung.');
    return hints;
  }
  if (isUnderConstruction(building)) {
    hints.push(`Im Bau — Entwicklung erst nach Fertigstellung.`);
    return hints;
  }
  const demand = computeZoneDemand(s, local, planetKind);
  const supply = computeSupplyInfo(s, local, planetKind);
  const typeDemand = building.zone === 'RESIDENTIAL' ? demand.residential
    : building.zone === 'COMMERCIAL' ? demand.commercial : demand.industrial;
  hints.push(`Nachfrage ${ZONE_LABELS_DE[building.zone]}: ${typeDemand} · Versorgung: ${supply.score}/100`);
  if (level >= 4) {
    hints.push('Höchste Stufe erreicht.');
  } else {
    const req = requiredSupplyForLevel(level + 1);
    if (typeDemand < 25) hints.push(`Aufstieg blockiert: Nachfrage zu niedrig (${typeDemand}, nötig ≥ 25).`);
    if (supply.score < req) hints.push(`Aufstieg blockiert: Versorgung ${supply.score}/100, nötig ${req} für „${ZONE_LEVEL_LABELS_DE[level]}“.`);
    const { connected } = roadComponents(s);
    if (!connected.has(building.id)) hints.push('Aufstieg blockiert: keine Straßenverbindung.');
    const nextType = ZONE_BUILDING_TYPES[building.zone][level];
    if (!footprintFits(s, local, nextType, building.x, building.y, building.zone, building.id)) {
      hints.push(`Aufstieg blockiert: kein Platz für „${BUILDING_DEFS[nextType].labelDe}“ — Zonenfläche um das Gebäude erweitern.`);
    }
    const cost = zoneCost(nextType, building.zone, planetKind);
    if (s.ore < cost.ore || s.goods < cost.goods) {
      hints.push(`Aufstieg blockiert: nicht genug Ressourcen (braucht ${cost.ore} Erz / ${cost.goods} Güter).`);
    }
    const timer = building.upgradeTimer ?? 0;
    if (typeDemand >= 25 && supply.score >= req && connected.has(building.id) && timer > 0 && timer < UPGRADE_DAYS) {
      hints.push(`Aufstieg läuft: noch ${UPGRADE_DAYS - timer} Tag(e) mit erfüllter Versorgung nötig.`);
    }
  }
  if ((building.downgradeTimer ?? 0) > 0) {
    hints.push(`⚠ Rückstufung droht: Versorgung/Nachfrage seit ${building.downgradeTimer} Tag(en) schlecht.`);
  }
  return hints;
}
