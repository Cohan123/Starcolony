import type { GeneratedWorld } from '../worldgen/generator';
import { landingSuitability } from '../local/localMap';
import { drawTerrainTiles, stackForBiome, WATER_STACK, biomeBaseColor } from './tileset';
import { GridCamera } from './camera';
import { planetRoutes, routeSeed, type PlanetColony } from '../planet/planetNetwork';
import { shuttlePose } from './vehicles';
import { POI_COLORS } from '../worldgen/poiDefs';

export type HydrologyOverlay = 'off' | 'accumulation' | 'network' | 'flow';

export interface WorldViewState {
  selectedTile: number | null;
  hoverTile: number | null;
  showSuitability: boolean;
  /** Hydrologie-Debug: Wärme (Accumulation), Netz (Strahler/Breite) oder Pfeile (Fließrichtung). */
  hydrologyOverlay?: HydrologyOverlay;
  /** Filter: Einflussgebiete (3×3) anzeigen (Default an). */
  showInfluence?: boolean;
  /** Filter: Kolonie-Marker anzeigen (Default an). */
  showColonies?: boolean;
  /** Filter: Handelsrouten anzeigen (Default an). */
  showRoutes?: boolean;
  /** Filter: benannte Regionen (Grenzen + Namen) anzeigen (Default aus). */
  showRegions?: boolean;
  /** Filter: POI-Marker anzeigen (Default an). */
  showPois?: boolean;
  /** Tile der gegründeten Kolonie (Symbol auf der Karte) oder null. */
  colonyTile: number | null;
  /** Alle Kolonien des Spielstands (Routen + Torstationen). */
  planetColonies?: PlanetColony[];
  /** Zeit in Sekunden für Shuttle-Animation. */
  timeSec: number;
}

/** Halbe Größe des Kolonie-Symbols in Canvas-Px: sichtbar auch bei 4px-Zellen, gedeckelt bei Zoom. */
export function colonyMarkerRadius(cell: number): number {
  return Math.min(16, Math.max(5, cell * 0.9));
}

/** DF-Embark-ähnliche Weltkarte: Biome, Flüsse, Vulkane, Peaks. Zoombar (Kamera). */
export class WorldView {
  private cell = 4;
  private offX = 0;
  private offY = 0;
  private readonly camera = new GridCamera(16);

  zoomAt(px: number, py: number, factor: number): void { this.camera.zoomAt(px, py, factor); }
  panBy(dx: number, dy: number): void { this.camera.panBy(dx, dy); }
  resetCamera(): void { this.camera.reset(); }
  getZoom(): number { return this.camera.getZoom(); }

  /** Flüsse als durchgehende Linien entlang der Fließrichtung (Hydrologie) bzw. zum Nachbarn (Altstände). */
  private drawRiverLines(ctx: CanvasRenderingContext2D, world: GeneratedWorld, colorFor: (i: number) => string, mask?: Uint8Array): void {
    const { width: w, height: h } = world.fields;
    const hy = world.hydrology;
    const center = (i: number): [number, number] => [
      this.offX + ((i % w) + 0.5) * this.cell,
      this.offY + (Math.floor(i / w) + 0.5) * this.cell,
    ];
    interface Seg { x1: number; y1: number; x2: number; y2: number; lw: number; color: string }
    const segs: Seg[] = [];
    const srcMask = mask ?? world.river;
    for (let i = 0; i < w * h; i++) {
      if (!srcMask[i]) continue;
      const wf = hy ? hy.riverWidth[i] : 1;
      const lw = Math.min(this.cell * 0.6, Math.max(1, this.cell * (0.16 + 0.09 * wf)));
      const [x1, y1] = center(i);
      if (hy) {
        const tgt = hy.flowDir[i];
        if (tgt >= 0) {
          const [x2, y2] = center(tgt);
          segs.push({ x1, y1, x2, y2, lw, color: colorFor(i) });
        }
      } else {
        const x = i % w, y = Math.floor(i / w);
        for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const ni = ny * w + nx;
          if (!srcMask[ni] && !world.lake[ni]) continue;
          const [x2, y2] = center(ni);
          segs.push({ x1, y1, x2, y2, lw, color: colorFor(i) });
        }
      }
    }
    if (!segs.length) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Dunkle Unterlage (Flussbett-Lesbarkeit auf hellem Gelände), dann farbige Linie.
    for (const pass of [0, 1]) {
      for (const s of segs) {
        ctx.strokeStyle = pass === 0 ? 'rgba(18,52,94,0.55)' : s.color;
        ctx.lineWidth = pass === 0 ? s.lw * 1.7 : s.lw;
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();
      }
    }
    ctx.lineWidth = 1;
    ctx.lineCap = 'butt';
  }

  draw(ctx: CanvasRenderingContext2D, world: GeneratedWorld, state: WorldViewState): void {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const { width: w, height: h } = world.fields;
    ctx.fillStyle = '#05070d';
    ctx.fillRect(0, 0, W, H);

    const view = this.camera.setGrid(world, W, H, w, h);
    this.cell = view.cell;
    this.offX = view.offX;
    this.offY = view.offY;
    const peakSet = new Set(world.peaks);
    const volcanoSet = new Set(world.volcanoes);

    // Farbflächen als Unterlage (auch unter den Layer-Kanten); darüber die
    // CrunchyTile-Blob-Layer (See-Zellen als Wasser). Fällt weg, solange die
    // Sheets nicht geladen sind oder die Zellen zu klein wären.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        ctx.fillStyle = biomeBaseColor(world.biomes[i], world.params.planetKind);
        ctx.fillRect(this.offX + x * this.cell, this.offY + y * this.cell, this.cell, this.cell);
      }
    }
    drawTerrainTiles(ctx, {
      width: w, height: h, cell: this.cell, offX: this.offX, offY: this.offY,
      stacks: world.biomes.map((b, i) => (world.lake[i] ? WATER_STACK : stackForBiome(b, world.params.planetKind))),
    });
    if (state.showSuitability) {
      for (let i = 0; i < w * h; i++) {
        if (world.biomes[i] === 'OCEAN') continue;
        const s = landingSuitability(world, i);
        ctx.fillStyle = `rgba(126,224,129,${(s / 100) * 0.55})`;
        ctx.fillRect(this.offX + (i % w) * this.cell, this.offY + Math.floor(i / w) * this.cell, this.cell, this.cell);
      }
    }
    // Hydrologie-Debug-Overlay (Heatmap / Strahler-Netz / Fließpfeile).
    const hy = world.hydrology;
    const overlay = state.hydrologyOverlay ?? 'off';
    if (hy && overlay === 'accumulation') {
      for (let i = 0; i < w * h; i++) {
        const a = hy.flowAccumulation[i];
        if (a <= 1) continue;
        const alpha = Math.min(0.85, 0.15 + (Math.log10(a) / 3) * 0.7);
        ctx.fillStyle = `rgba(56,189,248,${alpha.toFixed(2)})`;
        const x = i % w, y = Math.floor(i / w);
        ctx.fillRect(this.offX + x * this.cell, this.offY + y * this.cell, this.cell, this.cell);
      }
    } else if (hy && overlay === 'network') {
      const palette = ['#38bdf8', '#22d3ee', '#a78bfa', '#f472b6', '#fb923c'];
      this.drawRiverLines(ctx, world, (i) => palette[Math.min(palette.length - 1, Math.max(0, hy.streamOrder[i] - 1))]);
    } else if (hy && overlay === 'flow' && this.cell >= 5) {
      ctx.strokeStyle = 'rgba(186,230,253,0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < w * h; i++) {
        const t = hy.flowDir[i];
        if (t < 0 || world.biomes[i] === 'OCEAN') continue;
        const cx = this.offX + ((i % w) + 0.5) * this.cell;
        const cy = this.offY + (Math.floor(i / w) + 0.5) * this.cell;
        const tx = this.offX + ((t % w) + 0.5) * this.cell;
        const ty = this.offY + (Math.floor(t / w) + 0.5) * this.cell;
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + (tx - cx) * 0.45, cy + (ty - cy) * 0.45);
      }
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    // Flüsse/Seen als blaue Markierung über dem Biom (im Overlay-Modus
    // übernehmen Heatmap/Netz/Pfeile; Breite aus der Hydrologie, falls da).
    if (overlay === 'off') {
      // Seen homogen als Wasserflächen über die Textur legen (gefroren auf Eisplaneten blass-eisig).
      for (let i = 0; i < w * h; i++) {
        if (!world.lake[i]) continue;
        ctx.fillStyle = hy?.frozenWater?.[i] ? 'rgba(170,215,245,0.7)' : 'rgba(29,78,137,0.55)';
        ctx.fillRect(this.offX + (i % w) * this.cell, this.offY + Math.floor(i / w) * this.cell, this.cell, this.cell);
      }
      // Flüsse als durchgehende Linien entlang der Fließrichtung (gefroren = blass).
      this.drawRiverLines(ctx, world, (i) => (hy?.frozenWater?.[i] ? 'rgba(190,225,250,0.95)' : 'rgba(74,168,232,0.95)'));
      // Trockengräben (Wüste) und Lavaflüsse (Lava) sind Geländemerkmale, keine Gewässer.
      if (hy?.dryChannels?.some((v) => v)) {
        this.drawRiverLines(ctx, world, () => 'rgba(146,108,62,0.9)', hy.dryChannels);
      }
      if (hy?.lavaFlows?.some((v) => v)) {
        this.drawRiverLines(ctx, world, () => 'rgba(255,110,40,0.95)', hy.lavaFlows);
      }
    }
    // Phase 3: Regionen-Overlay (Grenzlinien + Namenslabel ab ausreichendem Zoom).
    if (state.showRegions && world.regions) {
      const layer = world.regions;
      const palette = ['#f472b6', '#fb923c', '#facc15', '#4ade80', '#38bdf8', '#a78bfa', '#f87171', '#2dd4bf'];
      ctx.lineWidth = this.cell >= 5 ? 2 : 1;
      ctx.beginPath();
      for (let i = 0; i < w * h; i++) {
        const r = layer.regionOfTile[i];
        if (r < 0) continue;
        const x = i % w, y = Math.floor(i / w);
        const px = this.offX + x * this.cell;
        const py = this.offY + y * this.cell;
        if (x < w - 1 && layer.regionOfTile[i + 1] !== r) {
          ctx.moveTo(px + this.cell, py);
          ctx.lineTo(px + this.cell, py + this.cell);
        }
        if (y < h - 1 && layer.regionOfTile[i + w] !== r) {
          ctx.moveTo(px, py + this.cell);
          ctx.lineTo(px + this.cell, py + this.cell);
        }
      }
      ctx.strokeStyle = 'rgba(10,15,28,0.65)';
      ctx.lineWidth = this.cell >= 5 ? 3.5 : 2;
      ctx.stroke();
      ctx.lineWidth = this.cell >= 5 ? 1.5 : 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.72)';
      ctx.stroke();
      // Farbige Regionspunkte als Orientierung auch bei kleinem Zoom.
      for (const region of layer.regions) {
        const cx = this.offX + (region.centre.x + 0.5) * this.cell;
        const cy = this.offY + (region.centre.y + 0.5) * this.cell;
        ctx.fillStyle = palette[region.id % palette.length];
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.5, this.cell * 0.18), 0, Math.PI * 2);
        ctx.fill();
      }
      if (this.cell >= 18) {
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        for (const region of layer.regions) {
          const cx = this.offX + (region.centre.x + 0.5) * this.cell;
          const cy = this.offY + (region.centre.y + 0.5) * this.cell - Math.max(3, this.cell * 0.3);
          ctx.fillStyle = 'rgba(0,0,0,0.75)';
          ctx.fillText(region.name, cx + 1, cy + 1);
          ctx.fillStyle = palette[region.id % palette.length];
          ctx.fillText(region.name, cx, cy);
        }
        ctx.textAlign = 'left';
      }
      ctx.lineWidth = 1;
    }
    // Phase 4: dezente POI-Marker je Typ (Details im Tile-Info-Panel).
    if (state.showPois !== false && world.pois?.length) {
      for (const poi of world.pois) {
        const cx = this.offX + (poi.x + 0.5) * this.cell;
        const cy = this.offY + (poi.y + 0.5) * this.cell;
        const r = Math.max(2, this.cell * 0.32);
        ctx.fillStyle = POI_COLORS[poi.kind];
        ctx.strokeStyle = 'rgba(8,12,22,0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (poi.kind === 'CAMP') {
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx + r, cy + r * 0.8);
          ctx.lineTo(cx - r, cy + r * 0.8);
          ctx.closePath();
        } else if (poi.kind === 'RESOURCE_OUTPOST') {
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx + r, cy);
          ctx.lineTo(cx, cy + r);
          ctx.lineTo(cx - r, cy);
          ctx.closePath();
        } else if (poi.kind === 'LANDMARK') {
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
        } else {
          ctx.rect(cx - r, cy - r, r * 2, r * 2);
        }
        ctx.fill();
        ctx.stroke();
        if (this.cell >= 22 && poi.kind === 'LANDMARK') {
          ctx.font = '10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(0,0,0,0.7)';
          ctx.fillText(poi.name, cx + 1, cy - r - 3);
          ctx.fillStyle = POI_COLORS[poi.kind];
          ctx.fillText(poi.name, cx, cy - r - 4);
          ctx.textAlign = 'left';
        }
      }
    }
    // Vulkane (orange) und Peaks (weiß) — nur wenn Zellen groß genug sind.
    if (this.cell >= 3) {
      for (const i of volcanoSet) {
        const x = i % w, y = Math.floor(i / w);
        ctx.fillStyle = '#ff8c42';
        ctx.beginPath();
        ctx.arc(this.offX + (x + 0.5) * this.cell, this.offY + (y + 0.5) * this.cell, Math.max(1, this.cell * 0.45), 0, Math.PI * 2);
        ctx.fill();
      }
      for (const i of peakSet) {
        const x = i % w, y = Math.floor(i / w);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(this.offX + (x + 0.5) * this.cell, this.offY + (y + 0.5) * this.cell, Math.max(1, this.cell * 0.3), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Einflussgebiete der Kolonien (3×3 um ihr Landetile, gelb markiert).
    if (state.planetColonies?.length && state.showInfluence !== false) {
      ctx.fillStyle = 'rgba(250,204,21,0.30)';
      ctx.strokeStyle = 'rgba(250,204,21,0.9)';
      ctx.lineWidth = 1;
      for (const c of state.planetColonies) {
        const ix0 = Math.max(0, c.tileX - 1), iy0 = Math.max(0, c.tileY - 1);
        const ix1 = Math.min(w - 1, c.tileX + 1), iy1 = Math.min(h - 1, c.tileY + 1);
        const rx = this.offX + ix0 * this.cell, ry = this.offY + iy0 * this.cell;
        const rw = (ix1 - ix0 + 1) * this.cell, rh = (iy1 - iy0 + 1) * this.cell;
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
      }
      ctx.lineWidth = 1;
    }

    // Kolonie-Symbole an den Landeplätzen (Rhombus mit Kern; Flagge + Label
    // bei ausreichender Zellgröße), unabhängig von Auswahl/Hover.
    // Mehrere Kolonien: aktive Kolonie mit Flagge/Label, übrige als Rhombus.
    const colonyTiles: Array<{ tile: number; active: boolean; capital: boolean }> = [];
    if (state.showColonies === false) colonyTiles.length = 0;
    const seenTiles = new Set<number>();
    if (state.planetColonies?.length) {
      for (const c of state.planetColonies) {
        if (!seenTiles.has(c.tileIndex)) {
          seenTiles.add(c.tileIndex);
          colonyTiles.push({ tile: c.tileIndex, active: c.tileIndex === state.colonyTile, capital: c.isCapital });
        }
      }
    }
    if (state.colonyTile !== null && !seenTiles.has(state.colonyTile)) {
      colonyTiles.push({ tile: state.colonyTile, active: true, capital: false });
    }
    for (const { tile: i, active: isActive, capital: isCapitalColony } of colonyTiles) {
      const cx = this.offX + (i % w + 0.5) * this.cell;
      const cy = this.offY + (Math.floor(i / w) + 0.5) * this.cell;
      const r = colonyMarkerRadius(this.cell);
      ctx.fillStyle = 'rgba(34,211,238,0.25)';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.fillStyle = '#22d3ee';
      ctx.fill();
      ctx.strokeStyle = '#06202a';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.45); ctx.lineTo(cx + r * 0.45, cy); ctx.lineTo(cx, cy + r * 0.45); ctx.lineTo(cx - r * 0.45, cy);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      if (isActive && r >= 9) {
        // Flagge auf dem Rhombus (nur aktive Kolonie)
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy - r * 0.8);
        ctx.lineTo(cx, cy - r * 1.9);
        ctx.stroke();
        ctx.fillStyle = '#ffb454';
        ctx.beginPath();
        ctx.moveTo(cx, cy - r * 1.9);
        ctx.lineTo(cx + r * 0.95, cy - r * 1.58);
        ctx.lineTo(cx, cy - r * 1.26);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = 1;
      }
      if (isCapitalColony) {
        // Goldstern über der Hauptstadt
        const sx2 = cx, sy2 = cy - r * 1.7;
        const sr2 = Math.max(2.5, r * 0.42);
        ctx.fillStyle = '#f9a825';
        ctx.beginPath();
        for (let k = 0; k < 10; k++) {
          const ang = -Math.PI / 2 + (k * Math.PI) / 5;
          const rr = k % 2 === 0 ? sr2 : sr2 * 0.45;
          const px2 = sx2 + Math.cos(ang) * rr, py2 = sy2 + Math.sin(ang) * rr;
          if (k === 0) ctx.moveTo(px2, py2); else ctx.lineTo(px2, py2);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 0.75;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (isActive && this.cell >= 12) {
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillText('Kolonie', cx + r + 3, cy + 4 + 1);
        ctx.fillStyle = '#a5f3fc';
        ctx.fillText('Kolonie', cx + r + 3, cy + 4);
      }
    }

    const outline = (idx: number | null, color: string, lw: number) => {
      if (idx === null) return;
      const x = idx % w, y = Math.floor(idx / w);
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.strokeRect(this.offX + x * this.cell - 0.5, this.offY + y * this.cell - 0.5, this.cell + 1, this.cell + 1);
      ctx.lineWidth = 1;
    };
    // Handelsrouten zwischen Tor-Kolonien (Bögen) + Torstationen.
    // Muss vor Hover/Auswahl stehen, damit die Markierungen lesbar bleiben.
    if (state.planetColonies && state.planetColonies.length && state.showRoutes !== false) {
      const routes = planetRoutes(state.planetColonies, w, h);
      for (const route of routes) {
        ctx.strokeStyle = 'rgba(34,211,238,0.75)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        route.points.forEach((p, i) => {
          const sx = this.offX + (p.x + 0.5) * this.cell;
          const sy = this.offY + (p.y + 0.5) * this.cell;
          if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
        // Shuttle auf der Route (heller Kern + Glow, Richtung = Fracht)
        const pose = shuttlePose(route, state.timeSec, routeSeed(route.a, route.b));
        const sx = this.offX + (pose.x + 0.5) * this.cell;
        const sy = this.offY + (pose.y + 0.5) * this.cell;
        const sr = Math.min(9, Math.max(3, this.cell * 0.55));
        ctx.fillStyle = 'rgba(125,211,252,0.4)';
        ctx.beginPath(); ctx.arc(sx, sy, sr * 1.7, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(sx, sy - sr); ctx.lineTo(sx + sr, sy); ctx.lineTo(sx, sy + sr); ctx.lineTo(sx - sr, sy);
        ctx.closePath();
        ctx.fillStyle = '#7dd3fc'; ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(sx, sy, Math.max(1, sr * 0.35), 0, Math.PI * 2); ctx.fill();
      }
      for (const c of state.planetColonies) {
        if (!c.gate) continue;
        const cx = this.offX + (c.tileX + 0.5) * this.cell;
        const cy = this.offY + (c.tileY + 0.5) * this.cell;
        const r = colonyMarkerRadius(this.cell);
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.35, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
        if (this.cell >= 10) {
          ctx.font = '10px sans-serif';
          ctx.textAlign = 'left';
          ctx.fillStyle = 'rgba(0,0,0,0.65)';
          ctx.fillText('Tor', cx + r * 1.5 + 2, cy - r * 0.9 + 1);
          ctx.fillStyle = '#a5f3fc';
          ctx.fillText('Tor', cx + r * 1.5 + 2, cy - r * 0.9);
        }
      }
    }

    outline(state.hoverTile, '#57c7ff', 1);
    outline(state.selectedTile, '#ffb454', 2);

    ctx.fillStyle = '#8fa3c4';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'left';
    const zoomTxt = this.camera.getZoom() > 1.01 ? ` · Zoom ×${this.camera.getZoom().toFixed(1)}` : '';
    ctx.fillText(`${world.params.title} — ${w}×${h} Tiles${zoomTxt}`, 12, 16);
  }

  tileAt(px: number, py: number, world: GeneratedWorld): number | null {
    const x = Math.floor((px - this.offX) / this.cell);
    const y = Math.floor((py - this.offY) / this.cell);
    if (x < 0 || y < 0 || x >= world.fields.width || y >= world.fields.height) return null;
    return y * world.fields.width + x;
  }
}
