import { describe, it, expect } from 'vitest';
import type { LocalMap } from '../src/local/localMap';
import {
  newColony, colonyDisplayName, setColonyName,
} from '../src/colony/simulation';
import { refreshPlanetNetwork } from '../src/planet/planetNetwork';

describe('Koloniename (Benennung in der Verwaltung)', () => {
  it('Standardname ohne Benennung: „Kolonie N“', () => {
    const c = newColony();
    expect(colonyDisplayName(c, 0)).toBe('Kolonie 1');
    expect(colonyDisplayName(c, 3)).toBe('Kolonie 4');
    expect(colonyDisplayName(c)).toBe('Kolonie 1');
  });

  it('Benutzerdefinierter Name wird (getrimmt) angezeigt', () => {
    const c = newColony();
    expect(setColonyName(c, '  Neue Heimat  ')).toBe('Neue Heimat');
    expect(c.name).toBe('Neue Heimat');
    expect(colonyDisplayName(c, 2)).toBe('Neue Heimat');
  });

  it('Bereinigung: Steuerzeichen/Newlines raus, max. 40 Zeichen, leer löscht', () => {
    const c = newColony();
    expect(setColonyName(c, 'Bad\nName\tX')).toBe('BadNameX');
    const long = setColonyName(c, 'A'.repeat(60));
    expect(long).toHaveLength(40);
    expect(setColonyName(c, '   ')).toBe('');
    expect(c.name).toBeUndefined();
    expect(colonyDisplayName(c, 1)).toBe('Kolonie 2');
  });

  it('Planetennetz trägt den Anzeigenamen in die Kolonienliste', () => {
    const local = {
      width: 14, height: 14, parentTileIndex: 5, parentTileX: 5, parentTileY: 0,
      parentBiome: 'GRASSLAND', tiles: [],
    } as unknown as LocalMap;
    const named = newColony();
    setColonyName(named, 'Port Esperanza');
    const plain = newColony();
    const pcs = refreshPlanetNetwork(
      [{ local, colony: named }, { local, colony: plain }], 77,
    );
    expect(pcs[0].name).toBe('Port Esperanza');
    expect(pcs[1].name).toBe('Kolonie 2');
  });
});
