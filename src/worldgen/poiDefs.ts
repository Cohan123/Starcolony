/**
 * POI-Definitionen (Phase 4): eigene, rein datengetriebene Marker-Typen für
 * die Planetenoberfläche. Zunächst ohne Gameplay-Wirkung (kein Handel, keine
 * NPCs, keine Ressourcen). Gewichte, Häufigkeiten und Mindestabstände sind
 * eigene Heuristiken, keine Übernahme aus Songs of Syx.
 */
import type { PlanetKind } from '../colony/zones';
import type { BiomeName } from './params';

export type PoiKind = 'RUIN' | 'CAMP' | 'RESOURCE_OUTPOST' | 'LANDMARK';

export const POI_KINDS: PoiKind[] = ['RUIN', 'CAMP', 'RESOURCE_OUTPOST', 'LANDMARK'];

export interface PoiDef {
  kind: PoiKind;
  labelDe: string;
  /** Erlaubte Land-Biome (OCEAN/LAVA sind grundsätzlich ausgeschlossen). */
  allowedBiomes: BiomeName[];
  /** Klima-Affinität je Planetentyp (0 = auf diesem Planetentyp nicht platzieren). */
  planetAffinity: Partial<Record<PlanetKind, number>>;
  /** Ideale Temperatur (DF-Skala) und Streubreite für den Klima-Score. */
  idealTemperature: number;
  temperatureSpread: number;
  /** Idealer Regen (0..100) und Streubreite für den Klima-Score. */
  idealRainfall: number;
  rainfallSpread: number;
  /** Terrain-Gewicht je Biom (eigene Faktoren). */
  terrainWeights: Partial<Record<BiomeName, number>>;
  /** Erwartete POIs je 1000 Land-Tiles. */
  densityPer1000Tiles: number;
  /** Mindestabstand zwischen POIs desselben Typs (Chebyshev, in Tiles). */
  minSpacing: number;
  /** Regionsdeckel: maximale Anzahl dieses Typs je Region. */
  maxPerRegion: number;
}

export const POI_DEFS: Record<PoiKind, PoiDef> = {
  RUIN: {
    kind: 'RUIN',
    labelDe: 'Ruine',
    allowedBiomes: ['GRASSLAND', 'FOREST', 'HILLS', 'DESERT', 'TUNDRA', 'SWAMP', 'MOUNTAINS', 'GLACIER'],
    planetAffinity: { EARTH_LIKE: 1, ROCKY: 0.85, LAVA: 0.45, DESERT: 0.9, ICE: 0.6, OCEAN: 0.75 },
    idealTemperature: 50,
    temperatureSpread: 45,
    idealRainfall: 45,
    rainfallSpread: 45,
    terrainWeights: { GRASSLAND: 1, FOREST: 0.9, HILLS: 1.1, DESERT: 0.8, TUNDRA: 0.6, SWAMP: 0.7, MOUNTAINS: 0.8, GLACIER: 0.5 },
    densityPer1000Tiles: 8,
    minSpacing: 4,
    maxPerRegion: 12,
  },
  CAMP: {
    kind: 'CAMP',
    labelDe: 'Lager',
    allowedBiomes: ['GRASSLAND', 'FOREST', 'HILLS', 'DESERT', 'TUNDRA', 'SWAMP'],
    planetAffinity: { EARTH_LIKE: 1, ROCKY: 0.9, LAVA: 0.3, DESERT: 0.8, ICE: 0.6, OCEAN: 0.8 },
    idealTemperature: 52,
    temperatureSpread: 40,
    idealRainfall: 50,
    rainfallSpread: 45,
    terrainWeights: { GRASSLAND: 1.1, FOREST: 0.95, HILLS: 1.0, DESERT: 0.75, TUNDRA: 0.65, SWAMP: 0.7 },
    densityPer1000Tiles: 6,
    minSpacing: 3,
    maxPerRegion: 9,
  },
  RESOURCE_OUTPOST: {
    kind: 'RESOURCE_OUTPOST',
    labelDe: 'Ressourcen-Außenposten',
    allowedBiomes: ['MOUNTAINS', 'HILLS', 'DESERT', 'TUNDRA', 'GRASSLAND', 'FOREST', 'SWAMP'],
    planetAffinity: { EARTH_LIKE: 1, ROCKY: 1.2, LAVA: 0.8, DESERT: 0.9, ICE: 0.8, OCEAN: 0.7 },
    idealTemperature: 48,
    temperatureSpread: 50,
    idealRainfall: 40,
    rainfallSpread: 50,
    terrainWeights: { MOUNTAINS: 1.3, HILLS: 1.2, DESERT: 0.9, TUNDRA: 0.8, GRASSLAND: 0.85, FOREST: 0.8, SWAMP: 0.7 },
    densityPer1000Tiles: 5,
    minSpacing: 3,
    maxPerRegion: 8,
  },
  LANDMARK: {
    kind: 'LANDMARK',
    labelDe: 'Landmarke',
    allowedBiomes: ['MOUNTAINS', 'HILLS', 'FOREST', 'DESERT', 'TUNDRA', 'SWAMP', 'GRASSLAND', 'GLACIER'],
    planetAffinity: { EARTH_LIKE: 1, ROCKY: 0.9, LAVA: 0.5, DESERT: 0.9, ICE: 0.8, OCEAN: 1 },
    idealTemperature: 50,
    temperatureSpread: 60,
    idealRainfall: 50,
    rainfallSpread: 60,
    terrainWeights: { MOUNTAINS: 1.2, HILLS: 1.1, FOREST: 1, DESERT: 0.9, TUNDRA: 0.8, SWAMP: 0.8, GRASSLAND: 0.9, GLACIER: 0.9 },
    densityPer1000Tiles: 3,
    minSpacing: 5,
    maxPerRegion: 5,
  },
};

/** Eigene deutsche Namenslisten je POI-Typ (keine SoS-Namen). */
export const POI_NAME_POOLS: Record<PoiKind, string[]> = {
  RUIN: [
    'Alte Festung', 'Verfallene Siedlung', 'Stumme Mauer', 'Vergessene Gruft',
    'Kalte Warte', 'Zerbrochene Brücke', 'Verlorene Schmiede', 'Einsame Zisterne',
    'Moosige Ruine', 'Steinerne Halle', 'Nasse Gruft', 'Schiefe Warte',
  ],
  CAMP: [
    'Nördliches Lager', 'Südliches Lager', 'Westliches Lager', 'Östliches Lager',
    'Ruhiges Lager', 'Waches Lager', 'Wildes Lager', 'Freies Lager',
    'Jägerlager', 'Vorposten', 'Heerlager', 'Nomadenlager',
  ],
  RESOURCE_OUTPOST: [
    'Eiserner Stollen', 'Kupferner Schacht', 'Kristallhort', 'Salzgrube',
    'Kohleabbau', 'Goldener Stollen', 'Steinbruch', 'Tiefer Schacht',
    'Erzförderplatz', 'Mineralienspeicher', 'Schlackenhalde', 'Quarzgrube',
  ],
  LANDMARK: [
    'Wächterstein', 'Sternenkreis', 'Sonnenaltar', 'Mondturm',
    'Drachenfels', 'Riesenbaum', 'Geisterquelle', 'Weiße Säule',
    'Rote Schlucht', 'Windspitze', 'Kristallbrücke', 'Uralter Baum',
  ],
};

export const POI_COLORS: Record<PoiKind, string> = {
  RUIN: '#c084fc',
  CAMP: '#4ade80',
  RESOURCE_OUTPOST: '#fbbf24',
  LANDMARK: '#f472b6',
};
