/**
 * 3D-Galaxiekarte (Phase 2, Three.js).
 *
 * Die Galaxie wird als feste, schräge 2D-Übersichtskarte dargestellt; die
 * Sterne selbst sind echte 3D-Kugeln mit Leucht-Sprite, die Verbindungen
 * Linien und die Reiseroute ein animiertes Schiff. Kamera: feste Neigung
 * (kein Drehen), Pan per Ziehen/Mittel-/Rechtsklick, Zoom per Mausrad.
 * Entdeckte Systeme sind farbig und beschriftet, unbekannte nur als
 * blasse Punkte sichtbar. Ein Fokusübergang zoomt auf ein System und
 * meldet sich per Callback (Übergabe an das bestehende 3D-Sonnensystem).
 */
import * as THREE from 'three';
import {
  galaxyDiscovery, galaxyDistanceLy, galaxyNode, travelPosition,
  type Galaxy, type GalaxySystemNode,
} from '../galaxy/galaxy';

/** Farbe eines Sterns nach Spektralklasse (Galaxiekarte). */
export function galaxyStarColor(spectralClass: string): string {
  const c = (spectralClass ?? 'G').charAt(0).toUpperCase();
  if (c === 'O' || c === 'B') return '#9fc4ff';
  if (c === 'A') return '#eaf2ff';
  if (c === 'F') return '#fff4dc';
  if (c === 'G') return '#ffe6a3';
  if (c === 'K') return '#ffb46e';
  if (c === 'M') return '#ff8a5c';
  return '#ffe9a8';
}

/** Darstellungsradius eines Sterns in Szeneneinheiten. */
export function galaxyStarRadius(spectralClass: string): number {
  const c = (spectralClass ?? 'G').charAt(0).toUpperCase();
  if (c === 'O') return 5.2;
  if (c === 'B') return 4.5;
  if (c === 'A') return 3.8;
  if (c === 'F') return 3.2;
  if (c === 'G') return 2.7;
  if (c === 'K') return 2.3;
  if (c === 'M') return 1.9;
  return 2.5;
}

export interface GalaxyView3DParams {
  galaxy: Galaxy;
  selectedId: number | null;
  hoverId: number | null;
  simDays: number;
  showLabels?: boolean;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function worldPos(node: GalaxySystemNode, lift = 0): THREE.Vector3 {
  return new THREE.Vector3(node.x, node.z * 2.5 + lift, node.y);
}

const ACCENT = 0xffb454;
const ACCENT2 = 0x57c7ff;

export class GalaxyView3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private galaxyGroup = new THREE.Group();
  private routeGroup = new THREE.Group();
  private labelLayer: HTMLDivElement;
  private raycaster = new THREE.Raycaster();
  private proxies: THREE.Mesh[] = [];
  private starMeshes = new Map<number, { mesh: THREE.Mesh; glow: THREE.Sprite; radius: number }>();
  private glowTextures = new Map<string, THREE.CanvasTexture>();
  private labelEls = new Map<number, HTMLDivElement>();
  private selectionRing: THREE.Mesh;
  private currentRing: THREE.Mesh;
  private routeLine: THREE.Line | null = null;
  private ship: THREE.Mesh;
  private shipGlow: THREE.Sprite;
  private signature = '';
  private selectedId: number | null = null;
  private hoverId: number | null = null;
  private showLabels = true;
  private visible = false;
  private lastW = 0;
  private lastH = 0;
  private target = new THREE.Vector3(0, 0, 0);
  private viewDistance = 780;
  private dragging: { lastX: number; lastY: number; button: number; moved: boolean; x0: number; y0: number } | null = null;
  private transition: {
    node: GalaxySystemNode;
    elapsed: number;
    duration: number;
    startTarget: THREE.Vector3;
    startDist: number;
    onDone: () => void;
  } | null = null;

  onPick: (id: number | null) => void;
  onHover: (id: number | null) => void;
  onActivate: (id: number) => void;

  constructor(
    stage: HTMLElement,
    onPick: (id: number | null) => void,
    onHover: (id: number | null) => void,
    onActivate: (id: number) => void,
  ) {
    this.onPick = onPick;
    this.onHover = onHover;
    this.onActivate = onActivate;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
    this.renderer.setPixelRatio(0.5);
    this.renderer.domElement.id = 'three-galaxy-canvas';
    this.renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;display:none;';
    stage.appendChild(this.renderer.domElement);

    this.labelLayer = document.createElement('div');
    this.labelLayer.id = 'galaxy-label-layer';
    this.labelLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;display:none;z-index:5;';
    stage.appendChild(this.labelLayer);

    this.camera = new THREE.PerspectiveCamera(45, 1.6, 1, 4000);
    this.scene.background = new THREE.Color('#05070d');
    this.scene.add(new THREE.AmbientLight(0x9fb4d8, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(120, 400, 260);
    this.scene.add(sun);

    this.buildBackdrop();
    this.scene.add(this.galaxyGroup);
    this.scene.add(this.routeGroup);

    this.selectionRing = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.06, 8, 48),
      new THREE.MeshBasicMaterial({ color: ACCENT2, transparent: true, opacity: 0.95 }),
    );
    this.selectionRing.rotation.x = Math.PI / 2;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);
    this.currentRing = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.05, 8, 48),
      new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.8 }),
    );
    this.currentRing.rotation.x = Math.PI / 2;
    this.currentRing.visible = false;
    this.scene.add(this.currentRing);

    this.ship = new THREE.Mesh(
      new THREE.ConeGeometry(3.2, 9, 6),
      new THREE.MeshBasicMaterial({ color: 0x9fe6ff }),
    );
    this.ship.rotation.x = Math.PI / 2;
    this.ship.visible = false;
    this.routeGroup.add(this.ship);
    this.shipGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTexture('#9fe6ff'),
      color: 0x9fe6ff,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    this.shipGlow.scale.set(26, 26, 1);
    this.shipGlow.visible = false;
    this.routeGroup.add(this.shipGlow);

    const dom = this.renderer.domElement;
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.viewDistance = Math.max(120, Math.min(1900, this.viewDistance * Math.exp(e.deltaY * 0.0012)));
    }, { passive: false });
    dom.addEventListener('pointerdown', (e) => {
      this.transition = null;
      this.dragging = {
        lastX: e.clientX, lastY: e.clientY, button: e.button,
        moved: false, x0: e.clientX, y0: e.clientY,
      };
      dom.setPointerCapture(e.pointerId);
      if (e.button === 0) dom.style.cursor = 'grabbing';
    });
    dom.addEventListener('pointermove', (e) => {
      if (this.dragging) {
        const dx = e.clientX - this.dragging.lastX;
        const dy = e.clientY - this.dragging.lastY;
        this.dragging.lastX = e.clientX;
        this.dragging.lastY = e.clientY;
        if (Math.hypot(e.clientX - this.dragging.x0, e.clientY - this.dragging.y0) > 5) this.dragging.moved = true;
        if (this.dragging.moved) {
          this.panByPixels(dx, dy);
          return;
        }
      }
      const id = this.pickAt(e.clientX, e.clientY);
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.onHover(id);
      }
      dom.style.cursor = id !== null ? 'pointer' : 'grab';
    });
    const endDrag = (e: PointerEvent) => {
      const d = this.dragging;
      this.dragging = null;
      dom.style.cursor = 'grab';
      if (d && !d.moved && e.type === 'pointerup') {
        const id = this.pickAt(e.clientX, e.clientY);
        this.onPick(id);
      }
    };
    dom.addEventListener('pointerup', endDrag);
    dom.addEventListener('pointercancel', () => { this.dragging = null; dom.style.cursor = 'grab'; });
    dom.addEventListener('pointerleave', () => {
      if (!this.dragging && this.hoverId !== null) {
        this.hoverId = null;
        this.onHover(null);
      }
    });
    dom.addEventListener('dblclick', (e) => {
      const id = this.pickAt(e.clientX, e.clientY);
      if (id !== null) this.onActivate(id);
    });
    this.resize(stage);
  }

  private glowTexture(color: string): THREE.CanvasTexture {
    const cacheKey = color;
    const cached = this.glowTextures.get(cacheKey);
    if (cached) return cached;
    const size = 64;
    const cv = document.createElement('canvas');
    cv.width = size; cv.height = size;
    const ctx = cv.getContext('2d')!;
    const c = new THREE.Color(color);
    const rgb = `${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)}`;
    const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    g.addColorStop(0, `rgba(${rgb},0.85)`);
    g.addColorStop(0.25, `rgba(${rgb},0.38)`);
    g.addColorStop(0.6, `rgba(${rgb},0.1)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.glowTextures.set(cacheKey, tex);
    return tex;
  }

  private buildBackdrop(): void {
    const rng = mulberry32(20261230);
    // Fester Sternenhimmel.
    const bgPos: number[] = [];
    for (let i = 0; i < 1400; i++) {
      const r = 1500 + rng() * 1400;
      const th = rng() * Math.PI * 2;
      const ph = Math.acos(2 * rng() - 1);
      bgPos.push(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th));
    }
    const bgGeo = new THREE.BufferGeometry();
    bgGeo.setAttribute('position', new THREE.Float32BufferAttribute(bgPos, 3));
    this.scene.add(new THREE.Points(bgGeo, new THREE.PointsMaterial({
      color: 0xcfe0ff, size: 1.5, sizeAttenuation: false, transparent: true, opacity: 0.7,
    })));

    // Galaxienscheibe: Spiralarme als Nebel-/Sternenpunkte (deterministisch).
    const armCount = 4;
    const diskPos: number[] = [];
    const diskCol: number[] = [];
    for (let i = 0; i < 2600; i++) {
      const arm = i % armCount;
      const t = rng();
      const angle = arm * (Math.PI * 2 / armCount) + t * 2.6 + (rng() - 0.5) * 0.36;
      const r = 22 + t * 340 + (rng() - 0.5) * 36;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const y = (rng() - 0.5) * 16;
      diskPos.push(x, y, z);
      const c = new THREE.Color(t < 0.4 ? '#7fb0d8' : t < 0.75 ? '#b9a6e8' : '#f0c9a0');
      diskCol.push(c.r, c.g, c.b);
    }
    const diskGeo = new THREE.BufferGeometry();
    diskGeo.setAttribute('position', new THREE.Float32BufferAttribute(diskPos, 3));
    diskGeo.setAttribute('color', new THREE.Float32BufferAttribute(diskCol, 3));
    this.scene.add(new THREE.Points(diskGeo, new THREE.PointsMaterial({
      size: 2.2, sizeAttenuation: true, vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false,
    })));
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) m.dispose();
    });
    group.clear();
  }

  private clearLabels(): void {
    for (const el of this.labelEls.values()) el.remove();
    this.labelEls.clear();
  }

  private galaxySignature(galaxy: Galaxy): string {
    const disc = galaxy.systems.map((s) => {
      const d = galaxyDiscovery(galaxy, s.id);
      return `${d.visited ? 'v' : d.discovered ? 'd' : 'u'}`;
    }).join('');
    return `${galaxy.seed}|${galaxy.currentSystemId}|${disc}|${galaxy.links.length}|${galaxy.systems.length}`;
  }

  private rebuildGalaxy(galaxy: Galaxy): void {
    this.disposeGroup(this.galaxyGroup);
    this.clearLabels();
    this.proxies = [];
    this.starMeshes.clear();

    // Verbindungen: bekannte heller als unbekannte.
    const knownPts: number[] = [];
    const unknownPts: number[] = [];
    for (const l of galaxy.links) {
      const a = galaxyNode(galaxy, l.a)!;
      const b = galaxyNode(galaxy, l.b)!;
      const pa = worldPos(a, 0.5);
      const pb = worldPos(b, 0.5);
      const bothKnown = galaxyDiscovery(galaxy, l.a).discovered && galaxyDiscovery(galaxy, l.b).discovered;
      const arr = bothKnown ? knownPts : unknownPts;
      arr.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z);
    }
    const makeLines = (pts: number[], color: number, opacity: number): void => {
      if (!pts.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      this.galaxyGroup.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
        color, transparent: true, opacity,
      })));
    };
    makeLines(knownPts, 0x6fa8d8, 0.42);
    makeLines(unknownPts, 0x405070, 0.14);

    // Sterne als 3D-Kugeln + Leucht-Sprite + Trefferzone + HTML-Label.
    for (const node of galaxy.systems) {
      const disc = galaxyDiscovery(galaxy, node.id);
      const pos = worldPos(node);
      const radius = galaxyStarRadius(node.star.spectralClass) * (disc.discovered ? 1 : 0.55);
      const color = disc.discovered ? galaxyStarColor(node.star.spectralClass) : '#5f6f8c';
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        emissive: new THREE.Color(color),
        emissiveIntensity: disc.discovered ? 0.85 : 0.2,
        roughness: 0.55,
        metalness: 0.05,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 14, 10), mat);
      mesh.position.copy(pos);
      this.galaxyGroup.add(mesh);

      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.glowTexture(disc.discovered ? color : '#6a7a96'),
        color: disc.discovered ? new THREE.Color(color) : new THREE.Color('#6a7a96'),
        transparent: true,
        opacity: disc.discovered ? 0.75 : 0.22,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }));
      glow.position.copy(pos);
      const gs = disc.discovered ? radius * 7.5 : radius * 4;
      glow.scale.set(gs, gs, 1);
      this.galaxyGroup.add(glow);

      const proxyR = Math.max(11, radius * 3.2);
      const proxy = new THREE.Mesh(
        new THREE.SphereGeometry(proxyR, 8, 6),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
      );
      proxy.position.copy(pos);
      proxy.userData.systemId = node.id;
      this.galaxyGroup.add(proxy);
      this.proxies.push(proxy);
      this.starMeshes.set(node.id, { mesh, glow, radius });

      if (disc.discovered) {
        const el = document.createElement('div');
        el.className = 'galaxy-label' + (node.id === galaxy.currentSystemId ? ' is-current' : '') + (disc.visited ? ' is-visited' : '');
        el.innerHTML = `<span class="galaxy-label-name">${node.name}</span>`
          + `<span class="galaxy-label-sub">${disc.visited ? 'besucht' : 'entdeckt'} · ${node.star.spectralClass}</span>`;
        el.style.pointerEvents = 'auto';
        el.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.onPick(node.id);
        });
        el.addEventListener('dblclick', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.onActivate(node.id);
        });
        this.labelLayer.appendChild(el);
        this.labelEls.set(node.id, el);
      }
    }
  }

  setVisible(v: boolean): void {
    if (this.visible === v) return;
    this.visible = v;
    this.renderer.domElement.style.display = v ? 'block' : 'none';
    this.labelLayer.style.display = v && this.showLabels ? 'block' : 'none';
  }

  setDisplayOptions(opts: { showLabels?: boolean }): void {
    if (opts.showLabels !== undefined) {
      this.showLabels = opts.showLabels;
      this.labelLayer.style.display = this.visible && this.showLabels ? 'block' : 'none';
    }
  }

  resize(stage: HTMLElement): void {
    const w = Math.max(320, stage.clientWidth || 960);
    const h = Math.max(240, stage.clientHeight || 640);
    if (w === this.lastW && h === this.lastH) return;
    this.lastW = w; this.lastH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  resetView(): void {
    this.target.set(0, 0, 0);
    this.viewDistance = 780;
    this.transition = null;
  }

  centerOn(systemId: number): void {
    const g = this.currentGalaxy;
    if (!g) return;
    const node = galaxyNode(g, systemId);
    if (!node) return;
    const p = worldPos(node);
    this.target.set(p.x, 0, p.z);
  }

  private currentGalaxy: Galaxy | null = null;

  /** Fokusübergang: zoomt auf ein System und ruft danach `onDone` auf. */
  zoomToSystem(systemId: number, onDone: () => void): boolean {
    const g = this.currentGalaxy;
    const node = g ? galaxyNode(g, systemId) : null;
    if (!node) { onDone(); return false; }
    const p = worldPos(node);
    this.transition = {
      node,
      elapsed: 0,
      duration: 0.6,
      startTarget: this.target.clone(),
      startDist: this.viewDistance,
      onDone,
    };
    return true;
  }

  private panByPixels(dx: number, dy: number): void {
    const h = this.lastH || 640;
    const worldPerPx = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.viewDistance) / h;
    this.target.x -= dx * worldPerPx;
    this.target.z -= (dy * worldPerPx) / 0.86;
  }

  private pickAt(clientX: number, clientY: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.proxies, false);
    if (!hits.length) return null;
    return hits[0].object.userData.systemId as number;
  }

  private updateTravel(galaxy: Galaxy, simDays: number): void {
    if (this.routeLine) {
      this.routeLine.geometry.dispose();
      (this.routeLine.material as THREE.Material).dispose();
      this.routeGroup.remove(this.routeLine);
      this.routeLine = null;
    }
    const travel = galaxy.travel;
    if (!travel) {
      this.ship.visible = false;
      this.shipGlow.visible = false;
      return;
    }
    const pts = travel.path
      .map((id) => galaxyNode(galaxy, id))
      .filter((n): n is GalaxySystemNode => n !== null)
      .map((n) => worldPos(n, 2.2));
    if (pts.length >= 2) {
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      this.routeLine = new THREE.Line(geo, new THREE.LineBasicMaterial({
        color: 0x9fe6ff, transparent: true, opacity: 0.85,
      }));
      this.routeGroup.add(this.routeLine);
    }
    const pos = travelPosition(travel, galaxy, simDays);
    const shipPos = new THREE.Vector3(pos.x, pos.z * 2.5 + 4, pos.y);
    this.ship.position.copy(shipPos);
    this.ship.rotation.y = simDays * 1.4;
    this.ship.visible = true;
    this.shipGlow.position.copy(shipPos);
    this.shipGlow.visible = true;
  }

  private updateLabels(galaxy: Galaxy): void {
    if (!this.showLabels) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = rect.width, h = rect.height;
    if (w === 0 || h === 0) return;
    for (const [id, el] of this.labelEls) {
      if (!galaxyDiscovery(galaxy, id).discovered) { el.style.display = 'none'; continue; }
      const node = galaxyNode(galaxy, id);
      if (!node) { el.style.display = 'none'; continue; }
      const pos = worldPos(node, 5);
      const proj = pos.clone().project(this.camera);
      const inside = proj.z > -1 && proj.z < 1 && Math.abs(proj.x) < 1.25 && Math.abs(proj.y) < 1.25;
      el.style.display = inside ? 'block' : 'none';
      if (!inside) continue;
      el.style.left = `${(proj.x * 0.5 + 0.5) * w}px`;
      el.style.top = `${(-proj.y * 0.5 + 0.5) * h}px`;
      // Abwechselnd über/unter dem Stern, damit dichte Cluster lesbar bleiben.
      el.style.transform = id % 2 === 1 ? 'translate(-50%, 7px)' : 'translate(-50%, calc(-100% - 5px))';
      el.style.zIndex = id === this.selectedId ? '3' : id === this.hoverId ? '2' : id === galaxy.currentSystemId ? '1' : '';
      el.classList.toggle('is-active', id === this.selectedId);
      el.classList.toggle('is-hover', id === this.hoverId && id !== this.selectedId);
    }
  }

  show(p: GalaxyView3DParams, dtSec: number): void {
    this.currentGalaxy = p.galaxy;
    this.selectedId = p.selectedId;
    this.hoverId = p.hoverId;
    this.showLabels = p.showLabels ?? true;
    this.labelLayer.style.display = this.visible && this.showLabels ? 'block' : 'none';

    const sig = this.galaxySignature(p.galaxy);
    if (sig !== this.signature) {
      this.signature = sig;
      this.rebuildGalaxy(p.galaxy);
    }

    const dt = Math.max(0, Math.min(0.1, dtSec));
    if (this.transition) {
      const tr = this.transition;
      tr.elapsed += dt;
      const t = Math.max(0, Math.min(1, tr.elapsed / tr.duration));
      const ease = t * t * (3 - 2 * t);
      const pNode = worldPos(tr.node);
      this.target.lerpVectors(tr.startTarget, new THREE.Vector3(pNode.x, 0, pNode.z), ease);
      this.viewDistance = tr.startDist + (125 - tr.startDist) * ease;
      if (t >= 1) {
        const done = tr.onDone;
        this.transition = null;
        done();
      }
    }

    const offset = new THREE.Vector3(0, this.viewDistance * 0.82, this.viewDistance * 0.5);
    this.camera.position.copy(this.target).add(offset);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();

    // Auswahl-/Aktuelle-Markierung.
    const sel = p.selectedId !== null ? galaxyNode(p.galaxy, p.selectedId) : null;
    if (sel) {
      const sp = worldPos(sel, 0.6);
      const r = galaxyStarRadius(sel.star.spectralClass) * 2.6 + 2;
      this.selectionRing.position.copy(sp);
      this.selectionRing.scale.setScalar(r);
      this.selectionRing.visible = true;
    } else {
      this.selectionRing.visible = false;
    }
    const cur = galaxyNode(p.galaxy, p.galaxy.currentSystemId);
    if (cur) {
      const cp = worldPos(cur, 0.4);
      const r = galaxyStarRadius(cur.star.spectralClass) * 2.1 + 3;
      this.currentRing.position.copy(cp);
      this.currentRing.scale.setScalar(r);
      this.currentRing.visible = true;
    } else {
      this.currentRing.visible = false;
    }

    this.updateTravel(p.galaxy, p.simDays);
    this.renderer.render(this.scene, this.camera);
    this.updateLabels(p.galaxy);
  }

  /** Für das Panel: Bildschirmkoordinaten eines Systems (0..1) oder null. */
  screenPositionOf(systemId: number): { x: number; y: number } | null {
    const g = this.currentGalaxy;
    const node = g ? galaxyNode(g, systemId) : null;
    if (!node) return null;
    const p = worldPos(node).project(this.camera);
    return { x: p.x * 0.5 + 0.5, y: -p.y * 0.5 + 0.5 };
  }

  homeDistanceLy(systemId: number): number | null {
    const g = this.currentGalaxy;
    if (!g) return null;
    const home = galaxyNode(g, 0);
    const node = galaxyNode(g, systemId);
    return home && node ? galaxyDistanceLy(home, node) : null;
  }

  dispose(): void {
    this.renderer.dispose();
    this.labelLayer.remove();
  }
}
