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

const textEncoder = new TextEncoder();
const hmacKeyCache = new Map<string, Promise<CryptoKey>>();
const saltBytesCache = new Map<string, Uint8Array<ArrayBuffer>>();
const signedUrlCache = new Map<string, string>();
const MAX_KEY_CACHE_SIZE = 8;
const MAX_SIGNED_URL_CACHE_SIZE = 512;
const HEX_BYTES_PATTERN = /^(?:[0-9a-f]{2})+$/i;

function normalizeProxyBaseUrl(value: unknown): string {
  const raw = readText(value);
  if (!raw) return DEFAULT_IMGPROXY_CONFIG.url;
  try {
    const parsed = new URL(raw);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
      return DEFAULT_IMGPROXY_CONFIG.url;
    }
    return raw.replace(/\/+$/, '');
  } catch {
    return DEFAULT_IMGPROXY_CONFIG.url;
  }
}

function normalizeHexSecret(value: unknown, fallback: string): string {
  const raw = readText(value);
  return HEX_BYTES_PATTERN.test(raw) ? raw : fallback;
}

export function normalizeImgProxySettings(input: ImgProxySettingsInput = null): ImgProxySettings {
  return {
    url: normalizeProxyBaseUrl(input?.url),
    key: normalizeHexSecret(input?.key, DEFAULT_IMGPROXY_CONFIG.key),
    salt: normalizeHexSecret(input?.salt, DEFAULT_IMGPROXY_CONFIG.salt),
    enabled: typeof input?.enabled === 'boolean' ? input.enabled : DEFAULT_IMGPROXY_SETTINGS.enabled,
    fallbackToOriginal: typeof input?.fallbackToOriginal === 'boolean'
      ? input.fallbackToOriginal
      : DEFAULT_IMGPROXY_SETTINGS.fallbackToOriginal,
  };
}

export function loadImgProxySettings(
  storage: Pick<Storage, 'getItem'> | null | undefined = defaultStorage(),
  key = IMGPROXY_SETTINGS_STORAGE_KEY,
): ImgProxySettings {
  if (!storage) return { ...DEFAULT_IMGPROXY_SETTINGS };
  try {
    return normalizeImgProxySettings(JSON.parse(storage.getItem(key) || 'null') as ImgProxySettingsInput);
  } catch {
    return { ...DEFAULT_IMGPROXY_SETTINGS };
  }
}

export function saveImgProxySettings(
  settings: ImgProxySettingsInput,
  storage: Pick<Storage, 'setItem'> | null | undefined = defaultStorage(),
  key = IMGPROXY_SETTINGS_STORAGE_KEY,
): ImgProxySettings {
  const normalized = normalizeImgProxySettings(settings);
  storage?.setItem(key, JSON.stringify(normalized));
  return normalized;
}

export async function resolveImgProxyUrl(
  originalSrc: string,
  options: ImgProxyOptions = {},
  settings: ImgProxySettingsInput | false = null,
): Promise<string> {
  if (settings === false) return sanitizePassThroughUrl(originalSrc);
  const proxySettings = normalizeImgProxySettings(settings ?? loadImgProxySettings());
  if (!proxySettings.enabled) return sanitizePassThroughUrl(originalSrc);
  return generateProxyUrl(originalSrc, options, proxySettings);
}

export async function generateProxyUrl(
  originalSrc: string,
  options: ImgProxyOptions = {},
  config: ImgProxyConfig = DEFAULT_IMGPROXY_CONFIG,
): Promise<string> {
  const src = originalSrc.trim();
  if (!src) return '';

  // Allow relative same-origin paths, but reject protocol-relative '//attacker.example/...'
  if (src.startsWith('/')) {
    return src.startsWith('//') ? '' : src;
  }

  const lower = src.toLowerCase();
  if (lower.startsWith('data:image/') || lower.startsWith('blob:')) {
    return src;
  }

  let parsedSrc: URL;
  let parsedProxy: URL;
  try {
    parsedSrc = new URL(src);
    parsedProxy = new URL(normalizeProxyBaseUrl(config.url));
  } catch {
    return '';
  }

  if (parsedSrc.protocol !== 'https:' && parsedSrc.protocol !== 'http:') {
    return '';
  }

  // Already routed through the configured imgproxy origin + base path.
  const proxyBasePath = parsedProxy.pathname.replace(/\/+$/, '');
  if (
    parsedSrc.origin === parsedProxy.origin
    && (proxyBasePath === '' || parsedSrc.pathname === proxyBasePath || parsedSrc.pathname.startsWith(`${proxyBasePath}/`))
  ) {
    return src;
  }

  try {
    const proxyBase = `${parsedProxy.origin}${proxyBasePath}`;
    const optsPart = buildImgProxyOptions(options).join('/');
    const cacheKey = `${proxyBase}\0${config.key}\0${config.salt}\0${optsPart}\0${src}`;
    const cached = signedUrlCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const encodedUrl = urlSafeBase64(textEncoder.encode(src));
    const path = `/${optsPart}/${encodedUrl}`;
    const signature = await signUrl(path, config.key, config.salt);
    const result = `${proxyBase}/${signature}${path}`;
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

function sanitizePassThroughUrl(originalSrc: string): string {
  const src = originalSrc.trim();
  if (!src) return '';
  if (src.startsWith('/')) return src.startsWith('//') ? '' : src;
  const lower = src.toLowerCase();
  if (lower.startsWith('data:image/') || lower.startsWith('blob:')) return src;
  try {
    const parsed = new URL(src);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? originalSrc : '';
  } catch {
    return '';
  }
}

function buildImgProxyOptions(options: ImgProxyOptions): string[] {
  const opts: string[] = [];
  if (options.width || options.height) {
    const resizeType = options.square ? 'fill' : 'fit';
    const width = positiveInteger(options.width) || positiveInteger(options.height) || 0;
    const height = positiveInteger(options.height) || positiveInteger(options.width) || 0;
    if (width > 0 || height > 0) opts.push(`rs:${resizeType}:${width}:${height}`);
  }
  opts.push(`dpr:${positiveInteger(options.dpr) || 2}`);
  return opts;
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
  const data = concatBytes(saltBytes, pathBytes);
  const cryptoKey = await getHmacKey(key);
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, data);
  return urlSafeBase64(new Uint8Array(signature));
}

function urlSafeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (!HEX_BYTES_PATTERN.test(hex)) {
    throw new Error('Invalid hex string');
  }
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function concatBytes(...arrays: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(new ArrayBuffer(arrays.reduce((sum, array) => sum + array.length, 0)));
  let offset = 0;
  for (const array of arrays) {
    result.set(array, offset);
    offset += array.length;
  }
  return result;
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
