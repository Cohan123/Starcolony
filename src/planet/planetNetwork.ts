/**
 * Interplanetares Kolonie-Netz (Routen auf der Planet/Embark-Karte).
 *
 * Eine Kolonie ist ans Planetennetz angeschlossen, wenn eine ihrer
 * Straßen bis an den Rand der lokalen Karte (48×48) führt — die
 * Rand-Zelle ist die **Anschlussstelle (Tor)** zur Planetenoberfläche.
 * Tore sind Torstationen auf der Weltkarte: Zwischen je zwei Toren
 * einer Welt existiert eine Handelsroute (Bogen mit Kontrollpunkten,
 * rendering in `worldView`). Steht eine Kolonie mit Tor allein, wird
 * sie als Außenposten geführt (Route zum nächsten Tor, sobald eines
 * entsteht — alle Tore einer Welt sind paarweise verbunden).
 *
 * Reine Logik (kein Canvas): Tor-Erkennung aus `LocalMap`+`ColonyState`,
 * Routen-Zusammenstellung aus den Kolonien des Spielstands, Setzen von
 * `ColonyState.planetNetwork` für den Handels-Tick.
 */
import type { ColonyState } from '../colony/simulation';
import {
  colonyDisplayName, roadList, storageCapacity, getStock, setStock,
  canExportResource, canImportResource, hasStaffedLogisticsHub,
  TRADE_RESOURCES, type TradeResource,
} from '../colony/simulation';
import type { LocalMap } from '../local/localMap';
import { hashTick } from '../colony/simulation';

export interface GateInfo {
  /** Zellen, die am Kartenrand liegen (x=0, x=w-1, y=0 oder y=h-1). */
  cells: Array<{ x: number; y: number }>;
  /** Schwerpunkt der Tor-Zellen (Kartenkoordinaten 0..1). */
  centroid: { x: number; y: number };
  count: number;
}

/** Tor-Anschlussstellen einer Kolonie: Straßen-Zellen am Kartenrand. */
export function gateAnchors(local: LocalMap, colony: ColonyState): GateInfo | null {
  const cells = roadList(colony).filter((r) =>
    r.x === 0 || r.y === 0 || r.x === local.width - 1 || r.y === local.height - 1);
  if (!cells.length) return null;
  const cx = cells.reduce((s, c) => s + c.x, 0) / cells.length;
  const cy = cells.reduce((s, c) => s + c.y, 0) / cells.length;
  return {
    cells,
    centroid: { x: (cx + 0.5) / local.width, y: (cy + 0.5) / local.height },
    count: cells.length,
  };
}

export interface PlanetColony {
  /** Index in der Kolonien-Liste des Spielstands (stabil über Save-Load). */
  index: number;
  tileIndex: number;
  /** Welt-Koordinaten des Landeplatzes. */
  tileX: number;
  tileY: number;
  gate: GateInfo | null;
  /** Mit dieser Kolonie verbundene andere Kolonien (Routen-Partner). */
  routePartners: number[];
  /** Enthält das Koloniezentrum (Hauptstadt des Planeten). */
  isCapital: boolean;
  /** Anzeigename (benutzerdefiniert oder „Kolonie N“). */
  name: string;
}

/** Gibt es auf diesem Planeten bereits ein Koloniezentrum (in irgendeiner Kolonie)? */
export function planetHasColonyCenter(colonies: Array<{ colony: ColonyState | null }>): boolean {
  return colonies.some((c) => c.colony?.buildings.some((b) => b.type === 'COLONY_CENTER'));
}

export interface PlanetRoute {
  a: number;
  b: number;
  /** Bogen-Kontrollpunkt (Welt-Koordinaten, für quadratische Bézier). */
  control: { x: number; y: number };
  /** Wegpunkte entlang des Bogens (für geradlinige Segmente im Rendering). */
  points: Array<{ x: number; y: number }>;
}

/** Alle Kolonien mit Toren auf einer Welt paarweise routen. */
export function planetRoutes(colonies: PlanetColony[], worldW: number, worldH: number): PlanetRoute[] {
  const gated = colonies.filter((c) => c.gate !== null);
  const routes: PlanetRoute[] = [];
  for (let i = 0; i < gated.length; i++) {
    for (let j = i + 1; j < gated.length; j++) {
      const A = gated[i], B = gated[j];
      const midX = (A.tileX + B.tileX) / 2;
      const midY = (A.tileY + B.tileY) / 2;
      const dx = B.tileX - A.tileX, dy = B.tileY - A.tileY;
      const dist = Math.hypot(dx, dy);
      // Kontrollpunkt: Mittig, senkrecht zum Verbindungsweg abgesetzt.
      const lift = dist * 0.28;
      const px = dist > 0 ? (-dy / dist) * lift : 0;
      const py = dist > 0 ? (dx / dist) * lift : 0;
      const control = {
        x: Math.min(worldW - 1, Math.max(0, midX + px)),
        y: Math.min(worldH - 1, Math.max(0, midY + py)),
      };
      const points: Array<{ x: number; y: number }> = [];
      const steps = 16;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const u = 1 - t;
        points.push({
          x: u * u * A.tileX + 2 * u * t * control.x + t * t * B.tileX,
          y: u * u * A.tileY + 2 * u * t * control.y + t * t * B.tileY,
        });
      }
      routes.push({ a: A.index, b: B.index, control, points });
    }
  }
  return routes;
}

/**
 * Kolonien-Status aus Spielstand ableiten und `planetNetwork` frisch setzen
 * (für den Handels-Tick). Wird bei Landung + Laden aufgerufen.
 * Aktuell kennt ein Spielstand eine aktive Kolonie; die Struktur trägt
 * bereits mehrere (für Außenposten-Erweiterungen).
 */
export function refreshPlanetNetwork(colonies: Array<{ local: LocalMap | null; colony: ColonyState | null }>, baseSeed: number): PlanetColony[] {
  const result: PlanetColony[] = [];
  colonises(colonies).forEach((entry, index) => {
    const gate = entry.local && entry.colony ? gateAnchors(entry.local, entry.colony) : null;
    const partners: number[] = [];
    // Partner sind alle anderen Kolonien mit Tor (paarweise Routen).
    result.push({
      index,
      tileIndex: entry.local!.parentTileIndex,
      tileX: entry.local!.parentTileX,
      tileY: entry.local!.parentTileY,
      gate,
      routePartners: partners,
      isCapital: entry.colony?.buildings.some((b) => b.type === 'COLONY_CENTER') ?? false,
      name: entry.colony ? colonyDisplayName(entry.colony, index) : `Kolonie ${index + 1}`,
    });
  });
  for (const c of result) {
    c.routePartners = result
      .filter((o) => o.index !== c.index && o.gate !== null && c.gate !== null)
      .map((o) => o.index);
  }
  result.forEach((c, i) => {
    const entry = colonises(colonies)[i];
    if (entry.colony) {
      entry.colony.planetNetwork = {
        connectedColonies: c.routePartners.length,
        seed: (baseSeed ^ Math.imul(c.index + 1, 0x9e3779b1)) >>> 0,
      };
    }
  });
  return result;
}

function colonises(list: Array<{ local: LocalMap | null; colony: ColonyState | null }>) {
  return list.filter((e) => e.local !== null);
}

/** Laufende Warensendung zwischen zwei Kolonien (über tileIndex identifiziert). */
export interface Shipment {
  id: number;
  fromTile: number;
  toTile: number;
  resource: TradeResource;
  amount: number;
  daysRemaining: number;
}

/** Sollbestand je Ware (Ziel der Versorgung) — Konstanten an einer Stelle. */
export const TRADE_TARGET_ORE = 50;
export const TRADE_TARGET_GOODS = 20;
export const TRADE_TARGET_FOOD_PER_POP = 5;
export const TRADE_TARGET_OTHER = 10;

/** Versandmenge je Sender, Ware und Tag (Basis); besetztes Logistikzentrum verdoppelt. */
export const SHIPMENT_AMOUNT_ORE = 4;
export const SHIPMENT_AMOUNT_GOODS = 3;
export const SHIPMENT_AMOUNT_FOOD = 4;
export const SHIPMENT_AMOUNT_OTHER = 2;
/** Kacheln pro Tag: Laufzeit = max(1, ceil(Kachelabstand / 8)) Tage. */
export const SHIPMENT_TILES_PER_DAY = 8;

export function targetStockOf(c: ColonyState, resource: TradeResource): number {
  if (resource === 'ore') return TRADE_TARGET_ORE;
  if (resource === 'goods') return TRADE_TARGET_GOODS;
  if (resource === 'food') return TRADE_TARGET_FOOD_PER_POP * c.population;
  return TRADE_TARGET_OTHER;
}

export function shipmentAmountPerDay(c: ColonyState, resource: TradeResource): number {
  const base = resource === 'ore' ? SHIPMENT_AMOUNT_ORE
    : resource === 'goods' ? SHIPMENT_AMOUNT_GOODS
    : resource === 'food' ? SHIPMENT_AMOUNT_FOOD
    : SHIPMENT_AMOUNT_OTHER;
  return hasStaffedLogisticsHub(c) ? base * 2 : base;
}

/** Laufzeit in Tagen aus dem Kachelabstand (parentTileX/parentTileY). */
export function shipmentTravelDays(from: { tileX: number; tileY: number }, to: { tileX: number; tileY: number }): number {
  const distance = Math.hypot(to.tileX - from.tileX, to.tileY - from.tileY);
  return Math.max(1, Math.ceil(distance / SHIPMENT_TILES_PER_DAY));
}

/** Kolonie für die Transportplanung: Karte (Tor/Koordinaten) + Zustand. */
export interface TradeColony {
  local: LocalMap;
  colony: ColonyState;
}

interface TradeNodeInfo {
  tileIndex: number;
  tileX: number;
  tileY: number;
  gate: boolean;
  colony: ColonyState;
}

function hasGate(local: LocalMap, colony: ColonyState): boolean {
  const roads = colony.roads ?? [];
  return roads.some((r) => r.x === 0 || r.y === 0 || r.x === local.width - 1 || r.y === local.height - 1);
}

function tradeNodeInfo(node: TradeColony): TradeNodeInfo {
  const { local, colony } = node;
  return {
    tileIndex: local.parentTileIndex,
    tileX: local.parentTileX,
    tileY: local.parentTileY,
    gate: hasGate(local, colony),
    colony,
  };
}

export interface PlannedShipment {
  fromTile: number;
  toTile: number;
  resource: TradeResource;
  amount: number;
  daysRemaining: number;
}

/**
 * Reine Planung (deterministisch, ohne Mutation): berechnet aus dem Stand zu
 * Tagesbeginn alle neuen Sendungen. Angebot = Bestand − Soll; Bedarf =
 * Soll − Bestand − bereits zu dieser Kolonie unterwegs. Größter Bedarf zuerst,
 * bei Gleichstand kleinerer tileIndex; Versand nur mit Tor bei Sender und
 * Empfänger und je Sender/Ware/Tag gedeckelt.
 */
export function planShipments(nodes: TradeColony[], shipments: Shipment[]): PlannedShipment[] {
  const infos = nodes.map(tradeNodeInfo);
  const planned: PlannedShipment[] = [];

  for (const resource of TRADE_RESOURCES) {
    // Bereits zu dieser Kolonie unterwegs (gesamte Sendungsmenge dieser Ware).
    const incoming = new Map<number, number>();
    for (const sh of shipments) {
      if (sh.resource !== resource || sh.amount <= 0) continue;
      incoming.set(sh.toTile, (incoming.get(sh.toTile) ?? 0) + sh.amount);
    }

    interface Offer { info: TradeNodeInfo; remaining: number; capLeft: number; }
    interface Need { info: TradeNodeInfo; remaining: number; }
    const offers: Offer[] = [];
    const needs: Need[] = [];

    for (const info of infos) {
      const c = info.colony;
      const target = targetStockOf(c, resource);
      const stock = getStock(c, resource);
      const offer = Math.max(0, stock - target);
      const need = Math.max(0, target - stock - (incoming.get(info.tileIndex) ?? 0));
      if (offer > 0 && info.gate && canExportResource(c, resource)) {
        offers.push({ info, remaining: offer, capLeft: shipmentAmountPerDay(c, resource) });
      }
      if (need > 0 && info.gate && canImportResource(c, resource)) {
        needs.push({ info, remaining: need });
      }
    }
    if (!offers.length || !needs.length) continue;

    // Größter Bedarf zuerst, bei Gleichstand kleinerer tileIndex.
    needs.sort((a, b) => (b.remaining - a.remaining) || (a.info.tileIndex - b.info.tileIndex));
    // Sender deterministisch: größtes Angebot zuerst, bei Gleichstand kleinerer tileIndex.
    offers.sort((a, b) => (b.remaining - a.remaining) || (a.info.tileIndex - b.info.tileIndex));

    for (const need of needs) {
      for (const offer of offers) {
        if (need.remaining <= 0) break;
        if (offer.remaining <= 0 || offer.capLeft <= 0) continue;
        if (offer.info.tileIndex === need.info.tileIndex) continue;
        const amount = Math.min(need.remaining, offer.remaining, offer.capLeft);
        if (amount <= 0) continue;
        planned.push({
          fromTile: offer.info.tileIndex,
          toTile: need.info.tileIndex,
          resource,
          amount,
          daysRemaining: shipmentTravelDays(offer.info, need.info),
        });
        need.remaining -= amount;
        offer.remaining -= amount;
        offer.capLeft -= amount;
      }
    }
  }
  return planned;
}

export interface TradeDelivery {
  shipmentId: number;
  fromTile: number;
  toTile: number;
  resource: TradeResource;
  amount: number;
}

export interface TradeDayResult {
  deliveries: TradeDelivery[];
  dispatches: PlannedShipment[];
  shipments: Shipment[];
  /** Netto-Bestandsänderung je Kachel (Ankunft − Versand). */
  perColonyOre: Map<number, number>;
  perColonyGoods: Map<number, number>;
  perColonyFood: Map<number, number>;
  /** Für den Tick: heute angekommene minus heute versandte Nahrung (je Kachel). */
  foodTradeDelta: Map<number, number>;
}

/**
 * Ein Handelstag auf den übergebenen Zuständen: Ankünfte → neue Sendungen.
 * Der Kolonie-Tick folgt danach in `doTick`. Mutiert Kolonien/Sendungen;
 * für die Vorschau Klone übergeben (s. `previewTradeDay`).
 */
export function runTradeDay(nodes: TradeColony[], shipments: Shipment[]): TradeDayResult {
  const byTile = new Map<number, TradeColony>();
  for (const node of nodes) byTile.set(node.local.parentTileIndex, node);

  const perColonyOre = new Map<number, number>();
  const perColonyGoods = new Map<number, number>();
  const perColonyFood = new Map<number, number>();
  const addDelta = (tile: number, resource: TradeResource, delta: number): void => {
    const map = resource === 'ore' ? perColonyOre
      : resource === 'goods' ? perColonyGoods
      : resource === 'food' ? perColonyFood
      : null;
    if (map) map.set(tile, (map.get(tile) ?? 0) + delta);
  };

  // 1) Ankünfte: Laufzeit herunterzählen; fällige Sendungen liefern, Rest bleibt unterwegs.
  const remaining: Shipment[] = [];
  const deliveries: TradeDelivery[] = [];
  for (const sh of shipments) {
    if (sh.amount <= 0) continue;
    if (sh.daysRemaining > 1) {
      remaining.push({ ...sh, daysRemaining: sh.daysRemaining - 1 });
      continue;
    }
    const target = byTile.get(sh.toTile);
    if (!target) {
      remaining.push({ ...sh, daysRemaining: Math.max(1, sh.daysRemaining) });
      continue;
    }
    const cap = storageCapacity(target.colony);
    const current = getStock(target.colony, sh.resource);
    const room = Math.max(0, cap - current);
    const delivered = Math.min(sh.amount, room);
    if (delivered > 0) {
      setStock(target.colony, sh.resource, current + delivered);
      addDelta(sh.toTile, sh.resource, delivered);
      deliveries.push({ shipmentId: sh.id, fromTile: sh.fromTile, toTile: sh.toTile, resource: sh.resource, amount: delivered });
    }
    const leftover = sh.amount - delivered;
    if (leftover > 0) remaining.push({ ...sh, amount: leftover, daysRemaining: 1 });
  }

  // 2) Neue Sendungen planen (rein auf dem Stand nach den Ankünften) und sofort abbuchen.
  const dispatches = planShipments(nodes, remaining);
  let nextId = shipments.reduce((max, sh) => Math.max(max, sh.id), 0) + 1;
  const nextShipments = [...remaining];
  for (const d of dispatches) {
    const sender = byTile.get(d.fromTile);
    if (!sender) continue;
    const stock = getStock(sender.colony, d.resource);
    setStock(sender.colony, d.resource, Math.max(0, stock - d.amount));
    addDelta(d.fromTile, d.resource, -d.amount);
    nextShipments.push({
      id: nextId++,
      fromTile: d.fromTile,
      toTile: d.toTile,
      resource: d.resource,
      amount: d.amount,
      daysRemaining: d.daysRemaining,
    });
  }

  return {
    deliveries,
    dispatches,
    shipments: nextShipments,
    perColonyOre,
    perColonyGoods,
    perColonyFood,
    foodTradeDelta: perColonyFood,
  };
}

/** Kolonie-Kopie für die Handelsvorschau (Bestände inkl. `stock` und Sendungen). */
export function cloneColonyForTrade(c: ColonyState): ColonyState {
  return {
    ...c,
    buildings: c.buildings.map((b) => ({ ...b })),
    roads: c.roads ? c.roads.map((r) => ({ ...r })) : [],
    rails: c.rails?.map((r) => ({ ...r })),
    routing: c.routing
      ? {
          ...c.routing,
          blockedExport: c.routing.blockedExport ? [...c.routing.blockedExport] : undefined,
          blockedImport: c.routing.blockedImport ? [...c.routing.blockedImport] : undefined,
        }
      : undefined,
    stock: c.stock ? { ...c.stock } : undefined,
  };
}

/** Vorschau eines Handelstags auf Kopien — verändert weder Kolonien noch Sendungen. */
export function previewTradeDay(nodes: TradeColony[], shipments: Shipment[]): TradeDayResult {
  return runTradeDay(
    nodes.map((n) => ({ local: n.local, colony: cloneColonyForTrade(n.colony) })),
    shipments.map((sh) => ({ ...sh })),
  );
}

/** Deterministischer Seed-Anteil für Tor-Routen (Render-Stabilität). */
export function routeSeed(indexA: number, indexB: number): number {
  return hashTick((indexA + 1) * 1000003, indexB * 9176 + 77);
}
