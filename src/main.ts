import { Rng, randomSeedString, hashStringToUint32 } from './core/rng';
import {
  newGame, enterPlanet, landAt, serializeGame, deserializeGame, deserializeWorld,
  activeColony, syncLegacyFields, type GameState,
} from './save/savegame';
import { WorldGenerationError, type GeneratedWorld, type GenerateOptions } from './worldgen/generator';
import { prepareHeightMap, isSquareImage } from './worldgen/mapImport';
import { ecologyTierDe } from './local/ecology';
import { planetToWorldParams } from './planet/planetAdapter';
import { habitabilityScore } from './system/starSystem';
import { BIOME_COLORS, BIOME_LABELS_DE } from './worldgen/biomes';
import { BIOME_NAMES, serializeParams } from './worldgen/params';
import { landingSuitability, landingSuitabilityBreakdown } from './local/localMap';
import { worldValidation } from './worldgen/validation';
import { POI_DEFS } from './worldgen/poiDefs';
import {
  BUILDING_DEFS, placeBuilding, removeBuilding, tickColony,
  energyBalance, housingCapacity, buildingAtCell, footprintCells,
  placeRoad, placeRail, railAt, railList, RAIL_COST_ORE, removeRoad, roadAt, roadComponents, ROAD_COST_ORE,
  dailyBalance, foodOf, routingOf, hasLogisticsHub, staffingSummary, isStaffed, addManualRoute, removeManualRoute, manualRoutes,
  foundingRequiredFor, buildingStatus, colonyNotifications, foodSupplyInfo, RESEARCH_DEFS, hasResearch, BASE_STORAGE_CAPACITY, isUnderConstruction, rotateQuarterTurns, findFreeBuildSpot, storageCapacity, footprintDimsFor, satisfactionOf, colonyDisplayName, setColonyName,
  RESOURCE_LABELS_DE, TRADE_RESOURCE_LABELS_DE, NEW_TRADE_RESOURCES, setResourceRoutingAllowed, stockOf,
  type BuildingType, type ResourceId,
} from './colony/simulation';
import { PRODUCTION_DEFS, type ProductionType } from './colony/production';
import { SystemView } from './ui/systemView';
import {
  GALAXY_HOME_ID, GALAXY_SCAN_RANGE_LY, GALAXY_TRAVEL_SPEED_LY_PER_DAY,
  findGalaxyPath, galaxyDiscovery, galaxyDistanceLy, galaxyNode, startGalaxyTravel,
  travelProgress, travelRemainingDays,
} from './galaxy/galaxy';
import {
  advanceGalaxyTravel, ensureGalaxy, tickStoredSystemsDay,
} from './galaxy/galaxySession';
import { GalaxyView3D } from './ui/galaxyView3d';
import { GalaxyView } from './ui/galaxyView';
import { WorldView, type HydrologyOverlay } from './ui/worldView';
import { ColonyView, drawBuildingArt } from './ui/colonyView';
import { OrbitView3D } from './ui/orbitView3d';
import { SystemView3D, planetTextureSeed } from './ui/systemView3d';
import { loadTilesets } from './ui/tileset';
import { decorForCell, hash01, landscapeProfile, type DecorKind } from './ui/landscape';
import { levelLabel, topLevelForTile } from './ui/zlevels';
import { arrowPanDelta } from './ui/camera';
import { oreTierFor, ORE_TIER_LABELS_DE } from './ui/resources';
import { refreshPlanetNetwork, planetRoutes, gateAnchors, runTradeDay, previewTradeDay, planetHasColonyCenter, type PlanetColony } from './planet/planetNetwork';
import { hasRoadPath } from './ui/vehicles';
import {
  CLOCK_STEP_MS, newSimulationTime, advanceClock, advanceToNextDay,
  clockWholeDay, planetLocalState, planetAxialTiltRad, planetRotationAngle,
  latitudeFromWorldTile, longitudeFromWorldTile, formatLocalHour,
  type PlanetLocalState,
} from './time/simulationClock';
import {
  classifyPlanetKind, computeZoneDemand, developZones, setZone, zoneAt, zoneDevelopmentHint,
  PLANET_FOOD_BUILDING, PLANET_ZONE_MODIFIERS, zoneList, ZONE_TYPES,
  ZONE_LABELS_DE, type ZoneType,
} from './colony/zones';
import {
  ORBITAL_DEFS, buildOrbitalStructure, capitalColonyOf, removeOrbitalStructure, structuresForPlanet,
  SOLAR_ENERGY_BONUS, STATION_GOODS_PER_DAY, type OrbitalBuildingType,
} from './orbit/orbital';

type ViewName = 'galaxy' | 'system' | 'orbit' | 'world' | 'colony'; // 'colony' (lokale Karte) ist im Experiment nur noch Dormant-Code, keine Navigation mehr dorthin
type Tool = BuildingType | 'INFO' | 'ROAD' | 'RAIL' | 'ROUTE' | 'DEMOLISH' | 'ZONE_RESIDENTIAL' | 'ZONE_COMMERCIAL' | 'ZONE_INDUSTRIAL' | 'ZONE_CLEAR';

const SAVE_KEY = 'starcolony-save-v1';

const DECOR_LABELS_DE: Record<DecorKind, string> = {
  pine: 'Nadelbaum', oak: 'Laubbaum', bush: 'Strauch', rock: 'Felsblock',
  crystal: 'Erzkristalle', cactus: 'Kaktus', reed: 'Schilf', tuft: 'Grasbüschel', snowdrift: 'Schneeverwehung',
};

const NEW_PRODUCTION_TYPES: ProductionType[] = Object.keys(PRODUCTION_DEFS) as ProductionType[];

const RESOURCE_COLORS: Record<ResourceId, string> = {
  ore: '#f59e0b', preciousOre: '#fbbf24', crystals: '#a78bfa', sand: '#d6b06b', water: '#38bdf8', gas: '#2dd4bf', crops: '#84cc16',
  metal: '#94a3b8', alloy: '#cbd5e1', preciousMetal: '#facc15', chemicals: '#c084fc', electronics: '#22d3ee',
  goods: '#60a5fa', luxury: '#e879f9',
};

function productionRecipeSummary(pt: ProductionType): string {
  const p = PRODUCTION_DEFS[pt];
  const fmt = (stock: Partial<Record<ResourceId, number>>): string => Object.entries(stock)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([r, n]) => `${n} ${RESOURCE_LABELS_DE[r as ResourceId]}`)
    .join(' + ') || '—';
  const inputs = Object.keys(p.input).length > 0 ? `${fmt(p.input)} → ` : '';
  return `${inputs}${fmt(p.output)}/Tag`;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Element #${id} fehlt`);
  return node as T;
}

class App {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private state: GameState;
  private world: GeneratedWorld | null = null;
  private view: ViewName = 'galaxy';
  private readonly systemView = new SystemView();
  private readonly worldView = new WorldView();
  private readonly colonyView = new ColonyView();
  private readonly galaxyView2d = new GalaxyView();
  private galaxy3d: GalaxyView3D | null = null;
  private galaxy3dFailed = false;
  private galaxy3dVisible = false;
  private lastGalaxyFrameMs = 0;
  /** Markiertes/ausgewähltes System auf der Galaxiekarte. */
  private galaxySelectedId: number | null = 0;
  private galaxyHoverId: number | null = null;
  private galaxyShowLabels = true;
  private selectedPlanetId: number | null = null;
  private hoverPlanetId: number | null = null;
  private selectedTile: number | null = null;
  private hoverTile: number | null = null;
  private showSuitability = false;
  private showInfluence = true;
  private showColonies = true;
  private showRoutes = true;
  private showRegions = false;
  private showPois = true;
  private hydrologyOverlay: HydrologyOverlay = 'off';
  /** Phase 6 (Szenario-Import): hochgeladene Höhenkarte, wird bei Planetenstart angewandt. */
  private pendingHeightMap: { rgba: Uint8ClampedArray; width: number; height: number; strength: number; name: string } | null = null;
  private heightMapStrength = 100;
  private showResourceOverlay = false;
  private tool: Tool = 'INFO';
  /** Bau-Rotation in Vierteldrehungen (R-Taste), gilt für die nächste Platzierung. */
  private pendingRotation = 0;
  /** Gebäude-Statusfenster (geöffnetes Gebäude) bzw. Meldungsfenster. */
  private selectedBuildingId: number | null = null;
  private notificationsOpen = false;
  /** IDs bereits gelesener Meldungen (Kopfleisten-Zähler zählt Ungelesene). */
  private readNotificationIds = new Set<string>();
  /** Kolonieverwaltung (Modal auf der Planetenoberfläche) geöffnet. */
  private managementOpen = false;
  private helpOpen = false;
  private researchOpen = false;
  private buildPopupCategory: number | null = null;
  private buildSearch = '';
  private selectedOrbitalId: number | null = null;
  private selectedColonyOrbitIndex: number | null = null;
  private orbitHitboxes: Array<{ x: number; y: number; id: number }> = [];
  private orbit3d: OrbitView3D | null = null;
  private orbit3dFailed = false;
  private orbit3dVisible = false;
  private lastOrbitFrameMs = 0;
  private system3d: SystemView3D | null = null;
  private system3dFailed = false;
  private system3dVisible = false;
  private lastSystemFrameMs = 0;
  /** Anzeige-Schalter der 3D-Systemansicht (Labels/Bahnen/vergrößerte Planeten). */
  private systemShowLabels = true;
  private systemShowOrbits = true;
  private systemEnlargedPlanets = true;
  /** Planet des laufenden Fokus-/Zoom-Übergangs (für die Ankunfts-Übergabe an die Orbitalansicht). */
  private system3dFlyPlanetId: number | null = null;
  /** Rückweg: aus der Orbitalansicht herauszoomen → zurück ins Sonnensystem (fokussiert). */
  private orbitZoomOutPending = false;
  private routeSourceId: number | null = null;
  private routeSourceCell: { x: number; y: number } | null = null;
  private hoverCell: { x: number; y: number } | null = null;
  private autoplay = false;
  /** Fester Uhr-Takt der Simulation (Treiber für die globale Simulationszeit). */
  private autoTimer: number | null = null;
  private colonyMsg = '';

  constructor() {
    this.canvas = el<HTMLCanvasElement>('game-canvas');
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas-Kontext nicht verfügbar');
    this.ctx = ctx;
    const seed = randomSeedString(new Rng(Date.now() & 0xffffffff));
    this.state = newGame(seed);
    this.galaxySelectedId = ensureGalaxy(this.state).currentSystemId;
    this.bindEvents();
    this.refresh();
    // Oberflächen-Sheets laden; bis dahin zeichnen die Views Farbflächen.
    loadTilesets(() => this.draw());
    // Animations-Schleife: zeichnet die aktiven Ansichten ~30 fps neu.
    // Alle Bewegungen (Fahrzeuge, Planeten, Rotation, Monde) lesen die globale
    // Simulationszeit; die Schleife selbst hat keine eigene Spielzeit mehr.
    let lastFrame = 0;
    const animLoop = (now: number): void => {
      if ((this.view === 'colony' || this.view === 'world' || this.view === 'orbit' || this.view === 'system' || this.view === 'galaxy') && now - lastFrame > 33) {
        lastFrame = now;
        this.draw();
      }
      requestAnimationFrame(animLoop);
    };
    requestAnimationFrame(animLoop);
  }

  // ---------- Ereignisse ----------

  private bindEvents(): void {
    document.querySelectorAll<HTMLButtonElement>('#viewnav .navbtn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.view as ViewName;
        if (btn.disabled) return;
        // Zurück ins Sonnensystem → fokussiert auf den markierten Planeten.
        if (v === 'system' && this.view === 'orbit' && this.selectedPlanetId !== null) {
          this.system3d?.focusPlanet(this.selectedPlanetId);
        }
        this.view = v;
        this.refresh();
      });
    });

    this.canvas.addEventListener('mousemove', (ev) => this.onMouseMove(ev));
    this.canvas.addEventListener('mousedown', (ev) => this.onMouseDown(ev));
    this.canvas.addEventListener('mouseup', (ev) => this.onMouseUp(ev));
    // Rechtsklick-Pan in Welt-/Bauplatzansicht: Browser-Kontextmenü unterdrücken.
    this.canvas.addEventListener('contextmenu', (ev) => {
      if (this.view === 'world' || this.view === 'colony') ev.preventDefault();
    });
    this.canvas.addEventListener('click', (ev) => this.onClick(ev));
    this.canvas.addEventListener('wheel', (ev) => this.onWheel(ev), { passive: false });
    this.canvas.addEventListener('dblclick', (ev) => {
      if (this.view === 'galaxy' && !this.galaxy3d) {
        const { x, y } = this.canvasPos(ev);
        const id = this.galaxyView2d.systemAt(x, y);
        if (id !== null) this.activateGalaxySystem(id);
        return;
      }
      this.resetZoom();
    });
    document.addEventListener('keydown', (ev) => this.onKeyDown(ev));

    el<HTMLButtonElement>('btn-save').addEventListener('click', () => this.saveGame());
    el<HTMLButtonElement>('btn-load').addEventListener('click', () => this.loadGame());
    document.querySelectorAll<HTMLButtonElement>('[data-top-speed]').forEach((btn) =>
      btn.addEventListener('click', () => this.setSpeed(Number(btn.dataset.topSpeed))));
    document.getElementById('btn-top-tick')?.addEventListener('click', () => this.doTick());
    document.getElementById('btn-top-notifications')?.addEventListener('click', () => {
      this.selectedBuildingId = null;
      this.notificationsOpen = true;
      this.renderModal();
    });
    document.getElementById('btn-help')?.addEventListener('click', () => {
      this.helpOpen = true;
      this.selectedBuildingId = null;
      this.notificationsOpen = false;
      this.renderModal();
    });
    el<HTMLInputElement>('file-load').addEventListener('change', (ev) => this.loadFromFile(ev));
  }

  private canvasPos(ev: MouseEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) / rect.width) * this.canvas.width,
      y: ((ev.clientY - rect.top) / rect.height) * this.canvas.height,
    };
  }

  // --- Zoom/Pan (Welt- und Kolonieansicht) ---
  private panStart: { x: number; y: number } | null = null;
  private panLast: { x: number; y: number } | null = null;
  private panMoved = false;
  /** Maustaste des laufenden Pan-Drags (0 = links, 2 = rechts). */
  private panButton: number | null = null;
  private suppressClick = false;

  private activeCamera(): { zoomAt(px: number, py: number, f: number): void; panBy(dx: number, dy: number): void; resetCamera(): void } | null {
    if (this.view === 'world') return this.worldView;
    if (this.view === 'colony') return this.colonyView;
    return null;
  }

  private resetZoom(): void {
    const cam = this.activeCamera();
    if (!cam) return;
    cam.resetCamera();
    this.draw();
    this.updateHoverInfo();
  }

  private zoomAtCenter(factor: number): void {
    const cam = this.activeCamera();
    if (!cam) return;
    cam.zoomAt(this.canvas.width / 2, this.canvas.height / 2, factor);
    this.draw();
  }

  private bindLevelButtons(): void {
    document.getElementById('btn-level-up')?.addEventListener('click', () => {
      this.changeLevel(1); this.draw(); this.updateHoverInfo();
    });
    document.getElementById('btn-level-down')?.addEventListener('click', () => {
      this.changeLevel(-1); this.draw(); this.updateHoverInfo();
    });
  }

  private bindZoomButtons(): void {
    const inBtn = document.getElementById('btn-zoom-in');
    const outBtn = document.getElementById('btn-zoom-out');
    const resetBtn = document.getElementById('btn-zoom-reset');
    const updZoom = () => {
      const s = document.getElementById('zoom-level');
      if (s) s.textContent = `×${this.worldView.getZoom().toFixed(1)}`;
    };
    inBtn?.addEventListener('click', () => { this.zoomAtCenter(1.4); updZoom(); });
    outBtn?.addEventListener('click', () => { this.zoomAtCenter(1 / 1.4); updZoom(); });
    resetBtn?.addEventListener('click', () => { this.resetZoom(); updZoom(); });
  }

  private wheelAcc = 0;
  private wheelAccTime = 0;

  private syncLevelReadout(): void {
    const el = document.getElementById('level-readout');
    if (el) el.textContent = levelLabel(this.colonyView.getLevel());
  }

  private changeLevel(delta: number): void {
    if (this.view !== 'colony') return;
    this.colonyView.setLevel(this.colonyView.getLevel() + delta);
    this.syncLevelReadout();
  }

  private onWheel(ev: WheelEvent): void {
    const cam = this.activeCamera();
    if (!cam) return;
    ev.preventDefault();
    const { x, y } = this.canvasPos(ev);
    if (this.view === 'colony' && !ev.ctrlKey) {
      // Mausrad = Ebene durchscrollen wie in DF (Strg+Mausrad = Zoom).
      // Akkumulator: ein Wheel-Notch (~100 Delta) = eine Ebene; Trackpads
      // feuern viele kleine Events, die sich hier zu Ebenen summieren.
      // Reset nach Pausen, damit Reste nicht in die nächste Geste wandern.
      const now = Date.now();
      if (now - this.wheelAccTime > 250) this.wheelAcc = 0;
      this.wheelAccTime = now;
      this.wheelAcc += ev.deltaY;
      while (this.wheelAcc <= -100) { this.changeLevel(1); this.wheelAcc += 100; }
      while (this.wheelAcc >= 100) { this.changeLevel(-1); this.wheelAcc -= 100; }
    } else {
      // Strg+Mausrad (Kolonie) bzw. Mausrad (Weltkarte): Zoom.
      cam.zoomAt(x, y, ev.deltaY < 0 ? 1.25 : 0.8);
    }
    // Hover unter dem Cursor neu bestimmen (Zoom/Ebene ändert die Abbildung).
    if (this.view === 'world' && this.world) this.hoverTile = this.worldView.tileAt(x, y, this.world);
    else if (this.view === 'colony' && this.state.local) this.hoverCell = this.colonyView.cellAt(x, y, this.state.local);
    this.draw();
    this.updateHoverInfo();
  }

  // --- Straßen malen (Drag statt Schwenk, solange ROAD gewählt ist) ---
  private roadDrag = false;
  private zoneDrag = false;
  private lastZoneCell: { x: number; y: number } | null = null;
  private zonePaintedCount = 0;
  private zoneFail: 'level' | null = null;
  private lastRoadCell: { x: number; y: number } | null = null;
  private roadPlacedCount = 0;
  private roadFail: 'ore' | 'level' | 'bridge' | null = null;

  private tryPlaceRoadCell(cx: number, cy: number): void {
    if (this.roadFail === 'ore' || !this.state.local || !this.state.colony) return;
    const local = this.state.local;
    if (cx < 0 || cy < 0 || cx >= local.width || cy >= local.height) return;
    if (topLevelForTile(local.tiles[cy * local.width + cx]) !== this.colonyView.getLevel()) {
      this.roadFail = this.roadFail ?? 'level';
      return;
    }
    const res = this.tool === 'RAIL'
      ? placeRail(this.state.colony, local, cx, cy)
      : placeRoad(this.state.colony, local, cx, cy);
    if (res.ok) this.roadPlacedCount++;
    else if (res.error === 'INSUFFICIENT_ORE') this.roadFail = 'ore';
    else if (res.error === 'BRIDGE_TOO_LONG') this.roadFail = 'bridge';
  }

  private paintRoadTo(px: number, py: number): void {
    if (!this.state.local) return;
    const cell = this.colonyView.cellAt(px, py, this.state.local);
    if (!cell) return;
    if (!this.lastRoadCell) {
      this.tryPlaceRoadCell(cell.x, cell.y);
      this.lastRoadCell = cell;
      return;
    }
    // Bresenham-Linie von der letzten zur aktuellen Zelle (lückenlos malen).
    let { x, y } = this.lastRoadCell;
    const dx = Math.abs(cell.x - x), dy = -Math.abs(cell.y - y);
    const sx = x < cell.x ? 1 : -1, sy = y < cell.y ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.tryPlaceRoadCell(x, y);
      if (x === cell.x && y === cell.y) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
    this.lastRoadCell = cell;
  }

  private zoneTypeForTool(): ZoneType | null | undefined {
    switch (this.tool) {
      case 'ZONE_RESIDENTIAL': return 'RESIDENTIAL';
      case 'ZONE_COMMERCIAL': return 'COMMERCIAL';
      case 'ZONE_INDUSTRIAL': return 'INDUSTRIAL';
      case 'ZONE_CLEAR': return null;
      default: return undefined;
    }
  }

  private tryPaintZoneCell(cx: number, cy: number): void {
    if (!this.state.local || !this.state.colony) return;
    const local = this.state.local;
    if (cx < 0 || cy < 0 || cx >= local.width || cy >= local.height) return;
    if (topLevelForTile(local.tiles[cy * local.width + cx]) !== this.colonyView.getLevel()) {
      this.zoneFail = 'level';
      return;
    }
    const zt = this.zoneTypeForTool();
    if (zt === undefined) return;
    const res = setZone(this.state.colony, local, cx, cy, zt);
    if (res.ok) this.zonePaintedCount++;
  }

  private paintZoneTo(px: number, py: number): void {
    if (!this.state.local) return;
    const cell = this.colonyView.cellAt(px, py, this.state.local);
    if (!cell) return;
    if (!this.lastZoneCell) {
      this.tryPaintZoneCell(cell.x, cell.y);
      this.lastZoneCell = cell;
      return;
    }
    let { x, y } = this.lastZoneCell;
    const dx = Math.abs(cell.x - x), dy = -Math.abs(cell.y - y);
    const sx = x < cell.x ? 1 : -1, sy = y < cell.y ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.tryPaintZoneCell(x, y);
      if (x === cell.x && y === cell.y) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
    this.lastZoneCell = cell;
  }

  private onMouseDown(ev: MouseEvent): void {
    // Rechte Maustaste: Karte in der Planetenoberflächen- und Bauplatzansicht
    // schwenken (gleicher Pan wie mit links, unabhängig vom aktiven Werkzeug).
    if (ev.button === 2) {
      if ((this.view === 'world' || this.view === 'colony') && this.activeCamera()) {
        const pos = this.canvasPos(ev);
        this.panStart = pos;
        this.panLast = pos;
        this.panMoved = false;
        this.panButton = 2;
        ev.preventDefault();
      }
      return;
    }
    if (ev.button !== 0) return;
    if (this.zoneTypeForTool() !== undefined && this.view === 'colony' && this.state.local && this.state.colony) {
      const pos = this.canvasPos(ev);
      this.zoneDrag = true;
      this.zonePaintedCount = 0;
      this.zoneFail = null;
      this.lastZoneCell = null;
      this.paintZoneTo(pos.x, pos.y);
      this.draw();
      return;
    }
    if ((this.tool === 'ROAD' || this.tool === 'RAIL') && this.view === 'colony' && this.state.local && this.state.colony) {
      const pos = this.canvasPos(ev);
      this.roadDrag = true;
      this.roadPlacedCount = 0;
      this.roadFail = null;
      this.lastRoadCell = null;
      this.paintRoadTo(pos.x, pos.y);
      this.draw();
      return;
    }
    if (!this.activeCamera()) return;
    const pos = this.canvasPos(ev);
    this.panStart = pos;
    this.panLast = pos;
    this.panMoved = false;
    this.panButton = 0;
  }

  private onMouseUp(ev: MouseEvent): void {
    // Rechter Pan-Drag endet mit Maustaste 2 (kein click-Event, daher keinen
    // suppressClick setzen, der sonst den nächsten linken Klick schlucken würde).
    if (ev.button === 2) {
      if (this.panButton === 2) {
        this.panButton = null;
        this.panStart = null;
        this.panLast = null;
        this.panMoved = false;
      }
      return;
    }
    if (ev.button !== 0) return;
    if (this.zoneDrag) {
      this.zoneDrag = false;
      this.lastZoneCell = null;
      this.suppressClick = true;
      if (this.zoneFail === 'level') this.colonyMsg = 'Zonen nur auf der Oberflächen-Ebene zeichnen (Mausrad = Ebene wechseln).';
      else if (this.zonePaintedCount > 0) this.colonyMsg = `Zone(n) gesetzt/freigegeben: ${this.zonePaintedCount} Zelle(n) — Bebauung erfolgt automatisch nach Nachfrage.`;
      this.zonePaintedCount = 0;
      this.zoneFail = null;
      this.refresh();
      return;
    }
    if (this.roadDrag) {
      this.roadDrag = false;
      this.lastRoadCell = null;
      this.suppressClick = true; // der folgende Click darf nichts bauen
      const perCell = this.tool === 'RAIL' ? RAIL_COST_ORE : ROAD_COST_ORE;
      const what = this.tool === 'RAIL' ? 'Schienen' : 'Straße';
      if (this.roadFail === 'ore') this.colonyMsg = `Nicht genug Erz für weitere ${this.tool === 'RAIL' ? 'Schienen' : 'Straßen'} (${perCell} Erz/Zelle).`;
      else if (this.roadFail === 'bridge') this.colonyMsg = 'Brücke zu lang: maximal 2 Felder über Fluss/Schlucht — breitere Stellen sind nicht überquerbar.';
      else if (this.roadFail === 'level') this.colonyMsg = 'Straßen nur auf der Oberflächen-Ebene der Zelle bauen (Mausrad = Ebene wechseln).';
      else if (this.roadPlacedCount > 0) this.colonyMsg = `${what} gebaut: ${this.roadPlacedCount} Zelle(n) für ${this.roadPlacedCount * perCell} Erz.`;
      this.roadPlacedCount = 0;
      this.roadFail = null;
      this.refresh();
      return;
    }
    if (this.panMoved) this.suppressClick = true;
    this.panStart = null;
    this.panLast = null;
    this.panMoved = false;
    this.panButton = null;
  }

  private onKeyDown(ev: KeyboardEvent): void {
    const target = ev.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
    // R: Gebäude-Rotation (90° je Druck) für das aktive Bau-Werkzeug
    if ((ev.key === 'r' || ev.key === 'R') && this.view === 'colony' && this.tool in BUILDING_DEFS) {
      this.pendingRotation = rotateQuarterTurns(this.pendingRotation);
      this.colonyMsg = `Bau-Rotation: ${this.pendingRotation * 90}° (R zum Weiterdrehen).`;
      this.draw();
      this.renderPanel();
      return;
    }
    // ESC: Auswahl abbrechen (Routen-Quelle, dann Platzier-Werkzeug zurücksetzen)
    if (ev.key === 'Escape') {
      if (this.selectedBuildingId !== null || this.notificationsOpen || this.helpOpen || this.researchOpen) {
        this.closeModal();
        return;
      }
      if (this.managementOpen) {
        this.closeManagement();
        return;
      }
      if (this.view === 'colony') {
        if (this.routeSourceId !== null) {
          this.routeSourceId = null;
          this.routeSourceCell = null;
          this.colonyMsg = 'Routen-Auswahl abgebrochen.';
        } else if (this.tool !== 'INFO') {
          this.tool = 'INFO';
          this.colonyMsg = 'Werkzeug abgewählt (Info).';
        } else {
          this.colonyMsg = 'Nichts abzuwählen.';
        }
        this.refresh();
      } else if (this.view === 'world') {
        this.selectedTile = null;
        this.hoverTile = null;
        this.draw();
        this.renderPanel();
      }
      return;
    }
    // Pfeiltasten: Karte schwenken — in der 3D-Systemansicht (feste Schrägansicht) ebenso wie in Welt/Kolonie.
    if (this.view === 'system' && this.system3dVisible && this.system3d) {
      if (this.system3d.panByKey(ev.key)) {
        ev.preventDefault();
        this.draw();
        return;
      }
    }
    const pan = arrowPanDelta(ev.key, this.canvas.width, this.canvas.height);
    if (pan) {
      const cam = this.activeCamera();
      if (cam) {
        ev.preventDefault();
        cam.panBy(pan.dx, pan.dy);
        this.draw();
        this.updateHoverInfo();
      }
      return;
    }
    if (ev.key === '+' || ev.key === '=') this.zoomAtCenter(1.3);
    else if (ev.key === '-') this.zoomAtCenter(1 / 1.3);
    else if (ev.key === '0') this.resetZoom();
    else if (this.view === 'colony' && (ev.key === 'PageUp' || ev.key === ',')) {
      this.changeLevel(1); this.draw(); this.updateHoverInfo();
    } else if (this.view === 'colony' && (ev.key === 'PageDown' || ev.key === '.')) {
      this.changeLevel(-1); this.draw(); this.updateHoverInfo();
    }
  }

  private onMouseMove(ev: MouseEvent): void {
    const { x, y } = this.canvasPos(ev);
    // Straßen-Drag: Linie zur aktuellen Zelle malen (kein Schwenk aktiv).
    if (this.roadDrag && this.view === 'colony') this.paintRoadTo(x, y);
    if (this.zoneDrag && this.view === 'colony') this.paintZoneTo(x, y);
    // Drag-Schwenk: ab 4 px Bewegung als Pan werten (Click wird unterdrückt).
    // Endet auch, wenn die gedrückte Maustaste nicht mehr gehalten wird (z. B.
    // mouseup außerhalb des Canvas).
    const cam = this.activeCamera();
    if (this.panStart && this.panLast && this.panButton !== null) {
      const mask = this.panButton === 2 ? 2 : 1;
      if ((ev.buttons & mask) === 0) {
        this.panStart = null;
        this.panLast = null;
        this.panButton = null;
        this.panMoved = false;
      }
    }
    if (cam && this.panStart && this.panLast) {
      const total = Math.hypot(x - this.panStart.x, y - this.panStart.y);
      if (total > 4) this.panMoved = true;
      if (this.panMoved) {
        cam.panBy(x - this.panLast.x, y - this.panLast.y);
        this.panLast = { x, y };
      }
    }
    if (this.view === 'system') {
      if (!this.system3dVisible) {
        this.hoverPlanetId = this.systemView.planetAt(x, y);
        this.draw();
      }
    } else if (this.view === 'galaxy' && !this.galaxy3dVisible) {
      const id = this.galaxyView2d.systemAt(x, y);
      if (id !== this.galaxyHoverId) {
        this.galaxyHoverId = id;
        this.draw();
      }
    } else if (this.view === 'world' && this.world) {
      this.hoverTile = this.worldView.tileAt(x, y, this.world);
      this.draw();
      this.updateHoverInfo();
    } else if (this.view === 'colony' && this.state.local) {
      this.hoverCell = this.colonyView.cellAt(x, y, this.state.local);
      this.draw();
      this.updateHoverInfo();
    }
  }

  private onClick(ev: MouseEvent): void {
    if (this.suppressClick) { this.suppressClick = false; return; } // war ein Pan-Drag
    const { x, y } = this.canvasPos(ev);
    if (this.view === 'galaxy') {
      if (this.galaxy3dVisible) return; // Auswahl läuft über die 3D-Canvas (Raycast)
      const id = this.galaxyView2d.systemAt(x, y);
      if (id !== null) {
        this.galaxySelectedId = id;
        this.refresh();
      }
      return;
    }
    if (this.view === 'system') {
      if (this.system3dVisible) return; // Auswahl läuft über die 3D-Canvas (Raycast)
      const id = this.systemView.planetAt(x, y);
      if (id !== null) {
        this.selectedPlanetId = id;
        this.refresh();
      }
    } else if (this.view === 'orbit') {
    const hit = this.orbitHitboxes.find((h) => Math.hypot(h.x - x, h.y - y) <= 24);
      this.selectedOrbitalId = hit ? hit.id : null;
      this.refresh();
    } else if (this.view === 'world' && this.world) {
      const tile = this.worldView.tileAt(x, y, this.world);
      if (tile !== null) {
        // Klick auf eine Kolonie (ihre Hauptstadt-/Standort-Kachel): zentrale Kolonieverwaltung öffnen.
        const recIdx = this.state.colonies.findIndex((r) => r.tileIndex === tile);
        if (recIdx >= 0) {
          this.selectColony(recIdx);
          return;
        }
        this.selectedTile = tile;
        this.refresh();
      }
    } else if (this.view === 'colony' && this.state.local && this.state.colony) {
      const cell = this.colonyView.cellAt(x, y, this.state.local);
      if (!cell) return;
      // Bauen/Abriss nur auf der Oberflächen-Ebene (der ganzen Grundfläche).
      if (this.tool === 'DEMOLISH') {
        const b = buildingAtCell(this.state.colony, cell.x, cell.y);
        if (!b) {
          if (roadAt(this.state.colony, cell.x, cell.y)) {
            const tileR = this.state.local.tiles[cell.y * this.state.local.width + cell.x];
            if (topLevelForTile(tileR) !== this.colonyView.getLevel()) {
              this.colonyMsg = 'Straßen nur auf ihrer Oberflächen-Ebene abreißen (Mausrad).';
            } else {
              removeRoad(this.state.colony, cell.x, cell.y);
              this.colonyMsg = `Straße an (${cell.x}, ${cell.y}) abgerissen.`;
            }
          } else if (railAt(this.state.colony, cell.x, cell.y)) {
            const tileR = this.state.local.tiles[cell.y * this.state.local.width + cell.x];
            if (topLevelForTile(tileR) !== this.colonyView.getLevel()) {
              this.colonyMsg = 'Schienen nur auf ihrer Oberflächen-Ebene abreißen (Mausrad).';
            } else {
              this.state.colony.rails = railList(this.state.colony).filter((r) => !(r.x === cell.x && r.y === cell.y));
              this.colonyMsg = 'Schiene abgerissen.';
            }
          } else if (zoneAt(this.state.colony, cell.x, cell.y)) {
            setZone(this.state.colony, this.state.local, cell.x, cell.y, null);
            this.colonyMsg = 'Zone auf dieser Zelle freigegeben.';
          } else {
            this.colonyMsg = 'Kein Gebäude auf dieser Zelle.';
          }
          this.refresh();
          return;
        }
        const topD = topLevelForTile(this.state.local.tiles[b.y * this.state.local.width + b.x]);
        if (this.colonyView.getLevel() !== topD) {
          this.colonyMsg = `Falsche Ebene: Gebäude steht auf ${levelLabel(topD)}, Ansicht auf ${levelLabel(this.colonyView.getLevel())}. Mit dem Mausrad die Ebene wechseln.`;
          this.refresh();
          return;
        }
        removeBuilding(this.state.colony, b.id);
        this.colonyMsg = 'Gebäude abgerissen.';
        this.refresh();
        return;
      }
      if (this.tool === 'ROUTE') {
        const local = this.state.local;
        const colony = this.state.colony;
        const clicked = buildingAtCell(colony, cell.x, cell.y);
        if (!clicked) {
          this.colonyMsg = 'Route: Klicke ein Gebäude als Quelle (oder Ziel).';
          this.routeSourceId = null;
          this.routeSourceCell = null;
          this.refresh();
          return;
        }
        if (this.routeSourceId === null) {
          this.routeSourceId = clicked.id;
          this.routeSourceCell = { x: clicked.x, y: clicked.y };
          this.colonyMsg = `Route-Quelle: ${BUILDING_DEFS[clicked.type].labelDe} — jetzt Ziel-Gebäude klicken.`;
          this.refresh();
          return;
        }
        const fromId = this.routeSourceId;
        const res = addManualRoute(colony, fromId, clicked.id,
          (f, t) => hasRoadPath(colony, local, f, t));
        this.routeSourceId = null;
        this.routeSourceCell = null;
        if (res.ok) {
          const from = colony.buildings.find((b) => b.id === fromId);
          this.colonyMsg = `Logistikroute angelegt: ${from ? BUILDING_DEFS[from.type].labelDe : '?'} → ${BUILDING_DEFS[clicked.type].labelDe}. Fahrzeuge fahren jetzt nur über Straßen.`;
        } else {
          const errTxt: Record<string, string> = {
            SAME_BUILDING: 'Quelle und Ziel sind dasselbe Gebäude.',
            NOT_FOUND: 'Gebäude nicht gefunden.',
            DUPLICATE: 'Diese Route existiert bereits.',
            NO_ROAD_PATH: 'Keine Straßenverbindung zwischen Quelle und Ziel — erst Straßen bauen (Fahrzeuge fahren nur auf Straßen).',
          };
          this.colonyMsg = `Route nicht angelegt: ${errTxt[res.error] ?? res.error}`;
        }
        this.refresh();
        return;
      }
      // Gebäude anklicken: Statusfenster öffnen (Info-Werkzeug oder
      // Bau-Werkzeug auf bestehendem Gebäude — Platzieren wäre dort ohnehin
      // blockiert). DEMOLISH/ROUTE/ROAD oben bzw. separat behandelt.
      if (this.tool === 'INFO' || this.tool in BUILDING_DEFS) {
        const clickedB = buildingAtCell(this.state.colony, cell.x, cell.y);
        if (clickedB) {
          this.openBuildingInfo(clickedB.id);
          return;
        }
        if (this.tool === 'INFO') {
          this.colonyMsg = 'Kein Gebäude auf dieser Zelle.';
          this.refresh();
          return;
        }
      }
      const btype = this.tool as BuildingType; // ROAD/DEMOLISH/ROUTE sind oben behandelt
      // Koloniezentrum: nur EINMAL pro Planet (alle Kolonien dieser Welt)
      if (btype === 'COLONY_CENTER' && planetHasColonyCenter(this.state.colonies)) {
        this.colonyMsg = 'Es gibt bereits ein Koloniezentrum auf diesem Planeten (Hauptstadt) — pro Planet nur eines.';
        this.refresh();
        return;
      }
      {
        const def = BUILDING_DEFS[btype];
        const cells = footprintCells(btype, cell.x, cell.y, this.pendingRotation);
        const bad = cells.find((c) => c.x < 0 || c.y < 0
          || c.x >= this.state.local!.width || c.y >= this.state.local!.height
          || topLevelForTile(this.state.local!.tiles[c.y * this.state.local!.width + c.x]) !== this.colonyView.getLevel());
        if (bad) {
          const inB = bad.x >= 0 && bad.y >= 0 && bad.x < this.state.local!.width && bad.y < this.state.local!.height;
          const topTxt = inB
            ? levelLabel(topLevelForTile(this.state.local!.tiles[bad.y * this.state.local!.width + bad.x]))
            : 'außerhalb der Karte';
          this.colonyMsg = `Kann nicht bauen: Grundfläche (${def.footprintW}×${def.footprintH}) passt hier nicht — Zelle (${bad.x}, ${bad.y}) ist auf ${topTxt}, Ansicht auf ${levelLabel(this.colonyView.getLevel())}.`;
          this.refresh();
          return;
        }
      }
      const res = placeBuilding(this.state.colony, this.state.local, btype, cell.x, cell.y, {
        planetHasCapital: planetHasColonyCenter(this.state.colonies),
        planetKind: this.currentPlanetKind(),
        rotation: this.pendingRotation,
      });
      this.colonyMsg = res.ok
        ? (isUnderConstruction(res.building)
          ? `${BUILDING_DEFS[btype].labelDe} im Bau (${res.building.constructionRemaining ?? 0} Tag(e) bis fertig — im Pause-Modus bleibt die Baustelle auf „Bodenplatten“ stehen).`
          : `${BUILDING_DEFS[btype].labelDe} gebaut (${BUILDING_DEFS[btype].footprintW}×${BUILDING_DEFS[btype].footprintH}).`)
        : `Kann nicht bauen: ${this.placementErrorText(res.error)}`;
      this.refresh();
    }
  }

  private placementErrorText(e: string): string {
    switch (e) {
      case 'OCCUPIED': return 'Grundfläche belegt (Gebäude überlappt)';
      case 'WATER': return 'Wasser in der Grundfläche';
      case 'MINE_NEEDS_ORE': return 'Mine braucht Erzreichtum ≥ 40';
      case 'INSUFFICIENT_ORE': return 'nicht genug Erz';
      case 'INSUFFICIENT_GOODS': return 'nicht genug Güter';
      case 'COLONY_CENTER_EXISTS': return 'Koloniezentrum existiert bereits (hier oder in einer anderen Kolonie dieses Planeten)';
      case 'NEEDS_COLONY_CENTER': return 'Erst das Koloniezentrum bauen (erste Kolonie = Hauptstadt) — übrige Gebäude danach';
      case 'NEEDS_OUTPOST': return 'Erst einen Außenposten bauen (weitere Kolonie des Planeten) — übrige Gebäude danach';
      case 'OUTPOST_EXISTS': return 'Diese Kolonie hat schon ein Gründungsgebäude (Koloniezentrum/Außenposten)';
      case 'WRONG_PLANET': return 'Dieses Nahrungsgebäude ist für diesen Planetentyp nicht verfügbar';
      default: return e;
    }
  }

  // ---------- Meldungen & Gebäude-Statusfenster ----------

  private currentPlanetKind() {
    const planet = this.state.system.planets[this.state.selectedPlanetId ?? 0];
    return planet ? classifyPlanetKind(planet) : 'EARTH_LIKE' as const;
  }

  // ---------- Globale Simulationszeit (Phase 1) ----------

  /** Kontinuierliche Simulationszeit in Standardtagen (einzige Quelle für alle Ansichten). */
  private currentSimDays(): number {
    return this.state.simTime?.days ?? 0;
  }

  /** Lokaler Zeit-/Klimazustand des markierten Planeten (Rotation + Orbit/Achsneigung). */
  private planetTimeState(): PlanetLocalState | null {
    const planet = this.state.system.planets[this.state.selectedPlanetId ?? 0];
    if (!planet) return null;
    const f = this.world?.fields;
    const width = f?.width ?? 129;
    const height = f?.height ?? 129;
    let tileX = width / 2;
    let tileY = height / 2;
    const active = activeColony(this.state) ?? this.state.colonies[this.state.activeColonyIndex ?? 0];
    if (active) {
      tileX = active.local.parentTileX;
      tileY = active.local.parentTileY;
    } else if (this.selectedTile !== null && f) {
      tileX = this.selectedTile % width;
      tileY = Math.floor(this.selectedTile / width);
    }
    return planetLocalState({
      seed: hashStringToUint32(this.state.systemSeed),
      planetId: planet.id,
      orbitAU: planet.orbitAU,
      simDays: this.currentSimDays(),
      longitudeFraction: longitudeFromWorldTile(tileX, width),
      latitudeRad: latitudeFromWorldTile(tileY, height),
    });
  }

  /** Topbar-Anzeige: globaler Tag, lokale Sonnenzeit (Tag/Nacht) und Jahreszeit. */
  private updateClockDisplay(): void {
    const tickEl = document.getElementById('res-tick');
    if (tickEl) tickEl.textContent = String(clockWholeDay(this.currentSimDays()));
    const planet = this.state.system.planets[this.state.selectedPlanetId ?? 0];
    const st = this.planetTimeState();
    const dayEl = document.getElementById('res-daytime');
    if (dayEl) {
      if (st && planet) {
        dayEl.textContent = `${st.isDay ? '☀' : '🌙'} ${formatLocalHour(st.localHour)} · ${planet.name}`;
        dayEl.title = `Lokale Sonnenzeit · Tageslicht ${Math.round(st.daylight * 100)} % · Rotationsdauer ${st.rotationPeriodDays.toFixed(1)} Tage`;
      } else {
        dayEl.textContent = '—';
        dayEl.title = 'Lokale Sonnenzeit';
      }
    }
    const seasonEl = document.getElementById('res-season');
    if (seasonEl) {
      if (st) {
        seasonEl.textContent = `${st.seasonLabel} · Jahr ${st.year + 1} · Licht ×${st.seasonalFactor.toFixed(2)}`;
        seasonEl.title = `Jahreszeit aus Umlaufbahn und Achsneigung (${(st.axialTiltRad * 180 / Math.PI).toFixed(1)}°)`;
      } else {
        seasonEl.textContent = '—';
      }
    }
  }

  private activeFoundingRequired(): BuildingType | null {
    const c = this.state.colony;
    return c ? foundingRequiredFor(c, planetHasColonyCenter(this.state.colonies)) : null;
  }

  private notificationsNow() {
    if (!this.state.colony || !this.state.local) return [];
    const activeIdx = this.state.activeColonyIndex ?? 0;
    return colonyNotifications(this.state.colony, this.state.local, {
      foundingRequired: this.activeFoundingRequired(),
      tradeFoodDelta: this.tradePreview(activeIdx).food,
      planetKind: this.currentPlanetKind(),
    });
  }

  private openBuildingInfo(buildingId: number): void {
    this.selectedBuildingId = buildingId;
    this.notificationsOpen = false;
    this.renderModal();
  }

  private closeModal(): void {
    this.selectedBuildingId = null;
    this.notificationsOpen = false;
    this.helpOpen = false;
    this.researchOpen = false;
    this.renderModal();
  }

  private closeManagement(): void {
    this.selectedBuildingId = null;
    this.notificationsOpen = false;
    this.helpOpen = false;
    this.researchOpen = false;
    this.managementOpen = false;
    this.renderModal();
  }

  /** Bauauftrag aus der Kolonieverwaltung: freien Platz auf der lokalen Karte suchen und Bau starten (bestehende Baumechanik). */
  private buildFromManagement(type: BuildingType): void {
    const colony = this.state.colony;
    const local = this.state.local;
    if (!colony || !local) return;
    const spot = findFreeBuildSpot(colony, local, type, 0);
    if (!spot) {
      this.colonyMsg = `Kein freier Bauplatz für ${BUILDING_DEFS[type].labelDe} (Fläche ${BUILDING_DEFS[type].footprintW}×${BUILDING_DEFS[type].footprintH} auf Land nötig${type === 'MINE' ? ', Anker-Erz ≥ 40' : ''}).`;
      this.refresh();
      return;
    }
    const res = placeBuilding(colony, local, type, spot.x, spot.y, {
      planetHasCapital: planetHasColonyCenter(this.state.colonies),
      planetKind: this.currentPlanetKind(),
      rotation: 0,
    });
    this.colonyMsg = res.ok
      ? `${BUILDING_DEFS[type].labelDe} im Bau (${res.building.constructionRemaining ?? 0} Tag(e) bis fertig).`
      : `Bau nicht möglich: ${this.placementErrorText(res.error)}`;
    this.refresh();
  }

  /** Zone um das Gründungsgebäude ausweisen (6×6 ab Anker) — Ersatz fürs Zeichnen in der Verwaltung. */
  private designateZoneAroundCenter(zoneType: ZoneType): void {
    const colony = this.state.colony;
    const local = this.state.local;
    if (!colony || !local) return;
    const anchorB = colony.buildings.find((b) => b.type === 'COLONY_CENTER' || b.type === 'OUTPOST') ?? colony.buildings[0];
    if (!anchorB) {
      this.colonyMsg = 'Erst ein Gründungsgebäude bauen, dann Zonen ausweisen.';
      this.refresh();
      return;
    }
    let count = 0;
    for (let y = anchorB.y - 2; y <= anchorB.y + 3; y++) {
      for (let x = anchorB.x - 2; x <= anchorB.x + 3; x++) {
        if (setZone(colony, local, x, y, zoneType).ok) count++;
      }
    }
    this.colonyMsg = `${ZONE_LABELS_DE[zoneType]} um das Zentrum ausgewiesen (${count} Kacheln, Bebauung automatisch).`;
    this.refresh();
  }

  /** Tagesbilanz-Diagramm (divergierende Balken um 0) für die Kolonieverwaltung. */
  private drawBalanceChart(cv: HTMLCanvasElement, bal: { ore: number; goods: number; food: number; energy: number }): void {
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    const rows: Array<[string, number, string]> = [
      ['Erz ⬡', bal.ore, '#f59e0b'],
      ['Güter ⚙', bal.goods, '#38bdf8'],
      ['Nahrung 🌿', bal.food, '#4ade80'],
      ['Energie ⚡', bal.energy, '#ffb454'],
    ];
    const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r[1])));
    const labelW = 92, valW = 70;
    const chartX = labelW + 6, chartW = W - labelW - valW - 12;
    const midX = chartX + chartW / 2;
    ctx.strokeStyle = 'rgba(215,225,242,0.35)';
    ctx.beginPath(); ctx.moveTo(midX, 4); ctx.lineTo(midX, H - 4); ctx.stroke();
    ctx.font = '12px sans-serif';
    rows.forEach(([label, v, color], i) => {
      const y = 8 + i * 27;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#8fa3c4';
      ctx.fillText(label, 4, y + 13);
      const wdt = Math.min(chartW / 2, (Math.abs(v) / maxAbs) * (chartW / 2));
      ctx.fillStyle = v >= 0 ? color : '#ff7a7a';
      ctx.fillRect(v >= 0 ? midX : midX - wdt, y, Math.max(1, wdt), 14);
      ctx.fillStyle = '#d7e1f2';
      ctx.textAlign = 'right';
      ctx.fillText(`${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}`, W - 6, y + 13);
    });
    ctx.textAlign = 'left';
  }

  // ---------- Bauleiste der Bauplatzansicht (GUI-Vorlage: Kategorien 1–9) ----------

  private buildCategories(): Array<{ n: number; icon: string; label: string; title: string }> {
    return [
      { n: 1, icon: '🔍', label: 'Suche', title: 'Alle Gebäude suchen & bauen' },
      { n: 2, icon: '🌿', label: 'Nahrung', title: 'Nahrungsgebäude & Gründung' },
      { n: 3, icon: '⛏️', label: 'Abbau', title: 'Abbau & Verarbeitung' },
      { n: 4, icon: '📦', label: 'Logistik', title: 'Logistik, Lager & Handel' },
      { n: 5, icon: '⚡', label: 'Energie', title: 'Energieerzeugung' },
      { n: 6, icon: '🏠', label: 'Zonen', title: 'Zonen ausweisen' },
      { n: 7, icon: '🛣️', label: 'Transport', title: 'Straßen & Transportwege' },
      { n: 8, icon: '⚙️', label: 'Mehr', title: 'Platzhalter' },
      { n: 9, icon: '🚫', label: '—', title: 'Platzhalter' },
    ];
  }

  private syncBuildBar(): void {
    const bar = document.getElementById('build-bar');
    if (!bar) return;
    const inColony = this.view === 'colony';
    document.getElementById('build-dock')?.classList.toggle('hidden', !inColony);
    const pop = document.getElementById('build-popup');
    if (!inColony) {
      pop?.classList.add('hidden');
      if (pop) pop.innerHTML = '';
      return;
    }
    bar.innerHTML = this.buildCategories().map((c) =>
      `<button data-buildcat="${c.n}" class="${this.buildPopupCategory === c.n ? 'active' : ''}" ${c.n >= 8 ? 'disabled' : ''} title="${c.title}">${c.icon}</button>`).join('');
    bar.querySelectorAll<HTMLButtonElement>('[data-buildcat]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const n = Number(btn.dataset.buildcat);
        this.buildPopupCategory = this.buildPopupCategory === n ? null : n;
        this.buildSearch = '';
        this.syncBuildBar();
      }));
    if (pop) {
      if (this.buildPopupCategory === null) {
        pop.classList.add('hidden');
        pop.innerHTML = '';
      } else {
        this.renderBuildPopup(pop);
      }
    }
  }

  private renderBuildPopup(pop: HTMLElement): void {
    const cat = this.buildPopupCategory;
    if (cat === null) return;
    const titles: Record<number, string> = {
      1: '🔍 Alle Gebäude — suchen & bauen',
      2: '🌿 Nahrung & Gründung',
      3: '⛏️ Abbau & Verarbeitung',
      4: '📦 Logistik, Lager & Handel',
      5: '⚡ Energieerzeugung',
      6: '🏠 Zonen ausweisen',
      7: '🛣️ Straßen & Transportwege',
    };
    pop.innerHTML = `
      <div class="build-popup-head">
        <h3>${titles[cat] ?? ''}</h3>
        <input id="build-search" class="build-search" type="text" placeholder="Gebäude suchen…" value="${this.buildSearch.replace(/"/g, '&quot;')}">
        <button data-build-popup-close>✕</button>
      </div>
      <div id="build-tiles" class="build-grid"></div>
      <p><small>${cat === 6 ? 'Ziehen auf der Karte weist die Zone aus — Bebauung erfolgt automatisch.' : 'Gebäude wählen, dann auf die Karte klicken (R = rotieren). Wohnhäuser/Fabriken entstehen über Zonen.'}</small></p>`;
    pop.classList.remove('hidden');
    pop.querySelector<HTMLButtonElement>('[data-build-popup-close]')?.addEventListener('click', () => {
      this.buildPopupCategory = null;
      this.syncBuildBar();
    });
    const search = document.getElementById('build-search') as HTMLInputElement | null;
    search?.addEventListener('input', () => {
      this.buildSearch = search.value;
      this.renderBuildTiles();
    });
    this.renderBuildTiles();
  }

  private renderBuildTiles(): void {
    const host = document.getElementById('build-tiles');
    const colony = this.state.colony;
    if (!host || !colony || this.buildPopupCategory === null) return;
    const cat = this.buildPopupCategory;
    const foundingReq = this.activeFoundingRequired();
    const planetFood = PLANET_FOOD_BUILDING[this.currentPlanetKind()];
    const statsOf = (def: (typeof BUILDING_DEFS)[BuildingType]): string[] => {
      const stats: string[] = [
        `⬡ ${def.costOre} · ⚙ ${def.costGoods}`,
        def.energyProduce ? `⚡ +${def.energyProduce}/Tag` : def.energyUse ? `⚡ −${def.energyUse}/Tag` : '⚡ 0',
        def.populationUse ? `👥 ${def.populationUse} Arbeiter` : '👥 passiv',
      ];
      if (def.foodProduce) stats.push(`🌿 +${def.foodProduce}/Tag`);
      if (def.goodsProduce) stats.push(`⚙ +${def.goodsProduce}/Tag (−${def.oreInput ?? 3} ⬡)`);
      if (def.goodsInput) stats.push(`⚙ −${def.goodsInput}/Tag Versorgung`);
      if (def.housing) stats.push(`🏠 +${def.housing} Wohnraum`);
      if (def.storageBonus) stats.push(`📦 +${def.storageBonus} Lager`);
      if (def.productionType) stats.push(`🔧 ${productionRecipeSummary(def.productionType)}`);
      if (def.type === 'MINE') stats.push('⬡ 3–5/Tag nach Reichtum');
      stats.push(`⏱ ${def.buildDays} Tage · ${def.footprintW}×${def.footprintH}`);
      return stats;
    };
    const manualTile = (type: BuildingType): string => {
      const def = BUILDING_DEFS[type];
      const reasons: string[] = [];
      if (foundingReq && type !== foundingReq) reasons.push(`erst ${BUILDING_DEFS[foundingReq].labelDe}`);
      if (type === 'COLONY_CENTER' && planetHasColonyCenter(this.state.colonies)) reasons.push('Hauptstadt existiert bereits');
      if (type === 'OUTPOST' && !planetHasColonyCenter(this.state.colonies)) reasons.push('braucht Hauptstadt');
      const dims = footprintDimsFor(type, 0);
      const cellPx = Math.max(8, Math.min(20, Math.floor(72 / Math.max(dims.w, dims.h))));
      return `<div class="build-tile ${reasons.length ? 'disabled' : ''}" data-build-tile="${type}" title="${def.description}">
        <canvas class="build-thumb" data-thumb="${type}" width="${dims.w * cellPx + 8}" height="${dims.h * cellPx + 8}"></canvas>
        <div class="bt-name">${def.labelDe}</div>
        <div class="bt-stats">${statsOf(def).join('<br>')}</div>
        <button data-select-tool="${type}" ${reasons.length ? 'disabled' : ''}>Bauen</button>
        ${reasons.length ? `<div class="bt-reason">${reasons.join(', ')}</div>` : ''}
      </div>`;
    };
    const zoneInfoTile = (type: BuildingType): string => {
      const def = BUILDING_DEFS[type];
      const zoneTool: Tool = type.startsWith('RES') || type === 'HABITAT' ? 'ZONE_RESIDENTIAL'
        : type.startsWith('COM') ? 'ZONE_COMMERCIAL' : 'ZONE_INDUSTRIAL';
      const dims = footprintDimsFor(type, 0);
      const cellPx = Math.max(8, Math.min(20, Math.floor(72 / Math.max(dims.w, dims.h))));
      return `<div class="build-tile" data-build-tile="${type}" title="${def.description}">
        <canvas class="build-thumb" data-thumb="${type}" width="${dims.w * cellPx + 8}" height="${dims.h * cellPx + 8}"></canvas>
        <div class="bt-name">${def.labelDe}</div>
        <div class="bt-stats">${statsOf(def).join('<br>')}</div>
        <button data-select-tool="${zoneTool}">Über Zone bauen</button>
        <div class="bt-reason" style="color:var(--muted)">entsteht automatisch in der Zone</div>
      </div>`;
    };
    const manualAll: BuildingType[] = [
      'COLONY_CENTER', 'OUTPOST', 'MINE', 'POWER_PLANT', 'STORAGE', 'HYDROPONICS',
      ...(planetFood ? [planetFood] : []), ...NEW_PRODUCTION_TYPES, 'LOGISTICS_HUB',
    ];
    const zoneInfoAll: BuildingType[] = ['HABITAT', 'RES_HOUSE', 'RES_APARTMENT', 'RES_TOWER', 'COM_KIOSK', 'COM_STORE', 'COM_MARKET', 'COM_MALL', 'FACTORY', 'IND_WORKSHOP', 'IND_COMPLEX', 'IND_HUB'];
    const matches = (t: BuildingType): boolean =>
      this.buildSearch.trim() === '' || BUILDING_DEFS[t].labelDe.toLowerCase().includes(this.buildSearch.trim().toLowerCase());
    let html = '';
    if (cat === 1) {
      html = [...manualAll.filter(matches).map(manualTile), ...zoneInfoAll.filter(matches).map(zoneInfoTile)].join('');
    } else if (cat === 2) {
      html = (['HYDROPONICS', ...(planetFood ? [planetFood] : []), 'COLONY_CENTER', 'OUTPOST'] as BuildingType[]).map(manualTile).join('');
    } else if (cat === 3) {
      html = [
        manualTile('MINE'),
        ...NEW_PRODUCTION_TYPES.map(manualTile),
        ...(['FACTORY', 'IND_WORKSHOP', 'IND_COMPLEX', 'IND_HUB'] as BuildingType[]).map(zoneInfoTile),
      ].join('');
    } else if (cat === 4) {
      html = (['STORAGE', 'LOGISTICS_HUB'] as BuildingType[]).map(manualTile).join('');
    } else if (cat === 5) {
      html = manualTile('POWER_PLANT');
    } else if (cat === 6) {
      const zoneTile = (label: string, tool: Tool, thumb: BuildingType, note: string): string => {
        const dims = footprintDimsFor(thumb, 0);
        const cellPx = Math.max(8, Math.min(20, Math.floor(72 / Math.max(dims.w, dims.h))));
        return `<div class="build-tile" data-build-tile="${thumb}">
          <canvas class="build-thumb" data-thumb="${thumb}" width="${dims.w * cellPx + 8}" height="${dims.h * cellPx + 8}"></canvas>
          <div class="bt-name">${label}</div>
          <div class="bt-stats">${note}</div>
          <button data-select-tool="${tool}">Zone zeichnen</button>
        </div>`;
      };
      html = [
        zoneTile('🏠 Wohngebiet', 'ZONE_RESIDENTIAL', 'HABITAT', 'Wohnhäuser automatisch (Stufen 1–4)'),
        zoneTile('🏪 Gewerbegebiet', 'ZONE_COMMERCIAL', 'COM_KIOSK', 'Läden & Märkte automatisch'),
        zoneTile('🏭 Industriegebiet', 'ZONE_INDUSTRIAL', 'IND_WORKSHOP', 'Werkstätten & Fabriken automatisch'),
        `<div class="build-tile" data-build-tile="ZONE_CLEAR"><div style="font-size:30px;padding:10px 0">🧹</div><div class="bt-name">Zone aufheben</div><div class="bt-stats">Ziehen entfernt die Ausweisung</div><button data-select-tool="ZONE_CLEAR">Freigeben</button></div>`,
      ].join('');
    } else if (cat === 7) {
      html = `
        <div class="build-tile" data-build-tile="ROAD"><canvas class="build-thumb" data-thumb="ROAD" width="72" height="40"></canvas><div class="bt-name">Straße</div><div class="bt-stats">⬡ ${ROAD_COST_ORE}/Zelle<br>Ziehen malt Straßen</div><button data-select-tool="ROAD">Bauen</button></div>
        <div class="build-tile" data-build-tile="LOGISTICS_HUB"><canvas class="build-thumb" data-thumb="LOGISTICS_HUB" width="72" height="56"></canvas><div class="bt-name">Logistikroute</div><div class="bt-stats">Quelle → Ziel<br>nur über Straßen</div><button data-select-tool="ROUTE">Route legen</button></div>
        <div class="build-tile" data-build-tile="RAIL"><canvas class="build-thumb" data-thumb="RAIL" width="72" height="40"></canvas><div class="bt-name">Schienen</div><div class="bt-stats">⬡ ${2}/Zelle<br>Brücken bis 2 Felder</div><button data-select-tool="RAIL">Bauen</button></div>`;
    }
    host.innerHTML = html || '<p>Keine Treffer.</p>';
    // Vorschau-Grafiken zeichnen (Gebäude-Art bzw. Straßen-Glyphe).
    host.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]').forEach((cv) => {
      const key = cv.dataset.thumb ?? '';
      const g = cv.getContext('2d');
      if (!g) return;
      if (key === 'RAIL') {
        g.fillStyle = '#3a3f47'; g.fillRect(0, cv.height * 0.3, cv.width, cv.height * 0.4);
        g.fillStyle = '#57534a';
        for (let x = 4; x < cv.width; x += 10) g.fillRect(x, cv.height * 0.32, 3, cv.height * 0.36);
        g.fillStyle = '#cfd6df';
        g.fillRect(0, cv.height * 0.4, cv.width, 2);
        g.fillRect(0, cv.height * 0.58, cv.width, 2);
        return;
      }
      if (key === 'ROAD') {
        g.fillStyle = '#2b3138'; g.fillRect(0, 0, cv.width, cv.height);
        g.fillStyle = '#d7e1f2';
        for (let x = 4; x < cv.width; x += 14) g.fillRect(x, cv.height / 2 - 1, 8, 2);
        return;
      }
      const type = key as BuildingType;
      const dims = footprintDimsFor(type, 0);
      const cellPx = Math.max(8, Math.min(20, Math.floor(72 / Math.max(dims.w, dims.h))));
      drawBuildingArt(g, { id: 42, type, x: 1, y: 1 }, 4, 4, cellPx);
    });
    if (this.buildSearch.trim() !== '') {
      const q = this.buildSearch.trim().toLowerCase();
      host.querySelectorAll<HTMLElement>('.build-tile').forEach((tile) => {
        const label = tile.querySelector('.bt-name')?.textContent ?? tile.dataset.buildTile ?? '';
        tile.style.display = label.toLowerCase().includes(q) ? '' : 'none';
      });
    }
    host.querySelectorAll<HTMLButtonElement>('[data-select-tool]').forEach((btn) =>
      btn.addEventListener('click', () => {
        this.tool = btn.dataset.selectTool as Tool;
        this.pendingRotation = 0;
        this.buildPopupCategory = null;
        const lbl = BUILDING_DEFS[btn.dataset.selectTool as BuildingType]?.labelDe ?? btn.dataset.selectTool;
        this.colonyMsg = (btn.dataset.selectTool ?? '').startsWith('ZONE_')
          ? 'Zone zeichnen: Ziehen auf der Karte (Bebauung erfolgt automatisch).'
          : `${lbl} gewählt — Klick auf die Karte zum Bauen (R = rotieren).`;
        this.refresh();
      }));
  }

  /** Extras-Fenster: entweder Meldungen der Kolonie oder ein einzelnes Gebäude im Detail. */
  private renderModal(): void {
    const root = document.getElementById('modal-root');
    if (!root) return;
    document.getElementById('hover-tip')?.classList.add('hidden');
    const colony = this.state.colony;
    const local = this.state.local;
    const bindClose = () => {
      root.querySelectorAll<HTMLButtonElement>('[data-close-modal]').forEach((btn) =>
        btn.addEventListener('click', () => this.closeModal()));
    };
    if (colony && local && this.selectedBuildingId !== null) {
      const b = colony.buildings.find((x) => x.id === this.selectedBuildingId);
      if (b) {
        const st = buildingStatus(colony, local, b, this.currentPlanetKind());
        const kindLabel: Record<string, string> = { ...RESOURCE_LABELS_DE, food: 'Nahrung', energy: 'Energie' };
        const route = routingOf(colony);
        const rows: Array<[string, string]> = [
          ...(b.rotation ? [['Rotation', `${b.rotation * 90}°`] as [string, string]] : []),
          ['Baustatus', st.underConstruction
            ? `Im Bau — ${st.constructionStageLabel} (noch ${st.buildDaysRemaining} von ${st.buildDaysTotal} Tag(en), arbeitet erst nach Fertigstellung)`
            : 'Fertig ✓'],
          ['Produktion', st.producedKind
            ? `${st.productionPerDay} ${kindLabel[st.producedKind]}/Tag${st.productionPerDay !== st.nominalPerDay ? ` (Soll ${st.nominalPerDay}/Tag)` : ''}`
            : '— (passiv)'],
        ];
        if (b.type === 'FACTORY') rows.push(['Eingang', '3 Erz/Tag bei laufender Produktion']);
        if (st.def.productionType) rows.push(['Rezept', productionRecipeSummary(st.def.productionType)]);
        if (st.oreRichness !== undefined) rows.push(['Erzreichtum (Anker)', String(st.oreRichness)]);
        rows.push(
          ['Personal', st.workersRequired === 0 ? '— (passiv, ohne Personal)' : `${st.workersAssigned}/${st.workersRequired} Kolonisten`],
          ['Straße', st.needsRoad ? (st.connected ? 'verbunden ✓' : 'keine Verbindung ⚠') : 'nicht nötig'],
          ['Energie', `${st.energyProduceEffective} erzeugt · ${st.energyUseEffective} verbraucht`],
        );
        if (st.special) rows.push(['Besonderheit', st.special]);
        if (b.type === 'LOGISTICS_HUB') {
          rows.push(['Routing', `Erz ${route.exportOre ? 'Export' : 'kein Export'}/${route.importOre ? 'Import' : 'kein Import'} · Güter ${route.exportGoods ? 'Export' : 'kein Export'}/${route.importGoods ? 'Import' : 'kein Import'}`]);
        }
        const reasonsHtml = st.reasons.length
          ? `<ul class="modal-reasons error">${st.reasons.map((r) => `<li>⚠ ${r}</li>`).join('')}</ul>`
          : '<p class="modal-ok">✓ Keine Blockaden — läuft bzw. passiv ohne Bedarf.</p>';
        const routingHtml = b.type === 'LOGISTICS_HUB' ? (() => {
          const r = routingOf(colony);
          const chk = (id: 'exportOre' | 'exportGoods' | 'exportFood' | 'importOre' | 'importGoods' | 'importFood', label: string) =>
            `<label><input type="checkbox" data-routing="${id}" ${r[id] ? 'checked' : ''} /> ${label}</label>`;
          const newChk = (resource: ResourceId, dir: 'export' | 'import', label: string) => {
            const blocked = (dir === 'export' ? r.blockedExport : r.blockedImport) ?? [];
            return `<label><input type="checkbox" data-routing-new="${resource}" data-routing-dir="${dir}" ${blocked.includes(resource) ? '' : 'checked'} /> ${label}</label>`;
          };
          return `<h3>Routing (Handel Richtungen)</h3><div class="kv">
            <span class="k">Export</span><span class="v">${chk('exportOre', 'Erz')} ${chk('exportGoods', 'Güter')} ${chk('exportFood', 'Nahrung')}</span>
            <span class="k">Import</span><span class="v">${chk('importOre', 'Erz')} ${chk('importGoods', 'Güter')} ${chk('importFood', 'Nahrung')}</span>
            <span class="k">Weitere Waren · Export</span><span class="v">${NEW_TRADE_RESOURCES.map((res) => newChk(res, 'export', RESOURCE_LABELS_DE[res])).join(' ')}</span>
            <span class="k">Weitere Waren · Import</span><span class="v">${NEW_TRADE_RESOURCES.map((res) => newChk(res, 'import', RESOURCE_LABELS_DE[res])).join(' ')}</span>
          </div>`;
        })() : '';
        const zoneHints = b.zone
          ? zoneDevelopmentHint(colony, local, b, { planetKind: this.currentPlanetKind() })
          : [];
        const zoneHtml = zoneHints.length
          ? `<h3>Zonenentwicklung</h3><ul class="modal-reasons">${zoneHints.map((h) => `<li>${h}</li>`).join('')}</ul>`
          : '';
        root.innerHTML = `
          <div class="modal-overlay">
            <div class="modal-box" role="dialog" aria-modal="true" aria-label="Gebäude-Status">
              <div class="row modal-head">
                <h2>${st.def.labelDe} <span class="modal-sub">(${b.x}, ${b.y}) · ${st.def.footprintW}×${st.def.footprintH}</span></h2>
                <button data-close-modal>✕ Schließen</button>
              </div>
              <p class="modal-desc">${st.def.description}</p>
              <div class="kv">${rows.map(([k, v]) => `<span class="k">${k}</span><span class="v">${v}</span>`).join('')}</div>
              ${reasonsHtml}
              ${routingHtml}
              ${zoneHtml}
            </div>
          </div>`;
        root.querySelectorAll<HTMLInputElement>('[data-routing]').forEach((box) =>
          box.addEventListener('change', () => {
            routingOf(colony)[box.dataset.routing as 'exportOre'] = box.checked;
          }));
        root.querySelectorAll<HTMLInputElement>('[data-routing-new]').forEach((box) =>
          box.addEventListener('change', () => {
            setResourceRoutingAllowed(
              colony,
              box.dataset.routingNew as ResourceId,
              box.dataset.routingDir as 'export' | 'import',
              box.checked,
            );
          }));
        // Klick auf die Abdunklung (nicht auf die Box) schließt ebenfalls.
        root.querySelector<HTMLDivElement>('.modal-overlay')?.addEventListener('click', (ev) => {
          if (ev.target === ev.currentTarget) this.closeModal();
        });
        bindClose();
        return;
      }
      this.selectedBuildingId = null;
    }
    if (colony && local && this.notificationsOpen) {
      const notifs = this.notificationsNow();
      const icon: Record<string, string> = { error: '🔴', warning: '⚠️', info: '🔵' };
      const items = notifs.length
        ? notifs.map((n) => {
            const unread = !this.readNotificationIds.has(n.id);
            return `
            <div class="notif-item sev-${n.severity} ${unread ? 'unread' : ''}" data-notif-jump="${n.buildingId ?? 'colony'}" data-notif-id="${n.id}" title="Klicken: zur betroffenen Stelle springen">
              <div><b>${icon[n.severity]} ${unread ? '● ' : ''}${n.title}</b><div class="modal-desc">${n.message}</div></div>
              ${n.buildingId !== undefined ? `<button data-notif-building="${n.buildingId}">Details</button>` : ''}
            </div>`;
          }).join('')
        : '<p class="modal-ok">✓ Keine Meldungen — alles läuft.</p>';
      root.innerHTML = `
        <div class="modal-overlay">
          <div class="modal-box" role="dialog" aria-modal="true" aria-label="Kolonie-Meldungen">
            <div class="row modal-head">
              <h2>Meldungen der Kolonie <span class="modal-sub">(${notifs.length}, ${notifs.filter((n) => !this.readNotificationIds.has(n.id)).length} ungelesen)</span></h2>
              <span class="row">
                <button data-notif-readall>Alle als gelesen markieren</button>
                <button data-close-modal>✕ Schließen</button>
              </span>
            </div>
            ${items}
          </div>
        </div>`;
      root.querySelector<HTMLDivElement>('.modal-overlay')?.addEventListener('click', (ev) => {
        if (ev.target === ev.currentTarget) this.closeModal();
      });
      root.querySelectorAll<HTMLButtonElement>('[data-notif-building]').forEach((btn) =>
        btn.addEventListener('click', () => this.openBuildingInfo(Number(btn.dataset.notifBuilding))));
      root.querySelectorAll<HTMLElement>('[data-notif-jump]').forEach((item) =>
        item.addEventListener('click', (ev) => {
          if ((ev.target as HTMLElement).closest('button')) return;
          const nid = item.dataset.notifId;
          if (nid) this.readNotificationIds.add(nid);
          const jump = item.dataset.notifJump;
          if (jump && jump !== 'colony') {
            this.openBuildingInfo(Number(jump));
          } else {
            this.notificationsOpen = false;
            this.managementOpen = true;
            this.selectedBuildingId = null;
            this.renderModal();
          }
          this.updateResourceBar();
        }));
      root.querySelector<HTMLButtonElement>('[data-notif-readall]')?.addEventListener('click', () => {
        for (const n of this.notificationsNow()) this.readNotificationIds.add(n.id);
        this.renderModal();
        this.updateResourceBar();
      });
      bindClose();
      return;
    }
    if (this.helpOpen) {
      const defs = Object.values(BUILDING_DEFS);
      const labelsOf = (pred: (d: (typeof BUILDING_DEFS)[BuildingType]) => boolean): string =>
        defs.filter(pred).map((d) => d.labelDe).join(' · ') || '—';
      const chain = (title: string, steps: string[]): string =>
        `<div class="chain-row"><b>${title}</b><div class="chain">${steps.map((s) => `<span class="chain-step">${s}</span>`).join('<span class="chain-arrow">→</span>')}</div></div>`;
      const chainsHtml = [
        chain('⬡ Erz → Güter (Industriekette)', [
          `Mine (3–5 Erz/Tag nach Reichtum, 1 Arbeiter, 2 Energie)`,
          'Erz',
          `${labelsOf((d) => !!d.goodsProduce)} (${defs.filter((d) => d.goodsProduce).map((d) => `${d.labelDe}: ${d.oreInput ?? 3} Erz → ${d.goodsProduce} Güter`).join(' · ')})`,
          'Güter',
          'Lager → Logistikzentrum → Handel / Gewerbe',
        ]),
        chain('🌿 Nahrung', [
          'Einführungsration / Koloniezentrum (+2) / Außenposten (+1)',
          `${labelsOf((d) => !!d.foodProduce)} (${defs.filter((d) => d.foodProduce).map((d) => `${d.labelDe}: +${d.foodProduce}/Tag`).join(', ')})`,
          'Bevölkerung (1 Nahrung/Kolonist/Tag)',
          'Wachstum nur bei positiver Bilanz · sonst Notrationierung (50 %)',
        ]),
        chain('⚡ Energie', [
          `Kraftwerk (+${BUILDING_DEFS.POWER_PLANT.energyProduce}/Tag) · Orbitalsolarpark (+${SOLAR_ENERGY_BONUS}/Tag)`,
          'Energienetz der Kolonie',
          `Verbraucher: ${defs.filter((d) => d.energyUse > 0).map((d) => `${d.labelDe} −${d.energyUse}`).join(' · ')}`,
        ]),
        chain('🏠 Wohnen & Arbeit', [
          'Wohnhaus / Wohnzonen (Wohnraum)',
          'Bevölkerung wächst nur mit Nahrung + Gut + Wohnraum',
          'Freie Kolonisten → Personal der Gebäude (Priorität: Kraftwerk → Nahrung → Mine → Industrie → Logistik)',
        ]),
        chain('📦 Handel (Tor-Routen)', [
          'Lager (Freigabe)',
          'Logistikzentrum (Kapazität je Route: Basis 4 Erz/3 Güter/4 Nahrung, besetzt ×2)',
          'Andere Kolonie (Import) / Überschuss-Export nur oberhalb Puffer',
        ]),
      ].join('');
      root.innerHTML = `
        <div class="modal-overlay">
          <div class="modal-box" style="width:min(680px,94vw)" role="dialog" aria-modal="true" aria-label="Hilfe und Produktionsketten">
            <div class="row modal-head"><h2>❓ Produktionsketten &amp; Spielanleitung</h2><button data-close-modal>✕ Schließen</button></div>
            <p style="color:var(--muted)">Die Ketten werden live aus den Gebäudedaten gelesen — sie ändern sich mit, wenn Produktionswerte angepasst werden.</p>
            ${chainsHtml}
            <h3 style="margin-top:14px">🔬 Technologien (Vorschau)</h3>
            ${RESEARCH_DEFS.map((r) => `<div class="legend" style="grid-template-columns:1fr auto"><span><b>${r.labelDe}</b><br><small style="color:var(--muted)">${r.description}</small></span><span class="n">${r.costOre} Erz · ${r.costGoods} Güter</span></div>`).join('')}
            <h3 style="margin-top:14px">Spielmechaniken</h3>
            <div class="kv" style="grid-template-columns:auto 1fr">
              <span class="k">Gründung</span><span class="v">Erste Kolonie: Koloniezentrum (Hauptstadt, 1×/Planet), jede weitere: Außenposten — jeweils als erstes Gebäude. Einflussgebiet 3×3 gelb auf der Karte.</span>
              <span class="k">Bauen</span><span class="v">Bauleiste unten (Kategorien 1–7) → Gebäude wählen → auf der Karte platzieren (grün = gültig, rot = ungültig mit Grund in der Meldungszeile). R dreht um 90°. Bauen erst nach Fertigstellung (Bodenplatten → Grundgerüst → Rohbau), Kosten werden beim Platzieren abgezogen.</span>
              <span class="k">Zonen</span><span class="v">🏠/🏪/🏭-Zonen zeichnen — Gebäude entstehen automatisch nach Nachfrage &amp; Versorgung, steigen bis Stufe 4 auf oder werden zurückgestuft.</span>
              <span class="k">Bevölkerung</span><span class="v">Wächst max. +1/Tag bei freiem Wohnraum, ≥1 Gut und <b>positiver</b> Nahrungsbilanz — auch ein voller Speicher ersetzt die positive Bilanz nicht.</span>
              <span class="k">Nahrung</span><span class="v">1/Kolonist/Tag. Bei Vorrat &lt; Tagesverbrauch: Notrationierung (50 %, Zufriedenheit sinkt, kein sofortiger Verlust); endet ab 2 Tagesverbräuchen.</span>
              <span class="k">Energie</span><span class="v">Kraftwerk (+12) &amp; Orbitalsolarpark (+6) gegen Verbraucher der besetzten Gebäude. Fabriken stehen bei negativer Bilanz still.</span>
              <span class="k">Forschung</span><span class="v">Links „Forschung“ oder in der Kolonieverwaltung — Effekte gelten sofort für diese Kolonie.</span>
            </div>
          </div>
        </div>`;
      bindClose();
      return;
    }
    if (colony && local && this.researchOpen) {
      const rows = RESEARCH_DEFS.map((r) => {
        const done = hasResearch(colony, r.id);
        const afford = colony.ore >= r.costOre && colony.goods >= r.costGoods;
        return `<div class="legend" style="grid-template-columns:1fr auto"><span><b>${r.labelDe}</b><br><small style="color:var(--muted)">${r.description}</small></span><span class="n">${done ? '✓ erforscht' : `<button data-research="${r.id}" ${afford ? '' : 'disabled'}>Erforschen · ${r.costOre} Erz/${r.costGoods} Güter</button>`}</span></div>`;
      }).join('');
      root.innerHTML = `
        <div class="modal-overlay">
          <div class="modal-box" role="dialog" aria-modal="true" aria-label="Forschung">
            <div class="row modal-head"><h2>🔬 Forschung</h2><button data-close-modal>✕ Schließen</button></div>
            <p style="color:var(--muted)">Technologien gelten für diese Kolonie und werden aus Erz/Gütern bezahlt.</p>
            ${rows}
          </div>
        </div>`;
      root.querySelectorAll<HTMLButtonElement>('[data-research]').forEach((btn) =>
        btn.addEventListener('click', () => {
          const def = RESEARCH_DEFS.find((r) => r.id === btn.dataset.research);
          if (!def || hasResearch(colony, def.id) || colony.ore < def.costOre || colony.goods < def.costGoods) return;
          colony.ore -= def.costOre;
          colony.goods -= def.costGoods;
          (colony.research ??= []).push(def.id);
          this.colonyMsg = `Technologie erforscht: ${def.labelDe}.`;
          this.refresh();
        }));
      bindClose();
      return;
    }
    if (colony && local && this.managementOpen) {
      const c = colony;
      const activeIdx = this.state.activeColonyIndex ?? 0;
      const tradeNow = this.tradePreview(activeIdx);
      const fs = foodSupplyInfo(c, local, tradeNow.food);
      const bal = dailyBalance(c, local, tradeNow.ore, tradeNow.goods, tradeNow.food, this.currentPlanetKind());
      const e = energyBalance(c);
      const staff = staffingSummary(c);
      const foundingReq = this.activeFoundingRequired();
      const planetFood = PLANET_FOOD_BUILDING[this.currentPlanetKind()];
      const manualTypes: BuildingType[] = [
        'COLONY_CENTER', 'OUTPOST', 'MINE', 'POWER_PLANT', 'STORAGE', 'HYDROPONICS',
        ...(planetFood ? [planetFood] : []), ...NEW_PRODUCTION_TYPES, 'LOGISTICS_HUB',
      ];
      const buildTile = (type: BuildingType): string => {
        const def = BUILDING_DEFS[type];
        const reasons: string[] = [];
        if (foundingReq && type !== foundingReq) reasons.push(`erst ${BUILDING_DEFS[foundingReq].labelDe}`);
        if (type === 'COLONY_CENTER' && planetHasColonyCenter(this.state.colonies)) reasons.push('Hauptstadt existiert bereits');
        if (type === 'OUTPOST' && !planetHasColonyCenter(this.state.colonies)) reasons.push('braucht Hauptstadt');
        if (c.ore < def.costOre) reasons.push('zu wenig Erz');
        if (c.goods < def.costGoods) reasons.push('zu wenig Güter');
        const spot = reasons.length === 0 ? findFreeBuildSpot(c, local, type, 0) : null;
        if (reasons.length === 0 && !spot) reasons.push('kein freier Bauplatz');
        const dims = footprintDimsFor(type, 0);
        const cellPx = Math.max(8, Math.min(20, Math.floor(72 / Math.max(dims.w, dims.h))));
        const stats: string[] = [
          `⬡ ${def.costOre} · ⚙ ${def.costGoods}`,
          def.energyProduce ? `⚡ +${def.energyProduce}/Tag` : def.energyUse ? `⚡ −${def.energyUse}/Tag` : '⚡ 0',
          def.populationUse ? `👥 ${def.populationUse} Arbeiter` : '👥 passiv',
        ];
        if (def.foodProduce) stats.push(`🌿 +${def.foodProduce}/Tag`);
        if (def.goodsProduce) stats.push(`⚙ +${def.goodsProduce}/Tag (−${def.oreInput ?? 3} ⬡)`);
        if (def.housing) stats.push(`🏠 +${def.housing} Wohnraum`);
        if (def.storageBonus) stats.push(`📦 +${def.storageBonus} Lager`);
        if (def.productionType) stats.push(`🔧 ${productionRecipeSummary(def.productionType)}`);
        if (type === 'MINE') stats.push('⬡ 3–5/Tag nach Reichtum');
      const techFor: Record<BuildingType, string[]> = {
        HYDROPONICS: ['optimized_hydroponics'], GEO_HYDRO: ['optimized_hydroponics'],
        FARM: ['optimized_crops'], ALGAE_FARM: ['industrial_algae'],
        CLIMATE_GREENHOUSE: ['efficient_climate'], THERMAL_GREENHOUSE: ['efficient_climate'],
      } as Record<BuildingType, string[]>;
      for (const rid of techFor[type] ?? []) {
        const rd = RESEARCH_DEFS.find((r) => r.id === rid);
        if (rd) stats.push(`🔬 ${rd.labelDe}${hasResearch(colony, rid) ? ' ✓' : ''}`);
      }
      if (def.foodProduce) {
        const rd = RESEARCH_DEFS.find((r) => r.id === 'automated_food');
        if (rd) stats.push(`🔬 Automatisierung: −1 Arbeiter${hasResearch(colony, 'automated_food') ? ' ✓' : ''}`);
      }
        stats.push(`⏱ ${def.buildDays} Tage · ${def.footprintW}×${def.footprintH}`);
        return `<div class="build-tile ${reasons.length ? 'disabled' : ''}" data-build-tile="${type}">
          <canvas class="build-thumb" data-thumb="${type}" width="${dims.w * cellPx + 8}" height="${dims.h * cellPx + 8}"></canvas>
          <div class="bt-name">${def.labelDe}</div>
          <div class="bt-stats">${stats.join('<br>')}</div>
          <button data-build-order="${type}" ${reasons.length ? 'disabled' : ''}>Bauen</button>
          ${reasons.length ? `<div class="bt-reason">${reasons.join(', ')}</div>` : ''}
        </div>`;
      };
      const constructionRows = c.buildings.filter((b) => isUnderConstruction(b)).map((b) => {
        const st = buildingStatus(c, local, b, this.currentPlanetKind());
        return `<div class="legend" style="grid-template-columns:1fr auto"><span><b>${st.def.labelDe}</b> (${b.x}, ${b.y}) — ${st.constructionStageLabel}, noch ${st.buildDaysRemaining}/${st.buildDaysTotal} Tag(e)</span><span class="n"><button data-cancel-build="${b.id}">Abbrechen (voll erstattet)</button></span></div>`;
      }).join('');
      const buildingRows = c.buildings.map((b) => {
        const st = buildingStatus(c, local, b, this.currentPlanetKind());
        return `<div class="legend" style="grid-template-columns:1fr auto"><span><b>${st.def.labelDe}</b> (${b.x}, ${b.y})${b.zone ? ` · ${ZONE_LABELS_DE[b.zone]} Stufe ${b.zoneLevel ?? 1}` : ''}${st.underConstruction ? ` · im Bau (${st.constructionStageLabel})` : st.reasons.length ? ` · ⚠ ${st.reasons[0]}` : ' · ✓'}</span><span class="n"><button data-building-info="${b.id}">Status</button></span></div>`;
      }).join('');
      const zoneCounts = ZONE_TYPES.map((zt) => zoneList(c).filter((z) => z.type === zt).length);
      const resbar = (label: string, val: number, cap: number, color: string): string => {
        const pct = cap > 0 ? Math.min(100, Math.max(0, (val / cap) * 100)) : 0;
        return `<div class="resbar-row"><span>${label}</span><div class="resbar"><div style="width:${pct.toFixed(1)}%;background:${color}"></div></div><span class="resbar-val">${Math.floor(val)} / ${cap}</span></div>`;
      };
      const producedHere = new Set<ResourceId>();
      for (const b of c.buildings) {
        if (!(b.type in PRODUCTION_DEFS)) continue;
        for (const r of Object.keys(PRODUCTION_DEFS[b.type as ProductionType].output)) producedHere.add(r as ResourceId);
      }
      const newResourceRows = (Object.keys(RESOURCE_LABELS_DE) as ResourceId[])
        .filter((r) => r !== 'ore' && r !== 'goods')
        .filter((r) => stockOf(c, r) > 0 || producedHere.has(r))
        .map((r) => resbar(RESOURCE_LABELS_DE[r], stockOf(c, r), storageCapacity(c), RESOURCE_COLORS[r]))
        .join('');
      const shipmentsNow = this.state.shipments ?? [];
      const myTile = local.parentTileIndex;
      const colonyAtTile = (tile: number): string => {
        const idx = this.state.colonies.findIndex((r) => r.local.parentTileIndex === tile);
        if (idx < 0) return `Tile ${tile}`;
        const rec = this.state.colonies[idx];
        return `${escapeHtml(colonyDisplayName(rec.colony, idx))} (${rec.local.parentTileX}, ${rec.local.parentTileY})`;
      };
      const fmtShipAmount = (n: number): string => String(Math.round(n * 10) / 10);
      const shipmentRow = (sh: typeof shipmentsNow[number], dir: 'in' | 'out'): string => {
        const other = dir === 'in'
          ? `von ${colonyAtTile(sh.fromTile)}`
          : `nach ${colonyAtTile(sh.toTile)}`;
        return `<div class="legend" style="grid-template-columns:1fr auto"><span>${TRADE_RESOURCE_LABELS_DE[sh.resource]}: ${fmtShipAmount(sh.amount)} · ${other}</span><span class="n">noch ${sh.daysRemaining} Tag(e)</span></div>`;
      };
      const incomingShipments = shipmentsNow.filter((sh) => sh.toTile === myTile);
      const outgoingShipments = shipmentsNow.filter((sh) => sh.fromTile === myTile);
      const shipmentsHtml = `
        <h3>Sendungen (${incomingShipments.length} eingehend · ${outgoingShipments.length} ausgehend)</h3>
        ${incomingShipments.length ? `<div><b>Eingehend</b>${incomingShipments.map((sh) => shipmentRow(sh, 'in')).join('')}</div>` : ''}
        ${outgoingShipments.length ? `<div><b>Ausgehend</b>${outgoingShipments.map((sh) => shipmentRow(sh, 'out')).join('')}</div>` : ''}
        ${!incomingShipments.length && !outgoingShipments.length ? '<p class="modal-ok">Keine Sendungen unterwegs.</p>' : ''}`;
      const speedBtn = (lvl: number, label: string) =>
        `<button data-mgmt-speed="${lvl}" class="${this.speedLevel === lvl ? 'active' : ''}">${label}</button>`;
      root.innerHTML = `
        <div class="modal-overlay">
          <div class="modal-box" style="width:min(680px,94vw)" role="dialog" aria-modal="true" aria-label="Kolonieverwaltung">
            <div class="row modal-head">
              <h2>🏛 Kolonieverwaltung <span class="modal-sub">${escapeHtml(colonyDisplayName(c, this.state.activeColonyIndex ?? 0))} · Tile (${local.parentTileX}, ${local.parentTileY}) · Tag ${c.tick}</span></h2>
              <button data-close-management>✕ Schließen</button>
            </div>
            <div class="row" style="align-items:center;margin:4px 0 8px">
              <label for="mgmt-colony-name">Koloniename:</label>
              <input id="mgmt-colony-name" type="text" maxlength="40" style="flex:1;background:var(--panel2);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:6px 8px" value="${escapeHtml(c.name ?? '')}" placeholder="${escapeHtml(colonyDisplayName(c, this.state.activeColonyIndex ?? 0))}">
              <button data-save-colony-name>Speichern</button>
            </div>
            <div class="row speedrow">
              ${speedBtn(0, '⏸ Pause')}${speedBtn(1, '×1')}${speedBtn(2, '×2')}${speedBtn(3, '×3')}
              <button data-mgmt-tick class="primary">▶ Nächster Tag</button>
              <button data-open-notifications>⚠️ Meldungen (${this.notificationsNow().length})</button>
              <button data-goto-buildplace>🏗 Bauplatzansicht (lokale Karte)</button>
            </div>
            <h3>Ressourcen</h3>
            ${resbar('⬡ Erz', c.ore, storageCapacity(c), '#f59e0b')}
            ${resbar('⚙ Güter', c.goods, storageCapacity(c), '#38bdf8')}
            ${resbar('🌿 Nahrung', fs.stock, fs.capacity, '#4ade80')}
            ${newResourceRows}
            <canvas id="mgmt-balance-chart" width="640" height="118" style="width:100%;margin-top:6px"></canvas>
            <p><small>Tagesbilanz heute (Produktion − Verbrauch ± Handel), Balken ab der Nulllinie: grün/farbig = Überschuss, rot = Defizit.</small></p>
            ${shipmentsHtml}
            <h3>Übersicht</h3>
            <div class="kv">
              <span class="k">Bevölkerung</span><span class="v">${c.population} / ${housingCapacity(c)} Wohnraum · ${staff.free} frei · ${staff.assigned}/${staff.required} Personal</span>
              <span class="k">Zufriedenheit</span><span class="v">${fs.satisfaction} %${fs.rationing ? ' (Notrationierung!)' : ''}</span>
                  <span class="k">Energie</span><span class="v">${e.used} verbraucht / ${e.produced} erzeugt (Netto ${e.net >= 0 ? '+' : ''}${e.net})</span>
              <span class="k">Tagesbilanz</span><span class="v">Erz ${bal.ore >= 0 ? '+' : ''}${Math.round(bal.ore * 10) / 10} · Güter ${bal.goods >= 0 ? '+' : ''}${Math.round(bal.goods * 10) / 10} · Nahrung ${bal.food >= 0 ? '+' : ''}${Math.round(bal.food * 10) / 10} · Energie ${bal.energy >= 0 ? '+' : ''}${bal.energy}</span>
              ${(() => {
                const ts = this.planetTimeState();
                return ts ? `<span class="k">Zeit</span><span class="v">Tag ${clockWholeDay(this.currentSimDays())} · ${formatLocalHour(ts.localHour)} (${ts.isDay ? 'Tag' : 'Nacht'}) · ${ts.seasonLabel} · Jahr ${ts.year + 1} · Licht ×${ts.seasonalFactor.toFixed(2)}</span>` : '';
              })()}
            </div>
            <h3>Bevölkerung &amp; Nahrungsversorgung</h3>
            <div class="kv">
              <span class="k">Nahrungsvorrat</span><span class="v">${Math.floor(fs.stock)} / ${fs.capacity} · Reichweite ${fs.rangeDays === null ? '∞' : `${fs.rangeDays} Tage`}</span>
              <span class="k">Produktion</span><span class="v">+${Math.round(fs.production * 10) / 10}/Tag${fs.tradeDelta ? ` · Handel ${fs.tradeDelta > 0 ? '+' : ''}${fs.tradeDelta}` : ''}</span>
              <span class="k">Verbrauch</span><span class="v">${Math.round(fs.consumptionEffective * 10) / 10}/Tag${fs.rationing ? ` (Notrationierung, normal ${fs.consumptionNormal})` : ''}</span>
              <span class="k">Bilanz</span><span class="v" style="color:${fs.balance > 0 ? 'var(--ok)' : fs.balance < 0 ? 'var(--err)' : 'var(--accent)'}">${fs.balance > 0 ? '+' : ''}${Math.round(fs.balance * 10) / 10}/Tag — Wachstum ${fs.balance > 0 && !fs.rationing ? 'möglich ✓' : 'gestoppt'}</span>
            </div>
            <h3>Baumenü (manuelle Spezialgebäude)</h3>
            <div class="build-grid">${manualTypes.map(buildTile).join('')}</div>
            <p><small>🏠 Wohnhäuser und 🏭 Fabriken entstehen automatisch über Zonen (unten ausweisen). Mine/Kraftwerk/Hydroponik/Lager/Logistik werden hier direkt gebaut — der Bauplatz wird automatisch gesucht, die Bauphasen laufen wie gewohnt.</small></p>
            <h3>Laufende Bauaufträge</h3>
            ${constructionRows || '<p class="modal-ok">Keine Baustellen.</p>'}
            <h3>Gebäude (${c.buildings.length})</h3>
            ${buildingRows || '<p>Noch keine Gebäude — erst das Gründungsgebäude (Koloniezentrum/Außenposten) bauen.</p>'}
            <h3>Zonen (${zoneCounts[0]} Wohnen · ${zoneCounts[1]} Gewerbe · ${zoneCounts[2]} Industrie)</h3>
            <div class="row">
              <button data-zone-auto="RESIDENTIAL">🏠 Wohnzone am Zentrum (+6×6)</button>
              <button data-zone-auto="COMMERCIAL">🏪 Gewerbezone am Zentrum</button>
              <button data-zone-auto="INDUSTRIAL">🏭 Industriezone am Zentrum</button>
            </div>
            <div class="row">
              <button data-zone-clear-type="RESIDENTIAL">Wohnzone aufheben</button>
              <button data-zone-clear-type="COMMERCIAL">Gewerbezone aufheben</button>
              <button data-zone-clear-type="INDUSTRIAL">Industriezone aufheben</button>
            </div>
            <p><small>Zonen werden um das Gründungsgebäude ausgewiesen und automatisch bebaut (Nachfrage/Straßen beachten). Zum freien Zeichnen die lokale Karte über das Gebäudefenster nicht nötig — im Experiment ersetzt die Verwaltung die lokale Bauansicht.</small></p>
          </div>
        </div>`;
      root.querySelector<HTMLDivElement>('.modal-overlay')?.addEventListener('click', (ev) => {
        if (ev.target === ev.currentTarget) this.closeManagement();
      });
      root.querySelector<HTMLButtonElement>('[data-close-management]')?.addEventListener('click', () => this.closeManagement());
      root.querySelectorAll<HTMLButtonElement>('[data-mgmt-speed]').forEach((btn) =>
        btn.addEventListener('click', () => { this.setSpeed(Number(btn.dataset.mgmtSpeed)); this.renderModal(); }));
      root.querySelector<HTMLButtonElement>('[data-mgmt-tick]')?.addEventListener('click', () => this.doTick());
      root.querySelector<HTMLButtonElement>('[data-goto-buildplace]')?.addEventListener('click', () => this.openBuildPlace());
      const saveColonyName = () => {
        const inp = document.getElementById('mgmt-colony-name') as HTMLInputElement | null;
        if (!inp) return;
        const applied = setColonyName(c, inp.value);
        this.colonyMsg = applied ? `Kolonie umbenannt in „${applied}“.` : 'Koloniename zurückgesetzt (Standardname).';
        this.refresh();
      };
      root.querySelector<HTMLButtonElement>('[data-save-colony-name]')?.addEventListener('click', saveColonyName);
      document.getElementById('mgmt-colony-name')?.addEventListener('keydown', (ev) => {
        if ((ev as KeyboardEvent).key === 'Enter') saveColonyName();
      });
      root.querySelector<HTMLButtonElement>('[data-open-notifications]')?.addEventListener('click', () => {
        this.notificationsOpen = true;
        this.renderModal();
      });
      root.querySelectorAll<HTMLButtonElement>('[data-build-order]').forEach((btn) =>
        btn.addEventListener('click', () => this.buildFromManagement(btn.dataset.buildOrder as BuildingType)));
      root.querySelectorAll<HTMLButtonElement>('[data-cancel-build]').forEach((btn) =>
        btn.addEventListener('click', () => {
          const b = c.buildings.find((x) => x.id === Number(btn.dataset.cancelBuild));
          if (b) {
            const def = BUILDING_DEFS[b.type];
            c.ore += def.costOre; c.goods += def.costGoods;
            removeBuilding(c, b.id);
            this.colonyMsg = `${def.labelDe} abgebrochen (Kosten erstattet).`;
          }
          this.refresh();
        }));
      root.querySelectorAll<HTMLButtonElement>('[data-building-info]').forEach((btn) =>
        btn.addEventListener('click', () => this.openBuildingInfo(Number(btn.dataset.buildingInfo))));
      root.querySelectorAll<HTMLButtonElement>('[data-zone-auto]').forEach((btn) =>
        btn.addEventListener('click', () => this.designateZoneAroundCenter(btn.dataset.zoneAuto as ZoneType)));
      root.querySelectorAll<HTMLButtonElement>('[data-zone-clear-type]').forEach((btn) =>
        btn.addEventListener('click', () => {
          const zt = btn.dataset.zoneClearType as ZoneType;
          let n = 0;
          for (const z of [...zoneList(c)]) {
            if (z.type === zt && setZone(c, local, z.x, z.y, null).ok) n++;
          }
          this.colonyMsg = `${ZONE_LABELS_DE[zt]} aufgehoben (${n} Kacheln).`;
          this.refresh();
        }));
      // Kachel-Vorschaubilder mit der echten Gebäudegrafik zeichnen.
      root.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]').forEach((cv) => {
        const type = cv.dataset.thumb as BuildingType;
        const dims = footprintDimsFor(type, 0);
        const cellPx = Math.max(8, Math.min(20, Math.floor(72 / Math.max(dims.w, dims.h))));
        const g = cv.getContext('2d');
        if (g) drawBuildingArt(g, { id: 42, type, x: 1, y: 1 }, 4, 4, cellPx);
      });
      // Tagesbilanz-Diagramm.
      const chartCv = document.getElementById('mgmt-balance-chart') as HTMLCanvasElement | null;
      if (chartCv) this.drawBalanceChart(chartCv, bal);
      // Mouseover-Erklärung zu den Bau-Kacheln.
      const tip = document.getElementById('hover-tip');
      if (tip) {
        root.querySelectorAll<HTMLElement>('[data-build-tile]').forEach((tile) => {
          const type = tile.dataset.buildTile as BuildingType;
          const def = BUILDING_DEFS[type];
          const moveTip = (ev: MouseEvent) => {
            const x = Math.min(window.innerWidth - 336, ev.clientX + 14);
            const y = Math.min(window.innerHeight - 190, ev.clientY + 14);
            tip.style.left = `${Math.max(6, x)}px`;
            tip.style.top = `${Math.max(6, y)}px`;
          };
          tile.addEventListener('mouseenter', (ev) => {
            const req: string[] = [];
            if (def.requiredPlanetKind) req.push(`Nur auf Planetentyp: ${def.requiredPlanetKind}`);
            if (type === 'MINE') req.push('Ankerfeld mit Erzreichtum ≥ 40');
            if (!(['POWER_PLANT', 'STORAGE', 'LOGISTICS_HUB', 'COLONY_CENTER', 'OUTPOST'] as BuildingType[]).includes(type)) req.push('Straßenverbindung nötig');
            tip.textContent = `${def.labelDe}\n${def.description}\n—\nKosten: ${def.costOre} Erz · ${def.costGoods} Güter · Bauzeit ${def.buildDays} Tage\nEnergie: ${def.energyProduce ? `+${def.energyProduce}` : `−${def.energyUse}`} · Personal: ${def.populationUse ? `${def.populationUse} Arbeiter` : 'passiv'}${req.length ? `\nVoraussetzung: ${req.join(', ')}` : ''}`;
            tip.classList.remove('hidden');
            moveTip(ev);
          });
          tile.addEventListener('mousemove', moveTip);
          tile.addEventListener('mouseleave', () => tip.classList.add('hidden'));
        });
      }
      return;
    }
    root.innerHTML = '';
  }

  // ---------- Speichern / Laden ----------

  private saveGame(): void {
    const json = serializeGame(this.state);
    try { localStorage.setItem(SAVE_KEY, json); } catch { /* ignore quota */ }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `starcolony-${this.state.systemSeed}.json`;
    a.click();
    URL.revokeObjectURL(url);
    this.setStatus('Spielstand gespeichert (Download + Browser-Speicher).');
  }

  private loadGame(): void {
    const saved = localStorage.getItem(SAVE_KEY);
    if (saved) {
      try {
        this.applyLoaded(deserializeGame(saved));
        this.setStatus('Spielstand aus Browser-Speicher geladen.');
        return;
      } catch (err) {
        this.setStatus(`Laden fehlgeschlagen: ${err instanceof Error ? err.message : err}`);
        return;
      }
    }
    el<HTMLInputElement>('file-load').click();
  }

  private loadFromFile(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    file.text().then((text) => {
      try {
        this.applyLoaded(deserializeGame(text));
        this.setStatus(`Spielstand „${file.name}" geladen.`);
      } catch (err) {
        this.setStatus(`Laden fehlgeschlagen: ${err instanceof Error ? err.message : err}`);
      }
    }).catch(() => this.setStatus('Datei konnte nicht gelesen werden.'));
    input.value = '';
  }

  private applyLoaded(state: GameState): void {
    this.state = state;
    this.ensureGalaxyState();
    this.world = state.world ? deserializeWorld(state.world) : null;
    this.selectedPlanetId = state.selectedPlanetId;
    this.selectedTile = state.landingTileIndex ?? null;
    this.galaxySelectedId = this.state.galaxy?.currentSystemId ?? 0;
    this.galaxyHoverId = null;
    this.selectedOrbitalId = null;
    this.selectedColonyOrbitIndex = null;
    this.hoverPlanetId = null;
    this.hoverCell = null;
    this.system3d?.clearFocus();
    this.view = state.world ? 'world' : 'system';
    this.managementOpen = false;
    this.stopAutoplay();
    this.refresh();
  }

  private ensureGalaxyState(): void {
    const g = ensureGalaxy(this.state);
    if (this.galaxySelectedId === null || !galaxyNode(g, this.galaxySelectedId)) {
      this.galaxySelectedId = g.currentSystemId;
    }
  }

  // ---------- Aktionen ----------

  private async enterSelectedPlanet(): Promise<void> {
    if (this.selectedPlanetId === null) return;
    const planet = this.state.system.planets.find((p) => p.id === this.selectedPlanetId);
    if (!planet || !planet.landable) return;
    this.setStatus(`Weltgenerierung für ${planet.name} läuft (DF-Phasen) …`);
    await new Promise((r) => setTimeout(r, 30));
    let genOptions: GenerateOptions | undefined;
    if (this.pendingHeightMap) {
      try {
        const params = planetToWorldParams(planet);
        const hm = this.pendingHeightMap;
        const data = prepareHeightMap(hm.rgba, hm.width, hm.height, params.dimX, params.dimY);
        genOptions = { heightMap: { data, strength: this.heightMapStrength } };
      } catch (err) {
        this.setStatus(`Höhenkarte ungültig: ${err instanceof Error ? err.message : err}`);
        return;
      }
    }
    try {
      this.world = enterPlanet(this.state, planet.id, genOptions);
      this.selectedTile = this.state.landingTileIndex ?? null;
      this.view = 'orbit'; // Hierarchie: System -> Orbit -> Planetenoberfläche
      const w = this.world;
      this.setStatus(
        `Welt „${planet.name}" generiert: ${w.fields.width}×${w.fields.height}, `
        + `${w.attempts} Versuch(e), ${w.rejectionLog.length} Rejection(s).`,
      );
    } catch (err) {
      if (err instanceof WorldGenerationError) {
        this.setStatus(`Weltgenerierung abgelehnt: ${err.reason} (nach ${err.log.length} Versuchen)`);
      } else {
        this.setStatus(`Fehler: ${err instanceof Error ? err.message : err}`);
      }
      return;
    }
    this.refresh();
  }

  private landSelected(): void {
    if (this.selectedTile === null) return;
    const existed = this.state.colonies.some((c) => c.tileIndex === this.selectedTile);
    landAt(this.state, this.selectedTile);
    // Neue Verwaltung: auf der Planetenoberfläche bleiben, Kolonieverwaltung öffnen.
    const founding = this.state.colony
      ? foundingRequiredFor(this.state.colony, planetHasColonyCenter(this.state.colonies))
      : null;
    if (founding) this.tool = founding;
    this.managementOpen = true;
    this.selectedBuildingId = null;
    this.notificationsOpen = false;
    this.setStatus(existed
      ? `Kolonie an Tile ${this.selectedTile} geöffnet (bestehende Kolonie, keine Neugründung).`
      : founding === 'COLONY_CENTER'
        ? 'Landung erfolgt. Kolonie gegründet (Einflussgebiet 3×3 gelb markiert) — baue in der Kolonieverwaltung zuerst das Koloniezentrum (Hauptstadt). Bestehende Kolonien bleiben erhalten.'
        : founding === 'OUTPOST'
          ? 'Landung erfolgt. Kolonie gegründet (Einflussgebiet 3×3 gelb markiert) — baue in der Kolonieverwaltung zuerst einen Außenposten. Bestehende Kolonien bleiben erhalten.'
          : 'Landung erfolgt. Kolonie gegründet. Bestehende Kolonien bleiben erhalten.');
    this.refresh();
  }

  /** Alle Kolonien (aktive zuerst für Berichte) — Tick läuft über ALLE. */
  private allColonies() {
    return this.state.colonies;
  }

  /** „Nächster Tag“: globale Uhr auf die nächste Tagesgrenze stellen und einmal ticken. */
  private doTick(): void {
    const next = advanceToNextDay(this.state.simTime ?? newSimulationTime(0));
    this.state.simTime = next.time;
    this.checkGalaxyArrival();
    this.runDayTick(next.day);
    this.updateResourceBar();
    this.updateClockDisplay();
    this.draw();
  }

  /**
   * Ein fester Uhrschritt (alle 50 ms): verlängert die globale Zeit um
   * `speedLevel × 0.05` Tage und tickt den Tages-Scheduler bei jeder
   * überschrittenen Tagesgrenze — unabhängig von der aktiven Ansicht.
   */
  private onClockStep(): void {
    if (this.speedLevel <= 0) return;
    const cur = this.state.simTime ?? newSimulationTime(0);
    const res = advanceClock(cur, this.speedLevel, 1);
    this.state.simTime = res.time;
    const arrived = this.checkGalaxyArrival();
    for (const day of res.dayBoundaries) this.runDayTick(day);
    if (!res.dayBoundaries.length && !arrived) this.updateClockDisplay();
    if (this.view === 'galaxy') this.updateGalaxyTravelReadout();
  }

  /** Tages-Scheduler: Transporte, Kolonien, Zonen und Orbit-Nachschub für alle Kolonien. */
  private runDayTick(day: number): void {
    // Gespeicherte (nicht aktive) Systeme laufen mit der globalen Uhr weiter
    // (Handel, Kolonien, Zonen, Orbit) — auch wenn das aktive System keine
    // Kolonien hat.
    const stored = tickStoredSystemsDay(this.state);
    const records = this.allColonies();
    if (!records.length) {
      this.updateClockDisplay();
      this.renderPanel();
      this.draw();
      return;
    }
    // 1) Transporte: Ankünfte → neue Sendungen (vor dem Tick).
    const trade = runTradeDay(
      records.map((r) => ({ local: r.local, colony: r.colony })),
      this.state.shipments ?? [],
    );
    this.state.shipments = trade.shipments;
    // 2) Jede Kolonie tickt einzeln (lokale Regeln: Förderung/Produktion/Wachstum).
    let minedTotal = 0, producedTotal = 0, connectedTotal = 0;
    for (const rec of records) {
      const tile = rec.local.parentTileIndex;
      const rep = tickColony(rec.colony, rec.local, {
        foodTradeDelta: trade.foodTradeDelta.get(tile) ?? 0,
        planetKind: this.currentPlanetKind(),
      });
      minedTotal += rep.minedOre;
      producedTotal += rep.producedGoods;
      connectedTotal += rep.connectedBuildings;
    }
    // Zonenentwicklung (automatische Bebauung/Auf-/Abstieg) nach dem Tick.
    let zoneTxt = '';
    for (const rec of records) {
      const dev = developZones(rec.colony, rec.local, { planetKind: this.currentPlanetKind() });
      const parts: string[] = [];
      if (dev.placed.length) parts.push(`${dev.placed.length} neu bebaut`);
      if (dev.upgraded.length) parts.push(`${dev.upgraded.length} aufgestiegen`);
      if (dev.downgraded.length) parts.push(`${dev.downgraded.length} zurückgestuft`);
      if (dev.abandoned.length) parts.push(`${dev.abandoned.length} aufgegeben`);
      if (parts.length) zoneTxt += ` Zonen: ${parts.join(', ')}.`;
    }
    // Orbit-Nachschub: jede Orbitalstation liefert +1 Gut/Tag an die Hauptstadt.
    const stationCount = structuresForPlanet(this.state, this.state.selectedPlanetId ?? 0)
      .filter((s) => s.type === 'ORBITAL_STATION').length;
    if (stationCount > 0) {
      const capColony = capitalColonyOf(this.state);
      if (capColony) capColony.goods = Math.min(storageCapacity(capColony), capColony.goods + stationCount * STATION_GOODS_PER_DAY);
    }
    const active = activeColony(this.state);
    const activeTile = active?.local.parentTileIndex ?? -1;
    const colonyShortName = (tile: number): string => {
      const idx = records.findIndex((r) => r.local.parentTileIndex === tile);
      return idx >= 0 ? `K${idx + 1}` : `Tile ${tile}`;
    };
    const flowTxt = trade.dispatches.length
      ? ` Versand: ${trade.dispatches.map((d) => `${colonyShortName(d.fromTile)}→${colonyShortName(d.toTile)} (${Math.round(d.amount * 10) / 10} ${TRADE_RESOURCE_LABELS_DE[d.resource]})`).join(', ')}.`
      : '';
    const activeTradeOre = trade.perColonyOre.get(activeTile) ?? 0;
    const activeTradeGoods = trade.perColonyGoods.get(activeTile) ?? 0;
    const storedTxt = stored.systems > 0 ? ` Weitere Systeme: ${stored.systems} mit ${stored.colonies} Kolonie(n) getickt.` : '';
    this.colonyMsg = `Tag ${day}: ${records.length} Kolonie(n) — gesamt +${minedTotal} Erz, +${producedTotal} Güter${activeTradeOre !== 0 || activeTradeGoods !== 0 ? ` (diese: ${activeTradeOre >= 0 ? '+' : ''}${activeTradeOre} Erz, ${activeTradeGoods >= 0 ? '+' : ''}${activeTradeGoods} Güter Handel)` : ''}; ${connectedTotal} Gebäude verbunden.${flowTxt}${storedTxt}`;
    this.updateResourceBar();
    this.updateClockDisplay();
    this.renderPanel();
    this.renderModal();
  }

  /** Aktive Kolonie wechseln (Zeiger + Legacy-Sync + Netz auffrischen). */
  /** Kolonie aktiv setzen (ohne Ansicht zu wechseln). */
  private activateColony(index: number): void {
    this.state.activeColonyIndex = index;
    syncLegacyFields(this.state);
    const seed = this.world?.seeds.world ?? 0;
    refreshPlanetNetwork(
      this.state.colonies.map((c) => ({ local: c.local, colony: c.colony })), seed,
    );
    this.selectedTile = this.state.landingTileIndex ?? null;
  }

  /** Standardweg über die Oberfläche: Kolonieverwaltung öffnen (Ansicht bleibt). */
  private selectColony(index: number): void {
    if (index < 0 || index >= this.state.colonies.length) return;
    this.activateColony(index);
    const fr = foundingRequiredFor(this.state.colonies[index].colony, planetHasColonyCenter(this.state.colonies));
    if (fr) this.tool = fr;
    this.managementOpen = true;
    this.selectedBuildingId = null;
    this.notificationsOpen = false;
    this.refresh();
  }

  /** Alternative: Bauplatzansicht (lokale Karte wie in der Ursprungsversion) öffnen. */
  private openBuildPlace(index?: number): void {
    const idx = index ?? (this.state.activeColonyIndex ?? 0);
    if (idx < 0 || idx >= this.state.colonies.length) return;
    this.activateColony(idx);
    const fr = foundingRequiredFor(this.state.colonies[idx].colony, planetHasColonyCenter(this.state.colonies));
    if (fr) this.tool = fr;
    this.managementOpen = false;
    this.selectedBuildingId = null;
    this.notificationsOpen = false;
    this.view = 'colony';
    this.colonyView.resetCamera();
    this.refresh();
  }

  /** Spielgeschwindigkeit: 0 Pause, 1..3 = ×1/×2/×3 Tage pro Sekunde (Takt 50 ms). */
  private speedLevel = 0;

  private setSpeed(level: number): void {
    this.speedLevel = Math.min(3, Math.max(0, Math.round(level)));
    if (this.autoTimer !== null) { clearInterval(this.autoTimer); this.autoTimer = null; }
    this.autoplay = this.speedLevel > 0;
    if (this.speedLevel > 0) {
      this.autoTimer = window.setInterval(() => this.onClockStep(), CLOCK_STEP_MS);
    }
    this.updateClockDisplay();
    this.renderPanel();
    this.updateNav();
  }

  private toggleAutoplay(): void {
    this.setSpeed(this.speedLevel > 0 ? 0 : 1);
  }

  private stopAutoplay(): void {
    this.speedLevel = 0;
    this.autoplay = false;
    if (this.autoTimer !== null) { clearInterval(this.autoTimer); this.autoTimer = null; }
  }

  // ---------- Zeichnen / Panels ----------

  /** Kolonien des Spielstands für Routen/Gate-Status (frisch aus State abgeleitet). */
  private planetColonies(): PlanetColony[] {
    if (!this.state.colonies.length) return [];
    const seed = this.world?.seeds.world ?? 0;
    return refreshPlanetNetwork(
      this.state.colonies.map((c) => ({ local: c.local, colony: c.colony })), seed,
    );
  }

  private refresh(): void {
    this.updateNav();
    this.updateResourceBar();
    this.updateClockDisplay();
    this.draw();
    this.renderPanel();
    this.renderModal();
    this.syncBuildBar();
    el<HTMLSpanElement>('seed-text').textContent = `System-Seed: ${this.state.systemSeed}`;
  }

  private draw(): void {
    if (this.view !== 'galaxy' && this.galaxy3dVisible) {
      this.galaxy3d?.setVisible(false);
      this.galaxy3dVisible = false;
      const gc = document.getElementById('game-canvas');
      if (gc) gc.style.display = '';
    }
    if (this.view !== 'orbit' && this.orbit3dVisible) {
      this.orbit3d?.setVisible(false);
      const gc = document.getElementById('game-canvas');
      if (gc) gc.style.display = '';
      this.orbit3dVisible = false;
    }
    if (this.view !== 'system' && this.system3dVisible) {
      this.system3d?.setVisible(false);
      const gc = document.getElementById('game-canvas');
      if (gc) gc.style.display = '';
      this.system3dVisible = false;
      this.system3d?.cancelFocus();
      this.system3dFlyPlanetId = null;
    }
    if (this.view === 'galaxy') {
      this.drawGalaxy();
    } else if (this.view === 'system') {
      this.drawSystem();
    } else if (this.view === 'orbit') {
      this.drawOrbit();
    } else if (this.view === 'world') {
      if (this.world) {
        this.worldView.draw(this.ctx, this.world, {
          selectedTile: this.selectedTile, hoverTile: this.hoverTile, showSuitability: this.showSuitability,
          showInfluence: this.showInfluence, showColonies: this.showColonies, showRoutes: this.showRoutes,
          showRegions: this.showRegions,
          showPois: this.showPois,
          hydrologyOverlay: this.hydrologyOverlay,
          colonyTile: this.state.colony ? (this.state.landingTileIndex ?? null) : null,
          planetColonies: this.planetColonies(),
          timeSec: this.currentSimDays(),
        });
      }
    } else if (this.view === 'colony' && this.state.local) {
      const timeState = this.planetTimeState();
      this.colonyView.draw(this.ctx, this.state.local, this.state.colony ?? null, {
        hoverCell: this.hoverCell, selectedTool: this.tool, showResourceOverlay: this.showResourceOverlay,
        timeSec: this.currentSimDays(), routeSource: this.routeSourceCell,
        colonyCenterExists: planetHasColonyCenter(this.state.colonies),
        foundingRequired: this.state.colony
          ? foundingRequiredFor(this.state.colony, planetHasColonyCenter(this.state.colonies))
          : null,
        pendingRotation: this.pendingRotation,
        daylight: timeState?.daylight,
        seasonalFactor: timeState?.seasonalFactor,
      });
    }
  }

  /** Galaxiekarte: Three.js-3D (Standard) mit 2D-Canvas-Fallback. */
  private drawGalaxy(): void {
    const galaxy = ensureGalaxy(this.state);
    this.ensureGalaxyState();
    if (!this.galaxy3d && !this.galaxy3dFailed) {
      try {
        const stage = document.getElementById('stage');
        if (stage) {
          this.galaxy3d = new GalaxyView3D(
            stage,
            (id) => {
              if (id !== null) this.galaxySelectedId = id;
              this.refresh();
            },
            (id) => {
              if (id !== this.galaxyHoverId) {
                this.galaxyHoverId = id;
                this.draw();
              }
            },
            (id) => this.activateGalaxySystem(id),
          );
        }
      } catch {
        this.galaxy3dFailed = true;
      }
    }
    const gc = document.getElementById('game-canvas');
    if (this.galaxy3d) {
      if (gc) gc.style.display = 'none';
      const now = performance.now();
      const dt = this.lastGalaxyFrameMs ? Math.min(0.1, (now - this.lastGalaxyFrameMs) / 1000) : 0;
      this.lastGalaxyFrameMs = now;
      this.galaxy3d.setVisible(true);
      this.galaxy3dVisible = true;
      const stage = document.getElementById('stage');
      if (stage) this.galaxy3d.resize(stage);
      this.galaxy3d.setDisplayOptions({ showLabels: this.galaxyShowLabels });
      this.galaxy3d.show({
        galaxy,
        selectedId: this.galaxySelectedId,
        hoverId: this.galaxyHoverId,
        simDays: this.currentSimDays(),
        showLabels: this.galaxyShowLabels,
      }, dt);
      this.updateGalaxyTravelReadout();
      return;
    }
    if (gc) gc.style.display = '';
    this.galaxy3dVisible = false;
    this.galaxyView2d.draw(this.ctx, galaxy, {
      selectedId: this.galaxySelectedId,
      hoverId: this.galaxyHoverId,
      simDays: this.currentSimDays(),
    });
    this.updateGalaxyTravelReadout();
  }

  /** Aktualisiert die Reise-Fortschrittsanzeige im Galaxie-Panel (wenn vorhanden). */
  private updateGalaxyTravelReadout(): void {
    const g = this.state.galaxy;
    const travel = g?.travel;
    if (!g || !travel) return;
    const txt = document.getElementById('galaxy-travel-text');
    const bar = document.getElementById('galaxy-travel-bar');
    if (!txt && !bar) return;
    const simDays = this.currentSimDays();
    const remain = travelRemainingDays(travel, simDays);
    const prog = Math.round(travelProgress(travel, simDays) * 100);
    if (txt) txt.textContent = `unterwegs … ${prog}% · noch ${remain.toFixed(1)} Tage`;
    if (bar) bar.style.width = `${prog}%`;
  }

  /** Prüft die laufende Galaxiereise gegen die globale Uhr; bei Ankunft Systemwechsel. */
  private checkGalaxyArrival(): boolean {
    const galaxy = ensureGalaxy(this.state);
    if (!galaxy.travel) return false;
    if (this.currentSimDays() + 1e-9 < galaxy.travel.arrivalDay) return false;
    const arrival = advanceGalaxyTravel(this.state, this.currentSimDays());
    if (!arrival) return false;
    // Aktives System hat gewechselt: Welt, Auswahl und 3D-Ansichten synchronisieren.
    this.world = this.state.world ? deserializeWorld(this.state.world) : null;
    this.selectedPlanetId = this.state.selectedPlanetId;
    this.selectedTile = this.state.landingTileIndex ?? null;
    this.selectedOrbitalId = null;
    this.selectedColonyOrbitIndex = null;
    this.hoverPlanetId = null;
    this.hoverCell = null;
    this.system3d?.cancelFocus();
    this.system3d?.clearFocus();
    this.managementOpen = false;
    this.selectedBuildingId = null;
    this.galaxySelectedId = arrival.toId;
    const newly = arrival.newlyDiscovered
      .map((id) => galaxyNode(galaxy, id)?.name)
      .filter((n): n is string => Boolean(n));
    const lines = [
      `Ankunft im System ${arrival.node.name} (${arrival.node.star.spectralClass})`,
      arrival.distanceLy > 0 ? `${arrival.distanceLy.toFixed(1)} Lj` : '',
      newly.length ? `neu entdeckt: ${newly.join(', ')}` : '',
    ].filter(Boolean);
    this.setStatus(`${lines.join(' · ')}.`);
    if (this.view !== 'galaxy') this.view = 'system';
    this.refresh();
    return true;
  }

  /** Reise zum gewählten (entdeckten) System starten. */
  private startGalaxyTravelTo(systemId: number): void {
    const galaxy = ensureGalaxy(this.state);
    const node = galaxyNode(galaxy, systemId);
    if (!node) return;
    const res = startGalaxyTravel(galaxy, systemId, this.currentSimDays());
    if (!res.ok) {
      const txt: Record<string, string> = {
        ALREADY_TRAVELLING: 'Es läuft bereits eine Reise.',
        UNKNOWN_SYSTEM: 'System ist noch nicht entdeckt.',
        ALREADY_HERE: 'Du befindest dich bereits in diesem System.',
        NO_ROUTE: 'Keine Route über entdeckte Systeme gefunden.',
      };
      this.setStatus(txt[res.error] ?? res.error);
      this.refresh();
      return;
    }
    this.galaxySelectedId = systemId;
    const days = res.travel.arrivalDay - res.travel.departedDay;
    const route = res.travel.path
      .map((id) => galaxyNode(galaxy, id)?.name)
      .filter(Boolean)
      .join(' → ');
    this.setStatus(`Reise gestartet: ${route} (${res.travel.distanceLy.toFixed(1)} Lj, ${days.toFixed(1)} Tage).`);
    // Die globale Uhr muss laufen, damit die Reise fortschreitet.
    if (this.speedLevel === 0) this.setSpeed(1);
    this.refresh();
  }

  /** Doppelklick/Enter auf der Galaxiekarte: aktuelles System öffnen oder Reise starten. */
  private activateGalaxySystem(systemId: number): void {
    const galaxy = ensureGalaxy(this.state);
    const node = galaxyNode(galaxy, systemId);
    if (!node) return;
    this.galaxySelectedId = systemId;
    if (galaxy.travel) {
      this.setStatus('Reise läuft bereits — Ankunft bei Erreichen des Ziels.');
      this.refresh();
      return;
    }
    if (systemId === galaxy.currentSystemId) {
      this.openCurrentGalaxySystem();
      return;
    }
    if (!galaxyDiscovery(galaxy, systemId).discovered) {
      this.setStatus('System noch unbekannt — zuerst in Reichweite gelangen und scannen.');
      this.refresh();
      return;
    }
    this.startGalaxyTravelTo(systemId);
  }

  /** Fokusübergang von der Galaxiekarte ins 3D-Sonnensystem des aktuellen Systems. */
  private openCurrentGalaxySystem(): void {
    const galaxy = ensureGalaxy(this.state);
    if (galaxy.travel) {
      this.setStatus('Während der Reise ist kein Systemwechsel möglich.');
      this.refresh();
      return;
    }
    const finish = (): void => {
      this.view = 'system';
      this.refresh();
      this.setStatus(`Sonnensystem ${this.state.system.star.name} geöffnet.`);
    };
    if (this.view === 'galaxy' && this.galaxy3d) {
      const started = this.galaxy3d.zoomToSystem(galaxy.currentSystemId, () => {
        window.setTimeout(finish, 0);
      });
      if (started) {
        this.setStatus('Fokusübergang ins Sonnensystem …');
        return;
      }
    }
    finish();
  }

  /** Kamera auf ein System fokussieren (ohne Systemwechsel). */
  private focusGalaxySystem(systemId: number): void {
    const galaxy = ensureGalaxy(this.state);
    const node = galaxyNode(galaxy, systemId);
    if (!node) return;
    this.galaxySelectedId = systemId;
    if (this.galaxy3d) {
      this.galaxy3d.zoomToSystem(systemId, () => undefined);
      this.setStatus(`Fokus auf ${node.name}.`);
      this.refresh();
    } else {
      this.refresh();
    }
  }

  /** Sonnensystem: Three.js-3D (mit 2D-Fallback, wenn WebGL nicht verfügbar ist). */
  private drawSystem(): void {
    if (!this.system3d && !this.system3dFailed) {
      try {
        const stage = document.getElementById('stage');
        if (stage) {
          this.system3d = new SystemView3D(
            stage,
            (result) => {
              const id = result?.planetId ?? null;
              this.selectedPlanetId = id;
              this.state.selectedPlanetId = id;
              if (id !== null) this.system3d?.focusPlanet(id);
              else this.system3d?.clearFocus();
              this.refresh();
            },
            (planetId) => {
              if (planetId !== this.hoverPlanetId) {
                this.hoverPlanetId = planetId;
                this.draw();
              }
            },
          );
          // Nahtlose Übergabe: Mausrad-Anflug ans Orbit → Orbitalansicht desselben Planeten.
          this.system3d.onArrive = (planetId) => {
            this.selectedPlanetId = planetId;
            this.state.selectedPlanetId = planetId;
            this.selectedOrbitalId = null;
            this.selectedColonyOrbitIndex = null;
            this.system3dFlyPlanetId = null;
            this.setStatus(`Orbitansicht: ${this.state.system.planets.find((p) => p.id === planetId)?.name ?? 'Planet'}`);
            this.view = 'orbit';
            this.refresh();
          };
          // Rückweg: Zoom-out aus der Orbitalansicht → zurück ins Sonnensystem (fokussiert).
          this.system3d.onZoomOutToSystem = () => {
            this.view = 'system';
            this.orbitZoomOutPending = true;
            const pid = this.selectedPlanetId;
            if (pid !== null) this.system3d?.focusPlanet(pid);
            this.refresh();
          };
        }
      } catch {
        this.system3dFailed = true;
      }
    }
    const gc = document.getElementById('game-canvas');
    if (this.system3d) {
      if (gc) gc.style.display = 'none';
      const now = performance.now();
      const dt = this.lastSystemFrameMs ? Math.min(0.1, (now - this.lastSystemFrameMs) / 1000) : 0;
      this.lastSystemFrameMs = now;
      this.system3d.setVisible(true);
      this.system3dVisible = true;
      const stage = document.getElementById('stage');
      if (stage) this.system3d.resize(stage);
      this.system3d.setDisplayOptions({
        showLabels: this.systemShowLabels,
        showOrbits: this.systemShowOrbits,
        enlargedPlanets: this.systemEnlargedPlanets,
      });
      this.system3d.show({
        system: this.state.system,
        seed: hashStringToUint32(this.state.systemSeed),
        selectedPlanetId: this.selectedPlanetId,
        hoverPlanetId: this.hoverPlanetId,
        showLabels: this.systemShowLabels,
        showOrbits: this.systemShowOrbits,
        enlargedPlanets: this.systemEnlargedPlanets,
        simDays: this.currentSimDays(),
      }, dt);
      return;
    }
    if (gc) gc.style.display = '';
    this.systemView.draw(this.ctx, this.state.system, {
      selectedPlanetId: this.selectedPlanetId, hoverPlanetId: this.hoverPlanetId,
    });
  }

  /** Orbitansicht: Three.js-3D (mit 2D-Fallback, wenn WebGL nicht verfügbar ist). */
  private drawOrbit(): void {
    if (!this.orbit3d && !this.orbit3dFailed) {
      try {
        const stage = document.getElementById('stage');
        if (stage) {
          this.orbit3d = new OrbitView3D(stage, (result) => {
            if (result?.kind === 'colony') {
              this.selectedColonyOrbitIndex = result.index;
              this.selectedOrbitalId = null;
            } else {
              this.selectedOrbitalId = result?.kind === 'structure' ? result.id : null;
              this.selectedColonyOrbitIndex = null;
            }
            this.draw();
            this.renderOrbitPanel();
          });
          // Rückweg: Mausrad-Zoom-out über die Obergrenze → Sonnensystem (fokussiert).
          this.orbit3d.onZoomOut = () => {
            const pid = this.selectedPlanetId;
            this.view = 'system';
            this.orbitZoomOutPending = true;
            if (pid !== null) this.system3d?.focusPlanet(pid);
            else this.system3d?.resetView();
            this.refresh();
          };
        }
      } catch {
        this.orbit3dFailed = true;
      }
    }
    const gc = document.getElementById('game-canvas');
    if (this.orbit3d) {
      if (gc) gc.style.display = 'none';
      const now = performance.now();
      const dt = this.lastOrbitFrameMs ? Math.min(0.1, (now - this.lastOrbitFrameMs) / 1000) : 0;
      this.lastOrbitFrameMs = now;
      this.orbit3d.setVisible(true);
      this.orbit3dVisible = true;
      const stage = document.getElementById('stage');
      if (stage) this.orbit3d.resize(stage);
      const planet = this.state.system.planets[this.state.selectedPlanetId ?? 0];
      const sysSeed = hashStringToUint32(this.state.systemSeed);
      const pid = planet?.id ?? 0;
      const simDays = this.currentSimDays();
      this.orbit3d.show({
        planetId: pid,
        planetName: planet?.name ?? '',
        kind: this.currentPlanetKind(),
        seed: planetTextureSeed(sysSeed, pid),
        moons: planet?.moons ?? [],
        planetRadiusKm: planet?.radiusKm ?? 6371,
        structures: structuresForPlanet(this.state, planet?.id ?? 0),
        selectedId: this.selectedOrbitalId,
        selectedColonyIndex: this.selectedColonyOrbitIndex,
        colonies: this.state.colonies.map((r, i) => ({
          index: i,
          tileX: r.local.parentTileX, tileY: r.local.parentTileY,
          population: r.colony.population,
          width: this.world?.fields.width ?? 129, height: this.world?.fields.height ?? 129,
        })),
        simDays,
        rotationAngle: planetRotationAngle(sysSeed, pid, simDays),
        axialTiltRad: planetAxialTiltRad(sysSeed, pid),
      }, dt);
      return;
    }
    if (gc) gc.style.display = '';
    this.drawOrbit2D();
  }

  private drawOrbit2D(): void {
    const ctx = this.ctx;
    const W = ctx.canvas.width, H = ctx.canvas.height;
    ctx.fillStyle = '#05070d';
    ctx.fillRect(0, 0, W, H);
    // Sterne (deterministisch gehasht)
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    for (let i = 0; i < 160; i++) {
      const sx = hash01(i, 7, 13, 5) * W;
      const sy = hash01(i, 11, 3, 9) * H;
      const r = hash01(i, 17, 19, 23) < 0.12 ? 1.8 : 0.9;
      ctx.fillRect(sx, sy, r, r);
    }
    const planet = this.state.system.planets[this.state.selectedPlanetId ?? 0];
    const kind = this.currentPlanetKind();
    const colors: Record<string, string> = {
      ROCKY: '#8a8d93', LAVA: '#e06a2c', DESERT: '#d9b45b', ICE: '#bfe3f2', EARTH_LIKE: '#3a9a8c', OCEAN: '#2f7fc4',
    };
    const cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) * 0.26;
    const structures = structuresForPlanet(this.state, this.state.selectedPlanetId ?? 0);
    const slotsTotal = Math.max(4, structures.length + 1);
    this.orbitHitboxes = [];
    // Orbitringe + freie Slots
    for (let slot = 0; slot < slotsTotal; slot++) {
      const rad = R + 44 + slot * 26;
      ctx.strokeStyle = 'rgba(180,200,230,0.18)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, rad, rad * 0.62, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Planet
    ctx.fillStyle = colors[kind] ?? '#888';
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(cx + R * 0.45, cy, R * 0.55, R * 0.98, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(140,200,255,0.55)';
    ctx.beginPath(); ctx.arc(cx, cy, R + 3, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#d7e1f2';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(planet?.name ?? 'Planet', cx, cy + R + 26);
    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#8fa3c4';
    ctx.fillText(`${PLANET_ZONE_MODIFIERS[kind].labelDe} · ${planet?.meanTempK ?? '?'} K`, cx, cy + R + 42);
    // Strukturen auf ihren Slots
    const iconColor: Record<string, string> = { SPACE_DOCK: '#cbd5e1', ORBITAL_STATION: '#facc15', SOLAR_ARRAY: '#60a5fa' };
    const iconLetter: Record<string, string> = { SPACE_DOCK: 'D', ORBITAL_STATION: 'S', SOLAR_ARRAY: '☀' };
    for (const s of structures) {
      const rad = R + 44 + s.slot * 26;
      const ang = s.slot * 2.399963 + 0.6;
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad * 0.62;
      this.orbitHitboxes.push({ x: px, y: py, id: s.id });
      ctx.fillStyle = iconColor[s.type] ?? '#fff';
      ctx.fillRect(px - 15, py - 10, 30, 20);
      ctx.strokeStyle = this.selectedOrbitalId === s.id ? '#ffb454' : 'rgba(10,16,28,0.8)';
      ctx.lineWidth = this.selectedOrbitalId === s.id ? 3 : 1;
      ctx.strokeRect(px - 15, py - 10, 30, 20);
      ctx.lineWidth = 1;
      ctx.fillStyle = '#0b101c';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText(iconLetter[s.type] ?? '?', px, py + 4);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#8fa3c4';
    ctx.font = '12px sans-serif';
    ctx.fillText(`${planet?.name ?? 'Planet'} — Orbit · Strukturen anklicken oder rechts verwalten`, 12, 18);
  }

  /** Rechtes Panel der Orbitansicht: Orbitalinfrastruktur bauen/verwalten (unabhängig von der Oberfläche). */
  private renderOrbitPanel(): void {
    const planet = this.state.system.planets[this.state.selectedPlanetId ?? 0];
    const kind = this.currentPlanetKind();
    const pid = this.state.selectedPlanetId ?? 0;
    const structures = structuresForPlanet(this.state, pid);
    const capital = capitalColonyOf(this.state);
    const hasDock = structures.some((s) => s.type === 'SPACE_DOCK');
    const selected = structures.find((s) => s.id === this.selectedOrbitalId) ?? null;
    const buildBtn = (type: OrbitalBuildingType): string => {
      const def = ORBITAL_DEFS[type];
      const reasons: string[] = [];
      if (!capital) reasons.push('keine Hauptstadt');
      if (type !== 'SPACE_DOCK' && !hasDock) reasons.push('Raumdock nötig');
      if (capital && capital.ore < def.costOre) reasons.push('zu wenig Erz');
      if (capital && capital.goods < def.costGoods) reasons.push('zu wenig Güter');
      const disabled = reasons.length > 0;
      return `<div class="legend" style="grid-template-columns:1fr auto">
        <span><b>${def.labelDe}</b> <small style="color:var(--muted)">${def.description}</small></span>
        <span class="n"><button data-build-orbital="${type}" ${disabled ? 'disabled' : ''}>Bauen · ${def.costOre} Erz/${def.costGoods} Güter</button>${disabled ? `<br><small>${reasons.join(', ')}</small>` : ''}</span></div>`;
    };
    el<HTMLDivElement>('panel-content').innerHTML = `
      <h2>🛰 Orbit — ${planet?.name ?? 'Planet'}</h2>
      <p>${PLANET_ZONE_MODIFIERS[kind].labelDe} · ${planet?.meanTempK ?? '?'} K · Gravitation ${planet?.gravity ?? '?'} g · Hydrologie ${planet?.hydrology ?? '?'}
      ${(() => {
        const ts = this.planetTimeState();
        return ts ? `<br>🕐 ${formatLocalHour(ts.localHour)} (${ts.isDay ? 'Tag' : 'Nacht'}) · ${ts.seasonLabel} · Jahr ${ts.year + 1} · Rotationsdauer ${ts.rotationPeriodDays.toFixed(1)} Tage` : '';
      })()}</p>
      <div class="row">
        <button id="btn-goto-system">← Sonnensystem</button>
        <button id="btn-goto-world" class="primary" ${this.state.world ? '' : 'disabled'}>Zur Planetenoberfläche ↓</button>
      </div>
      <div class="box">
        <h3>Orbitalinfrastruktur</h3>
        ${capital
          ? `<p>Hauptstadt-Kolonie: ${Math.floor(capital.ore)} Erz · ${Math.floor(capital.goods)} Güter (Bau zahlt die Hauptstadt).</p>`
          : '<p>⚠ Keine Hauptstadt vorhanden — erst auf der Oberfläche landen und ein Koloniezentrum fertigstellen.</p>'}
        ${structures.length
          ? structures.map((s) => `<div class="legend"><span class="sw" style="background:${s.type === 'SOLAR_ARRAY' ? '#60a5fa' : s.type === 'ORBITAL_STATION' ? '#facc15' : '#cbd5e1'}"></span><span>${ORBITAL_DEFS[s.type].labelDe} (Slot ${s.slot + 1})</span><span class="n"><button data-orbital-select="${s.id}">Anzeigen</button></span></div>`).join('')
          : '<p>Noch keine Orbitalstrukturen.</p>'}
        ${selected ? `<div class="box"><b>${ORBITAL_DEFS[selected.type].labelDe}</b><br><small>${ORBITAL_DEFS[selected.type].description}</small><br><button data-orbital-remove="${selected.id}">Abriss (50 % Rückerstattung an Hauptstadt)</button></div>` : ''}
      </div>
      ${(() => {
        const idx = this.selectedColonyOrbitIndex;
        if (idx === null || idx < 0 || idx >= this.state.colonies.length) return '';
        const rec = this.state.colonies[idx];
        const cc = rec.colony;
        const fs = foodSupplyInfo(cc, rec.local);
        const isCap = cc.buildings.some((b) => b.type === 'COLONY_CENTER');
        return `<div class="box" style="border-color:var(--accent)">
          <h3>🏙 ${escapeHtml(colonyDisplayName(cc, idx))} ${isCap ? '★ Hauptstadt' : '(Außenposten)'}</h3>
          <div class="kv">
            <span class="k">Standort</span><span class="v">Tile (${rec.local.parentTileX}, ${rec.local.parentTileY})</span>
            <span class="k">Bevölkerung</span><span class="v">${cc.population} · Wohnraum ${housingCapacity(cc)}</span>
            <span class="k">Zufriedenheit</span><span class="v">${fs.satisfaction} %</span>
            <span class="k">Nahrung</span><span class="v">${Math.floor(fs.stock)} Vorrat · Bilanz ${fs.balance > 0 ? '+' : ''}${Math.round(fs.balance * 10) / 10}/Tag</span>
            <span class="k">Gebäude</span><span class="v">${cc.buildings.length}</span>
          </div>
          <div class="row">
            <button data-orbit-open-buildplace="${idx}">🏗 Bauplatzansicht öffnen</button>
            <button data-orbit-open-management="${idx}">🏛 Kolonieverwaltung</button>
          </div>
        </div>`;
      })()}
      <div class="box">
        <h3>Bauen</h3>
        ${(Object.keys(ORBITAL_DEFS) as OrbitalBuildingType[]).map(buildBtn).join('')}
        <p><small>Orbitalstationen liefern +1 Gut/Tag an die Hauptstadt, Orbitalsolarparks +6 Energie/Tag. Die Orbit-Verwaltung bleibt von der Oberflächenkolonie getrennt.</small></p>
      </div>`;
    document.getElementById('btn-goto-system')?.addEventListener('click', () => {
      this.view = 'system';
      // Zurück ins Sonnensystem — fokussiert auf den Planeten (wie beim
      // Herauszoomen per Mausrad), statt auf die Gesamtansicht zu springen.
      const pid = this.selectedPlanetId;
      if (pid !== null && this.system3d) this.system3d.focusPlanet(pid);
      else this.system3d?.resetView();
      this.system3dFlyPlanetId = null;
      this.refresh();
    });
    document.getElementById('btn-goto-world')?.addEventListener('click', () => { this.view = 'world'; this.refresh(); });
    document.querySelectorAll<HTMLButtonElement>('[data-orbital-select]').forEach((btn) =>
      btn.addEventListener('click', () => { this.selectedOrbitalId = Number(btn.dataset.orbitalSelect); this.selectedColonyOrbitIndex = null; this.draw(); this.renderOrbitPanel(); }));
    document.querySelectorAll<HTMLButtonElement>('[data-orbit-open-buildplace]').forEach((btn) =>
      btn.addEventListener('click', () => this.openBuildPlace(Number(btn.dataset.orbitOpenBuildplace))));
    document.querySelectorAll<HTMLButtonElement>('[data-orbit-open-management]').forEach((btn) =>
      btn.addEventListener('click', () => this.selectColony(Number(btn.dataset.orbitOpenManagement))));
    document.querySelectorAll<HTMLButtonElement>('[data-build-orbital]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const type = btn.dataset.buildOrbital as OrbitalBuildingType;
        const res = buildOrbitalStructure(this.state, pid, type);
        this.setStatus(res.ok ? `${ORBITAL_DEFS[type].labelDe} im Orbit errichtet.` : `Orbit-Bau nicht möglich: ${res.error}`);
        this.refresh();
      }));
    document.querySelectorAll<HTMLButtonElement>('[data-orbital-remove]').forEach((btn) =>
      btn.addEventListener('click', () => {
        if (removeOrbitalStructure(this.state, pid, Number(btn.dataset.orbitalRemove))) {
          this.selectedOrbitalId = null;
          this.setStatus('Orbitalstruktur abgerissen (50 % erstattet).');
        }
        this.refresh();
      }));
  }

  private updateNav(): void {
    document.querySelectorAll<HTMLButtonElement>('#viewnav .navbtn').forEach((btn) => {
      const v = btn.dataset.view as ViewName;
      // Orbitansicht ist ab einem markierten Planeten offen (nicht erst nach
      // dem Betreten der Welt) — neben dem Seamless-Zoom direkt schaltbar.
      // Planetenoberfläche (world) braucht weiterhin die generierte Welt.
      const hasSelected = this.selectedPlanetId !== null
        && this.state.system.planets.some((p) => p.id === this.selectedPlanetId);
      btn.disabled = (v === 'world' && !this.state.world)
        || (v === 'orbit' && !hasSelected)
        || (v === 'colony' && !this.state.colonies.length);
      btn.classList.toggle('active', v === this.view);
    });
    el<HTMLDivElement>('resources').classList.toggle('hidden', !this.state.colony);
    // Baumenu links nur in der Kolonieansicht; Kolonie-Pulldown oben bei ≥2 Kolonien.
    el<HTMLElement>('leftpanel').classList.toggle('hidden', this.view !== 'colony' && this.view !== 'world');
    document.getElementById('main')?.classList.toggle('colony-layout', this.view === 'colony');
    // Globale Zeitsteuerung ist in allen Ansichten verfügbar (die Uhr läuft unabhängig davon).
    document.getElementById('top-speed')?.classList.remove('hidden');
    document.querySelectorAll<HTMLButtonElement>('[data-top-speed]').forEach((btn) =>
      btn.classList.toggle('active', Number(btn.dataset.topSpeed) === this.speedLevel));
    document.getElementById('map-controls')?.classList.toggle('hidden', this.view !== 'colony');
  }

  /** Handels-Vorschau: dieselbe Tageslogik auf Kopien von Beständen (inkl. stock) und Sendungen. */
  private tradePreview(activeIdx: number): { ore: number; goods: number; food: number } {
    const records = this.state.colonies;
    const active = records[activeIdx];
    if (!active) return { ore: 0, goods: 0, food: 0 };
    const res = previewTradeDay(
      records.map((r) => ({ local: r.local, colony: r.colony })),
      this.state.shipments ?? [],
    );
    const tile = active.local.parentTileIndex;
    return {
      ore: res.perColonyOre.get(tile) ?? 0,
      goods: res.perColonyGoods.get(tile) ?? 0,
      food: res.perColonyFood.get(tile) ?? 0,
    };
  }

  private fmtDelta(elId: string, delta: number): void {
    const node = el<HTMLElement>(elId);
    if (delta > 0) { node.textContent = `+${delta}`; node.className = 'delta pos'; }
    else if (delta < 0) { node.textContent = `${delta}`; node.className = 'delta neg'; }
    else { node.textContent = '±0'; node.className = 'delta zero'; }
  }

  private updateResourceBar(): void {
    const c = this.state.colony;
    if (!c || !this.state.local) return;
    const e = energyBalance(c);
    el('res-ore').textContent = String(Math.floor(c.ore));
    el('res-goods').textContent = String(Math.floor(c.goods));
    const foodEl = document.getElementById('res-food');
    if (foodEl) foodEl.textContent = String(Math.floor(foodOf(c)));
    el('res-energy').textContent = String(e.used);
    el('res-energycap').textContent = String(e.produced);
    el('res-pop').textContent = String(c.population);
    el('res-housing').textContent = String(housingCapacity(c));
    const freeEl = document.getElementById('res-free');
    if (freeEl) freeEl.textContent = String(staffingSummary(c).free);
    const notifBtn = document.getElementById('btn-top-notifications');
    if (notifBtn) {
      const now = this.notificationsNow();
      const unread = now.filter((n) => !this.readNotificationIds.has(n.id));
      notifBtn.textContent = `⚠️ Meldungen (${unread.length})`;
      notifBtn.classList.toggle('primary', unread.some((n) => n.severity === 'error'));
    }
    // Tagesbilanzen (nächster Tick) inkl. Handels-Vorschau anzeigen: 97+4 / 97-2
    const activeIdx = this.state.activeColonyIndex ?? 0;
    const trade = this.tradePreview(activeIdx);
    const bal = dailyBalance(c, this.state.local, trade.ore, trade.goods, trade.food, this.currentPlanetKind());
    this.fmtDelta('res-ore-d', bal.ore);
    this.fmtDelta('res-goods-d', bal.goods);
    this.fmtDelta('res-food-d', bal.food);
    this.fmtDelta('res-energy-d', bal.energy);
  }

  private setStatus(msg: string): void {
    el<HTMLSpanElement>('status-text').textContent = msg;
  }

  private renderPanel(): void {
    if (this.view === 'galaxy') this.renderGalaxyPanel();
    else if (this.view === 'system') this.renderSystemPanel();
    else if (this.view === 'orbit') this.renderOrbitPanel();
    else if (this.view === 'world') { this.renderWorldPanel(); this.renderLeftParcelPanel(); }
    else this.renderColonyPanel();
  }

  private renderGalaxyPanel(): void {
    const galaxy = ensureGalaxy(this.state);
    this.ensureGalaxyState();
    const current = galaxyNode(galaxy, galaxy.currentSystemId);
    const selId = this.galaxySelectedId;
    const sel = selId !== null ? galaxyNode(galaxy, selId) : null;
    const selDisc = sel ? galaxyDiscovery(galaxy, sel.id) : { discovered: false, visited: false };
    const travel = galaxy.travel;
    const discoveredCount = galaxy.systems.filter((s) => galaxyDiscovery(galaxy, s.id).discovered).length;
    const visitedCount = galaxy.systems.filter((s) => galaxyDiscovery(galaxy, s.id).visited).length;
    const timePerLy = 1 / GALAXY_TRAVEL_SPEED_LY_PER_DAY;
    let travelHtml = '';
    if (travel) {
      const to = galaxyNode(galaxy, travel.toId);
      const from = galaxyNode(galaxy, travel.fromId);
      const route = travel.path
        .map((id) => galaxyNode(galaxy, id)?.name ?? `#${id}`)
        .join(' → ');
      const prog = Math.round(travelProgress(travel, this.currentSimDays()) * 100);
      travelHtml = `
        <div class="box" style="border-color:var(--accent2)">
          <h3>🚀 REISE LÄUFT</h3>
          <p><b>${escapeHtml(from?.name ?? '?')} → ${escapeHtml(to?.name ?? '?')}</b></p>
          <div class="meter"><div id="galaxy-travel-bar" style="width:${prog}%"></div></div>
          <p id="galaxy-travel-text">unterwegs … ${prog}% · noch ${travelRemainingDays(travel, this.currentSimDays()).toFixed(1)} Tage</p>
          <p><small>Route: ${escapeHtml(route)} · ${travel.distanceLy.toFixed(1)} Lj · Tempo ${GALAXY_TRAVEL_SPEED_LY_PER_DAY} Lj/Tag</small></p>
        </div>`;
    }

    let selHtml = '';
    if (sel) {
      const currentDistance = current ? galaxyDistanceLy(current, sel) : 0;
      if (!selDisc.discovered) {
        // Unentdeckte Systeme verraten nur ihre Position, nicht Name/Stern.
        selHtml = `
          <h3>Unbekanntes System</h3>
          <div class="kv">
            <span class="k">Status</span><span class="v">unbekannt (noch nicht entdeckt)</span>
            <span class="k">Entfernung</span><span class="v">${currentDistance.toFixed(1)} Lj von hier</span>
          </div>
          <p><small>Entdecke das System, indem du in seine Reichweite reist oder ein Nachbarsystem besuchst (Scan-Reichweite ${GALAXY_SCAN_RANGE_LY} Lj).</small></p>`;
      } else {
        const home = galaxyNode(galaxy, GALAXY_HOME_ID);
        const homeDistance = home ? galaxyDistanceLy(home, sel) : 0;
        const route = sel.id !== galaxy.currentSystemId
          ? findGalaxyPath(galaxy, galaxy.currentSystemId, sel.id)
          : null;
        const routeDays = route ? route.distanceLy * timePerLy : 0;
        const knownPlanets = sel.id === galaxy.currentSystemId
          ? this.state.system.planets
          : this.state.systemStates?.[sel.id]?.system.planets;
        const stateLabel = selDisc.visited
          ? 'besucht'
          : 'entdeckt, nicht besucht';
        selHtml = `
          <h3>${escapeHtml(sel.name)} <small style="color:var(--muted)">${escapeHtml(sel.star.spectralClass)}</small></h3>
          <div class="kv">
            <span class="k">Status</span><span class="v">${stateLabel}</span>
            <span class="k">Stern</span><span class="v">${sel.star.tempK} K · ${sel.star.luminosity.toFixed(2)} L☉ · ${sel.star.massSolar.toFixed(2)} M☉</span>
            <span class="k">Entfernung</span><span class="v">${currentDistance.toFixed(1)} Lj von hier · ${homeDistance.toFixed(1)} Lj von Heimat</span>
            <span class="k">Koordinaten</span><span class="v">x ${sel.x.toFixed(1)} · y ${sel.y.toFixed(1)} · z ${sel.z.toFixed(1)} Lj</span>
            ${knownPlanets ? `<span class="k">Planeten</span><span class="v">${knownPlanets.length}${knownPlanets.some((p) => p.landable) ? ' · landbar' : ''}</span>` : ''}
            ${sel.id !== galaxy.currentSystemId
              ? `<span class="k">Route</span><span class="v">${route ? `${route.path.length} Systeme · ${route.distanceLy.toFixed(1)} Lj · ${routeDays.toFixed(1)} Tage` : 'keine Verbindung über entdeckte Systeme'}</span>`
              : ''}
          </div>
          ${sel.id !== galaxy.currentSystemId && !travel
            ? `<div class="row" style="margin-top:8px"><button id="btn-galaxy-travel" class="primary" ${route ? '' : 'disabled'}>🚀 Reise starten (${routeDays.toFixed(1)} Tage)</button></div>`
            : ''}
          ${sel.id === galaxy.currentSystemId && !travel
            ? `<div class="row" style="margin-top:8px"><button id="btn-galaxy-open" class="primary">🪐 Sonnensystem öffnen</button></div>`
            : ''}
          ${sel.id !== galaxy.currentSystemId && travel
            ? '<p><small>Während einer laufenden Reise sind keine weiteren Reisen möglich.</small></p>'
            : ''}`;
      }
    }

    const html = `
      <div class="galaxy-panel">
      <h2>🌌 Galaxie</h2>
      <div class="kv">
        <span class="k">Galaxie-Seed</span><span class="v">${escapeHtml(galaxy.seed)}</span>
        <span class="k">Standort</span><span class="v">${escapeHtml(current?.name ?? '—')}${travel ? ' (Reise läuft)' : ''}</span>
        <span class="k">Systeme</span><span class="v">${galaxy.systems.length} · entdeckt ${discoveredCount} · besucht ${visitedCount}</span>
      </div>
      <p><small>3D-Karte: Ziehen = schwenken, Mausrad = zoomen, Klick = System auswählen, Doppelklick = Reise starten bzw. Sonnensystem öffnen. Sterne sind echte 3D-Kugeln (Three.js); unbekannte Systeme erscheinen blass.</small></p>
      ${travelHtml}
      ${selHtml}
      <h3>Darstellung</h3>
      <label style="display:block;margin:4px 0"><input id="chk-galaxy-labels" type="checkbox" ${this.galaxyShowLabels ? 'checked' : ''} /> Systemnamen anzeigen</label>
      <div class="row"><button id="btn-galaxy-focus">🎯 Fokus auf Auswahl</button><button id="btn-galaxy-reset">Ansicht zurücksetzen</button></div>
      <h3>Erforschung</h3>
      <p><small>Besuche neue Systeme, um Nachbarsysteme und Systeme in Scan-Reichweite (${GALAXY_SCAN_RANGE_LY} Lj) zu entdecken. Reisen sind nur zu entdeckten Systemen über Hyperraum-Verbindungen möglich; nicht aktive Systeme laufen mit der globalen Uhr weiter. Volle Systeme/Welten entstehen erst beim Besuch (Lazy Generation).</small></p>
      <div class="legend"><span class="sw" style="background:#ffb454"></span><span>Aktuelles System</span></div>
      <div class="legend"><span class="sw" style="background:#57c7ff"></span><span>Auswahl</span></div>
      <div class="legend"><span class="sw" style="background:#5f6f8c"></span><span>Unbekannt</span></div>
      </div>
    `;
    el<HTMLDivElement>('panel-content').innerHTML = html;

    document.getElementById('btn-galaxy-open')?.addEventListener('click', () => this.openCurrentGalaxySystem());
    document.getElementById('btn-galaxy-travel')?.addEventListener('click', () => {
      if (this.galaxySelectedId !== null) this.startGalaxyTravelTo(this.galaxySelectedId);
    });
    document.getElementById('btn-galaxy-focus')?.addEventListener('click', () => {
      if (this.galaxySelectedId !== null) this.focusGalaxySystem(this.galaxySelectedId);
    });
    document.getElementById('btn-galaxy-reset')?.addEventListener('click', () => {
      this.galaxy3d?.resetView();
      if (!this.galaxy3d) {
        this.galaxySelectedId = galaxy.currentSystemId;
        this.refresh();
      } else {
        this.draw();
      }
    });
    const labelsChk = document.getElementById('chk-galaxy-labels') as HTMLInputElement | null;
    labelsChk?.addEventListener('change', () => {
      this.galaxyShowLabels = labelsChk.checked;
      this.galaxy3d?.setDisplayOptions({ showLabels: this.galaxyShowLabels });
      this.draw();
    });
  }

  private renderSystemPanel(): void {
    const sys = this.state.system;
    const planet = sys.planets.find((p) => p.id === this.selectedPlanetId) ?? null;
    let html = `
      <h2>${sys.star.name} — Sonnensystem</h2>
      <div class="kv">
        <span class="k">Spektralklasse</span><span class="v">${sys.star.spectralClass} · ${sys.star.tempK} K</span>
        <span class="k">Leuchtkraft</span><span class="v">${sys.star.luminosity.toFixed(2)} L☉</span>
        <span class="k">Planeten</span><span class="v">${sys.planets.length}</span>
        <span class="k">Monde gesamt</span><span class="v">${sys.planets.reduce((a, p) => a + p.moons.length, 0)}</span>
      </div>
      <h3>Neues System / neue Galaxie</h3>
      <div class="row"><input id="seed-input" type="text" value="${this.state.systemSeed}" /><button id="btn-new-system">Erzeugen</button></div>
      <p>Seed eingeben und einen neuen Spielstand (Heimatsystem + Galaxie) erzeugen. Planeten anklicken (Ansicht fokussiert), dann mit dem Mausrad heranzoomen — herauszoomen führt zurück ins Sonnensystem.<br>Test-Seed <b>ALLE-TYPEN</b> erzeugt alle sechs Planetentypen.</p>
      <h3>Darstellung</h3>
      <label style="display:block;margin:4px 0"><input id="chk-system-labels" type="checkbox" ${this.systemShowLabels ? 'checked' : ''} /> Labels anzeigen</label>
      <label style="display:block;margin:4px 0"><input id="chk-system-orbits" type="checkbox" ${this.systemShowOrbits ? 'checked' : ''} /> Bahnen anzeigen</label>
      <label style="display:block;margin:4px 0"><input id="chk-system-enlarged" type="checkbox" ${this.systemEnlargedPlanets ? 'checked' : ''} /> Planeten vergrößert anzeigen</label>
      <h3>Körper auswählen</h3>
      <div class="row"><select id="planet-select">
        <option value="">Bitte auswählen</option>
        ${sys.planets.map((p) => `<option value="${p.id}" ${p.id === this.selectedPlanetId ? 'selected' : ''}>${p.name} (${!p.landable ? 'Gasriese' : PLANET_ZONE_MODIFIERS[classifyPlanetKind(p)].labelDe})</option>`).join('')}
      </select></div>`;
    if (planet) {
      const hab = habitabilityScore(planet);
      const typeLabel = !planet.landable ? 'Gasriese' : PLANET_ZONE_MODIFIERS[classifyPlanetKind(planet)].labelDe;
      html += `
      <h3>${planet.name} <small style="color:#ffb454">${typeLabel}</small> ${planet.landable ? '' : '(nicht landbar)'}</h3>
      <div class="kv">
        <span class="k">Umlaufbahn</span><span class="v">${planet.orbitAU} AE</span>
        <span class="k">Radius</span><span class="v">${planet.radiusKm.toLocaleString('de-DE')} km</span>
        <span class="k">Gravitation</span><span class="v">${planet.gravity.toFixed(2)} g</span>
        <span class="k">Mitteltemperatur</span><span class="v">${planet.meanTempK} K (${Math.round(planet.meanTempK - 273)} °C)</span>
        <span class="k">Atmosphäre</span><span class="v">${planet.atmosphere} · ${planet.pressureBar} bar</span>
        <span class="k">Tektonik / Hydrologie</span><span class="v">${planet.tectonicActivity} / ${planet.hydrology}</span>
        <span class="k">Erzreichtum</span><span class="v">${planet.oreRichness} / 100</span>
        <span class="k">Monde</span><span class="v">${planet.moons.map((m) => m.name).join(', ') || '—'}</span>
      </div>
      <p>Bewohnbarkeit</p>
      <div class="meter"><div style="width:${hab}%"></div></div>
      <div class="row" style="margin-top:12px">
        <button id="btn-fly-orbit" class="primary">🛰 Ansicht auf Planet fokussieren (dann Mausrad-Zoom)</button>
      </div>
      ${planet.landable ? `
      <div class="box">
        <h3>Höhenkarte (Szenario, optional)</h3>
        <p><small>Quadratisches PNG/JPEG: Grünkanal (0..255 → −1..+1) wird als additiver Höhenoffset (± Stärke in DF-Höheneinheiten, geklemmt auf 1..400) auf die DF-Welt gelegt. Ohne Datei bleibt die Standardgenerierung unverändert; die DF-Rejection bleibt aktiv.</small></p>
        <div class="row"><input id="height-map-file" type="file" accept="image/png,image/jpeg" /></div>
        <div class="row">
          <label>Stärke ± <input id="height-map-strength" type="number" min="0" max="400" step="10" value="${this.heightMapStrength}" style="width:70px" /> Höhen</label>
          <button id="btn-height-map-clear">Entfernen</button>
        </div>
        <p><small id="height-map-status">${this.pendingHeightMap ? `${escapeHtml(this.pendingHeightMap.name)} (${this.pendingHeightMap.width}×${this.pendingHeightMap.height})` : 'keine Datei'}</small></p>
      </div>` : ''}
      <div class="row" style="margin-top:12px">
        <button id="btn-enter-planet" class="primary" ${planet.landable ? '' : 'disabled'}>Planet betreten — Welt generieren</button>
      </div>
      ${planet.landable ? '' : '<p>Gasriesen und Extremplaneten sind nicht landbar.</p>'}`;
    } else {
      html += '<p>Kein Planet gewählt. Klicke einen Planeten in der Karte an.</p>';
    }
    el<HTMLDivElement>('panel-content').innerHTML = html;
    el<HTMLButtonElement>('btn-new-system').addEventListener('click', () => {
      const seed = el<HTMLInputElement>('seed-input').value.trim() || randomSeedString(new Rng(Date.now() & 0xffffffff));
      this.state = newGame(seed);
      this.world = null;
      this.pendingHeightMap = null;
      this.selectedPlanetId = null;
      this.selectedTile = null;
      this.galaxySelectedId = ensureGalaxy(this.state).currentSystemId;
      this.galaxyHoverId = null;
      this.view = 'system';
      this.stopAutoplay();
      this.setStatus(`Sonnensystem „${this.state.system.star.name}" erzeugt (Seed ${seed}).`);
      this.refresh();
    });
    const enterBtn = document.getElementById('btn-enter-planet');
    if (enterBtn) enterBtn.addEventListener('click', () => void this.enterSelectedPlanet());
    const hmFile = document.getElementById('height-map-file') as HTMLInputElement | null;
    const hmStatus = document.getElementById('height-map-status');
    hmFile?.addEventListener('change', (ev) => {
      const input = ev.target as HTMLInputElement;
      const file = input.files?.[0];
      if (!file) return;
      // MIME prüfen und Bild tatsächlich dekodieren (nicht nur Endung).
      if (!file.type.startsWith('image/')) {
        this.pendingHeightMap = null;
        if (hmStatus) hmStatus.textContent = 'ungültige Datei (kein Bild)';
        this.setStatus('Höhenkarte abgelehnt: Datei ist kein Bild.');
        return;
      }
      void (async () => {
        try {
          const bitmap = await createImageBitmap(file);
          const width = bitmap.width, height = bitmap.height;
          if (!isSquareImage(width, height)) {
            bitmap.close?.();
            this.pendingHeightMap = null;
            if (hmStatus) hmStatus.textContent = `ungültig: ${width}×${height} ist nicht quadratisch`;
            this.setStatus('Höhenkarte abgelehnt: Bild muss quadratisch sein.');
            return;
          }
          const canvas = document.createElement('canvas');
          canvas.width = width; canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas-Kontext fehlt');
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close?.();
          const img = ctx.getImageData(0, 0, width, height);
          this.pendingHeightMap = {
            rgba: img.data, width, height,
            strength: this.heightMapStrength, name: file.name,
          };
          if (hmStatus) hmStatus.textContent = `${file.name} (${width}×${height})`;
          this.setStatus(`Höhenkarte „${file.name}" geladen (${width}×${height}); Grünkanal wird bei der Weltgenerierung additiv angewandt.`);
        } catch (err) {
          this.pendingHeightMap = null;
          if (hmStatus) hmStatus.textContent = 'Bild konnte nicht dekodiert werden';
          this.setStatus(`Höhenkarte abgelehnt: ${err instanceof Error ? err.message : err}`);
        }
      })();
    });
    const hmStrength = document.getElementById('height-map-strength') as HTMLInputElement | null;
    hmStrength?.addEventListener('change', (ev) => {
      const v = Number((ev.target as HTMLInputElement).value);
      this.heightMapStrength = Number.isFinite(v) ? Math.max(0, Math.min(400, v)) : 0;
      if (this.pendingHeightMap) this.pendingHeightMap.strength = this.heightMapStrength;
    });
    document.getElementById('btn-height-map-clear')?.addEventListener('click', () => {
      this.pendingHeightMap = null;
      if (hmStatus) hmStatus.textContent = 'keine Datei';
      if (hmFile) hmFile.value = '';
      this.setStatus('Höhenkarte entfernt — Standardgenerierung aktiv.');
    });
    const flyBtn = document.getElementById('btn-fly-orbit');
    if (flyBtn) flyBtn.addEventListener('click', () => {
      const p = sys.planets.find((x) => x.id === this.selectedPlanetId);
      if (!p) return;
      this.flyToOrbit(p.id);
    });
    const labelsChk = el<HTMLInputElement>('chk-system-labels');
    labelsChk?.addEventListener('change', () => {
      this.systemShowLabels = labelsChk.checked;
      this.system3d?.setDisplayOptions({ showLabels: this.systemShowLabels });
      this.draw();
    });
    const orbitsChk = el<HTMLInputElement>('chk-system-orbits');
    orbitsChk?.addEventListener('change', () => {
      this.systemShowOrbits = orbitsChk.checked;
      this.system3d?.setDisplayOptions({ showOrbits: this.systemShowOrbits });
      this.draw();
    });
    const enlargedChk = el<HTMLInputElement>('chk-system-enlarged');
    enlargedChk?.addEventListener('change', () => {
      this.systemEnlargedPlanets = enlargedChk.checked;
      this.system3d?.setDisplayOptions({ enlargedPlanets: this.systemEnlargedPlanets });
      this.draw();
    });
    const planetSelect = el<HTMLSelectElement>('planet-select');
    planetSelect?.addEventListener('change', () => {
      const id = planetSelect.value === '' ? null : Number(planetSelect.value);
      this.selectedPlanetId = id;
      this.state.selectedPlanetId = id;
      if (id !== null) this.system3d?.focusPlanet(id);
      else this.system3d?.clearFocus();
      this.refresh();
    });
  }

  /**
   * „Zum Orbit fliegen“-Button: fokussiert die Ansicht auf den Planeten
   * (ohne automatischen Zoom). Der eigentliche Zoom ans Orbit läuft danach
   * per Mausrad und übergibt nahtlos an die Orbitalansicht (`onArrive`).
   * 2D-Fallback (oder 3D nicht initialisiert): direkt in die Orbitalansicht.
   */
  private flyToOrbit(planetId: number): void {
    this.selectedPlanetId = planetId;
    this.state.selectedPlanetId = planetId;
    this.system3dFlyPlanetId = planetId;
    if (!this.system3d || !this.system3dVisible) {
      this.selectedOrbitalId = null;
      this.selectedColonyOrbitIndex = null;
      this.view = 'orbit';
      this.refresh();
      return;
    }
    if (this.system3d.focusPlanet(planetId)) {
      this.setStatus(`Ansicht auf ${this.state.system.planets.find((p) => p.id === planetId)?.name ?? 'Planet'} fokussiert — Mausrad zum Heranzoomen.`);
    } else {
      this.view = 'orbit';
      this.refresh();
    }
  }

  private tileInfoHtml(idx: number): string {
    const w = this.world!;
    const f = w.fields;
    const g = w.geology[idx];
    const biome = w.biomes[idx];
    const suit = landingSuitability(w, idx);
    const breakdown = landingSuitabilityBreakdown(w, idx);
    const pct = (v: number): string => `${Math.round(v)}`;
    const water = w.river[idx] ? 'Fluss' : w.lake[idx] ? 'See' : biome === 'OCEAN' ? 'Ozean' : '—';
    return `
      <div class="kv">
        <span class="k">Position</span><span class="v">(${idx % f.width}, ${Math.floor(idx / f.width)})</span>
        <span class="k">Biom</span><span class="v">${BIOME_LABELS_DE[biome]}</span>
        ${(() => {
          const reg = w.regions?.regionOfTile[idx] ?? -1;
          if (reg < 0 || !w.regions) return '';
          const region = w.regions.regions[reg];
          return `<span class="k">Region</span><span class="v">${escapeHtml(region.name)} · ${BIOME_LABELS_DE[region.dominantBiome]}</span>`;
        })()}
        ${(() => {
          const poi = w.pois?.find((p) => p.y * f.width + p.x === idx);
          if (!poi) return '';
          const reg = w.regions?.regions[poi.regionId];
          return `<span class="k">POI</span><span class="v">${escapeHtml(poi.name)} · ${POI_DEFS[poi.kind].labelDe}${reg ? ` · ${escapeHtml(reg.name)}` : ''}</span>`;
        })()}
        <span class="k">Elevation (DF 0–400)</span><span class="v">${f.elevation[idx]}</span>
        <span class="k">Regen</span><span class="v">${f.rainfall[idx]} / 100</span>
        <span class="k">Temperatur</span><span class="v">${f.temperature[idx]}</span>
        <span class="k">Drainage</span><span class="v">${f.drainage[idx]} / 100</span>
        <span class="k">Vulkanismus</span><span class="v">${f.volcanism[idx]} / 100</span>
        <span class="k">Savagery</span><span class="v">${f.savagery[idx]} / 100</span>
        <span class="k">Gestein</span><span class="v">${g.rockName}${g.flux ? ' (Flux)' : ''}${g.aquifer ? ' · Aquifer' : ''}</span>
        <span class="k">Erzreichtum</span><span class="v">${g.oreRichness} / 100</span>
        <span class="k">Gewässer</span><span class="v">${water}</span>
        <span class="k">Good/Evil</span><span class="v">${w.affinity[idx] > 0 ? `+${w.affinity[idx]} (gut)` : w.affinity[idx] < 0 ? `${w.affinity[idx]} (böse)` : 'neutral'}</span>
      </div>
      <p>Landeignung</p>
      <div class="meter"><div style="width:${suit}%"></div></div>
      <p style="text-align:right"><b>${suit} / 100</b></p>
      <div class="kv" title="Gewichtete Teilscores der Landeignung (0–100), Ideal-Temperatur ${breakdown.idealTemperature}">
        <span class="k">Temperatur <small>×${breakdown.weights.temperature.toFixed(2)}</small></span><span class="v">${pct(breakdown.temperature)}</span>
        <span class="k">Höhenlage <small>×${breakdown.weights.position.toFixed(2)}</small></span><span class="v">${pct(breakdown.position)}</span>
        <span class="k">Neigung <small>×${breakdown.weights.relief.toFixed(2)}</small></span><span class="v">${pct(breakdown.relief)}</span>
        <span class="k">Wasser <small>×${breakdown.weights.water.toFixed(2)}</small></span><span class="v">${pct(breakdown.water)}</span>
        <span class="k">Erz <small>×${breakdown.weights.ore.toFixed(2)}</small></span><span class="v">${pct(breakdown.ore)}</span>
      </div>`;
  }

  /** Linkes Panel der Planetenoberfläche (GUI-Vorlage): Planet/Region, Geologie und die Parzelle unter Mauszeiger/Auswahl. */
  private renderLeftParcelPanel(): void {
    const host = document.getElementById('leftpanel-content');
    if (!host || !this.world || this.view !== 'world') return;
    const w = this.world;
    const planet = this.state.system.planets[this.state.selectedPlanetId ?? 0];
    const kind = this.currentPlanetKind();
    const mods = PLANET_ZONE_MODIFIERS[kind];
    const idx = this.hoverTile ?? this.selectedTile;
    const g = idx !== null ? w.geology[idx] : null;
    const tempLabel = planet && planet.meanTempK >= 320 ? 'Heiß' : planet && planet.meanTempK >= 275 ? 'Gemäßigt' : 'Kalt';
    host.innerHTML = `
      <div class="parcel-box">
        <h3>${planet?.name ?? 'Planet'}</h3>
        <p style="color:#ffb454;margin:2px 0">${mods.labelDe}</p>
        <div class="kv">
          <span class="k">Temperatur</span><span class="v">${tempLabel} (${planet?.meanTempK ?? '?'} K)</span>
          <span class="k">Atmosphäre</span><span class="v">${planet?.atmosphere ?? '—'}</span>
          <span class="k">Hydrologie</span><span class="v">${planet?.hydrology ?? '—'} / 100</span>
          <span class="k">Tektonik</span><span class="v">${planet?.tectonicActivity ?? '—'} / 100</span>
          ${(() => {
            const ts = this.planetTimeState();
            return ts ? `<span class="k">Jahreszeit</span><span class="v">${ts.seasonLabel} · ${formatLocalHour(ts.localHour)} (${ts.isDay ? 'Tag' : 'Nacht'})</span>` : '';
          })()}
          <span class="k">Gravitation</span><span class="v">${planet?.gravity ?? '—'} g</span>
          <span class="k">Subregion</span><span class="v">${idx !== null ? `#${w.subregions[idx]}` : '—'}</span>
          <span class="k">Region</span><span class="v">${idx !== null ? (() => {
            const reg = w.regions?.regionOfTile[idx] ?? -1;
            return reg >= 0 && w.regions ? escapeHtml(w.regions.regions[reg].name) : '—';
          })() : '—'}</span>
        </div>
      </div>
      ${g && idx !== null ? `
      <div class="parcel-geo">
        <div class="pg-rock">${g.rockName}</div>
        <div class="pg-class">${g.rockClass}</div>
        ${g.aquifer ? '<div class="pg-aquifer">Aquifer</div>' : ''}
        <div>Erzreichtum <b>${g.oreRichness} / 100</b>${g.oreRichness >= 40 ? ' · abbaufähig (≥ 40)' : ''}</div>
        ${g.flux ? '<div class="pg-flux">Flux stone layer</div>' : ''}
      </div>
      <div class="parcel-tile">
        <h3>${this.hoverTile !== null && this.hoverTile !== this.selectedTile ? 'PARZELLE UNTERM MAUSZEIGER' : 'GEWÄHLTES TILE'}</h3>
        ${this.tileInfoHtml(idx)}
      </div>` : '<p>Bewege den Mauszeiger über die Karte, um Beschaffenheit und Ressourcen der Parzelle zu sehen.</p>'}`;
  }

  private renderWorldPanel(): void {
    if (!this.world) return;
    const w = this.world;
    const validation = w.validation ?? worldValidation(w);
    const legend = BIOME_NAMES.map((b) => `
      <div class="legend"><span class="sw" style="background:${BIOME_COLORS[b]}"></span><span>${BIOME_LABELS_DE[b]}</span><span class="n">${w.stats.biomeTiles[b]}</span></div>`).join('');
    const canLand = this.selectedTile !== null && landingSuitability(w, this.selectedTile) > 0;
    el<HTMLDivElement>('panel-content').innerHTML = `
      <h2>Planet ${this.state.system.planets[this.state.selectedPlanetId ?? 0]?.name ?? ''} — Landeplatz wählen</h2>
      <p>Wie das Embark-System: Fahre über die Karte, um Klima, Gelände und Ressourcen eines Tiles zu prüfen, klicke zur Auswahl. Grün = Eignung.</p>
      ${this.state.colonies.length ? `<p>◈ ${this.state.colonies.length} Kolonie(n) auf dieser Welt — Cyan-Symbole auf der Karte. Bestehende Kolonien bleiben beim Landen an neuen Tiles erhalten.</p>` : ''}
      ${(() => {
        const pcs = this.planetColonies();
        if (!pcs.length) return '';
        const routes = planetRoutes(pcs, w.fields.width, w.fields.height);
        const lines = pcs.map((c) => `<div class="colony-entry"><div class="colony-entry-text"><span class="sw" style="background:#22d3ee"></span><span><b>${escapeHtml(c.name)}</b>${c.isCapital ? ' ★ Hauptstadt' : ' (Außenposten)'} · Tile (${c.tileX}, ${c.tileY}) · ${c.gate ? `Tor ${c.gate.count} Zellen · Routen: ${c.routePartners.length}` : 'kein Tor'}</span></div><div class="colony-entry-btns"><button data-open-colony="${c.index}">🏛 Verwalten</button><button data-open-buildplace="${c.index}">🏗 Bauplatz</button></div></div>`).join('');
        return `<h3>Kolonien & Planetennetz</h3>${lines}${routes.length ? `<p>${routes.length} Handelsroute(n) aktiv — Tor-Kolonien tauschen Erz/Güter im Versorgungsnetz (Tag-Tick).</p>` : '<p>Keine Routen: Straße einer Kolonie bis an den lokalen Kartenrand bauen (Tor), dann mit weiteren Tor-Kolonien verbinden.</p>'}`;
      })()}
      <div class="box">
        <h3>Filter</h3>
        <label><input id="chk-suit" type="checkbox" ${this.showSuitability ? 'checked' : ''} /> Eignungs-Overlay</label><br>
        <label><input id="chk-influence" type="checkbox" ${this.showInfluence ? 'checked' : ''} /> Einflussgebiete (3×3)</label><br>
        <label><input id="chk-colonies" type="checkbox" ${this.showColonies ? 'checked' : ''} /> Kolonien &amp; Hauptstadtmarker</label><br>
        <label><input id="chk-routes" type="checkbox" ${this.showRoutes ? 'checked' : ''} /> Handelsrouten</label><br>
        <label><input id="chk-regions" type="checkbox" ${this.showRegions ? 'checked' : ''} /> Regionen (Grenzen &amp; Namen)</label><br>
        <label><input id="chk-pois" type="checkbox" ${this.showPois ? 'checked' : ''} /> POIs (Ruinen, Lager, Außenposten, Landmarken)</label><br>
        <label>Hydrologie:
          <select id="sel-hydro" ${w.hydrology ? '' : 'disabled titled="Bei geladenen Alt-Spielständen nicht verfügbar"'}>
            <option value="off" ${this.hydrologyOverlay === 'off' ? 'selected' : ''}>aus</option>
            <option value="accumulation" ${this.hydrologyOverlay === 'accumulation' ? 'selected' : ''}>Flow Accumulation</option>
            <option value="network" ${this.hydrologyOverlay === 'network' ? 'selected' : ''}>Flussnetz (Strahler)</option>
            <option value="flow" ${this.hydrologyOverlay === 'flow' ? 'selected' : ''}>Fließrichtung</option>
          </select>
        </label>
      </div>
      <div class="box">
        <h3>Zoom</h3>
        <div class="row"><button id="btn-goto-orbit">🛰 Orbit-Ansicht</button></div>
        <div class="row"><button id="btn-zoom-out">Zoom −</button><span id="zoom-level" style="align-self:center">×${this.worldView.getZoom().toFixed(1)}</span><button id="btn-zoom-in">Zoom +</button><button id="btn-zoom-reset">Ansicht zurücksetzen</button></div>
        <p>Mausrad oder Strg+Mausrad = Zoom, Ziehen = Schwenken, Doppelklick = zurücksetzen. Parzellen-Details stehen links.</p>
      </div>
      <div class="row"><button id="btn-land" class="primary" ${canLand ? '' : 'disabled'}>${this.selectedTile !== null && this.state.colonies.some((c) => c.tileIndex === this.selectedTile) ? '🏛 Kolonie verwalten' : 'Hier landen und Kolonie gründen'}</button></div>
      <h3>Weltfakten</h3>
      <div class="kv">
        <span class="k">Größe</span><span class="v">${w.fields.width}×${w.fields.height}</span>
        <span class="k">Versuche / Rejections</span><span class="v">${w.attempts} / ${w.rejectionLog.length}</span>
        <span class="k">Peaks / Vulkane</span><span class="v">${w.peaks.length} / ${w.volcanoes.length}</span>
        <span class="k">Flüsse / Seen</span><span class="v">${w.stats.riverCount} / ${w.lake ? countOnes(w.lake) : 0}</span>
        <span class="k">Subregionen</span><span class="v">${w.stats.subregionCount} (Cap ${w.params.subregionMax})</span>
        <span class="k">Landeplätze</span><span class="v">${validation.landingSites} · beste Eignung ${validation.bestSuitability} · ${validation.landComponentCount} Landmasse(n)</span>
        <span class="k">Preset</span><span class="v">${w.params.title}</span>
      </div>
      ${(() => {
        const pl = this.state.system.planets[this.state.selectedPlanetId ?? 0];
        if (!pl) return '';
        const kd = this.currentPlanetKind();
        const md = PLANET_ZONE_MODIFIERS[kd];
        const modBits: string[] = [];
        (Object.entries(md.demand) as Array<[string, number]>).forEach(([z, v]) => {
          if (v !== 0) modBits.push(`${z === 'RESIDENTIAL' ? 'Wohnen' : z === 'COMMERCIAL' ? 'Gewerbe' : 'Industrie'} ${v > 0 ? '+' : ''}${v}`);
        });
        (Object.entries(md.costFactor) as Array<[string, number]>).forEach(([z, v]) => {
          if (v !== 1) modBits.push(`Kosten ${z === 'RESIDENTIAL' ? 'Wohnen' : z === 'COMMERCIAL' ? 'Gewerbe' : 'Industrie'} ×${v}`);
        });
        if (md.supplyPenalty > 0) modBits.push(`Versorgung −${md.supplyPenalty} (harte Bedingungen)`);
        return `<h3>Planet</h3>
        <div class="kv">
          <span class="k">Typ</span><span class="v">${md.labelDe}</span>
          <span class="k">Temperatur</span><span class="v">${pl.meanTempK} K</span>
          <span class="k">Gravitation</span><span class="v">${pl.gravity} g</span>
          <span class="k">Atmosphäre</span><span class="v">${pl.atmosphere} (${pl.pressureBar} bar)</span>
          <span class="k">Hydrologie / Tektonik</span><span class="v">${pl.hydrology} / ${pl.tectonicActivity}</span>
          <span class="k">Bewohnbarkeit</span><span class="v">${habitabilityScore(pl)} / 100</span>
          <span class="k">Monde</span><span class="v">${pl.moons.length}</span>
        </div>
        ${modBits.length ? `<p><small>Zonen-Modifikatoren: ${modBits.join(' · ')}</small></p>` : ''}`;
      })()}
      <h3>Biome</h3>
      ${legend}
      <div class="row"><button id="btn-copy-params">DF-Parameter kopieren</button></div>`;
    el<HTMLInputElement>('chk-suit').addEventListener('change', (ev) => {
      this.showSuitability = (ev.target as HTMLInputElement).checked;
      this.draw();
    });
    const bindFilter = (id: string, apply: (v: boolean) => void) =>
      document.getElementById(id)?.addEventListener('change', (ev) => { apply((ev.target as HTMLInputElement).checked); this.draw(); });
    bindFilter('chk-influence', (v) => { this.showInfluence = v; });
    bindFilter('chk-colonies', (v) => { this.showColonies = v; });
    bindFilter('chk-routes', (v) => { this.showRoutes = v; });
    bindFilter('chk-regions', (v) => { this.showRegions = v; });
    bindFilter('chk-pois', (v) => { this.showPois = v; });
    const hydroSel = document.getElementById('sel-hydro') as HTMLSelectElement | null;
    hydroSel?.addEventListener('change', (ev) => {
      this.hydrologyOverlay = (ev.target as HTMLSelectElement).value as HydrologyOverlay;
      this.draw();
    });
    this.bindZoomButtons();
    document.querySelectorAll<HTMLButtonElement>('[data-open-colony]').forEach((btn) => {
      btn.addEventListener('click', () => this.selectColony(Number(btn.dataset.openColony)));
    });
    document.querySelectorAll<HTMLButtonElement>('[data-open-buildplace]').forEach((btn) => {
      btn.addEventListener('click', () => this.openBuildPlace(Number(btn.dataset.openBuildplace)));
    });
    document.getElementById('btn-goto-orbit')?.addEventListener('click', () => { this.view = 'orbit'; this.refresh(); });
    const landBtn = document.getElementById('btn-land');
    if (landBtn) landBtn.addEventListener('click', () => this.landSelected());
    el<HTMLButtonElement>('btn-copy-params').addEventListener('click', () => {
      void navigator.clipboard?.writeText(serializeParams(w.params))
        .then(() => this.setStatus('DF-Weltgen-Parameter in Zwischenablage kopiert.'))
        .catch(() => this.setStatus('Kopieren nicht möglich (Browser-Recht).'));
    });
  }

  private updateHoverInfo(): void {
    const host = document.getElementById('tile-info');
    const target = this.view === 'world' ? this.hoverTile : null;
    if (host && target !== null && this.world) host.innerHTML = this.tileInfoHtml(target);
    if (this.view === 'world') this.renderLeftParcelPanel();
    const cellHost = document.getElementById('cell-info');
    if (cellHost && this.view === 'colony' && this.state.local && this.hoverCell) {
      const t = this.state.local.tiles[this.hoverCell.y * this.state.local.width + this.hoverCell.x];
      const b = this.state.colony ? buildingAtCell(this.state.colony, t.x, t.y) : undefined;
      const loc = this.state.local;
      const nearWater = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]
        .some(([dx, dy]) => {
          const nx = t.x + dx, ny = t.y + dy;
          return nx >= 0 && ny >= 0 && nx < loc.width && ny < loc.height
            && loc.tiles[ny * loc.width + nx].water !== 'NONE';
        });
      const decorKind = decorForCell(t, hash01(loc.parentTileIndex, t.x, t.y), nearWater);
      const decorLabel = decorKind ? DECOR_LABELS_DE[decorKind] : '—';
      cellHost.innerHTML = `
        <div class="kv">
          <span class="k">Zelle</span><span class="v">(${t.x}, ${t.y})</span>
          <span class="k">Biom</span><span class="v">${BIOME_LABELS_DE[t.biome]}</span>
          <span class="k">Landschaft</span><span class="v">${decorLabel}</span>
          <span class="k">Oberflächen-Ebene</span><span class="v">${levelLabel(topLevelForTile(t))} (Ansicht: ${levelLabel(this.colonyView.getLevel())})</span>
          <span class="k">Elevation</span><span class="v">${t.elevation}</span>
          <span class="k">Gestein</span><span class="v">${t.rockName}${t.flux ? ' (Flux)' : ''}</span>
          <span class="k">Erzreichtum</span><span class="v">${t.oreRichness} / 100${oreTierFor(t.oreRichness) !== 'none' ? ` (${ORE_TIER_LABELS_DE[oreTierFor(t.oreRichness) as 'low' | 'mid' | 'high']})` : ' (unter Abbau-Schwelle 40)'}</span>
          <span class="k">Besonderheit</span><span class="v">${[t.flux && 'Flux', t.aquifer && 'Aquifer'].filter(Boolean).join(', ') || '—'}</span>
          <span class="k">Gewässer</span><span class="v">${t.water}</span>
          <span class="k">Ökologie</span><span class="v">Boden ${t.fertility ?? '—'}/100 (${ecologyTierDe(t.fertility)}) · Feuchte ${t.moisture ?? '—'}/100 · Wald ${t.forestDensity ?? '—'}/100 (${ecologyTierDe(t.forestDensity)})</span>
          <span class="k">Gebäude</span><span class="v">${b ? BUILDING_DEFS[b.type].labelDe : '—'}</span>
        </div>`;
      this.renderContextBox();
    }
  }

  /** Kontext-Box: Routing am Logistikzentrum, sonst Gebäude-/Zellinfo zur Mausposition. */
  private renderContextBox(): void {
    const host = document.getElementById('context-info');
    if (!host || this.view !== 'colony' || !this.state.local || !this.state.colony) return;
    const c = this.state.colony;
    const hovered = this.hoverCell ? buildingAtCell(c, this.hoverCell.x, this.hoverCell.y) : undefined;
    if (hovered && hovered.type === 'LOGISTICS_HUB') {
      const r = routingOf(c);
      const chk = (id: 'exportOre' | 'exportGoods' | 'exportFood' | 'importOre' | 'importGoods' | 'importFood', label: string) =>
        `<label><input id="route-${id}" type="checkbox" ${r[id] ? 'checked' : ''} /> ${label}</label>`;
      const newChk = (resource: ResourceId, dir: 'export' | 'import', label: string) => {
        const blocked = (dir === 'export' ? r.blockedExport : r.blockedImport) ?? [];
        return `<label><input id="route-${resource}-${dir}" type="checkbox" ${blocked.includes(resource) ? '' : 'checked'} /> ${label}</label>`;
      };
      host.innerHTML = `
        <p><b>Logistikzentrum</b> (${hovered.x}, ${hovered.y}) — ${isStaffed(c, hovered.id) ? 'besetzt: Richtlinien aktiv, Versandmenge verdoppelt (Erz 8 / Güter 6 / Nahrung 8 / sonstige 4 je Tag).' : '⚠ unbesetzt (braucht 1 Personal): Standard-Richtlinien in Basis-Kapazität (Erz 4 / Güter 3 / Nahrung 4 / sonstige 2 je Tag).'}</p>
        <div class="kv">
          <span class="k">Export</span><span class="v">${chk('exportOre', 'Erz')} ${chk('exportGoods', 'Güter')} ${chk('exportFood', 'Nahrung')}</span>
          <span class="k">Import</span><span class="v">${chk('importOre', 'Erz')} ${chk('importGoods', 'Güter')} ${chk('importFood', 'Nahrung')}</span>
          <span class="k">Weitere Waren · Export</span><span class="v">${NEW_TRADE_RESOURCES.map((res) => newChk(res, 'export', RESOURCE_LABELS_DE[res])).join(' ')}</span>
          <span class="k">Weitere Waren · Import</span><span class="v">${NEW_TRADE_RESOURCES.map((res) => newChk(res, 'import', RESOURCE_LABELS_DE[res])).join(' ')}</span>
        </div>
        <p>Bestimmt, welche Waren/Ressourcen diese Kolonie über die Tor-Routen mit anderen Kolonien austauscht.</p>`;
      for (const id of ['exportOre', 'exportGoods', 'exportFood', 'importOre', 'importGoods', 'importFood'] as const) {
        const box = document.getElementById(`route-${id}`) as HTMLInputElement | null;
        box?.addEventListener('change', () => { routingOf(c)[id] = box.checked; });
      }
      for (const res of NEW_TRADE_RESOURCES) {
        for (const dir of ['export', 'import'] as const) {
          const box = document.getElementById(`route-${res}-${dir}`) as HTMLInputElement | null;
          box?.addEventListener('change', () => setResourceRoutingAllowed(c, res, dir, box.checked));
        }
      }
      return;
    }
    if (hovered) {
      const def = BUILDING_DEFS[hovered.type];
      const connected = roadComponents(c).connected.has(hovered.id);
      host.innerHTML = `
        <p><b>${def.labelDe}</b> (${hovered.x}, ${hovered.y}) · ${def.footprintW}×${def.footprintH}</p>
        <p>${def.description}</p>
        <div class="kv">
          <span class="k">Status</span><span class="v">${connected ? 'verbunden ✓' : 'nicht verbunden ⚠ (Straße bauen)'}</span>
          <span class="k">Personal</span><span class="v">${def.populationUse === 0 ? 'passiv (keins nötig)' : isStaffed(c, hovered.id) ? `besetzt (${def.populationUse}) ✓` : `⚠ unbesetzt (braucht ${def.populationUse})`}</span>
        </div>`;
      return;
    }
    if (this.hoverCell && roadAt(c, this.hoverCell.x, this.hoverCell.y)) {
      host.innerHTML = `<p><b>Straße</b> (${this.hoverCell.x}, ${this.hoverCell.y}) — Abriss mit dem Abriss-Werkzeug.</p>`;
      return;
    }
    host.innerHTML = `<p>Zeige mit der Maus auf ein Gebäude — hier erscheinen kontextbezogene Optionen (z. B. Routing am Logistikzentrum).</p>`;
  }

  private renderColonyPanel(): void {
    if (!this.state.local || !this.state.colony) return;
    const c = this.state.colony;
    const e = energyBalance(c);
    const lp = landscapeProfile(this.state.local);
    const waterText = [
      lp.hasRiver && 'Fluss', lp.hasLake && 'See', lp.hasOcean && 'Ozean',
    ].filter(Boolean).join(', ') || '—';
    const notifs = this.notificationsNow();
    const zd = this.state.local ? computeZoneDemand(c, this.state.local, this.currentPlanetKind()) : null;
    const demandRow = (label: string, v: number) => `
      <div class="legend"><span class="sw" style="background:${label.includes('Wohn') ? '#4ade80' : label.includes('Gewerbe') ? '#60a5fa' : '#facc15'}"></span><span>${label}</span><span class="n">${v > 0 ? `+${v}` : v}</span></div>
      <div class="meter" style="margin:2px 0 8px"><div style="width:${Math.round(((v + 100) / 200) * 100)}%"></div></div>`;
    const notifErr = notifs.filter((n) => n.severity === 'error').length;
    const tools: Array<{ id: Tool; label: string; sub: string }> = [
      ...(['COLONY_CENTER', 'OUTPOST', 'MINE', 'POWER_PLANT', 'STORAGE', 'HYDROPONICS', ...NEW_PRODUCTION_TYPES, 'LOGISTICS_HUB'] as BuildingType[]).map((t) => ({
        id: t as Tool,
        label: BUILDING_DEFS[t].labelDe,
        sub: `${BUILDING_DEFS[t].costOre} Erz · ${BUILDING_DEFS[t].costGoods} Güter · ${BUILDING_DEFS[t].footprintW}×${BUILDING_DEFS[t].footprintH}`,
      })),
      ...(() => {
        const pf = PLANET_FOOD_BUILDING[this.currentPlanetKind()];
        return pf ? [{
          id: pf as Tool,
          label: `${BUILDING_DEFS[pf].labelDe} (${PLANET_ZONE_MODIFIERS[this.currentPlanetKind()].labelDe})`,
          sub: `${BUILDING_DEFS[pf].costOre} Erz · ${BUILDING_DEFS[pf].costGoods} Güter · ${BUILDING_DEFS[pf].foodProduce ?? 0} Nahrung/Tag`,
        }] : [];
      })(),
      { id: 'INFO', label: '🔍 Info', sub: 'Gebäude anklicken: Statusfenster' },
      { id: 'ROAD', label: 'Straße', sub: `${ROAD_COST_ORE} Erz/Zelle · verbindet Gebäude` },
      { id: 'ROUTE', label: 'Logistikroute', sub: 'Quelle → Ziel klicken (nur Straßen)' },
      { id: 'DEMOLISH', label: 'Abriss', sub: 'Gebäude/Straßen/Zonen entfernen' },
      { id: 'ZONE_RESIDENTIAL', label: '🏠 Wohnzone', sub: 'Ziehen: Wohngebiet ausweisen (auto. Bebauung)' },
      { id: 'ZONE_COMMERCIAL', label: '🏪 Gewerbezone', sub: 'Ziehen: Gewerbegebiet ausweisen' },
      { id: 'ZONE_INDUSTRIAL', label: '🏭 Industriezone', sub: 'Ziehen: Industriegebiet ausweisen' },
      { id: 'ZONE_CLEAR', label: '🧹 Zone aufheben', sub: 'Ziehen: Zonen wieder freigeben' },
    ];
    const colonySwitch = this.state.colonies.length > 1
      ? `<div class="row">${this.state.colonies.map((rec, i) => `<button data-switch-colony="${i}" class="${i === this.state.activeColonyIndex ? 'selected' : ''}">Kolonie ${i + 1} (${rec.local.parentTileX}, ${rec.local.parentTileY})</button>`).join('')}</div>`
      : '';
    // Gründungsregel: ohne Gründungsgebäude ist nur das Pflicht-Erstgebäude
    // aktiv (Koloniezentrum vor der Hauptstadt, sonst Außenposten).
    const planetCapNow = planetHasColonyCenter(this.state.colonies);
    const foundingReq = foundingRequiredFor(c, planetCapNow);
    if (foundingReq && this.tool !== foundingReq && this.tool in BUILDING_DEFS) { this.tool = foundingReq; this.pendingRotation = 0; }
    const toolDisabled = (id: Tool): boolean => (foundingReq
      ? id !== foundingReq
      : (id === 'COLONY_CENTER' && planetCapNow) || id === 'OUTPOST');
    // Linke Sidebar: Baumenu (alle Gebäudetypen) + Werkzeuge darunter.
    const buildingTools = tools.filter((t) => t.id !== 'ROAD' && t.id !== 'ROUTE' && t.id !== 'DEMOLISH' && t.id !== 'INFO' && !t.id.startsWith('ZONE_'));
    const werkzeuge = tools.filter((t) => t.id === 'ROAD' || t.id === 'ROUTE' || t.id === 'DEMOLISH' || t.id === 'INFO' || t.id.startsWith('ZONE_'));
    const toolDesc = this.tool.startsWith('ZONE_')
      ? 'Ziehen zeichnet die Zone auf freie Landzellen (ohne Straße/Gebäude). Bebaut wird automatisch nach Nachfrage, Versorgung und Straßenanbindung — Wohnhäuser/Gewerbe/Fabriken entstehen über Zonen statt manuell.'
      : this.tool === 'DEMOLISH'
      ? 'Klicke ein Gebäude oder eine Straße zum Abreißen.'
      : this.tool === 'INFO'
        ? 'Klicke ein Gebäude, um Produktion, Bedürfnisse und Status im Fenster zu sehen. (Auch mit Bau-Werkzeug: Klick auf ein bestehendes Gebäude öffnet sein Statusfenster.)'
        : this.tool === 'RAIL'
        ? `Ziehen malt Schienen (${RAIL_COST_ORE} Erz/Zelle, Brücken bis 2 Felder über Fluss/Schlucht). Schienen zählen wie Straßen zur Verbindung.`
        : this.tool === 'ROAD'
        ? `Ziehen malt Straßen (${ROAD_COST_ORE} Erz/Zelle, Brücken bis 2 Felder über Fluss/Schlucht). Nur verbundene Gebäude tauschen Waren aus — ⚠ = nicht verbunden.`
        : this.tool === 'ROUTE'
          ? 'Manuelle Logistikroute: Quelle-Gebäude klicken, dann Ziel-Gebäude. Fahrzeuge fahren ausschließlich auf Straßen.'
          : BUILDING_DEFS[this.tool as BuildingType].description;
    const toolLabelShort: Record<string, string> = {
      INFO: '🔍 Info', ROAD: 'Straße', RAIL: 'Schiene', ROUTE: 'Logistikroute', DEMOLISH: 'Abriss',
      ZONE_RESIDENTIAL: '🏠 Wohnzone', ZONE_COMMERCIAL: '🏪 Gewerbezone', ZONE_INDUSTRIAL: '🏭 Industriezone', ZONE_CLEAR: '🧹 Zone aufheben',
    };
    el<HTMLDivElement>('leftpanel-content').innerHTML = `
      <div class="leftbar-btns">
        <button id="lb-management" class="primary">🏛 Kolonieverwaltung öffnen</button>
        <button id="lb-research">🔬 Forschung</button>
      </div>
      <div class="box" style="margin:0 12px 12px">
        <h3>Auswahl &amp; Kontext</h3>
        <div id="cell-info"><p>Zeige auf eine Zelle der Karte.</p></div>
        <div id="context-info"><p>Zeige mit der Maus auf ein Gebäude — hier erscheinen kontextbezogene Optionen (z. B. Routing am Logistikzentrum).</p></div>
        <div id="routes-list">${(() => {
          const routes = manualRoutes(c);
          if (!routes.length) return '<p>Keine manuellen Routen. Werkzeug „Logistikroute“ (Bauleiste 🛣️): Quelle → Ziel klicken.</p>';
          const label = (id: number): string => {
            const b = c.buildings.find((bb) => bb.id === id);
            return b ? `${BUILDING_DEFS[b.type].labelDe} (${b.x},${b.y})` : `Gebäude #${id} (abgerissen)`;
          };
          return `<h3 style="margin-top:8px">Logistikrouten (manuell)</h3>${routes.map((r) => `<div class="legend"><span class="sw" style="background:#38bdf8"></span>${label(r.fromId)} → ${label(r.toId)} <button data-remove-route="${r.id}">Entfernen</button></div>`).join('')}`;
        })()}</div>
      </div>
`;
    document.getElementById('lb-management')?.addEventListener('click', () => {
      this.view = 'world';
      this.managementOpen = true;
      this.selectedBuildingId = null;
      this.notificationsOpen = false;
      this.refresh();
    });
    document.getElementById('lb-research')?.addEventListener('click', () => {
      this.researchOpen = true;
      this.renderModal();
    });
    const fsNow = foodSupplyInfo(c, this.state.local!, this.tradePreview(this.state.activeColonyIndex ?? 0).food);
    const fsStateTxt = fsNow.rationing ? '🔴 Kritisch — Notrationierung (Verbrauch 50 %)'
      : fsNow.balance > 0 ? '🟢 Ausreichend (Wachstum möglich)'
      : fsNow.balance === 0 ? '🟡 Ausgeglichen (kein Wachstum)'
      : '🟠 Unterversorgung (kein Wachstum, Warnung)';
    const staffNow = staffingSummary(c);
    const unreadNow = notifs.filter((n) => !this.readNotificationIds.has(n.id));
    const planetObj = this.state.system.planets[this.state.selectedPlanetId ?? 0];
    const kindNow = this.currentPlanetKind();
    el<HTMLDivElement>('panel-content').innerHTML = `
      ${colonySwitch ? `<div class="box" style="padding:8px 12px;margin-bottom:0">${colonySwitch}</div>` : ''}
      ${foundingReq ? `<div class="box" style="border-color:var(--accent)"><b>Gründung ausstehend:</b> Zuerst <b>${BUILDING_DEFS[foundingReq].labelDe}</b> bauen (Bauleiste 🌿 oder Verwaltung).</div>` : ''}
      ${zd ? `<div class="box">
        <h3>ZONEN &amp; NACHFRAGE</h3>
        ${demandRow('Wohngebiete (R)', zd.residential)}
        ${demandRow('Gewerbegebiete (C)', zd.commercial)}
        ${demandRow('Industriegebiete (I)', zd.industrial)}
        <p>Versorgung <b>${zd.supplyScore}/100</b> · Wohnraum frei ${zd.freeHousing} · Arbeitsplätze ${zd.jobs} · freie Kolonisten ${zd.freeColonists}<br>
        Planet: ${zd.planetKind} · Energie ${zd.energyNet >= 0 ? '+' : ''}${zd.energyNet} · Nahrung ${zd.foodBalance >= 0 ? '+' : ''}${zd.foodBalance}/Tag<br>
        <small>Zonen über die Bauleiste unten (🏠 Kategorie 6) zeichnen, 🧹 hebt sie auf. Gebäude entstehen automatisch bei Nachfrage &amp; Versorgung.</small></p>
      </div>` : ''}
      ${(() => {
        const ts = this.planetTimeState();
        if (!ts) return '';
        const deg = (ts.axialTiltRad * 180) / Math.PI;
        return `<div class="box">
        <h3>ZEIT &amp; KLIMA</h3>
        <div class="kv">
          <span class="k">Lokale Sonnenzeit</span><span class="v">${ts.isDay ? '☀ Tag' : '🌙 Nacht'} · ${formatLocalHour(ts.localHour)} · Tageslicht ${Math.round(ts.daylight * 100)} %</span>
          <span class="k">Jahreszeit</span><span class="v">${ts.seasonLabel} · Tag ${Math.round(ts.dayOfYear)} · Jahr ${ts.year + 1}</span>
          <span class="k">Sonneneinstrahlung</span><span class="v">×${ts.seasonalFactor.toFixed(2)} · Achsneigung ${deg.toFixed(1)}°</span>
          <span class="k">Rotationsdauer</span><span class="v">${ts.rotationPeriodDays.toFixed(1)} Tage</span>
          <span class="k">Globale Zeit</span><span class="v">Tag ${clockWholeDay(this.currentSimDays())} (${this.speedLevel === 0 ? 'pausiert' : `×${this.speedLevel}`})</span>
        </div>
        <p><small>Tag/Nacht folgt der Planetenrotation, Jahreszeiten folgen Umlaufbahn (Kepler) und Achsneigung. Die Tönung der Karte zeigt Tageslicht und Jahreszeit.</small></p>
      </div>`;
      })()}
      <div class="box">
        <h3>NAHRUNGSVERSORGUNG</h3>
        <div class="kv">
          <span class="k">Vorrat</span><span class="v">${Math.floor(fsNow.stock)} / ${fsNow.capacity}</span>
          <span class="k">Produktion</span><span class="v">+${Math.round(fsNow.production * 10) / 10}/Tag${fsNow.tradeDelta ? ` · Handel ${fsNow.tradeDelta > 0 ? '+' : ''}${fsNow.tradeDelta}` : ''}</span>
          <span class="k">Verbrauch</span><span class="v">${Math.round(fsNow.consumptionEffective * 10) / 10}/Tag${fsNow.rationing ? ` (normal ${fsNow.consumptionNormal})` : ''}</span>
          <span class="k">Bilanz</span><span class="v" style="color:${fsNow.balance > 0 ? 'var(--ok)' : fsNow.balance < 0 ? 'var(--err)' : 'var(--accent)'}">${fsNow.balance > 0 ? '+' : ''}${Math.round(fsNow.balance * 10) / 10}/Tag</span>
          <span class="k">Reichweite</span><span class="v">${fsNow.rangeDays === null ? '∞ (kein Verbrauch)' : `${fsNow.rangeDays} Tage`}</span>
          <span class="k">Zufriedenheit</span><span class="v">${fsNow.satisfaction} %</span>
          <span class="k">Zustand</span><span class="v">${fsNow.rationing ? '🔴 Kritisch (Rationierung)' : fsNow.balance > 0 ? '🟢 Ausreichend' : fsNow.balance === 0 ? '🟡 Ausgeglichen' : '🟠 Unterversorgung'}</span>
        </div>
        <p id="colony-msg" style="margin-top:8px">${this.colonyMsg}</p>
      </div>
`;
    document.querySelectorAll<HTMLButtonElement>('[data-switch-colony]').forEach((btn) => {
      btn.addEventListener('click', () => this.selectColony(Number(btn.dataset.switchColony)));
    });
    document.querySelectorAll<HTMLButtonElement>('[data-remove-route]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const colony = activeColony(this.state)?.colony;
        if (colony && removeManualRoute(colony, Number(btn.dataset.removeRoute))) {
          this.colonyMsg = 'Logistikroute entfernt.';
        }
        this.refresh();
      });
    });
    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.tool = btn.dataset.tool as Tool;
        this.pendingRotation = 0;
        if (this.tool !== 'ROUTE') {
          this.routeSourceId = null;
          this.routeSourceCell = null;
        }
        this.renderPanel();
        this.draw();
      });
    });
    document.getElementById('btn-tick')?.addEventListener('click', () => this.doTick());
    document.getElementById('btn-open-management')?.addEventListener('click', () => {
      this.managementOpen = true;
      this.selectedBuildingId = null;
      this.notificationsOpen = false;
      this.renderModal();
    });
    document.querySelectorAll<HTMLButtonElement>('[data-research]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const colony = this.state.colony;
        const def = RESEARCH_DEFS.find((r) => r.id === btn.dataset.research);
        if (!colony || !def || hasResearch(colony, def.id) || colony.ore < def.costOre || colony.goods < def.costGoods) return;
        colony.ore -= def.costOre;
        colony.goods -= def.costGoods;
        (colony.research ??= []).push(def.id);
        this.colonyMsg = `Technologie erforscht: ${def.labelDe}.`;
        this.refresh();
      }));
    document.getElementById('btn-notifications')?.addEventListener('click', () => {
      this.selectedBuildingId = null;
      this.notificationsOpen = true;
      this.renderModal();
    });
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => this.setSpeed(Number(btn.dataset.speed)));
    });
    this.bindZoomButtons();
    this.bindLevelButtons();
    this.renderContextBox();
    el<HTMLInputElement>('chk-resources').addEventListener('change', (ev) => {
      this.showResourceOverlay = (ev.target as HTMLInputElement).checked;
      this.draw();
    });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function storageCapText(c: GameState['colony']): string {
  if (!c) return '—';
  let cap = BASE_STORAGE_CAPACITY;
  for (const b of c.buildings) cap += BUILDING_DEFS[b.type].storageBonus;
  return String(cap);
}

function countOnes(arr: Uint8Array): number {
  let n = 0;
  for (const v of arr) n += v;
  return n;
}

new App();
