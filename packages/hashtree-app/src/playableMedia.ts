export const PLAYABLE_MEDIA_EXTENSIONS = [
  '.mp4',
  '.webm',
  '.mkv',
  '.mov',
  '.avi',
  '.m4v',
  '.ogv',
  '.3gp',
  '.mp3',
  '.wav',
  '.flac',
  '.m4a',
  '.aac',
  '.ogg',
  '.oga',
  '.opus',
] as const;

export const AUDIO_MEDIA_EXTENSIONS = [
  '.mp3',
  '.wav',
  '.flac',
  '.m4a',
  '.aac',
  '.ogg',
  '.oga',
  '.opus',
] as const;

export const VIDEO_MEDIA_EXTENSIONS = PLAYABLE_MEDIA_EXTENSIONS.filter(
  (extension) => !(AUDIO_MEDIA_EXTENSIONS as readonly string[]).includes(extension),
) as readonly string[];

export const PREFERRED_PLAYABLE_MEDIA_FILENAMES = [
  'video.mp4',
  'video.webm',
  'video.m4v',
  'video.mov',
  'video.mkv',
  'video.avi',
  'video.ogv',
  'video.3gp',
  'video.mp3',
  'video.m4a',
  'video.aac',
  'video.ogg',
  'video.oga',
  'video.opus',
  'video.wav',
  'video.flac',
] as const;

const PLAYABLE_MEDIA_EXTENSION_SET = new Set<string>(PLAYABLE_MEDIA_EXTENSIONS);
const AUDIO_MEDIA_EXTENSION_SET = new Set<string>(AUDIO_MEDIA_EXTENSIONS);
const VIDEO_MEDIA_EXTENSION_SET = new Set<string>(VIDEO_MEDIA_EXTENSIONS);
const PREFERRED_PLAYABLE_MEDIA_RANK = new Map<string, number>(
  PREFERRED_PLAYABLE_MEDIA_FILENAMES.map((name, index) => [name, index]),
);
const PLAYABLE_MEDIA_EXTENSION_RANK = new Map<string, number>(
  PLAYABLE_MEDIA_EXTENSIONS.map((extension, index) => [
    extension,
    PREFERRED_PLAYABLE_MEDIA_FILENAMES.length + index,
  ]),
);

function normalizeMediaName(name: string): string {
  return name.trim().toLowerCase();
}

export function isPlayableMediaFileName(name: string): boolean {
  const normalized = normalizeMediaName(name);
  if (!normalized || normalized.endsWith('/')) {
    return false;
  }
  if (normalized.startsWith('video.')) {
    return true;
  }

  const lastDot = normalized.lastIndexOf('.');
  if (lastDot === -1) {
    return false;
  }
  return PLAYABLE_MEDIA_EXTENSION_SET.has(normalized.slice(lastDot));
}

export function isAudioMediaFileName(name: string): boolean {
  const normalized = normalizeMediaName(name);
  if (!normalized || normalized.endsWith('/')) {
    return false;
  }
  const lastDot = normalized.lastIndexOf('.');
  if (lastDot === -1) {
    return false;
  }
  return AUDIO_MEDIA_EXTENSION_SET.has(normalized.slice(lastDot));
}

export function isVideoMediaFileName(name: string): boolean {
  const normalized = normalizeMediaName(name);
  if (!normalized || normalized.endsWith('/')) {
    return false;
  }
  const lastDot = normalized.lastIndexOf('.');
  if (lastDot === -1) {
    return false;
  }
  return VIDEO_MEDIA_EXTENSION_SET.has(normalized.slice(lastDot));
}

export function findPlayableMediaEntry<T extends { name: string }>(entries: T[]): T | undefined {
  let best: T | undefined;
  let bestRank = Number.POSITIVE_INFINITY;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const normalized = normalizeMediaName(entry.name);
    if (!normalized || normalized.endsWith('/')) {
      continue;
    }

    let rank = PREFERRED_PLAYABLE_MEDIA_RANK.get(normalized);
    if (rank === undefined) {
      const lastDot = normalized.lastIndexOf('.');
      const extRank = lastDot !== -1 ? PLAYABLE_MEDIA_EXTENSION_RANK.get(normalized.slice(lastDot)) : undefined;
      if (extRank !== undefined) {
        rank = extRank;
      } else if (normalized.startsWith('video.')) {
        rank = Number.POSITIVE_INFINITY;
      } else {
        continue;
      }
    }

    if (
      best === undefined
      || rank < bestRank
      || (rank === bestRank && entry.name.localeCompare(best.name) < 0)
    ) {
      best = entry;
      bestRank = rank;
    }
  }

  return best;
}

function hasLowerAscii4(bytes: Uint8Array, limit: number, a: number, b: number, c: number, d: number): boolean {
  for (let i = 0; i + 3 < limit; i += 1) {
    if (
      (bytes[i]! | 32) === a
      && (bytes[i + 1]! | 32) === b
      && (bytes[i + 2]! | 32) === c
      && (bytes[i + 3]! | 32) === d
    ) {
      return true;
    }
  }
  return false;
}

export function sniffPlayableMediaExtension(bytes: Uint8Array): string | null {
  const len = bytes.length;
  if (!len) return null;

  // ISO BMFF: 'ftyp' at offset 4
  if (
    len >= 12
    && bytes[4] === 0x66
    && bytes[5] === 0x74
    && bytes[6] === 0x79
    && bytes[7] === 0x70
  ) {
    const b0 = bytes[8]! | 32;
    const b1 = bytes[9]!;
    const b2 = bytes[10]! | 32;
    if (b0 === 0x6d && b1 === 0x34 && b2 === 0x61) return '.m4a'; // 'm4a'
    if (b0 === 0x71 && (b1 | 32) === 0x74) return '.mov'; // 'qt'
    return '.mp4';
  }

  // EBML (WebM / Matroska)
  if (len >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return hasLowerAscii4(bytes, Math.min(len, 64), 0x77, 0x65, 0x62, 0x6d) ? '.webm' : '.mkv';
  }

  // 'OggS'
  if (len >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return '.ogg';
  }

  // 'fLaC'
  if (len >= 4 && bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return '.flac';
  }

  // 'RIFF' ... 'WAVE'
  if (
    len >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  ) {
    return '.wav';
  }

  // 'ID3'
  if (len >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return '.mp3';
  }

  if (len >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0) {
    return '.aac';
  }

  if (len >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) {
    return '.mp3';
  }

  return null;
}

export function buildSyntheticPlayableMediaFileName(bytes: Uint8Array): string | null {
  const extension = sniffPlayableMediaExtension(bytes);
  return extension ? `video${extension}` : null;
}
