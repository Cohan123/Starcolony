import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import {
  newColony, placeBuilding, finishConstruction, getStock, setStock,
  routingOf, setResourceRoutingAllowed, canExportResource, canImportResource,
  hasStaffedLogisticsHub, type ColonyState,
} from '../src/colony/simulation';
import {
  planShipments, runTradeDay, previewTradeDay, targetStockOf, shipmentAmountPerDay,
  shipmentTravelDays, SHIPMENT_TILES_PER_DAY, TRADE_TARGET_ORE, TRADE_TARGET_GOODS,
  TRADE_TARGET_FOOD_PER_POP, TRADE_TARGET_OTHER, type Shipment, type TradeColony,
} from '../src/planet/planetNetwork';
import { newGame, serializeGame, deserializeGame } from '../src/save/savegame';

function syntheticMap(parentX = 0, parentY = 0): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
    tiles.push({
      x, y, elevation: 200, rainfall: 50, temperature: 55, drainage: 50,
      volcanism: 10, savagery: 10, biome: 'GRASSLAND', water: 'NONE',
      rockName: 'Granit', flux: false, aquifer: false, oreRichness: 20,
    });
  }
  return {
    width: 14, height: 14, parentTileIndex: parentY * 129 + parentX,
    parentTileX: parentX, parentTileY: parentY, parentBiome: 'GRASSLAND', tiles,
  };
}

function withGate(c: ColonyState): void {
  c.roads = [{ x: 0, y: 6 }];
}

function node(local: LocalMap, colony: ColonyState): TradeColony {
  return { local, colony };
}

function pair(distance = 4, withHubs = false): {
  la: LocalMap; lb: LocalMap; a: ColonyState; b: ColonyState;
} {
  const la = syntheticMap(0, 0);
  const lb = syntheticMap(distance, 0);
  const a = newColony();
  const b = newColony();
  if (withHubs) {
    expect(placeBuilding(a, la, 'LOGISTICS_HUB', 0, 0).ok).toBe(true);
    expect(placeBuilding(b, lb, 'LOGISTICS_HUB', 0, 0).ok).toBe(true);
    finishConstruction(a);
    finishConstruction(b);
  }
  withGate(a);
  withGate(b);
  return { la, lb, a, b };
}

describe('Transporte: Abnahmekriterien', () => {
  it('Zwei Kolonien mit je 80 Gütern: keine Sendung', () => {
    const { la, lb, a, b } = pair();
    a.goods = 80;
    b.goods = 80;
    const res = runTradeDay([node(la, a), node(lb, b)], []);
    expect(res.dispatches).toHaveLength(0);
    expect(res.shipments).toHaveLength(0);
    expect(a.goods).toBe(80);
    expect(b.goods).toBe(80);
  });

  it('80 gegen 0 Güter: Abgang sofort, Ankunft nach Laufzeit, Gesamtmenge bleibt gleich', () => {
    const { la, lb, a, b } = pair(20); // Abstand 20 -> ceil(20/8) = 3 Tage
    a.goods = 80;
    b.goods = 0;
    const totalGoods = (ships: Shipment[]) =>
      a.goods + b.goods + ships.reduce((s, sh) => s + (sh.resource === 'goods' ? sh.amount : 0), 0);

    let res = runTradeDay([node(la, a), node(lb, b)], []);
    let ships = res.shipments;
    expect(res.dispatches).toHaveLength(1);
    expect(res.dispatches[0]).toMatchObject({
      fromTile: la.parentTileIndex, toTile: lb.parentTileIndex,
      resource: 'goods', amount: 3, daysRemaining: 3,
    });
    expect(a.goods).toBe(77); // Abgang sofort abgebucht
    expect(b.goods).toBe(0);  // noch nicht angekommen
    expect(ships).toHaveLength(1);
    expect(totalGoods(ships)).toBe(80);

    // Tag 2 und 3: weiterhin keine Ankunft, Gesamtmenge konstant.
    for (let day = 2; day <= 3; day++) {
      res = runTradeDay([node(la, a), node(lb, b)], ships);
      ships = res.shipments;
      expect(b.goods).toBe(0);
      expect(totalGoods(ships)).toBe(80);
    }

    // Tag 4: die erste Sendung ist nach 3 Tagen Laufzeit angekommen.
    res = runTradeDay([node(la, a), node(lb, b)], ships);
    ships = res.shipments;
    expect(res.deliveries.some((d) => d.amount === 3 && d.toTile === lb.parentTileIndex)).toBe(true);
    expect(b.goods).toBeGreaterThanOrEqual(3);
    expect(totalGoods(ships)).toBe(80);
  });

  it('Unterwegs befindliche Ware wird nicht doppelt bestellt', () => {
    const { la, lb, a, b } = pair();
    a.goods = 80;
    b.goods = 0;
    // Bedarf 20, bereits 20 unterwegs -> kein neuer Versand.
    const full: Shipment[] = [{
      id: 7, fromTile: la.parentTileIndex, toTile: lb.parentTileIndex,
      resource: 'goods', amount: 20, daysRemaining: 2,
    }];
    let res = runTradeDay([node(la, a), node(lb, b)], full);
    expect(res.dispatches).toHaveLength(0);
    expect(a.goods).toBe(80);
    expect(res.shipments).toEqual([{ ...full[0], daysRemaining: 1 }]);

    // Bedarf 20, bereits 18 unterwegs -> nur noch 2 werden neu versandt.
    const partial: Shipment[] = [{ ...full[0], amount: 18 }];
    res = runTradeDay([node(la, a), node(lb, b)], partial);
    expect(res.dispatches).toHaveLength(1);
    expect(res.dispatches[0]).toMatchObject({ resource: 'goods', amount: 2 });
  });

  it('Volles Ziellager: Ware bleibt unterwegs und geht nicht verloren', () => {
    const { la, lb, a, b } = pair(); // Laufzeit 1 Tag
    a.goods = 80;
    b.goods = 0;
    let res = runTradeDay([node(la, a), node(lb, b)], []);
    let ships = res.shipments;
    expect(res.dispatches[0].daysRemaining).toBe(1);
    // Ziellager vor der Ankunft füllen (Basis-Kapazität 300).
    b.goods = 300;
    const total = () => a.goods + b.goods + ships.reduce((s, sh) => s + sh.amount, 0);
    const before = total();

    res = runTradeDay([node(la, a), node(lb, b)], ships);
    ships = res.shipments;
    expect(res.deliveries).toHaveLength(0);
    expect(ships).toHaveLength(1);
    expect(ships[0]).toMatchObject({ toTile: lb.parentTileIndex, resource: 'goods', amount: 3, daysRemaining: 1 });
    expect(b.goods).toBe(300);
    expect(total()).toBe(before);

    // Auch am nächsten Tag bleibt die Sendung unterwegs.
    res = runTradeDay([node(la, a), node(lb, b)], ships);
    ships = res.shipments;
    expect(ships).toHaveLength(1);
    expect(b.goods).toBe(300);
    expect(total()).toBe(before);
  });

  it('Sendungen überstehen Speichern und Laden; alter Spielstand lädt mit leerer Liste', () => {
    const state = newGame('shipment-save-seed');
    const shipments: Shipment[] = [
      { id: 3, fromTile: 10, toTile: 20, resource: 'water', amount: 4, daysRemaining: 2 },
      { id: 4, fromTile: 20, toTile: 10, resource: 'food', amount: 1.5, daysRemaining: 1 },
    ];
    state.shipments = shipments;
    const loaded = deserializeGame(serializeGame(state));
    expect(loaded.shipments).toEqual(shipments);

    const raw = JSON.parse(serializeGame(state));
    delete raw.shipments;
    const oldLoaded = deserializeGame(JSON.stringify(raw));
    expect(oldLoaded.shipments).toEqual([]);
  });

  it('tradePreview lässt den Zustand unverändert', () => {
    const { la, lb, a, b } = pair();
    a.goods = 80;
    a.stock = { water: 50, metal: 12 };
    b.goods = 0;
    b.stock = { water: 0, metal: 0 };
    const shipments: Shipment[] = [{
      id: 1, fromTile: lb.parentTileIndex, toTile: la.parentTileIndex,
      resource: 'food', amount: 2, daysRemaining: 1,
    }];
    const snapshot = JSON.stringify({ a, b, shipments });
    const res = previewTradeDay([node(la, a), node(lb, b)], shipments);
    expect(res.dispatches.length).toBeGreaterThan(0);
    expect(res.shipments.length).toBeGreaterThan(0);
    expect(JSON.stringify({ a, b, shipments })).toBe(snapshot);
    expect(a.goods).toBe(80);
    expect(b.goods).toBe(0);
    expect(a.stock).toEqual({ water: 50, metal: 12 });
    expect(b.stock).toEqual({ water: 0, metal: 0 });
  });
});

describe('Transporte: Planung und Regeln', () => {
  it('Sollbestände, Tagesmengen und Laufzeit-Konstanten', () => {
    const c = newColony();
    c.population = 7;
    expect([TRADE_TARGET_ORE, TRADE_TARGET_GOODS, TRADE_TARGET_FOOD_PER_POP, TRADE_TARGET_OTHER]).toEqual([50, 20, 5, 10]);
    expect(targetStockOf(c, 'ore')).toBe(50);
    expect(targetStockOf(c, 'goods')).toBe(20);
    expect(targetStockOf(c, 'food')).toBe(35);
    expect(targetStockOf(c, 'water')).toBe(10);
    expect(targetStockOf(c, 'luxury')).toBe(10);

    expect([shipmentAmountPerDay(c, 'ore'), shipmentAmountPerDay(c, 'goods'), shipmentAmountPerDay(c, 'food'), shipmentAmountPerDay(c, 'water')])
      .toEqual([4, 3, 4, 2]);

    const local = syntheticMap();
    const hub = newColony();
    expect(placeBuilding(hub, local, 'LOGISTICS_HUB', 0, 0).ok).toBe(true);
    finishConstruction(hub);
    expect(hasStaffedLogisticsHub(hub)).toBe(true);
    expect([shipmentAmountPerDay(hub, 'ore'), shipmentAmountPerDay(hub, 'goods'), shipmentAmountPerDay(hub, 'food'), shipmentAmountPerDay(hub, 'metal')])
      .toEqual([8, 6, 8, 4]);

    expect(SHIPMENT_TILES_PER_DAY).toBe(8);
    expect(shipmentTravelDays({ tileX: 0, tileY: 0 }, { tileX: 0, tileY: 0 })).toBe(1);
    expect(shipmentTravelDays({ tileX: 0, tileY: 0 }, { tileX: 8, tileY: 0 })).toBe(1);
    expect(shipmentTravelDays({ tileX: 0, tileY: 0 }, { tileX: 9, tileY: 0 })).toBe(2);
    expect(shipmentTravelDays({ tileX: 0, tileY: 0 }, { tileX: 6, tileY: 8 })).toBe(2); // Abstand 10
  });

  it('Gemeinsamer Bestands-Zugriff kapselt Felder und stock', () => {
    const c = newColony();
    c.ore = 11; c.goods = 22; c.food = 33; c.stock = { water: 44 };
    expect(getStock(c, 'ore')).toBe(11);
    expect(getStock(c, 'goods')).toBe(22);
    expect(getStock(c, 'food')).toBe(33);
    expect(getStock(c, 'water')).toBe(44);
    expect(getStock(c, 'gas')).toBe(0);
    setStock(c, 'ore', 5); setStock(c, 'goods', 6); setStock(c, 'food', 7); setStock(c, 'water', 8);
    expect([c.ore, c.goods, c.food]).toEqual([5, 6, 7]);
    expect(c.stock?.water).toBe(8);
  });

  it('Neue Waren (stock) werden versandt und beim Empfänger gutgeschrieben', () => {
    const { la, lb, a, b } = pair();
    a.stock = { water: 50 };
    b.stock = { water: 0 };
    let res = runTradeDay([node(la, a), node(lb, b)], []);
    const waterDispatch = res.dispatches.find((d) => d.resource === 'water');
    expect(waterDispatch).toMatchObject({ amount: 2, daysRemaining: 1 });
    expect(a.stock.water).toBe(48);
    expect(b.stock.water).toBe(0);
    res = runTradeDay([node(la, a), node(lb, b)], res.shipments);
    expect(res.deliveries.some((d) => d.resource === 'water' && d.amount === 2)).toBe(true);
    expect(b.stock.water).toBeGreaterThanOrEqual(2);
  });

  it('Richtlinien: Sperrlisten für neue Waren nur mit besetztem Logistikzentrum wirksam', () => {
    const { la, lb, a, b } = pair(4, true);
    a.stock = { water: 50 };
    b.stock = { water: 0 };
    setResourceRoutingAllowed(a, 'water', 'export', false);
    expect(routingOf(a).blockedExport).toEqual(['water']);
    expect(canExportResource(a, 'water')).toBe(false);
    let res = runTradeDay([node(la, a), node(lb, b)], []);
    expect(res.dispatches.filter((d) => d.resource === 'water')).toHaveLength(0);
    expect(a.stock.water).toBe(50);

    setResourceRoutingAllowed(a, 'water', 'export', true);
    expect(routingOf(a).blockedExport).toBeUndefined();
    expect(canExportResource(a, 'water')).toBe(true);

    setResourceRoutingAllowed(b, 'water', 'import', false);
    expect(canImportResource(b, 'water')).toBe(false);
    res = runTradeDay([node(la, a), node(lb, b)], []);
    expect(res.dispatches.filter((d) => d.resource === 'water')).toHaveLength(0);

    setResourceRoutingAllowed(b, 'water', 'import', true);
    res = runTradeDay([node(la, a), node(lb, b)], []);
    expect(res.dispatches.find((d) => d.resource === 'water')?.amount).toBe(4); // besetztes Zentrum: 2 × 2

    // Unbesetztes Logistikzentrum: Sperre unwirksam, Standard-Richtlinien + Basis-Kapazität.
    a.population = 0;
    b.population = 0;
    setResourceRoutingAllowed(a, 'water', 'export', false);
    a.stock = { water: 50 };
    res = runTradeDay([node(la, a), node(lb, b)], []);
    expect(res.dispatches.find((d) => d.resource === 'water')?.amount).toBe(2);
    expect(routingOf(a).blockedImport).toBeUndefined();
  });

  it('Versand braucht Tor bei Sender und Empfänger; gestartete Sendungen kommen auch ohne Tor an', () => {
    // Empfänger ohne Tor: kein Versand.
    let { la, lb, a, b } = pair();
    a.goods = 80; b.goods = 0;
    b.roads = [];
    expect(runTradeDay([node(la, a), node(lb, b)], []).dispatches).toHaveLength(0);

    // Sender ohne Tor: kein Versand.
    ({ la, lb, a, b } = pair());
    a.goods = 80; b.goods = 0;
    a.roads = [];
    expect(runTradeDay([node(la, a), node(lb, b)], []).dispatches).toHaveLength(0);

    // Mit Toren starten, dann Tore entfernen: Sendung kommt trotzdem an.
    ({ la, lb, a, b } = pair());
    a.goods = 80; b.goods = 0;
    let res = runTradeDay([node(la, a), node(lb, b)], []);
    expect(res.dispatches[0].resource).toBe('goods');
    a.roads = []; b.roads = [];
    res = runTradeDay([node(la, a), node(lb, b)], res.shipments);
    expect(res.deliveries.some((d) => d.resource === 'goods')).toBe(true);
    expect(b.goods).toBeGreaterThan(0);
  });

  it('foodTradeDelta = heute angekommene minus heute versandte Nahrung', () => {
    const { la, lb, a, b } = pair();
    a.food = 100;
    b.food = 0;
    let res = runTradeDay([node(la, a), node(lb, b)], []);
    expect(res.dispatches.find((d) => d.resource === 'food')).toMatchObject({ amount: 4, daysRemaining: 1 });
    expect(res.foodTradeDelta.get(la.parentTileIndex)).toBe(-4);
    expect(res.foodTradeDelta.get(lb.parentTileIndex) ?? 0).toBe(0);

    // Tag 2: 4 Nahrung kommen an, gleichzeitig werden 4 neu versandt.
    res = runTradeDay([node(la, a), node(lb, b)], res.shipments);
    expect(res.deliveries.some((d) => d.resource === 'food' && d.amount === 4)).toBe(true);
    expect(res.foodTradeDelta.get(lb.parentTileIndex)).toBe(4);
    expect(res.foodTradeDelta.get(la.parentTileIndex)).toBe(-4);
  });

  it('Planung deterministisch: größter Bedarf zuerst, Gleichstand → kleinerer tileIndex', () => {
    const la = syntheticMap(0, 0); // tileIndex 0
    const lb = syntheticMap(10, 0); // tileIndex 10
    const lc = syntheticMap(5, 0); // tileIndex 5
    const a = newColony();
    const b = newColony();
    const c = newColony();
    for (const x of [a, b, c]) withGate(x);
    a.goods = 80; // Angebot 60
    // Größter Bedarf: b (20), c nur 5.
    b.goods = 0;
    c.goods = 15;
    let plan = planShipments([node(la, a), node(lb, b), node(lc, c)], []);
    const goodsFirst = plan.filter((d) => d.resource === 'goods');
    expect(goodsFirst).toHaveLength(1);
    expect(goodsFirst[0]).toMatchObject({ toTile: lb.parentTileIndex, amount: 3 });

    // Gleichstand: b und c brauchen je 20 → kleinerer tileIndex (lc=5) wird zuerst bedient.
    c.goods = 0;
    plan = planShipments([node(la, a), node(lb, b), node(lc, c)], []);
    const tie = plan.filter((d) => d.resource === 'goods');
    expect(tie).toHaveLength(1);
    expect(tie[0]).toMatchObject({ toTile: lc.parentTileIndex, amount: 3 });
  });
});
