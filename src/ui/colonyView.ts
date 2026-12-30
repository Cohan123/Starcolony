import type { LocalMap, LocalTile } from '../local/localMap';
import {
  BUILDING_DEFS, canPlaceBuilding, footprintCells, roadAt, roadComponents, roadList,
  ROAD_COST_ORE, RAIL_COST_ORE, buildingAtCell, staffedBuildingIds, isUnderConstruction, constructionStage, footprintDimsFor, railList, railAt, isBridgeableCell, canBridgeAt,
  type BuildingType, type ColonyState, type PlacedBuilding,
} from '../colony/simulation';
import { drawTerrainTiles, stackForBiome, WATER_STACK, biomeBaseColor } from './tileset';
import { decorForCell, hash01, hillshade, type DecorKind } from './landscape';
import { GridCamera } from './camera';
import {
  clampLevel, defaultLevel, levelLabel, topLevelForTile, undergroundKind, cellVisibility,
} from './zlevels';
import { gateAnchors } from '../planet/planetNetwork';
import { localTrips, vehiclePose, vehicleVisibleOnLevel, CARGO_COLORS, type VehicleTrip } from './vehicles';
import { oreTierFor, ORE_TIER_COLORS, type OreTier } from './resources';

// Gebäude haben echte Grundflächen (Mine 2×2, Fabrik/Kraftwerk/Lager 4×4,
// Wohnhaus 1×1) und je eigenes Tile-Motiv — Zeichnung unten bei drawBuildingArt.

export interface ColonyViewState {
  hoverCell: { x: number; y: number } | null;
  selectedTool: string; // BuildingType oder 'DEMOLISH'
  /** Ressourcen-Overlay: helle Baken-Ringe um alle abbaubaren Erzzellen. */
  showResourceOverlay: boolean;
  /** Zeit in Sekunden für Fahrzeug-Animation. */
  timeSec: number;
  /** Gewählte Quell-Gebäudezelle beim manuellen Routen-Anlegen (Highlight). */
  routeSource: { x: number; y: number } | null;
  /** Planetweit existiert schon ein Koloniezentrum (Geisterbild für COLONY_CENTER). */
  colonyCenterExists: boolean;
  /** Pflicht-Erstgebäude der aktiven Kolonie (null = Gründung steht, alles erlaubt). */
  foundingRequired?: BuildingType | null;
  /** Aktuelle Bau-Rotation in Vierteldrehungen (R-Taste) für das Geisterbild. */
  pendingRotation?: number;
  /** Tageslicht 0..1 aus der globalen Uhr (sichtbare Tag/Nacht-Tönung). */
  daylight?: number;
  /** Jahreszeitlicher Einstrahlungsfaktor (0,78..1,22) für dezente Klima-Tönung. */
  seasonalFactor?: number;
}

/**
 * Lokale Strategiekarte mit frei platzierbaren Gebäuden. Zoombar (Kamera)
 * und mit Höhen-Ebenen wie in DF: Mausrad blättert die Ebene (−3…+5),
 * Strg+Mausrad zoomt. Auf der Oberflächen-Ebene einer Zelle zeigt die
 * Karte die Landschaft, darunter Gestein (Boden/Stein/Tiefe + Erz/Aquifer),
 * darüber Himmel. Gebäude stehen nur auf der Oberflächen-Ebene.
 */
export class ColonyView {
  private cell = 8;
  private offX = 0;
  private offY = 0;
  private readonly camera = new GridCamera(10);
  private level = 0;
  private lastLocal: LocalMap | null = null;

  zoomAt(px: number, py: number, factor: number): void { this.camera.zoomAt(px, py, factor); }
  panBy(dx: number, dy: number): void { this.camera.panBy(dx, dy); }
  resetCamera(): void { this.camera.reset(); }
  getZoom(): number { return this.camera.getZoom(); }

  getLevel(): number { return this.level; }
  setLevel(z: number): void { this.level = clampLevel(z); }
  levelUp(): void { this.setLevel(this.level + 1); }
  levelDown(): void { this.setLevel(this.level - 1); }

  draw(ctx: CanvasRenderingContext2D, local: LocalMap, colony: ColonyState | null, state: ColonyViewState): void {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const { width: w, height: h } = local;
    ctx.fillStyle = '#05070d';
    ctx.fillRect(0, 0, W, H);
    const view = this.camera.setGrid(local, W, H, w, h);
    this.cell = view.cell;
    this.offX = view.offX;
    this.offY = view.offY;
    if (local !== this.lastLocal) {
      this.lastLocal = local;
      this.level = defaultLevel(local);
    }
    const level = this.level;
    const tops = local.tiles.map((t) => topLevelForTile(t));
    const vis = tops.map((top) => cellVisibility(top, level));
    const onSurface = (i: number): boolean => vis[i] === 'surface';
    // Oberfläche sichtbar (scharf) oder eine Ebene tiefer (neblig, Klippe).
    const showSurface = (i: number): boolean => vis[i] === 'surface' || vis[i] === 'fog';
    const roadSet = new Set(colony ? roadList(colony).map((r) => `${r.x},${r.y}`) : []);
    const railSet = new Set(colony ? railList(colony).map((r) => `${r.x},${r.y}`) : []);
    const transportSet = new Set([...roadSet, ...railSet]);
    const footprintSet = new Set<string>();
    if (colony) {
      for (const b of colony.buildings) {
        for (const c of footprintCells(b.type, b.x, b.y, b.rotation)) footprintSet.add(`${c.x},${c.y}`);
      }
    }
    const connectedSet = colony ? roadComponents(colony).connected : new Set<number>();

    // 1) Basis je Zelle nach Lage zur Ansicht-Ebene:
    //    Oberfläche = Landschafts-Farbfläche, darunter = Gestein
    //    (Boden/Stein/Tiefe, Erz/Aquifer sichtbar), darüber = Himmel.
    // 2) CrunchyTile-Blob-Layer nur auf Oberflächen-Zellen darüber.
    for (let i = 0; i < local.tiles.length; i++) {
      const t = local.tiles[i];
      const px = this.offX + t.x * this.cell, py = this.offY + t.y * this.cell;
      if (vis[i] === 'sky') {
        ctx.fillStyle = '#0b101c';
      } else if (showSurface(i)) {
        // surface + fog (eine Ebene tiefer): Geländerfarbe darunter,
        // der Nebel wird nach den Layern als Schicht darübergelegt.
        ctx.fillStyle = t.water === 'OCEAN' || t.water === 'LAKE' ? '#1d4e89'
          : t.water === 'RIVER' ? '#2f7fc4'
          : biomeBaseColor(t.biome, local.planetKind);
      } else {
        ctx.fillStyle = undergroundColor(t, level, local.parentTileIndex);
      }
      ctx.fillRect(px, py, this.cell, this.cell);
      if (vis[i] === 'underground' && this.cell >= 4) drawUndergroundDetails(ctx, t, px, py, this.cell, local.parentTileIndex);
    }
    drawTerrainTiles(ctx, {
      width: w, height: h, cell: this.cell, offX: this.offX, offY: this.offY,
      stacks: local.tiles.map((t, i) => (!showSurface(i) ? []
        : t.water !== 'NONE' ? WATER_STACK : stackForBiome(t.biome, local.planetKind))),
    });

    // Zonen-Ausweisung (Wohnen grün / Gewerbe blau / Industrie gelb) auf der Oberfläche.
    if (colony?.zones?.length) {
      const zoneColors: Record<string, string> = {
        RESIDENTIAL: 'rgba(74,222,128,', COMMERCIAL: 'rgba(96,165,250,', INDUSTRIAL: 'rgba(250,204,21,',
      };
      const zoneMap = new Map(colony.zones.map((z) => [`${z.x},${z.y}`, z.type] as const));
      for (let i = 0; i < local.tiles.length; i++) {
        if (!showSurface(i)) continue;
        const zt = zoneMap.get(`${local.tiles[i].x},${local.tiles[i].y}`);
        if (!zt) continue;
        const onBuilding = footprintSet.has(`${local.tiles[i].x},${local.tiles[i].y}`);
        ctx.fillStyle = `${zoneColors[zt]}${onBuilding ? 0.16 : 0.38})`;
        ctx.fillRect(this.offX + local.tiles[i].x * this.cell, this.offY + local.tiles[i].y * this.cell, this.cell, this.cell);
      }
    }

    // Straßen (nur Oberfläche/Nebel): Asphalt mit Verbindungsstücken zu
    // Nachbar-Straßen und angrenzenden Gebäude-Grundflächen.
    if (colony && transportSet.size) {
      for (let i = 0; i < local.tiles.length; i++) {
        const t = local.tiles[i];
        if (!showSurface(i) || !roadSet.has(`${t.x},${t.y}`)) continue;
        const px = this.offX + t.x * this.cell, py = this.offY + t.y * this.cell;
        if (isBridgeableCell(local, t.x, t.y)) drawBridgeCell(ctx, t.x, t.y, px, py, this.cell, transportSet, false);
        else drawRoadCell(ctx, t.x, t.y, px, py, this.cell, transportSet, footprintSet, local.parentTileIndex);
      }
      for (let i = 0; i < local.tiles.length; i++) {
        const t = local.tiles[i];
        if (!showSurface(i) || !railSet.has(`${t.x},${t.y}`)) continue;
        const px = this.offX + t.x * this.cell, py = this.offY + t.y * this.cell;
        if (isBridgeableCell(local, t.x, t.y)) drawBridgeCell(ctx, t.x, t.y, px, py, this.cell, transportSet, true);
        else drawRailCell(ctx, t.x, t.y, px, py, this.cell, transportSet);
      }
      // Tor-Anschlüsse: Straßen am Kartenrand = Anschlussstelle zur
      // Planetenoberfläche (cyan Pfeilring je Rand-Zelle).
      const gate = gateAnchors(local, colony);
      if (gate) {
        for (const g of gate.cells) {
          const px = this.offX + g.x * this.cell, py = this.offY + g.y * this.cell;
          drawGateMarker(ctx, g.x, g.y, px, py, this.cell, local.width, local.height);
        }
      }
    }

    // 2b) Höhenrelief: NW-Licht-Schattierung aus dem Elevationsgradienten der
    // lokalen Karte (die Felder stammen vom Landeplatz/`expandLandingTile`).
    for (let i = 0; i < local.tiles.length; i++) {
      const t = local.tiles[i];
      if (t.water !== 'NONE' || !showSurface(i)) continue;
      const shade = hillshade(local, t.x, t.y);
      if (Math.abs(shade) < 0.08) continue;
      ctx.fillStyle = shade > 0
        ? `rgba(255,255,240,${(shade * 0.15).toFixed(3)})`
        : `rgba(10,20,10,${(-shade * 0.2).toFixed(3)})`;
      ctx.fillRect(this.offX + t.x * this.cell, this.offY + t.y * this.cell, this.cell, this.cell);
    }

    // 2c) Landschafts-Deko: Bäume/Felsen/Kristalle/Schilf … — Art und Dichte
    // folgen den Zellenfeldern (Regen, Temperatur, Elevation, Erz, Ufer),
    // deterministisch gehashter Zufall aus dem Eltern-Tile als Seed.
    if (this.cell >= 6) {
      const isWater = (x: number, y: number): boolean =>
        x >= 0 && y >= 0 && x < w && y < h && local.tiles[y * w + x].water !== 'NONE';
      for (let i = 0; i < local.tiles.length; i++) {
        const t = local.tiles[i];
        if (t.water !== 'NONE' || !showSurface(i) || roadSet.has(`${t.x},${t.y}`)) continue;
        const nearWater = isWater(t.x - 1, t.y) || isWater(t.x + 1, t.y)
          || isWater(t.x, t.y - 1) || isWater(t.x, t.y + 1)
          || isWater(t.x - 1, t.y - 1) || isWater(t.x + 1, t.y - 1)
          || isWater(t.x - 1, t.y + 1) || isWater(t.x + 1, t.y + 1);
        const kind = decorForCell(t, hash01(local.parentTileIndex, t.x, t.y), nearWater);
        if (!kind) continue;
        const px = this.offX + t.x * this.cell, py = this.offY + t.y * this.cell;
        drawDecor(ctx, kind, px, py, this.cell, hash01(local.parentTileIndex, t.x, t.y, 1), t.volcanism >= 55, t.rainfall);
      }
    }
    // Ressourcen-Hervorhebung auf der Oberfläche: gestaffelte Erz-Marker
    // (Menge/Farbe nach Reichtum, `resources.ts`) + optionale Baken-Ringe.
    // Unterirdisch zeigen die Gesteins-Details dieselben Stufen.
    for (let i = 0; i < local.tiles.length; i++) {
      const t = local.tiles[i];
      if (!showSurface(i) || t.water !== 'NONE' || roadSet.has(`${t.x},${t.y}`)) continue;
      const tier = oreTierFor(t.oreRichness);
      if (tier === 'none') continue;
      const px = this.offX + t.x * this.cell, py = this.offY + t.y * this.cell;
      if (this.cell >= 5) drawOreMarker(ctx, tier, px, py, this.cell);
      if (state.showResourceOverlay) drawResourceBeacon(ctx, tier, px, py, this.cell);
    }

    // Nebel über Zellen, deren Oberfläche eine Ebene tiefer liegt (Klippe):
    // Das Gelände darunter bleibt zeichnerisch sichtbar, wird aber von einer
    // halbtransparenten Nebelschicht gedämpft statt schwarz zu verschwinden.
    for (let i = 0; i < local.tiles.length; i++) {
      if (vis[i] !== 'fog') continue;
      const t = local.tiles[i];
      const px = this.offX + t.x * this.cell, py = this.offY + t.y * this.cell;
      drawFogCell(ctx, t, px, py, this.cell, local.parentTileIndex);
    }

    // Routen-Quelle markieren (beim manuellen Anlegen gewählt, dann Ziel klicken).
    if (colony && state.routeSource) {
      const sb = buildingAtCell(colony, state.routeSource.x, state.routeSource.y);
      if (sb) {
        const dims = footprintDimsFor(sb.type, sb.rotation);
        const gx = this.offX + sb.x * this.cell, gy = this.offY + sb.y * this.cell;
        ctx.strokeStyle = '#f9a825';
        ctx.lineWidth = 3;
        ctx.strokeRect(gx - 2, gy - 2, dims.w * this.cell + 4, dims.h * this.cell + 4);
        ctx.lineWidth = 1;
        ctx.font = `bold ${Math.max(10, this.cell * 0.9)}px sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#f9a825';
        ctx.fillText('Quelle → Ziel klicken', gx, gy - 4);
      }
    }

    // Geisterbild unter dem Cursor: Straßen-Einzelzelle bzw. Bau-Grundfläche.
    if (colony && state.hoverCell && (state.selectedTool === 'ROAD' || state.selectedTool === 'RAIL')) {
      const hx = state.hoverCell.x, hy = state.hoverCell.y;
      const t = local.tiles[hy * w + hx];
      const bridgeOk = isBridgeableCell(local, hx, hy) ? canBridgeAt(local, hx, hy) : t.water === 'NONE';
      const valid = level === tops[hy * w + hx] && bridgeOk
        && !buildingAtCell(colony, hx, hy) && !roadAt(colony, hx, hy) && !railAt(colony, hx, hy)
        && colony.ore >= (state.selectedTool === 'RAIL' ? RAIL_COST_ORE : ROAD_COST_ORE);
      const gx = this.offX + hx * this.cell, gy = this.offY + hy * this.cell;
      ctx.fillStyle = valid ? 'rgba(124,252,154,0.22)' : 'rgba(255,90,90,0.22)';
      ctx.fillRect(gx, gy, this.cell, this.cell);
      ctx.strokeStyle = valid ? 'rgba(124,252,154,0.95)' : 'rgba(255,90,90,0.95)';
      ctx.lineWidth = 2;
      ctx.strokeRect(gx + 1, gy + 1, this.cell - 2, this.cell - 2);
      ctx.lineWidth = 1;
    } else if (colony && state.hoverCell && state.selectedTool !== 'DEMOLISH') {
      const type = state.selectedTool as BuildingType;
      const def = BUILDING_DEFS[type];
      if (def) {
        const hx = state.hoverCell.x, hy = state.hoverCell.y;
        const rot = state.pendingRotation ?? 0;
        const dims = footprintDimsFor(type, rot);
        const cells = footprintCells(type, hx, hy, rot);
        const inBounds = hx >= 0 && hy >= 0 && hx + dims.w <= w && hy + dims.h <= h;
        const levelOk = inBounds && cells.every((c) => tops[c.y * w + c.x] === level);
        const planetUnique = !(type === 'COLONY_CENTER' && state.colonyCenterExists);
        const foundingOk = !state.foundingRequired || type === state.foundingRequired;
        const valid = inBounds && levelOk && planetUnique && foundingOk
          && canPlaceBuilding(colony, local, type, hx, hy, { planetHasCapital: state.colonyCenterExists, rotation: rot });
        const gx = this.offX + hx * this.cell, gy = this.offY + hy * this.cell;
        const gw2 = dims.w * this.cell, gh2 = dims.h * this.cell;
        ctx.fillStyle = valid ? 'rgba(124,252,154,0.16)' : 'rgba(255,90,90,0.16)';
        ctx.fillRect(gx, gy, gw2, gh2);
        ctx.strokeStyle = valid ? 'rgba(124,252,154,0.9)' : 'rgba(255,90,90,0.9)';
        ctx.lineWidth = 2;
        ctx.strokeRect(gx + 1, gy + 1, gw2 - 2, gh2 - 2);
        ctx.lineWidth = 1;
      }
    }

    if (colony) {
      for (const b of colony.buildings) {
        // Gebäude stehen auf der Oberflächen-Ebene ihrer Ankerzelle.
        if (level !== tops[b.y * w + b.x]) continue;
        const px = this.offX + b.x * this.cell, py = this.offY + b.y * this.cell;
        if (isUnderConstruction(b)) drawConstructionArt(ctx, b, px, py, this.cell);
        else drawBuildingArt(ctx, b, px, py, this.cell);
      }
      // Fahrzeuge auf den Straßen zwischen verbundenen Gebäuden.
      this.drawVehicles(ctx, local, colony, state.timeSec);

      // Warn-Badge: Gebäude ohne Straßenverbindung ODER ohne Personal arbeitet nicht.
      // NACH den Gebäuden zeichnen, sonst malt die Gebäude-Grafik es zu.
      const staffedSet = staffedBuildingIds(colony);
      for (const b of colony.buildings) {
        if (isUnderConstruction(b)) continue; // Baustelle: kein Warn-Badge (Fortschritt zeigt die Baustelle selbst)
        const needsRoad = b.type !== 'POWER_PLANT' && b.type !== 'STORAGE' && b.type !== 'LOGISTICS_HUB' && b.type !== 'COLONY_CENTER' && b.type !== 'OUTPOST';
        const needsWorkers = BUILDING_DEFS[b.type].populationUse > 0;
        if (!needsRoad && !needsWorkers) continue;
        const unstaffed = needsWorkers && !staffedSet.has(b.id);
        const unconnected = needsRoad && !connectedSet.has(b.id);
        if (!unstaffed && !unconnected) continue;
        if (level !== tops[b.y * w + b.x]) continue;
        const def = BUILDING_DEFS[b.type];
        const bw = footprintDimsFor(b.type, b.rotation).w * this.cell;
        const bx = this.offX + b.x * this.cell + bw;
        const by = this.offY + b.y * this.cell;
        const bs = Math.min(22, Math.max(10, this.cell * 1.15));
        drawWarningBadge(ctx, bx - bs - 2, by + 2, bs);
      }
    }

    // Tag/Nacht & Jahreszeit sichtbar machen (Tönung über der Szene, unter
    // Auswahlrahmen/Beschriftung; rein lesend aus globaler Zeit).
    if (state.daylight !== undefined || state.seasonalFactor !== undefined) {
      const Wc = ctx.canvas.width, Hc = ctx.canvas.height;
      if (state.seasonalFactor !== undefined) {
        const f = Math.max(0.7, Math.min(1.3, state.seasonalFactor));
        const warm = f > 1;
        const strength = Math.min(0.12, Math.abs(f - 1) * 0.5);
        ctx.fillStyle = warm ? `rgba(255,170,70,${strength.toFixed(3)})` : `rgba(120,175,255,${strength.toFixed(3)})`;
        ctx.fillRect(0, 0, Wc, Hc);
      }
      if (state.daylight !== undefined) {
        const night = 1 - Math.max(0, Math.min(1, state.daylight));
        if (night > 0.02) {
          ctx.fillStyle = `rgba(8,14,40,${Math.min(0.55, night * 0.5).toFixed(3)})`;
          ctx.fillRect(0, 0, Wc, Hc);
        }
      }
    }

    if (state.hoverCell) {
      const { x, y } = state.hoverCell;
      ctx.strokeStyle = state.selectedTool === 'DEMOLISH' ? '#ff7a7a' : '#ffb454';
      ctx.lineWidth = 2;
      ctx.strokeRect(this.offX + x * this.cell - 0.5, this.offY + y * this.cell - 0.5, this.cell + 1, this.cell + 1);
      ctx.lineWidth = 1;
    }

    ctx.fillStyle = '#8fa3c4';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'left';
    const zoomTxt = this.camera.getZoom() > 1.01 ? ` · Zoom ×${this.camera.getZoom().toFixed(1)}` : '';
    ctx.fillText(`Lokale Karte ${w}×${h} — Eltern-Tile (${local.parentTileX}, ${local.parentTileY}) · ${levelLabel(level)}${zoomTxt}`, 12, 16);
  }

  private tripsCache: { key: string; trips: VehicleTrip[] } | null = null;

  private drawVehicles(
    ctx: CanvasRenderingContext2D, local: LocalMap, colony: ColonyState, timeSec: number,
  ): void {
    if (this.cell < 3) return;
    const key = `${colony.buildings.map((b) => `${b.id}:${b.type}@${b.x},${b.y}`).join('|')}#${(colony.roads ?? []).map((r) => `${r.x},${r.y}`).sort().join('|')}#${(colony.manualRoutes ?? []).map((r) => `${r.fromId}>${r.toId}`).join('|')}`;
    if (!this.tripsCache || this.tripsCache.key !== key) {
      this.tripsCache = { key, trips: localTrips(colony, local) };
    }
    for (const trip of this.tripsCache.trips) {
      const pose = vehiclePose(trip, timeSec);
      // Bodenfahrzeuge nur auf ihrer Boden-Ebene sichtbar (nicht im Nebel/Himmel/Untergrund).
      if (!vehicleVisibleOnLevel(pose, local, this.level)) continue;
      const x = this.offX + pose.x * this.cell;
      const y = this.offY + pose.y * this.cell;
      drawTruck(ctx, x, y, pose.dirX, pose.dirY, this.cell, CARGO_COLORS[trip.kind], pose.loaded);
    }
  }

  cellAt(px: number, py: number, local: LocalMap): { x: number; y: number } | null {
    const x = Math.floor((px - this.offX) / this.cell);
    const y = Math.floor((py - this.offY) / this.cell);
    if (x < 0 || y < 0 || x >= local.width || y >= local.height) return null;
    return { x, y };
  }
}

// --- Untergrund zeichnen (unterhalb der Oberflächen-Ebene einer Zelle) ---

const UNDERGROUND_PALETTES: Record<'soil' | 'stone' | 'deep', readonly string[]> = {
  soil: ['#7a5a38', '#6e5233', '#85633d'],
  stone: ['#6e737a', '#666c73', '#787e85'],
  deep: ['#44484f', '#3d4148', '#4c5058'],
};

/** Gesteinsfarbe nach Tiefe (Boden/Stein/Tiefengestein) + deterministischer Variation. */
function undergroundColor(t: LocalTile, level: number, seed: number): string {
  const kind = undergroundKind(t, level);
  const palette = UNDERGROUND_PALETTES[kind];
  const idx = Math.min(palette.length - 1, Math.floor(hash01(seed, t.x, t.y, 7) * palette.length));
  return palette[idx];
}

/** Erz (Bernstein/Kristall) und Aquifer-Wasser als Tupfer im Gestein. */
function drawUndergroundDetails(
  ctx: CanvasRenderingContext2D, t: LocalTile, px: number, py: number, s: number, seed: number,
): void {
  const hx = hash01(seed, t.x, t.y, 11);
  const tier = oreTierFor(t.oreRichness);
  if (tier === 'high') {
    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(px + s * (0.25 + hx * 0.4), py + s * 0.3, Math.max(1.5, s * 0.16), Math.max(1.5, s * 0.3));
    ctx.fillStyle = '#67e8f9';
    ctx.fillRect(px + s * (0.4 + hx * 0.3), py + s * 0.5, Math.max(1, s * 0.1), Math.max(1, s * 0.2));
  } else if (tier !== 'none') {
    ctx.fillStyle = ORE_TIER_COLORS[tier];
    ctx.globalAlpha = tier === 'mid' ? 0.95 : 0.8;
    ctx.beginPath();
    ctx.arc(px + s * (0.3 + hx * 0.4), py + s * 0.5, Math.max(1, s * (tier === 'mid' ? 0.16 : 0.1)), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (t.aquifer) {
    ctx.fillStyle = 'rgba(96,180,255,0.75)';
    ctx.fillRect(px + s * (0.15 + hx * 0.2), py + s * 0.65, Math.max(1, s * 0.14), Math.max(1, s * 0.09));
    ctx.fillRect(px + s * (0.55 + hx * 0.25), py + s * 0.3, Math.max(1, s * 0.12), Math.max(1, s * 0.08));
  }
}

/** Top-Down-Truck in Fahrtrichtung: Körper, Kabine, Frachtfarbe (beladen) / grau (leer). */
function drawTruck(
  ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number,
  cell: number, cargoColor: string, loaded: boolean,
): void {
  const len = cell * 1.3, wid = cell * 0.55;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(x + cell * 0.08, y + cell * 0.14, len * 0.45, wid * 0.42, Math.atan2(dy, dx), 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(dy, dx));
  // Fahrgestell
  frect(ctx, -len / 2, -wid / 2, len, wid, '#37474f');
  // Kabine vorn
  frect(ctx, len * 0.18, -wid * 0.42, len * 0.3, wid * 0.84, '#78909c');
  frect(ctx, len * 0.36, -wid * 0.3, len * 0.1, wid * 0.6, '#b0d4e8');
  // Frachtcontainer hinten
  const cargo = loaded ? cargoColor : '#546e7a';
  frect(ctx, -len * 0.48, -wid * 0.4, len * 0.58, wid * 0.8, cargo);
  if (loaded) frect(ctx, -len * 0.48, -wid * 0.08, len * 0.58, wid * 0.16, 'rgba(255,255,255,0.35)');
  // Räder
  ctx.fillStyle = '#10151a';
  for (const [wx, wy] of [[-0.3, -0.52], [-0.05, -0.52], [0.3, -0.52], [-0.3, 0.52], [-0.05, 0.52], [0.3, 0.52]] as const) {
    ctx.beginPath();
    ctx.arc(len * wx, wid * wy, Math.max(1, wid * 0.14), 0, Math.PI * 2);
    ctx.fill();
  }
  // Scheinwerfer
  blob(ctx, len * 0.5, -wid * 0.25, Math.max(1, wid * 0.07), '#fff9c4');
  blob(ctx, len * 0.5, wid * 0.25, Math.max(1, wid * 0.07), '#fff9c4');
  ctx.restore();
}

/** Nebeldecke einer Zelle eine Ebene unter der Ansicht: Milchschicht + weiche Flecken. */
function drawFogCell(
  ctx: CanvasRenderingContext2D, t: LocalTile, px: number, py: number, s: number, seed: number,
): void {
  const h1 = hash01(seed, t.x, t.y, 21);
  const h2 = hash01(seed, t.x, t.y, 22);
  const a = 0.42 + h1 * 0.18;
  ctx.fillStyle = `rgba(169,189,207,${a.toFixed(3)})`;
  ctx.fillRect(px, py, s, s);
  ctx.fillStyle = `rgba(216,231,244,${(a * 0.55).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(px + s * (0.3 + h2 * 0.3), py + s * (0.32 + h1 * 0.3), s * 0.36, s * 0.17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(px + s * (0.68 - h1 * 0.25), py + s * (0.62 + h2 * 0.22), s * 0.3, s * 0.14, 0, 0, Math.PI * 2);
  ctx.fill();
}

// --- Gebäude-Tilesets: je Typ ein unverwechselbares Motiv über der Grundfläche ---
// Alle Koordinaten relativ zur Fußabdruck-Rechtecks (x,y,w,h in Canvas-Pixeln),
// dadurch bei jedem Zoom scharf. Anker = oben-links.

function frect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function fpoly(ctx: CanvasRenderingContext2D, pts: Array<readonly [number, number]>, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fill();
}

function hazardStrip(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const n = 8;
  for (let i = 0; i < n; i++) frect(ctx, x + (w / n) * i, y, w / n, h, i % 2 ? '#263238' : '#f9a825');
}

function fring(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, lw: number): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1;
}

/** Abgeschrägte SciFi-Plattform unter Großgebäuden, mit Ecklichtern. */
function basePad(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const c = Math.min(w, h) * 0.12;
  fpoly(ctx, [
    [x + c, y], [x + w - c, y], [x + w, y + c], [x + w, y + h - c],
    [x + w - c, y + h], [x + c, y + h], [x, y + h - c], [x, y + c],
  ], '#2f3942');
  const r = Math.max(1, Math.min(w, h) * 0.022);
  for (const [fx, fy] of [[0.06, 0.06], [0.94, 0.06], [0.06, 0.94], [0.94, 0.94]] as const) {
    blob(ctx, x + fx * w, y + fy * h, r, '#22d3ee');
  }
}

/** Baustelle je Stufe: 0 Bodenplatten, 1 Grundgerüst (Pfosten+Balken), 2 Rohbau (Wand/Dach ohne Details) + Fortschrittsbalken. */
function drawConstructionArt(ctx: CanvasRenderingContext2D, b: PlacedBuilding, px: number, py: number, cell: number): void {
  const def = BUILDING_DEFS[b.type];
  const dims = footprintDimsFor(b.type, b.rotation);
  const w = dims.w * cell, h = dims.h * cell;
  const stage = constructionStage(b);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(px + w / 2, py + h * 0.93, w * 0.48, h * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  const X = (f: number): number => px + f * w;
  const Y = (f: number): number => py + f * h;
  basePad(ctx, X(0.02), Y(0.02), w * 0.96, h * 0.96);
  if (stage === 0) {
    // Bodenplatten: helle Platte je Zelle mit Fugen + Eckmarken
    frect(ctx, X(0.08), Y(0.08), w * 0.84, h * 0.84, '#5b6b7a');
    ctx.strokeStyle = 'rgba(20,28,36,0.8)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < dims.w; i++) { ctx.moveTo(X(0.08 + (0.84 * i) / dims.w), Y(0.08)); ctx.lineTo(X(0.08 + (0.84 * i) / dims.w), Y(0.92)); }
    for (let j = 1; j < dims.h; j++) { ctx.moveTo(X(0.08), Y(0.08 + (0.84 * j) / dims.h)); ctx.lineTo(X(0.92), Y(0.08 + (0.84 * j) / dims.h)); }
    ctx.stroke();
    for (const [fx, fy] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]] as const) {
      blob(ctx, X(fx), Y(fy), Math.max(1.5, w * 0.02), '#ffb454');
    }
  } else if (stage === 1) {
    // Grundgerüst: Platte + Pfosten an den Ecken/Kanten + Rahmenbalken + Verstrebungen
    frect(ctx, X(0.08), Y(0.08), w * 0.84, h * 0.84, '#4b5a68');
    ctx.strokeStyle = '#aebfd0';
    ctx.lineWidth = Math.max(1.5, w * 0.028);
    ctx.strokeRect(X(0.14), Y(0.14), w * 0.72, h * 0.72);
    ctx.lineWidth = Math.max(1, w * 0.016);
    ctx.beginPath();
    ctx.moveTo(X(0.14), Y(0.14)); ctx.lineTo(X(0.86), Y(0.86));
    ctx.moveTo(X(0.86), Y(0.14)); ctx.lineTo(X(0.14), Y(0.86));
    ctx.stroke();
    for (const [fx, fy] of [[0.14, 0.14], [0.5, 0.14], [0.86, 0.14], [0.14, 0.5], [0.86, 0.5], [0.14, 0.86], [0.5, 0.86], [0.86, 0.86]] as const) {
      frect(ctx, X(fx) - w * 0.018, Y(fy) - h * 0.018, w * 0.036, h * 0.036, '#78909c');
    }
    ctx.lineWidth = 1;
  } else {
    // Rohbau: Wandblock mit Dachplatte, dunkle Öffnung, keine Systeme/Details
    frect(ctx, X(0.1), Y(0.1), w * 0.8, h * 0.8, '#546e7a');
    frect(ctx, X(0.16), Y(0.16), w * 0.68, h * 0.68, '#607d8b');
    frect(ctx, X(0.4), Y(0.62), w * 0.2, h * 0.24, '#263238'); // Toröffnung
    frect(ctx, X(0.2), Y(0.22), w * 0.14, h * 0.12, '#37474f'); // Fensterrohbau
    frect(ctx, X(0.66), Y(0.22), w * 0.14, h * 0.12, '#37474f');
    hazardStrip(ctx, X(0.08), Y(0.93), w * 0.84, h * 0.035);
  }
  // Fortschrittsbalken (fertiger Anteil der Bauzeit)
  const total = Math.max(1, def.buildDays);
  const done = Math.min(1, Math.max(0, 1 - (b.constructionRemaining ?? 0) / total));
  const bw = w * 0.8, bx = px + (w - bw) / 2, by = py + h - Math.max(4, h * 0.07);
  ctx.fillStyle = 'rgba(10,15,28,0.85)';
  ctx.fillRect(bx - 1, by - 1, bw + 2, Math.max(4, h * 0.07) + 2);
  ctx.fillStyle = '#ffb454';
  ctx.fillRect(bx, by, bw * done, Math.max(3, h * 0.07));
}

/** Exportiert für Vorschaubilder (Baumenü-Kacheln in der Kolonieverwaltung). */
export function drawBuildingArt(ctx: CanvasRenderingContext2D, b: PlacedBuilding, px: number, py: number, cell: number): void {
  const def = BUILDING_DEFS[b.type];
  const dims = footprintDimsFor(b.type, b.rotation);
  const w = dims.w * cell, h = dims.h * cell;
  // Bodenschatten unter der Grundfläche.
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(px + w / 2, py + h * 0.93, w * 0.48, h * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  const X = (f: number): number => px + f * w;
  const Y = (f: number): number => py + f * h;
  switch (b.type) {
    case 'FACTORY': {
      // Top-Down: Dach-Panelraster (Helligkeit je Panel per Gebäude-Hash),
      // leuchtende Oberlicht-Bänder, Abluft-Stapel + Silo als Kreise.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
        ctx.save();
        ctx.globalAlpha = 0.88 + hash01(b.id, col, row, 31) * 0.12;
        frect(ctx, X(0.1 + col * 0.2), Y(0.12 + row * 0.19), w * 0.185, h * 0.175, '#5b6b7a');
        ctx.restore();
      }
      frect(ctx, X(0.12), Y(0.3), w * 0.76, h * 0.05, '#22d3ee');
      frect(ctx, X(0.12), Y(0.62), w * 0.76, h * 0.05, '#22d3ee');
      frect(ctx, X(0.12), Y(0.325), w * 0.76, h * 0.018, '#cffafe');
      frect(ctx, X(0.12), Y(0.645), w * 0.76, h * 0.018, '#cffafe');
      for (const [fx, fy] of [[0.24, 0.24], [0.76, 0.24]] as const) {
        blob(ctx, X(fx), Y(fy), w * 0.07, '#78909c');
        blob(ctx, X(fx), Y(fy), w * 0.038, '#1c242c');
        blob(ctx, X(fx), Y(fy), w * 0.018, '#455a64');
      }
      blob(ctx, X(0.8), Y(0.74), w * 0.09, '#90a4ae');
      fring(ctx, X(0.8), Y(0.74), w * 0.065, '#607d8b', Math.max(1, w * 0.012));
      blob(ctx, X(0.8), Y(0.74), w * 0.03, '#37474f');
      for (const fx of [0.16, 0.3, 0.44]) blob(ctx, X(fx), Y(0.82), Math.max(1, w * 0.016), '#f9a825');
      hazardStrip(ctx, X(0.06), Y(0.93), w * 0.88, h * 0.035);
      break;
    }
    case 'POWER_PLANT': {
      // Top-Down Fusionsreaktor: Kühlfinnen radial, konzentrische Ringe,
      // Glow-Kern; Sekundär-Kuppel per Leitung angebunden, Solarfeld.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      const cx = X(0.36), cy = Y(0.48);
      ctx.save(); ctx.globalAlpha = 0.3; blob(ctx, cx, cy, w * 0.32, '#22d3ee'); ctx.restore();
      ctx.fillStyle = '#546e7a';
      for (let i = 0; i < 8; i++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((i * Math.PI) / 4);
        ctx.fillRect(w * 0.24, -h * 0.032, w * 0.13, h * 0.064);
        ctx.restore();
      }
      blob(ctx, cx, cy, w * 0.26, '#455a64');
      blob(ctx, cx, cy, w * 0.2, '#00897b');
      blob(ctx, cx, cy, w * 0.13, '#22d3ee');
      blob(ctx, cx, cy, w * 0.055, '#ffffff');
      fring(ctx, cx, cy, w * 0.26, '#263238', Math.max(1, w * 0.014));
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 8;
        blob(ctx, cx + Math.cos(a) * w * 0.23, cy + Math.sin(a) * w * 0.23, Math.max(1, w * 0.018), '#cffafe');
      }
      // Leitung Reaktor -> Kuppel (dunkles Kabel, cyan Seele)
      ctx.strokeStyle = '#263238';
      ctx.lineWidth = Math.max(1.5, w * 0.045);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(X(0.8), Y(0.28)); ctx.stroke();
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = Math.max(1, w * 0.014);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(X(0.8), Y(0.28)); ctx.stroke();
      ctx.lineWidth = 1;
      // Kuppel von oben
      blob(ctx, X(0.8), Y(0.28), w * 0.11, '#26a69a');
      fring(ctx, X(0.8), Y(0.28), w * 0.085, '#00695c', Math.max(1, w * 0.012));
      ctx.save(); ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.ellipse(X(0.77), Y(0.25), w * 0.035, h * 0.02, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      // Solar-Paneele (von oben: dunkelblaue Rasterfelder)
      for (let i = 0; i < 3; i++) {
        frect(ctx, X(0.6 + i * 0.12), Y(0.76), w * 0.1, h * 0.13, '#1565c0');
        frect(ctx, X(0.6 + i * 0.12), Y(0.815), w * 0.1, h * 0.012, '#90caf9');
      }
      frect(ctx, X(0.08), Y(0.84), w * 0.3, h * 0.08, '#37474f');
      for (const fx of [0.12, 0.2, 0.28]) blob(ctx, X(fx), Y(0.88), Math.max(1, w * 0.014), '#ffb74d');
      hazardStrip(ctx, X(0.06), Y(0.93), w * 0.88, h * 0.035);
      break;
    }
    case 'STORAGE': {
      // Top-Down: Hallendach mit Nähte + Lüfterboxen links, Containerfeld
      // rechts (Container von oben = gerippte Rechtecke), Fahrspur unten.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.08), Y(0.1), w * 0.54, h * 0.64, '#5b6b7a');
      for (let i = 0; i < 5; i++) frect(ctx, X(0.08), Y(0.2 + i * 0.12), w * 0.54, h * 0.014, '#455a64');
      frect(ctx, X(0.08), Y(0.38), w * 0.54, h * 0.03, '#78909c'); // Firstlinie
      frect(ctx, X(0.14), Y(0.2), w * 0.2, h * 0.07, '#1565c0');  // Solarstreifen auf dem Dach
      for (const [fx, fy] of [[0.2, 0.55], [0.48, 0.55]] as const) {
        frect(ctx, X(fx - 0.05), Y(fy - 0.05), w * 0.1, h * 0.1, '#455a64');
        blob(ctx, X(fx), Y(fy), w * 0.028, '#263238');
        ctx.strokeStyle = '#90a4ae';
        ctx.lineWidth = Math.max(1, w * 0.008);
        ctx.beginPath();
        ctx.moveTo(X(fx - 0.04), Y(fy)); ctx.lineTo(X(fx + 0.04), Y(fy));
        ctx.moveTo(X(fx), Y(fy - 0.04)); ctx.lineTo(X(fx), Y(fy + 0.04));
        ctx.stroke();
      }
      // Containerfeld rechts: drei Container mit Rippen, Bay-Markierung
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = Math.max(1, w * 0.01);
      ctx.strokeRect(X(0.67), Y(0.07), w * 0.27, h * 0.72);
      const containers: Array<[string, string]> = [['#ef6c00', '#bf360c'], ['#1565c0', '#0d47a1'], ['#00897b', '#00695c']];
      containers.forEach(([main, rib], idx) => {
        const cy0 = 0.1 + idx * 0.23;
        frect(ctx, X(0.7), Y(cy0), w * 0.21, h * 0.17, main);
        for (const fx of [0.75, 0.8, 0.85]) frect(ctx, X(fx), Y(cy0), w * 0.014, h * 0.17, rib);
        frect(ctx, X(0.705), Y(cy0 + 0.012), w * 0.03, h * 0.03, '#ffffff');
      });
      // Fahrspur mit Mittellinie unten
      frect(ctx, X(0.08), Y(0.84), w * 0.86, h * 0.09, '#37474f');
      for (let i = 0; i < 6; i++) frect(ctx, X(0.12 + i * 0.14), Y(0.88), w * 0.08, h * 0.014, '#f9a825');
      hazardStrip(ctx, X(0.06), Y(0.95), w * 0.88, h * 0.03);
      break;
    }
    case 'HABITAT': {
      // Top-Down Kuppel-Habitat: Ringfundament, Kuppel mit Lichtreflex +
      // Panelbögen, Leuchtfenster im unteren Bogen, Schleuse nach Süden.
      blob(ctx, X(0.5), Y(0.5), w * 0.44, '#39424d');
      blob(ctx, X(0.5), Y(0.5), w * 0.35, '#90a4ae');
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.ellipse(X(0.42), Y(0.4), w * 0.14, h * 0.09, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = '#607d8b';
      ctx.lineWidth = Math.max(1, w * 0.025);
      ctx.beginPath(); ctx.arc(X(0.5), Y(0.5), w * 0.26, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
      ctx.beginPath(); ctx.arc(X(0.5), Y(0.5), w * 0.18, Math.PI * 0.1, Math.PI * 0.9); ctx.stroke();
      ctx.lineWidth = 1;
      for (const deg of [50, 90, 130]) {
        const a = (deg * Math.PI) / 180;
        blob(ctx, X(0.5) + Math.cos(a) * w * 0.28, Y(0.5) + Math.sin(a) * w * 0.28, Math.max(1, w * 0.032), '#ffd54f');
      }
      frect(ctx, X(0.42), Y(0.8), w * 0.16, h * 0.15, '#37474f');
      frect(ctx, X(0.45), Y(0.8), w * 0.1, h * 0.03, '#22d3ee');
      blob(ctx, X(0.5), Y(0.22), Math.max(1, w * 0.03), '#22d3ee'); // Antennen-Spitze
      break;
    }
    case 'OUTPOST': {
      // Top-Down Außenposten: kleiner Kommandoposten (Silberkuppel mit
      // Cyanring, Mast + zwei Ecklichter) — bewusst bescheidener als das
      // Koloniezentrum (Goldring), aber gleiche Bau-Familie.
      basePad(ctx, X(0.04), Y(0.04), w * 0.92, h * 0.92);
      const ocx = X(0.5), ocy = Y(0.5);
      frect(ctx, X(0.2), Y(0.2), w * 0.6, h * 0.6, '#546e7a');
      blob(ctx, ocx, ocy, w * 0.24, '#90a4ae');
      fring(ctx, ocx, ocy, w * 0.24, '#22d3ee', Math.max(1, w * 0.02));
      blob(ctx, ocx, ocy, w * 0.06, '#263238');
      blob(ctx, ocx, ocy, Math.max(1, w * 0.025), '#22d3ee');
      frect(ctx, X(0.08), Y(0.08), w * 0.1, h * 0.1, '#37474f');
      frect(ctx, X(0.82), Y(0.82), w * 0.1, h * 0.1, '#37474f');
      blob(ctx, X(0.13), Y(0.13), Math.max(1, w * 0.02), '#22d3ee');
      blob(ctx, X(0.87), Y(0.87), Math.max(1, w * 0.02), '#22d3ee');
      break;
    }
    case 'COLONY_CENTER': {
      // Top-Down Koloniezentrum (Hauptstadt): achteckige Kommandoplattform,
      // große Kuppel mit Goldring + Lichtreflex, Antennenmast mit Leuchte,
      // Eckpylonen und Nord/Süd-Andockpads.
      basePad(ctx, X(0.02), Y(0.02), w * 0.96, h * 0.96);
      const ccx = X(0.5), ccy = Y(0.5);
      // Achteck-Ringfundament
      ctx.fillStyle = '#546e7a';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + Math.PI / 8;
        const px2 = ccx + Math.cos(a) * w * 0.38;
        const py2 = ccy + Math.sin(a) * w * 0.38;
        if (i === 0) ctx.moveTo(px2, py2); else ctx.lineTo(px2, py2);
      }
      ctx.closePath(); ctx.fill();
      // Kuppel mit Goldring
      blob(ctx, ccx, ccy, w * 0.3, '#90a4ae');
      fring(ctx, ccx, ccy, w * 0.3, '#f9a825', Math.max(1, w * 0.02));
      fring(ctx, ccx, ccy, w * 0.22, '#607d8b', Math.max(1, w * 0.012));
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.ellipse(ccx - w * 0.07, ccy - w * 0.09, w * 0.11, h * 0.07, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      // Zentraler Mast mit Leuchtspitze
      blob(ctx, ccx, ccy, w * 0.07, '#263238');
      blob(ctx, ccx, ccy, Math.max(1, w * 0.028), '#22d3ee');
      ctx.strokeStyle = 'rgba(34,211,238,0.5)';
      ctx.lineWidth = Math.max(1, w * 0.008);
      ctx.beginPath(); ctx.arc(ccx, ccy, w * 0.13, -0.7, 0.8); ctx.stroke();
      ctx.lineWidth = 1;
      // Eckpylonen mit Cyan-Lichtern
      for (const [fx, fy] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]] as const) {
        frect(ctx, X(fx - 0.045), Y(fy - 0.045), w * 0.09, h * 0.09, '#37474f');
        blob(ctx, X(fx), Y(fy), Math.max(1, w * 0.02), '#22d3ee');
      }
      // Andockpads Nord/Süd (Landemarkierung)
      for (const fy of [0.04, 0.88]) {
        frect(ctx, X(0.38), Y(fy), w * 0.24, h * 0.08, '#263238');
        frect(ctx, X(0.47), Y(fy + 0.02), w * 0.06, h * 0.04, '#f9a825');
      }
      break;
    }
    case 'LOGISTICS_HUB': {
      // Top-Down Logistikzentrum: zentrale Drehscheibe (Ring + Kern),
      // vier Andock-Arme, Containerstapel an den Ecken, Leitlichter.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      const cx = X(0.5), cy = Y(0.5);
      // Andock-Arme (N/O/S/W)
      frect(ctx, X(0.44), Y(0.05), w * 0.12, h * 0.2, '#455a64');
      frect(ctx, X(0.44), Y(0.75), w * 0.12, h * 0.2, '#455a64');
      frect(ctx, X(0.05), Y(0.44), w * 0.2, h * 0.12, '#455a64');
      frect(ctx, X(0.75), Y(0.44), w * 0.2, h * 0.12, '#455a64');
      // Drehscheibe
      blob(ctx, cx, cy, w * 0.26, '#37474f');
      fring(ctx, cx, cy, w * 0.21, '#22d3ee', Math.max(1, w * 0.014));
      blob(ctx, cx, cy, w * 0.11, '#00897b');
      blob(ctx, cx, cy, w * 0.045, '#ffffff');
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        blob(ctx, cx + Math.cos(a) * w * 0.21, cy + Math.sin(a) * w * 0.21, Math.max(1, w * 0.018), '#f9a825');
      }
      // Containerstapel in den Ecken (orange/blau/teal, gerippt)
      const stacks: Array<[number, number, string, string]> = [
        [0.07, 0.07, '#ef6c00', '#bf360c'], [0.78, 0.07, '#1565c0', '#0d47a1'],
        [0.07, 0.78, '#00897b', '#00695c'], [0.78, 0.78, '#ef6c00', '#bf360c'],
      ];
      for (const [fx, fy, main, rib] of stacks) {
        frect(ctx, X(fx), Y(fy), w * 0.15, h * 0.15, main);
        frect(ctx, X(fx + 0.02), Y(fy + 0.02), w * 0.03, h * 0.11, rib);
        frect(ctx, X(fx + 0.07), Y(fy + 0.02), w * 0.03, h * 0.11, rib);
        frect(ctx, X(fx + 0.12), Y(fy + 0.02), w * 0.03, h * 0.11, rib);
        frect(ctx, X(fx), Y(fy), w * 0.15, h * 0.02, 'rgba(255,255,255,0.35)');
      }
      // Radar-/Kommunikationsmast im Zentrum links-oben
      blob(ctx, X(0.18), Y(0.22), w * 0.035, '#90a4ae');
      blob(ctx, X(0.18), Y(0.22), Math.max(1, w * 0.014), '#22d3ee');
      ctx.strokeStyle = 'rgba(34,211,238,0.5)';
      ctx.lineWidth = Math.max(1, w * 0.008);
      ctx.beginPath(); ctx.arc(X(0.18), Y(0.22), w * 0.07, -0.6, 0.9); ctx.stroke();
      ctx.lineWidth = 1;
      break;
    }
    case 'HYDROPONICS':
    case 'GEO_HYDRO':
    case 'CLIMATE_GREENHOUSE':
    case 'FARM':
    case 'ALGAE_FARM':
    case 'THERMAL_GREENHOUSE': {
      // Top-Down Gewächshaus: Glasdach, zwei Pflanzrinnen mit LED-Zeilen,
      // Wassertank-Rondell, Leitungen.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.08), Y(0.1), w * 0.62, h * 0.8, '#9fb8a4');
      // zwei Rinnen (hellgrüne Becken) mit Pflanzen-Row
      for (const ry of [0.18, 0.56]) {
        frect(ctx, X(0.13), Y(ry), w * 0.52, h * 0.28, '#2e7d46');
        frect(ctx, X(0.13), Y(ry), w * 0.52, h * 0.045, '#7cc47f');
        for (let i = 0; i < 5; i++) {
          blob(ctx, X(0.19 + i * 0.1), Y(ry + 0.15), w * 0.028, '#a5d6a7');
          blob(ctx, X(0.24 + i * 0.1), Y(ry + 0.12), w * 0.02, '#c8e6c9');
        }
        // LED-Streifen (magenta) über der Rinne
        frect(ctx, X(0.13), Y(ry - 0.03), w * 0.52, h * 0.025, '#e040fb');
      }
      // Glas-Sparren
      ctx.strokeStyle = 'rgba(220,240,230,0.5)';
      ctx.lineWidth = Math.max(1, w * 0.01);
      ctx.beginPath();
      for (const fx of [0.25, 0.42, 0.59]) {
        ctx.moveTo(X(fx), Y(0.1)); ctx.lineTo(X(fx), Y(0.9));
      }
      ctx.moveTo(X(0.08), Y(0.5)); ctx.lineTo(X(0.7), Y(0.5));
      ctx.stroke();
      ctx.lineWidth = 1;
      // Wassertank (Rondell) rechts + Leitungen zu den Rinnen
      blob(ctx, X(0.84), Y(0.3), w * 0.11, '#1565c0');
      blob(ctx, X(0.84), Y(0.3), w * 0.07, '#42a5f5');
      blob(ctx, X(0.81), Y(0.27), w * 0.025, '#bbdefb');
      blob(ctx, X(0.84), Y(0.72), w * 0.08, '#37474f');
      blob(ctx, X(0.84), Y(0.72), w * 0.045, '#546e7a');
      ctx.strokeStyle = '#42a5f5';
      ctx.lineWidth = Math.max(1, w * 0.014);
      ctx.beginPath();
      ctx.moveTo(X(0.78), Y(0.3)); ctx.lineTo(X(0.65), Y(0.32));
      ctx.moveTo(X(0.78), Y(0.72)); ctx.lineTo(X(0.65), Y(0.7));
      ctx.stroke();
      ctx.lineWidth = 1;
      // Warnlichter an der Vorderkante
      for (const fx of [0.16, 0.3, 0.44]) blob(ctx, X(fx), Y(0.93), Math.max(1, w * 0.016), '#f9a825');
      break;
    }
    case 'MINE': {
      // Top-Down Bohrgelände: Plattform mit Bohrturm-Kopf, Terrassen-Grube
      // mit leuchtenden Adern, Förderband zum Lorenwagen.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      // Grube (Terrassen) rechts-unten
      frect(ctx, X(0.34), Y(0.34), w * 0.6, h * 0.6, '#4a3226');
      frect(ctx, X(0.42), Y(0.44), w * 0.44, h * 0.42, '#38251b');
      frect(ctx, X(0.5), Y(0.54), w * 0.28, h * 0.22, '#241611');
      // Leuchtende Erzader quer durch die Terrassen
      ctx.strokeStyle = '#22d3ee';
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.max(1, w * 0.018);
      ctx.beginPath();
      ctx.moveTo(X(0.38), Y(0.86)); ctx.lineTo(X(0.52), Y(0.68)); ctx.lineTo(X(0.64), Y(0.72)); ctx.lineTo(X(0.8), Y(0.5));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;
      frect(ctx, X(0.56), Y(0.6), w * 0.05, h * 0.05, '#f59e0b');
      frect(ctx, X(0.74), Y(0.42), w * 0.045, h * 0.045, '#fbbf24');
      // Bohrplattform oben-links mit Bohrkopf + Eckposten
      frect(ctx, X(0.06), Y(0.06), w * 0.4, h * 0.38, '#455a64');
      frect(ctx, X(0.06), Y(0.06), w * 0.4, h * 0.05, '#f9a825');
      blob(ctx, X(0.26), Y(0.25), w * 0.09, '#607d8b');
      blob(ctx, X(0.26), Y(0.25), w * 0.05, '#1c242c');
      blob(ctx, X(0.26), Y(0.25), w * 0.022, '#b0bec5');
      for (const [fx, fy] of [[0.1, 0.1], [0.42, 0.1], [0.1, 0.4], [0.42, 0.4]] as const) {
        blob(ctx, X(fx), Y(fy), Math.max(1, w * 0.018), '#ffd54f');
      }
      // Förderband von der Plattform in die Grube
      ctx.strokeStyle = '#263238';
      ctx.lineWidth = Math.max(1.5, w * 0.07);
      ctx.beginPath(); ctx.moveTo(X(0.44), Y(0.32)); ctx.lineTo(X(0.66), Y(0.62)); ctx.stroke();
      ctx.strokeStyle = '#90a4ae';
      ctx.lineWidth = Math.max(1, w * 0.014);
      ctx.beginPath(); ctx.moveTo(X(0.44), Y(0.32)); ctx.lineTo(X(0.66), Y(0.62)); ctx.stroke();
      ctx.lineWidth = 1;
      blob(ctx, X(0.52), Y(0.44), Math.max(1, w * 0.03), '#f59e0b');
      blob(ctx, X(0.59), Y(0.54), Math.max(1, w * 0.026), '#fbbf24');
      // Lorenwagen (von oben) am Bandende
      frect(ctx, X(0.68), Y(0.68), w * 0.26, h * 0.2, '#795548');
      frect(ctx, X(0.7), Y(0.7), w * 0.22, h * 0.16, '#5d4037');
      blob(ctx, X(0.75), Y(0.76), w * 0.03, '#f59e0b');
      blob(ctx, X(0.82), Y(0.8), w * 0.035, '#fbbf24');
      blob(ctx, X(0.89), Y(0.75), w * 0.028, '#f59e0b');
      break;
    }
    case 'PRECIOUS_MINE': {
      // Top-Down Edelmetallmine: dunkle Grube mit goldenen Adern und Förderplattform.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.08), Y(0.1), w * 0.84, h * 0.8, '#4a3b2a');
      frect(ctx, X(0.32), Y(0.34), w * 0.56, h * 0.52, '#2e251c');
      for (const [fx, fy] of [[0.18, 0.3], [0.26, 0.68], [0.78, 0.24], [0.72, 0.74]] as const) {
        fpoly(ctx, [[X(fx), Y(fy)], [X(fx + 0.1), Y(fy + 0.05)], [X(fx + 0.07), Y(fy + 0.14)], [X(fx - 0.03), Y(fy + 0.1)]], '#fbbf24');
      }
      frect(ctx, X(0.1), Y(0.08), w * 0.28, h * 0.14, '#f59e0b');
      blob(ctx, X(0.24), Y(0.15), Math.max(1, w * 0.03), '#fff7cc');
      hazardStrip(ctx, X(0.06), Y(0.92), w * 0.88, h * 0.035);
      break;
    }
    case 'CRYSTAL_MINE': {
      // Top-Down Kristallmine: eisige Plattform mit violetten/cyan Kristallspitzen.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      blob(ctx, X(0.5), Y(0.55), w * 0.3, '#263238');
      blob(ctx, X(0.5), Y(0.55), w * 0.18, '#101820');
      const crystals: Array<[number, number, string]> = [
        [0.28, 0.3, '#a78bfa'], [0.68, 0.26, '#22d3ee'], [0.62, 0.68, '#c4b5fd'], [0.3, 0.7, '#67e8f9'],
      ];
      for (const [fx, fy, col] of crystals) {
        fpoly(ctx, [[X(fx), Y(fy - 0.16)], [X(fx + 0.1), Y(fy)], [X(fx), Y(fy + 0.14)], [X(fx - 0.1), Y(fy)]], col);
        fpoly(ctx, [[X(fx), Y(fy - 0.16)], [X(fx + 0.1), Y(fy)], [X(fx), Y(fy + 0.02)]], '#ffffff');
      }
      for (const [fx, fy] of [[0.08, 0.08], [0.92, 0.08], [0.08, 0.92], [0.92, 0.92]] as const) {
        blob(ctx, X(fx), Y(fy), Math.max(1, w * 0.025), '#22d3ee');
      }
      break;
    }
    case 'SAND_PIT': {
      // Top-Down Sandgrube: helle Terrassen, Rampe und Förderband.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.08), Y(0.08), w * 0.84, h * 0.84, '#d6b06b');
      frect(ctx, X(0.2), Y(0.2), w * 0.6, h * 0.6, '#c39a52');
      frect(ctx, X(0.34), Y(0.34), w * 0.32, h * 0.32, '#a87f3d');
      ctx.strokeStyle = '#7a5c2e';
      ctx.lineWidth = Math.max(1, w * 0.03);
      ctx.beginPath(); ctx.moveTo(X(0.1), Y(0.84)); ctx.lineTo(X(0.66), Y(0.6)); ctx.stroke();
      ctx.lineWidth = 1;
      frect(ctx, X(0.66), Y(0.52), w * 0.22, h * 0.18, '#8d6e63');
      blob(ctx, X(0.77), Y(0.61), Math.max(1, w * 0.04), '#ffe082');
      break;
    }
    case 'WATER_EXTRACTOR': {
      // Top-Down Wasserförderer: blauer Tank, Pumphaus, Leitungen.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      blob(ctx, X(0.62), Y(0.42), w * 0.25, '#1565c0');
      blob(ctx, X(0.62), Y(0.42), w * 0.17, '#42a5f5');
      fring(ctx, X(0.62), Y(0.42), w * 0.25, '#0d47a1', Math.max(1, w * 0.02));
      ctx.save(); ctx.globalAlpha = 0.55;
      frect(ctx, X(0.54), Y(0.32), w * 0.07, h * 0.05, '#bbdefb'); ctx.restore();
      frect(ctx, X(0.1), Y(0.12), w * 0.34, h * 0.34, '#37474f');
      blob(ctx, X(0.27), Y(0.29), w * 0.08, '#90a4ae');
      blob(ctx, X(0.27), Y(0.29), Math.max(1, w * 0.03), '#22d3ee');
      ctx.strokeStyle = '#42a5f5';
      ctx.lineWidth = Math.max(1, w * 0.045);
      ctx.beginPath(); ctx.moveTo(X(0.44), Y(0.29)); ctx.lineTo(X(0.62), Y(0.42)); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(X(0.62), Y(0.67)); ctx.lineTo(X(0.2), Y(0.84)); ctx.lineTo(X(0.86), Y(0.84)); ctx.stroke();
      ctx.lineWidth = 1;
      break;
    }
    case 'GAS_EXTRACTOR': {
      // Top-Down Gasförderer: zwei teal Kugeltanks + Leitung, Warnstreifen.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      for (const [fx, fy, r] of [[0.34, 0.42, 0.2], [0.69, 0.6, 0.17]] as const) {
        blob(ctx, X(fx), Y(fy), w * r, '#00695c');
        blob(ctx, X(fx), Y(fy), w * (r * 0.68), '#26a69a');
        fring(ctx, X(fx), Y(fy), w * r, '#2dd4bf', Math.max(1, w * 0.018));
      }
      ctx.strokeStyle = '#80cbc4';
      ctx.lineWidth = Math.max(1, w * 0.035);
      ctx.beginPath(); ctx.moveTo(X(0.34), Y(0.42)); ctx.lineTo(X(0.69), Y(0.6)); ctx.stroke();
      ctx.lineWidth = 1;
      frect(ctx, X(0.08), Y(0.76), w * 0.3, h * 0.1, '#263238');
      hazardStrip(ctx, X(0.06), Y(0.93), w * 0.88, h * 0.035);
      break;
    }
    case 'PLANTATION': {
      // Top-Down Plantage: Ackerboden mit grünen Pflanzenreihen und Bewässerung.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.08), Y(0.1), w * 0.84, h * 0.8, '#6d4c41');
      for (let row = 0; row < 3; row++) {
        const ry = 0.22 + row * 0.25;
        frect(ctx, X(0.12), Y(ry + 0.14), w * 0.76, h * 0.035, '#4e8fc7');
        for (let i = 0; i < 5; i++) {
          blob(ctx, X(0.18 + i * 0.16), Y(ry + 0.04), Math.max(1, w * 0.045), '#4caf50');
          blob(ctx, X(0.21 + i * 0.16), Y(ry + 0.01), Math.max(1, w * 0.025), '#81c784');
        }
      }
      break;
    }
    case 'SMELTER': {
      // Top-Down Schmelzhütte: Ofen mit glühender Öffnung, Schornstein, Erzhaufen.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.16), Y(0.18), w * 0.5, h * 0.56, '#455a64');
      frect(ctx, X(0.22), Y(0.26), w * 0.38, h * 0.36, '#263238');
      blob(ctx, X(0.41), Y(0.44), w * 0.13, '#ff6f00');
      blob(ctx, X(0.41), Y(0.44), w * 0.07, '#ffca28');
      blob(ctx, X(0.8), Y(0.26), w * 0.1, '#607d8b');
      blob(ctx, X(0.8), Y(0.26), w * 0.05, '#1c242c');
      for (const [fx, fy] of [[0.74, 0.66], [0.82, 0.74], [0.66, 0.78]] as const) {
        blob(ctx, X(fx), Y(fy), Math.max(1, w * 0.04), '#f59e0b');
      }
      hazardStrip(ctx, X(0.06), Y(0.92), w * 0.88, h * 0.035);
      break;
    }
    case 'ALLOY_WORKS': {
      // Top-Down Legierungswerk: zwei Trichter, zentrale Mischkammer, helle Barren.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.1), Y(0.14), w * 0.26, h * 0.26, '#90a4ae');
      frect(ctx, X(0.14), Y(0.18), w * 0.18, h * 0.18, '#546e7a');
      frect(ctx, X(0.64), Y(0.14), w * 0.26, h * 0.26, '#ffb74d');
      frect(ctx, X(0.68), Y(0.18), w * 0.18, h * 0.18, '#e65100');
      blob(ctx, X(0.5), Y(0.5), w * 0.22, '#37474f');
      blob(ctx, X(0.5), Y(0.5), w * 0.13, '#b0bec5');
      fring(ctx, X(0.5), Y(0.5), w * 0.22, '#cfd8dc', Math.max(1, w * 0.018));
      for (const fx of [0.22, 0.46, 0.7]) frect(ctx, X(fx), Y(0.78), w * 0.16, h * 0.1, '#eceff1');
      break;
    }
    case 'PRECIOUS_REFINERY': {
      // Top-Down Edelmetallraffinerie: goldene Rundbecken, Rohr, Barren.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      for (const [fx, fy, r] of [[0.32, 0.4, 0.2], [0.68, 0.56, 0.16]] as const) {
        blob(ctx, X(fx), Y(fy), w * r, '#5d4037');
        blob(ctx, X(fx), Y(fy), w * (r * 0.68), '#ffd54f');
        fring(ctx, X(fx), Y(fy), w * r, '#f9a825', Math.max(1, w * 0.02));
      }
      ctx.strokeStyle = '#ffe082';
      ctx.lineWidth = Math.max(1, w * 0.03);
      ctx.beginPath(); ctx.moveTo(X(0.32), Y(0.4)); ctx.lineTo(X(0.68), Y(0.56)); ctx.stroke();
      ctx.lineWidth = 1;
      frect(ctx, X(0.12), Y(0.78), w * 0.5, h * 0.1, '#facc15');
      frect(ctx, X(0.12), Y(0.78), w * 0.5, h * 0.03, '#fff9c4');
      break;
    }
    case 'CHEMICAL_PLANT': {
      // Top-Down Chemiewerk: drei Farbtanks mit Rohrleitungen, Laborbox.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      const tanks: Array<[number, number, string, string]> = [
        [0.26, 0.3, '#2e7d32', '#66bb6a'], [0.7, 0.26, '#6a1b9a', '#ba68c8'], [0.46, 0.64, '#00695c', '#4db6ac'],
      ];
      for (const [fx, fy, outer, inner] of tanks) {
        blob(ctx, X(fx), Y(fy), w * 0.16, outer);
        blob(ctx, X(fx), Y(fy), w * 0.1, inner);
        fring(ctx, X(fx), Y(fy), w * 0.16, '#cfd8dc', Math.max(1, w * 0.014));
      }
      ctx.strokeStyle = '#90a4ae';
      ctx.lineWidth = Math.max(1, w * 0.03);
      ctx.beginPath();
      ctx.moveTo(X(0.26), Y(0.3)); ctx.lineTo(X(0.7), Y(0.26));
      ctx.moveTo(X(0.7), Y(0.26)); ctx.lineTo(X(0.46), Y(0.64));
      ctx.stroke();
      ctx.lineWidth = 1;
      frect(ctx, X(0.72), Y(0.68), w * 0.2, h * 0.18, '#37474f');
      hazardStrip(ctx, X(0.06), Y(0.92), w * 0.88, h * 0.035);
      break;
    }
    case 'ELECTRONICS_PLANT': {
      // Top-Down Elektronikwerk: Leiterplatte mit Goldspuren und Chips.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.08), Y(0.1), w * 0.84, h * 0.8, '#0f2740');
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = Math.max(1, w * 0.018);
      ctx.beginPath();
      for (const fy of [0.22, 0.4, 0.58, 0.76]) {
        ctx.moveTo(X(0.12), Y(fy)); ctx.lineTo(X(0.44), Y(fy));
        ctx.moveTo(X(0.56), Y(fy)); ctx.lineTo(X(0.88), Y(fy));
      }
      ctx.stroke();
      ctx.lineWidth = 1;
      for (const [fx, fy] of [[0.34, 0.44], [0.68, 0.62]] as const) {
        frect(ctx, X(fx), Y(fy), w * 0.18, h * 0.16, '#263238');
        frect(ctx, X(fx + 0.03), Y(fy + 0.03), w * 0.12, h * 0.1, '#4dd0e1');
      }
      for (const [fx, fy] of [[0.18, 0.26], [0.78, 0.3], [0.2, 0.68]] as const) {
        blob(ctx, X(fx), Y(fy), Math.max(1, w * 0.025), '#facc15');
      }
      break;
    }
    case 'CONSUMER_FACTORY': {
      // Top-Down Konsumgüterfabrik: Fließband mit bunten Packstücken.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.08), Y(0.14), w * 0.84, h * 0.24, '#455a64');
      frect(ctx, X(0.08), Y(0.62), w * 0.84, h * 0.24, '#455a64');
      const boxes: Array<[number, number, string, string]> = [
        [0.14, 0.18, '#ef6c00', '#ffe0b2'], [0.38, 0.18, '#1565c0', '#bbdefb'], [0.62, 0.18, '#2e7d32', '#c8e6c9'],
        [0.14, 0.66, '#6a1b9a', '#e1bee7'], [0.38, 0.66, '#c62828', '#ffcdd2'], [0.62, 0.66, '#f9a825', '#fff9c4'],
      ];
      for (const [fx, fy, main, light] of boxes) {
        frect(ctx, X(fx), Y(fy), w * 0.16, h * 0.16, main);
        frect(ctx, X(fx + 0.02), Y(fy + 0.02), w * 0.12, h * 0.04, light);
      }
      frect(ctx, X(0.78), Y(0.42), w * 0.14, h * 0.16, '#90a4ae');
      blob(ctx, X(0.85), Y(0.5), Math.max(1, w * 0.03), '#f59e0b');
      break;
    }
    case 'LUXURY_WORKSHOP': {
      // Top-Down Luxusmanufaktur: violette Werkstatt mit Goldstern und Edelstein.
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.1), Y(0.12), w * 0.8, h * 0.76, '#4a148c');
      fring(ctx, X(0.5), Y(0.5), w * 0.26, '#e879f9', Math.max(1, w * 0.025));
      fpoly(ctx, [
        [X(0.5), Y(0.26)], [X(0.57), Y(0.44)], [X(0.76), Y(0.46)],
        [X(0.61), Y(0.57)], [X(0.66), Y(0.76)], [X(0.5), Y(0.65)],
        [X(0.34), Y(0.76)], [X(0.39), Y(0.57)], [X(0.24), Y(0.46)], [X(0.43), Y(0.44)],
      ], '#facc15');
      blob(ctx, X(0.5), Y(0.51), Math.max(1, w * 0.06), '#ffffff');
      for (const [fx, fy] of [[0.16, 0.18], [0.84, 0.18], [0.16, 0.82], [0.84, 0.82]] as const) {
        blob(ctx, X(fx), Y(fy), Math.max(1, w * 0.025), '#e879f9');
      }
      break;
    }
    case 'RES_HOUSE':
    case 'RES_APARTMENT':
    case 'RES_TOWER':
    case 'COM_KIOSK':
    case 'COM_STORE':
    case 'COM_MARKET':
    case 'COM_MALL':
    case 'IND_WORKSHOP':
    case 'IND_COMPLEX':
    case 'IND_HUB': {
      // Zonengebäude (automatisch errichtet): farbcodierte Dachplatte je Zone,
      // Fenster-/Panelraster deterministisch je Gebäude, Dachkante in Zonenfarbe.
      const zoneColor = b.zone === 'COMMERCIAL' ? '#60a5fa' : b.zone === 'INDUSTRIAL' ? '#facc15' : '#4ade80';
      basePad(ctx, X(0.03), Y(0.03), w * 0.94, h * 0.94);
      frect(ctx, X(0.1), Y(0.1), w * 0.8, h * 0.8, '#5b6b7a');
      frect(ctx, X(0.16), Y(0.16), w * 0.68, h * 0.68, '#6b7d8c');
      for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
        if (hash01(b.id, col, row, 77) < 0.35) continue;
        frect(ctx, X(0.22 + col * 0.2), Y(0.22 + row * 0.2), w * 0.13, h * 0.13, '#b3e5fc');
      }
      ctx.strokeStyle = zoneColor;
      ctx.lineWidth = Math.max(1.5, w * 0.03);
      ctx.strokeRect(X(0.1), Y(0.1), w * 0.8, h * 0.8);
      ctx.lineWidth = 1;
      blob(ctx, X(0.5), Y(0.5), Math.max(1.5, w * 0.045), zoneColor);
      break;
    }
  }
}

/** Straßen-Zelle: Asphalt + Stücke zu angrenzenden Straßen/Gebäuden + Mittellinie. */
function drawRoadCell(
  ctx: CanvasRenderingContext2D, x: number, y: number, px: number, py: number, s: number,
  roadSet: Set<string>, footprintSet: Set<string>, seed: number,
): void {
  const cx = px + s / 2, cy = py + s / 2;
  frect(ctx, px, py, s, s, '#2b3138');
  // Panel-Variation (Fuge/ dunkler Fleck je Zelle)
  if (hash01(seed, x, y, 41) > 0.5) frect(ctx, px + s * 0.12, py + s * 0.12, s * 0.2, s * 0.12, '#23282f');
  const stripW = s * 0.46;
  const dirs: Array<{ dx: number; dy: number }> = [
    { dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 },
  ];
  for (const { dx, dy } of dirs) {
    const key = `${x + dx},${y + dy}`;
    if (!roadSet.has(key) && !footprintSet.has(key)) continue;
    // Verbindungsstück zur Mitte hin
    if (dx === 1) frect(ctx, cx, cy - stripW / 2, s / 2, stripW, '#2b3138');
    if (dx === -1) frect(ctx, px, cy - stripW / 2, s / 2, stripW, '#2b3138');
    if (dy === 1) frect(ctx, cx - stripW / 2, cy, stripW, s / 2, '#2b3138');
    if (dy === -1) frect(ctx, cx - stripW / 2, py, stripW, s / 2, '#2b3138');
    // Mittellinien-Strich in diese Richtung
    ctx.fillStyle = 'rgba(232,238,242,0.85)';
    if (dx === 1) ctx.fillRect(cx + s * 0.08, cy - s * 0.035, s * 0.3, s * 0.07);
    if (dx === -1) ctx.fillRect(px + s * 0.12, cy - s * 0.035, s * 0.3, s * 0.07);
    if (dy === 1) ctx.fillRect(cx - s * 0.035, cy + s * 0.08, s * 0.07, s * 0.3);
    if (dy === -1) ctx.fillRect(cx - s * 0.035, py + s * 0.12, s * 0.07, s * 0.3);
  }
  // Kantenlicht oben (subtile 3D-Kante)
  frect(ctx, px, py, s, Math.max(1, s * 0.06), 'rgba(255,255,255,0.10)');
}

function bridgeAxis(x: number, y: number, transportSet: Set<string>): 'h' | 'v' {
  return transportSet.has(`${x - 1},${y}`) || transportSet.has(`${x + 1},${y}`) ? 'h' : 'v';
}

/** Brückenfeld: Deck (Holz/Stahl) quer über Wasser/Schlucht mit Stützen an den Enden. */
function drawBridgeCell(
  ctx: CanvasRenderingContext2D, x: number, y: number, px: number, py: number, s: number,
  transportSet: Set<string>, isRail: boolean,
): void {
  const horiz = bridgeAxis(x, y, transportSet) === 'h';
  const deck = isRail ? '#6b7280' : '#8a6a48';
  const edge = isRail ? '#cfd6df' : '#a8825c';
  if (horiz) {
    frect(ctx, px, py + s * 0.3, s, s * 0.4, deck);
    frect(ctx, px, py + s * 0.3, s, Math.max(1, s * 0.08), edge);
    frect(ctx, px, py + s * 0.62, s, Math.max(1, s * 0.08), edge);
    frect(ctx, px + s * 0.22, py + s * 0.16, Math.max(2, s * 0.1), s * 0.68, 'rgba(35,26,18,0.9)');
    frect(ctx, px + s * 0.68, py + s * 0.16, Math.max(2, s * 0.1), s * 0.68, 'rgba(35,26,18,0.9)');
    if (isRail) for (let i = 0; i < 3; i++) frect(ctx, px + s * (0.2 + i * 0.3), py + s * 0.34, Math.max(1, s * 0.07), s * 0.32, '#3f4650');
  } else {
    frect(ctx, px + s * 0.3, py, s * 0.4, s, deck);
    frect(ctx, px + s * 0.3, py, Math.max(1, s * 0.08), s, edge);
    frect(ctx, px + s * 0.62, py, Math.max(1, s * 0.08), s, edge);
    frect(ctx, px + s * 0.16, py + s * 0.22, s * 0.68, Math.max(2, s * 0.1), 'rgba(35,26,18,0.9)');
    frect(ctx, px + s * 0.16, py + s * 0.68, s * 0.68, Math.max(2, s * 0.1), 'rgba(35,26,18,0.9)');
    if (isRail) for (let i = 0; i < 3; i++) frect(ctx, px + s * 0.34, py + s * (0.2 + i * 0.3), s * 0.32, Math.max(1, s * 0.07), '#3f4650');
  }
}

/** Schienenfeld auf Land: Schotterbett + zwei Stahlschienen + Schwellen in Fahrtrichtung. */
function drawRailCell(
  ctx: CanvasRenderingContext2D, x: number, y: number, px: number, py: number, s: number,
  transportSet: Set<string>,
): void {
  const horiz = bridgeAxis(x, y, transportSet) === 'h';
  if (horiz) {
    frect(ctx, px, py + s * 0.28, s, s * 0.44, '#3a3f47');
    for (let i = 0; i < 3; i++) frect(ctx, px + s * (0.14 + i * 0.3), py + s * 0.3, Math.max(1, s * 0.08), s * 0.4, '#57534a');
    frect(ctx, px, py + s * 0.38, s, Math.max(1, s * 0.07), '#cfd6df');
    frect(ctx, px, py + s * 0.55, s, Math.max(1, s * 0.07), '#cfd6df');
  } else {
    frect(ctx, px + s * 0.28, py, s * 0.44, s, '#3a3f47');
    for (let i = 0; i < 3; i++) frect(ctx, px + s * 0.3, py + s * (0.14 + i * 0.3), s * 0.4, Math.max(1, s * 0.08), '#57534a');
    frect(ctx, px + s * 0.38, py, Math.max(1, s * 0.07), s, '#cfd6df');
    frect(ctx, px + s * 0.55, py, Math.max(1, s * 0.07), s, '#cfd6df');
  }
}

/** Tor-Marker an einer Rand-Straßenzelle: Cyan-Ring + Pfeil nach außen. */
function drawGateMarker(
  ctx: CanvasRenderingContext2D, gx: number, gy: number,
  px: number, py: number, s: number, mapW: number, mapH: number,
): void {
  const cx = px + s / 2, cy = py + s / 2;
  const r = s * 0.34;
  fring(ctx, cx, cy, r, '#22d3ee', Math.max(1, s * 0.06));
  // Pfeil in die Rand-Richtung (außen)
  let dx = 0, dy = 0;
  if (gx === 0) dx = -1; else if (gx === mapW - 1) dx = 1;
  if (gy === 0) dy = -1; else if (gy === mapH - 1) dy = 1;
  if (dx === 0 && dy === 0) return;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  ctx.fillStyle = '#22d3ee';
  ctx.beginPath();
  ctx.moveTo(cx + dx * r * 0.55, cy + dy * r * 0.55);
  ctx.lineTo(cx + dx * r * 1.5 - dy * r * 0.45, cy + dy * r * 1.5 + dx * r * 0.45);
  ctx.lineTo(cx + dx * r * 1.5 + dy * r * 0.45, cy + dy * r * 1.5 - dx * r * 0.45);
  ctx.closePath();
  ctx.fill();
  blob(ctx, cx, cy, Math.max(1, s * 0.07), '#cffafe');
}

/** Warn-Dreieck für Gebäude ohne Straßenverbindung. */
function drawWarningBadge(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.beginPath();
  ctx.moveTo(x + s / 2, y);
  ctx.lineTo(x + s, y + s * 0.92);
  ctx.lineTo(x, y + s * 0.92);
  ctx.closePath();
  ctx.fillStyle = '#f9a825';
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = Math.max(1, s * 0.08);
  ctx.stroke();
  ctx.fillStyle = '#1c1402';
  ctx.font = `bold ${Math.round(s * 0.62)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', x + s / 2, y + s * 0.62);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = 1;
}

// --- Ressourcen-Marker (Erz-Stufen, siehe resources.ts) ---

function diamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = Math.max(1, r * 0.22);
  ctx.stroke();
}

/** Erz-Marker: dunkel umrandeter Rhombus, Größe/Farbe nach Stufe, Glow bei gut/reich. */
function drawOreMarker(ctx: CanvasRenderingContext2D, tier: Exclude<OreTier, 'none'>, px: number, py: number, s: number): void {
  const cx = px + s / 2, cy = py + s / 2;
  const color = ORE_TIER_COLORS[tier];
  if (tier !== 'low') {
    ctx.save();
    ctx.globalAlpha = tier === 'high' ? 0.32 : 0.22;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, s * (tier === 'high' ? 0.44 : 0.35), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const r = s * (tier === 'high' ? 0.27 : tier === 'mid' ? 0.21 : 0.15);
  diamond(ctx, cx, cy, r, color);
  if (tier !== 'low') diamond(ctx, cx + s * 0.24, cy + s * 0.2, r * 0.45, color);
  if (tier === 'high') {
    ctx.save();
    ctx.globalAlpha = 0.9;
    diamond(ctx, cx, cy, r * 0.42, '#ffffff');
    ctx.restore();
  }
}

/** Baken-Ring des Ressourcen-Overlays: helle Umrandung der ganzen Zelle. */
function drawResourceBeacon(ctx: CanvasRenderingContext2D, tier: Exclude<OreTier, 'none'>, px: number, py: number, s: number): void {
  const inset = Math.max(1, s * 0.07);
  ctx.strokeStyle = ORE_TIER_COLORS[tier];
  ctx.globalAlpha = tier === 'low' ? 0.65 : 0.95;
  ctx.lineWidth = Math.max(1.25, s * (tier === 'high' ? 0.14 : 0.1));
  ctx.strokeRect(px + inset, py + inset, s - 2 * inset, s - 2 * inset);
  if (tier === 'high') {
    ctx.globalAlpha = 0.45;
    const inset2 = inset + Math.max(1.5, s * 0.1);
    ctx.strokeRect(px + inset2, py + inset2, s - 2 * inset2, s - 2 * inset2);
  }
  ctx.globalAlpha = 1;
}

// --- Landschafts-Deko zeichnen (alles in Zell-Koordinaten, px/py = Zellursprung) ---

function tri(ctx: CanvasRenderingContext2D, cx: number, baseY: number, halfW: number, height: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx - halfW, baseY);
  ctx.lineTo(cx, baseY - height);
  ctx.lineTo(cx + halfW, baseY);
  ctx.closePath();
  ctx.fill();
}

function blob(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

function groundShadow(ctx: CanvasRenderingContext2D, px: number, py: number, s: number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.ellipse(px + s / 2, py + s * 0.86, s * 0.3, s * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawDecor(
  ctx: CanvasRenderingContext2D, kind: DecorKind, px: number, py: number, s: number,
  shade: number, volcanic: boolean, rainfall: number,
): void {
  const cx = px + s / 2;
  switch (kind) {
    case 'pine': {
      groundShadow(ctx, px, py, s);
      ctx.fillStyle = '#5d3f26';
      ctx.fillRect(cx - s * 0.06, py + s * 0.7, s * 0.12, s * 0.18);
      const dark = shade < 0.5 ? '#14532d' : '#175c31';
      tri(ctx, cx, py + s * 0.76, s * 0.36, s * 0.34, dark);
      tri(ctx, cx, py + s * 0.56, s * 0.27, s * 0.3, shade < 0.5 ? '#166534' : '#1a6b38');
      tri(ctx, cx, py + s * 0.36, s * 0.17, s * 0.26, '#22c55e');
      break;
    }
    case 'oak': {
      groundShadow(ctx, px, py, s);
      ctx.fillStyle = '#6d4c2f';
      ctx.fillRect(cx - s * 0.07, py + s * 0.58, s * 0.14, s * 0.3);
      const main = shade < 0.5 ? '#2e7d32' : '#357a2a';
      blob(ctx, cx - s * 0.17, py + s * 0.47, s * 0.2, main);
      blob(ctx, cx + s * 0.17, py + s * 0.47, s * 0.2, main);
      blob(ctx, cx, py + s * 0.34, s * 0.24, main);
      blob(ctx, cx - s * 0.07, py + s * 0.3, s * 0.13, '#4c9141');
      break;
    }
    case 'bush': {
      groundShadow(ctx, px, py, s);
      const c = rainfall < 25 ? '#7a7a35' : '#556b2f';
      blob(ctx, cx - s * 0.14, py + s * 0.72, s * 0.16, c);
      blob(ctx, cx + s * 0.14, py + s * 0.72, s * 0.16, c);
      blob(ctx, cx, py + s * 0.63, s * 0.17, c);
      blob(ctx, cx - s * 0.04, py + s * 0.59, s * 0.08, rainfall < 25 ? '#9a9a4a' : '#6b8e3d');
      break;
    }
    case 'rock': {
      groundShadow(ctx, px, py, s);
      const [base, dark, light] = volcanic
        ? ['#3f4348', '#2b2e33', '#5b6066']
        : ['#7a7f85', '#5d6268', '#9aa0a6'];
      ctx.fillStyle = base;
      ctx.beginPath();
      ctx.moveTo(px + s * 0.16, py + s * 0.84);
      ctx.lineTo(px + s * 0.3, py + s * 0.5);
      ctx.lineTo(px + s * 0.55, py + s * 0.32);
      ctx.lineTo(px + s * 0.82, py + s * 0.48);
      ctx.lineTo(px + s * 0.86, py + s * 0.84);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.moveTo(px + s * 0.55, py + s * 0.32);
      ctx.lineTo(px + s * 0.82, py + s * 0.48);
      ctx.lineTo(px + s * 0.86, py + s * 0.84);
      ctx.lineTo(px + s * 0.58, py + s * 0.84);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = light;
      ctx.fillRect(px + s * 0.36, py + s * 0.46, s * 0.16, s * 0.1);
      break;
    }
    case 'crystal': {
      groundShadow(ctx, px, py, s);
      tri(ctx, cx - s * 0.16, py + s * 0.86, s * 0.11, s * 0.5, '#0e7490');
      tri(ctx, cx + s * 0.02, py + s * 0.86, s * 0.13, s * 0.62, '#22d3ee');
      tri(ctx, cx + s * 0.2, py + s * 0.86, s * 0.09, s * 0.38, '#67e8f9');
      tri(ctx, cx + s * 0.02, py + s * 0.86, s * 0.05, s * 0.34, '#cffafe');
      break;
    }
    case 'cactus': {
      groundShadow(ctx, px, py, s);
      const green = shade < 0.5 ? '#2e7d4f' : '#35855a';
      ctx.fillStyle = green;
      ctx.fillRect(cx - s * 0.07, py + s * 0.3, s * 0.14, s * 0.56);
      blob(ctx, cx, py + s * 0.3, s * 0.07, green);
      ctx.fillRect(cx - s * 0.24, py + s * 0.48, s * 0.1, s * 0.26);
      ctx.fillRect(cx - s * 0.24, py + s * 0.62, s * 0.19, s * 0.1);
      ctx.fillRect(cx + s * 0.14, py + s * 0.4, s * 0.1, s * 0.24);
      ctx.fillRect(cx + s * 0.05, py + s * 0.54, s * 0.19, s * 0.1);
      ctx.fillStyle = '#9be15d';
      ctx.fillRect(cx - s * 0.03, py + s * 0.34, s * 0.05, s * 0.48);
      break;
    }
    case 'reed': {
      ctx.strokeStyle = '#7a9a3d';
      ctx.lineWidth = Math.max(1, s * 0.06);
      for (const dx of [-0.16, 0, 0.16]) {
        ctx.beginPath();
        ctx.moveTo(cx + s * dx, py + s * 0.86);
        ctx.lineTo(cx + s * dx * 1.4, py + s * 0.34);
        ctx.stroke();
      }
      ctx.fillStyle = '#a67c3f';
      for (const dx of [-0.22, 0, 0.22]) {
        ctx.beginPath();
        ctx.ellipse(cx + s * dx, py + s * 0.32, s * 0.05, s * 0.1, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'tuft': {
      ctx.strokeStyle = rainfall < 30 ? '#b7a34d' : '#7cb342';
      ctx.lineWidth = Math.max(1, s * 0.07);
      for (const lean of [-0.22, -0.08, 0.06, 0.2]) {
        ctx.beginPath();
        ctx.moveTo(cx, py + s * 0.84);
        ctx.lineTo(cx + s * lean, py + s * (0.52 + Math.abs(lean) * 0.3));
        ctx.stroke();
      }
      break;
    }
    case 'snowdrift': {
      ctx.fillStyle = '#d7e7f2';
      ctx.beginPath();
      ctx.ellipse(cx, py + s * 0.78, s * 0.32, s * 0.13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f4fafc';
      ctx.beginPath();
      ctx.ellipse(cx - s * 0.08, py + s * 0.72, s * 0.2, s * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }
}
