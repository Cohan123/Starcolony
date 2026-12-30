import { describe, it, expect } from 'vitest';
import {
  GALAXY_ARMS, GALAXY_HOME_ID, GALAXY_SCAN_RANGE_LY, GALAXY_SYSTEM_COUNT,
  GALAXY_TRAVEL_SPEED_LY_PER_DAY, createGalaxy, discoverFromSystem, galaxyDiscovery,
  galaxyDistanceLy, galaxyNode, findGalaxyPath, normalizeGalaxy, resolveGalaxyArrival,
  startGalaxyTravel, travelPosition, travelProgress, travelRemainingDays,
} from '../src/galaxy/galaxy';
import { generateStarSystem, generateStarSummary } from '../src/system/starSystem';
import { newGame, enterPlanet, landAt, serializeGame, deserializeGame } from '../src/save/savegame';
import {
  advanceGalaxyTravel, enterGalaxySystem, ensureGalaxy, tickStoredSystemsDay,
} from '../src/galaxy/galaxySession';

function reachable(galaxy: ReturnType<typeof createGalaxy>): Set<number> {
  const adj = new Map<number, number[]>();
  for (const s of galaxy.systems) adj.set(s.id, []);
  for (const l of galaxy.links) { adj.get(l.a)!.push(l.b); adj.get(l.b)!.push(l.a); }
  const seen = new Set<number>([GALAXY_HOME_ID]);
  const queue = [GALAXY_HOME_ID];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const n of adj.get(cur) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  return seen;
}

describe('Galaxie: Datenmodell & deterministische Erzeugung', () => {
  it('erzeugt 48 Systeme deterministisch aus dem Seed; Heimatsystem nutzt den Start-Seed', () => {
    const a = createGalaxy('galaxy-seed');
    const b = createGalaxy('galaxy-seed');
    expect(a).toEqual(b);
    expect(a.systems).toHaveLength(GALAXY_SYSTEM_COUNT);
    expect(a.systems[0].id).toBe(GALAXY_HOME_ID);
    expect(a.systems[0].seed).toBe('galaxy-seed');
    expect(a.currentSystemId).toBe(GALAXY_HOME_ID);
    const other = createGalaxy('galaxy-seed-2');
    expect(other.systems.map((s) => [s.x, s.y])).not.toEqual(a.systems.map((s) => [s.x, s.y]));
    expect(GALAXY_ARMS).toBeGreaterThan(1);
  });

  it('Sternübersicht stimmt mit dem vollen (lazy erzeugten) System überein', () => {
    const g = createGalaxy('summary-check');
    for (const id of [0, 1, 17, 47]) {
      const node = galaxyNode(g, id)!;
      expect(generateStarSystem(node.seed).star).toEqual(node.star);
      expect(generateStarSummary(node.seed)).toEqual(node.star);
      // Lazy: Knoten trägt keine Planeten, nur die Sternübersicht.
      expect((node as unknown as { planets?: unknown }).planets).toBeUndefined();
    }
  });

  it('Positionen bleiben im Kartenradius und respektieren den Mindestabstand', () => {
    const g = createGalaxy('pos-check');
    for (const s of g.systems) {
      const r = Math.hypot(s.x, s.y);
      expect(r).toBeLessThanOrEqual(370);
      expect(Number.isFinite(s.z)).toBe(true);
    }
    for (let i = 0; i < g.systems.length; i++) {
      for (let j = i + 1; j < g.systems.length; j++) {
        expect(galaxyDistanceLy(g.systems[i], g.systems[j])).toBeGreaterThanOrEqual(26);
      }
    }
  });

  it('Verbindungen sind eindeutig, gültig und vernetzen alle Systeme', () => {
    const g = createGalaxy('links-check');
    const keys = new Set<string>();
    for (const l of g.links) {
      expect(l.a).toBeLessThan(l.b);
      expect(l.a).toBeGreaterThanOrEqual(0);
      expect(l.b).toBeLessThan(GALAXY_SYSTEM_COUNT);
      const k = `${l.a}:${l.b}`;
      expect(keys.has(k)).toBe(false);
      keys.add(k);
    }
    expect(reachable(g).size).toBe(GALAXY_SYSTEM_COUNT);
  });
});

describe('Galaxie: Entdeckung & Reisen', () => {
  it('Start: Heimatsystem besucht, Nachbarn/Scanbereich entdeckt, ferne Systeme unbekannt', () => {
    const g = createGalaxy('disc-check');
    expect(galaxyDiscovery(g, GALAXY_HOME_ID)).toEqual({ discovered: true, visited: true });
    const home = galaxyNode(g, GALAXY_HOME_ID)!;
    for (const l of g.links) {
      if (l.a === GALAXY_HOME_ID) expect(g.discovery[l.b].discovered).toBe(true);
      if (l.b === GALAXY_HOME_ID) expect(g.discovery[l.a].discovered).toBe(true);
    }
    for (const s of g.systems) {
      if (s.id === GALAXY_HOME_ID) continue;
      if (galaxyDistanceLy(home, s) <= GALAXY_SCAN_RANGE_LY) expect(g.discovery[s.id].discovered).toBe(true);
      else expect(g.discovery[s.id].visited).toBe(false);
    }
    expect(Object.values(g.discovery).some((d) => !d.discovered)).toBe(true);
    // Entdecken ist monoton (bereits entdeckte bleiben entdeckt).
    const before = new Set(Object.entries(g.discovery).filter(([, d]) => d.discovered).map(([k]) => Number(k)));
    discoverFromSystem(g, GALAXY_HOME_ID);
    for (const id of before) expect(g.discovery[id].discovered).toBe(true);
  });

  it('Reise nur zu entdeckten Systemen; Route nutzt nur entdeckte Knoten', () => {
    const g = createGalaxy('travel-check');
    const unknown = g.systems.find((s) => !g.discovery[s.id].discovered)!;
    expect(unknown).toBeTruthy();
    expect(findGalaxyPath(g, GALAXY_HOME_ID, unknown.id)).toBeNull();
    expect(startGalaxyTravel(g, unknown.id, 0)).toEqual({ ok: false, error: 'UNKNOWN_SYSTEM' });
    expect(startGalaxyTravel(g, GALAXY_HOME_ID, 0)).toEqual({ ok: false, error: 'ALREADY_HERE' });

    const target = g.systems.find((s) => s.id !== GALAXY_HOME_ID && g.discovery[s.id].discovered)!;
    const route = findGalaxyPath(g, GALAXY_HOME_ID, target.id)!;
    expect(route).toBeTruthy();
    expect(route.path[0]).toBe(GALAXY_HOME_ID);
    expect(route.path[route.path.length - 1]).toBe(target.id);
    expect(route.distanceLy).toBeGreaterThan(0);
    for (const id of route.path) expect(g.discovery[id].discovered).toBe(true);

    const started = startGalaxyTravel(g, target.id, 12);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(g.travel).toBeTruthy();
    expect(started.travel.departedDay).toBe(12);
    expect(started.travel.arrivalDay).toBeCloseTo(12 + route.distanceLy / GALAXY_TRAVEL_SPEED_LY_PER_DAY, 6);
    expect(startGalaxyTravel(g, target.id, 12)).toEqual({ ok: false, error: 'ALREADY_TRAVELLING' });
    const stateTmp = newGame('travel-guard');
    const gTmp = ensureGalaxy(stateTmp);
    const tTmp = gTmp.systems.find((s) => s.id !== GALAXY_HOME_ID && gTmp.discovery[s.id].discovered)!;
    expect(startGalaxyTravel(gTmp, tTmp.id, 0).ok).toBe(true);
    expect(enterGalaxySystem(stateTmp, tTmp.id)).toEqual({ ok: false, error: 'TRAVELLING' });
    expect(travelProgress(started.travel, 12)).toBe(0);
    expect(travelProgress(started.travel, started.travel.arrivalDay)).toBe(1);
    expect(travelRemainingDays(started.travel, 12)).toBeCloseTo(route.distanceLy / GALAXY_TRAVEL_SPEED_LY_PER_DAY, 6);
    const startPos = travelPosition(started.travel, g, 12);
    const home = galaxyNode(g, GALAXY_HOME_ID)!;
    expect(startPos.x).toBeCloseTo(home.x, 5);
    expect(travelPosition(started.travel, g, started.travel.arrivalDay).x).toBeCloseTo(target.x, 5);

    // Vor Ankunft passiert nichts, bei Ankunft wird umgebucht + Umgebung entdeckt.
    expect(resolveGalaxyArrival(g, started.travel.arrivalDay - 0.1)).toBeNull();
    const arrived = resolveGalaxyArrival(g, started.travel.arrivalDay)!;
    expect(arrived.node.id).toBe(target.id);
    expect(g.currentSystemId).toBe(target.id);
    expect(g.discovery[target.id]).toEqual({ discovered: true, visited: true });
    expect(g.travel).toBeNull();
    const now = galaxyNode(g, target.id)!;
    for (const l of g.links) {
      if (l.a === target.id) expect(g.discovery[l.b].discovered).toBe(true);
      if (l.b === target.id) expect(g.discovery[l.a].discovered).toBe(true);
    }
    for (const s of g.systems) {
      if (galaxyDistanceLy(now, s) <= GALAXY_SCAN_RANGE_LY) expect(g.discovery[s.id].discovered).toBe(true);
    }
  });

  it('Normalisierung repariert fehlende/teilweise Galaxiedaten', () => {
    const legacy = normalizeGalaxy(undefined, 'legacy-seed');
    expect(legacy.seed).toBe('legacy-seed');
    expect(legacy.systems[0].seed).toBe('legacy-seed');
    expect(legacy.discovery[0]).toEqual({ discovered: true, visited: true });
    const g = createGalaxy('partial');
    const partial = { ...g, discovery: { 0: { discovered: true, visited: true } }, travel: null };
    const fixed = normalizeGalaxy(partial as typeof g, 'x');
    expect(fixed.systems).toHaveLength(GALAXY_SYSTEM_COUNT);
    expect(fixed.currentSystemId).toBe(0);
  });
});

describe('Galaxie: Mehrsystem-Spielstand (Session/Save)', () => {
  it('Reise wechselt System, sichert das alte System und tickt es weiter', () => {
    const state = newGame('session-seed');
    const galaxy = ensureGalaxy(state);
    const planet = state.system.planets.find((p) => p.landable)!;
    const world = enterPlanet(state, planet.id);
    const tile = world.biomes.findIndex((b) => b !== 'OCEAN' && b !== 'GLACIER');
    landAt(state, tile);
    state.colonies[0].colony.ore = 123;
    expect(state.worldPlanetId).toBe(planet.id);

    const target = galaxy.systems.find((s) => s.id !== GALAXY_HOME_ID && galaxyDiscovery(galaxy, s.id).discovered)!;
    const started = startGalaxyTravel(galaxy, target.id, 0);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(advanceGalaxyTravel(state, started.travel.arrivalDay / 2)).toBeNull();
    const arrival = advanceGalaxyTravel(state, started.travel.arrivalDay)!;
    expect(arrival).toBeTruthy();
    expect(arrival.fromId).toBe(GALAXY_HOME_ID);
    expect(arrival.toId).toBe(target.id);
    expect(state.systemSeed).toBe(target.seed);
    expect(state.system).toEqual(generateStarSystem(target.seed));
    expect(state.world).toBeNull();
    expect(state.colonies).toHaveLength(0);
    expect(state.systemStates?.[GALAXY_HOME_ID]).toBeTruthy();
    expect(state.systemStates![GALAXY_HOME_ID].colonies[0].colony.ore).toBe(123);
    expect(state.systemStates![GALAXY_HOME_ID].worldPlanetId).toBe(planet.id);
    // Globale Uhr bleibt unangetastet.
    expect(state.simTime?.days ?? 0).toBe(0);

    // Stiller Tages-Tick für gespeicherte Systeme tickt die Heimatsystem-Kolonie weiter.
    const beforeTick = state.systemStates![GALAXY_HOME_ID].colonies[0].colony.tick;
    const sum = tickStoredSystemsDay(state);
    expect(sum.systems).toBe(1);
    expect(sum.colonies).toBe(1);
    expect(state.systemStates![GALAXY_HOME_ID].colonies[0].colony.tick).toBe(beforeTick + 1);
    expect(state.colonies).toHaveLength(0);

    // Zurück in die Heimat: Kolonie & Welt wiederhergestellt.
    const back = enterGalaxySystem(state, GALAXY_HOME_ID);
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.changed).toBe(true);
    expect(state.systemSeed).toBe('session-seed');
    expect(state.colonies).toHaveLength(1);
    expect(state.colonies[0].colony.ore).toBe(123);
    expect(state.world).toBeTruthy();
    expect(state.worldPlanetId).toBe(planet.id);
    expect(state.systemStates?.[target.id]).toBeTruthy();
    // Zielsystem bleibt verdient/entdeckt.
    expect(state.galaxy?.discovery[target.id]?.visited).toBe(true);
  });

  it('Speichern/Laden erhält mehrere Systeme, Welten und Entdeckungszustand', () => {
    const state = newGame('multiworld-seed');
    const galaxy = ensureGalaxy(state);
    const homePlanet = state.system.planets.find((p) => p.landable)!;
    const homeWorld = enterPlanet(state, homePlanet.id);
    const homeTile = homeWorld.biomes.findIndex((b) => b !== 'OCEAN' && b !== 'GLACIER');
    landAt(state, homeTile);
    state.colonies[0].colony.goods = 77;

    // In ein entdecktes Nachbarsystem reisen und dort ebenfalls eine Welt betreten.
    const target = galaxy.systems.find((s) => s.id !== GALAXY_HOME_ID && galaxyDiscovery(galaxy, s.id).discovered)!;
    const started = startGalaxyTravel(galaxy, target.id, 0);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(advanceGalaxyTravel(state, started.travel.arrivalDay)?.toId).toBe(target.id);
    const targetPlanet = state.system.planets.find((p) => p.landable)!;
    const targetWorld = enterPlanet(state, targetPlanet.id);
    const targetTile = targetWorld.biomes.findIndex((b) => b !== 'OCEAN' && b !== 'GLACIER');
    landAt(state, targetTile);
    state.colonies[0].colony.ore = 456;
    state.simTime = { days: 42.5 };

    const loaded = deserializeGame(serializeGame(state));
    expect(loaded.galaxy?.seed).toBe(galaxy.seed);
    expect(loaded.galaxy?.currentSystemId).toBe(target.id);
    expect(loaded.galaxy?.discovery[target.id]).toEqual({ discovered: true, visited: true });
    expect(loaded.systemSeed).toBe(target.seed);
    expect(loaded.colonies).toHaveLength(1);
    expect(loaded.colonies[0].colony.ore).toBe(456);
    expect(loaded.systemStates?.[GALAXY_HOME_ID]?.colonies[0].colony.goods).toBe(77);
    expect(loaded.systemStates?.[GALAXY_HOME_ID]?.world).toBeTruthy();
    expect(loaded.simTime).toEqual({ days: 42.5 });

    const homeBack = enterGalaxySystem(loaded, GALAXY_HOME_ID);
    expect(homeBack.ok).toBe(true);
    expect(loaded.systemSeed).toBe('multiworld-seed');
    expect(loaded.colonies).toHaveLength(1);
    expect(loaded.colonies[0].colony.goods).toBe(77);
    expect(loaded.worldPlanetId).toBe(homePlanet.id);
    expect(loaded.world).toBeTruthy();
  });

  it('Laufende Reise übersteht Speichern/Laden und kommt danach an', () => {
    const state = newGame('travel-save-seed');
    const galaxy = ensureGalaxy(state);
    const target = galaxy.systems.find((s) => s.id !== GALAXY_HOME_ID && galaxyDiscovery(galaxy, s.id).discovered)!;
    const started = startGalaxyTravel(galaxy, target.id, 5);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    state.simTime = { days: 12 };
    const loaded = deserializeGame(serializeGame(state));
    expect(loaded.simTime).toEqual({ days: 12 });
    expect(loaded.galaxy?.travel).toEqual(started.travel);
    expect(loaded.galaxy?.currentSystemId).toBe(GALAXY_HOME_ID);
    expect(advanceGalaxyTravel(loaded, 12)).toBeNull();
    const arrival = advanceGalaxyTravel(loaded, started.travel.arrivalDay);
    expect(arrival?.toId).toBe(target.id);
    expect(loaded.galaxy?.currentSystemId).toBe(target.id);
    expect(loaded.galaxy?.travel).toBeNull();
    expect(loaded.systemSeed).toBe(target.seed);
  });

  it('Alt-Save ohne Galaxie wird migriert (Heimatsystem entdeckt/aktiv)', () => {
    const state = newGame('legacy-galaxy-seed');
    const planet = state.system.planets.find((p) => p.landable)!;
    enterPlanet(state, planet.id);
    const raw = JSON.parse(serializeGame(state)) as Record<string, unknown>;
    delete raw.galaxy;
    delete raw.systemStates;
    delete raw.worldPlanetId;
    const loaded = deserializeGame(JSON.stringify(raw));
    expect(loaded.galaxy).toBeTruthy();
    expect(loaded.galaxy!.seed).toBe('legacy-galaxy-seed');
    expect(loaded.galaxy!.currentSystemId).toBe(GALAXY_HOME_ID);
    expect(loaded.galaxy!.systems).toHaveLength(GALAXY_SYSTEM_COUNT);
    expect(loaded.galaxy!.discovery[GALAXY_HOME_ID]).toEqual({ discovered: true, visited: true });
    expect(loaded.systemSeed).toBe('legacy-galaxy-seed');
    expect(loaded.worldPlanetId).toBe(planet.id);
    expect(loaded.systemStates).toEqual({});
  });
});
