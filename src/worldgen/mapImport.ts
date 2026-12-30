import { clamp } from '../core/util';

/**
 * Höhenkarten-Import (Phase 6, Variante A): reine, browserunabhängige
 * Funktionen. Eine quadratische RGBA-Bilddatei wird über ihren Grünkanal
 * (g/255 → -1..+1) als additiver Höhenoffset auf die normal generierte
 * DF-Welt gelegt; die DF-Rejection bleibt aktiv.
 *
 * Keine DOM-/Canvas-Abhängigkeit im Kern — die UI dekodiert PNG/JPEG und
 * übergibt die RGBA-Pixel hierher.
 */

export interface HeightMapOption {
  /** Auf Weltgröße resampelte Werte in -1..+1 (Länge = dimX × dimY). */
  data: Float32Array;
  /** Maximale Höhenänderung in DF-Höheneinheiten (Offset = Wert × strength). */
  strength: number;
}

export function isSquareImage(width: number, height: number): boolean {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height === width;
}

/**
 * Liest den Grünkanal aus RGBA-Pixeln (4 Bytes je Pixel) und bildet ihn auf
 * -1..+1 ab. Verlangt ein quadratisches Bild.
 */
export function extractGreenHeight(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
): Float32Array {
  if (!isSquareImage(width, height)) {
    throw new Error(`Höhenkarte muss quadratisch sein (erhalten: ${width}×${height})`);
  }
  const pixels = width * height;
  if (rgba.length < pixels * 4) {
    throw new Error(`Höhenkarte unvollständig: ${rgba.length} RGBA-Werte, erwartet ${pixels * 4}`);
  }
  const out = new Float32Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const g = Math.min(255, Math.max(0, rgba[i * 4 + 1] ?? 0));
    out[i] = (g / 255) * 2 - 1;
  }
  return out;
}

/** Bilineare Skalierung einer quadratischen Quellkarte auf dimX × dimY. */
export function resampleHeightBilinear(
  values: Float32Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Float32Array {
  if (srcWidth <= 0 || srcHeight <= 0) {
    throw new Error(`Ungültige Quellgröße: ${srcWidth}×${srcHeight}`);
  }
  if (dstWidth <= 0 || dstHeight <= 0) {
    throw new Error(`Ungültige Zielgröße: ${dstWidth}×${dstHeight}`);
  }
  if (values.length !== srcWidth * srcHeight) {
    throw new Error(`Höhenkartenlänge ${values.length} passt nicht zu ${srcWidth}×${srcHeight}`);
  }
  const out = new Float32Array(dstWidth * dstHeight);
  for (let y = 0; y < dstHeight; y++) {
    const fyRaw = srcHeight === 1 ? 0 : ((y + 0.5) * srcHeight) / dstHeight - 0.5;
    const fy = Math.min(srcHeight - 1, Math.max(0, fyRaw));
    const y0 = Math.floor(fy);
    const y1 = Math.min(srcHeight - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < dstWidth; x++) {
      const fxRaw = srcWidth === 1 ? 0 : ((x + 0.5) * srcWidth) / dstWidth - 0.5;
      const fx = Math.min(srcWidth - 1, Math.max(0, fxRaw));
      const x0 = Math.floor(fx);
      const x1 = Math.min(srcWidth - 1, x0 + 1);
      const tx = fx - x0;
      const v00 = values[y0 * srcWidth + x0];
      const v10 = values[y0 * srcWidth + x1];
      const v01 = values[y1 * srcWidth + x0];
      const v11 = values[y1 * srcWidth + x1];
      const top = v00 + (v10 - v00) * tx;
      const bottom = v01 + (v11 - v01) * tx;
      const v = top + (bottom - top) * ty;
      out[y * dstWidth + x] = Math.min(1, Math.max(-1, v));
    }
  }
  return out;
}

/** Kompletter Importpfad: RGBA + Quellgröße → resampelte Karte -1..+1. */
export function prepareHeightMap(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  dimX: number,
  dimY: number,
): Float32Array {
  const src = extractGreenHeight(rgba, width, height);
  return resampleHeightBilinear(src, width, height, dimX, dimY);
}

/** Wert eines Tiles sicher auf -1..+1 klemmen (nicht-finite Werte = 0). */
export function heightMapValueAt(data: ArrayLike<number>, index: number): number {
  const v = data[index];
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(-1, v));
}

/**
 * Wendet den Höhenoffset additiv auf eine Elevationskopie an (Variante A)
 * und klemmt auf DF-Höhenwerte 1..400. Wirft bei falscher Kartenlänge.
 */
export function applyHeightOffset(
  elevation: Int32Array,
  data: ArrayLike<number>,
  strength: number,
): void {
  if (data.length !== elevation.length) {
    throw new Error(`Höhenkarte hat ${data.length} Werte, erwartet ${elevation.length}`);
  }
  const s = Number.isFinite(strength) ? strength : 0;
  if (s === 0) return;
  for (let i = 0; i < elevation.length; i++) {
    elevation[i] = clamp(Math.round(elevation[i] + heightMapValueAt(data, i) * s), 1, 400);
  }
}
