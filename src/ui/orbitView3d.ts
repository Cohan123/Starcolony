/**
 * Dreidimensionale Orbit-Ansicht (Three.js, Retro-/Pixeloptik).
 *
 * Planet als Low-Poly-Kugel (flat shading, 40×28 Segmente) mit prozedural
 * generierter Canvas-Textur je Planetentyp (Eis/Lava/Wüste/Erdähnlich/
 * Ozean/Stein). Gerendert wird bewusst mit niedriger Pixelauflösung
 * (Pixel-Ratio ~0.4, CSS-Upscaling mit `image-rendering: pixelated`) —
 * modern interpretierte Retro-/Pixeloptik.
 *
 * Stadtlichter: Sobald Kolonien existieren, leuchten warme Punkte auf der
 * Nachtseite um die Kolonie-Kacheln (Abbildung Weltkarte → Kugel, wie in
 * Total-War-Weltkarten). Anzahl skaliert mit Koloniezahl und Bevölkerung.
 * Orbitalstrukturen sitzen als einfache 3D-Modelle auf geneigten Ringen
 * und sind per Raycast auswählbar.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { OrbitalStructure } from '../orbit/orbital';
import { ORBIT_ENTRY_DISTANCE_FRACTION } from './systemView3d';

export interface ColonyLightSource {
  /** Index in der Kolonienliste (für Klick-Auswahl). */
  index: number;
  tileX: number;
  tileY: number;
  population: number;
  width: number;
  height: number;
}

export type OrbitPickResult =
  | { kind: 'structure'; id: number }
  | { kind: 'colony'; index: number }
  | null;

/** Oberflächenposition (lat/lon aus Weltkarte) eines Kolonie-Tiles auf der Kugel. */
export function colonySurfacePosition(c: ColonyLightSource, radius: number): THREE.Vector3 {
  const lon = (c.tileX / Math.max(1, c.width)) * Math.PI * 2;
  const lat = (0.5 - c.tileY / Math.max(1, c.height)) * Math.PI;
  return new THREE.Vector3(
    radius * Math.cos(lat) * Math.cos(lon),
    radius * Math.sin(lat),
    -radius * Math.cos(lat) * Math.sin(lon),
  );
}

export interface OrbitView3DParams {
  planetId: number;
  planetName: string;
  kind: string;
  seed: number;
  /** Monde des Planeten (aus den Systemdaten: Name, Radius km, Orbitdistanz km). */
  moons?: Array<{ name: string; radiusKm: number; orbitKm: number }>;
  planetRadiusKm?: number;
  structures: OrbitalStructure[];
  selectedId: number | null;
  selectedColonyIndex?: number | null;
  colonies: ColonyLightSource[];
  /** Globale Simulationszeit in Tagen (steuert Rotation, Wolken, Monde). */
  simDays?: number;
  /** Rotationswinkel des Planeten (0..2π) aus der globalen Uhr. */
  rotationAngle?: number;
  /** Achsneigung in Radiant (aus dem Zeitmodell). */
  axialTiltRad?: number;
}

/** Anzahl Stadtlichter je Kolonie aus der Bevölkerung (mehr Kolonisten = mehr Lichtpunkte). */
export function cityLightCountForPopulation(population: number): number {
  return Math.max(24, Math.min(280, Math.round(24 + population * 1.6)));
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

/**
 * Positionen der Stadtlicht-Punkte auf der Kugel (rein rechnerisch, deterministisch):
 * Cluster um die lat/lon der Kolonie-Kachel, Streuung wächst mit der Bevölkerung.
 */
export function colonyLightPositions(colonies: ColonyLightSource[], radius: number, seed: number): Float32Array {
  const out: number[] = [];
  colonies.forEach((c, idx) => {
    const rng = mulberry32((seed ^ Math.imul(idx + 1, 0x9e3779b1) ^ Math.imul(c.tileX * 131 + c.tileY, 2654435761)) >>> 0);
    const count = cityLightCountForPopulation(c.population);
    const lon0 = (c.tileX / Math.max(1, c.width)) * Math.PI * 2;
    const lat0 = (0.5 - c.tileY / Math.max(1, c.height)) * Math.PI;
    const spread = 0.05 + Math.min(0.1, c.population / 600);
    for (let i = 0; i < count; i++) {
      // Zwei Gauss-artige Zufallswerte näherungsweise (Summe zweier Uniformen).
      const dx = (rng() + rng() - 1) * spread;
      const dy = (rng() + rng() - 1) * spread;
      const lat = Math.max(-1.45, Math.min(1.45, lat0 + dy));
      const lon = lon0 + dx;
      const r = radius * 1.015;
      out.push(r * Math.cos(lat) * Math.cos(lon), r * Math.sin(lat), -r * Math.cos(lat) * Math.sin(lon));
    }
  });
  return new Float32Array(out);
}

/** Szenen-Orbitradius eines Mondes: logarithmisch komprimiert aus der echten Distanz (20.000–400.000 km → 17–30 Einheiten bei Planetenradius 10). */
export function moonSceneRadius(orbitKm: number): number {
  const lo = Math.log10(20000), hi = Math.log10(400000);
  const tt = Math.max(0, Math.min(1, (Math.log10(Math.max(20000, orbitKm)) - lo) / (hi - lo)));
  return PLANET_RADIUS * (1.7 + 1.3 * tt);
}

/** Umlaufgeschwindigkeit (rad/s), Kepler-artig: T ∝ a^1.5, normiert auf ~18 s bei 20.000 km, langsam gedeckelt. */
export function moonOrbitSpeed(orbitKm: number): number {
  return Math.max(0.015, Math.min(0.35, 0.35 * Math.pow(20000 / Math.max(20000, orbitKm), 1.5)));
}

/** Mondradius in Szeneneinheiten relativ zum Planetenradius (geklemmt 0,4–2,2). */
export function moonSceneScale(moonRadiusKm: number, planetRadiusKm: number): number {
  return Math.max(0.4, Math.min(2.2, PLANET_RADIUS * (moonRadiusKm / Math.max(500, planetRadiusKm))));
}

// ---------- Prozedurale Texturen je Planetentyp (deterministisch je Seed) ----------

function blob(ctx: CanvasRenderingContext2D, rng: () => number, cx: number, cy: number, r: number, color: string): void {
  ctx.fillStyle = color;
  const n = 7;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2;
    const rr = r * (0.55 + rng() * 0.6);
    ctx.beginPath();
    ctx.arc(cx + Math.cos(ang) * r * 0.4, cy + Math.sin(ang) * r * 0.4, rr, 0, Math.PI * 2);
    ctx.fill();
  }
}

function speckle(ctx: CanvasRenderingContext2D, rng: () => number, w: number, h: number, colors: string[], count: number, size = 2): void {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[Math.floor(rng() * colors.length)];
    ctx.fillRect(rng() * w, rng() * h, size, size);
  }
}

function crack(ctx: CanvasRenderingContext2D, rng: () => number, w: number, h: number, color: string, lw: number, count: number): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  for (let i = 0; i < count; i++) {
    let x = rng() * w, y = rng() * h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = 5 + Math.floor(rng() * 7);
    for (let s = 0; s < steps; s++) {
      x += (rng() - 0.5) * 46;
      y += (rng() - 0.5) * 26;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

export interface PlanetTextures { map: THREE.Texture; emissiveMap?: THREE.Texture; clouds?: THREE.Texture }

export function makePlanetTextures(kind: string, seed: number): PlanetTextures {
  const W = 512, H = 256;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d')!;
  const rng = mulberry32(seed >>> 0 || 1);
  let emissiveCanvas: HTMLCanvasElement | undefined;

  const finish = (clouds?: HTMLCanvasElement): PlanetTextures => {
    const map = new THREE.CanvasTexture(cv);
    map.magFilter = THREE.NearestFilter;
    map.minFilter = THREE.NearestMipmapLinearFilter;
    map.colorSpace = THREE.SRGBColorSpace;
    const out: PlanetTextures = { map };
    if (emissiveCanvas) {
      const em = new THREE.CanvasTexture(emissiveCanvas);
      em.magFilter = THREE.NearestFilter;
      em.minFilter = THREE.NearestMipmapLinearFilter;
      em.colorSpace = THREE.SRGBColorSpace;
      out.emissiveMap = em;
    }
    if (clouds) {
      const ct = new THREE.CanvasTexture(clouds);
      ct.magFilter = THREE.NearestFilter;
      ct.minFilter = THREE.NearestMipmapLinearFilter;
      out.clouds = ct;
    }
    return out;
  };
  const makeClouds = (): HTMLCanvasElement => {
    const cc = document.createElement('canvas');
    cc.width = W; cc.height = H;
    const g = cc.getContext('2d')!;
    g.clearRect(0, 0, W, H);
    for (let i = 0; i < 26; i++) {
      const x = rng() * W, y = H * 0.12 + rng() * H * 0.76;
      blob(g, rng, x, y, 9 + rng() * 18, 'rgba(255,255,255,0.5)');
    }
    return cc;
  };
  const polarCaps = (color: string, hh: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, hh);
    ctx.fillRect(0, H - hh, W, hh);
    for (let i = 0; i < 60; i++) {
      ctx.fillRect(rng() * W, rng() * hh, 3, 2);
      ctx.fillRect(rng() * W, H - hh + rng() * hh, 3, 2);
    }
  };

  switch (kind) {
    case 'EARTH_LIKE': {
      ctx.fillStyle = '#1d4e89'; ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 8; i++) {
        const cx = rng() * W, cy = H * 0.22 + rng() * H * 0.56;
        blob(ctx, rng, cx, cy, 18 + rng() * 26, '#2e7d46');
        blob(ctx, rng, cx + 14, cy + 8, 10 + rng() * 14, '#8a7a4a');
      }
      speckle(ctx, rng, W, H, ['#2f66a8', '#26538a'], 500);
      polarCaps('#eef6fb', 14);
      return finish(makeClouds());
    }
    case 'OCEAN': {
      ctx.fillStyle = '#144a73'; ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 22; i++) blob(ctx, rng, rng() * W, rng() * H, 16 + rng() * 30, '#2f7fc4');
      for (let i = 0; i < 5; i++) blob(ctx, rng, rng() * W, rng() * H, 4 + rng() * 6, '#5b8f5a');
      speckle(ctx, rng, W, H, ['#1d5c8f', '#3d8bc2'], 350);
      return finish(makeClouds());
    }
    case 'DESERT': {
      ctx.fillStyle = '#d9b45b'; ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 24; i++) {
        ctx.fillStyle = i % 2 ? '#c49a3f' : '#e8cc82';
        const y = (i / 24) * H + rng() * 8;
        ctx.fillRect(0, y, W, 4 + rng() * 7);
      }
      for (let i = 0; i < 6; i++) blob(ctx, rng, rng() * W, rng() * H, 8 + rng() * 14, '#b0822f');
      speckle(ctx, rng, W, H, ['#a87c2c', '#ecd28f', '#6e4f1d'], 700);
      return finish(makeClouds());
    }
    case 'ICE': {
      ctx.fillStyle = '#bcd9ea'; ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 18; i++) blob(ctx, rng, rng() * W, rng() * H, 14 + rng() * 24, '#e6f3fa');
      crack(ctx, rng, W, H, '#5b8fb4', 1.4, 26);
      crack(ctx, rng, W, H, '#7fb2d4', 1, 20);
      speckle(ctx, rng, W, H, ['#ffffff', '#8fc3e0'], 500);
      polarCaps('#ffffff', 20);
      return finish();
    }
    case 'LAVA': {
      emissiveCanvas = document.createElement('canvas');
      emissiveCanvas.width = W; emissiveCanvas.height = H;
      const em = emissiveCanvas.getContext('2d')!;
      em.fillStyle = '#000'; em.fillRect(0, 0, W, H);
      ctx.fillStyle = '#241612'; ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 22; i++) blob(ctx, rng, rng() * W, rng() * H, 14 + rng() * 26, '#3a2119');
      // Glühende Risse + Magmaseen auf Diffuse- und Emissive-Map.
      const lavaCrack = (g: CanvasRenderingContext2D, color: string, lw: number) => {
        g.strokeStyle = color; g.lineWidth = lw;
        for (let i = 0; i < 30; i++) {
          let x = rng() * W, y = rng() * H;
          g.beginPath(); g.moveTo(x, y);
          const steps = 4 + Math.floor(rng() * 6);
          for (let s = 0; s < steps; s++) { x += (rng() - 0.5) * 70; y += (rng() - 0.5) * 30; g.lineTo(x, y); }
          g.stroke();
        }
      };
      lavaCrack(ctx, '#e06a2c', 2.4);
      lavaCrack(em, '#ff7a26', 2.4);
      for (let i = 0; i < 10; i++) {
        const x = rng() * W, y = rng() * H, r = 4 + rng() * 10;
        ctx.fillStyle = '#f59e0b'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        em.fillStyle = '#ffb054'; em.beginPath(); em.arc(x, y, r, 0, Math.PI * 2); em.fill();
      }
      speckle(ctx, rng, W, H, ['#120a08', '#4a2c20'], 400);
      return finish();
    }
    case 'GAS': {
      const bands = ['#d9b98a', '#b98a5a', '#e8d3ae', '#a8744a', '#cfa878', '#8f6a45'];
      for (let i = 0; i < 18; i++) {
        ctx.fillStyle = bands[i % bands.length];
        ctx.fillRect(0, (i / 18) * H, W, H / 18 + 2);
      }
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = 'rgba(255,240,214,0.25)';
        ctx.beginPath(); ctx.ellipse(rng() * W, rng() * H, 22 + rng() * 30, 5 + rng() * 6, 0, 0, Math.PI * 2); ctx.fill();
      }
      return finish();
    }
    default: { // ROCKY / Steinplanet
      ctx.fillStyle = '#6e6259'; ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 26; i++) blob(ctx, rng, rng() * W, rng() * H, 12 + rng() * 26, i % 2 ? '#7d7166' : '#5d524b');
      for (let i = 0; i < 26; i++) { // Krater
        const x = rng() * W, y = rng() * H, r = 2 + rng() * 6;
        ctx.fillStyle = '#4a4038'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#9a8d7d'; ctx.beginPath(); ctx.arc(x - r * 0.2, y - r * 0.2, r * 0.8, Math.PI, Math.PI * 1.6); ctx.stroke();
      }
      speckle(ctx, rng, W, H, ['#574c43', '#8a7d6f', '#3f372f'], 700);
      return finish();
    }
  }
}

// ---------- Die 3D-Ansicht selbst ----------

const PLANET_RADIUS = 10;

export class OrbitView3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private planetGroup = new THREE.Group();
  private spinGroup = new THREE.Group();
  private moonGroup = new THREE.Group();
  private moonPivots: Array<{ pivot: THREE.Group; speed: number; basePhase: number }> = [];
  private structureGroup = new THREE.Group();
  private lightsPoints: THREE.Points | null = null;
  private cloudMesh: THREE.Mesh | null = null;
  private structureMeshes: THREE.Mesh[] = [];
  private planetKey = '';
  private lightsKey = '';
  private structKey = '';
  private selectedId: number | null = null;
  private raycaster = new THREE.Raycaster();
  private onPick: (result: OrbitPickResult) => void;
  private colonyGroup = new THREE.Group();
  private colonyProxyMeshes: THREE.Mesh[] = [];
  private colonyKey = '';
  /** Callback: Zoom-out über die Obergrenze hinaus → zurück ins Sonnensystem. */
  onZoomOut: (() => void) | null = null;
  private zoomOutArmed = true;
  /** Wheel-Absicht „herauszoomen“ — wird im nächsten Frame nach controls.update() geprüft. */
  private zoomOutWheelPending = false;

  constructor(stage: HTMLElement, onPick: (result: OrbitPickResult) => void) {
    this.onPick = onPick;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
    this.renderer.setPixelRatio(0.4); // Retro-Pixeloptik: niedrige interne Auflösung, CSS skaliert pixelig.
    this.renderer.domElement.style.background = '#05070d';
    this.renderer.domElement.id = 'three-canvas';
    this.renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;display:none;';
    stage.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(45, 1.6, 0.1, 500);
    this.camera.position.set(0, PLANET_RADIUS * 0.85, PLANET_RADIUS * 2.7);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.45;
    this.controls.minDistance = PLANET_RADIUS * 1.45;
    this.controls.maxDistance = PLANET_RADIUS * 8;
    // Mausrad-Zoom heraus über die Obergrenze hinaus → zurück ins Sonnensystem
    // (die Sonnensystem-Ansicht fokussiert dann wieder den Planeten).
    // Wichtig: nicht synchron im Wheel-Event prüfen, sondern erst NACH dem
    // nächsten controls.update() (OrbitControls clampt die Distanz erst dort).
    // Capturing an der Canvas, damit wir vor den Controls laufen — markiert
    // nur die Absicht; die eigentliche Prüfung macht show() im Frame danach.
    this.renderer.domElement.addEventListener('wheel', (ev) => {
      if (ev.deltaY > 0) this.zoomOutWheelPending = true;
    }, { passive: true, capture: true });

    this.scene.background = new THREE.Color('#05070d');
    this.scene.add(new THREE.AmbientLight(0x8899bb, 0.55));
    const sun = new THREE.DirectionalLight(0xfff2d8, 2.4);
    sun.position.set(30, 12, 24);
    this.scene.add(sun);

    // Sternhimmel (Punkte auf weiter Kugelschale).
    const starRng = mulberry32(987654);
    const starPos: number[] = [];
    for (let i = 0; i < 900; i++) {
      const r = 120 + starRng() * 80;
      const th = starRng() * Math.PI * 2;
      const ph = Math.acos(2 * starRng() - 1);
      starPos.push(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th));
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
    this.scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xcfe0ff, size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0.85 })));

    this.scene.add(this.planetGroup);
    this.planetGroup.rotation.z = 0.18; // Achsneigung des Planeten
    this.planetGroup.add(this.spinGroup);
    this.planetGroup.add(this.moonGroup);
    this.spinGroup.add(this.colonyGroup);
    this.structureGroup.rotation.x = 1.15;
    this.scene.add(this.structureGroup);

    let downX = 0, downY = 0;
    this.renderer.domElement.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; });
    this.renderer.domElement.addEventListener('click', (e) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return; // war ein Kamera-Drag
      this.onPick(this.pickAt(e.clientX, e.clientY));
    });
    this.resize(stage);
  }

  private visible = false;

  setVisible(v: boolean): void {
    if (this.visible === v) return;
    this.visible = v;
    this.renderer.domElement.style.display = v ? 'block' : 'none';
    if (v) { this.zoomOutArmed = true; this.zoomOutWheelPending = false; }
  }

  /**
   * Zoom-out-Erkennung (reine Logik, testbar): true, wenn der Nutzer an der
   * Obergrenze weiter herauszoomt. Läuft im Frame NACH controls.update().
   */
  static shouldZoomOut(cameraDistance: number, maxDistance: number, wheelOut: boolean): boolean {
    return wheelOut && cameraDistance >= maxDistance * 0.99;
  }

  private checkZoomOut(): void {
    if (!this.zoomOutWheelPending) return;
    this.zoomOutWheelPending = false;
    if (!this.zoomOutArmed) return;
    const dist = this.camera.position.distanceTo(this.controls.target);
    if (OrbitView3D.shouldZoomOut(dist, this.controls.maxDistance, true)) {
      this.zoomOutArmed = false;
      this.onZoomOut?.();
    }
  }

  /** Kamera auf die Einstiegsdistanz der Orbitalansicht setzen (nahtlose Übergabe). */
  applyEntryDistance(): void {
    // Ziel-Distanz auf die Einstiegsdistanz setzen (Bug #4: OrbitControls
    // clampt nur die Distanz, nicht die Richtung — wir müssen die Position
    // selbst auf entryDistance setzen, sonst bleibt die alte Kameradistanz).
    const entry = PLANET_RADIUS * 2.7 * ORBIT_ENTRY_DISTANCE_FRACTION;
    const dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0.85, 2.7);
    dir.normalize();
    this.controls.target.set(0, 0, 0); // Orbit-Ansicht: Ziel = Planetenmittelpunkt
    this.camera.position.copy(dir.multiplyScalar(entry));
    this.controls.update();
  }

  private lastW = 0;
  private lastH = 0;

  resize(stage: HTMLElement): void {
    const w = Math.max(320, stage.clientWidth || 960);
    const h = Math.max(240, stage.clientHeight || 640);
    if (w === this.lastW && h === this.lastH) return;
    this.lastW = w; this.lastH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) {
        const anyM = m as THREE.MeshStandardMaterial;
        anyM.map?.dispose();
        anyM.emissiveMap?.dispose();
        m.dispose();
      }
    });
    group.clear();
  }

  private rebuildPlanet(p: OrbitView3DParams): void {
    this.disposeGroup(this.planetGroup);
    this.cloudMesh = null;
    this.lightsPoints = null;
    this.moonPivots = [];
    this.spinGroup = new THREE.Group();
    this.moonGroup = new THREE.Group();
    this.colonyGroup = new THREE.Group();
    this.colonyProxyMeshes = [];
    this.colonyKey = '';
    this.planetGroup.add(this.spinGroup);
    this.spinGroup.add(this.colonyGroup);
    this.planetGroup.add(this.moonGroup);
    this.spinGroup.add(this.colonyGroup);
    const tex = makePlanetTextures(p.kind, p.seed);
    const mat = new THREE.MeshStandardMaterial({
      map: tex.map,
      roughness: p.kind === 'OCEAN' || p.kind === 'EARTH_LIKE' ? 0.75 : 1,
      metalness: 0,
      flatShading: true,
      ...(tex.emissiveMap ? { emissiveMap: tex.emissiveMap, emissive: new THREE.Color('#ff8c3a'), emissiveIntensity: 1.6 } : {}),
    });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(PLANET_RADIUS, 40, 28), mat);
    this.spinGroup.add(sphere);
    if (tex.clouds) {
      this.cloudMesh = new THREE.Mesh(
        new THREE.SphereGeometry(PLANET_RADIUS * 1.018, 40, 28),
        new THREE.MeshStandardMaterial({ map: tex.clouds, transparent: true, depthWrite: false, flatShading: true }),
      );
      this.spinGroup.add(this.cloudMesh);
    }
    this.rebuildMoons(p);
  }

  private rebuildMoons(p: OrbitView3DParams): void {
    this.disposeGroup(this.moonGroup);
    this.moonPivots = [];
    const moons = p.moons ?? [];
    const planetR = p.planetRadiusKm ?? 6371;
    moons.forEach((m, i) => {
      const pivot = new THREE.Group();
      pivot.rotation.x = 0.06 + i * 0.09; // leicht gegeneinander geneigte Bahnebenen
      const basePhase = i * 2.1;
      pivot.rotation.y = basePhase; // Startphase je Mond versetzt
      const tex = makePlanetTextures('ROCKY', (p.seed ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0);
      const moon = new THREE.Mesh(
        new THREE.SphereGeometry(moonSceneScale(m.radiusKm, planetR), 20, 14),
        new THREE.MeshStandardMaterial({ map: tex.map, roughness: 1, metalness: 0, flatShading: true }),
      );
      moon.position.set(moonSceneRadius(m.orbitKm), 0, 0);
      pivot.add(moon);
      // Bahnelene Linie
      const rad = moonSceneRadius(m.orbitKm);
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 72; k++) {
        const a = (k / 72) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * rad, 0, Math.sin(a) * rad));
      }
      const ring = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x9fb4d8, transparent: true, opacity: 0.28 }),
      );
      pivot.add(ring);
      this.moonGroup.add(pivot);
      this.moonPivots.push({ pivot, speed: moonOrbitSpeed(m.orbitKm), basePhase });
    });
  }

  private rebuildLights(p: OrbitView3DParams): void {
    if (this.lightsPoints) {
      this.planetGroup.remove(this.lightsPoints);
      this.lightsPoints.geometry.dispose();
      (this.lightsPoints.material as THREE.Material).dispose();
      this.lightsPoints = null;
    }
    if (!p.colonies.length) return;
    const positions = colonyLightPositions(p.colonies, PLANET_RADIUS, p.seed);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffd27a, size: PLANET_RADIUS * 0.028, sizeAttenuation: true,
      transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.lightsPoints = new THREE.Points(geo, mat);
    this.spinGroup.add(this.lightsPoints);
  }

  private rebuildStructures(p: OrbitView3DParams): void {
    this.disposeGroup(this.structureGroup);
    this.structureMeshes = [];
    const slotsTotal = Math.max(4, p.structures.length + 1);
    for (let slot = 0; slot < slotsTotal; slot++) {
      const rad = PLANET_RADIUS + 4.5 + slot * 2.6;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * rad, 0, Math.sin(a) * rad));
      }
      const ringGeo = new THREE.BufferGeometry().setFromPoints(pts);
      this.structureGroup.add(new THREE.LineLoop(ringGeo, new THREE.LineBasicMaterial({ color: 0xb4c8e6, transparent: true, opacity: 0.22 })));
    }
    for (const s of p.structures) {
      const rad = PLANET_RADIUS + 4.5 + s.slot * 2.6;
      const ang = s.slot * 2.399963 + 0.6;
      const g = new THREE.Group();
      g.position.set(Math.cos(ang) * rad, 0, Math.sin(ang) * rad);
      const mat = new THREE.MeshStandardMaterial({
        color: s.type === 'SOLAR_ARRAY' ? '#3a6fd8' : s.type === 'ORBITAL_STATION' ? '#e8c07a' : '#cbd5e1',
        roughness: 0.6, metalness: 0.35, flatShading: true,
        emissive: new THREE.Color(this.selectedId === s.id ? '#7a4a12' : '#000000'),
      });
      const add = (geo: THREE.BufferGeometry, x = 0, y = 0, z = 0, rz = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.z = rz;
        m.userData.structureId = s.id;
        g.add(m);
        this.structureMeshes.push(m);
      };
      if (s.type === 'SPACE_DOCK') {
        add(new THREE.TorusGeometry(0.55, 0.16, 6, 14));
        add(new THREE.CylinderGeometry(0.12, 0.12, 1.1, 6), 0, 0, 0, Math.PI / 2.3);
      } else if (s.type === 'ORBITAL_STATION') {
        add(new THREE.CylinderGeometry(0.34, 0.34, 1.0, 8));
        add(new THREE.BoxGeometry(1.5, 0.08, 0.5), 0, 0.15, 0);
        add(new THREE.SphereGeometry(0.2, 8, 6), 0, 0.62, 0);
      } else {
        add(new THREE.BoxGeometry(1.7, 0.06, 0.9), 0, 0, 0, 0.5);
        add(new THREE.CylinderGeometry(0.09, 0.09, 0.7, 6));
      }
      this.structureGroup.add(g);
    }
  }

  /** Unsichtbare Trefferzonen über den Stadtlicht-Clustern (+ Auswahlring der gewählten Kolonie). */
  private rebuildColonyMarkers(p: OrbitView3DParams): void {
    this.disposeGroup(this.colonyGroup);
    this.colonyProxyMeshes = [];
    for (const c of p.colonies) {
      const pos = colonySurfacePosition(c, PLANET_RADIUS * 1.02);
      const proxy = new THREE.Mesh(
        new THREE.SphereGeometry(1.25, 10, 8),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
      );
      proxy.position.copy(pos);
      proxy.userData.colonyIndex = c.index;
      this.colonyGroup.add(proxy);
      this.colonyProxyMeshes.push(proxy);
      if (p.selectedColonyIndex === c.index) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(1.35, 0.07, 8, 28),
          new THREE.MeshBasicMaterial({ color: 0xffb454 }),
        );
        ring.position.copy(pos);
        ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), pos.clone().normalize());
        this.colonyGroup.add(ring);
      }
    }
  }

  private pickAt(clientX: number, clientY: number): OrbitPickResult {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects([...this.colonyProxyMeshes, ...this.structureMeshes], false);
    if (!hits.length) return null;
    const ud = hits[0].object.userData;
    if (typeof ud.colonyIndex === 'number') return { kind: 'colony', index: ud.colonyIndex as number };
    if (typeof ud.structureId === 'number') return { kind: 'structure', id: ud.structureId as number };
    return null;
  }

  /** Aktuellen Zustand anzeigen + einen Frame rendern (dtSec = echte Zeitdifferenz). */
  show(p: OrbitView3DParams, dtSec: number): void {
    const planetKey = `${p.planetId}:${p.kind}:${p.seed}`;
    if (planetKey !== this.planetKey) {
      this.planetKey = planetKey;
      this.rebuildPlanet(p);
      this.lightsKey = '';
      this.applyEntryDistance();
    }
    const lightsKey = p.colonies.map((c) => `${c.tileX},${c.tileY}:${c.population}`).join('|');
    if (lightsKey !== this.lightsKey) {
      this.lightsKey = lightsKey;
      this.rebuildLights(p);
    }
    const colonyKey = `${p.selectedColonyIndex ?? ''}:${lightsKey}`;
    if (colonyKey !== this.colonyKey) {
      this.colonyKey = colonyKey;
      this.rebuildColonyMarkers(p);
    }
    const structKey = `${p.selectedId ?? ''}:${p.structures.map((s) => `${s.id}:${s.type}:${s.slot}`).join('|')}`;
    if (structKey !== this.structKey) {
      this.structKey = structKey;
      this.selectedId = p.selectedId;
      this.rebuildStructures(p);
    }
    // Eigene Achse: Spin-Gruppe dreht unter der Achsneigung (planetGroup.z).
    // Phase 1: Rotation, Wolken und Monde kommen absolut aus der globalen
    // Simulationszeit (deterministisch, pausiert mit der Uhr). Fehlt die
    // globale Zeit (Altaufruf), läuft die frühere dt-basierte Ersatzuhr.
    if (typeof p.axialTiltRad === 'number' && Number.isFinite(p.axialTiltRad)) {
      this.planetGroup.rotation.z = p.axialTiltRad;
    }
    const hasGlobalTime = typeof p.simDays === 'number' && Number.isFinite(p.simDays);
    if (hasGlobalTime) {
      const simDays = p.simDays as number;
      this.spinGroup.rotation.y = typeof p.rotationAngle === 'number' && Number.isFinite(p.rotationAngle)
        ? p.rotationAngle
        : simDays * 0.04;
      if (this.cloudMesh) this.cloudMesh.rotation.y = simDays * 0.015;
      for (const mp of this.moonPivots) mp.pivot.rotation.y = mp.basePhase + simDays * mp.speed * 0.1;
    } else {
      this.spinGroup.rotation.y += dtSec * 0.04;
      if (this.cloudMesh) this.cloudMesh.rotation.y += dtSec * 0.015;
      for (const mp of this.moonPivots) mp.pivot.rotation.y += dtSec * mp.speed;
    }
    this.controls.update();
    // Erst NACH dem Clamping prüfen (sonst ist die Distanz noch vom Vor-Frame).
    this.checkZoomOut();
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
