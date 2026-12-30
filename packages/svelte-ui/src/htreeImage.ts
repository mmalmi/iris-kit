/**
 * Shared `htree://` and `nhash://` raster image helpers, shrinking, and bounded LRU caching
 * for `@iris/svelte-ui` (`ProxyImg`, `Avatar`, etc.).
 *
 * Dependency-free: apps register a Hashtree byte loader once via `setHtreeImageLoader(...)`
 * (or pass `htreeLoader` directly to `Avatar` / `ProxyImg`). Decoded raster images are shrunk
 * into Retina pixel buckets (`128 / 256 / 512px`) and cached in a byte-bounded RAM `blob:` LRU
 * plus a bounded IndexedDB thumbnail store so repeat renders avoid re-decrypting full-res files.
 */

export const MAX_HTREE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_RAM_ENTRIES = 256;
const MAX_RAM_BYTES = 8 * 1024 * 1024;
const MAX_IDB_ENTRIES = 256;
const MAX_IDB_BYTES = 16 * 1024 * 1024;
const THUMB_DB_NAME = 'iris-htree-image-thumbs';
const THUMB_STORE_NAME = 'thumbs';

export const SAFE_HTREE_IMAGE_MIMES = new Set([
  'image/avif',
  'image/bmp',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const EXT_TO_MIME: Record<string, string> = {
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const MIME_TO_EXT: Record<string, string> = {
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/gif': '.gif',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

// Bech32 character set (lowercase, matching nhash1... encoding).
const NHASH_PATTERN = /^nhash1[023456789acdefghjklmnpqrstuvwxyz]{40,200}$/;

export interface HtreeImageRef {
  nhash: string;
  filename: string;
  mimeType: string;
  canonical: string;
}

export interface HtreeImageLoadRequest {
  nhash: string;
  filename: string;
  canonical: string;
  authorPubkey?: string;
  maxBytes: number;
  signal?: AbortSignal;
}

export type HtreeImageLoader = (
  request: HtreeImageLoadRequest,
) => Promise<Uint8Array | null> | Uint8Array | null;

export interface ResolveHtreeImageOptions {
  width?: number;
  height?: number;
  dpr?: number;
  authorPubkey?: string;
  maxBytes?: number;
  signal?: AbortSignal;
  loader?: HtreeImageLoader | null;
  useIndexedDb?: boolean;
}

interface CachedRamEntry {
  url: string;
  bytes: number;
}

interface StoredIdbThumb {
  key: string;
  mime: string;
  bytes: Uint8Array;
  size: number;
  lastAccess: number;
}

interface HtreeImageSharedState {
  defaultLoader: HtreeImageLoader | null;
  loaderListeners: Set<() => void>;
  ramCache: Map<string, CachedRamEntry>;
  inFlight: Map<string, Promise<string | null>>;
  ramBytes: number;
  thumbDbPromise: Promise<IDBDatabase | null> | undefined;
}

const SHARED_STATE_SYMBOL = Symbol.for('iris.svelte-ui.htreeImage.v1');
const sharedState: HtreeImageSharedState = (() => {
  const g = globalThis as Record<symbol, HtreeImageSharedState | undefined>;
  let existing = g[SHARED_STATE_SYMBOL];
  if (!existing) {
    existing = {
      defaultLoader: null,
      loaderListeners: new Set(),
      ramCache: new Map(),
      inFlight: new Map(),
      ramBytes: 0,
      thumbDbPromise: undefined,
    };
    g[SHARED_STATE_SYMBOL] = existing;
  }
  return existing;
})();

export function isHtreeImageUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return trimmed.startsWith('htree://') || trimmed.startsWith('nhash://');
}

function safeDecodeFilename(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

function hasDisallowedFilenameChars(name: string): boolean {
  if (!name || name.length > 128 || name === '.' || name === '..') return true;
  if (name.includes('/') || name.includes('\\')) return true;
  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Parse and validate an `htree://nhash1…[/<filename>]` or `nhash://nhash1…[/<filename>]`
 * image reference. Rejects `.svg` filenames, traversal, control characters, and malformed nhashes.
 */
export function parseHtreeImageRef(raw: unknown): HtreeImageRef | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return null;

  let rest = '';
  if (trimmed.startsWith('htree://')) {
    rest = trimmed.slice('htree://'.length);
  } else if (trimmed.startsWith('nhash://')) {
    rest = trimmed.slice('nhash://'.length);
  } else {
    return null;
  }

  const slash = rest.indexOf('/');
  const nhash = slash >= 0 ? rest.slice(0, slash) : rest;
  const rawName = slash >= 0 ? rest.slice(slash + 1) : '';
  if (!NHASH_PATTERN.test(nhash)) return null;
  if (slash >= 0 && (!rawName || rawName.includes('/'))) return null;

  let filename = '';
  let mimeType = '';
  if (rawName) {
    const decoded = safeDecodeFilename(rawName);
    if (!decoded || hasDisallowedFilenameChars(decoded)) return null;
    const extMime = EXT_TO_MIME[extensionOf(decoded)];
    if (!extMime) return null;
    filename = decoded;
    mimeType = extMime;
  }

  const canonical = filename
    ? `htree://${nhash}/${encodeURIComponent(filename)}`
    : `htree://${nhash}`;

  return { nhash, filename, mimeType, canonical };
}

export function sanitizeHtreeImageUrl(raw: unknown): string {
  return parseHtreeImageRef(raw)?.canonical ?? '';
}

export function formatHtreeImageUrl(nhash: string, fileName: string, mimeType?: string): string {
  const base = fileName.trim().split(/[/\\]/).pop() ?? '';
  let clean = '';
  for (const ch of base) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f && ch !== '/' && ch !== '\\') {
      clean += ch;
    }
  }
  clean = clean.trim();
  const existingExt = extensionOf(clean);
  const preferredExt = (mimeType && MIME_TO_EXT[mimeType.toLowerCase()]) || '';
  let safeName: string;
  if (clean && clean !== '.' && clean !== '..' && EXT_TO_MIME[existingExt]) {
    if (clean.length <= 96) {
      safeName = clean;
    } else {
      const stem = clean.slice(0, Math.max(1, 96 - existingExt.length));
      safeName = `${stem}${existingExt}`;
    }
  } else {
    const ext = preferredExt || '.png';
    const stemRaw = clean && clean !== '.' && clean !== '..' ? clean.replace(/\.[^.]*$/, '') : 'avatar';
    const stem = stemRaw.slice(0, Math.max(1, 96 - ext.length)) || 'avatar';
    safeName = `${stem}${ext}`;
  }
  return `htree://${nhash}/${encodeURIComponent(safeName)}`;
}

/** Sniff a safe raster image MIME type from raw bytes (returns `''` for non-images or SVG). */
export function sniffRasterImageMime(bytes: Uint8Array): string {
  if (
    bytes.byteLength >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.byteLength >= 6
    && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    bytes.byteLength >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  if (
    bytes.byteLength >= 12
    && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return 'image/avif';
    }
  }
  return '';
}

/** Quantize requested display dimensions + DPR into a compact pixel bucket (`128 / 256 / 512`). */
export function htreeImageThumbBucketPx(width?: number, height?: number, dpr = 2): number {
  const maxDim = Math.max(
    typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : 0,
    typeof height === 'number' && Number.isFinite(height) && height > 0 ? height : 0,
  ) || 64;
  const scale = typeof dpr === 'number' && Number.isFinite(dpr) && dpr > 0 ? dpr : 2;
  const px = Math.ceil(maxDim * scale);
  if (px <= 128) return 128;
  if (px <= 256) return 256;
  return 512;
}

/** Register the app's default Hashtree image loader used by `Avatar` and `ProxyImg`. */
export function setHtreeImageLoader(loader: HtreeImageLoader | null): void {
  sharedState.defaultLoader = loader;
  for (const listener of sharedState.loaderListeners) {
    try {
      listener();
    } catch {
      /* Ignore listener errors. */
    }
  }
}

export function getHtreeImageLoader(): HtreeImageLoader | null {
  return sharedState.defaultLoader;
}

export function subscribeHtreeImageLoader(listener: () => void): () => void {
  sharedState.loaderListeners.add(listener);
  return () => {
    sharedState.loaderListeners.delete(listener);
  };
}

function openThumbDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return (sharedState.thumbDbPromise ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(THUMB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(THUMB_STORE_NAME)) {
          const store = db.createObjectStore(THUMB_STORE_NAME, { keyPath: 'key' });
          store.createIndex('lastAccess', 'lastAccess');
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
}

async function readIdbThumb(key: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const db = await openThumbDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(THUMB_STORE_NAME, 'readonly');
      const req = tx.objectStore(THUMB_STORE_NAME).get(key);
      tx.oncomplete = () => {
        const row = req.result as StoredIdbThumb | undefined;
        if (
          row
          && row.bytes instanceof Uint8Array
          && row.bytes.byteLength > 0
          && SAFE_HTREE_IMAGE_MIMES.has(row.mime)
        ) {
          resolve({ bytes: row.bytes, mime: row.mime });
        } else {
          resolve(null);
        }
      };
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbThumb(key: string, bytes: Uint8Array, mime: string): Promise<void> {
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_IDB_BYTES / 4) return;
  const db = await openThumbDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(THUMB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(THUMB_STORE_NAME);
      store.put({
        key,
        mime,
        bytes,
        size: bytes.byteLength,
        lastAccess: Date.now(),
      } satisfies StoredIdbThumb);

      const scan = store.index('lastAccess').openCursor(null, 'prev');
      let keptCount = 0;
      let keptBytes = 0;
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) return;
        const row = cursor.value as StoredIdbThumb;
        const rowBytes = row.size || row.bytes?.byteLength || 0;
        if (keptCount < MAX_IDB_ENTRIES && keptBytes + rowBytes <= MAX_IDB_BYTES) {
          keptCount += 1;
          keptBytes += rowBytes;
        } else {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function shrinkRasterImageBytes(
  bytes: Uint8Array,
  mime: string,
  maxEdge: number,
): Promise<{ bytes: Uint8Array; mime: string }> {
  if (mime === 'image/gif' || bytes.byteLength <= 16 * 1024) {
    return { bytes, mime };
  }
  if (typeof createImageBitmap !== 'function') {
    return { bytes, mime };
  }
  const copyBuf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copyBuf).set(bytes);
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(new Blob([copyBuf], { type: mime }));
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    if (srcW <= 0 || srcH <= 0) return { bytes, mime };
    if (srcW <= maxEdge && srcH <= maxEdge && bytes.byteLength <= 64 * 1024) {
      return { bytes, mime };
    }
    const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    let encoded: Blob | null = null;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(dstW, dstH);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, dstW, dstH);
        encoded = await canvas.convertToBlob({ type: 'image/webp', quality: 0.84 }).catch(() => null);
        if (!encoded || encoded.type !== 'image/webp') {
          encoded = await canvas.convertToBlob({ type: 'image/png' }).catch(() => null);
        }
      }
    } else if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = dstW;
      canvas.height = dstH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, dstW, dstH);
        encoded = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((blob) => resolve(blob), 'image/webp', 0.84),
        );
        if (!encoded || encoded.type !== 'image/webp') {
          encoded = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((blob) => resolve(blob), 'image/png'),
          );
        }
      }
    }
    if (!encoded || encoded.size <= 0 || encoded.size >= bytes.byteLength) {
      return { bytes, mime };
    }
    const outMime = SAFE_HTREE_IMAGE_MIMES.has(encoded.type) ? encoded.type : 'image/png';
    return { bytes: new Uint8Array(await encoded.arrayBuffer()), mime: outMime };
  } catch {
    return { bytes, mime };
  } finally {
    bitmap?.close();
  }
}

function storeRamEntry(key: string, bytes: Uint8Array, mime: string): string {
  const existing = sharedState.ramCache.get(key);
  if (existing) {
    sharedState.ramCache.delete(key);
    sharedState.ramCache.set(key, existing);
    return existing.url;
  }
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  const url = URL.createObjectURL(new Blob([buf], { type: mime }));
  while (
    (sharedState.ramCache.size >= MAX_RAM_ENTRIES || sharedState.ramBytes + bytes.byteLength > MAX_RAM_BYTES)
    && sharedState.ramCache.size > 0
  ) {
    const oldestKey = sharedState.ramCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = sharedState.ramCache.get(oldestKey)!;
    sharedState.ramCache.delete(oldestKey);
    sharedState.ramBytes = Math.max(0, sharedState.ramBytes - oldest.bytes);
    if (oldest.url.startsWith('blob:')) URL.revokeObjectURL(oldest.url);
  }
  sharedState.ramCache.set(key, { url, bytes: bytes.byteLength });
  sharedState.ramBytes += bytes.byteLength;
  return url;
}

export function clearHtreeImageCache(): void {
  for (const entry of sharedState.ramCache.values()) {
    if (entry.url.startsWith('blob:')) URL.revokeObjectURL(entry.url);
  }
  sharedState.ramCache.clear();
  sharedState.inFlight.clear();
  sharedState.ramBytes = 0;
}

export function getCachedHtreeImageUrl(
  raw: string,
  options?: Pick<ResolveHtreeImageOptions, 'width' | 'height' | 'dpr'>,
): string | null {
  const parsed = parseHtreeImageRef(raw);
  if (!parsed) return null;
  const bucket = htreeImageThumbBucketPx(options?.width, options?.height, options?.dpr);
  const key = `${parsed.canonical}|${bucket}`;
  const hit = sharedState.ramCache.get(key);
  if (!hit) return null;
  sharedState.ramCache.delete(key);
  sharedState.ramCache.set(key, hit);
  return hit.url;
}

export function resolveHtreeImageUrl(
  raw: string,
  options: ResolveHtreeImageOptions = {},
): Promise<string | null> {
  const parsed = parseHtreeImageRef(raw);
  if (!parsed) return Promise.resolve(null);

  const bucket = htreeImageThumbBucketPx(options.width, options.height, options.dpr);
  const key = `${parsed.canonical}|${bucket}`;

  const ramHit = sharedState.ramCache.get(key);
  if (ramHit) {
    sharedState.ramCache.delete(key);
    sharedState.ramCache.set(key, ramHit);
    return Promise.resolve(ramHit.url);
  }

  const active = sharedState.inFlight.get(key);
  if (active) return active;

  const loader = options.loader !== undefined ? options.loader : sharedState.defaultLoader;
  const useIdb = options.useIndexedDb !== false;
  const maxBytes = options.maxBytes ?? MAX_HTREE_IMAGE_BYTES;

  const promise = (async (): Promise<string | null> => {
    if (useIdb) {
      const idbHit = await readIdbThumb(key);
      if (idbHit) return storeRamEntry(key, idbHit.bytes, idbHit.mime);
    }
    if (!loader) return null;
    const rawBytes = await loader({
      nhash: parsed.nhash,
      filename: parsed.filename,
      canonical: parsed.canonical,
      authorPubkey: options.authorPubkey,
      maxBytes,
      signal: options.signal,
    });
    if (!rawBytes || rawBytes.byteLength === 0 || rawBytes.byteLength > maxBytes) return null;
    const mime = sniffRasterImageMime(rawBytes);
    if (!SAFE_HTREE_IMAGE_MIMES.has(mime)) return null;
    const shrunk = await shrinkRasterImageBytes(rawBytes, mime, bucket);
    if (useIdb) {
      void writeIdbThumb(key, shrunk.bytes, shrunk.mime).catch(() => {});
    }
    return storeRamEntry(key, shrunk.bytes, shrunk.mime);
  })();

  sharedState.inFlight.set(key, promise);
  void promise.finally(() => {
    if (sharedState.inFlight.get(key) === promise) sharedState.inFlight.delete(key);
  });
  return promise;
}
