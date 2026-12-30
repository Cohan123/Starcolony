import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, tickColony, finishConstruction, buildingStatus,
  colonyNotifications, energyBalance, staffingSummary, foodSupplyInfo,
  effectivePopulationUse, type ColonyState,
} from '../src/colony/simulation';
import { runTradeDay } from '../src/planet/planetNetwork';

function syntheticMap(parentX = 0, parentY = 0): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
    tiles.push({
      x, y, elevation: 200, rainfall: 50, temperature: 55, drainage: 50,
      volcanism: 10, savagery: 10, biome: 'GRASSLAND', water: 'NONE',
      rockName: 'Granit', flux: false, aquifer: false, oreRichness: 80,
    });
  }
  return {
    width: 14, height: 14, parentTileIndex: parentY * 129 + parentX,
    parentTileX: parentX, parentTileY: parentY, parentBiome: 'GRASSLAND', tiles,
  };
}

/** Kolonie mit fertigem Wohnhaus (+Kraftwerk/Hydroponik angrenzend), Basis für Bilanz-Szenarien. */
function setup(pop: number, food: number, withHydro = true): { c: ColonyState; local: LocalMap } {
  const local = syntheticMap();
  const c = newColony();
  expect(placeBuilding(c, local, 'HABITAT', 1, 1).ok).toBe(true);
  expect(placeBuilding(c, local, 'POWER_PLANT', 2, 0).ok).toBe(true);
  if (withHydro) expect(placeBuilding(c, local, 'HYDROPONICS', 6, 0).ok).toBe(true);
  finishConstruction(c);
  c.population = pop;
  c.food = food;
  c.goods = 50;
  c.ore = 100;
  return { c, local };
}

describe('Nahrungsbilanz ist bindend für Wachstum', () => {
  it('1) Positive Bilanz: Zuwachs erlaubt (+1)', () => {
    const { c, local } = setup(6, 100); // Produktion 1+6=7, Verbrauch 6 -> +1
    expect(foodSupplyInfo(c, local).balance).toBe(1);
    expect(tickColony(c, local).populationDelta).toBe(1);
    expect(c.population).toBe(7);
  });

  it('2) Bilanz exakt 0: kein Zuzug, Bevölkerung bleibt', () => {
    const { c, local } = setup(7, 100); // 7 Produktion − 7 Verbrauch = 0
    expect(foodSupplyInfo(c, local).balance).toBe(0);
    const rep = tickColony(c, local);
    expect(rep.populationDelta).toBe(0);
    expect(c.population).toBe(7);
  });

  it('3) Negative Bilanz bei vollem Lager: kein Zuzug (Vorrat gleicht nicht aus)', () => {
    const { c, local } = setup(10, 250); // 7 − 10 = −3 trotz vollem Lager
    expect(foodSupplyInfo(c, local).balance).toBe(-3);
    const rep = tickColony(c, local);
    expect(rep.populationDelta).toBe(0);
    expect(c.population).toBe(10);
  });

  it('4) Negative Bilanz: Warnmeldung in den Kolonie-Meldungen', () => {
    const { c, local } = setup(10, 250);
    const notifs = colonyNotifications(c, local);
    const n = notifs.find((x) => x.title === 'Nahrungsbilanz negativ');
    expect(n).toBeDefined();
    expect(n?.message).toContain('Bevölkerungswachstum ausgesetzt');
    expect(n?.message).toContain('3');
  });
});

describe('Notrationierung & Zufriedenheit', () => {
  it('5)+6) Vorrat unter Tagesverbrauch: Rationierung an, Verbrauch exakt 50 %', () => {
    const { c, local } = setup(10, 5, false); // Produktion Basis +1 -> Vorrat 6 < Verbrauch 10
    const rep = tickColony(c, local);
    expect(c.emergencyRationing).toBe(true);
    expect(rep.foodEaten).toBe(5); // exakt 50 % des Normalverbrauchs (10)
    expect(c.satisfaction).toBeLessThan(80);
  });

  it('7) Zufriedenheit sinkt in der Rationierung weiter ab', () => {
    const { c, local } = setup(10, 5, false);
    tickColony(c, local);
    const s1 = c.satisfaction ?? 80;
    tickColony(c, local);
    expect(c.satisfaction ?? 99).toBeLessThan(s1);
  });

  it('8) Wiederherstellung: Rationierung aus ab 2 Tagen Reserve (Hysterese), danach Normalverbrauch', () => {
    const { c, local } = setup(10, 5, false);
    tickColony(c, local);
    expect(c.emergencyRationing).toBe(true);
    c.food = 100;
    const rep = tickColony(c, local);
    expect(c.emergencyRationing).toBe(false);
    expect(rep.foodEaten).toBe(10); // wieder voller Verbrauch
  });

  it('9) Nach Wiederherstellung + positiver Bilanz wächst die Bevölkerung wieder', () => {
    const { c, local } = setup(6, 100); // mit Hydroponik: Bilanz +1
    tickColony(c, local);
    expect(c.population).toBe(7);
    // In die Krise schicken und wieder heraus:
    c.food = 0;
    c.buildings = c.buildings.filter((b) => b.type !== 'HYDROPONICS');
    tickColony(c, local);
    expect(c.emergencyRationing).toBe(true);
    c.food = 100;
    expect(placeBuilding(c, local, 'HYDROPONICS', 6, 0).ok).toBe(true);
    finishConstruction(c);
    tickColony(c, local); // Rationierung aus (Vorrat ≥ 2 Tage); Bilanz bei Pop 7 genau 0 -> noch kein Zuwachs
    expect(c.emergencyRationing).toBe(false);
    expect(c.population).toBe(7);
    // Zweite Hydroponik -> Bilanz positiv -> Wachstum setzt wieder ein.
    expect(placeBuilding(c, local, 'HYDROPONICS', 6, 2).ok).toBe(true);
    finishConstruction(c);
    tickColony(c, local);
    expect(c.population).toBe(8);
  });

  it('Kein Bevölkerungsverlust am ersten Rationierungstag', () => {
    const { c, local } = setup(10, 5, false);
    const rep = tickColony(c, local);
    expect(c.emergencyRationing).toBe(true);
    expect(rep.populationDelta).toBe(0);
    expect(c.population).toBe(10);
  });
});

function tradeColony(food: number, pop: number, withHub: boolean, local: LocalMap): ColonyState {
  const c = newColony();
  if (withHub) {
    expect(placeBuilding(c, local, 'LOGISTICS_HUB', 0, 6).ok).toBe(true);
    finishConstruction(c);
  }
  c.food = food;
  c.population = pop;
  c.roads = [{ x: 0, y: 6 }]; // Tor am Kartenrand
  return c;
}

describe('Nahrungshandel', () => {
  it('10) Export nur oberhalb des 5-Tage-Puffers; Empfänger unter Puffer wird versorgt', () => {
    const localRich = syntheticMap(0, 0);
    const localPoor = syntheticMap(2, 0);
    const rich = tradeColony(100, 6, false, localRich); // Puffer 30, Überschuss 70
    const poor = tradeColony(0, 6, false, localPoor);
    const nodes = [{ local: localRich, colony: rich }, { local: localPoor, colony: poor }];
    let res = runTradeDay(nodes, []);
    const sent = res.dispatches.filter((d) => d.resource === 'food').reduce((s, d) => s + d.amount, 0);
    expect(sent).toBeGreaterThan(0);
    expect(sent).toBeLessThanOrEqual(4); // Basis-Kapazität ohne Hub
    expect(rich.food).toBe(100 - sent); // Abgang sofort
    expect(rich.food).toBeGreaterThanOrEqual(30); // Puffer gewahrt
    expect(poor.food).toBe(0); // noch unterwegs
    expect(res.foodTradeDelta.get(localRich.parentTileIndex)).toBe(-sent);
    expect(res.foodTradeDelta.get(localPoor.parentTileIndex) ?? 0).toBe(0);
    // Nächster Tag: Ankunft beim Empfänger.
    res = runTradeDay(nodes, res.shipments);
    expect(poor.food).toBeGreaterThanOrEqual(sent);
    expect(res.foodTradeDelta.get(localPoor.parentTileIndex)).toBe(sent);
  });

  it('11) Logistikzentrum verdoppelt die Nahrungs-Kapazität (8 statt 4)', () => {
    const localRich = syntheticMap(0, 0);
    const localPoor = syntheticMap(2, 0);
    const rich = tradeColony(100, 6, true, localRich);
    const poor = tradeColony(0, 6, true, localPoor);
    const res = runTradeDay([{ local: localRich, colony: rich }, { local: localPoor, colony: poor }], []);
    const sent = res.dispatches.filter((d) => d.resource === 'food').reduce((s, d) => s + d.amount, 0);
    expect(sent).toBe(8);
  });

  it('14) Keine Doppelreservierung: Gesamt-Export übersteigt nie den Überschuss über dem Puffer', () => {
    const localRich = syntheticMap(0, 0);
    const localP1 = syntheticMap(2, 0);
    const localP2 = syntheticMap(4, 0);
    const rich = tradeColony(38, 6, false, localRich); // Puffer 30 -> Überschuss 8
    const p1 = tradeColony(0, 6, false, localP1);
    const p2 = tradeColony(0, 6, false, localP2);
    const nodes = [
      { local: localRich, colony: rich }, { local: localP1, colony: p1 }, { local: localP2, colony: p2 },
    ];
    let res = runTradeDay(nodes, []);
    let sent = res.dispatches.filter((d) => d.resource === 'food').reduce((s, d) => s + d.amount, 0);
    let shipments = res.shipments;
    for (let day = 0; day < 5; day++) {
      res = runTradeDay(nodes, shipments);
      shipments = res.shipments;
      sent += res.dispatches.filter((d) => d.resource === 'food').reduce((s, d) => s + d.amount, 0);
    }
    expect(sent).toBeLessThanOrEqual(8);
    expect(rich.food).toBeGreaterThanOrEqual(30);
  });

  it('Kein Export, wenn der Sender selbst unter dem Puffer liegt', () => {
    const localA = syntheticMap(0, 0);
    const localB = syntheticMap(2, 0);
    const a = tradeColony(20, 6, false, localA); // unter Puffer (30)
    const b = tradeColony(0, 6, false, localB);
    const res = runTradeDay([{ local: localA, colony: a }, { local: localB, colony: b }], []);
    expect(res.dispatches.filter((d) => d.resource === 'food')).toHaveLength(0);
    expect(a.food).toBe(20);
  });
});

describe('Forschung & planetenspezifische Produktion', () => {
  it('12) Fehlende Energie stoppt die Fabrik (Bestandsregel), Hydroponik läuft weiter', () => {
    const local = syntheticMap();
    const c = newColony();
    c.population = 10;
    expect(placeBuilding(c, local, 'FACTORY', 0, 0).ok).toBe(true);
    expect(placeBuilding(c, local, 'HYDROPONICS', 5, 0).ok).toBe(true);
    finishConstruction(c);
    c.ore = 20; c.goods = 0; c.food = 0;
    const rep = tickColony(c, local);
    expect(rep.producedGoods).toBe(0); // keine Mine/Energie -> stille Fabrik
    expect(rep.foodProduced).toBeGreaterThanOrEqual(6); // Hydroponik (intro-Ration + Hydro) trotz Negativbilanz
  });

  it('13) Forschung: +20 % Hydroponik, −1 Arbeiter (Automatisierung), −1 Energie (Klima)', () => {
    const local = syntheticMap();
    const c = newColony();
    c.population = 10;
    c.research = ['optimized_hydroponics'];
    expect(placeBuilding(c, local, 'HYDROPONICS', 0, 0).ok).toBe(true);
    finishConstruction(c);
    const hydro = c.buildings.find((b) => b.type === 'HYDROPONICS')!;
    expect(buildingStatus(c, local, hydro).nominalPerDay).toBeCloseTo(7.2);
    c.research = ['automated_food'];
    expect(effectivePopulationUse(c, hydro)).toBe(1); // 2 − 1
    expect(staffingSummary(c).required).toBe(1);

    const c2 = newColony();
    const clim = placeBuilding(c2, local, 'CLIMATE_GREENHOUSE', 0, 0);
    expect(clim.ok).toBe(true);
    finishConstruction(c2);
    c2.population = 10;
    expect(energyBalance(c2).used).toBe(4);
    c2.research = ['efficient_climate'];
    expect(energyBalance(c2).used).toBe(3);
  });

  it('Planetengebäude nur auf passendem Planetentyp baubar', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'COLONY_CENTER', 0, 0).ok).toBe(true);
    finishConstruction(c);
    const wrong = placeBuilding(c, local, 'GEO_HYDRO', 5, 0, { planetHasCapital: true, planetKind: 'EARTH_LIKE' });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.error).toBe('WRONG_PLANET');
    const right = placeBuilding(c, local, 'GEO_HYDRO', 5, 0, { planetHasCapital: true, planetKind: 'LAVA' });
    expect(right.ok).toBe(true);
    if (right.ok) expect(buildingStatus(c, local, right.building).nominalPerDay).toBe(7);
  });
});

describe('100-Tage-Simulation', () => {
  it('Stabil: Wachstum stoppt bei Bilanz 0, Vorrat bleibt positiv, keine Rationierung', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(placeBuilding(c, local, 'HABITAT', 1, 1).ok).toBe(true);
    expect(placeBuilding(c, local, 'HABITAT', 1, 3).ok).toBe(true); // zweites Haus: Wohnraum 26 reicht bis Pop 20
    expect(placeBuilding(c, local, 'POWER_PLANT', 2, 0).ok).toBe(true);
    expect(placeBuilding(c, local, 'HYDROPONICS', 6, 0).ok).toBe(true);
    expect(placeBuilding(c, local, 'HYDROPONICS', 6, 3).ok).toBe(true);
    expect(placeBuilding(c, local, 'HYDROPONICS', 6, 5).ok).toBe(true);
    expect(placeBuilding(c, local, 'COLONY_CENTER', 10, 0).ok).toBe(true);
    finishConstruction(c);
    c.population = 10;
    c.food = 100; c.goods = 100;
    // Produktion: Basis (Zentrum fertig) +2 + 3×6 Hydro = 20/Tag.
    for (let day = 0; day < 100; day++) tickColony(c, local);
    expect(c.population).toBe(20); // wächst bis Verbrauch = Produktion, dann Bilanz 0 -> Stopp
    expect(c.food).toBeGreaterThan(0);
    expect(c.emergencyRationing).toBeFalsy();
    expect(c.satisfaction).toBe(100);
    expect(foodSupplyInfo(c, local).balance).toBe(0);
  });

  it('Reichweite & Anzeige-Werte (FoodSupplyInfo)', () => {
    const { c, local } = setup(10, 35, false);
    const info = foodSupplyInfo(c, local, 4);
    expect(info.consumptionNormal).toBe(10);
    expect(info.rangeDays).toBe(3); // 35 / 10
    expect(info.balance).toBe(info.production + 4 - 10);
  });
});
