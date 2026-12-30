import { describe, it, expect } from 'vitest';
import type { LocalMap, LocalTile } from '../src/local/localMap';
import { newColony, placeRoad, placeBuilding, tickColony, type ColonyState } from '../src/colony/simulation';
import { gateAnchors, refreshPlanetNetwork, planetRoutes, runTradeDay } from '../src/planet/planetNetwork';

function syntheticMap(parentX = 0, parentY = 0): LocalMap {
  const tiles: LocalTile[] = [];
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
    tiles.push({
      x, y, elevation: 200, rainfall: 50, temperature: 55, drainage: 50,
      volcanism: 10, savagery: 10, biome: 'GRASSLAND', water: 'NONE',
      rockName: 'Granit', flux: false, aquifer: false, oreRichness: 20,
    });
  }
  return {
    width: 12, height: 12, parentTileIndex: parentY * 129 + parentX,
    parentTileX: parentX, parentTileY: parentY, parentBiome: 'GRASSLAND', tiles,
  };
}

function roadToEdge(c: ColonyState, local: LocalMap, edge: 'left' | 'right'): void {
  const y = 6;
  for (let x = edge === 'right' ? 11 : 0; edge === 'right' ? x >= 5 : x <= 6; x += edge === 'right' ? -1 : 1) {
    const r = placeRoad(c, local, x, y);
    expect(r.ok || (!r.ok && r.error === 'ALREADY_ROAD')).toBe(true);
  }
}

describe('Planetennetz: Tor-Anschlüsse & Routen', () => {
  it('Tor nur bei Rand-Straße; Schwerpunkt am Rand', () => {
    const local = syntheticMap();
    const c = newColony();
    expect(gateAnchors(local, c)).toBeNull();
    expect(placeRoad(c, local, 5, 6).ok).toBe(true); // innen: kein Tor
    expect(gateAnchors(local, c)).toBeNull();
    roadToEdge(c, local, 'right');
    const gate = gateAnchors(local, c);
    expect(gate).not.toBeNull();
    expect(gate!.count).toBeGreaterThanOrEqual(1);
    expect(gate!.centroid.x).toBeGreaterThan(0.85);
  });

  it('Zwei Tor-Kolonien bilden eine Route; eine allein keine', () => {
    const localA = syntheticMap(10, 10);
    const localB = syntheticMap(100, 20);
    const cA = newColony(), cB = newColony();
    roadToEdge(cA, localA, 'right');
    roadToEdge(cB, localB, 'left');
    const pcs = refreshPlanetNetwork(
      [{ local: localA, colony: cA }, { local: localB, colony: cB }], 4242,
    );
    expect(pcs).toHaveLength(2);
    expect(pcs[0].routePartners).toEqual([1]);
    expect(pcs[1].routePartners).toEqual([0]);
    const routes = planetRoutes(pcs, 129, 129);
    expect(routes).toHaveLength(1);
    expect(routes[0].points).toHaveLength(17);
    // Bogen bleibt in der Welt
    for (const p of routes[0].points) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThan(129);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThan(129);
    }
    // planetNetwork am ColonyState gesetzt (Handels-Tick-Voraussetzung)
    expect(cA.planetNetwork?.connectedColonies).toBe(1);
    // Allein ohne Partner: Routen leer, aber Tor bleibt sichtbar
    const solo = refreshPlanetNetwork([{ local: localA, colony: newColony() }], 1);
    expect(planetRoutes(solo, 129, 129)).toHaveLength(0);
  });

  it('Versorgungshandel: Sendungen starten zwischen Tor-Kolonien, isolierte nicht', () => {
    const localRich = syntheticMap(10, 10);
    const localPoor = syntheticMap(20, 10);
    const rich = newColony(); rich.goods = 80;
    const poor = newColony();
    roadToEdge(rich, localRich, 'right');
    roadToEdge(poor, localPoor, 'left');
    rich.ore = 90; poor.ore = 2; poor.goods = 8;
    const nodes = [{ local: localRich, colony: rich }, { local: localPoor, colony: poor }];
    let res = runTradeDay(nodes, []);
    expect(res.dispatches.length).toBeGreaterThan(0);
    expect(rich.ore).toBeLessThan(90); // Abgang sofort
    expect(poor.ore).toBe(2); // erst unterwegs, Ankunft nach Laufzeit
    let shipments = res.shipments;
    for (let day = 0; day < 10; day++) {
      res = runTradeDay(nodes, shipments);
      shipments = res.shipments;
    }
    expect(poor.ore).toBeGreaterThan(2);
    expect(poor.goods).toBeGreaterThan(8);
    // Isoliert (ohne Tor): keine Sendungen, Bestände unverändert.
    const a = newColony(); a.ore = 90; a.goods = 80;
    const b = newColony(); b.ore = 2; b.goods = 8;
    const empty = runTradeDay([{ local: syntheticMap(), colony: a }, { local: syntheticMap(5, 5), colony: b }], []);
    expect(empty.dispatches).toHaveLength(0);
    expect(a.ore).toBe(90);
    expect(b.ore).toBe(2);
  });

  it('Tor nach Abriss der Rand-Straße verschwindet (Gate-Status folgt Zustand)', () => {
    const local = syntheticMap();
    const c = newColony();
    roadToEdge(c, local, 'left');
    expect(gateAnchors(local, c)).not.toBeNull();
    // Rand-Zellen (x=0) entfernen:
    for (const r of [...c.roads]) if (r.x === 0) expect(placeRoad.length).toBeGreaterThanOrEqual(0);
    // placeRoad-Entfernen geht nur über removeRoad — hier direkt filtern:
    c.roads = c.roads.filter((r) => r.x !== 0);
    expect(gateAnchors(local, c)).toBeNull();
  });
});
