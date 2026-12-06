const DIGIT_CHARACTERS =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

const DIGIT_LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < DIGIT_CHARACTERS.length; i += 1) {
  DIGIT_LOOKUP[DIGIT_CHARACTERS.charCodeAt(i)] = i;
}

const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i += 1) {
  const v = i / 255;
  SRGB_TO_LINEAR[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

// Two-zone LUT for linearToSRGB eliminates thousands of Math.pow calls per image
// while preserving exact 8-bit sRGB accuracy across both dark and bright tones.
const LOW_ZONE_LIMIT = 0.04;
const LOW_LUT_SIZE = 1024;
const HIGH_LUT_SIZE = 4096;
const LINEAR_TO_SRGB_LOW = new Uint8Array(LOW_LUT_SIZE + 1);
const LINEAR_TO_SRGB_HIGH = new Uint8Array(HIGH_LUT_SIZE + 1);

function computeLinearToSRGB(v: number): number {
  if (v <= 0.0031308) {
    return Math.trunc(v * 12.92 * 255 + 0.5);
  }
  return Math.trunc((1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255 + 0.5);
}

for (let i = 0; i <= LOW_LUT_SIZE; i += 1) {
  LINEAR_TO_SRGB_LOW[i] = computeLinearToSRGB((i / LOW_LUT_SIZE) * LOW_ZONE_LIMIT);
}
for (let i = 0; i <= HIGH_LUT_SIZE; i += 1) {
  const v = LOW_ZONE_LIMIT + (i / HIGH_LUT_SIZE) * (1 - LOW_ZONE_LIMIT);
  LINEAR_TO_SRGB_HIGH[i] = computeLinearToSRGB(v);
}

const LOW_SCALE = LOW_LUT_SIZE / LOW_ZONE_LIMIT;
const HIGH_SCALE = HIGH_LUT_SIZE / (1 - LOW_ZONE_LIMIT);

function linearToSRGB(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 255;
  if (value <= LOW_ZONE_LIMIT) {
    return LINEAR_TO_SRGB_LOW[(value * LOW_SCALE + 0.5) | 0]!;
  }
  return LINEAR_TO_SRGB_HIGH[((value - LOW_ZONE_LIMIT) * HIGH_SCALE + 0.5) | 0]!;
}

// Signed square table for quantized AC values (0..18 -> signPow((q - 9) / 9, 2)).
const AC_SIGNED_SQ = new Float64Array(19);
for (let q = 0; q < 19; q += 1) {
  const normalized = (q - 9) / 9;
  AC_SIGNED_SQ[q] = normalized < 0 ? -(normalized * normalized) : normalized * normalized;
}

function sRGBToLinearValue(value: number): number {
  if (value >= 0 && value <= 255) {
    return SRGB_TO_LINEAR[value]!;
  }
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

const MAX_COS_TABLE_CACHE = 32;
const cosTableCache = new Map<number, Float64Array>();

function getCosTable(size: number, components: number): Float64Array {
  const key = size * 16 + components;
  const cached = cosTableCache.get(key);
  if (cached) return cached;

  const table = new Float64Array(size * components);
  for (let pos = 0; pos < size; pos += 1) {
    const base = pos * components;
    const factor = (Math.PI * pos) / size;
    for (let comp = 0; comp < components; comp += 1) {
      table[base + comp] = Math.cos(factor * comp);
    }
  }
  if (cosTableCache.size >= MAX_COS_TABLE_CACHE) {
    const oldest = cosTableCache.keys().next().value;
    if (oldest !== undefined) cosTableCache.delete(oldest);
  }
  cosTableCache.set(key, table);
  return table;
}

function decode83(str: string, start: number, end: number): number {
  let value = 0;
  for (let i = start; i < end; i += 1) {
    const code = str.charCodeAt(i);
    const digit = code < 128 ? DIGIT_LOOKUP[code]! : -1;
    if (digit < 0) {
      return -1;
    }
    value = value * 83 + digit;
  }
  return value;
}

export function isValidBlurhash(hash: string | undefined | null): hash is string {
  if (typeof hash !== 'string' || hash.length < 6 || hash.length > 168) {
    return false;
  }
  const sizeFlag = decode83(hash, 0, 1);
  if (sizeFlag < 0) {
    return false;
  }
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  if (hash.length !== 4 + 2 * numX * numY) {
    return false;
  }
  for (let i = 1; i < hash.length; i += 1) {
    const code = hash.charCodeAt(i);
    if (code >= 128 || DIGIT_LOOKUP[code]! < 0) {
      return false;
    }
  }
  return true;
}

/**
 * Decode a BlurHash string into RGBA pixel bytes (`width * height * 4`).
 * Pure spec-exact implementation with separable 2D IDCT, cached cosine tables,
 * and zero external dependencies.
 */
export function decodeBlurhash(
  hash: string,
  width: number,
  height: number,
  punch = 1,
): Uint8ClampedArray | null {
  if (typeof hash !== 'string' || hash.length < 6 || hash.length > 168) {
    return null;
  }
  const sizeFlag = decode83(hash, 0, 1);
  if (sizeFlag < 0) {
    return null;
  }
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  if (hash.length !== 4 + 2 * numX * numY) {
    return null;
  }
  const quantisedMax = decode83(hash, 1, 2);
  const dcVal = decode83(hash, 2, 6);
  if (quantisedMax < 0 || dcVal < 0) {
    return null;
  }

  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const maximumValue = ((quantisedMax + 1) / 166) * Math.max(0.1, punch);

  const count = numX * numY;
  const colorsR = new Float64Array(count);
  const colorsG = new Float64Array(count);
  const colorsB = new Float64Array(count);

  colorsR[0] = sRGBToLinearValue(dcVal >> 16);
  colorsG[0] = SRGB_TO_LINEAR[(dcVal >> 8) & 255]!;
  colorsB[0] = SRGB_TO_LINEAR[dcVal & 255]!;

  for (let i = 1; i < count; i += 1) {
    const acVal = decode83(hash, 4 + i * 2, 6 + i * 2);
    if (acVal < 0) {
      return null;
    }
    const quantR = Math.floor(acVal / 361);
    const quantG = Math.floor(acVal / 19) % 19;
    const quantB = acVal % 19;
    colorsR[i] = AC_SIGNED_SQ[quantR]! * maximumValue;
    colorsG[i] = AC_SIGNED_SQ[quantG]! * maximumValue;
    colorsB[i] = AC_SIGNED_SQ[quantB]! * maximumValue;
  }

  const cosX = getCosTable(w, numX);
  const cosY = getCosTable(h, numY);
  const rowR = new Float64Array(numX);
  const rowG = new Float64Array(numX);
  const rowB = new Float64Array(numX);

  const pixels = new Uint8ClampedArray(w * h * 4);
  let pixelOffset = 0;

  for (let y = 0; y < h; y += 1) {
    const yOff = y * numY;
    for (let i = 0; i < numX; i += 1) {
      rowR[i] = 0;
      rowG[i] = 0;
      rowB[i] = 0;
    }
    for (let j = 0; j < numY; j += 1) {
      const cy = cosY[yOff + j]!;
      const row = j * numX;
      for (let i = 0; i < numX; i += 1) {
        const idx = row + i;
        rowR[i]! += colorsR[idx]! * cy;
        rowG[i]! += colorsG[idx]! * cy;
        rowB[i]! += colorsB[idx]! * cy;
      }
    }

    for (let x = 0; x < w; x += 1) {
      const xOff = x * numX;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let i = 0; i < numX; i += 1) {
        const cx = cosX[xOff + i]!;
        r += rowR[i]! * cx;
        g += rowG[i]! * cx;
        b += rowB[i]! * cx;
      }
      pixels[pixelOffset++] = linearToSRGB(r);
      pixels[pixelOffset++] = linearToSRGB(g);
      pixels[pixelOffset++] = linearToSRGB(b);
      pixels[pixelOffset++] = 255;
    }
  }
  return pixels;
}

const IMETA_DIM_RE = /^(\d{1,5})\s*[x×]\s*(\d{1,5})$/i;

export function parseImetaDim(raw: string | undefined): { width: number; height: number } | null {
  if (!raw) {
    return null;
  }
  const match = IMETA_DIM_RE.exec(raw.trim());
  if (!match) {
    return null;
  }
  const width = Number.parseInt(match[1]!, 10);
  const height = Number.parseInt(match[2]!, 10);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return { width, height };
}

export function resolveBlurhashPreviewDimensions(
  width?: number,
  height?: number,
  maxSize = 32,
): { width: number; height: number } {
  const safeMax = Math.max(8, Math.min(64, Math.floor(maxSize)));
  if (width && height && width > 0 && height > 0) {
    const ratio = Math.max(0.25, Math.min(4, width / height));
    if (ratio >= 1) {
      return {
        width: safeMax,
        height: Math.max(4, Math.round(safeMax / ratio)),
      };
    }
    return {
      width: Math.max(4, Math.round(safeMax * ratio)),
      height: safeMax,
    };
  }
  return { width: safeMax, height: Math.max(4, Math.round(safeMax * 0.75)) };
}

const MAX_BLURHASH_CACHE = 256;
const blurhashDataUrlCache = new Map<string, string>();
let scratchCanvas: HTMLCanvasElement | null = null;
let scratchCtx: CanvasRenderingContext2D | null = null;

export function blurhashToDataUrl(
  hash: string | undefined,
  width?: number,
  height?: number,
  maxSize = 32,
): string | null {
  if (!isValidBlurhash(hash) || typeof document === 'undefined') {
    return null;
  }
  const dims = resolveBlurhashPreviewDimensions(width, height, maxSize);
  const key = `${hash}:${dims.width}x${dims.height}`;
  const cached = blurhashDataUrlCache.get(key);
  if (cached) {
    blurhashDataUrlCache.delete(key);
    blurhashDataUrlCache.set(key, cached);
    return cached;
  }

  const pixels = decodeBlurhash(hash, dims.width, dims.height);
  if (!pixels) {
    return null;
  }

  if (!scratchCanvas) {
    scratchCanvas = document.createElement('canvas');
    scratchCtx = scratchCanvas.getContext('2d');
  }
  if (!scratchCtx) {
    return null;
  }
  if (scratchCanvas.width !== dims.width) scratchCanvas.width = dims.width;
  if (scratchCanvas.height !== dims.height) scratchCanvas.height = dims.height;

  const imageData = scratchCtx.createImageData(dims.width, dims.height);
  imageData.data.set(pixels);
  scratchCtx.putImageData(imageData, 0, 0);
  const dataUrl = scratchCanvas.toDataURL('image/png');

  if (blurhashDataUrlCache.size >= MAX_BLURHASH_CACHE) {
    const oldest = blurhashDataUrlCache.keys().next().value;
    if (oldest !== undefined) {
      blurhashDataUrlCache.delete(oldest);
    }
  }
  blurhashDataUrlCache.set(key, dataUrl);
  return dataUrl;
}

export interface LoadedImageThumbnail {
  src: string;
  width: number;
  height: number;
  square: boolean;
}

const MAX_THUMBNAIL_CACHE = 256;
const loadedThumbnails = new Map<string, LoadedImageThumbnail>();

export function rememberLoadedImageThumbnail(
  originalUrl: string,
  entry: LoadedImageThumbnail,
): void {
  const key = originalUrl.trim();
  const src = entry.src.trim();
  if (!key || !src || entry.width <= 0 || entry.height <= 0) {
    return;
  }

  const existing = loadedThumbnails.get(key);
  if (existing) {
    if (!existing.square && entry.square) {
      return;
    }
    const sameShape = existing.square === entry.square;
    if (sameShape && existing.width * existing.height > entry.width * entry.height) {
      return;
    }
    loadedThumbnails.delete(key);
  } else if (loadedThumbnails.size >= MAX_THUMBNAIL_CACHE) {
    const oldest = loadedThumbnails.keys().next().value;
    if (oldest !== undefined) {
      loadedThumbnails.delete(oldest);
    }
  }
  loadedThumbnails.set(key, { ...entry, src });
}

export function getLoadedImageThumbnail(originalUrl: string): LoadedImageThumbnail | null {
  const key = originalUrl.trim();
  if (!key) {
    return null;
  }
  return loadedThumbnails.get(key) ?? null;
}

export function clearLoadedImageThumbnails(): void {
  loadedThumbnails.clear();
}

export interface ModalImagePlaceholder {
  src: string;
  kind: 'thumbnail' | 'blurhash';
  aspectRatio?: number;
  isSquareCrop: boolean;
}

export function selectModalImagePlaceholder(params: {
  url: string;
  blurhash?: string;
  width?: number;
  height?: number;
}): ModalImagePlaceholder | null {
  const thumb = getLoadedImageThumbnail(params.url);
  const metaRatio =
    params.width && params.height && params.width > 0 && params.height > 0
      ? params.width / params.height
      : undefined;

  if (thumb && !thumb.square) {
    return {
      src: thumb.src,
      kind: 'thumbnail',
      aspectRatio: metaRatio ?? thumb.width / thumb.height,
      isSquareCrop: false,
    };
  }

  const blurhashUrl = blurhashToDataUrl(params.blurhash, params.width, params.height);
  if (blurhashUrl) {
    return {
      src: blurhashUrl,
      kind: 'blurhash',
      aspectRatio: metaRatio ?? 4 / 3,
      isSquareCrop: false,
    };
  }

  if (thumb) {
    return {
      src: thumb.src,
      kind: 'thumbnail',
      aspectRatio: metaRatio ?? thumb.width / thumb.height,
      isSquareCrop: thumb.square,
    };
  }

  return null;
}
