export interface ImgProxyConfig {
  url: string;
  key: string;
  salt: string;
}

export interface ImgProxyOptions {
  width?: number;
  height?: number;
  square?: boolean;
  dpr?: number;
}

export interface ImgProxySettings extends ImgProxyConfig {
  enabled: boolean;
  fallbackToOriginal: boolean;
}

export const IMGPROXY_SETTINGS_STORAGE_KEY = 'iris:imgproxy:v1';

export const DEFAULT_IMGPROXY_CONFIG: ImgProxyConfig = {
  url: 'https://imgproxy.iris.to',
  key: 'f66233cb160ea07078ff28099bfa3e3e654bc10aa4a745e12176c433d79b8996',
  salt: '5e608e60945dcd2a787e8465d76ba34149894765061d39287609fb9d776caa0c',
};

export const DEFAULT_IMGPROXY_SETTINGS: ImgProxySettings = {
  ...DEFAULT_IMGPROXY_CONFIG,
  enabled: true,
  fallbackToOriginal: false,
};

export type ImgProxySettingsInput = Partial<ImgProxySettings> | null | undefined;

interface ParsedProxyBase {
  normalizedUrl: string;
  proxyBase: string;
  origin: string;
  basePath: string;
  basePathSlash: string;
}

const DEFAULT_PARSED_PROXY_BASE: ParsedProxyBase = {
  normalizedUrl: DEFAULT_IMGPROXY_CONFIG.url,
  proxyBase: DEFAULT_IMGPROXY_CONFIG.url,
  origin: DEFAULT_IMGPROXY_CONFIG.url,
  basePath: '',
  basePathSlash: '/',
};

const textEncoder = new TextEncoder();
const hmacKeyCache = new Map<string, Promise<CryptoKey>>();
const saltBytesCache = new Map<string, Uint8Array<ArrayBuffer>>();
const signedUrlCache = new Map<string, string>();
const parsedProxyBaseCache = new Map<string, ParsedProxyBase>([
  [DEFAULT_IMGPROXY_CONFIG.url, DEFAULT_PARSED_PROXY_BASE],
]);
const storageSettingsCache = new WeakMap<
  Pick<Storage, 'getItem'>,
  Map<string, { raw: string; settings: ImgProxySettings }>
>();

const MAX_KEY_CACHE_SIZE = 8;
const MAX_PROXY_BASE_CACHE_SIZE = 16;
const MAX_SIGNED_URL_CACHE_SIZE = 2048;

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const HEX_NIBBLE = new Int8Array(128).fill(-1);
for (let i = 0; i < 10; i += 1) HEX_NIBBLE[48 + i] = i;
for (let i = 0; i < 6; i += 1) {
  HEX_NIBBLE[65 + i] = 10 + i;
  HEX_NIBBLE[97 + i] = 10 + i;
}

function isValidHexBytes(value: string): boolean {
  const len = value.length;
  if (len === 0 || (len & 1) !== 0) return false;
  for (let i = 0; i < len; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 128 || HEX_NIBBLE[code]! < 0) return false;
  }
  return true;
}

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

function resolveParsedProxyBase(value: unknown): ParsedProxyBase {
  const raw = readText(value);
  if (!raw || CONTROL_CHAR_PATTERN.test(raw)) return DEFAULT_PARSED_PROXY_BASE;
  const cached = parsedProxyBaseCache.get(raw);
  if (cached) return cached;

  let entry: ParsedProxyBase = DEFAULT_PARSED_PROXY_BASE;
  try {
    const parsed = new URL(raw);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
      const basePath = trimTrailingSlashes(parsed.pathname);
      entry = {
        normalizedUrl: trimTrailingSlashes(raw),
        proxyBase: `${parsed.origin}${basePath}`,
        origin: parsed.origin,
        basePath,
        basePathSlash: `${basePath}/`,
      };
    }
  } catch {
    entry = DEFAULT_PARSED_PROXY_BASE;
  }

  if (parsedProxyBaseCache.size >= MAX_PROXY_BASE_CACHE_SIZE) {
    const oldest = parsedProxyBaseCache.keys().next().value;
    if (oldest !== undefined) parsedProxyBaseCache.delete(oldest);
  }
  parsedProxyBaseCache.set(raw, entry);
  return entry;
}

function normalizeProxyBaseUrl(value: unknown): string {
  return resolveParsedProxyBase(value).normalizedUrl;
}

function normalizeHexSecret(value: unknown, fallback: string): string {
  const raw = readText(value);
  if (!raw) return fallback;
  if (raw === fallback) return fallback;
  return isValidHexBytes(raw) ? raw : fallback;
}

export function normalizeImgProxySettings(input: ImgProxySettingsInput = null): ImgProxySettings {
  if (!input) {
    return { ...DEFAULT_IMGPROXY_SETTINGS };
  }
  return {
    url: normalizeProxyBaseUrl(input.url),
    key: normalizeHexSecret(input.key, DEFAULT_IMGPROXY_CONFIG.key),
    salt: normalizeHexSecret(input.salt, DEFAULT_IMGPROXY_CONFIG.salt),
    enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_IMGPROXY_SETTINGS.enabled,
    fallbackToOriginal: typeof input.fallbackToOriginal === 'boolean'
      ? input.fallbackToOriginal
      : DEFAULT_IMGPROXY_SETTINGS.fallbackToOriginal,
  };
}

function loadImgProxySettingsReadonly(
  storage: Pick<Storage, 'getItem'> | null | undefined = defaultStorage(),
  key = IMGPROXY_SETTINGS_STORAGE_KEY,
): ImgProxySettings {
  if (!storage) return DEFAULT_IMGPROXY_SETTINGS;
  try {
    const raw = storage.getItem(key);
    if (!raw) return DEFAULT_IMGPROXY_SETTINGS;
    let byKey = storageSettingsCache.get(storage);
    const cached = byKey?.get(key);
    if (cached && cached.raw === raw) {
      return cached.settings;
    }
    const parsed = normalizeImgProxySettings(JSON.parse(raw) as ImgProxySettingsInput);
    if (!byKey) {
      byKey = new Map();
      storageSettingsCache.set(storage, byKey);
    }
    byKey.set(key, { raw, settings: parsed });
    return parsed;
  } catch {
    return DEFAULT_IMGPROXY_SETTINGS;
  }
}

export function loadImgProxySettings(
  storage: Pick<Storage, 'getItem'> | null | undefined = defaultStorage(),
  key = IMGPROXY_SETTINGS_STORAGE_KEY,
): ImgProxySettings {
  return { ...loadImgProxySettingsReadonly(storage, key) };
}

export function saveImgProxySettings(
  settings: ImgProxySettingsInput,
  storage: Pick<Storage, 'setItem'> | null | undefined = defaultStorage(),
  key = IMGPROXY_SETTINGS_STORAGE_KEY,
): ImgProxySettings {
  const normalized = normalizeImgProxySettings(settings);
  const serialized = JSON.stringify(normalized);
  storage?.setItem(key, serialized);
  if (storage && 'getItem' in storage && typeof storage.getItem === 'function') {
    const cacheStorage = storage as Pick<Storage, 'getItem' | 'setItem'>;
    let byKey = storageSettingsCache.get(cacheStorage);
    if (!byKey) {
      byKey = new Map();
      storageSettingsCache.set(cacheStorage, byKey);
    }
    byKey.set(key, { raw: serialized, settings: { ...normalized } });
  }
  return normalized;
}

/**
 * Synchronously resolve an imgproxy URL when it can be served without async
 * WebCrypto HMAC signing (pass-through URLs, disabled settings, already-proxied
 * URLs, or an existing entry in the signed-URL LRU cache). Returns `null` only
 * on an HMAC cache miss that requires calling `resolveImgProxyUrl()`.
 */
export function getCachedImgProxyUrl(
  originalSrc: string,
  options: ImgProxyOptions = {},
  settings: ImgProxySettingsInput | false = null,
): string | null {
  if (settings === false) return sanitizePassThroughUrl(originalSrc);
  const proxySettings = settings ? normalizeImgProxySettings(settings) : loadImgProxySettingsReadonly();
  if (!proxySettings.enabled) return sanitizePassThroughUrl(originalSrc);
  return getCachedProxyUrl(originalSrc, options, proxySettings);
}

export async function resolveImgProxyUrl(
  originalSrc: string,
  options: ImgProxyOptions = {},
  settings: ImgProxySettingsInput | false = null,
): Promise<string> {
  if (settings === false) return sanitizePassThroughUrl(originalSrc);
  const proxySettings = settings ? normalizeImgProxySettings(settings) : loadImgProxySettingsReadonly();
  if (!proxySettings.enabled) return sanitizePassThroughUrl(originalSrc);
  return generateProxyUrl(originalSrc, options, proxySettings);
}

function getCachedProxyUrl(
  originalSrc: string,
  options: ImgProxyOptions,
  config: ImgProxyConfig,
): string | null {
  if (typeof originalSrc !== 'string' || CONTROL_CHAR_PATTERN.test(originalSrc)) return '';
  const src = originalSrc.trim();
  if (!src) return '';

  // Allow relative same-origin paths, but reject protocol-relative '//...' and '/\...'
  if (src.charCodeAt(0) === 47 /* '/' */) {
    return src.charCodeAt(1) === 47 || src.charCodeAt(1) === 92 ? '' : src;
  }

  if (isInlineImageOrBlobUrl(src)) {
    return src;
  }

  const parsedProxy = resolveParsedProxyBase(config.url);
  const optsPart = buildImgProxyOptionsString(options);
  const cacheKey = `${parsedProxy.proxyBase}\0${config.key}\0${config.salt}\0${optsPart}\0${src}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached !== undefined) {
    refreshSignedUrlCacheEntry(cacheKey, cached);
    return cached;
  }

  let parsedSrc: URL;
  try {
    parsedSrc = new URL(src);
  } catch {
    return '';
  }

  if (
    (parsedSrc.protocol !== 'https:' && parsedSrc.protocol !== 'http:')
    || !parsedSrc.hostname
    || parsedSrc.username
    || parsedSrc.password
  ) {
    return '';
  }

  if (isAlreadyProxied(parsedSrc, parsedProxy)) {
    return src;
  }

  return null;
}

export async function generateProxyUrl(
  originalSrc: string,
  options: ImgProxyOptions = {},
  config: ImgProxyConfig = DEFAULT_IMGPROXY_CONFIG,
): Promise<string> {
  if (typeof originalSrc !== 'string' || CONTROL_CHAR_PATTERN.test(originalSrc)) return '';
  const src = originalSrc.trim();
  if (!src) return '';

  // Allow relative same-origin paths, but reject protocol-relative '//...' and '/\...'
  if (src.charCodeAt(0) === 47 /* '/' */) {
    return src.charCodeAt(1) === 47 || src.charCodeAt(1) === 92 ? '' : src;
  }

  if (isInlineImageOrBlobUrl(src)) {
    return src;
  }

  const parsedProxy = resolveParsedProxyBase(config.url);
  const optsPart = buildImgProxyOptionsString(options);
  const cacheKey = `${parsedProxy.proxyBase}\0${config.key}\0${config.salt}\0${optsPart}\0${src}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached !== undefined) {
    refreshSignedUrlCacheEntry(cacheKey, cached);
    return cached;
  }

  let parsedSrc: URL;
  try {
    parsedSrc = new URL(src);
  } catch {
    return '';
  }

  if (
    (parsedSrc.protocol !== 'https:' && parsedSrc.protocol !== 'http:')
    || !parsedSrc.hostname
    || parsedSrc.username
    || parsedSrc.password
  ) {
    return '';
  }

  // Already routed through the configured imgproxy origin + base path.
  if (isAlreadyProxied(parsedSrc, parsedProxy)) {
    return src;
  }

  try {
    const encodedUrl = urlSafeBase64(textEncoder.encode(src));
    const path = `/${optsPart}/${encodedUrl}`;
    const signature = await signUrl(path, config.key, config.salt);
    const result = `${parsedProxy.proxyBase}/${signature}${path}`;
    if (signedUrlCache.size >= MAX_SIGNED_URL_CACHE_SIZE) {
      const oldest = signedUrlCache.keys().next().value;
      if (oldest !== undefined) signedUrlCache.delete(oldest);
    }
    signedUrlCache.set(cacheKey, result);
    return result;
  } catch {
    return '';
  }
}

export const generateImgProxyUrl = generateProxyUrl;

function refreshSignedUrlCacheEntry(key: string, value: string): void {
  signedUrlCache.delete(key);
  signedUrlCache.set(key, value);
}

function isAlreadyProxied(parsedSrc: URL, parsedProxy: ParsedProxyBase): boolean {
  return (
    parsedSrc.origin === parsedProxy.origin
    && (
      parsedProxy.basePath === ''
      || parsedSrc.pathname === parsedProxy.basePath
      || parsedSrc.pathname.startsWith(parsedProxy.basePathSlash)
    )
  );
}

function isInlineImageOrBlobUrl(src: string): boolean {
  const c0 = src.charCodeAt(0) | 32;
  if (c0 === 100 /* 'd' */) {
    return src.length >= 11 && src.slice(0, 11).toLowerCase() === 'data:image/';
  }
  if (c0 === 98 /* 'b' */) {
    return src.length >= 5 && src.slice(0, 5).toLowerCase() === 'blob:';
  }
  return false;
}

function sanitizePassThroughUrl(originalSrc: string): string {
  if (typeof originalSrc !== 'string' || CONTROL_CHAR_PATTERN.test(originalSrc)) return '';
  const src = originalSrc.trim();
  if (!src) return '';
  if (src.charCodeAt(0) === 47 /* '/' */) {
    return src.charCodeAt(1) === 47 || src.charCodeAt(1) === 92 ? '' : src;
  }
  if (isInlineImageOrBlobUrl(src)) return src;
  try {
    const parsed = new URL(src);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname || parsed.username || parsed.password) {
      return '';
    }
    return src;
  } catch {
    return '';
  }
}

function buildImgProxyOptionsString(options: ImgProxyOptions): string {
  const dpr = positiveInteger(options.dpr) || 2;
  if (options.width || options.height) {
    const width = positiveInteger(options.width) || positiveInteger(options.height) || 0;
    const height = positiveInteger(options.height) || positiveInteger(options.width) || 0;
    if (width > 0 || height > 0) {
      return `rs:${options.square ? 'fill' : 'fit'}:${width}:${height}/dpr:${dpr}`;
    }
  }
  return `dpr:${dpr}`;
}

function getHmacKey(keyHex: string): Promise<CryptoKey> {
  let cached = hmacKeyCache.get(keyHex);
  if (!cached) {
    cached = crypto.subtle.importKey(
      'raw',
      hexToBytes(keyHex),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    ).catch((error) => {
      hmacKeyCache.delete(keyHex);
      throw error;
    });
    if (hmacKeyCache.size >= MAX_KEY_CACHE_SIZE) {
      const oldest = hmacKeyCache.keys().next().value;
      if (oldest !== undefined) hmacKeyCache.delete(oldest);
    }
    hmacKeyCache.set(keyHex, cached);
  }
  return cached;
}

function getSaltBytes(saltHex: string): Uint8Array<ArrayBuffer> {
  let cached = saltBytesCache.get(saltHex);
  if (!cached) {
    cached = hexToBytes(saltHex);
    if (saltBytesCache.size >= MAX_KEY_CACHE_SIZE) {
      const oldest = saltBytesCache.keys().next().value;
      if (oldest !== undefined) saltBytesCache.delete(oldest);
    }
    saltBytesCache.set(saltHex, cached);
  }
  return cached;
}

async function signUrl(path: string, key: string, salt: string): Promise<string> {
  const saltBytes = getSaltBytes(salt);
  const pathBytes = textEncoder.encode(path);
  const data = new Uint8Array(new ArrayBuffer(saltBytes.length + pathBytes.length));
  data.set(saltBytes, 0);
  data.set(pathBytes, saltBytes.length);
  const cryptoKey = await getHmacKey(key);
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, data);
  return urlSafeBase64(new Uint8Array(signature));
}

function urlSafeBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  let out = '';
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out +=
      BASE64URL_ALPHABET[(n >> 18) & 63]!
      + BASE64URL_ALPHABET[(n >> 12) & 63]!
      + BASE64URL_ALPHABET[(n >> 6) & 63]!
      + BASE64URL_ALPHABET[n & 63]!;
  }
  if (i < len) {
    const b0 = bytes[i]!;
    if (i + 1 < len) {
      const b1 = bytes[i + 1]!;
      out +=
        BASE64URL_ALPHABET[b0 >> 2]!
        + BASE64URL_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)]!
        + BASE64URL_ALPHABET[(b1 & 15) << 2]!;
    } else {
      out +=
        BASE64URL_ALPHABET[b0 >> 2]!
        + BASE64URL_ALPHABET[(b0 & 3) << 4]!;
    }
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const len = hex.length;
  if (len === 0 || (len & 1) !== 0) {
    throw new Error('Invalid hex string');
  }
  const bytes = new Uint8Array(new ArrayBuffer(len >> 1));
  for (let i = 0, out = 0; i < len; i += 2, out += 1) {
    const c1 = hex.charCodeAt(i);
    const c2 = hex.charCodeAt(i + 1);
    const hi = c1 < 128 ? HEX_NIBBLE[c1]! : -1;
    const lo = c2 < 128 ? HEX_NIBBLE[c2]! : -1;
    if (hi < 0 || lo < 0) {
      throw new Error('Invalid hex string');
    }
    bytes[out] = (hi << 4) | lo;
  }
  return bytes;
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47 /* '/' */) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveInteger(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
