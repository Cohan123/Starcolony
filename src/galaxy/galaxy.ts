/**
 * Galaxie-Datenmodell & deterministische Erzeugung (Phase 2).
 *
 * Pure Mathematik/Fork-RNG-Ströme (kein `Math.random`, kein `Date.now`).
 * Die Galaxie besteht aus einem Seed, festen Sternpositionen (ly, 2D-Karte
 * mit Höhenversatz für die 3D-Darstellung), Hyperraum-Verbindungen,
 * Entdeckungszustand und optional einer laufenden Reise.
 *
 * Detailgrad (Entscheidung Phase 2): Alle Systeme existieren als leichte
 * Knoten (Sternübersicht + Seed); volle Sternsysteme, Planetenoberflächen
 * und Kolonien werden erst beim Besuch/Reisen lazy erzeugt und dann im
 * Spielstand mitgeführt. Entdeckte, aber nicht besuchte Systeme bleiben
 * abstrakt (nur Sternübersicht).
 */
import { Rng, hashStringToUint32 } from '../core/rng';
import { generateStarSummary } from '../system/starSystem';

/** Anzahl der Systeme in einer Galaxie (Standardgröße). */
export const GALAXY_SYSTEM_COUNT = 48;
/** Spiralarme der Galaxie. */
export const GALAXY_ARMS = 4;
/** Maximaler Kartenradius in Lichtjahren. */
export const GALAXY_RADIUS_LY = 360;
/** Mindestabstand zwischen zwei Systemen (ly). */
export const GALAXY_MIN_SEPARATION_LY = 26;
/** Scan-Reichweite um ein besuchtes System (entdeckt Nachbarn). */
export const GALAXY_SCAN_RANGE_LY = 85;
/** Maximale Länge einer direkten Verbindung (ly). */
export const GALAXY_LINK_MAX_LY = 140;
/** Reisegeschwindigkeit in Lichtjahren pro simuliertem Tag. */
export const GALAXY_TRAVEL_SPEED_LY_PER_DAY = 2.5;
/** Heimatsystem-Index (Seed = Spielstart-Seed). */
export const GALAXY_HOME_ID = 0;

export interface GalaxySystemNode {
  id: number;
  name: string;
  /** Seed für `generateStarSystem` (lazy erzeugtes volles System). */
  seed: string;
  /** Position in Lichtjahren (x/y = Kartenebene, z = Höhenversatz für 3D). */
  x: number;
  y: number;
  z: number;
  /** Leichte Sternübersicht (konsistent mit generateStarSystem(node.seed).star). */
  star: {
    name: string;
    spectralClass: string;
    tempK: number;
    luminosity: number;
    massSolar: number;
  };
}

export interface GalaxyLink {
  a: number;
  b: number;
}

export interface GalaxyDiscovery {
  discovered: boolean;
  visited: boolean;
}

export interface GalaxyTravel {
  fromId: number;
  toId: number;
  /** Route als System-IDs (inkl. Start und Ziel). */
  path: number[];
  distanceLy: number;
  departedDay: number;
  arrivalDay: number;
}

export interface Galaxy {
  seed: string;
  systems: GalaxySystemNode[];
  links: GalaxyLink[];
  discovery: Record<number, GalaxyDiscovery>;
  currentSystemId: number;
  travel: GalaxyTravel | null;
}

export interface GalaxyPath {
  path: number[];
  distanceLy: number;
}

export type StartTravelError = 'ALREADY_TRAVELLING' | 'UNKNOWN_SYSTEM' | 'ALREADY_HERE' | 'NO_ROUTE';
export type StartTravelResult =
  | { ok: true; travel: GalaxyTravel }
  | { ok: false; error: StartTravelError };

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function systemSeedFor(galaxySeed: string, systemId: number): string {
  if (systemId === GALAXY_HOME_ID) return galaxySeed;
  return `${galaxySeed}:sys:${systemId}`;
}

export function galaxyNode(galaxy: Galaxy, systemId: number): GalaxySystemNode | null {
  return galaxy.systems.find((s) => s.id === systemId) ?? null;
}

export function galaxyDiscovery(galaxy: Galaxy, systemId: number): GalaxyDiscovery {
  return galaxy.discovery[systemId] ?? { discovered: false, visited: false };
}

export function galaxyDistanceLy(a: GalaxySystemNode, b: GalaxySystemNode): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function linkKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function buildPositions(seed: string, count: number): Array<{ x: number; y: number; z: number }> {
  const rng = new Rng(hashStringToUint32(`${seed}:galaxy:positions`));
  const positions: Array<{ x: number; y: number; z: number }> = [{ x: 0, y: 0, z: 0 }];
  const perArm = Math.ceil((count - 1) / GALAXY_ARMS);
  for (let i = 1; i < count; i++) {
    const arm = (i - 1) % GALAXY_ARMS;
    const idxInArm = Math.floor((i - 1) / GALAXY_ARMS);
    const t = (idxInArm + 0.5) / perArm;
    const baseAngle = arm * ((Math.PI * 2) / GALAXY_ARMS) + t * 2.35;
    let chosen: { x: number; y: number; z: number } | null = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      const r = 36 + t * (GALAXY_RADIUS_LY - 52) + rng.floatBetween(-24, 24);
      const angle = baseAngle + rng.floatBetween(-0.2, 0.2);
      const cand = {
        x: round1(Math.cos(angle) * r),
        y: round1(Math.sin(angle) * r),
        z: round1(rng.floatBetween(-18, 18) * (1 - t * 0.6)),
      };
      const tooClose = positions.some((p) => Math.hypot(p.x - cand.x, p.y - cand.y, p.z - cand.z) < GALAXY_MIN_SEPARATION_LY);
      if (!tooClose) { chosen = cand; break; }
      if (attempt === 29) chosen = cand;
    }
    positions.push(chosen ?? { x: 0, y: 0, z: 0 });
  }
  return positions;
}

function buildLinks(positions: Array<{ x: number; y: number; z: number }>): GalaxyLink[] {
  const n = positions.length;
  const dist = (i: number, j: number): number =>
    Math.hypot(positions[i].x - positions[j].x, positions[i].y - positions[j].y, positions[i].z - positions[j].z);
  const keys = new Set<string>();
  const links: GalaxyLink[] = [];
  const add = (i: number, j: number): void => {
    if (i === j) return;
    const k = linkKey(i, j);
    if (keys.has(k)) return;
    keys.add(k);
    links.push(i < j ? { a: i, b: j } : { a: j, b: i });
  };

  // Nächste Nachbarn je System (deterministischer Tie-Break über die ID).
  for (let i = 0; i < n; i++) {
    const neighbors = Array.from({ length: n }, (_, j) => j)
      .filter((j) => j !== i)
      .sort((a, b) => dist(i, a) - dist(i, b) || a - b);
    let added = 0;
    for (const j of neighbors) {
      if (added >= 2) break;
      if (dist(i, j) <= GALAXY_LINK_MAX_LY) {
        add(i, j);
        added++;
      }
    }
  }

  // Zusammenhängend machen: Komponenten über die jeweils kürzeste Brücke verbinden.
  const comp = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    let r = x;
    while (comp[r] !== r) r = comp[r];
    while (comp[x] !== r) { const nx = comp[x]; comp[x] = r; x = nx; }
    return r;
  };
  const unite = (a: number, b: number): void => { comp[find(a)] = find(b); };
  for (const l of links) unite(l.a, l.b);
  for (let guard = 0; guard < n; guard++) {
    const roots = new Set(comp.map((_, i) => find(i)));
    if (roots.size <= 1) break;
    let best: { i: number; j: number; d: number } | null = null;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (find(i) === find(j)) continue;
        const d = dist(i, j);
        if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) <= 1e-9 && (i < best.i || (i === best.i && j < best.j)))) {
          best = { i, j, d };
        }
      }
    }
    if (!best) break;
    add(best.i, best.j);
    unite(best.i, best.j);
  }

  links.sort((x, y) => x.a - y.a || x.b - y.b);
  return links;
}

/** Erzeugt die Galaxie deterministisch aus dem Galaxie-Seed. */
export function createGalaxy(seed: string): Galaxy {
  const positions = buildPositions(seed, GALAXY_SYSTEM_COUNT);
  const systems: GalaxySystemNode[] = positions.map((pos, id) => {
    const sysSeed = systemSeedFor(seed, id);
    const star = generateStarSummary(sysSeed);
    return { id, name: star.name, seed: sysSeed, x: pos.x, y: pos.y, z: pos.z, star };
  });
  const links = buildLinks(positions);
  const discovery: Record<number, GalaxyDiscovery> = {};
  for (const s of systems) discovery[s.id] = { discovered: false, visited: false };
  const galaxy: Galaxy = {
    seed,
    systems,
    links,
    discovery,
    currentSystemId: GALAXY_HOME_ID,
    travel: null,
  };
  galaxy.discovery[GALAXY_HOME_ID] = { discovered: true, visited: true };
  discoverFromSystem(galaxy, GALAXY_HOME_ID);
  return galaxy;
}

/** Deckt direkte Verbindungen und Systeme in Scan-Reichweite um ein System auf. */
export function discoverFromSystem(galaxy: Galaxy, systemId: number): number[] {
  const origin = galaxyNode(galaxy, systemId);
  if (!origin) return [];
  const newly: number[] = [];
  const reveal = (id: number): void => {
    const current = galaxy.discovery[id] ?? { discovered: false, visited: false };
    if (!current.discovered) {
      galaxy.discovery[id] = { discovered: true, visited: current.visited };
      newly.push(id);
    } else if (!galaxy.discovery[id]) {
      galaxy.discovery[id] = current;
    }
  };
  for (const l of galaxy.links) {
    if (l.a === systemId) reveal(l.b);
    else if (l.b === systemId) reveal(l.a);
  }
  for (const s of galaxy.systems) {
    if (s.id === systemId) continue;
    if (galaxyDistanceLy(origin, s) <= GALAXY_SCAN_RANGE_LY) reveal(s.id);
  }
  return newly.sort((a, b) => a - b);
}

/** Kürzester Weg über entdeckte Systeme (Dijkstra, deterministischer Tie-Break). */
export function findGalaxyPath(galaxy: Galaxy, fromId: number, toId: number): GalaxyPath | null {
  const from = galaxyNode(galaxy, fromId);
  const to = galaxyNode(galaxy, toId);
  if (!from || !to) return null;
  const known = (id: number): boolean => id === fromId || galaxyDiscovery(galaxy, id).discovered;
  if (toId !== fromId && !known(toId)) return null;

  const adj = new Map<number, Array<{ id: number; w: number }>>();
  for (const s of galaxy.systems) adj.set(s.id, []);
  for (const l of galaxy.links) {
    if (!known(l.a) || !known(l.b)) continue;
    const a = galaxyNode(galaxy, l.a)!;
    const b = galaxyNode(galaxy, l.b)!;
    const w = galaxyDistanceLy(a, b);
    adj.get(l.a)!.push({ id: l.b, w });
    adj.get(l.b)!.push({ id: l.a, w });
  }
  const distMap = new Map<number, number>();
  const prev = new Map<number, number>();
  const visited = new Set<number>();
  distMap.set(fromId, 0);
  for (;;) {
    let bestId: number | null = null;
    let bestDist = Infinity;
    for (const [id, d] of distMap) {
      if (visited.has(id)) continue;
      if (d < bestDist - 1e-9 || (Math.abs(d - bestDist) <= 1e-9 && (bestId === null || id < bestId))) {
        bestId = id;
        bestDist = d;
      }
    }
    if (bestId === null) break;
    if (bestId === toId) break;
    visited.add(bestId);
    for (const edge of adj.get(bestId) ?? []) {
      if (visited.has(edge.id)) continue;
      const nd = bestDist + edge.w;
      const old = distMap.get(edge.id);
      if (old === undefined || nd < old - 1e-9) {
        distMap.set(edge.id, nd);
        prev.set(edge.id, bestId);
      }
    }
  }
  const total = distMap.get(toId);
  if (total === undefined) return null;
  const path: number[] = [toId];
  let cur = toId;
  while (cur !== fromId) {
    const p = prev.get(cur);
    if (p === undefined) return null;
    path.push(p);
    cur = p;
  }
  path.reverse();
  return { path, distanceLy: total };
}

export function startGalaxyTravel(galaxy: Galaxy, toId: number, simDays: number): StartTravelResult {
  if (galaxy.travel) return { ok: false, error: 'ALREADY_TRAVELLING' };
  if (!galaxyNode(galaxy, toId)) return { ok: false, error: 'UNKNOWN_SYSTEM' };
  if (toId === galaxy.currentSystemId) return { ok: false, error: 'ALREADY_HERE' };
  if (!galaxyDiscovery(galaxy, toId).discovered) return { ok: false, error: 'UNKNOWN_SYSTEM' };
  const route = findGalaxyPath(galaxy, galaxy.currentSystemId, toId);
  if (!route || route.distanceLy <= 0) return { ok: false, error: 'NO_ROUTE' };
  const travel: GalaxyTravel = {
    fromId: galaxy.currentSystemId,
    toId,
    path: route.path,
    distanceLy: route.distanceLy,
    departedDay: simDays,
    arrivalDay: simDays + route.distanceLy / GALAXY_TRAVEL_SPEED_LY_PER_DAY,
  };
  galaxy.travel = travel;
  return { ok: true, travel };
}

export function travelProgress(travel: GalaxyTravel, simDays: number): number {
  const span = travel.arrivalDay - travel.departedDay;
  if (span <= 0) return 1;
  return Math.max(0, Math.min(1, (simDays - travel.departedDay) / span));
}

export function travelRemainingDays(travel: GalaxyTravel, simDays: number): number {
  return Math.max(0, travel.arrivalDay - simDays);
}

/** Position des Reisenden entlang der Route (lineare Interpolation je Teilstück). */
export function travelPosition(travel: GalaxyTravel, galaxy: Galaxy, simDays: number): { x: number; y: number; z: number } {
  const nodes = travel.path.map((id) => galaxyNode(galaxy, id)).filter((n): n is GalaxySystemNode => n !== null);
  if (!nodes.length) return { x: 0, y: 0, z: 0 };
  if (nodes.length === 1) return { x: nodes[0].x, y: nodes[0].y, z: nodes[0].z };
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < nodes.length; i++) {
    const d = galaxyDistanceLy(nodes[i - 1], nodes[i]);
    seg.push(d);
    total += d;
  }
  let target = travelProgress(travel, simDays) * total;
  for (let i = 0; i < seg.length; i++) {
    const d = seg[i];
    if (target <= d || i === seg.length - 1) {
      const t = d <= 0 ? 0 : Math.max(0, Math.min(1, target / d));
      const a = nodes[i], b = nodes[i + 1];
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
    }
    target -= d;
  }
  const last = nodes[nodes.length - 1];
  return { x: last.x, y: last.y, z: last.z };
}

export interface GalaxyArrivalInfo {
  travel: GalaxyTravel;
  node: GalaxySystemNode;
  newlyDiscovered: number[];
}

/**
 * Schließt eine fällige Reise ab (mutiert `galaxy`): Ziel wird besucht,
 * Systeme in Scan-Reichweite werden entdeckt. Gibt null zurück, solange
 * die Reise noch läuft.
 */
export function resolveGalaxyArrival(galaxy: Galaxy, simDays: number): GalaxyArrivalInfo | null {
  const travel = galaxy.travel;
  if (!travel) return null;
  if (simDays + 1e-9 < travel.arrivalDay) return null;
  const node = galaxyNode(galaxy, travel.toId);
  if (!node) {
    galaxy.travel = null;
    return null;
  }
  galaxy.travel = null;
  galaxy.currentSystemId = node.id;
  galaxy.discovery[node.id] = { discovered: true, visited: true };
  const newlyDiscovered = discoverFromSystem(galaxy, node.id);
  return { travel, node, newlyDiscovered };
}

/**
 * Repariert/normalisiert eine geladene Galaxie (Alt-Save-Migration:
 * fehlende Galaxie wird aus dem System-Seed erzeugt). Unbekannte oder
 * fehlende Entdeckungseinträge werden sicher ergänzt.
 */
export function normalizeGalaxy(raw: Galaxy | undefined | null, fallbackSeed: string): Galaxy {
  if (!raw || !Array.isArray(raw.systems) || raw.systems.length === 0) {
    return createGalaxy(fallbackSeed);
  }
  const seed = typeof raw.seed === 'string' && raw.seed ? raw.seed : fallbackSeed;
  const systems = raw.systems.filter((s) => s && typeof s.id === 'number' && typeof s.seed === 'string');
  if (systems.length === 0) return createGalaxy(fallbackSeed);
  const links = Array.isArray(raw.links)
    ? raw.links.filter((l) => l && typeof l.a === 'number' && typeof l.b === 'number' && l.a !== l.b)
    : [];
  const galaxy: Galaxy = {
    seed,
    systems,
    links,
    discovery: {},
    currentSystemId: typeof raw.currentSystemId === 'number' && systems.some((s) => s.id === raw.currentSystemId)
      ? raw.currentSystemId
      : GALAXY_HOME_ID,
    travel: null,
  };
  for (const s of systems) {
    const d = raw.discovery?.[s.id];
    galaxy.discovery[s.id] = {
      discovered: d?.discovered === true || s.id === galaxy.currentSystemId,
      visited: d?.visited === true || s.id === GALAXY_HOME_ID || s.id === galaxy.currentSystemId,
    };
  }
  if (!galaxy.discovery[GALAXY_HOME_ID]) {
    galaxy.discovery[GALAXY_HOME_ID] = { discovered: true, visited: true };
  }
  if (!systems.some((s) => s.id === GALAXY_HOME_ID)) {
    // Defekte Fremdstände: Heimatsystem fehlt → neu aus Seed aufbauen.
    return createGalaxy(seed);
  }
  if (raw.travel && typeof raw.travel.toId === 'number' && galaxyDiscovery(galaxy, raw.travel.toId).discovered
    && Array.isArray(raw.travel.path) && raw.travel.path.length >= 2
    && Number.isFinite(raw.travel.arrivalDay) && Number.isFinite(raw.travel.departedDay)) {
    galaxy.travel = { ...raw.travel, path: [...raw.travel.path] };
  }
  return galaxy;
}
