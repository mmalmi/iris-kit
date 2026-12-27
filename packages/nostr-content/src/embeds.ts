import { isValidBlurhash, parseImetaDim } from './blurhash.js';

export const NOTE_URL_REGEX = /(?:https?:\/\/|htree:\/\/)[^\s<>"']+|nhash1[a-z0-9]+\/[^\s<>"']+/gi;
export const HTTP_URL_REGEX = /https?:\/\/[^\s<>"']+/gi;

const IMAGE_EXTENSIONS = new Set(['.avif', '.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp']);
const SAFE_BLOB_IMAGE_EXTENSIONS = new Set(['.avif', '.gif', '.jpeg', '.jpg', '.png', '.webp']);
const SAFE_RASTER_IMAGE_MIME_TYPES = new Set([
  'image/avif',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const SAFE_BLOB_MIME_TYPES = new Set([
  ...SAFE_RASTER_IMAGE_MIME_TYPES,
  'audio/aac',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'text/plain',
  'application/json',
  'application/octet-stream',
]);
const VIDEO_EXTENSIONS = new Set(['.m4v', '.mov', '.mp4', '.webm']);
const AUDIO_EXTENSIONS = new Set(['.aac', '.m4a', '.mp3', '.oga', '.ogg', '.wav']);

const MIME_TYPES: Record<string, string> = {
  aac: 'audio/aac',
  avif: 'image/avif',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  json: 'application/json',
  m4a: 'audio/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  pdf: 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  wav: 'audio/wav',
  webm: 'video/webm',
  webp: 'image/webp',
};

const YOUTUBE_VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/;
const YOUTUBE_PLAYLIST_ID = /^[a-zA-Z0-9_-]{10,64}$/;
const HTTP_PREFIX_RE = /^https?:\/\//i;
const PATH_EXT_RE = /\.[a-z0-9]+$/i;
const HASHTREE_ATTACHMENT_RE = /^(nhash1[a-z0-9]+)\/(.+)$/i;
const HASH_FILENAME_RE = /^([0-9a-f]{64})(?:\.[a-z0-9]+)?$/i;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

const MAX_IMETA_FALLBACK_URLS = 8;
const MAX_IMETA_FALLBACK_URL_LENGTH = 2_048;

export interface NoteEmbedMediaMetadata {
  sha256?: string;
  fallbackUrls?: string[];
  blurhash?: string;
  width?: number;
  height?: number;
}

export type NoteEmbed = NoteEmbedMediaMetadata & (
  | { kind: 'image'; url: string; isHashtree?: boolean; filename?: string; label?: string }
  | { kind: 'video'; url: string; isHashtree?: boolean; filename?: string; label?: string }
  | { kind: 'audio'; url: string; isHashtree?: boolean; filename?: string; label?: string }
  | { kind: 'youtube'; url: string; embedUrl: string; label: string; isHashtree?: boolean; filename?: string }
  | { kind: 'file'; url: string; filename: string; isHashtree: true; label?: string }
);

function countChar(str: string, end: number, charCode: number): number {
  let count = 0;
  for (let i = 0; i < end; i += 1) {
    if (str.charCodeAt(i) === charCode) count += 1;
  }
  return count;
}

export function trimUrlTrailingPunctuation(raw: string): { url: string; trailing: string } {
  let end = raw.length;
  let openParens = -1;
  let closeParens = -1;
  let openBrackets = -1;
  let closeBrackets = -1;

  while (end > 0) {
    const code = raw.charCodeAt(end - 1);
    // '.' 46, ',' 44, ';' 59, ':' 58, '!' 33, '?' 63
    if (
      code === 46
      || code === 44
      || code === 59
      || code === 58
      || code === 33
      || code === 63
    ) {
      end -= 1;
    } else if (code === 41) { // ')'
      if (openParens < 0) {
        openParens = countChar(raw, end, 40);
        closeParens = countChar(raw, end, 41);
      }
      if (openParens < closeParens) {
        closeParens -= 1;
        end -= 1;
      } else {
        break;
      }
    } else if (code === 93) { // ']'
      if (openBrackets < 0) {
        openBrackets = countChar(raw, end, 91);
        closeBrackets = countChar(raw, end, 93);
      }
      if (openBrackets < closeBrackets) {
        closeBrackets -= 1;
        end -= 1;
      } else {
        break;
      }
    } else {
      break;
    }
  }

  if (end === raw.length) {
    return { url: raw, trailing: '' };
  }
  return { url: raw.slice(0, end), trailing: raw.slice(end) };
}

export function trimTrailingPunctuation(raw: string): string {
  return trimUrlTrailingPunctuation(raw).url;
}

export function isExternalHttpUrl(raw: string): boolean {
  return HTTP_PREFIX_RE.test(raw.trim());
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export function safeExternalUrl(raw: string): URL | null {
  if (typeof raw !== 'string' || CONTROL_CHAR_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (!HTTP_PREFIX_RE.test(trimmed)) {
    return null;
  }

  try {
    const url = new URL(trimmed);
    if (
      (url.protocol !== 'https:' && url.protocol !== 'http:')
      || !url.hostname
      || url.username
      || url.password
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function extensionForUrl(url: URL): string {
  const pathname = url.pathname;
  const dot = pathname.lastIndexOf('.');
  if (dot < 0 || dot < pathname.lastIndexOf('/')) {
    return '';
  }
  const ext = pathname.slice(dot);
  return PATH_EXT_RE.test(ext) ? ext.toLowerCase() : '';
}

export function isImageExtension(extension: string): boolean {
  return IMAGE_EXTENSIONS.has(extension.toLowerCase());
}

export function isSafeBlobImageExtension(extension: string): boolean {
  return SAFE_BLOB_IMAGE_EXTENSIONS.has(extension.toLowerCase());
}

export function isSafeRasterImageMimeType(mimeType: string | null | undefined): boolean {
  const normalized = mimeType?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return SAFE_RASTER_IMAGE_MIME_TYPES.has(normalized);
}

/**
 * Same-origin blob: URLs execute active types like image/svg+xml or text/html
 * in the app origin when opened directly. Downgrade non-allowlisted types.
 */
export function toSafeBlobMimeType(mimeType: string | null | undefined): string {
  const normalized = mimeType?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return SAFE_BLOB_MIME_TYPES.has(normalized) ? normalized : 'application/octet-stream';
}

export function isVideoExtension(extension: string): boolean {
  return VIDEO_EXTENSIONS.has(extension.toLowerCase());
}

export function isAudioExtension(extension: string): boolean {
  return AUDIO_EXTENSIONS.has(extension.toLowerCase());
}

export function parseHashtreeAttachment(
  raw: string,
): { nhash: string; path: string; filename: string } | null {
  const trimmed = raw.trim();
  const c0 = trimmed.charCodeAt(0);
  // Fast exit: must start with 'h'/'H' (htree://) or 'n'/'N' (nhash1)
  if (c0 !== 104 && c0 !== 72 && c0 !== 110 && c0 !== 78) {
    return null;
  }
  const cleaned = trimmed.startsWith('htree://') ? trimmed.slice('htree://'.length) : trimmed;
  const match = HASHTREE_ATTACHMENT_RE.exec(cleaned);
  if (!match) {
    return null;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(match[2]!);
  } catch {
    return null;
  }
  const segments = decodedPath.split('/').filter(Boolean);
  const filename = segments.at(-1) ?? decodedPath;
  return {
    nhash: match[1]!,
    path: decodedPath,
    filename,
  };
}

export function buildHashtreeAttachmentUrl(nhash: string, fileName = 'file'): string {
  const encodedName = fileName
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return encodedName ? `htree://${nhash}/${encodedName}` : `htree://${nhash}`;
}

export function getMimeType(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  const extension = filename.slice(dot + 1).toLowerCase();
  return MIME_TYPES[extension] ?? 'application/octet-stream';
}

export function parseHashAddressedMediaUrl(
  raw: string,
): { hashHex: string; filename: string; mimeType: string } | null {
  const url = safeExternalUrl(raw);
  if (!url) {
    return null;
  }

  const encodedFilename = url.pathname.split('/').filter(Boolean).at(-1);
  if (!encodedFilename) {
    return null;
  }

  let filename: string;
  try {
    filename = decodeURIComponent(encodedFilename);
  } catch {
    return null;
  }

  const match = HASH_FILENAME_RE.exec(filename);
  if (!match) {
    return null;
  }

  return {
    hashHex: match[1]!.toLowerCase(),
    filename,
    mimeType: getMimeType(filename),
  };
}

export function detectYouTubeEmbedUrl(url: URL): string | null {
  const hostname = url.hostname.toLowerCase();
  if (
    hostname !== 'youtu.be'
    && hostname !== 'www.youtu.be'
    && hostname !== 'youtube.com'
    && hostname !== 'www.youtube.com'
    && hostname !== 'm.youtube.com'
    && hostname !== 'music.youtube.com'
  ) {
    return null;
  }

  const parts = url.pathname.split('/').filter(Boolean);
  let videoCandidate: string | null = null;
  let playlistCandidate: string | null = null;

  if (hostname === 'youtu.be' || hostname === 'www.youtu.be') {
    videoCandidate = parts.length === 1 ? (parts[0] ?? null) : null;
  } else if (parts.length === 1 && parts[0] === 'watch') {
    videoCandidate = url.searchParams.get('v');
  } else if (parts.length === 1 && parts[0] === 'playlist') {
    playlistCandidate = url.searchParams.get('list');
  } else if (parts.length === 2 && parts[0] === 'embed' && parts[1] === 'videoseries') {
    playlistCandidate = url.searchParams.get('list');
  } else if (
    parts.length === 2
    && (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live')
  ) {
    videoCandidate = parts[1] ?? null;
  }

  if (videoCandidate && YOUTUBE_VIDEO_ID.test(videoCandidate)) {
    return `https://www.youtube.com/embed/${videoCandidate}`;
  }

  if (playlistCandidate && YOUTUBE_PLAYLIST_ID.test(playlistCandidate)) {
    return `https://www.youtube.com/embed/videoseries?list=${playlistCandidate}`;
  }

  return null;
}

export function formatLinkLabel(
  rawUrl: string,
  options?: { maxLength?: number; stripWww?: boolean },
): string {
  const maxLength = Math.max(8, options?.maxLength ?? 48);
  let label = rawUrl.replace(HTTP_PREFIX_RE, '');
  if (options?.stripWww) {
    label = label.replace(/^www\./i, '');
  }
  label = label.replace(/\/$/, '');
  if (!label) {
    return rawUrl;
  }
  return label.length > maxLength ? `${label.slice(0, maxLength - 1).trimEnd()}…` : label;
}

function appendImetaField(fields: Map<string, string[]>, key: string, value: string): void {
  if (!value) {
    return;
  }
  const values = fields.get(key);
  if (values) {
    values.push(value);
  } else {
    fields.set(key, [value]);
  }
}

/**
 * Parse a NIP-92 `imeta` tag into lowercased field lists.
 * Supports both standard multi-entry tags and compact single-field form.
 */
export function parseImetaFields(tag: readonly string[]): Map<string, string[]> {
  const fields = new Map<string, string[]>();
  const rawFields = tag.slice(1).filter((entry): entry is string => typeof entry === 'string');

  if (rawFields.length === 1) {
    const parts = rawFields[0]!.trim().split(/\s+/);
    for (let index = 0; index + 1 < parts.length; index += 2) {
      appendImetaField(fields, parts[index]!.toLowerCase(), parts[index + 1]!);
    }
    return fields;
  }

  for (const rawField of rawFields) {
    const field = rawField.trim();
    const separator = field.search(/\s/);
    if (separator <= 0) {
      continue;
    }

    const key = field.slice(0, separator).toLowerCase();
    const value = field.slice(separator).trim();
    appendImetaField(fields, key, value);
  }
  return fields;
}

function firstImetaField(fields: Map<string, string[]>, key: string): string | undefined {
  return fields.get(key)?.[0];
}

export function extractImetaMediaMetadata(fields: Map<string, string[]>): NoteEmbedMediaMetadata {
  const sha256 = fields
    .get('x')
    ?.map((value) => value.trim())
    .find((value) => SHA256_HEX_RE.test(value))
    ?.toLowerCase();
  const fallbackUrls: string[] = [];
  const seen = new Set<string>();

  for (const value of fields.get('fallback') ?? []) {
    if (fallbackUrls.length >= MAX_IMETA_FALLBACK_URLS) {
      break;
    }

    if (typeof value !== 'string' || CONTROL_CHAR_RE.test(value)) {
      continue;
    }
    const url = value.trim();
    if (!url || url.length > MAX_IMETA_FALLBACK_URL_LENGTH || seen.has(url)) {
      continue;
    }

    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
        continue;
      }
    } catch {
      continue;
    }

    seen.add(url);
    fallbackUrls.push(url);
  }

  const rawBlurhash = firstImetaField(fields, 'blurhash')?.trim();
  const blurhash = isValidBlurhash(rawBlurhash) ? rawBlurhash : undefined;
  const dim = parseImetaDim(firstImetaField(fields, 'dim'));

  return {
    ...(sha256 ? { sha256 } : {}),
    ...(fallbackUrls.length > 0 ? { fallbackUrls } : {}),
    ...(blurhash ? { blurhash } : {}),
    ...(dim ? { width: dim.width, height: dim.height } : {}),
  };
}

export function createNoteEmbedFromParsedUrl(trimmed: string, url: URL): NoteEmbed | null {
  const extension = extensionForUrl(url);
  if (extension) {
    if (IMAGE_EXTENSIONS.has(extension)) {
      return { kind: 'image', url: trimmed };
    }
    if (VIDEO_EXTENSIONS.has(extension)) {
      return { kind: 'video', url: trimmed };
    }
    if (AUDIO_EXTENSIONS.has(extension)) {
      return { kind: 'audio', url: trimmed };
    }
  }

  const youtubeEmbedUrl = detectYouTubeEmbedUrl(url);
  if (youtubeEmbedUrl) {
    return {
      kind: 'youtube',
      url: trimmed,
      embedUrl: youtubeEmbedUrl,
      label: url.host,
    };
  }

  return null;
}

export function createNoteEmbedFromUrl(raw: string): NoteEmbed | null {
  const trimmed = trimTrailingPunctuation(raw);
  const hashtreeAttachment = parseHashtreeAttachment(trimmed);
  if (hashtreeAttachment) {
    const filename = hashtreeAttachment.filename;
    const extension = PATH_EXT_RE.exec(filename)?.[0]?.toLowerCase() ?? '';

    if (SAFE_BLOB_IMAGE_EXTENSIONS.has(extension)) {
      return { kind: 'image', url: trimmed, isHashtree: true, filename };
    }

    if (VIDEO_EXTENSIONS.has(extension)) {
      return { kind: 'video', url: trimmed, isHashtree: true, filename };
    }

    if (AUDIO_EXTENSIONS.has(extension)) {
      return { kind: 'audio', url: trimmed, isHashtree: true, filename };
    }

    return {
      kind: 'file',
      url: trimmed,
      filename,
      isHashtree: true,
    };
  }

  const url = safeExternalUrl(trimmed);
  if (!url) {
    return null;
  }
  return createNoteEmbedFromParsedUrl(trimmed, url);
}

export function createNoteEmbedFromImeta(tag: readonly string[]): NoteEmbed | null {
  if (tag[0]?.toLowerCase() !== 'imeta') {
    return null;
  }

  const fields = parseImetaFields(tag);
  const rawUrl = firstImetaField(fields, 'url');
  if (!rawUrl) {
    return null;
  }

  const url = trimTrailingPunctuation(rawUrl);
  const hashtreeAttachment = parseHashtreeAttachment(url);
  const parsedExternal = hashtreeAttachment ? null : safeExternalUrl(url);
  if (!hashtreeAttachment && !parsedExternal) {
    return null;
  }

  const mimeType = firstImetaField(fields, 'm')?.toLowerCase() ?? '';
  const label = firstImetaField(fields, 'alt')?.trim() || undefined;
  const mediaMetadata = extractImetaMediaMetadata(fields);
  const attachmentMetadata = hashtreeAttachment
    ? { isHashtree: true as const, filename: hashtreeAttachment.filename }
    : {};

  if (mimeType.startsWith('image/')) {
    if (hashtreeAttachment && !isSafeRasterImageMimeType(mimeType)) {
      return {
        kind: 'file',
        url,
        isHashtree: true,
        filename: hashtreeAttachment.filename,
        ...mediaMetadata,
        ...(label ? { label } : {}),
      };
    }
    return {
      kind: 'image',
      url,
      ...attachmentMetadata,
      ...mediaMetadata,
      ...(label ? { label } : {}),
    };
  }
  if (mimeType.startsWith('video/')) {
    return {
      kind: 'video',
      url,
      ...attachmentMetadata,
      ...mediaMetadata,
      ...(label ? { label } : {}),
    };
  }
  if (mimeType.startsWith('audio/')) {
    return {
      kind: 'audio',
      url,
      ...attachmentMetadata,
      ...mediaMetadata,
      ...(label ? { label } : {}),
    };
  }

  const inferred = parsedExternal
    ? createNoteEmbedFromParsedUrl(url, parsedExternal)
    : createNoteEmbedFromUrl(url);
  return inferred ? { ...inferred, ...mediaMetadata, ...(label ? { label } : {}) } : null;
}
