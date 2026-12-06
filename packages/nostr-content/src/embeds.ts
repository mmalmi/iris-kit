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

const YOUTUBE_VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/;
const YOUTUBE_PLAYLIST_ID = /^[a-zA-Z0-9_-]{10,64}$/;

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

export function trimUrlTrailingPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';
  while (url.length > 0) {
    const last = url[url.length - 1]!;
    if (
      last === '.'
      || last === ','
      || last === ';'
      || last === ':'
      || last === '!'
      || last === '?'
    ) {
      trailing = last + trailing;
      url = url.slice(0, -1);
    } else if (
      last === ')'
      && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)
    ) {
      trailing = last + trailing;
      url = url.slice(0, -1);
    } else if (
      last === ']'
      && (url.match(/\[/g)?.length ?? 0) < (url.match(/\]/g)?.length ?? 0)
    ) {
      trailing = last + trailing;
      url = url.slice(0, -1);
    } else {
      break;
    }
  }
  return { url, trailing };
}

export function trimTrailingPunctuation(raw: string): string {
  return trimUrlTrailingPunctuation(raw).url;
}

export function isExternalHttpUrl(raw: string): boolean {
  return /^https?:\/\//i.test(raw.trim());
}

export function safeExternalUrl(raw: string): URL | null {
  if (!isExternalHttpUrl(raw)) {
    return null;
  }

  try {
    const url = new URL(raw.trim());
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
  const match = url.pathname.toLowerCase().match(/\.[a-z0-9]+$/);
  return match?.[0] ?? '';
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
  const cleaned = trimmed.startsWith('htree://') ? trimmed.slice('htree://'.length) : trimmed;
  const match = cleaned.match(/^(nhash1[a-z0-9]+)\/(.+)$/i);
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
  const extension = filename.split('.').pop()?.toLowerCase();
  const mimeTypes: Record<string, string> = {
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

  return mimeTypes[extension ?? ''] ?? 'application/octet-stream';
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

  const match = filename.match(/^([0-9a-f]{64})(?:\.[a-z0-9]+)?$/i);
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
  const parts = url.pathname.split('/').filter(Boolean);
  let videoCandidate: string | null = null;
  let playlistCandidate: string | null = null;

  if (hostname === 'youtu.be' || hostname === 'www.youtu.be') {
    videoCandidate = parts.length === 1 ? (parts[0] ?? null) : null;
  } else if (
    hostname === 'youtube.com'
    || hostname === 'www.youtube.com'
    || hostname === 'm.youtube.com'
    || hostname === 'music.youtube.com'
  ) {
    if (parts.length === 1 && parts[0] === 'watch') {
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
  let label = rawUrl.replace(/^https?:\/\//i, '');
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
  const values = fields.get(key) ?? [];
  values.push(value);
  fields.set(key, values);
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
    .find((value) => /^[0-9a-f]{64}$/i.test(value))
    ?.toLowerCase();
  const fallbackUrls: string[] = [];
  const seen = new Set<string>();

  for (const value of fields.get('fallback') ?? []) {
    if (fallbackUrls.length >= MAX_IMETA_FALLBACK_URLS) {
      break;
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

export function createNoteEmbedFromUrl(raw: string): NoteEmbed | null {
  const trimmed = trimTrailingPunctuation(raw);
  const hashtreeAttachment = parseHashtreeAttachment(trimmed);
  if (hashtreeAttachment) {
    const filename = hashtreeAttachment.filename;
    const extension = filename.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase() ?? '';

    if (isSafeBlobImageExtension(extension)) {
      return { kind: 'image', url: trimmed, isHashtree: true, filename };
    }

    if (isVideoExtension(extension)) {
      return { kind: 'video', url: trimmed, isHashtree: true, filename };
    }

    if (isAudioExtension(extension)) {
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

  const extension = extensionForUrl(url);
  if (isImageExtension(extension)) {
    return { kind: 'image', url: trimmed };
  }

  if (isVideoExtension(extension)) {
    return { kind: 'video', url: trimmed };
  }

  if (isAudioExtension(extension)) {
    return { kind: 'audio', url: trimmed };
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
  if (!hashtreeAttachment && !safeExternalUrl(url)) {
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

  const inferred = createNoteEmbedFromUrl(url);
  return inferred ? { ...inferred, ...mediaMetadata, ...(label ? { label } : {}) } : null;
}
