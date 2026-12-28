import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, tickColony, buildingStatus, colonyNotifications,
  isUnderConstruction, constructionStage, CONSTRUCTION_STAGE_LABELS_DE,
  energyBalance, housingCapacity, storageCapacity, passiveFoodBonus, finishConstruction,
  START_FOOD, BUILDING_DEFS,
} from '../src/colony/simulation';

function syntheticMap(): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
    tiles.push({
      x, y, elevation: 200, rainfall: 50, temperature: 55, drainage: 50,
      volcanism: 10, savagery: 10, biome: 'GRASSLAND', water: 'NONE',
      rockName: 'Granit', flux: false, aquifer: false, oreRichness: 80,
    });
  }
  return {
    width: 14, height: 14, parentTileIndex: 0,
    parentTileX: 0, parentTileY: 0, parentBiome: 'GRASSLAND', tiles,
  };
}

describe('Bauanimation (Bodenplatten → Grundgerüst → Rohbau → fertig)', () => {
  it('Neues Gebäude startet in Stufe 0 und durchläuft alle Stufen über die Bautage', () => {
    const local = syntheticMap();
    const c = newColony();
    const r = placeBuilding(c, local, 'COLONY_CENTER', 1, 1); // 3 Bautage
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = r.building;
    expect(isUnderConstruction(b)).toBe(true);
    expect(constructionStage(b)).toBe(0);
    expect(CONSTRUCTION_STAGE_LABELS_DE[constructionStage(b)]).toBe('Bodenplatten');
    expect(b.constructionRemaining).toBe(3);

    tickColony(c, local);
    expect(constructionStage(b)).toBe(1);
    expect(b.constructionRemaining).toBe(2);
    tickColony(c, local);
    expect(constructionStage(b)).toBe(2);
    expect(b.constructionRemaining).toBe(1);
    tickColony(c, local);
    expect(isUnderConstruction(b)).toBe(false);
    expect(constructionStage(b)).toBe(3);
    expect(b.constructionRemaining).toBe(0);
  });

  it('Ohne Tick (Pause) bleibt ein platziertes Gebäude in Stufe „Bodenplatten"', () => {
    const local = syntheticMap();
    const c = newColony();
    const r = placeBuilding(c, local, 'FACTORY', 0, 0); // 4 Bautage
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Kein tickColony-Aufruf (der Spiel-Tick läuft nur bei Geschwindigkeit > 0):
    expect(constructionStage(r.building)).toBe(0);
    expect(r.building.constructionRemaining).toBe(BUILDING_DEFS.FACTORY.buildDays);
    const st = buildingStatus(c, local, r.building);
    expect(st.underConstruction).toBe(true);
    expect(st.constructionStageLabel).toBe('Bodenplatten');
    expect(st.productionPerDay).toBe(0);
    expect(st.nominalPerDay).toBe(2);
    expect(st.reasons[0]).toContain('Im Bau');
  });

  it('Arbeitet erst nach Fertigstellung: keine Energie/kein Wohnraum/kein Lager/keine Hauptstadt-Basis vorher', () => {
    const local = syntheticMap();
    const c = newColony();
    c.population = 6;
    const pow = placeBuilding(c, local, 'POWER_PLANT', 0, 0);
    const hab = placeBuilding(c, local, 'HABITAT', 5, 0);
    const sto = placeBuilding(c, local, 'STORAGE', 0, 5);
    const ctr = placeBuilding(c, local, 'COLONY_CENTER', 6, 5);
    expect(pow.ok && hab.ok && sto.ok && ctr.ok).toBe(true);
    // Baustellen: Kraftwerk erzeugt nichts, Wohnhaus/Lager zählen nicht, Zentrum gibt nur Außenposten-Basis +1.
    expect(energyBalance(c).produced).toBe(0);
    expect(housingCapacity(c)).toBe(6);
    expect(storageCapacity(c)).toBe(300);
    expect(passiveFoodBonus(c)).toBe(6); // Einführungsration (Wohnhaus noch im Bau) — Bilanz ±0 bei Pop 6
    expect(buildingStatus(c, local, pow.ok ? pow.building : c.buildings[0]).productionPerDay).toBe(0);
    // 3 Tage bauen (Kraftwerk/Zentrum 3, Wohnhaus/Lager 2)
    tickColony(c, local); tickColony(c, local); tickColony(c, local);
    expect(energyBalance(c).produced).toBe(12);
    expect(housingCapacity(c)).toBe(16);
    expect(storageCapacity(c)).toBe(500);
    expect(passiveFoodBonus(c)).toBe(2);
  });

  it('Gründung startet ohne Nahrungs-Missstand: hoher Startvorrat, keine Hunger-Meldung in der Bauphase', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(c.food).toBe(START_FOOD);
    expect(START_FOOD).toBe(100);
    // Zentrum gerade platziert (unfertig), Bevölkerung 6 isst — Meldungen dürfen keine Nahrung enthalten.
    expect(placeBuilding(c, local, 'COLONY_CENTER', 1, 1).ok).toBe(true);
    const notifs = colonyNotifications(c, local, { foundingRequired: null });
    expect(notifs.some((n) => n.title.includes('Nahrung'))).toBe(false);
    expect(notifs.some((n) => n.severity === 'error')).toBe(false);
    // Auch nach Tagen im Bau (Vorrat schrumpft langsam von 120) keine Nahrungs-Warnung:
    tickColony(c, local); tickColony(c, local);
    const later = colonyNotifications(c, local, { foundingRequired: null });
    expect(later.some((n) => n.title.includes('Nahrung'))).toBe(false);
    // Erst bei knapper Reserve (≤5 Tage) schlägt die Meldung zu (nach fertigem Wohnhaus,
    // also nach Ende der Einführungsration):
    expect(placeBuilding(c, local, 'HABITAT', 6, 6).ok).toBe(true);
    finishConstruction(c);
    c.food = 3;
    const low = colonyNotifications(c, local, { foundingRequired: null });
    expect(low.some((n) => n.title === 'Nahrungsbilanz negativ' || n.title.startsWith('Kritische Versorgung'))).toBe(true);
  });

  it('Alt-Stände ohne Bau-Feld gelten als fertig', () => {
    const local = syntheticMap();
    const c = newColony();
    const r = placeBuilding(c, local, 'STORAGE', 0, 0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    delete r.building.constructionRemaining; // wie ein alter Spielstand
    expect(isUnderConstruction(r.building)).toBe(false);
    expect(constructionStage(r.building)).toBe(3);
    expect(storageCapacity(c)).toBe(500);
  });
});
