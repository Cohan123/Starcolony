/**
 * Dreidimensionales Sonnensystem (Three.js, gleiche Retro-/Pixeloptik wie die
 * Orbitansicht).
 *
 * Alle Planeten sind Low-Poly-Kugeln mit den prozeduralen Texturen der
 * Orbitansicht (`makePlanetTextures`), gewählt nach `classifyPlanetKind`
 * (Stein/Lava/Wüste/Eis/Erdähnlich/Ozean) bzw. `GAS` für Gasriesen.
 *
 * Bewegung wie in der Vorlage (AllSkyKamera-3D-Lab): Jeder Planet läuft auf
 * seiner elliptischen Bahn (Form deterministisch je Seed/ID), die Position
 * folgt der Kepler-Gleichung (mittlere Anomalie → exzentrische Anomalie).
 * Die Simulationszeit läuft mit 1 Tag/Sekunde und lässt sich im Panel nicht
 * ändern — Umlaufperioden kommen aus den echten AU (T = a^1,5 Jahre).
 *
 * Auswahl per Raycast (inkl. unsichtbarer Trefferzonen für kleine Planeten).
 * Ablauf (Mausrad-Zoom): Planeten anklicken → die Ansicht fokussiert sich
 * sanft auf den Planeten (Kamera-Ziel folgt danach seiner Bahn) → Mausrad
 * zoomt ans Orbit heran. Bei der Annäherung übernimmt die `OrbitView3D`;
 * zoomt man dort heraus, fährt die Kamera zurück zum fokussierten Planeten,
 * weiter heraus zum Sonnensystem (siehe `focusPlanet`, `onArrive`).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Planet, StarSystem } from '../system/starSystem';
import { classifyPlanetKind, PLANET_ZONE_MODIFIERS } from '../colony/zones';
import { makePlanetTextures, moonOrbitSpeed, moonSceneRadius, moonSceneScale } from './orbitView3d';
import { planetAxialTiltRad } from '../time/simulationClock';

/** Sonnenradius in Szeneneinheiten. */
export const SUN_RADIUS = 6;
/** Kleinster/Größter Planetenradius in der Systemkarte (Darstellung). */
export const SYSTEM_PLANET_MIN_R = 0.55;
export const SYSTEM_PLANET_MAX_R = 3.2;
/** Trefferzonen-Minimum für kleine Planeten (Anklickbarkeit). */
export const SYSTEM_PICK_MIN_R = 1.7;

/** Feste Kameraneigung der Systemansicht: Schrägansicht wie in der 2D-Ansicht (kein Kippen/Drehen). */
export const SYSTEM_VIEW_TILT = 0.42; // ~24° über der Bahnebene
/** Kamera-Entfernung der Gesamtansicht beim Zurücksetzen / bei leerem Fokus. */
export const SYSTEM_OVERVIEW_DISTANCE = 150;
/** Pan-Schritt je Pfeiltasten-Druck (in Szeneneinheiten, distanzabhängig skaliert). */
export const SYSTEM_PAN_STEP = 10;

export function systemPlanetRadius(radiusKm: number): number {
  const r = SYSTEM_PLANET_MIN_R + (Math.log10(Math.max(1000, radiusKm)) - 3) * 0.85;
  return Math.max(SYSTEM_PLANET_MIN_R, Math.min(SYSTEM_PLANET_MAX_R, r));
}

/** Pfeiltasten-Pan: Richtung in Karten-Einheiten (rechts = +X, hoch = −Z aus der festen Schrägansicht). */
export function systemPanDelta(key: string, distance: number): { dx: number; dz: number } | null {
  const step = SYSTEM_PAN_STEP * Math.max(0.25, distance / 100);
  switch (key) {
    case 'ArrowRight': return { dx: step, dz: 0 };
    case 'ArrowLeft': return { dx: -step, dz: 0 };
    case 'ArrowUp': return { dx: 0, dz: -step };
    case 'ArrowDown': return { dx: 0, dz: step };
    default: return null;
  }
}

/** Mittel-/Rechtsmaus-Pan: Pixel-Delta → Karten-Delta in der festen Schrägansicht (drag = Karte folgt dem Zeiger). */
export function panDeltaFromPixels(dxPx: number, dyPx: number, distance: number, viewportHeightPx: number): { dx: number; dz: number } {
  const worldPerPixel = (2 * Math.tan(THREE.MathUtils.degToRad(25)) * distance) / Math.max(120, viewportHeightPx);
  // Bildschirm-rechts = +X, Bildschirm-unten = +Z (Kamera blickt von +Z schräg
  // nach unten). Damit die Karte dem Zeiger folgt, muss die Kamera jeweils
  // entgegengesetzt wandern: rechts → −X, runter → −Z.
  const dx = -dxPx * worldPerPixel;
  const dz = -dyPx * worldPerPixel / Math.cos(SYSTEM_VIEW_TILT);
  return { dx: dx === 0 ? 0 : dx, dz: dz === 0 ? 0 : dz };
}

/** Logarithmisch komprimierter Darstellungs-Orbitradius aus der echten AU. */
export function systemOrbitRadius(orbitAU: number, maxOrbitAU: number): number {
  const lo = Math.log10(0.25), hi = Math.log10(Math.max(0.5, maxOrbitAU));
  const t = Math.max(0, Math.min(1, (Math.log10(Math.max(0.25, orbitAU)) - lo) / (hi - lo)));
  return 12 + t * 58;
}

/**
 * Umlaufgeschwindigkeit (rad/s): Kepler-Verhältnis (a^−1.5), lesbar langsam, gedeckelt.
 * @deprecated Wird durch die echte Kepler-Bewegung (1 Tag/Sekunde) ersetzt; bleibt
 * nur für Kompatibilität in Tests stehen.
 */
export function planetOrbitSpeed(orbitAU: number): number {
  return Math.max(0.004, Math.min(0.05, 0.05 * Math.pow(0.4 / Math.max(0.4, orbitAU), 1.5)));
}

/**
 * Simulationsgeschwindigkeit: 1 Tag pro Sekunde wie in der Vorlage — aber die
 * Vorlage zeigt Merkur (88 d) als schnellsten Körper; unsere innersten
 * Planeten (0,42 AU ≈ 99 d) sind vergleichbar, die äußeren (bis ~2,8 AU ≈
 * 1711 d) bewegen sich entsprechend langsamer. Damit Bewegung sichtbar ist,
 * läuft die Systemuhr mit 10 Tagen/Sekunde (Innere ~36°/s, 1-AU-Planet
 * ~10°/s, äußere ~2°/s) — weiterhin strikt Kepler-synchron (alle Planeten
 * teilen dieselbe Uhr, Perioden aus den echten AU).
 */
export const SIM_DAYS_PER_SECOND = 10;

/** Umlaufperiode in Tagen aus der großen Halbachse in AE (3. Keplersches Gesetz: T = a^1,5 Jahre). */
export function orbitalPeriodDays(orbitAU: number): number {
  return 365.25 * Math.pow(Math.max(0.05, orbitAU), 1.5);
}

/** Mittlere Anomalie → exzentrische Anomalie (Newton-Iteration, wie solveKepler in der Vorlage). */
export function solveKepler(meanAnomaly: number, eccentricity: number): number {
  const e = Math.max(0, Math.min(0.8, eccentricity));
  let eccentric = e < 0.8 ? meanAnomaly : Math.PI;
  for (let step = 0; step < 8; step++) {
    const delta = (eccentric - e * Math.sin(eccentric) - meanAnomaly) / (1 - e * Math.cos(eccentric));
    eccentric -= delta;
    if (Math.abs(delta) < 1e-7) break;
  }
  return eccentric;
}

function normalizeAngle(angle: number): number {
  const full = Math.PI * 2;
  return ((angle % full) + full) % full;
}

/**
 * Kepler-Position eines Planeten auf seiner Ellipse zum Simulationszeitpunkt:
 * mittlere Anomalie aus (simDays/Periode × 2π + Phase), dann exzentrische
 * Anomalie, daraus der elliptische Bahn-punkt (x/z in der Pivot-Ebene).
 */
export function keplerOrbitPoint(
  a: number,
  eccentricity: number,
  periapsis: number,
  phase: number,
  simDays: number,
  periodDays: number,
): { x: number; z: number } {
  const meanAnomaly = normalizeAngle(phase + ((simDays / Math.max(1, periodDays)) * Math.PI * 2));
  const eccentricAnomaly = solveKepler(meanAnomaly, eccentricity);
  return orbitPointAt(a, eccentricity, periapsis, eccentricAnomaly);
}

/** Deterministische Bahnform je Planet: leichte Elliptizität (0..~0,18) + Neigung + Anfangsphase aus Seed/ID. */
export function planetOrbitShape(seed: number, planetId: number): { eccentricity: number; tilt: number; periapsis: number; phase: number } {
  const rng = mulberry32((seed ^ Math.imul(planetId + 1, 0x85ebca6b)) >>> 0 || 1);
  return {
    eccentricity: 0.04 + rng() * 0.14,
    tilt: 0.02 + rng() * 0.16,
    periapsis: rng() * Math.PI * 2,
    // Anfangsphase (mittlere Anomalie bei simDays = 0): die Planeten starten
    // verteilt auf ihren Bahnen statt alle am sonnennächsten Punkt.
    phase: rng() * Math.PI * 2,
  };
}

/** Elliptischer Bahn-Punkt: a = Halbachse, e = Exzentrizität, peri = Richtung des sonnennächsten Punkts. */
export function orbitPointAt(a: number, e: number, peri: number, angle: number): { x: number; z: number } {
  const ex = Math.max(0, Math.min(0.35, e));
  const b = a * Math.sqrt(Math.max(0.01, 1 - ex * ex));
  const cx = -ex * a * Math.cos(peri);
  const cz = -ex * a * Math.sin(peri);
  const lx = Math.cos(angle) * a;
  const lz = Math.sin(angle) * b;
  const rot = peri;
  const cosR = Math.cos(rot), sinR = Math.sin(rot);
  return {
    x: cx + lx * cosR - lz * sinR,
    z: cz + lx * sinR + lz * cosR,
  };
}

/** Textur-Seed je Planet (System- und Orbitansicht zeigen denselben Planeten). */
export function planetTextureSeed(systemSeed: number, planetId: number): number {
  return (systemSeed ^ Math.imul(planetId + 1, 0x9e3779b1)) >>> 0;
}

/** Textur-Kind je Planet: Gasriese vs. Klassifikation aus den Systemdaten. */
export function planetTextureKind(p: Planet): string {
  return p.landable ? classifyPlanetKind(p) : 'GAS';
}

/** Kamera-Distanz, ab der die Orbitalansicht übernimmt (Planet füllt das Bild). */
export function orbitArriveDistance(planetRadius: number): number {
  return Math.max(planetRadius * 3.2, 3.2);
}

/**
 * Kamera-Distanz der Orbitalansicht beim Einstieg (PLANET_RADIUS = 10 dort):
 * 0,85 × 27 = 22,95 ≈ arriveDistance eines Radius-7-Planeten (22,4). Die
 * Orbitalansicht übernimmt also bei ähnlicher Bildfüllung wie der Systemzoom.
 */
export const ORBIT_ENTRY_DISTANCE_FRACTION = 0.85;

export interface SystemView3DParams {
  system: StarSystem;
  seed: number;
  selectedPlanetId: number | null;
  hoverPlanetId: number | null;
  /** Labels anzeigen (HTML-Overlay über dem Canvas). */
  showLabels?: boolean;
  /** Orbitlinien anzeigen. */
  showOrbits?: boolean;
  /** Planeten vergrößert darstellen (sonst kompakter, näher an echten Verhältnissen). */
  enlargedPlanets?: boolean;
  /** Globale Simulationszeit in Tagen (fehlt → interne Uhr für Altaufrufe). */
  simDays?: number;
}

export type SystemPickResult = { planetId: number } | null;

/**
 * Fokus-Übergang der Kamera: Das Ziel (controls.target) wandert sanft auf den
 * Planeten (folgt danach seiner Bahn). Die Distanz bleibt die aktuelle —
 * heranzoomen passiert danach per Mausrad.
 */
interface FocusingTo {
  planetId: number;
  t: number;
  startTarget: THREE.Vector3;
  startCameraPos: THREE.Vector3;
  /** Aktuelle Distanz beim Start; Ziel-Distanz wird gegen diese geklemmt gewahrt. */
  startDistance: number;
}

interface PlanetEntry {
  pivot: THREE.Group;
  carrier: THREE.Group;
  spin: THREE.Group;
  mesh: THREE.Mesh;
  proxy: THREE.Mesh;
  planet: Planet;
  radius: number;
  orbitR: number;
  /** Elliptische Bahnform (Exzentrizität, Periapsis-Richtung, Anfangsphase). */
  shape: { eccentricity: number; tilt: number; periapsis: number; phase: number };
  /** Umlaufperiode in simulierten Tagen (aus der echten AU). */
  periodDays: number;
  tilt: number;
  /** Winkel zwischen Carrier und Bahnlinie (Bahnbewegung: Carrier rotiert um diesen Winkel weiter). */
  carrierAngle: number;
  /** Darstellungsradius beim Aufbau (Basis für die „vergrößert“-Skalierung). */
  baseRadius: number;
  clouds: THREE.Mesh | null;
  moons: Array<{ pivot: THREE.Group; speed: number; basePhase: number }>;
  ring: THREE.Mesh | null;
  /** HTML-Label über dem Canvas (schärfer/lesbarer als 3D-Sprites). */
  labelEl: HTMLDivElement | null;
  /** HTML-Zusatzzeile (Typ · Temp · AU), sichtbar bei Hover/Auswahl. */
  sublabelEl: HTMLDivElement | null;
  /** Elliptische Bahnlinie (Anzeige umschaltbar). */
  orbitLine: THREE.Line | null;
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

function starColor(spectralClass: string): string {
  const c = spectralClass.charAt(0).toUpperCase();
  if (c === 'M') return '#ff9a5c';
  if (c === 'K') return '#ffb36b';
  if (c === 'F') return '#fff3d9';
  if (c === 'A') return '#eaf2ff';
  return '#ffe9a8';
}

function makeLabelSprite(text: string, opts: { size?: number; color?: string; weight?: string } = {}): THREE.Sprite {
  const fontPx = 44;
  const pad = 16;
  const meas = document.createElement('canvas').getContext('2d')!;
  meas.font = `${opts.weight ?? '600'} ${fontPx}px sans-serif`;
  const textW = Math.ceil(meas.measureText(text).width);
  const cv = document.createElement('canvas');
  cv.width = textW + pad * 2;
  cv.height = fontPx + pad * 2;
  const ctx = cv.getContext('2d')!;
  ctx.font = `${opts.weight ?? '600'} ${fontPx}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = opts.color ?? '#d7e1f2';
  ctx.fillText(text, cv.width / 2, cv.height / 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  const scale = opts.size ?? 2.4;
  sprite.scale.set(scale * (cv.width / cv.height), scale, 1);
  return sprite;
}

export class SystemView3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private systemGroup = new THREE.Group();
  private entries = new Map<number, PlanetEntry>();
  private systemKey = '';
  private raycaster = new THREE.Raycaster();
  private focusing: FocusingTo | null = null;
  /** Fokussierter Planet (Kamera-Ziel folgt seiner Bahn). */
  private focusedPlanetId: number | null = null;
  /** Callback: nahtlose Übergabe an die Orbitalansicht bei Mausrad-Anflug (aus main.ts gesetzt). */
  onArrive: ((planetId: number) => void) | null = null;
  /** Callback: Zoom-out aus der Orbitalansicht heraus zurück ins Sonnensystem (aus main.ts gesetzt). */
  onZoomOutToSystem: (() => void) | null = null;
  /** Wheel-Absicht „heranzoomen“ — wird im nächsten Frame nach controls.update() geprüft. */
  private arriveWheelPending = false;
  private onPick: (result: SystemPickResult) => void;
  private onHover: (planetId: number | null) => void;
  private hoverId: number | null = null;
  private selectionRing: THREE.Mesh;
  private sunLight: THREE.PointLight;
  private elapsed = 0;
  /** Simulationszeit in Tagen seit dem Systembau (1 Tag/Sekunde, pausiert bei versteckter Ansicht). */
  private simDays = 0;
  private lastW = 0;
  private lastH = 0;
  /** HTML-Label-Layer über dem 3D-Canvas (wie die Referenzseite). */
  private labelLayer: HTMLDivElement;
  private starLabelEl: HTMLDivElement | null = null;
  private showLabels = true;
  private showOrbits = true;
  private enlargedPlanets = true;

  /** Pan per Pfeiltasten (aus main.ts aufgerufen). Gibt true zurück, wenn gepannt wurde. */
  panByKey(key: string): boolean {
    const distance = this.camera.position.distanceTo(this.controls.target);
    const d = systemPanDelta(key, distance);
    if (!d) return false;
    this.panCamera(d.dx, d.dz);
    return true;
  }

  /** Verschiebt Ziel + Kamera in der Bahnebene (Karte wandert, Blickrichtung bleibt). */
  private panCamera(dx: number, dz: number): void {
    this.controls.target.x += dx;
    this.controls.target.z += dz;
    this.camera.position.x += dx;
    this.camera.position.z += dz;
    // Manuelles Pannen löst den Planeten-Fokus (sonst würde show() das Ziel
    // im nächsten Frame wieder auf den Planeten zurücksetzen und das Pannen
    // wirkte nicht), bricht den Fokus-Übergang ab und verwirft die
    // Wheel-Absicht, damit keine alte Anflug-Absicht den nächsten Frame auslöst.
    this.focusedPlanetId = null;
    this.focusing = null;
    this.arriveWheelPending = false;
  }

  constructor(
    stage: HTMLElement,
    onPick: (result: SystemPickResult) => void,
    onHover: (planetId: number | null) => void,
  ) {
    this.onPick = onPick;
    this.onHover = onHover;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
    this.renderer.setPixelRatio(0.4); // Retro-Pixeloptik wie die Orbitansicht.
    this.renderer.domElement.id = 'three-system-canvas';
    this.renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;display:none;';
    stage.appendChild(this.renderer.domElement);

    // HTML-Labels über dem Canvas (Referenz-Prinzip): scharf, klickbar, umschaltbar.
    this.labelLayer = document.createElement('div');
    this.labelLayer.id = 'system-label-layer';
    this.labelLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;display:none;';
    stage.appendChild(this.labelLayer);

    this.camera = new THREE.PerspectiveCamera(50, 1.6, 0.1, 2000);
    this.camera.position.copy(this.overviewCameraPos(new THREE.Vector3()));

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    // Feste Schrägansicht wie in der 2D-Ansicht: kein Kippen, kein Drehen,
    // kein freies Schwenken. Bewegen nur per Pan (Pfeiltasten / Mitte-Maus).
    this.controls.enableRotate = false;
    this.controls.enablePan = false;
    this.controls.enableZoom = true;
    this.controls.minPolarAngle = SYSTEM_VIEW_TILT - 0.001;
    this.controls.maxPolarAngle = SYSTEM_VIEW_TILT + 0.001;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 400;
    // Mittlere UND rechte Maustaste: Karte ziehen (Pan in der Bahnebene).
    // Links bleibt Auswahl/Kamera — Buttons 1 (Mitte) und 2 (rechts) pannen.
    // Das Kontextmenü wird dafür unterdrückt (contextmenu-Handler unten).
    let edgePan: { x: number; y: number; button: number } | null = null;
    this.renderer.domElement.addEventListener('pointerdown', (e) => {
      if (e.button === 1 || e.button === 2) {
        edgePan = { x: e.clientX, y: e.clientY, button: e.button };
        this.renderer.domElement.setPointerCapture(e.pointerId);
        e.preventDefault();
      }
    });
    this.renderer.domElement.addEventListener('pointermove', (e) => {
      if (!edgePan) return;
      const dx = e.clientX - edgePan.x;
      const dy = e.clientY - edgePan.y;
      edgePan = { x: e.clientX, y: e.clientY, button: edgePan.button };
      const dist = this.camera.position.distanceTo(this.controls.target);
      const d = panDeltaFromPixels(dx, dy, dist, this.renderer.domElement.clientHeight || 640);
      this.panCamera(d.dx, d.dz);
    });
    const endEdgePan = (e: PointerEvent) => {
      if (edgePan && e.button === edgePan.button) edgePan = null;
      else if (e.button === 1 || e.button === 2) edgePan = null;
    };
    this.renderer.domElement.addEventListener('pointerup', endEdgePan);
    // pointercancel hat e.button = -1: Drag-Zustand immer sicher lösen, sonst
    // würde ein abgebrochener Rechtsklick die Kamera dauerhaft mitschleppen.
    this.renderer.domElement.addEventListener('pointercancel', () => { edgePan = null; });
    this.renderer.domElement.addEventListener('auxclick', (e) => { if (e.button === 1 || e.button === 2) e.preventDefault(); });
    this.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    // Mausrad: Zoom ans Orbit heran — bei Unterschreiten der Annäherungsschwelle
    // übernimmt die Orbitalansicht (nahtlose Übergabe, s. onArrive).
    // Nur Absicht vormerken (capture vor OrbitControls); geprüft wird im
    // nächsten Frame nach controls.update() (Distanz ist erst dann geclampt).
    this.renderer.domElement.addEventListener('wheel', (ev) => {
      if (ev.deltaY < 0) this.arriveWheelPending = true;
    }, { passive: true, capture: true });

    this.scene.background = new THREE.Color('#05070d');
    this.scene.add(new THREE.AmbientLight(0x8899bb, 0.5));
    this.sunLight = new THREE.PointLight(0xfff2d8, 2.2, 0, 0);
    this.scene.add(this.sunLight);

    // Auswahlring (wird je nach Auswahl an den Planeten geheftet).
    this.selectionRing = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.035, 8, 48),
      new THREE.MeshBasicMaterial({ color: 0xffb454, transparent: true, opacity: 0.95 }),
    );
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);

    // Sternhimmel.
    const rng = mulberry32(424242);
    const starPos: number[] = [];
    for (let i = 0; i < 1200; i++) {
      const r = 700 + rng() * 500;
      const th = rng() * Math.PI * 2;
      const ph = Math.acos(2 * rng() - 1);
      starPos.push(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th));
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
    this.scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xcfe0ff, size: 1.5, sizeAttenuation: false, transparent: true, opacity: 0.85 })));

    this.scene.add(this.systemGroup);

    let downX = 0, downY = 0;
    this.renderer.domElement.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; });
    this.renderer.domElement.addEventListener('click', (e) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return; // war ein Kamera-Drag
      const id = this.pickAt(e.clientX, e.clientY);
      this.onPick(id === null ? null : { planetId: id });
    });
    this.renderer.domElement.addEventListener('pointermove', (e) => {
      const id = this.pickAt(e.clientX, e.clientY);
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.onHover(id);
      }
      this.renderer.domElement.style.cursor = id !== null ? 'pointer' : '';
    });
    this.renderer.domElement.addEventListener('pointerleave', () => {
      this.hoverId = null;
      this.onHover(null);
    });
    this.resize(stage);
  }

  private visible = false;

  setVisible(v: boolean): void {
    if (this.visible === v) return;
    this.visible = v;
    this.renderer.domElement.style.display = v ? 'block' : 'none';
    this.labelLayer.style.display = v && this.showLabels ? 'block' : 'none';
    if (v) {
      // Nur beim Übergang versteckt → sichtbar: alte Wheel-Absicht verwerfen.
      // (Der Aufruf erfolgt pro Frame, deshalb darf das nicht bei jedem
      // setVisible(true) passieren — sonst geht ein echtes Wheel-Event verloren.)
      this.arriveWheelPending = false;
    }
  }

  /** Anzeige-Schalter (aus dem Systempanel gesetzt). */
  setDisplayOptions(opts: { showLabels?: boolean; showOrbits?: boolean; enlargedPlanets?: boolean }): void {
    if (opts.showLabels !== undefined) this.showLabels = opts.showLabels;
    if (opts.showOrbits !== undefined) this.showOrbits = opts.showOrbits;
    if (opts.enlargedPlanets !== undefined) {
      const changed = this.enlargedPlanets !== opts.enlargedPlanets;
      this.enlargedPlanets = opts.enlargedPlanets;
      if (changed) {
        // Radien neu anwenden: Planet, Wolken, Ring, Trefferzone und Monde
        // skalieren proportional. Die Bahnlinie um die Sonne bleibt bewusst
        // unscaliert (sie muss zur Kepler-Position des Carriers passen).
        for (const e of this.entries.values()) {
          const r = this.displayRadius(e.planet);
          const factor = r / e.baseRadius;
          e.mesh.scale.setScalar(factor);
          if (e.clouds) e.clouds.scale.setScalar(factor);
          if (e.ring) e.ring.scale.setScalar(factor);
          for (const m of e.moons) m.pivot.scale.setScalar(factor);
          const oldProxyR = Math.max(e.baseRadius * 1.6, SYSTEM_PICK_MIN_R);
          const newProxyR = Math.max(r * 1.6, SYSTEM_PICK_MIN_R);
          e.proxy.scale.setScalar(newProxyR / oldProxyR);
          e.radius = r;
        }
      }
    }
    this.labelLayer.style.display = this.renderer.domElement.style.display !== 'none' && this.showLabels ? 'block' : 'none';
    for (const e of this.entries.values()) {
      if (e.orbitLine) e.orbitLine.visible = this.showOrbits;
    }
  }

  /** Darstellungsradius je nach „vergrößert“-Schalter. */
  private displayRadius(planet: Planet): number {
    if (this.enlargedPlanets) return systemPlanetRadius(planet.radiusKm);
    return Math.max(SYSTEM_PLANET_MIN_R * 0.55, systemPlanetRadius(planet.radiusKm) * 0.45);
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

  private disposeGroup(group: THREE.Group): void {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) {
        const anyM = m as unknown as THREE.MeshStandardMaterial;
        anyM.map?.dispose();
        anyM.emissiveMap?.dispose();
        m.dispose();
      }
    });
    group.clear();
  }

  private clearLabels(): void {
    for (const e of this.entries.values()) {
      e.labelEl?.remove();
      e.sublabelEl?.remove();
    }
    this.starLabelEl?.remove();
    this.starLabelEl = null;
  }

  private rebuildSystem(p: SystemView3DParams): void {
    this.disposeGroup(this.systemGroup);
    this.clearLabels();
    this.entries.clear();
    this.hoverId = null;
    this.simDays = typeof p.simDays === 'number' && Number.isFinite(p.simDays) ? p.simDays : 0;
    const sys = p.system;
    const maxOrbit = Math.max(...sys.planets.map((pl) => pl.orbitAU), 1);

    // Zentralstern: glühende Kugel (kein Strahlen-/Glow-Sprite).
    const sc = starColor(sys.star.spectralClass);
    const sunMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(sc) });
    const sun = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS, 32, 22), sunMat);
    sun.userData.starLabel = true;
    this.systemGroup.add(sun);
    this.starLabelEl = this.makeHtmlLabel(sys.star.name, '', null);
    this.sunLight.position.set(0, 0, 0);

    for (const planet of sys.planets) {
      const radius = this.displayRadius(planet);
      const orbitR = systemOrbitRadius(planet.orbitAU, maxOrbit);
      const periodDays = orbitalPeriodDays(planet.orbitAU);
      const phase = (planet.id * 2.399963) % (Math.PI * 2); // goldener Winkel wie in der 2D-Ansicht
      const shape = planetOrbitShape(p.seed, planet.id);
      const tilt = shape.tilt;

      const pivot = new THREE.Group();
      pivot.rotation.x = tilt;
      pivot.rotation.y = phase;
      this.systemGroup.add(pivot);

      // Elliptische Bahnlinie (aus der Bahnform wie in der Referenz erzeugt).
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 96; k++) {
        const a = (k / 96) * Math.PI * 2;
        const pt = orbitPointAt(orbitR, shape.eccentricity, shape.periapsis, a);
        pts.push(new THREE.Vector3(pt.x, 0, pt.z));
      }
      const orbitLine = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x9fb4d8, transparent: true, opacity: 0.3 }),
      );
      orbitLine.visible = this.showOrbits;
      pivot.add(orbitLine);

      // Entfernungs-Gruppe: trägt den Planeten entlang der Bahn (Rotation der Gruppe).
      const carrier = new THREE.Group();
      carrier.name = `carrier-${planet.id}`;
      pivot.add(carrier);
      const spin = new THREE.Group();
      spin.name = `spin-${planet.id}`;
      spin.rotation.z = planetAxialTiltRad(p.seed, planet.id); // Achsneigung (wie Zeitmodell)
      carrier.add(spin);
      carrier.position.set(orbitR, 0, 0);
      carrier.rotation.y = 0;

      const kind = planetTextureKind(planet);
      const tex = makePlanetTextures(kind, planetTextureSeed(p.seed, planet.id));
      const mat = new THREE.MeshStandardMaterial({
        map: tex.map,
        roughness: kind === 'OCEAN' || kind === 'EARTH_LIKE' ? 0.75 : 1,
        metalness: 0,
        flatShading: true,
        ...(tex.emissiveMap ? { emissiveMap: tex.emissiveMap, emissive: new THREE.Color('#ff8c3a'), emissiveIntensity: 1.6 } : {}),
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 28, 20), mat);
      mesh.userData.planetId = planet.id;
      spin.add(mesh);

      let clouds: THREE.Mesh | null = null;
      if (tex.clouds) {
        clouds = new THREE.Mesh(
          new THREE.SphereGeometry(radius * 1.03, 28, 20),
          new THREE.MeshStandardMaterial({ map: tex.clouds, transparent: true, depthWrite: false, flatShading: true }),
        );
        spin.add(clouds);
      }

      // Ring beim Gasriesen
      let ring: THREE.Mesh | null = null;
      if (planet.hasRing) {
        ring = new THREE.Mesh(
          new THREE.RingGeometry(radius * 1.45, radius * 2.2, 48),
          new THREE.MeshBasicMaterial({ color: 0xe8c07a, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
        );
        ring.rotation.x = Math.PI / 2.4;
        spin.add(ring);
      }

      // Monde auf eigenen Bahnen (Darstellung relativ zum Planetenradius).
      const moons: Array<{ pivot: THREE.Group; speed: number; basePhase: number }> = [];
      planet.moons.forEach((m, mi) => {
        const mp = new THREE.Group();
        mp.rotation.x = 0.05 + mi * 0.08;
        const basePhase = mi * 2.1;
        mp.rotation.y = basePhase;
        spin.add(mp);
        const mr = moonSceneScale(m.radiusKm, planet.radiusKm) * (radius / 10);
        const morbit = moonSceneRadius(m.orbitKm) * (radius / 10);
        const mtex = makePlanetTextures('ROCKY', (planetTextureSeed(p.seed, planet.id) ^ Math.imul(mi + 1, 0x85ebca6b)) >>> 0);
        const moonMesh = new THREE.Mesh(
          new THREE.SphereGeometry(Math.max(0.05, mr), 14, 10),
          new THREE.MeshStandardMaterial({ map: mtex.map, roughness: 1, metalness: 0, flatShading: true }),
        );
        moonMesh.position.set(morbit, 0, 0);
        mp.add(moonMesh);
        const mpts: THREE.Vector3[] = [];
        for (let k = 0; k <= 48; k++) {
          const a = (k / 48) * Math.PI * 2;
          mpts.push(new THREE.Vector3(Math.cos(a) * morbit, 0, Math.sin(a) * morbit));
        }
        mp.add(new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(mpts),
          new THREE.LineBasicMaterial({ color: 0x9fb4d8, transparent: true, opacity: 0.25 }),
        ));
        moons.push({ pivot: mp, speed: moonOrbitSpeed(m.orbitKm), basePhase });
      });

      // Unsichtbare Trefferzone (kleine Planeten bleiben anklickbar).
      const proxyR = Math.max(radius * 1.6, SYSTEM_PICK_MIN_R);
      const proxy = new THREE.Mesh(
        new THREE.SphereGeometry(proxyR, 10, 8),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
      );
      proxy.userData.planetId = planet.id;
      spin.add(proxy);

      // HTML-Beschriftung wie in der 2D-Ansicht: Name + Typ-Zusatzzeile.
      const labelText = !planet.landable ? 'Gasriese' : PLANET_ZONE_MODIFIERS[classifyPlanetKind(planet)].labelDe;
      const labelEl = this.makeHtmlLabel(planet.name, `${labelText} · ${planet.meanTempK} K · ${planet.orbitAU} AE`, planet.id);
      const sublabelEl = labelEl?.querySelector('.system-label-sub') as HTMLDivElement | null;

      const entry: PlanetEntry = { pivot, carrier, spin, mesh, proxy, planet, radius, baseRadius: radius, orbitR, shape, periodDays, tilt, carrierAngle: 0, clouds, moons, ring, labelEl, sublabelEl, orbitLine };
      this.entries.set(planet.id, entry);
    }
  }

  /** HTML-Label erzeugen (Name + optionale Zusatzzeile). Klick auf das Label wählt + fokussiert. */
  private makeHtmlLabel(name: string, sub: string, planetId: number | null): HTMLDivElement | null {
    if (typeof document === 'undefined') return null;
    const el = document.createElement('div');
    el.className = 'system-label' + (planetId === null ? ' system-star-label' : '');
    el.innerHTML = `<span class="system-label-name">${name}</span>` + (sub ? `<span class="system-label-sub">${sub}</span>` : '');
    if (planetId !== null) {
      el.style.pointerEvents = 'auto';
      el.style.cursor = 'pointer';
      el.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.onPick({ planetId });
      });
    }
    this.labelLayer.appendChild(el);
    return el;
  }

  /** HTML-Labels je Frame auf die projizierten 3D-Positionen legen (wie die Referenz). */
  private updateHtmlLabels(selectedId: number | null, hoverId: number | null): void {
    if (!this.showLabels) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = rect.width, h = rect.height;
    if (w === 0 || h === 0) return;
    const place = (el: HTMLDivElement | null, world: THREE.Vector3, dyPx: number) => {
      if (!el) return;
      const proj = world.clone().project(this.camera);
      const visible = proj.z > -1 && proj.z < 1;
      el.style.display = visible ? 'block' : 'none';
      if (!visible) return;
      el.style.left = `${(proj.x * 0.5 + 0.5) * w}px`;
      el.style.top = `${(-proj.y * 0.5 + 0.5) * h + dyPx}px`;
    };
    if (this.starLabelEl) {
      place(this.starLabelEl, new THREE.Vector3(0, SUN_RADIUS + 1.6, 0), 0);
    }
    for (const e of this.entries.values()) {
      // Weltposition des Planetenmittelpunkts (inkl. aktueller Bahnposition),
      // Label etwas über dem Planetenrand (3D-Versatz, nicht Pixel).
      const pos = e.mesh.getWorldPosition(new THREE.Vector3());
      pos.y += e.radius + 0.8;
      place(e.labelEl, pos, -6);
      const active = e.planet.id === selectedId || e.planet.id === hoverId;
      if (e.labelEl) e.labelEl.classList.toggle('is-active', e.planet.id === selectedId);
      if (e.labelEl) e.labelEl.classList.toggle('is-hover', e.planet.id === hoverId && e.planet.id !== selectedId);
      if (e.sublabelEl) e.sublabelEl.style.display = active ? 'block' : 'none';
    }
  }

  private pickAt(clientX: number, clientY: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const proxies = [...this.entries.values()].map((e) => e.proxy);
    const hits = this.raycaster.intersectObjects(proxies, false);
    if (!hits.length) return null;
    const id = hits[0].object.userData.planetId;
    return typeof id === 'number' ? id : null;
  }

  /** Weltposition des Planetenmittelpunkts (inkl. Bahnbewegung). */
  planetWorldPosition(planetId: number): THREE.Vector3 | null {
    const e = this.entries.get(planetId);
    if (!e) return null;
    return e.mesh.getWorldPosition(new THREE.Vector3());
  }

  /**
   * Fokussiert die Ansicht auf einen Planeten: Das Kamera-Ziel wandert sanft
   * auf den Planeten und folgt danach seiner Bahnbewegung. Heranzoomen bis
   * zur Orbitalansicht passiert anschließend per Mausrad.
   */
  focusPlanet(planetId: number): boolean {
    const e = this.entries.get(planetId);
    if (!e) return false;
    if (this.focusedPlanetId === planetId && !this.focusing) return true;
    this.focusedPlanetId = planetId;
    const startDistance = this.camera.position.distanceTo(this.controls.target);
    this.focusing = {
      planetId,
      t: 0,
      startTarget: this.controls.target.clone(),
      startCameraPos: this.camera.position.clone(),
      startDistance,
    };
    return true;
  }

  /** Fokus aufheben (Blick auf die Sternmitte zurück). */
  clearFocus(): void {
    this.focusedPlanetId = null;
    this.focusing = null;
    this.arriveWheelPending = false;
  }

  focusedPlanet(): number | null {
    return this.focusedPlanetId;
  }

  /** Fokussierungs-Übergang abbrechen (Ziel bleibt, wo es ist). */
  cancelFocus(): void {
    this.focusing = null;
    this.arriveWheelPending = false;
  }

  isFocusing(): boolean {
    return this.focusing !== null;
  }

  /**
   * Annäherungs-Erkennung (reine Logik, testbar): true, wenn ein
   * Heranzoom-Wheel (deltaY < 0) vorliegt und die Distanz die Schwelle
   * unterschreitet. Läuft im Frame NACH controls.update() (sonst Vor-Frame).
   */
  static shouldArrive(cameraDistance: number, planetRadius: number, wheelIn: boolean): boolean {
    return wheelIn && cameraDistance <= orbitArriveDistance(planetRadius);
  }

  private checkArrive(): void {
    if (!this.arriveWheelPending) return;
    this.arriveWheelPending = false;
    if (this.focusedPlanetId === null || this.focusing) return;
    const e = this.entries.get(this.focusedPlanetId);
    if (!e) return;
    const dist = this.camera.position.distanceTo(this.controls.target);
    if (SystemView3D.shouldArrive(dist, e.radius, true)) {
      const pid = this.focusedPlanetId;
      this.onArrive?.(pid);
    }
  }

  /** Kamera-Position der Gesamtübersicht in fester Schrägansicht (Blick aufs Sternzentrum). */
  private overviewCameraPos(out: THREE.Vector3): THREE.Vector3 {
    return out.set(
      0,
      SYSTEM_OVERVIEW_DISTANCE * Math.sin(SYSTEM_VIEW_TILT),
      SYSTEM_OVERVIEW_DISTANCE * Math.cos(SYSTEM_VIEW_TILT),
    );
  }

  /** Kamera-/Zielposition zur Übersicht zurücksetzen (Ansicht „System“). */
  resetView(): void {
    this.clearFocus();
    this.camera.position.copy(this.overviewCameraPos(new THREE.Vector3()));
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  private smoothstep(t: number): number {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
  }

  show(p: SystemView3DParams, dtSec: number): void {
    // Ein einziger Schlüssel für Aufbau und Vergleich: enthält System-Seed,
    // Ansichts-Seed und die Planeten-IDs. (Vorher unterschied sich der
    // Schlüssel in show() von dem in rebuildSystem() — dadurch wurde das
    // System jeden Frame neu gebaut und simDays immer wieder auf 0 gesetzt:
    // die Planeten standen still.)
    const key = `${p.system.seed}|${p.seed}|${p.system.planets.map((pl) => pl.id).join(',')}`;
    if (key !== this.systemKey) {
      this.systemKey = key;
      this.rebuildSystem(p);
    }
    // Eine gemeinsame, gedeckelte Frame-Zeit für Kepler-Uhr, Rotation und
    // Fokus-Übergang (lange Pausen/Versteck-Zeiten springen nicht weiter).
    const dt = Math.max(0, Math.min(0.1, dtSec));
    this.elapsed += dt;

    // Globale Simulationszeit (Phase 1): Die Systemansicht liest dieselbe Uhr
    // wie alle anderen Ansichten. Fehlt sie (Altaufruf), läuft eine lokale
    // Ersatzuhr mit 10 Tagen/Sekunde weiter.
    const hasGlobalTime = typeof p.simDays === 'number' && Number.isFinite(p.simDays);
    if (hasGlobalTime) this.simDays = p.simDays as number;
    else this.simDays += dt * SIM_DAYS_PER_SECOND;

    // Bahnbewegung wie in der Vorlage: Kepler-Position aus der Simulationszeit.
    // Der Carrier liegt direkt auf der Ellipse (keine reine Rotation mehr) —
    // die Spin-Gruppe rotiert nur noch um die eigene Achse. Rotation/Monde
    // hängen bei globaler Zeit absolut von simDays ab (deterministisch).
    for (const e of this.entries.values()) {
      const pt = keplerOrbitPoint(e.orbitR, e.shape.eccentricity, e.shape.periapsis, e.shape.phase, this.simDays, e.periodDays);
      e.carrier.position.set(pt.x, 0, pt.z);
      e.carrier.rotation.y = 0;
      if (hasGlobalTime) {
        e.spin.rotation.y = this.simDays * 0.025;
        if (e.clouds) e.clouds.rotation.y = this.simDays * 0.009;
        for (const m of e.moons) m.pivot.rotation.y = m.basePhase + this.simDays * m.speed * 0.1;
      } else {
        e.spin.rotation.y += dt * 0.25;
        if (e.clouds) e.clouds.rotation.y += dt * 0.09;
        for (const m of e.moons) m.pivot.rotation.y += dt * m.speed;
      }
    }

    // Auswahlring am gewählten Planeten; Hover-Ring darunter.
    const selId = p.selectedPlanetId;
    const hovId = p.hoverPlanetId;
    let ringTarget: PlanetEntry | null = null;
    let ringColor = 0xffb454;
    if (selId !== null && this.entries.has(selId)) ringTarget = this.entries.get(selId)!;
    else if (hovId !== null && this.entries.has(hovId)) { ringTarget = this.entries.get(hovId)!; ringColor = 0x57c7ff; }
    if (ringTarget) {
      const pos = ringTarget.mesh.getWorldPosition(new THREE.Vector3());
      this.selectionRing.position.copy(pos);
      const s = ringTarget.radius * 1.45;
      this.selectionRing.scale.set(s, s, s);
      (this.selectionRing.material as THREE.MeshBasicMaterial).color.setHex(ringColor);
      // Ring zur Kamera ausrichten (Billboard-Effekt über LookAt genügt hier nicht
      // für einen Torus — er steht senkrecht zur Blickachse).
      this.selectionRing.lookAt(this.camera.position);
      this.selectionRing.visible = true;
    } else {
      this.selectionRing.visible = false;
    }

    // Fokus-Übergang: Ziel sanft auf den Planeten wandern lassen (Kamera folgt
    // mit gleicher Relativlage), danach folgt das Ziel der Bahnbewegung.
    if (this.focusedPlanetId !== null) {
      const e = this.entries.get(this.focusedPlanetId);
      if (!e) {
        this.focusedPlanetId = null;
      } else {
        const planetPos = e.mesh.getWorldPosition(new THREE.Vector3());
        if (this.focusing) {
          const f = this.focusing;
          f.t += dt / 0.9; // ~0,9 s Fokuswechsel
          const t = this.smoothstep(f.t);
          const desiredTarget = planetPos.clone();
          const prevTarget = this.controls.target.clone();
          this.controls.target.lerpVectors(f.startTarget, desiredTarget, t);
          // Kamera um denselben Delta mitführen und die Distanz sanft auf eine
          // handliche Fokus-Distanz interpolieren (nicht pro Frame snappen).
          const delta = this.controls.target.clone().sub(prevTarget);
          this.camera.position.add(delta);
          const wantDist = Math.max(
            this.controls.minDistance,
            Math.min(this.controls.maxDistance, orbitArriveDistance(e.radius) * 3),
          );
          const dist = f.startDistance + (wantDist - f.startDistance) * t;
          const dir = this.camera.position.clone().sub(this.controls.target);
          if (dir.lengthSq() < 1e-6) dir.set(0.4, 0.3, 1);
          dir.normalize();
          this.camera.position.copy(this.controls.target).add(dir.multiplyScalar(dist));
          this.camera.lookAt(this.controls.target);
          if (f.t >= 1) this.focusing = null;
        } else {
          // Ziel folgt der Bahnbewegung: beides um dasselbe Delta verschieben.
          const delta = planetPos.clone().sub(this.controls.target);
          this.controls.target.copy(planetPos);
          this.camera.position.add(delta);
        }
        this.controls.update();
      }
    } else {
      this.controls.update();
    }
    // Mausrad-Anflug ans Orbit: bei Unterschreiten der Schwelle übernimmt die
    // Orbitalansicht. Prüfung läuft im Frame NACH controls.update() (oben) —
    // im Wheel-Event wäre die Distanz noch die ungesclamppte des Vor-Frames.
    if (this.focusedPlanetId !== null && !this.focusing) this.checkArrive();

    this.renderer.render(this.scene, this.camera);
    this.updateHtmlLabels(p.selectedPlanetId, p.hoverPlanetId);
  }

  dispose(): void {
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelLayer.remove();
  }
}
