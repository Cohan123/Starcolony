// Neue Förder- und Produktionsstätten für StarColonie (Entwurf, unabhängig von simulation.ts)
import type { PlanetKind } from './zones';

export type { PlanetKind };

export type ResourceId =
  | 'ore' | 'preciousOre' | 'crystals' | 'sand' | 'water' | 'gas' | 'crops' // Rohstoffe
  | 'metal' | 'alloy' | 'preciousMetal' | 'chemicals' | 'electronics'       // Zwischenprodukte
  | 'goods' | 'luxury';                                                     // Endprodukte

export type Stock = Partial<Record<ResourceId, number>>;

export interface ProductionDef {
  name: string;
  cost: { ore: number; goods: number };
  buildDays: number;
  size: [number, number];
  workers: number;
  energy: number;
  input: Stock;
  output: Stock;
  /** Ertragsfaktor je Planetentyp (fehlt = 1). Nie 0, solange es keinen interplanetaren Handel gibt. */
  planetYield?: Partial<Record<PlanetKind, number>>;
}

export const PRODUCTION_DEFS = {
  // --- Förderung ---
  PRECIOUS_MINE: { name: 'Edelmetallmine', cost: { ore: 25, goods: 12 }, buildDays: 4, size: [2, 2],
    workers: 2, energy: 3, input: {}, output: { preciousOre: 2 },
    planetYield: { LAVA: 1.5, ROCKY: 1.25, OCEAN: 0.5 } },
  CRYSTAL_MINE: { name: 'Kristallmine', cost: { ore: 22, goods: 10 }, buildDays: 3, size: [2, 2],
    workers: 2, energy: 2, input: {}, output: { crystals: 2 },
    planetYield: { ICE: 1.5, ROCKY: 1.25, OCEAN: 0.5 } },
  SAND_PIT: { name: 'Sandgrube', cost: { ore: 8, goods: 3 }, buildDays: 2, size: [3, 3],
    workers: 1, energy: 1, input: {}, output: { sand: 4 },
    planetYield: { DESERT: 1.5, ICE: 0.5 } },
  WATER_EXTRACTOR: { name: 'Wasserförderer', cost: { ore: 12, goods: 6 }, buildDays: 2, size: [2, 2],
    workers: 1, energy: 2, input: {}, output: { water: 4 },
    planetYield: { OCEAN: 1.5, ICE: 1.25, DESERT: 0.5, LAVA: 0.5 } },
  GAS_EXTRACTOR: { name: 'Gasförderer', cost: { ore: 20, goods: 10 }, buildDays: 3, size: [2, 2],
    workers: 2, energy: 3, input: {}, output: { gas: 2 },
    planetYield: { ICE: 1.5, LAVA: 1.25, EARTH_LIKE: 0.75 } },
  PLANTATION: { name: 'Plantage', cost: { ore: 14, goods: 6 }, buildDays: 3, size: [4, 3],
    workers: 2, energy: 1, input: {}, output: { crops: 4 },
    planetYield: { EARTH_LIKE: 1.5, OCEAN: 1.25, DESERT: 0.75, ICE: 0.5, LAVA: 0.5 } },

  // --- Verarbeitung ---
  SMELTER: { name: 'Schmelzhütte', cost: { ore: 25, goods: 10 }, buildDays: 3, size: [3, 3],
    workers: 2, energy: 3, input: { ore: 3 }, output: { metal: 2 } },
  ALLOY_WORKS: { name: 'Legierungswerk', cost: { ore: 40, goods: 20 }, buildDays: 4, size: [3, 3],
    workers: 3, energy: 4, input: { metal: 2, gas: 1 }, output: { alloy: 1 } },
  PRECIOUS_REFINERY: { name: 'Edelmetallraffinerie', cost: { ore: 30, goods: 18 }, buildDays: 4, size: [3, 2],
    workers: 2, energy: 3, input: { preciousOre: 2, water: 1 }, output: { preciousMetal: 1 } },
  CHEMICAL_PLANT: { name: 'Chemiewerk', cost: { ore: 28, goods: 14 }, buildDays: 4, size: [3, 3],
    workers: 2, energy: 3, input: { water: 2, gas: 1 }, output: { chemicals: 2 } },
  ELECTRONICS_PLANT: { name: 'Elektronikwerk', cost: { ore: 40, goods: 25 }, buildDays: 5, size: [3, 3],
    workers: 3, energy: 4, input: { sand: 2, crystals: 1, metal: 1 }, output: { electronics: 1 } },
  CONSUMER_FACTORY: { name: 'Konsumgüterfabrik', cost: { ore: 25, goods: 10 }, buildDays: 4, size: [4, 4],
    workers: 2, energy: 3, input: { crops: 2, chemicals: 1 }, output: { goods: 4 } },
  LUXURY_WORKSHOP: { name: 'Luxusmanufaktur', cost: { ore: 30, goods: 25 }, buildDays: 4, size: [3, 3],
    workers: 3, energy: 2, input: { crops: 2, preciousMetal: 1 }, output: { luxury: 1 } },
} satisfies Record<string, ProductionDef>;

export type ProductionType = keyof typeof PRODUCTION_DEFS;

/**
 * Ein Produktionstag. `active` enthält nur fertige, besetzte, verbundene und mit Energie
 * versorgte Gebäude, in Bau-Reihenfolge. Förderer laufen zuerst. Lagerdeckel gilt je Ressource.
 */
export function runProduction(
  stock: Stock, active: ProductionType[], planet: PlanetKind, capacity: number,
): Stock {
  const next: Stock = { ...stock };
  const defs: ProductionDef[] = active.map((t) => PRODUCTION_DEFS[t]);
  const isProcessor = (d: ProductionDef) => Number(Object.keys(d.input).length > 0);
  // stabile Sortierung; die Verarbeiter stehen in PRODUCTION_DEFS in Kettenreihenfolge
  const order = Object.values(PRODUCTION_DEFS).map((d) => d.name);
  defs.sort((a, b) => isProcessor(a) - isProcessor(b) || order.indexOf(a.name) - order.indexOf(b.name));

  for (const def of defs) {
    const inputs = Object.entries(def.input) as [ResourceId, number][];
    const outputs = Object.entries(def.output) as [ResourceId, number][];
    if (inputs.some(([r, n]) => (next[r] ?? 0) < n)) continue;       // Material fehlt
    if (outputs.every(([r]) => (next[r] ?? 0) >= capacity)) continue; // Lager voll
    for (const [r, n] of inputs) next[r] = (next[r] ?? 0) - n;
    const factor = def.planetYield?.[planet] ?? 1;
    for (const [r, n] of outputs) {
      next[r] = Math.max(next[r] ?? 0, Math.min(capacity, (next[r] ?? 0) + n * factor));
    }
  }
  return next;
}
