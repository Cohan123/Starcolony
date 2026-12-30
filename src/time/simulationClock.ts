/**
 * Globale Simulationsuhr & planetare Zeitmodelle (Phase 1).
 *
 * Die Uhr ist eine reine, deterministische Tageszählung (kein `Date.now`,
 * kein `Math.random`): Die UI treibt sie in festen Schritten an, ganze
 * Tagesgrenzen lösen den Tages-Scheduler für alle Kolonien aus — unabhängig
 * davon, welche Ansicht gerade sichtbar ist.
 *
 * Planetare Zeit:
 * - Rotation (Tag/Nacht) ist eine deterministische Eigenschaft je Planet
 *   (Seed + Planeten-ID) und wird in Standardtagen gemessen.
 * - Jahreszeiten folgen der Umlaufperiode (Kepler: T = a^1,5 Jahre) und der
 *   Achsneigung; die Deklination neigt die Sonneneinstrahlung im Jahreslauf.
 */
import { clamp } from '../core/util';

export type Season = 'SPRING' | 'SUMMER' | 'AUTUMN' | 'WINTER';

export const SEASONS: readonly Season[] = ['SPRING', 'SUMMER', 'AUTUMN', 'WINTER'];
export const SEASON_LABELS_DE: Record<Season, string> = {
  SPRING: 'Frühling',
  SUMMER: 'Sommer',
  AUTUMN: 'Herbst',
  WINTER: 'Winter',
};

/**
 * Takt des globalen Schedulers in ms (20 Schritte/s bei ×1 = 1 Tag/s).
 * 50 ms statt eines groben 250-ms-Takts, damit die aus der Uhr abgeleiteten
 * Ansichtsbewegungen (Rotation/Kepler) flüssig bleiben.
 */
export const CLOCK_STEP_MS = 50;
/** Simulierte Standardtage pro Uhrschritt bei Geschwindigkeitsstufe ×1. */
export const SIM_STEP_DAYS = 0.05;
/** Standardtage eines Erdjahres (für Kepler-Jahreszeiten). */
export const DAYS_PER_YEAR = 365.25;

export interface SimulationTime {
  /** Kontinuierliche simulierte Standardtage seit Spielbeginn. */
  days: number;
}

function roundDays(days: number): number {
  return Math.round(days * 1e6) / 1e6;
}

function sanitizeDays(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return roundDays(n);
}

export function newSimulationTime(days = 0): SimulationTime {
  return { days: sanitizeDays(days) };
}

/**
 * Lädt die globale Zeit aus einem Spielstand. Fehlt/kaputt (Altstände vor
 * Phase 1) → `fallbackDays` (i. d. R. höchster Kolonien-Tick), damit alte
 * Stände nicht wieder bei Tag 0 beginnen.
 */
export function normalizeSimulationTime(raw: unknown, fallbackDays = 0): SimulationTime {
  if (raw && typeof raw === 'object' && 'days' in raw) {
    const d = (raw as { days?: unknown }).days;
    if (typeof d === 'number' && Number.isFinite(d) && d >= 0) {
      return { days: roundDays(d) };
    }
  }
  return { days: sanitizeDays(fallbackDays) };
}

/** Abgeschlossene ganze Tage (Tagesgrenze bei exakt ganzen Tagen inklusive). */
export function clockWholeDay(days: number): number {
  return Math.floor(Math.max(0, days) + 1e-9);
}

export function clockDayFraction(days: number): number {
  const d = Math.max(0, days);
  const frac = d - Math.floor(d + 1e-9);
  return clamp(frac, 0, 1);
}

export interface ClockAdvanceResult {
  /** Neuer Uhrenstand (unverändert bei Pause). */
  time: SimulationTime;
  /** In diesem Schritt verstrichene Standardtage. */
  elapsedDays: number;
  /** Neu überschrittene ganze Tagesgrenzen (in aufsteigender Reihenfolge). */
  dayBoundaries: number[];
}

/**
 * Uhr um `steps` feste Sim-Schritte vorspulen. Reine Funktion:
 * gleicher Ausgangsstand + gleiche Schritte = identischer Zustand.
 */
export function advanceClock(
  time: SimulationTime,
  speedLevel: number,
  steps = 1,
): ClockAdvanceResult {
  const speed = clamp(Math.round(speedLevel), 0, 3);
  const n = Math.max(0, Math.floor(steps));
  if (speed <= 0 || n <= 0) {
    return { time: { days: time.days }, elapsedDays: 0, dayBoundaries: [] };
  }
  const before = clockWholeDay(time.days);
  const elapsedDays = roundDays(speed * SIM_STEP_DAYS * n);
  const next = roundDays(time.days + elapsedDays);
  const after = clockWholeDay(next);
  const dayBoundaries: number[] = [];
  for (let d = before + 1; d <= after; d++) dayBoundaries.push(d);
  return { time: { days: next }, elapsedDays, dayBoundaries };
}

/** „Nächster Tag“-Aktion: auf die nächste ganze Tagesgrenze springen. */
export function advanceToNextDay(time: SimulationTime): { time: SimulationTime; day: number } {
  const nextDay = clockWholeDay(time.days) + 1;
  return { time: { days: nextDay }, day: nextDay };
}

// ---------- Planetare Klima-/Zeitfunktionen ----------

function unitHash(seed: number, planetId: number, salt: number): number {
  let h = ((seed >>> 0) ^ Math.imul(planetId + 1, 0x9e3779b1) ^ salt) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

/**
 * Planetare Rotationsperiode in Standardtagen (deterministisch, 6–16 Tage).
 * Bewusst länger als ein Wirtschafts-Tag, damit Tag/Nacht bei ×1 lesbar
 * wandert, statt im Sekundentakt zu flackern.
 */
export function planetRotationPeriodDays(seed: number, planetId: number): number {
  return 6 + unitHash(seed, planetId, 0x13579bdf) * 10;
}

/** Achsneigung in Radiant (deterministisch, ca. 4,6°–31,5°). */
export function planetAxialTiltRad(seed: number, planetId: number): number {
  return 0.08 + unitHash(seed, planetId, 0x2468ace1) * 0.47;
}

/** Rotationswinkel um die eigene Achse (0..2π) aus der globalen Zeit. */
export function planetRotationAngle(seed: number, planetId: number, simDays: number): number {
  const period = planetRotationPeriodDays(seed, planetId);
  const turns = ((simDays / period) % 1 + 1) % 1;
  return turns * Math.PI * 2;
}

/** Umlaufperiode in Standardtagen (3. Keplersches Gesetz, T = a^1,5 Jahre). */
export function planetOrbitalPeriodDays(orbitAU: number): number {
  return DAYS_PER_YEAR * Math.pow(Math.max(0.05, orbitAU), 1.5);
}

export interface PlanetSeasonState {
  season: Season;
  seasonLabel: string;
  /** Laufende Jahresnummer seit Spielbeginn. */
  year: number;
  /** Fortschritt im Jahr 0..1 (0 = Frühlings-Tagundnachtgleiche). */
  yearProgress: number;
  dayOfYear: number;
  /** Relative Sonneneinstrahlung (0,78..1,22 je nach Neigung/Jahreszeit). */
  seasonalFactor: number;
}

export function planetSeasonState(
  simDays: number,
  orbitAU: number,
  axialTiltRad: number,
): PlanetSeasonState {
  const yearDays = planetOrbitalPeriodDays(orbitAU);
  const years = Math.max(0, simDays) / yearDays;
  const year = Math.floor(years);
  const yearProgress = years - year;
  const index = Math.min(3, Math.max(0, Math.floor(yearProgress * 4)));
  const season = SEASONS[index];
  const seasonalFactor = 1 + 0.22 * Math.sin(axialTiltRad) * Math.sin(2 * Math.PI * yearProgress);
  return {
    season,
    seasonLabel: SEASON_LABELS_DE[season],
    year,
    yearProgress,
    dayOfYear: yearProgress * yearDays,
    seasonalFactor,
  };
}

/** Breitengrad aus der Welttile-Zeile (oben = Norden, wie in der Orbitkugel). */
export function latitudeFromWorldTile(tileY: number, height: number): number {
  const h = Math.max(1, height);
  return (0.5 - (tileY + 0.5) / h) * Math.PI;
}

/** Längengrad-Anteil 0..1 aus der Welttile-Spalte. */
export function longitudeFromWorldTile(tileX: number, width: number): number {
  return (tileX + 0.5) / Math.max(1, width);
}

export interface PlanetTimeParams {
  seed: number;
  planetId: number;
  orbitAU: number;
  simDays: number;
  longitudeFraction?: number;
  latitudeRad?: number;
}

export interface PlanetLocalState {
  /** Lokale Sonnenzeit 0..24 (0 = Mitternacht). */
  localHour: number;
  /** Tageslicht 0..1 (0 = Nacht, 1 = Zenit). */
  daylight: number;
  isDay: boolean;
  /** Sonnenhöhe als Sinuswert (-1..1). */
  solarAltitude: number;
  season: Season;
  seasonLabel: string;
  seasonalFactor: number;
  year: number;
  yearProgress: number;
  dayOfYear: number;
  rotationPeriodDays: number;
  axialTiltRad: number;
}

/**
 * Lokaler Zeit-/Klimazustand eines Planeten an einem Ort (Länge/Breite)
 * aus der globalen Uhr. Wird von Kolonie-/Welt-Ansicht und der UI gelesen.
 */
export function planetLocalState(p: PlanetTimeParams): PlanetLocalState {
  const rotationPeriodDays = planetRotationPeriodDays(p.seed, p.planetId);
  const axialTiltRad = planetAxialTiltRad(p.seed, p.planetId);
  const season = planetSeasonState(p.simDays, p.orbitAU, axialTiltRad);
  const lon = p.longitudeFraction ?? 0;
  const lat = p.latitudeRad ?? 0;
  const dayTurns = p.simDays / rotationPeriodDays + lon;
  const dayFrac = ((dayTurns % 1) + 1) % 1;
  const localHour = dayFrac * 24;
  const declination = axialTiltRad * Math.sin(2 * Math.PI * season.yearProgress);
  const hourAngle = ((localHour - 12) / 24) * Math.PI * 2;
  const solarAltitude = Math.sin(lat) * Math.sin(declination)
    + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle);
  const daylight = clamp(solarAltitude, 0, 1);
  return {
    localHour,
    daylight,
    isDay: solarAltitude > 0,
    solarAltitude,
    season: season.season,
    seasonLabel: season.seasonLabel,
    seasonalFactor: season.seasonalFactor,
    year: season.year,
    yearProgress: season.yearProgress,
    dayOfYear: season.dayOfYear,
    rotationPeriodDays,
    axialTiltRad,
  };
}

/** Lokalzeit als HH:MM (für Kopfzeile/Panels). */
export function formatLocalHour(hours: number): string {
  const wrapped = ((hours % 24) + 24) % 24;
  const h = Math.floor(wrapped);
  const m = Math.floor((wrapped - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
