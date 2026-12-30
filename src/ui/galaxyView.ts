/**
 * 2D-Fallback der Galaxiekarte (wenn WebGL/Three.js nicht verfügbar ist).
 * Reine Canvas-Darstellung derselben Galaxie-Daten: Sterne, Verbindungen,
 * Entdeckung, Route/Reisender. Die 3D-Ansicht (`GalaxyView3D`) ist Standard.
 */
import {
  galaxyDiscovery, galaxyNode, travelPosition, travelProgress,
  type Galaxy, type GalaxySystemNode,
} from '../galaxy/galaxy';
import { galaxyStarColor, galaxyStarRadius } from './galaxyView3d';

export interface GalaxyViewState {
  selectedId: number | null;
  hoverId: number | null;
  simDays: number;
}

export class GalaxyView {
  private screen = new Map<number, { x: number; y: number; r: number }>();

  private project(galaxy: Galaxy, W: number, H: number): (n: GalaxySystemNode) => { x: number; y: number } {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const s of galaxy.systems) {
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
      minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
    }
    const spanX = Math.max(1, maxX - minX), spanY = Math.max(1, maxY - minY);
    const pad = 70;
    const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    return (n) => ({ x: W / 2 + (n.x - cx) * scale, y: H / 2 + (n.y - cy) * scale });
  }

  draw(ctx: CanvasRenderingContext2D, galaxy: Galaxy, state: GalaxyViewState): void {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    ctx.fillStyle = '#05070d';
    ctx.fillRect(0, 0, W, H);
    // Hintergrundsterne (deterministisch).
    let seed = 987654321;
    for (let i = 0; i < 260; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const x = seed % W;
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const y = seed % H;
      ctx.fillStyle = `rgba(190,215,255,${0.18 + ((seed >> 8) % 10) / 24})`;
      ctx.fillRect(x, y, 1.3, 1.3);
    }
    const pos = this.project(galaxy, W, H);
    this.screen.clear();

    // Verbindungen.
    for (const l of galaxy.links) {
      const a = galaxyNode(galaxy, l.a), b = galaxyNode(galaxy, l.b);
      if (!a || !b) continue;
      const pa = pos(a), pb = pos(b);
      const known = galaxyDiscovery(galaxy, l.a).discovered && galaxyDiscovery(galaxy, l.b).discovered;
      ctx.strokeStyle = known ? 'rgba(111,168,216,0.42)' : 'rgba(64,80,112,0.18)';
      ctx.lineWidth = known ? 1.2 : 1;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }

    // Reiseroute.
    const travel = galaxy.travel;
    if (travel) {
      ctx.strokeStyle = 'rgba(159,230,255,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      travel.path.forEach((id, i) => {
        const n = galaxyNode(galaxy, id);
        if (!n) return;
        const p = pos(n);
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    }

    // Sterne.
    for (const node of galaxy.systems) {
      const p = pos(node);
      const disc = galaxyDiscovery(galaxy, node.id);
      const r = galaxyStarRadius(node.star.spectralClass) * (disc.discovered ? 1.9 : 1.1);
      this.screen.set(node.id, { x: p.x, y: p.y, r: Math.max(8, r * 2) });
      if (disc.discovered) {
        const grad = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, r * 2.6);
        const col = galaxyStarColor(node.star.spectralClass);
        grad.addColorStop(0, col);
        grad.addColorStop(0.35, `${col}88`);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = col;
      } else {
        ctx.fillStyle = '#5f6f8c';
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();

      if (node.id === galaxy.currentSystemId) {
        ctx.strokeStyle = '#ffb454';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (node.id === state.selectedId) {
        ctx.strokeStyle = '#57c7ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 8, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (disc.discovered) {
        ctx.fillStyle = node.id === state.selectedId ? '#ffd48a' : '#d7e1f2';
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(node.name, p.x, p.y - r - 7);
      }
    }

    // Reisender.
    if (travel) {
      const tp = travelPosition(travel, galaxy, state.simDays);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const s of galaxy.systems) {
        minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
        minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
      }
      const spanX = Math.max(1, maxX - minX), spanY = Math.max(1, maxY - minY);
      const pad = 70;
      const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      const x = W / 2 + (tp.x - cx) * scale;
      const y = H / 2 + (tp.y - cy) * scale;
      const prog = Math.round(travelProgress(travel, state.simDays) * 100);
      ctx.fillStyle = '#9fe6ff';
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9fe6ff';
      ctx.font = '11px sans-serif';
      ctx.fillText(`Reise ${prog}%`, x, y - 8);
    }
  }

  systemAt(px: number, py: number): number | null {
    let best: number | null = null;
    let bestD = Infinity;
    for (const [id, p] of this.screen) {
      const d = Math.hypot(p.x - px, p.y - py);
      if (d <= p.r && d < bestD) { best = id; bestD = d; }
    }
    return best;
  }
}
