/**
 * Eigene deutsche Namenslisten für Welt-Regionen (Phase 3).
 *
 * Frei erfundene Silben-/Wortkombinationen aus deutschen Landschaftswörtern;
 * bewusst keine Übernahme von Songs-of-Syx-Namen oder `WorldAreas`-Listen.
 * Die Kategorie wird aus den Landbedeckungsanteilen einer Region abgeleitet
 * (`regionNameCategory` in `regions.ts`).
 */

export type RegionNameCategory =
  | 'MOUNTAIN' | 'FOREST' | 'WETLAND' | 'COAST' | 'GRASSLAND'
  | 'TUNDRA' | 'SWAMP' | 'DESERT' | 'LAVA';

export interface RegionNamePool {
  bases: string[];
  suffixes: string[];
}

export const REGION_NAME_POOLS: Record<RegionNameCategory, RegionNamePool> = {
  MOUNTAIN: {
    bases: ['Fels', 'Eisen', 'Grau', 'Hoch', 'Kahl', 'Nebel', 'Wolken', 'Stein', 'Hart', 'Zahn', 'Schnee', 'Gipfel', 'Kluft', 'Bruch'],
    suffixes: ['kamm', 'grat', 'wand', 'horn', 'rücken', 'zinnen', 'gipfel', 'klamm'],
  },
  FOREST: {
    bases: ['Eschen', 'Buchen', 'Farn', 'Moos', 'Eichen', 'Tannen', 'Linden', 'Erlen', 'Hasel', 'Ulmen', 'Dorn', 'Nebel', 'Wild', 'Ruh'],
    suffixes: ['wald', 'forst', 'hain', 'dickicht', 'grund', 'aue', 'lichtung', 'hag'],
  },
  WETLAND: {
    bases: ['Silber', 'Bach', 'Quell', 'Klar', 'Ried', 'Schilf', 'Fluss', 'Wasser', 'Well', 'Strudel', 'Ufer', 'Regen'],
    suffixes: ['strom', 'aue', 'flur', 'moor', 'ried', 'grund', 'senke', 'lauf'],
  },
  COAST: {
    bases: ['Salz', 'Brandungs', 'Klippen', 'Möwen', 'Hafen', 'Sturm', 'Muschel', 'Treib', 'Bernstein', 'Küsten', 'Wogen', 'Sand'],
    suffixes: ['küste', 'bucht', 'strand', 'ufer', 'hafen', 'brandung', 'insel', 'klippe'],
  },
  GRASSLAND: {
    bases: ['Weit', 'Grün', 'Gold', 'Wies', 'Sommer', 'Wind', 'Lerchen', 'Weizen', 'Offen', 'Sonn', 'Blumen', 'Weide'],
    suffixes: ['ebene', 'weide', 'feld', 'flur', 'steppe', 'hügel', 'au', 'tal'],
  },
  TUNDRA: {
    bases: ['Eis', 'Frost', 'Schnee', 'Kalt', 'Grau', 'Nord', 'Winter', 'Firn', 'Nebel', 'Starr', 'Weiß', 'Gletscher'],
    suffixes: ['weite', 'tundra', 'steppe', 'kamm', 'frost', 'hochebene', 'feld', 'mark'],
  },
  SWAMP: {
    bases: ['Moor', 'Sumpf', 'Faul', 'Düster', 'Nass', 'Nebel', 'Schwarz', 'Ried', 'Moder', 'Brack', 'Tor', 'Kröten'],
    suffixes: ['moor', 'sumpf', 'bruch', 'ried', 'senke', 'grund', 'pfuhl', 'marsch'],
  },
  DESERT: {
    bases: ['Dürr', 'Sand', 'Rot', 'Heiß', 'Glut', 'Dorn', 'Staub', 'Salz', 'Karg', 'Wüsten', 'Fata', 'Mira'],
    suffixes: ['wüste', 'düne', 'steppe', 'ebene', 'flur', 'felder', 'senke', 'oase'],
  },
  LAVA: {
    bases: ['Asch', 'Glut', 'Brand', 'Feuer', 'Schlacke', 'Rauch', 'Basalt', 'Obsidian', 'Lava', 'Kohl', 'Flamm', 'Schmelz'],
    suffixes: ['öde', 'feld', 'kammer', 'strom', 'kessel', 'stein', 'flur', 'schlund'],
  },
};
