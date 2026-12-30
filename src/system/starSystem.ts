/**
 * Prozedurales Sonnensystem (eigenes Spielmodul, NICHT Teil von DF).
 * Deterministisch aus einem Seed-String. Die Planeten-Eigenschaften speisen
 * spaeter den Adapter auf DF-Weltgen-Parameter (planet/planetAdapter.ts).
 */
import { Rng, deriveSeeds } from '../core/rng';
import { clamp } from '../core/util';

export type AtmosphereKind = 'NONE' | 'THIN' | 'STANDARD' | 'THICK' | 'TOXIC';

export interface Moon {
  name: string;
  radiusKm: number;
  orbitKm: number;
}

export interface Planet {
  id: number;
  name: string;
  orbitAU: number;
  radiusKm: number;
  /** Erdmassen. */
  massEarth: number;
  /** Oberflächengravitation in g (Erde = 1). */
  gravity: number;
  meanTempK: number;
  atmosphere: AtmosphereKind;
  pressureBar: number;
  /** 0..100, speist spaeter die Volcanism-Skala. */
  tectonicActivity: number;
  /** 0..100, speist spaeter die Rainfall-Skala (Hydrologie/Oberflächenwasser). */
  hydrology: number;
  /** 0..100, speist MINERAL_SCARCITY (umgekehrt). */
  oreRichness: number;
  hasRing: boolean;
  landable: boolean;
  moons: Moon[];
}

export interface Star {
  name: string;
  spectralClass: string;
  tempK: number;
  luminosity: number;
  massSolar: number;
}

export interface StarSystem {
  /** Eingabe-Seed des Spielers. */
  seed: string;
  star: Star;
  planets: Planet[];
}

const SYL_A = ['Ke', 'Ta', 'Mi', 'No', 'Ve', 'Or', 'Sa', 'Il', 'Ru', 'Ax', 'Ze', 'Um', 'Oth', 'Bre', 'Gal', 'Hes', 'Io', 'Kael', 'Lun', 'Mar', 'Ny', 'Os', 'Py', 'Rh'];
const SYL_B = ['ros', 'mia', 'thar', 'ven', 'lor', 'dis', 'ph', 'quon', 'tar', 'bis', 'gon', 'phar', 'ss', 'xis', 'dor', 'nax', 'riel', 'toon', 'var', 'sek'];

function generatedName(rng: Rng): string {
  const a = rng.pick(SYL_A);
  const b = rng.pick(SYL_B);
  const c = rng.chance(0.5) ? rng.pick(SYL_A).toLowerCase() : '';
  return a + b + c;
}

const STAR_CLASSES: Array<{ cls: string; tempK: number; lum: [number, number]; mass: [number, number] }> = [
  { cls: 'M', tempK: 3200, lum: [0.02, 0.12], mass: [0.3, 0.55] },
  { cls: 'K', tempK: 4500, lum: [0.15, 0.5], mass: [0.6, 0.85] },
  { cls: 'G', tempK: 5800, lum: [0.8, 1.3], mass: [0.9, 1.1] },
  { cls: 'F', tempK: 6800, lum: [1.5, 3.5], mass: [1.1, 1.4] },
  { cls: 'A', tempK: 8200, lum: [5, 15], mass: [1.4, 1.9] },
];

/** Test-Seed für ein Sonnensystem mit allen sechs Planetentypen (s. classifyPlanetKind). */
export const ALL_TYPES_TEST_SEED = 'ALLE-TYPEN';

function buildAllTypesPlanets(rng: Rng, nameRng: Rng): Planet[] {
  const specs: Array<{
    temp: [number, number]; hydro: [number, number]; tect: [number, number];
    atmo: AtmosphereKind[]; radius: [number, number]; moons: number;
  }> = [
    // Reihenfolge nach wachsender Distanz: Lava → Wüste → Erdähnlich → Ozean → Stein → Eis.
    { temp: [348, 365], hydro: [5, 25], tect: [68, 95], atmo: ['THIN', 'THICK'], radius: [4500, 8000], moons: 0 },
    { temp: [298, 318], hydro: [4, 18], tect: [20, 60], atmo: ['THIN', 'STANDARD'], radius: [5000, 9000], moons: 1 },
    { temp: [280, 296], hydro: [50, 70], tect: [30, 70], atmo: ['STANDARD', 'THICK'], radius: [6000, 9000], moons: 1 },
    { temp: [275, 300], hydro: [85, 98], tect: [20, 60], atmo: ['STANDARD', 'THICK'], radius: [5500, 9000], moons: 2 },
    { temp: [258, 272], hydro: [24, 33], tect: [35, 75], atmo: ['THIN', 'STANDARD'], radius: [4000, 7500], moons: 0 },
    { temp: [228, 248], hydro: [35, 60], tect: [15, 55], atmo: ['THIN', 'STANDARD'], radius: [4500, 8500], moons: 1 },
  ];
  const orbits = [0.42, 0.75, 1.0, 1.35, 1.9, 2.8];
  return specs.map((spec, i) => {
    const radiusKm = Math.round(rng.floatBetween(spec.radius[0], spec.radius[1]));
    const massEarth = Math.pow(radiusKm / 6371, 3) * rng.floatBetween(0.85, 1.15);
    const gravity = massEarth / Math.pow(radiusKm / 6371, 2);
    const atmosphere = spec.atmo[rng.nextBelow(spec.atmo.length)];
    const moons: Moon[] = [];
    for (let m = 0; m < spec.moons; m++) {
      moons.push({
        name: generatedName(nameRng),
        radiusKm: Math.round(rng.floatBetween(300, 4000)),
        orbitKm: Math.round(rng.floatBetween(20000, 400000)),
      });
    }
    return {
      id: i,
      name: generatedName(nameRng),
      orbitAU: orbits[i],
      radiusKm,
      massEarth: Math.round(massEarth * 100) / 100,
      gravity: Math.round(gravity * 100) / 100,
      meanTempK: Math.round(rng.floatBetween(spec.temp[0], spec.temp[1])),
      atmosphere,
      pressureBar: Math.round(rng.floatBetween(0.4, 2.8) * 100) / 100,
      tectonicActivity: Math.round(rng.floatBetween(spec.tect[0], spec.tect[1])),
      hydrology: Math.round(rng.floatBetween(spec.hydro[0], spec.hydro[1])),
      oreRichness: Math.round(clamp(rng.gaussian(50, 30, 2, 98), 0, 100)),
      hasRing: false,
      landable: gravity > 0.25 && gravity < 2.2,
      moons,
    };
  });
}

export function generateStarSystem(seedRaw: string): StarSystem {
  const seeds = deriveSeeds(seedRaw);
  const rng = new Rng(seeds.world);
  const nameRng = new Rng(seeds.name);

  const sc = rng.pick(STAR_CLASSES);
  const star: Star = {
    name: generatedName(nameRng),
    spectralClass: rng.chance(0.5) ? `${sc.cls}${rng.nextInt(0, 9)}` : sc.cls,
    tempK: Math.round(sc.tempK * rng.floatBetween(0.94, 1.06)),
    luminosity: rng.floatBetween(sc.lum[0], sc.lum[1]),
    massSolar: rng.floatBetween(sc.mass[0], sc.mass[1]),
  };

  // Test-Seed: ein System mit je einem landbaren Planeten aller sechs Typen.
  if (seedRaw.trim().toUpperCase().replace(/_/g, '-') === ALL_TYPES_TEST_SEED) {
    return { seed: seedRaw, star, planets: buildAllTypesPlanets(rng, nameRng) };
  }

  const planetCount = rng.nextInt(4, 9);
  const planets: Planet[] = [];
  let orbit = rng.floatBetween(0.25, 0.5);
  for (let i = 0; i < planetCount; i++) {
    orbit *= rng.floatBetween(1.35, 1.9);
    const gasGiant = rng.chance(0.16) && i > 1;
    const radiusKm = gasGiant
      ? rng.floatBetween(25000, 70000)
      : Math.round(6371 * rng.floatBetween(0.35, 1.9));
    const massEarth = gasGiant
      ? rng.floatBetween(30, 320)
      : Math.pow(radiusKm / 6371, 3) * rng.floatBetween(0.7, 1.3);
    const gravity = (massEarth * 9.81) / Math.pow(radiusKm / 6371, 2) / 9.81;

    // Gleichgewichtstemperatur (aus Stern-Leuchtkraft + Abstand, vereinfacht).
    const eqTemp = 278 * Math.pow(star.luminosity, 0.25) / Math.sqrt(orbit);
    const atmoRoll = rng.nextFloat();
    const atmosphere: AtmosphereKind =
      atmoRoll < 0.2 ? 'NONE' : atmoRoll < 0.45 ? 'THIN' : atmoRoll < 0.8 ? 'STANDARD' : atmoRoll < 0.93 ? 'THICK' : 'TOXIC';
    const greenhouse = atmosphere === 'THICK' ? rng.floatBetween(30, 90) : atmosphere === 'STANDARD' ? rng.floatBetween(5, 35) : atmosphere === 'TOXIC' ? rng.floatBetween(20, 70) : 0;
    const meanTempK = Math.round(eqTemp + greenhouse);

    const landable = !gasGiant && gravity > 0.25 && gravity < 2.2;
    const moons: Moon[] = [];
    const moonCount = gasGiant ? rng.nextInt(2, 6) : rng.chance(0.45) ? rng.nextInt(1, 2) : 0;
    for (let m = 0; m < moonCount; m++) {
      moons.push({
        name: generatedName(nameRng),
        radiusKm: Math.round(rng.floatBetween(300, 4000)),
        orbitKm: Math.round(rng.floatBetween(20000, 400000)),
      });
    }

    planets.push({
      id: i,
      name: generatedName(nameRng),
      orbitAU: Math.round(orbit * 1000) / 1000,
      radiusKm,
      massEarth: Math.round(massEarth * 100) / 100,
      gravity: Math.round(gravity * 100) / 100,
      meanTempK,
      atmosphere,
      pressureBar: atmosphere === 'NONE' ? 0 : Math.round(rng.floatBetween(0.1, 3.5) * 100) / 100,
      tectonicActivity: Math.round(clamp(gasGiant ? rng.floatBetween(10, 60) : rng.gaussian(50, 30, 2, 98), 0, 100)),
      hydrology: Math.round(clamp(
        (atmosphere === 'NONE' ? 0 : rng.gaussian(55, 32, 0, 100)) - Math.abs(meanTempK - 288) * 0.15,
        0, 100,
      )),
      oreRichness: Math.round(rng.gaussian(50, 30, 2, 98)),
      hasRing: gasGiant && rng.chance(0.6),
      landable,
      moons,
    });
  }

  return { seed: seedRaw, star, planets };
}

/** Grobe Bewohnbarkeits-Einschätzung 0..100 für die UI (kein hartes Kriterium). */
export function habitabilityScore(p: Planet): number {
  if (!p.landable) return 0;
  const tempScore = clamp(100 - Math.abs(p.meanTempK - 288) * 0.8, 0, 100);
  const gravScore = clamp(100 - Math.abs(p.gravity - 1) * 55, 0, 100);
  const atmoScore = p.atmosphere === 'STANDARD' || p.atmosphere === 'THICK' ? 85 : p.atmosphere === 'THIN' ? 45 : 10;
  return Math.round((tempScore * 0.45 + gravScore * 0.3 + atmoScore * 0.25));
}

/**
 * Leichtgewichtige Sternbeschreibung für die Galaxiekarte (Phase 2).
 * Zieht exakt dieselben ersten RNG-Werte wie `generateStarSystem`, sodass
 * die Zusammenfassung mit dem später (lazy) erzeugten vollen System
 * übereinstimmt — ohne Planeten/Monde zu generieren.
 */
export function generateStarSummary(seedRaw: string): Star {
  const seeds = deriveSeeds(seedRaw);
  const rng = new Rng(seeds.world);
  const nameRng = new Rng(seeds.name);
  const sc = rng.pick(STAR_CLASSES);
  return {
    name: generatedName(nameRng),
    spectralClass: rng.chance(0.5) ? `${sc.cls}${rng.nextInt(0, 9)}` : sc.cls,
    tempK: Math.round(sc.tempK * rng.floatBetween(0.94, 1.06)),
    luminosity: rng.floatBetween(sc.lum[0], sc.lum[1]),
    massSolar: rng.floatBetween(sc.mass[0], sc.mass[1]),
  };
}
