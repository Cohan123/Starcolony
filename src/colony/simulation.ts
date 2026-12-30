/**
 * Kolonie-Simulation (reine Logik, ohne UI).
 * Gebäude: Mine, Fabrik, Kraftwerk, Lager, Wohnhaus, Hydroponik.
 * Energie ist eine bilanzierte Größe pro Tick: Überschuss >= 0 nötig,
 * damit Fabriken produzieren. Minen fördern Erz abhängig vom Feld-Erzreichtum.
 * Nahrung: Hydroponik erzeugt Nahrung, Bevölkerung isst 1/Tag; ohne Nahrung
 * kein Wachstum (und Rückgang). `dailyBalance` projiziert die Tagessalden
 * für die Kopfzeile (Erz/Güter/Nahrung/Energie) ohne Mutation.
 */
import type { LocalMap } from '../local/localMap';
import type { PlanetKind } from './zones';
import {
  PRODUCTION_DEFS, runProduction,
  type ProductionDef, type ProductionType, type ResourceId, type Stock,
} from './production';
import { surfaceLevelForElevation } from '../ui/zlevels';

export type { PlanetKind } from './zones';
export type { ProductionType, ResourceId, Stock } from './production';

/** Handelbare Waren: Erz/Güter/Nahrung plus alle Waren aus production.ts. */
export type TradeResource = ResourceId | 'food';

/** Alle handelbaren Waren in fester Reihenfolge (deterministische Planung). */
export const TRADE_RESOURCES: TradeResource[] = [
  'ore', 'goods', 'food',
  'preciousOre', 'crystals', 'sand', 'water', 'gas', 'crops',
  'metal', 'alloy', 'preciousMetal', 'chemicals', 'electronics', 'luxury',
];

/** Neue Waren (ohne Erz/Güter/Nahrung) für Routing-Sperrlisten und Anzeige. */
export const NEW_TRADE_RESOURCES: ResourceId[] = [
  'preciousOre', 'crystals', 'sand', 'water', 'gas', 'crops',
  'metal', 'alloy', 'preciousMetal', 'chemicals', 'electronics', 'luxury',
];

export type BuildingType = 'MINE' | 'FACTORY' | 'POWER_PLANT' | 'STORAGE' | 'HABITAT' | 'HYDROPONICS' | 'LOGISTICS_HUB' | 'COLONY_CENTER' | 'OUTPOST'
  | 'RES_HOUSE' | 'RES_APARTMENT' | 'RES_TOWER'
  | 'COM_KIOSK' | 'COM_STORE' | 'COM_MARKET' | 'COM_MALL'
  | 'IND_WORKSHOP' | 'IND_COMPLEX' | 'IND_HUB'
  | 'GEO_HYDRO' | 'CLIMATE_GREENHOUSE' | 'FARM' | 'ALGAE_FARM' | 'THERMAL_GREENHOUSE'
  | ProductionType;

/** Nahrungsertrag des Koloniezentrums (Hauptstadt, nur 1× pro Planet). */
export const CAPITAL_FOOD_PER_DAY = 2;
/** Nahrungsertrag je Außenposten-Kolonie (jede Kolonie ohne Koloniezentrum). */
export const OUTPOST_FOOD_PER_DAY = 1;

/** Start-Ressourcen einer neuen Kolonie (Erz/Güter/Nahrung). */
export const START_ORE = 150;
export const START_GOODS = 80;
export const START_FOOD = 100;
/** Basis-Lagerkapazität (ohne Lager-Gebäude); muss über den Startvorräten liegen. */
export const BASE_STORAGE_CAPACITY = 300;

/** Handels-Richtung einer Kolonie (nur per Logistikzentrum änderbar, s. planetNetwork). */
export interface RoutingPolicy {
  exportOre: boolean;
  exportGoods: boolean;
  importOre: boolean;
  importGoods: boolean;
  exportFood: boolean;
  importFood: boolean;
  /** Optionale Sperrlisten für die neuen Waren; fehlt = alles erlaubt. */
  blockedExport?: ResourceId[];
  blockedImport?: ResourceId[];
}

export const DEFAULT_ROUTING: RoutingPolicy = {
  exportOre: true, exportGoods: true, importOre: true, importGoods: true, exportFood: true, importFood: true,
};

/** Routing lesen, ohne den Zustand zu verändern (reine Planung/Anzeige). */
export function routingRead(s: ColonyState): RoutingPolicy {
  return { ...DEFAULT_ROUTING, ...(s.routing ?? {}) };
}

/** Routing einer Kolonie (migriert alte Stände auf Defaults). */
export function routingOf(s: ColonyState): RoutingPolicy {
  if (!s.routing) s.routing = { ...DEFAULT_ROUTING };
  else s.routing = { ...DEFAULT_ROUTING, ...s.routing };
  return s.routing;
}

/** Wirksame Richtlinien: nur mit besetztem Logistikzentrum, sonst Standard (alles erlaubt). */
export function activeRoutingRead(s: ColonyState): RoutingPolicy {
  return hasStaffedLogisticsHub(s) ? routingRead(s) : DEFAULT_ROUTING;
}

export function canExportResource(s: ColonyState, resource: TradeResource): boolean {
  const r = activeRoutingRead(s);
  if (resource === 'ore') return r.exportOre;
  if (resource === 'goods') return r.exportGoods;
  if (resource === 'food') return r.exportFood;
  return !(r.blockedExport ?? []).includes(resource);
}

export function canImportResource(s: ColonyState, resource: TradeResource): boolean {
  const r = activeRoutingRead(s);
  if (resource === 'ore') return r.importOre;
  if (resource === 'goods') return r.importGoods;
  if (resource === 'food') return r.importFood;
  return !(r.blockedImport ?? []).includes(resource);
}

/** Einen Routing-Schalter für eine neue Ware setzen (Sperrliste pflegen). */
export function setResourceRoutingAllowed(
  s: ColonyState, resource: ResourceId, dir: 'export' | 'import', allowed: boolean,
): void {
  const r = routingOf(s);
  const key = dir === 'export' ? 'blockedExport' : 'blockedImport';
  const current = r[key] ?? [];
  const next = allowed
    ? current.filter((x) => x !== resource)
    : current.includes(resource) ? current : [...current, resource];
  if (next.length) r[key] = next;
  else delete r[key];
}

/** Nahrung pro Hydroponik-Gebäude und Tag (bei Straßenverbindung). */
export const HYDRO_FOOD_PER_DAY = 6;
/** Nahrung pro Kolonist und Tag. */
export const FOOD_PER_COLONIST = 1;

export interface BuildingDef {
  type: BuildingType;
  labelDe: string;
  costOre: number;
  costGoods: number;
  energyUse: number;
  energyProduce: number;
  /** Nahrungsertrag/Tag (nur Hydroponik > 0). */
  foodProduce: number;
  /** Benötigtes Personal (Kolonisten) zum Funktionieren; 0 = passiv (Wohnhaus/Lager). */
  populationUse: number;
  storageBonus: number;
  housing: number;
  /** Grundfläche in Zellen (Breite × Höhe), Anker = Klickzelle oben-links. */
  footprintW: number;
  footprintH: number;
  /** Bautage bis zur Fertigstellung (Bauphasen: Bodenplatten → Grundgerüst → Rohbau → fertig). */
  buildDays: number;
  /** Güterproduktion/Tag (Fabrik & Industriezonen); Eingang über oreInput. */
  goodsProduce?: number;
  /** Erz-Eingang/Tag für goodsProduce. */
  oreInput?: number;
  /** Güterverbrauch/Tag für die Warenversorgung (Gewerbezonen). */
  goodsInput?: number;
  /** Arbeitsplätze (Zonengebäude); die Nachfrageberechnung nutzt diese Kapazität. */
  jobs?: number;
  /** Nur auf diesem Planetentyp baubar (s. zones.ts PlanetKind; undefined = überall). */
  requiredPlanetKind?: string;
  /** Neue Förder-/Produktionsstätte: Verweis auf den Eintrag in PRODUCTION_DEFS. */
  productionType?: ProductionType;
  description: string;
}

/** Deutsche Anzeigenamen der neuen Handelswaren (Erz/Güter sind Bestandsfelder). */
export const RESOURCE_LABELS_DE: Record<ResourceId, string> = {
  ore: 'Erz', preciousOre: 'Edelmetallerz', crystals: 'Kristalle', sand: 'Sand', water: 'Wasser', gas: 'Gas', crops: 'Nutzpflanzen',
  metal: 'Metall', alloy: 'Legierung', preciousMetal: 'Edelmetall', chemicals: 'Chemikalien', electronics: 'Elektronik',
  goods: 'Güter', luxury: 'Luxuswaren',
};

/** Anzeigenamen inklusive Nahrung für Handel/Sendungen. */
export const TRADE_RESOURCE_LABELS_DE: Record<TradeResource, string> = {
  ...RESOURCE_LABELS_DE,
  food: 'Nahrung',
};

const PLANET_KIND_LABELS_DE: Record<PlanetKind, string> = {
  ROCKY: 'Steinplanet', LAVA: 'Lava-Planet', DESERT: 'Wüstenplanet', ICE: 'Eisplanet', EARTH_LIKE: 'Erdähnlicher Planet', OCEAN: 'Ozeanplanet',
};

const PRODUCTION_INPUT_KEYS: ResourceId[] = ['ore', 'goods', 'preciousOre', 'crystals', 'sand', 'water', 'gas', 'crops', 'metal', 'alloy', 'preciousMetal', 'chemicals', 'electronics', 'luxury'];

function formatStockDe(stock: Stock): string {
  return PRODUCTION_INPUT_KEYS
    .filter((r) => (stock[r] ?? 0) > 0)
    .map((r) => `${stock[r]} ${RESOURCE_LABELS_DE[r]}`)
    .join(' + ') || '—';
}

/** Deutsche Beschreibung aus PRODUCTION_DEFS abgeleitet (keine doppelten Werte). */
function describeProductionDef(p: ProductionDef): string {
  const recipe = Object.keys(p.input).length > 0
    ? `Verarbeitet ${formatStockDe(p.input)} → ${formatStockDe(p.output)} pro Tag`
    : `Fördert ${formatStockDe(p.output)} pro Tag`;
  const yields = p.planetYield
    ? ` Ertrag je Planetentyp: ${Object.entries(p.planetYield).map(([k, f]) => `${PLANET_KIND_LABELS_DE[k as PlanetKind]} ×${f}`).join(', ')}.`
    : '';
  return `${recipe} (Grundfläche ${p.size[0]}×${p.size[1]}, ${p.workers} Arbeiter, ${p.energy} Energie, Bauzeit ${p.buildDays} Tage, Straßenverbindung nötig).${yields}`;
}

const PRODUCTION_BUILDING_DEFS: Record<ProductionType, BuildingDef> = Object.fromEntries(
  (Object.keys(PRODUCTION_DEFS) as ProductionType[]).map((pt) => {
    const p = PRODUCTION_DEFS[pt];
    const def: BuildingDef = {
      type: pt,
      labelDe: p.name,
      costOre: p.cost.ore,
      costGoods: p.cost.goods,
      energyUse: p.energy,
      energyProduce: 0,
      foodProduce: 0,
      populationUse: p.workers,
      storageBonus: 0,
      housing: 0,
      footprintW: p.size[0],
      footprintH: p.size[1],
      buildDays: p.buildDays,
      productionType: pt,
      description: describeProductionDef(p),
    };
    return [pt, def];
  }),
) as Record<ProductionType, BuildingDef>;

export const BUILDING_DEFS: Record<BuildingType, BuildingDef> = {
  ...PRODUCTION_BUILDING_DEFS,
  MINE: { type: 'MINE', labelDe: 'Mine', costOre: 10, costGoods: 5, energyUse: 2, energyProduce: 0, foodProduce: 0, populationUse: 1, storageBonus: 0, housing: 0, footprintW: 2, footprintH: 2, buildDays: 2, description: 'Fördert Erz (2×2). Benötigt Ankerfeld mit Erzreichtum ≥ 40, Straßenverbindung und 1 Arbeiter. Ertrag nach Erzreichtum: 40–59 → 3, 60–79 → 4, 80–100 → 5 Erz/Tag.' },
  FACTORY: { type: 'FACTORY', labelDe: 'Fabrik', costOre: 25, costGoods: 10, energyUse: 3, energyProduce: 0, foodProduce: 0, populationUse: 2, storageBonus: 0, housing: 0, footprintW: 4, footprintH: 4, buildDays: 4, goodsProduce: 2, oreInput: 3, jobs: 2, description: 'Verarbeitet 3 Erz → 2 Güter pro Tag (nur bei Energieüberschuss, Straßenverbindung und 2 Arbeitern). Grundfläche 4×4.' },
  POWER_PLANT: { type: 'POWER_PLANT', labelDe: 'Kraftwerk', costOre: 15, costGoods: 15, energyUse: 0, energyProduce: 12, foodProduce: 0, populationUse: 2, storageBonus: 0, housing: 0, footprintW: 4, footprintH: 4, buildDays: 3, description: 'Erzeugt 12 Energie pro Tag (braucht 2 Personal). Grundfläche 4×4.' },
  STORAGE: { type: 'STORAGE', labelDe: 'Lager', costOre: 8, costGoods: 2, energyUse: 0, energyProduce: 0, foodProduce: 0, populationUse: 0, storageBonus: 200, housing: 0, footprintW: 4, footprintH: 4, buildDays: 2, description: '+200 Lagerkapazität für Erz und Güter (passiv, ohne Personal). Grundfläche 4×4.' },
  HABITAT: { type: 'HABITAT', labelDe: 'Wohnhaus', costOre: 12, costGoods: 8, energyUse: 0, energyProduce: 0, foodProduce: 0, populationUse: 0, storageBonus: 0, housing: 10, footprintW: 1, footprintH: 1, buildDays: 2, description: 'Bietet 10 Kolonisten Wohnraum (passiv).' },
  HYDROPONICS: { type: 'HYDROPONICS', labelDe: 'Hydroponik', costOre: 18, costGoods: 8, energyUse: 2, energyProduce: 0, foodProduce: HYDRO_FOOD_PER_DAY, populationUse: 2, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 2, buildDays: 3, description: `Erzeugt ${HYDRO_FOOD_PER_DAY} Nahrung/Tag (3×2 Gewächshaus, braucht Straßenverbindung und 2 Arbeiter). Bevölkerung isst 1 Nahrung/Tag.` },
  GEO_HYDRO: { type: 'GEO_HYDRO', labelDe: 'Geothermische Hydroponik', costOre: 20, costGoods: 10, energyUse: 1, energyProduce: 0, foodProduce: 7, populationUse: 2, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 2, buildDays: 3, requiredPlanetKind: 'LAVA', description: 'Planetenspezifische Hydroponik für Lavaplaneten: 7 Nahrung/Tag, nur 1 Energie (Erdwärme), 2 Arbeiter.' },
  CLIMATE_GREENHOUSE: { type: 'CLIMATE_GREENHOUSE', labelDe: 'Klimatisiertes Gewächshaus', costOre: 22, costGoods: 10, energyUse: 4, energyProduce: 0, foodProduce: 5, populationUse: 2, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 2, buildDays: 3, requiredPlanetKind: 'DESERT', description: 'Nahrungsproduktion für Wüstenplaneten: 5 Nahrung/Tag, hoher Energiebedarf für Kühlung/Klimatisierung, 2 Arbeiter.' },
  FARM: { type: 'FARM', labelDe: 'Landwirtschaftsbetrieb', costOre: 16, costGoods: 8, energyUse: 2, energyProduce: 0, foodProduce: 10, populationUse: 3, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 2, buildDays: 3, requiredPlanetKind: 'EARTH_LIKE', description: 'Landwirtschaft auf erdähnlichen Planeten: 10 Nahrung/Tag, 3 Arbeiter (mit Straßenverbindung).' },
  ALGAE_FARM: { type: 'ALGAE_FARM', labelDe: 'Algenfarm', costOre: 20, costGoods: 10, energyUse: 2, energyProduce: 0, foodProduce: 9, populationUse: 3, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 2, buildDays: 3, requiredPlanetKind: 'OCEAN', description: 'Algenzucht auf Ozeanplaneten: 9 Nahrung/Tag, 3 Arbeiter.' },
  THERMAL_GREENHOUSE: { type: 'THERMAL_GREENHOUSE', labelDe: 'Thermisches Gewächshaus', costOre: 20, costGoods: 10, energyUse: 3, energyProduce: 0, foodProduce: 6, populationUse: 2, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 2, buildDays: 3, requiredPlanetKind: 'ICE', description: 'Beheiztes Gewächshaus für Eisplaneten: 6 Nahrung/Tag, 3 Energie (Heizung), 2 Arbeiter.' },
  LOGISTICS_HUB: { type: 'LOGISTICS_HUB', labelDe: 'Logistikzentrum', costOre: 30, costGoods: 15, energyUse: 2, energyProduce: 0, foodProduce: 0, populationUse: 1, storageBonus: 0, housing: 0, footprintW: 4, footprintH: 4, buildDays: 3, description: 'Steuert den interplanetaren Handel: Export/Import je Ressource (Erz/Güter) einstellbar, verdoppelt die Versandkapazität je Route (braucht 1 Arbeiter). Ohne besetztes Zentrum gelten die Standard-Richtlinien in Basis-Kapazität.' },
  COLONY_CENTER: { type: 'COLONY_CENTER', labelDe: 'Koloniezentrum', costOre: 20, costGoods: 10, energyUse: 0, energyProduce: 0, foodProduce: 0, populationUse: 0, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 3, buildDays: 3, description: 'Gründungsgebäude der allerersten Kolonie des Planeten und ihre Hauptstadt (nur 1× pro Planet, passiv ohne Personal): +2 Nahrung/Tag. Muss als erstes Gebäude dieser Kolonie stehen — alle anderen Gebäude werden erst danach freigeschaltet. Jede weitere Kolonie wird stattdessen über einen Außenposten gegründet. Bis zum ersten fertigen Wohnhaus deckt eine Einführungsration die Startbevölkerung (Nahrungsbilanz ±0).' },
  OUTPOST: { type: 'OUTPOST', labelDe: 'Außenposten', costOre: 10, costGoods: 5, energyUse: 0, energyProduce: 0, foodProduce: 0, populationUse: 0, storageBonus: 0, housing: 0, footprintW: 2, footprintH: 2, buildDays: 2, description: 'Gründungsgebäude jeder weiteren Kolonie, sobald der Planet eine Hauptstadt (Koloniezentrum) hat (2×2, passiv ohne Personal): +1 Nahrung/Tag. Muss als erstes Gebäude dieser Kolonie stehen — übrige Gebäude werden erst danach freigeschaltet.' },
  // --- Zonengebäude (automatisch errichtet, s. zones.ts). Stufe 1 = Provisorisch, 2 = Etabliert, 3 = Fortgeschritten, 4 = Hochwertig. ---
  RES_HOUSE: { type: 'RES_HOUSE', labelDe: 'Familienhaus (Zone)', costOre: 16, costGoods: 10, energyUse: 1, energyProduce: 0, foodProduce: 0, populationUse: 0, storageBonus: 0, housing: 24, footprintW: 2, footprintH: 2, buildDays: 3, jobs: 0, description: 'Automatisch errichtetes Wohnhaus der 2. Stufe in Wohnzonen: +24 Wohnraum (passiv), braucht 1 Energie zur Versorgung.' },
  RES_APARTMENT: { type: 'RES_APARTMENT', labelDe: 'Wohnblock (Zone)', costOre: 30, costGoods: 18, energyUse: 2, energyProduce: 0, foodProduce: 0, populationUse: 0, storageBonus: 0, housing: 40, footprintW: 3, footprintH: 3, buildDays: 4, jobs: 0, description: 'Automatisch errichtetes Mehrfamilienhaus der 3. Stufe in Wohnzonen: +40 Wohnraum (passiv), braucht 2 Energie.' },
  RES_TOWER: { type: 'RES_TOWER', labelDe: 'Wohnturm (Zone)', costOre: 45, costGoods: 25, energyUse: 3, energyProduce: 0, foodProduce: 0, populationUse: 0, storageBonus: 0, housing: 64, footprintW: 3, footprintH: 3, buildDays: 5, jobs: 0, description: 'Automatisch errichteter Wohnturm der 4. Stufe in Wohnzonen: +64 Wohnraum (passiv), braucht 3 Energie und gute Versorgung.' },
  COM_KIOSK: { type: 'COM_KIOSK', labelDe: 'Kiosk (Zone)', costOre: 6, costGoods: 3, energyUse: 1, energyProduce: 0, foodProduce: 0, populationUse: 1, storageBonus: 0, housing: 0, footprintW: 1, footprintH: 1, buildDays: 2, goodsInput: 0, jobs: 1, description: 'Automatischer Kiosk der 1. Stufe in Gewerbezonen: 1 Arbeitsplatz, versorgt Bevölkerung mit Waren des täglichen Bedarfs (kein Güterverbrauch).' },
  COM_STORE: { type: 'COM_STORE', labelDe: 'Laden (Zone)', costOre: 12, costGoods: 6, energyUse: 1, energyProduce: 0, foodProduce: 0, populationUse: 2, storageBonus: 0, housing: 0, footprintW: 2, footprintH: 2, buildDays: 3, goodsInput: 1, jobs: 2, description: 'Automatischer Laden der 2. Stufe in Gewerbezonen: 2 Arbeitsplätze, verbraucht 1 Gut/Tag zur Warenversorgung.' },
  COM_MARKET: { type: 'COM_MARKET', labelDe: 'Markt (Zone)', costOre: 20, costGoods: 10, energyUse: 2, energyProduce: 0, foodProduce: 0, populationUse: 3, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 2, buildDays: 3, goodsInput: 1, jobs: 3, description: 'Automatischer Markt der 3. Stufe in Gewerbezonen: 3 Arbeitsplätze, verbraucht 1 Gut/Tag zur Warenversorgung.' },
  COM_MALL: { type: 'COM_MALL', labelDe: 'Einkaufszentrum (Zone)', costOre: 30, costGoods: 15, energyUse: 3, energyProduce: 0, foodProduce: 0, populationUse: 4, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 3, buildDays: 4, goodsInput: 2, jobs: 4, description: 'Automatisches Einkaufszentrum der 4. Stufe in Gewerbezonen: 4 Arbeitsplätze, verbraucht 2 Güter/Tag, braucht gute Versorgung.' },
  IND_WORKSHOP: { type: 'IND_WORKSHOP', labelDe: 'Werkstatt (Zone)', costOre: 12, costGoods: 6, energyUse: 1, energyProduce: 0, foodProduce: 0, populationUse: 1, storageBonus: 0, housing: 0, footprintW: 2, footprintH: 2, buildDays: 2, goodsProduce: 1, oreInput: 2, jobs: 1, description: 'Automatische Werkstatt der 1. Stufe in Industriezonen: 1 Gut/Tag aus 2 Erz/Tag (mit Mine im selben Straßennetz).' },
  IND_COMPLEX: { type: 'IND_COMPLEX', labelDe: 'Industriekomplex (Zone)', costOre: 35, costGoods: 18, energyUse: 3, energyProduce: 0, foodProduce: 0, populationUse: 3, storageBonus: 0, housing: 0, footprintW: 3, footprintH: 3, buildDays: 4, goodsProduce: 4, oreInput: 5, jobs: 3, description: 'Automatischer Industriekomplex der 3. Stufe in Industriezonen: 4 Güter/Tag aus 5 Erz/Tag.' },
  IND_HUB: { type: 'IND_HUB', labelDe: 'Industriehub (Zone)', costOre: 50, costGoods: 25, energyUse: 4, energyProduce: 0, foodProduce: 0, populationUse: 4, storageBonus: 0, housing: 0, footprintW: 4, footprintH: 4, buildDays: 5, goodsProduce: 6, oreInput: 7, jobs: 4, description: 'Automatischer Industriehub der 4. Stufe in Industriezonen: 6 Güter/Tag aus 7 Erz/Tag, braucht gute Energie- und Rohstoffversorgung.' },
};

/** Minen-Ertrag je Tag nach Anker-Erzreichtum (40–59: 3, 60–79: 4, 80–100: 5). Einzige Definition für Tick, Tagesbilanz und Statusanzeige. */
export function mineYieldPerDay(oreRichness: number): number {
  if (oreRichness >= 80) return 5;
  if (oreRichness >= 60) return 4;
  return 3;
}

// ---------- Forschung (minimale Erweiterung: je Kolonie erforschbare Technologien) ----------

export interface ResearchDef {
  id: string;
  labelDe: string;
  description: string;
  costOre: number;
  costGoods: number;
}

export const RESEARCH_DEFS: ResearchDef[] = [
  { id: 'optimized_hydroponics', labelDe: 'Optimierte Hydroponik', description: '+20 % Produktion aller Hydroponik-Gebäude (Hydroponik & Geothermische Hydroponik).', costOre: 30, costGoods: 15 },
  { id: 'optimized_crops', labelDe: 'Genetisch optimierte Nutzpflanzen', description: '+20 % Produktion der Landwirtschaftsbetriebe.', costOre: 30, costGoods: 15 },
  { id: 'automated_food', labelDe: 'Automatisierte Nahrungsproduktion', description: '−1 benötigter Arbeiter bei allen Nahrungsgebäuden (mind. 0).', costOre: 60, costGoods: 30 },
  { id: 'efficient_climate', labelDe: 'Effiziente Klimatisierung', description: '−1 Energieverbrauch bei Wüsten- und Eis-Gewächshäusern.', costOre: 40, costGoods: 20 },
  { id: 'industrial_algae', labelDe: 'Industrielle Algenzucht', description: '+20 % Produktion der Algenfarmen.', costOre: 30, costGoods: 15 },
];

export function hasResearch(s: ColonyState, id: string): boolean {
  return (s.research ?? []).includes(id);
}

/** Personalbedarf inkl. Forschung (Automatisierung −1 bei Nahrungsgebäuden). */
export function effectivePopulationUse(s: ColonyState, b: PlacedBuilding): number {
  const def = BUILDING_DEFS[b.type];
  if (def.foodProduce && hasResearch(s, 'automated_food')) return Math.max(0, def.populationUse - 1);
  return def.populationUse;
}

/** Energieverbrauch inkl. Forschung (effiziente Klimatisierung −1 bei Wüsten-/Eis-Gewächshäusern). */
export function effectiveEnergyUse(s: ColonyState, b: PlacedBuilding): number {
  const def = BUILDING_DEFS[b.type];
  const climate = b.type === 'CLIMATE_GREENHOUSE' || b.type === 'THERMAL_GREENHOUSE';
  if (climate && hasResearch(s, 'efficient_climate')) return Math.max(0, def.energyUse - 1);
  return def.energyUse;
}

/** Effektive Nahrungsproduktion eines Gebäudes inkl. Forschung (+20 %-Technologien). */
export function effectiveFoodProduce(s: ColonyState, b: PlacedBuilding): number {
  const def = BUILDING_DEFS[b.type];
  if (!def.foodProduce) return 0;
  let mult = 1;
  if (hasResearch(s, 'optimized_hydroponics') && (b.type === 'HYDROPONICS' || b.type === 'GEO_HYDRO')) mult = 1.2;
  if (hasResearch(s, 'optimized_crops') && b.type === 'FARM') mult = 1.2;
  if (hasResearch(s, 'industrial_algae') && b.type === 'ALGAE_FARM') mult = 1.2;
  return def.foodProduce * mult;
}

/** Zufriedenheit 0–100 (Alt-Stände ohne Feld: 80). */
export function satisfactionOf(s: ColonyState): number {
  return Math.max(0, Math.min(100, Math.round(s.satisfaction ?? 80)));
}

export function hasColonyCenter(s: ColonyState): boolean {
  return s.buildings.some((b) => b.type === 'COLONY_CENTER');
}

export function hasOutpost(s: ColonyState): boolean {
  return s.buildings.some((b) => b.type === 'OUTPOST');
}

/** Gründungsgebäude einer Kolonie: Koloniezentrum (Hauptstadt) oder Außenposten. */
export function hasFoundingBuilding(s: ColonyState): boolean {
  return hasColonyCenter(s) || hasOutpost(s);
}

/**
 * Pflicht-Erstgebäude einer noch unfundierten Kolonie: ohne Hauptstadt
 * auf dem Planeten das Koloniezentrum, sonst der Außenposten.
 * `null`, sobald die Kolonie ihr Gründungsgebäude hat.
 */
export function foundingRequiredFor(s: ColonyState, planetHasCapital: boolean): BuildingType | null {
  if (hasFoundingBuilding(s)) return null;
  return planetHasCapital ? 'OUTPOST' : 'COLONY_CENTER';
}

/**
 * Einführungsration: Die Kolonie startet mit Nahrungsbilanz ±0 — die
 * Gründungsration deckt exakt die Startbevölkerung (6 Kolonisten × 1),
 * bis das erste Wohnhaus (nach der Basisunterkunft für 6) fertig ist.
 * Danach gilt die normale passive Basis (fertige Hauptstadt +2, sonst +1)
 * und weiteres Wachstum muss per Hydroponik ernährt werden.
 */
export const INTRO_RATION_FOOD_PER_DAY = 6;

export function passiveFoodBonus(s: ColonyState): number {
  const hasFinishedHabitat = s.buildings.some((b) => b.type === 'HABITAT' && !isUnderConstruction(b));
  if (!hasFinishedHabitat) return INTRO_RATION_FOOD_PER_DAY;
  const centerFinished = s.buildings.some((b) => b.type === 'COLONY_CENTER' && !isUnderConstruction(b));
  return centerFinished ? CAPITAL_FOOD_PER_DAY : OUTPOST_FOOD_PER_DAY;
}

export function hasLogisticsHub(s: ColonyState): boolean {
  return s.buildings.some((b) => b.type === 'LOGISTICS_HUB');
}

/** Personal-Zuteilung: Backbone zuerst (Energie/Nahrung), dann Förderung/Produktion/Logistik. */
const STAFF_PRIORITY: Record<BuildingType, number> = {
  POWER_PLANT: 0, HYDROPONICS: 1, GEO_HYDRO: 1, CLIMATE_GREENHOUSE: 1, FARM: 1, ALGAE_FARM: 1, THERMAL_GREENHOUSE: 1,
  MINE: 2, PRECIOUS_MINE: 2, CRYSTAL_MINE: 2, SAND_PIT: 2, WATER_EXTRACTOR: 2, GAS_EXTRACTOR: 2, PLANTATION: 2,
  FACTORY: 3, IND_WORKSHOP: 3, IND_COMPLEX: 3, IND_HUB: 3,
  SMELTER: 3, ALLOY_WORKS: 3, PRECIOUS_REFINERY: 3, CHEMICAL_PLANT: 3, ELECTRONICS_PLANT: 3, CONSUMER_FACTORY: 3, LUXURY_WORKSHOP: 3,
  LOGISTICS_HUB: 4, COM_KIOSK: 4, COM_STORE: 4, COM_MARKET: 4, COM_MALL: 4, STORAGE: 5,
  HABITAT: 6, RES_HOUSE: 6, RES_APARTMENT: 6, RES_TOWER: 6, COLONY_CENTER: 6, OUTPOST: 6,
};

/**
 * Gebäude mit vollständig zugeteiltem Personal (deterministisch:
 * Priorität Kraftwerk → Hydroponik → Mine → Fabrik → Logistik, dann
 * Bau-Reihenfolge). Gebäude mit Bedarf 0 (Wohnhaus/Lager) zählen als besetzt.
 */
export function staffedBuildingIds(s: ColonyState): Set<number> {
  let workers = s.population;
  const staffed = new Set<number>();
  const ordered = [...s.buildings].sort((a, b) =>
    (STAFF_PRIORITY[a.type] - STAFF_PRIORITY[b.type]) || (a.id - b.id));
  for (const b of ordered) {
    if (isUnderConstruction(b)) continue; // Baustelle: noch kein Personal, keine Arbeit
    const need = effectivePopulationUse(s, b);
    if (need === 0 || workers >= need) {
      staffed.add(b.id);
      workers -= need;
    }
  }
  return staffed;
}

export function isStaffed(s: ColonyState, buildingId: number): boolean {
  return staffedBuildingIds(s).has(buildingId);
}

export function hasStaffedLogisticsHub(s: ColonyState): boolean {
  const staffed = staffedBuildingIds(s);
  return s.buildings.some((b) => b.type === 'LOGISTICS_HUB' && staffed.has(b.id));
}

export function staffingSummary(s: ColonyState): { required: number; assigned: number; unstaffed: PlacedBuilding[]; free: number } {
  const staffed = staffedBuildingIds(s);
  let required = 0;
  let assigned = 0;
  for (const b of s.buildings) {
    required += effectivePopulationUse(s, b);
    if (staffed.has(b.id)) assigned += effectivePopulationUse(s, b);
  }
  return {
    required,
    assigned,
    unstaffed: s.buildings.filter((b) => effectivePopulationUse(s, b) > 0 && !staffed.has(b.id)),
    /** Kolonisten ohne Arbeitsplatz (Bevölkerung minus zugeteiltes Personal). */
    free: Math.max(0, s.population - assigned),
  };
}

/** Freie Kolonisten: Bevölkerung ohne zugeteilte Arbeit (s. staffingSummary). */
export function freeColonists(s: ColonyState): number {
  return staffingSummary(s).free;
}

export interface PlacedBuilding {
  id: number;
  type: BuildingType;
  x: number;
  y: number;
  /** Verbleibende Bautage bis zur Fertigstellung (undefined/0 = fertig; fehlt in Alt-Ständen). */
  constructionRemaining?: number;
  /** Rotation in Vierteldrehungen (0–3, per R-Taste beim Platzieren). */
  rotation?: number;
  /** Zonensystem: Zone dieses Gebäudes (undefined = manuell platziert). */
  zone?: 'RESIDENTIAL' | 'COMMERCIAL' | 'INDUSTRIAL';
  /** Entwicklungsstufe 1–4 in seiner Zone. */
  zoneLevel?: number;
  /** Aufeinanderfolgende Tage mit erfüllten Aufstiegsvoraussetzungen. */
  upgradeTimer?: number;
  /** Aufeinanderfolgende Tage mit schlechter Versorgung/fehlender Nachfrage. */
  downgradeTimer?: number;
}

/** Bauphasen: 0 Bodenplatten, 1 Grundgerüst, 2 Rohbau, 3 fertig. */
export type ConstructionStage = 0 | 1 | 2 | 3;
export const CONSTRUCTION_STAGE_LABELS_DE: Record<ConstructionStage, string> = {
  0: 'Bodenplatten',
  1: 'Grundgerüst',
  2: 'Rohbau',
  3: 'Fertig',
};

/** Gebäude im Bau? (Alt-Stände ohne Feld gelten als fertig.) */
export function isUnderConstruction(b: PlacedBuilding): boolean {
  return (b.constructionRemaining ?? 0) > 0;
}

export function constructionStage(b: PlacedBuilding): ConstructionStage {
  const remaining = b.constructionRemaining ?? 0;
  if (remaining <= 0) return 3;
  const total = BUILDING_DEFS[b.type].buildDays;
  if (remaining >= total) return 0;
  return remaining > total / 3 ? 1 : 2;
}

/** Alle Gebäude sofort fertigstellen (Tests/Debug). */
export function finishConstruction(s: ColonyState): void {
  for (const b of s.buildings) b.constructionRemaining = 0;
}

export interface RoadCell {
  x: number;
  y: number;
}

export interface ManualRoute {
  id: number;
  fromId: number;
  toId: number;
}

export interface ColonyState {
  /** Benutzerdefinierter Koloniename (Verwaltung); fehlt = „Kolonie N“. */
  name?: string;
  tick: number;
  ore: number;
  goods: number;
  /** Nahrung (Lager-Deckel wie Erz/Güter). Fehlt in alten Ständen → Startvorrat beim Migrieren. */
  food: number;
  /** Neue Waren (fehlendes Feld in Alt-Ständen = 0); Erz/Güter bleiben in `ore`/`goods`. */
  stock?: Partial<Record<ResourceId, number>>;
  population: number;
  buildings: PlacedBuilding[];
  /** Straßen-Zellen (1×1, Kosten in `ROAD_COST_ORE`). Ältere Spielstände: Feld fehlt → wird per `roadList` migriert. */
  roads: RoadCell[];
  /** Schienen-Zellen (1×1, Kosten in `RAIL_COST_ORE`, inkl. Brücken); fehlt in Alt-Ständen. */
  rails?: RoadCell[];
  /**
   * Interplanetare Anbindung dieser Kolonie (wird beim Laden/Landen nach
   * `planetNetwork.ts` gesetzt; fehlt in alten Spielständen). Grundlage der
   * Tor-Routen (Transporte laufen über `runTradeDay` vor dem Tick).
   */
  planetNetwork?: { connectedColonies: number; seed: number };
  /** Handels-Richtlinien (Logistikzentrum); Defaults s. DEFAULT_ROUTING. */
  routing?: RoutingPolicy;
  /** Energiebonus aus Orbit-Infrastruktur (z. B. Orbitalsolarpark), je Kolonie. */
  orbitalEnergyBonus?: number;
  /** Zufriedenheit der Bevölkerung 0–100 (Alt-Stände: 80). Sinkt bei Notrationierung. */
  satisfaction?: number;
  /** Notrationierung aktiv (Nahrungsverbrauch halbiert). */
  emergencyRationing?: boolean;
  /** Aufeinanderfolgende Tage in Notrationierung. */
  rationingDays?: number;
  /** Erforschte Technologien (IDs, s. RESEARCH_DEFS); fehlt in Alt-Ständen. */
  research?: string[];
  /** Ausgewiesene Zonen (Grundstücke) dieser Kolonie; fehlt in Alt-Ständen. */
  zones?: Array<{ x: number; y: number; type: 'RESIDENTIAL' | 'COMMERCIAL' | 'INDUSTRIAL' }>;
  /** Manuell angelegte Logistikrouten (Gebäude-IDs) — Fahrten zusätzlich zu Auto-Paaren. */
  manualRoutes?: ManualRoute[];
  nextRouteId?: number;
  nextBuildingId: number;
}

/** Kosten pro Straßen-Zelle (Erz). */
export const ROAD_COST_ORE = 1;

/** Anzeigename einer Kolonie: benutzerdefiniert oder „Kolonie <Index+1>“. */
export function colonyDisplayName(s: ColonyState, index?: number): string {
  const n = s.name?.trim();
  return n ? n : `Kolonie ${(index ?? 0) + 1}`;
}

/** Namen setzen (bereinigt: Steuerzeichen raus, trim, max. 40 Zeichen; leer löscht). Rückgabe: bereinigter Name oder ''. */
export function setColonyName(s: ColonyState, raw: string): string {
  const clean = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40);
  if (clean) s.name = clean;
  else delete s.name;
  return clean;
}

export function newColony(): ColonyState {
  return { tick: 0, ore: START_ORE, goods: START_GOODS, food: START_FOOD, population: 6, buildings: [], roads: [], manualRoutes: [], nextRouteId: 1, nextBuildingId: 1 };
}

export function manualRoutes(s: ColonyState): ManualRoute[] {
  if (!Array.isArray(s.manualRoutes)) s.manualRoutes = [];
  return s.manualRoutes;
}

export type RouteError = 'SAME_BUILDING' | 'NOT_FOUND' | 'DUPLICATE' | 'NO_ROAD_PATH';

export function addManualRoute(
  s: ColonyState, fromId: number, toId: number,
  hasPath: (from: PlacedBuilding, to: PlacedBuilding) => boolean,
): { ok: true; route: ManualRoute } | { ok: false; error: RouteError } {
  const from = s.buildings.find((b) => b.id === fromId);
  const to = s.buildings.find((b) => b.id === toId);
  if (!from || !to) return { ok: false, error: 'NOT_FOUND' };
  if (fromId === toId) return { ok: false, error: 'SAME_BUILDING' };
  if (manualRoutes(s).some((r) => r.fromId === fromId && r.toId === toId)) {
    return { ok: false, error: 'DUPLICATE' };
  }
  if (!hasPath(from, to)) return { ok: false, error: 'NO_ROAD_PATH' };
  const route: ManualRoute = { id: s.nextRouteId ?? (s.nextRouteId = 1), fromId, toId };
  s.nextRouteId = (s.nextRouteId ?? 1) + 1;
  manualRoutes(s).push(route);
  return { ok: true, route };
}

export function removeManualRoute(s: ColonyState, routeId: number): boolean {
  const list = manualRoutes(s);
  const idx = list.findIndex((r) => r.id === routeId);
  if (idx < 0) return false;
  list.splice(idx, 1);
  return true;
}

/** Nahrung (migriert alte Spielstände ohne `food`-Feld auf den Startvorrat). */
export function foodOf(s: ColonyState): number {
  if (typeof s.food !== 'number') s.food = START_FOOD;
  return s.food;
}

/** Gemeinsamer Bestands-Zugriff (lesen): Erz/Güter/Nahrung und neue Waren aus `stock` (fehlt = 0). */
export function getStock(s: ColonyState, resource: TradeResource): number {
  if (resource === 'ore') return s.ore;
  if (resource === 'goods') return s.goods;
  if (resource === 'food') return typeof s.food === 'number' ? s.food : START_FOOD;
  return s.stock?.[resource] ?? 0;
}

/** Gemeinsamer Bestands-Zugriff (schreiben): kapselt Felder und `stock`. */
export function setStock(s: ColonyState, resource: TradeResource, value: number): void {
  if (resource === 'ore') { s.ore = value; return; }
  if (resource === 'goods') { s.goods = value; return; }
  if (resource === 'food') { s.food = value; return; }
  if (!s.stock) s.stock = {};
  s.stock[resource] = value;
}

/** Bestand einer Ware (Alt-API für ResourceId; nutzt den gemeinsamen Zugriff). */
export function stockOf(s: ColonyState, resource: ResourceId): number {
  return getStock(s, resource);
}

/** Deterministischer Tick-Hash für Handels-Ereignisse (kein Math.random). */
export function hashTick(seed: number, tick: number): number {
  let h = (seed ^ Math.imul(tick + 1, 2654435761)) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Straßenliste (migriert alte Spielstände ohne `roads`-Feld). */
export function roadList(s: ColonyState): RoadCell[] {
  if (!Array.isArray(s.roads)) s.roads = [];
  return s.roads;
}

export function roadAt(s: ColonyState, x: number, y: number): boolean {
  return roadList(s).some((r) => r.x === x && r.y === y);
}

export function railList(s: ColonyState): RoadCell[] {
  if (!Array.isArray(s.rails)) s.rails = [];
  return s.rails;
}

export function railAt(s: ColonyState, x: number, y: number): boolean {
  return railList(s).some((r) => r.x === x && r.y === y);
}

/** Kosten pro Schienen-Zelle (Erz). */
export const RAIL_COST_ORE = 2;
/** Maximale Brücken-Spannweite in Feldern (über Fluss/Schlucht). */
export const MAX_BRIDGE_SPAN = 2;

/** Schlucht-Zelle: Landzelle ≥2 Ebenen unter ihrem höchsten 4-Nachbarn (Tiefenzelle zwischen Hochflächen). */
export function isCanyonCell(local: LocalMap, x: number, y: number): boolean {
  const tile = local.tiles[y * local.width + x];
  if (tile.water !== 'NONE') return false;
  const lvl = surfaceLevelForElevation(tile.elevation);
  let maxNeighbor = -Infinity;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= local.width || ny >= local.height) continue;
    maxNeighbor = Math.max(maxNeighbor, surfaceLevelForElevation(local.tiles[ny * local.width + nx].elevation));
  }
  return maxNeighbor - lvl >= 2;
}

/** Brückenfähig: Flusszelle (kein See/Ozean) oder Schluchtzelle. */
export function isBridgeableCell(local: LocalMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= local.width || y >= local.height) return false;
  const tile = local.tiles[y * local.width + x];
  return tile.water === 'RIVER' || isCanyonCell(local, x, y);
}

function bridgeRun(local: LocalMap, x: number, y: number, dx: number, dy: number): { len: number; bounded: boolean } {
  let len = 0;
  let bounded = true;
  for (const sign of [-1, 1] as const) {
    let cx = x, cy = y;
    for (;;) {
      cx += dx * sign; cy += dy * sign;
      if (cx < 0 || cy < 0 || cx >= local.width || cy >= local.height) { bounded = false; break; }
      if (!isBridgeableCell(local, cx, cy)) break;
      len++;
    }
  }
  return { len: len + 1, bounded };
}

/**
 * Darf hier eine Brücke entstehen? Die Zelle muss brückenfähig sein und die
 * durchgehende Wasser-/Schluchtstrecke in mindestens einer Achse darf
 * höchstens MAX_BRIDGE_SPAN (2) Felder betragen und auf beiden Seiten an
 * Nicht-Brücken-Gelände enden (Brücke ins Nichts/Kartenrand unzulässig).
 */
export function canBridgeAt(local: LocalMap, x: number, y: number): boolean {
  if (!isBridgeableCell(local, x, y)) return false;
  const horiz = bridgeRun(local, x, y, 1, 0);
  if (horiz.bounded && horiz.len <= MAX_BRIDGE_SPAN) return true;
  const vert = bridgeRun(local, x, y, 0, 1);
  return vert.bounded && vert.len <= MAX_BRIDGE_SPAN;
}

export type RoadPlacementError = 'OUT_OF_BOUNDS' | 'OCCUPIED' | 'WATER' | 'ALREADY_ROAD' | 'INSUFFICIENT_ORE' | 'BRIDGE_TOO_LONG';

export type RoadPlacementResult =
  | { ok: true }
  | { ok: false; error: RoadPlacementError };

/** Eine Straßen-Zelle bauen (auf Land, ohne Gebäude, noch keine Straße). */
export function placeRoad(s: ColonyState, local: LocalMap, x: number, y: number): RoadPlacementResult {
  if (x < 0 || y < 0 || x >= local.width || y >= local.height) return { ok: false, error: 'OUT_OF_BOUNDS' };
  if (buildingAtCell(s, x, y)) return { ok: false, error: 'OCCUPIED' };
  if (isBridgeableCell(local, x, y)) {
    if (!canBridgeAt(local, x, y)) return { ok: false, error: 'BRIDGE_TOO_LONG' };
  } else if (local.tiles[y * local.width + x].water !== 'NONE') {
    return { ok: false, error: 'WATER' };
  }
  if (roadAt(s, x, y) || railAt(s, x, y)) return { ok: false, error: 'ALREADY_ROAD' };
  if (s.ore < ROAD_COST_ORE) return { ok: false, error: 'INSUFFICIENT_ORE' };
  s.ore -= ROAD_COST_ORE;
  roadList(s).push({ x, y });
  return { ok: true };
}

/** Eine Schienen-Zelle bauen (gleiche Regeln wie Straße, inkl. Brücken; Kosten RAIL_COST_ORE). */
export function placeRail(s: ColonyState, local: LocalMap, x: number, y: number): RoadPlacementResult {
  if (x < 0 || y < 0 || x >= local.width || y >= local.height) return { ok: false, error: 'OUT_OF_BOUNDS' };
  if (buildingAtCell(s, x, y)) return { ok: false, error: 'OCCUPIED' };
  if (isBridgeableCell(local, x, y)) {
    if (!canBridgeAt(local, x, y)) return { ok: false, error: 'BRIDGE_TOO_LONG' };
  } else if (local.tiles[y * local.width + x].water !== 'NONE') {
    return { ok: false, error: 'WATER' };
  }
  if (roadAt(s, x, y) || railAt(s, x, y)) return { ok: false, error: 'ALREADY_ROAD' };
  if (s.ore < RAIL_COST_ORE) return { ok: false, error: 'INSUFFICIENT_ORE' };
  s.ore -= RAIL_COST_ORE;
  railList(s).push({ x, y });
  return { ok: true };
}

export function removeRoad(s: ColonyState, x: number, y: number): boolean {
  const list = roadList(s);
  const idx = list.findIndex((r) => r.x === x && r.y === y);
  if (idx < 0) return false;
  list.splice(idx, 1);
  return true;
}

/**
 * Straßen-Netzwerk: Gebäude sind verbunden, wenn man über Straßen-Zellen
 * und direkt berührende Gebäude-Grundflächen (4-Nachbarschaft) von einem
 * zum anderen laufen kann. `connected` = Gebäude in Komponenten mit
 * mindestens einem weiteren Gebäude. Energie/Lager sind davon unabhängig
 * (Netz/Depot global) — nur der Waren-/Ressourcenaustausch braucht Straßen:
 * Minen fördern nur angebunden, Fabriken nur mit erreichbarer Mine,
 * Bevölkerung wächst nur in angebundenen Wohnhäusern.
 */
export function roadComponents(s: ColonyState): {
  connected: Set<number>;
  componentOf: Map<number, number>;
  components: Map<number, number[]>;
} {
  const componentOf = new Map<number, number>();
  const components = new Map<number, number[]>();
  const connected = new Set<number>();
  const roadSet = new Set([...roadList(s), ...railList(s)].map((r) => `${r.x},${r.y}`));
  const buildingAt = new Map<string, PlacedBuilding>();
  for (const b of s.buildings) {
    for (const c of footprintCells(b.type, b.x, b.y, b.rotation)) buildingAt.set(`${c.x},${c.y}`, b);
  }
  const passable = (x: number, y: number): boolean =>
    roadSet.has(`${x},${y}`) || buildingAt.has(`${x},${y}`);

  let compId = 0;
  const seenBuildings = new Set<number>();
  for (const start of s.buildings) {
    if (seenBuildings.has(start.id)) continue;
    // BFS über begehbare Zellen (Straßen + Grundflächen).
    const members: number[] = [];
    const visited = new Set<string>();
    const queue: Array<{ x: number; y: number }> = footprintCells(start.type, start.x, start.y, start.rotation);
    for (const c of queue) visited.add(`${c.x},${c.y}`);
    while (queue.length) {
      const cur = queue.shift()!;
      const b = buildingAt.get(`${cur.x},${cur.y}`);
      if (b && !members.includes(b.id)) members.push(b.id);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = cur.x + dx, ny = cur.y + dy;
        const key = `${nx},${ny}`;
        if (!visited.has(key) && passable(nx, ny)) {
          visited.add(key);
          queue.push({ x: nx, y: ny });
        }
      }
    }
    for (const id of members) {
      seenBuildings.add(id);
      componentOf.set(id, compId);
      if (members.length >= 2) connected.add(id);
    }
    components.set(compId, members);
    compId++;
  }
  return { connected, componentOf, components };
}

export function storageCapacity(s: ColonyState): number {
  return BASE_STORAGE_CAPACITY + s.buildings.reduce((sum, b) => sum + (isUnderConstruction(b) ? 0 : BUILDING_DEFS[b.type].storageBonus), 0);
}

export function housingCapacity(s: ColonyState): number {
  return 6 + s.buildings.reduce((sum, b) => sum + (isUnderConstruction(b) ? 0 : BUILDING_DEFS[b.type].housing), 0);
}

export function energyBalance(s: ColonyState): { produced: number; used: number; net: number } {
  // Nur besetzte Gebäude erzeugen/verbrauchern Energie.
  const staffed = staffedBuildingIds(s);
  let produced = 0, used = 0;
  for (const b of s.buildings) {
    if (!staffed.has(b.id)) continue;
    produced += BUILDING_DEFS[b.type].energyProduce;
    used += effectiveEnergyUse(s, b);
  }
  produced += s.orbitalEnergyBonus ?? 0;
  return { produced, used, net: produced - used };
}

export type PlacementError =
  | 'OUT_OF_BOUNDS' | 'OCCUPIED' | 'WATER' | 'INSUFFICIENT_ORE'
  | 'INSUFFICIENT_GOODS' | 'MINE_NEEDS_ORE' | 'COLONY_CENTER_EXISTS'
  | 'NEEDS_COLONY_CENTER' | 'NEEDS_OUTPOST' | 'OUTPOST_EXISTS' | 'WRONG_PLANET';

/** Planet-Kontext für die Gründungsregel (nur vom Spiel gesetzt, s. main.ts). */
export interface PlacementContext {
  /** Existiert auf dem Planeten schon eine Hauptstadt (Koloniezentrum)? */
  planetHasCapital: boolean;
  /** Planetentyp (s. zones.ts); planetenspezifische Nahrungsgebäude nur auf passenden Planeten. */
  planetKind?: string;
  /** Gewünschte Rotation in Vierteldrehungen (0–3). */
  rotation?: number;
}

export type PlacementResult =
  | { ok: true; building: PlacedBuilding }
  | { ok: false; error: PlacementError };

/** Grundflächen-Maße inkl. Rotation (ungerade Vierteldrehungen tauschen Breite/Höhe). */
export function footprintDimsFor(type: BuildingType, rotation = 0): { w: number; h: number } {
  const def = BUILDING_DEFS[type];
  const odd = (((rotation % 4) + 4) % 4) % 2 === 1;
  return odd ? { w: def.footprintH, h: def.footprintW } : { w: def.footprintW, h: def.footprintH };
}

/** Nächste Rotation (R-Taste): Vierteldrehung weiter, normalisiert auf 0–3. */
export function rotateQuarterTurns(current: number | undefined): number {
  return ((((current ?? 0) % 4) + 4) % 4 + 1) % 4;
}

/** Zellen der Grundfläche eines Gebäudetyps an Anker (x,y) (oben-links), inkl. Rotation. */
export function footprintCells(type: BuildingType, x: number, y: number, rotation = 0): Array<{ x: number; y: number }> {
  const { w, h } = footprintDimsFor(type, rotation);
  const cells: Array<{ x: number; y: number }> = [];
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) cells.push({ x: x + dx, y: y + dy });
  }
  return cells;
}

/** Gebäude, dessen Grundfläche die Zelle (x,y) enthält (Abriss per Klick irgendwo auf der Fläche). */
export function buildingAtCell(s: ColonyState, x: number, y: number): PlacedBuilding | undefined {
  return s.buildings.find((b) => footprintCells(b.type, b.x, b.y, b.rotation).some((c) => c.x === x && c.y === y));
}

/**
 * Platzierungsprüfung ohne Mutation (für Vorschau in der UI):
 * Grundfläche komplett im Kartenbereich, alle Zellen Land + unbelegt,
 * Mine-Anker mit Erz ≥ 40, Kosten gedeckt. Reihenfolge der Fehler wie
 * bisher: Bounds → Occupied → Water → Mine → Kosten.
 */
/**
 * Erster freier Bauplatz für einen Gebäudetyp auf der lokalen Karte
 * (für die automatische Bebauung aus der Kolonieverwaltung):
 * Grundfläche komplett auf Land, ohne Gebäude/Straße/Wasser; Mine nur mit Erz ≥ 40 am Anker.
 */
export function findFreeBuildSpot(
  s: ColonyState, local: LocalMap, type: BuildingType, rotation = 0,
): { x: number; y: number } | null {
  const { w, h } = footprintDimsFor(type, rotation);
  const roadSet = new Set([...roadList(s), ...railList(s)].map((r) => `${r.x},${r.y}`));
  for (let y = 0; y + h <= local.height; y++) {
    for (let x = 0; x + w <= local.width; x++) {
      if (type === 'MINE' && local.tiles[y * local.width + x].oreRichness < 40) continue;
      let ok = true;
      for (let dy = 0; dy < h && ok; dy++) {
        for (let dx = 0; dx < w; dx++) {
          const cx = x + dx, cy = y + dy;
          if (local.tiles[cy * local.width + cx].water !== 'NONE') { ok = false; break; }
          if (roadSet.has(`${cx},${cy}`)) { ok = false; break; }
          if (buildingAtCell(s, cx, cy)) { ok = false; break; }
        }
      }
      if (ok) return { x, y };
    }
  }
  return null;
}

export function validatePlacement(
  s: ColonyState, local: LocalMap, type: BuildingType, x: number, y: number,
  ctx?: PlacementContext,
): PlacementError | null {
  const def = BUILDING_DEFS[type];
  const dims = footprintDimsFor(type, ctx?.rotation ?? 0);
  if (x < 0 || y < 0 || x + dims.w > local.width || y + dims.h > local.height) {
    return 'OUT_OF_BOUNDS';
  }
  if (type === 'COLONY_CENTER' && hasColonyCenter(s)) return 'COLONY_CENTER_EXISTS';
  if (type === 'OUTPOST' && hasFoundingBuilding(s)) return 'OUTPOST_EXISTS';
  if (def.requiredPlanetKind && ctx?.planetKind && ctx.planetKind !== def.requiredPlanetKind) return 'WRONG_PLANET';
  if (ctx) {
    // Ein zweites Koloniezentrum ist planetweit nie erlaubt (vor der
    // Gründungsregel melden). Gründungsregel: ohne Gründungsgebäude ist nur
    // das Pflicht-Erstgebäude erlaubt (Koloniezentrum vor der Hauptstadt,
    // sonst Außenposten).
    if (type === 'COLONY_CENTER' && ctx.planetHasCapital) return 'COLONY_CENTER_EXISTS';
    const required = foundingRequiredFor(s, ctx.planetHasCapital);
    if (required && type !== required) {
      return required === 'COLONY_CENTER' ? 'NEEDS_COLONY_CENTER' : 'NEEDS_OUTPOST';
    }
  }
  const cells = footprintCells(type, x, y, ctx?.rotation ?? 0);
  if (cells.some((c) => buildingAtCell(s, c.x, c.y))) return 'OCCUPIED';
  if (cells.some((c) => local.tiles[c.y * local.width + c.x].water !== 'NONE')) return 'WATER';
  const anchor = local.tiles[y * local.width + x];
  if (type === 'MINE' && anchor.oreRichness < 40) return 'MINE_NEEDS_ORE';
  if (s.ore < def.costOre) return 'INSUFFICIENT_ORE';
  if (s.goods < def.costGoods) return 'INSUFFICIENT_GOODS';
  return null;
}

export function canPlaceBuilding(
  s: ColonyState, local: LocalMap, type: BuildingType, x: number, y: number, ctx?: PlacementContext,
): boolean {
  return validatePlacement(s, local, type, x, y, ctx) === null;
}

export function placeBuilding(
  s: ColonyState, local: LocalMap, type: BuildingType, x: number, y: number, ctx?: PlacementContext,
): PlacementResult {
  const def = BUILDING_DEFS[type];
  const error = validatePlacement(s, local, type, x, y, ctx);
  if (error) return { ok: false, error };
  s.ore -= def.costOre;
  s.goods -= def.costGoods;
  const building: PlacedBuilding = { id: s.nextBuildingId++, type, x, y, constructionRemaining: def.buildDays, rotation: (((ctx?.rotation ?? 0) % 4) + 4) % 4 };
  s.buildings.push(building);
  return { ok: true, building };
}

export function removeBuilding(s: ColonyState, id: number): boolean {
  const idx = s.buildings.findIndex((b) => b.id === id);
  if (idx < 0) return false;
  s.buildings.splice(idx, 1);
  // Manuelle Routen zu/von diesem Gebäude mit entfernen.
  s.manualRoutes = manualRoutes(s).filter((r) => r.fromId !== id && r.toId !== id);
  return true;
}

export interface TickReport {
  minedOre: number;
  producedGoods: number;
  populationDelta: number;
  energyNet: number;
  /** Gebäude mit Straßenverbindung zu mindestens einem anderen Gebäude. */
  connectedBuildings: number;
  /** Güter aus interplanetarem Handel (Tor-Routen), 0 ohne Verbindung. */
  tradeGoods: number;
  foodProduced: number;
  foodEaten: number;
}

/** Ein Tag Simulationszeit. Mutiert den Zustand deterministisch. */
export function tickColony(s: ColonyState, local: LocalMap, opts?: { foodTradeDelta?: number; planetKind?: PlanetKind }): TickReport {
  const planetKind: PlanetKind = opts?.planetKind ?? 'EARTH_LIKE';
  s.tick++;
  // Baufortschritt: Baustellen rücken um einen Tag vor (im Pause-Modus ohne
  // Tick bleibt ein frisch platziertes Gebäude in Stufe „Bodenplatten").
  // Fertig werdende Gebäude arbeiten ab diesem Tag mit.
  for (const b of s.buildings) {
    if ((b.constructionRemaining ?? 0) > 0) b.constructionRemaining!--;
  }
  const cap = storageCapacity(s);

  // Straßen-Netzwerk: Warenaustausch braucht Verbindung (s. roadComponents).
  const { connected, componentOf, components } = roadComponents(s);
  const compHasMine = (buildingId: number): boolean => {
    const members = components.get(componentOf.get(buildingId)!) ?? [];
    return members.some((id) => { const mb = s.buildings.find((b) => b.id === id); return mb?.type === 'MINE' && !isUnderConstruction(mb); });
  };
  // Interplanetarer Handel läuft getrennt VOR dem Tick
  // (`runTradeDay` in planetNetwork.ts, mit eigenem Bericht);
  // der Tick selbst meldet tradeGoods=0 (Felder/Netz bleiben global).
  const tradeGoods = 0;

  const staffed = staffedBuildingIds(s);
  let mined = 0;
  for (const b of s.buildings) {
    if (b.type !== 'MINE') continue;
    if (!connected.has(b.id) || !staffed.has(b.id)) continue; // Straße + Personal nötig
    const tile = local.tiles[b.y * local.width + b.x];
    mined += mineYieldPerDay(tile.oreRichness);
  }
  s.ore = Math.min(cap, s.ore + mined);

  const { net } = energyBalance(s);
  let produced = 0;
  if (net >= 0) {
    // Güterproduktion: Fabrik (manuell) und Industriezonen — eine Regel für alle (def.goodsProduce/oreInput).
    for (const b of s.buildings) {
      const def = BUILDING_DEFS[b.type];
      if (!def.goodsProduce) continue;
      if (!staffed.has(b.id) || !connected.has(b.id) || !compHasMine(b.id)) continue; // Personal + Straße + Mine nötig
      const input = def.oreInput ?? 3;
      if (s.ore >= input) {
        s.ore -= input;
        s.goods = Math.min(cap, s.goods + def.goodsProduce);
        produced += def.goodsProduce;
      }
    }
  }
  // Neue Förder- und Produktionsstätten (production.ts): nur fertige, besetzte,
  // verbundene Gebäude bei Energiebilanz >= 0, in Bau-Reihenfolge; Förderer laufen zuerst.
  const activeProduction: ProductionType[] = [];
  if (net >= 0) {
    for (const b of s.buildings) {
      if (!(b.type in PRODUCTION_DEFS)) continue;
      if (!staffed.has(b.id) || !connected.has(b.id)) continue;
      activeProduction.push(b.type as ProductionType);
    }
  }
  if (activeProduction.length) {
    const merged: Stock = { ...(s.stock ?? {}), ore: s.ore, goods: s.goods };
    const next = runProduction(merged, activeProduction, planetKind, cap);
    s.ore = Math.max(0, Math.min(cap, next.ore ?? s.ore));
    s.goods = Math.max(0, Math.min(cap, next.goods ?? s.goods));
    const rest: Stock = { ...next };
    delete rest.ore;
    delete rest.goods;
    s.stock = rest;
  }
  // Gewerbezonen: Warenversorgung verbraucht Güter (voll besetzt + verbunden), sonst unversorgt.
  for (const b of s.buildings) {
    const def = BUILDING_DEFS[b.type];
    if (!def.goodsInput) continue;
    if (!staffed.has(b.id) || !connected.has(b.id)) continue;
    if (s.goods >= def.goodsInput) s.goods -= def.goodsInput;
  }

  // --- Nahrung: Produktion, bindende Tagesbilanz, Notrationierung, Wachstum/Hunger ---
  // Tägliche Nahrungsbilanz = Produktion + Einfuhren − Verbrauch (normal) − Ausfuhren.
  // Wachstum ist NUR bei Bilanz > 0 erlaubt — ein großer Vorrat gleicht das nicht aus.
  const housing = housingCapacity(s);
  const foodProduced = passiveFoodBonus(s) + connectedFood(s, connected, staffed);
  const normalConsumption = s.population * FOOD_PER_COLONIST;
  const foodTradeDelta = opts?.foodTradeDelta ?? 0;
  const foodBalance = foodProduced + foodTradeDelta - normalConsumption;
  s.food = Math.min(cap, Math.max(0, foodOf(s) + foodProduced));

  // Notrationierung mit Hysterese: an bei Vorrat < 1 Tagesverbrauch, aus ab ≥ 2 Tagesverbrauch.
  const wasRationing = !!s.emergencyRationing;
  if (!wasRationing && normalConsumption > 0 && s.food < normalConsumption) s.emergencyRationing = true;
  else if (wasRationing && s.food >= normalConsumption * 2) s.emergencyRationing = false;
  const rationing = !!s.emergencyRationing;
  const justActivated = rationing && !wasRationing;
  s.rationingDays = rationing ? (s.rationingDays ?? 0) + 1 : 0;
  s.satisfaction = Math.max(0, Math.min(100, satisfactionOf(s) + (rationing ? -5 : 2)));

  const needed = normalConsumption * (rationing ? 0.5 : 1);
  const eaten = Math.min(s.food, needed);
  s.food -= eaten;

  let popDelta = 0;
  const hasConnectedHabitat = s.buildings.some((b) => BUILDING_DEFS[b.type].housing > 0 && connected.has(b.id) && !isUnderConstruction(b));
  if (!rationing && foodBalance > 0 && hasConnectedHabitat && s.population < housing && s.goods >= 1) {
    s.goods -= 1;
    s.population++;
    popDelta = 1;
  }

  if (tradeGoods > 0) s.goods = Math.min(cap, s.goods + tradeGoods);

  // Hunger-Rückgang: nur wenn selbst die (ggf. rationierte) Ration nicht reicht —
  // am ersten Tag der Notrationierung ausdrücklich kein Bevölkerungsverlust.
  // Länger anhaltende kritische Lage (Zufriedenheit 0) kostet schleichend weitere Kolonisten.
  if (s.population > 0 && !justActivated && eaten < needed - 1e-9) {
    s.population -= 1;
    popDelta -= 1;
  } else if (s.population > 0 && !justActivated && rationing && satisfactionOf(s) <= 0) {
    s.population -= 1;
    popDelta -= 1;
  }

  return { minedOre: mined, producedGoods: produced, populationDelta: popDelta, energyNet: net, connectedBuildings: connected.size, tradeGoods, foodProduced, foodEaten: eaten };
}

export interface DailyBalance {
  ore: number;
  goods: number;
  food: number;
  energy: number;
}

/**
 * Projizierte Tagessalden (nächster Tick, ohne Mutation) für die Kopfzeile:
 * Erz/Güter/Nahrung/Energie als Delta zum Bestand. Handels-Deltas
 * (`tradeOre`/`tradeGoods`) kommen vom Versorgungsnetz (Vorab-Schätzung
 * in main.ts per Klon). Fabrik-Lauf wird sequentiell wie im Tick
 * geschätzt (Erzbestand inkl. Förderung/Handel).
 */
export function dailyBalance(
  s: ColonyState, local: LocalMap, tradeOre = 0, tradeGoodsDelta = 0, tradeFoodDelta = 0,
  planetKind: PlanetKind = 'EARTH_LIKE',
): DailyBalance {
  // Exakt dieselbe Rechnung wie der Tick, nur auf einer Kopie des Bestands —
  // Handelsdeltas werden wie im echten Ablauf (runTradeDay vor dem Tick)
  // auf die Kopie angewendet, der Tick selbst läuft unverändert.
  const foodBefore = typeof s.food === 'number' ? s.food : START_FOOD;
  const probe: ColonyState = {
    ...s,
    ore: Math.max(0, s.ore + tradeOre),
    goods: Math.max(0, s.goods + tradeGoodsDelta),
    food: Math.max(0, foodBefore + tradeFoodDelta),
    buildings: s.buildings.map((b) => ({ ...b })),
    roads: s.roads.map((r) => ({ ...r })),
    rails: s.rails?.map((r) => ({ ...r })),
    zones: s.zones?.map((z) => ({ ...z })),
    manualRoutes: s.manualRoutes?.map((r) => ({ ...r })),
    research: s.research ? [...s.research] : undefined,
    routing: s.routing ? { ...s.routing } : undefined,
    stock: s.stock ? { ...s.stock } : undefined,
  };
  const rep = tickColony(probe, local, { foodTradeDelta: tradeFoodDelta, planetKind });
  return {
    ore: probe.ore - s.ore,
    goods: probe.goods - s.goods,
    food: probe.food - foodBefore,
    energy: rep.energyNet,
  };
}

/** Versorgungsübersicht für die UI: Vorrat, Produktion, Verbrauch, Bilanz, Reichweite, Zustand. */
export interface FoodSupplyInfo {
  stock: number;
  capacity: number;
  production: number;
  consumptionNormal: number;
  consumptionEffective: number;
  balance: number;
  tradeDelta: number;
  /** Reichweite in Tagen beim Normalverbrauch (null = kein Verbrauch, „∞“). */
  rangeDays: number | null;
  rationing: boolean;
  satisfaction: number;
}

export function foodSupplyInfo(s: ColonyState, local: LocalMap, tradeFoodDelta = 0): FoodSupplyInfo {
  const { connected } = roadComponents(s);
  const production = passiveFoodBonus(s) + connectedFood(s, connected);
  const consumptionNormal = s.population * FOOD_PER_COLONIST;
  return {
    stock: foodOf(s),
    capacity: storageCapacity(s),
    production,
    consumptionNormal,
    consumptionEffective: consumptionNormal * (s.emergencyRationing ? 0.5 : 1),
    balance: production + tradeFoodDelta - consumptionNormal,
    tradeDelta: tradeFoodDelta,
    rangeDays: consumptionNormal > 0 ? Math.floor(foodOf(s) / consumptionNormal) : null,
    rationing: !!s.emergencyRationing,
    satisfaction: satisfactionOf(s),
  };
}

function connectedFood(s: ColonyState, connected: Set<number>, staffed?: Set<number>): number {
  const staff = staffed ?? staffedBuildingIds(s);
  let total = 0;
  for (const b of s.buildings) {
    if (BUILDING_DEFS[b.type].foodProduce && connected.has(b.id) && staff.has(b.id)) total += effectiveFoodProduce(s, b);
  }
  return total;
}

// ---------- Gebäude-Status & Kolonie-Meldungen (reine Ableitung, kein Zustand) ----------

export type ProducedKind = 'ore' | 'goods' | 'food' | 'energy' | Exclude<ResourceId, 'ore' | 'goods'>;

export interface BuildingStatus {
  building: PlacedBuilding;
  def: BuildingDef;
  /** Personal zugeteilt (Gebäude mit Bedarf 0 gelten immer als besetzt). */
  staffed: boolean;
  workersRequired: number;
  workersAssigned: number;
  /** Straßen-Verbindung zu mindestens einem anderen Gebäude (roadComponents). */
  connected: boolean;
  /** Braucht eine Straßenverbindung zum Arbeiten (Backbone-Gebäude nicht). */
  needsRoad: boolean;
  /** Tatsächliche Produktion/Tag unter den aktuellen Bedingungen (0 wenn blockiert). */
  productionPerDay: number;
  /** Produktion/Tag ohne die momentanen Blockaden (Personal/Straße/Energie/Erzvorrat). */
  nominalPerDay: number;
  producedKind: ProducedKind | null;
  energyUseEffective: number;
  energyProduceEffective: number;
  /** Aktuelle Blockade-Gründe (leer = läuft bzw. passiv ohne Bedarf). */
  reasons: string[];
  /** Zusatzinfo je Typ (Wohnraum, Lager, Routing, passive Nahrung …). */
  special?: string;
  oreRichness?: number;
  underConstruction: boolean;
  constructionStage: ConstructionStage;
  constructionStageLabel: string;
  buildDaysRemaining: number;
  buildDaysTotal: number;
}

/**
 * Status eines einzelnen Gebäudes: Produktion, Bedürfnisse (Personal,
 * Straße, Energie, Erz) und konkrete Blockade-Gründe. Spiegelt die
 * Tick-Regeln (`tickColony`) für den aktuellen Zustand — ohne Mutation
 * und ohne den Tag selbst auszuführen (Fabrik-Erzvorrat = aktueller
 * Lagerbestand, ohne Förderung desselben Tages).
 */
export function buildingStatus(
  s: ColonyState, local: LocalMap, building: PlacedBuilding, planetKind: PlanetKind = 'EARTH_LIKE',
): BuildingStatus {
  const def = BUILDING_DEFS[building.type];
  const { connected, componentOf, components } = roadComponents(s);
  const staffedSet = staffedBuildingIds(s);
  const staffed = staffedSet.has(building.id);
  const isConnected = connected.has(building.id);
  const needsRoad = !(['POWER_PLANT', 'STORAGE', 'LOGISTICS_HUB', 'COLONY_CENTER', 'OUTPOST'] as BuildingType[]).includes(building.type);
  const underConstruction = isUnderConstruction(building);
  const stage = constructionStage(building);
  const reasons: string[] = [];
  if (underConstruction) {
    reasons.push(`Im Bau: ${CONSTRUCTION_STAGE_LABELS_DE[stage]} (noch ${building.constructionRemaining ?? 0} Tag(e)) — arbeitet erst nach Fertigstellung`);
  } else if (def.populationUse > 0 && !staffed) {
    reasons.push(`Kein Personal (${effectivePopulationUse(s, building)} Kolonisten benötigt)`);
  }
  if (needsRoad && !isConnected) reasons.push('Keine Straßenverbindung zu anderen Gebäuden');

  let nominalPerDay = 0;
  let productionPerDay = 0;
  let producedKind: ProducedKind | null = null;
  let special: string | undefined;
  let oreRichness: number | undefined;

  const compHasMine = (): boolean => {
    const members = components.get(componentOf.get(building.id)!) ?? [];
    return members.some((id) => { const mb = s.buildings.find((b) => b.id === id); return mb?.type === 'MINE' && !isUnderConstruction(mb); });
  };

  switch (building.type) {
    case 'MINE': {
      oreRichness = local.tiles[building.y * local.width + building.x].oreRichness;
      nominalPerDay = mineYieldPerDay(oreRichness);
      producedKind = 'ore';
      productionPerDay = reasons.length === 0 ? nominalPerDay : 0;
      special = `Fördert Erz bei Anker-Erzreichtum ${oreRichness}`;
      break;
    }
    case 'FACTORY':
    case 'IND_WORKSHOP':
    case 'IND_COMPLEX':
    case 'IND_HUB': {
      nominalPerDay = def.goodsProduce ?? 2;
      producedKind = 'goods';
      const input = def.oreInput ?? 3;
      if (!compHasMine()) reasons.push('Keine Mine im selben Straßennetz');
      const net = energyBalance(s).net;
      if (net < 0) reasons.push(`Energiemangel (Bilanz ${net}/Tag)`);
      if (s.ore < input) reasons.push(`Nur ${Math.floor(s.ore)} Erz auf Lager (${input} nötig)`);
      productionPerDay = reasons.length === 0 ? nominalPerDay : 0;
      special = `Verarbeitet ${input} Erz → ${nominalPerDay} Güter/Tag`;
      break;
    }
    case 'COM_KIOSK':
    case 'COM_STORE':
    case 'COM_MARKET':
    case 'COM_MALL': {
      // Gewerbe: Warenversorgung — productionPerDay = tatsächlich versorgte Güter/Tag.
      nominalPerDay = def.goodsInput ?? 0;
      producedKind = 'goods';
      if (s.goods < (def.goodsInput ?? 0)) reasons.push(`Nur ${Math.floor(s.goods)} Güter auf Lager (${def.goodsInput ?? 0} nötig)`);
      productionPerDay = reasons.length === 0 ? nominalPerDay : 0;
      special = `${def.jobs ?? 0} Arbeitsplatz/Arbeitsplätze · versorgt Bevölkerung mit Waren`;
      break;
    }
    case 'HYDROPONICS':
    case 'GEO_HYDRO':
    case 'CLIMATE_GREENHOUSE':
    case 'FARM':
    case 'ALGAE_FARM':
    case 'THERMAL_GREENHOUSE': {
      nominalPerDay = effectiveFoodProduce(s, building);
      producedKind = 'food';
      productionPerDay = reasons.length === 0 ? nominalPerDay : 0;
      break;
    }
    case 'POWER_PLANT': {
      nominalPerDay = def.energyProduce;
      producedKind = 'energy';
      productionPerDay = staffed ? nominalPerDay : 0;
      break;
    }
    case 'HABITAT':
    case 'RES_HOUSE':
    case 'RES_APARTMENT':
    case 'RES_TOWER': {
      special = `+${def.housing} Wohnraum (passiv)`;
      if (!isConnected) reasons.push('Nicht verbunden — kein Bevölkerungswachstum');
      if (s.population >= housingCapacity(s)) reasons.push('Wohnraum voll — kein Wachstum');
      if (s.goods < 1) reasons.push('Kein Gut für Wachstum (1 nötig)');
      break;
    }
    case 'STORAGE': {
      special = `+${def.storageBonus} Lagerkapazität (passiv)`;
      break;
    }
    case 'LOGISTICS_HUB': {
      special = staffed
        ? 'Versandkapazität je Route ×2 (besetzt)'
        : 'Standard-Versandkapazität (unbesetzt)';
      break;
    }
    case 'COLONY_CENTER': {
      nominalPerDay = CAPITAL_FOOD_PER_DAY;
      productionPerDay = underConstruction ? 0 : nominalPerDay;
      producedKind = 'food';
      special = 'Hauptstadt des Planeten (passiv, ohne Personal/Straße)';
      break;
    }
    case 'OUTPOST': {
      nominalPerDay = OUTPOST_FOOD_PER_DAY;
      productionPerDay = underConstruction ? 0 : nominalPerDay;
      producedKind = 'food';
      special = 'Außenposten-Kolonie (passiv, ohne Personal/Straße)';
      break;
    }
    default: {
      const pt = def.productionType;
      if (!pt) break;
      const p: ProductionDef = PRODUCTION_DEFS[pt];
      const factor = p.planetYield?.[planetKind] ?? 1;
      const inputs = (Object.entries(p.input) as [ResourceId, number][]).filter(([, n]) => n > 0);
      const outputs = (Object.entries(p.output) as [ResourceId, number][]).filter(([, n]) => n > 0);
      const primaryOut = outputs[0]?.[0];
      nominalPerDay = Math.round((outputs[0]?.[1] ?? 0) * factor * 100) / 100;
      producedKind = primaryOut ?? null;
      const net = energyBalance(s).net;
      if (net < 0) reasons.push(`Energiemangel (Bilanz ${net}/Tag)`);
      for (const [rid, n] of inputs) {
        const have = stockOf(s, rid);
        if (have < n) reasons.push(`Nur ${Math.floor(have)} ${RESOURCE_LABELS_DE[rid]} auf Lager (${n} nötig)`);
      }
      const capNow = storageCapacity(s);
      if (outputs.length > 0 && outputs.every(([rid]) => stockOf(s, rid) >= capNow)) {
        reasons.push(`Lager voll — ${RESOURCE_LABELS_DE[outputs[0][0]]} ${Math.floor(capNow)}/${capNow}`);
      }
      productionPerDay = reasons.length === 0 ? nominalPerDay : 0;
      const recipe = inputs.length > 0
        ? `Verarbeitet ${inputs.map(([r, n]) => `${n} ${RESOURCE_LABELS_DE[r]}`).join(' + ')} → ${outputs.map(([r, n]) => `${Math.round(n * factor * 100) / 100} ${RESOURCE_LABELS_DE[r]}`).join(' + ')}/Tag`
        : `Fördert ${outputs.map(([r, n]) => `${Math.round(n * factor * 100) / 100} ${RESOURCE_LABELS_DE[r]}`).join(' + ')}/Tag`;
      special = factor !== 1
        ? `${recipe} (${PLANET_KIND_LABELS_DE[planetKind]}-Faktor ×${factor})`
        : recipe;
      break;
    }
  }

  return {
    building,
    def,
    staffed,
    workersRequired: effectivePopulationUse(s, building),
    workersAssigned: staffed ? effectivePopulationUse(s, building) : 0,
    connected: isConnected,
    needsRoad,
    productionPerDay,
    nominalPerDay,
    producedKind,
    energyUseEffective: staffed ? effectiveEnergyUse(s, building) : 0,
    energyProduceEffective: staffed ? def.energyProduce : 0,
    reasons,
    special,
    oreRichness,
    underConstruction,
    constructionStage: stage,
    constructionStageLabel: CONSTRUCTION_STAGE_LABELS_DE[stage],
    buildDaysRemaining: Math.max(0, building.constructionRemaining ?? 0),
    buildDaysTotal: def.buildDays,
  };
}

export type NotificationSeverity = 'error' | 'warning' | 'info';

export interface ColonyNotification {
  id: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  buildingId?: number;
}

const SEVERITY_ORDER: Record<NotificationSeverity, number> = { error: 0, warning: 1, info: 2 };

/**
 * Alle Meldungen einer Kolonie in einem zentralen Fenster: Nahrung,
 * Energie, Lager, Wohnraum, ausstehende Gründung und je Gebäude dessen
 * Blockade-Gründe (aus `buildingStatus`). Die Ausrufezeichen an den
 * Gebäuden in der Kartenansicht bleiben unverändert bestehen; die
 * Meldungen hier verweisen per `buildingId` auf das Gebäude-Statusfenster.
 * `foundingRequired` wird vom Spiel gesetzt (Planet-Kontext, s. main.ts).
 */
export function colonyNotifications(
  s: ColonyState, local: LocalMap,
  opts?: { foundingRequired?: BuildingType | null; tradeFoodDelta?: number; planetKind?: PlanetKind },
): ColonyNotification[] {
  const out: ColonyNotification[] = [];
  const push = (n: ColonyNotification) => out.push(n);

  if (opts?.foundingRequired) {
    push({
      id: 'founding',
      severity: 'warning',
      title: 'Gründung ausstehend',
      message: `Baue zuerst ein ${BUILDING_DEFS[opts.foundingRequired].labelDe} — weitere Gebäude sind gesperrt.`,
    });
  }

  const foodInfo = foodSupplyInfo(s, local, opts?.tradeFoodDelta ?? 0);
  if (s.emergencyRationing) {
    push({
      id: 'food-rationing',
      severity: 'error',
      title: 'Kritische Versorgung: Notrationierung',
      message: `Nahrungsvorrat unter dem Tagesverbrauch (${foodInfo.consumptionNormal}) — Verbrauch auf 50 % gesenkt, Zufriedenheit sinkt (aktuell ${foodInfo.satisfaction} %). Bevölkerungswachstum gestoppt.`,
    });
  } else if (foodInfo.balance < 0) {
    push({
      id: 'food-negative',
      severity: 'warning',
      title: 'Nahrungsbilanz negativ',
      message: `Tägliches Defizit von ${-foodInfo.balance} Nahrung — Bevölkerungswachstum ausgesetzt, bis die Bilanz positiv ist. Produktion: ${foodInfo.production}/Tag, Verbrauch: ${foodInfo.consumptionNormal}/Tag.`,
    });
  } else if (foodOf(s) <= 0 && s.population > 0 && foodInfo.balance < 0) {
    push({
      id: 'food-empty',
      severity: 'error',
      title: 'Keine Nahrung',
      message: 'Der Nahrungsvorrat ist leer.',
    });
  }

  const energy = energyBalance(s);
  if (energy.net < 0) {
    push({
      id: 'energy-negative',
      severity: 'error',
      title: 'Energiemangel',
      message: `Verbrauch ${energy.used} > Produktion ${energy.produced} (Netto ${energy.net}/Tag) — Fabriken stehen still. Kraftwerk bauen oder Verbraucher abschalten.`,
    });
  }

  const planetKind = opts?.planetKind ?? 'EARTH_LIKE';
  for (const b of s.buildings) {
    const st = buildingStatus(s, local, b, planetKind);
    for (const reason of st.reasons) {
      if (reason.startsWith('Im Bau:')) continue; // Baufortschritt ist kein Mangel (Statusfenster zeigt ihn)
      push({
        id: `building-${b.id}-${reason}`,
        severity: reason.startsWith('Wohnraum voll') ? 'info' : 'warning',
        title: `${st.def.labelDe} (${b.x}, ${b.y})`,
        message: reason,
        buildingId: b.id,
      });
    }
  }

  const cap = storageCapacity(s);
  if (s.ore >= cap) push({ id: 'ore-full', severity: 'warning', title: 'Erzlager voll', message: `Erzlager am Limit (${Math.floor(s.ore)}/${cap}) — Förderung geht verloren. Lager bauen oder Fabrik/Güter verbrauchen.` });
  if (s.goods >= cap) push({ id: 'goods-full', severity: 'warning', title: 'Güterlager voll', message: `Güterlager am Limit (${Math.floor(s.goods)}/${cap}) — Produktion geht verloren. Lager bauen.` });
  if (foodOf(s) >= cap) push({ id: 'food-full', severity: 'info', title: 'Nahrungslager voll', message: `Nahrungslager am Limit (${foodOf(s)}/${cap}).` });

  if (s.population >= housingCapacity(s) && !s.buildings.some((b) => b.type === 'HABITAT')) {
    push({
      id: 'no-housing',
      severity: 'warning',
      title: 'Kein Wohnraum',
      message: `Bevölkerung (${s.population}) am Limit — Wohnhaus bauen für Wachstum und mehr Personal.`,
    });
  }

  out.sort((a, b) =>
    (SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    || ((a.buildingId ?? -1) - (b.buildingId ?? -1))
    || a.title.localeCompare(b.title));
  return out;
}
