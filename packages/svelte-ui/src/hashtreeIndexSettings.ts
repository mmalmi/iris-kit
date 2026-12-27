export type HashtreeIndexRefKind = 'mutable' | 'immutable';

export type ParsedHashtreeIndexRef =
  | { kind: 'mutable'; raw: string; npub: string; path: string }
  | { kind: 'immutable'; raw: string; nhash: string; path: string };

export type HashtreeIndexStatus = 'available' | 'cached' | 'resolving' | 'unavailable';

export type HashtreeIndexSource = 'relay' | 'fips' | 'cache' | 'bundled' | 'pinned' | 'none';

export interface HashtreeIndexStat {
  label: string;
  value: string;
}

export interface HashtreeIndexEntry {
  id: string;
  label: string;
  description?: string;
  refs: readonly string[];
  defaultRefs?: readonly string[];
  multiRef?: boolean;
  status: HashtreeIndexStatus;
  source?: HashtreeIndexSource;
  rootNhash?: string | null;
  updatedAt?: number | null;
  lastCheckedAt?: number | null;
  error?: string | null;
  summaryStat?: string | null;
  stats?: readonly HashtreeIndexStat[];
}

export const DEFAULT_HASHTREE_EXPLORER_BASE_URL = 'https://drive.iris.to';

const NPUB_PATTERN = /^npub1[ac-hj-np-z02-9]{58}$/;
const NHASH_PATTERN = /^nhash1[ac-hj-np-z02-9]{50,256}$/;

function cleanSubpath(rawPath: string): string | null {
  const segments = rawPath
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return '';
  }
  for (const segment of segments) {
    if (segment === '.' || segment === '..' || /[\s\u0000-\u001f\u007f?#]/.test(segment)) {
      return null;
    }
  }
  return segments.join('/');
}

/**
 * Parse a mutable (`npub1.../tree`) or immutable (`nhash1...` / `htree://nhash1.../path`)
 * Hashtree index reference without requiring crypto or Nostr library dependencies.
 */
export function parseHashtreeIndexRef(input: unknown): ParsedHashtreeIndexRef | null {
  if (typeof input !== 'string') {
    return null;
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 512) {
    return null;
  }
  const withoutScheme = /^htree:\/\//i.test(trimmed) ? trimmed.slice('htree://'.length) : trimmed;
  if (!withoutScheme) {
    return null;
  }
  const slashIndex = withoutScheme.indexOf('/');
  const head = (slashIndex >= 0 ? withoutScheme.slice(0, slashIndex) : withoutScheme).toLowerCase();
  const tail = slashIndex >= 0 ? withoutScheme.slice(slashIndex + 1) : '';

  if (NPUB_PATTERN.test(head)) {
    const path = cleanSubpath(tail);
    if (!path) {
      return null;
    }
    return {
      kind: 'mutable',
      raw: `${head}/${path}`,
      npub: head,
      path,
    };
  }

  if (NHASH_PATTERN.test(head)) {
    const path = cleanSubpath(tail);
    if (path === null) {
      return null;
    }
    return {
      kind: 'immutable',
      raw: path ? `htree://${head}/${path}` : head,
      nhash: head,
      path,
    };
  }

  return null;
}

/** Normalize a single Hashtree index reference or return `null` when invalid. */
export function normalizeHashtreeIndexRef(input: unknown): string | null {
  return parseHashtreeIndexRef(input)?.raw ?? null;
}

/** Deduplicate and normalize an array of Hashtree index references. */
export function normalizeHashtreeIndexRefList(
  refs: unknown,
  fallback: readonly string[] = [],
): string[] {
  if (!Array.isArray(refs)) {
    return normalizeHashtreeIndexRefList([...fallback]);
  }
  const normalized = new Set<string>();
  for (const item of refs) {
    const value = normalizeHashtreeIndexRef(item);
    if (value) {
      normalized.add(value);
    }
  }
  if (normalized.size === 0 && fallback.length > 0) {
    for (const item of fallback) {
      const value = normalizeHashtreeIndexRef(item);
      if (value) {
        normalized.add(value);
      }
    }
  }
  return [...normalized];
}

/**
 * Extract and normalize an indexer `npub1...` from a bare npub, `nostr:npub1...`,
 * `htree://npub1...(/tree)`, `npub1.../tree`, or Iris Drive URL (`https://drive.iris.to/#/npub1...`).
 */
export function normalizeHashtreeIndexerNpub(input: unknown): string | null {
  if (typeof input !== 'string') {
    return null;
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 512) {
    return null;
  }
  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    const hashIndex = candidate.indexOf('#/');
    if (hashIndex < 0) {
      return null;
    }
    candidate = candidate.slice(hashIndex + 2);
  } else if (/^htree:\/\//i.test(candidate)) {
    candidate = candidate.slice('htree://'.length);
  } else if (/^nostr:/i.test(candidate)) {
    candidate = candidate.slice('nostr:'.length);
  }
  candidate = candidate.replace(/^\/+/, '');
  if (!candidate) {
    return null;
  }
  const slashIndex = candidate.indexOf('/');
  const head = (slashIndex >= 0 ? candidate.slice(0, slashIndex) : candidate).toLowerCase();
  const tail = slashIndex >= 0 ? candidate.slice(slashIndex + 1) : '';
  if (!NPUB_PATTERN.test(head)) {
    return null;
  }
  if (tail && cleanSubpath(tail) === null) {
    return null;
  }
  return head;
}

/** Deduplicate and normalize a list of indexer `npub1...` strings. */
export function normalizeHashtreeIndexerList(
  npubs: unknown,
  fallback: readonly string[] = [],
): string[] {
  if (!Array.isArray(npubs)) {
    return normalizeHashtreeIndexerList([...fallback]);
  }
  const normalized = new Set<string>();
  for (const item of npubs) {
    const value = normalizeHashtreeIndexerNpub(item);
    if (value) {
      normalized.add(value);
    }
  }
  if (normalized.size === 0 && fallback.length > 0) {
    for (const item of fallback) {
      const value = normalizeHashtreeIndexerNpub(item);
      if (value) {
        normalized.add(value);
      }
    }
  }
  return [...normalized];
}

export function areHashtreeIndexersDefault(
  indexers: readonly string[],
  defaultIndexers?: readonly string[],
): boolean {
  if (!defaultIndexers) {
    return true;
  }
  const current = normalizeHashtreeIndexerList([...indexers]);
  const defaults = normalizeHashtreeIndexerList([...defaultIndexers]);
  return current.length === defaults.length && current.every((npub, index) => npub === defaults[index]);
}

/** Shorten an indexer `npub1...` for compact UI display. */
export function formatHashtreeIndexerShort(npub: string): string {
  const normalized = normalizeHashtreeIndexerNpub(npub);
  const value = normalized ?? npub.trim();
  return value.length <= 24 ? value : `${value.slice(0, 12)}…${value.slice(-6)}`;
}

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

function normalizeExplorerBaseUrl(baseUrl: string): string | null {
  if (typeof baseUrl !== 'string' || CONTROL_CHAR_PATTERN.test(baseUrl)) {
    return null;
  }
  const trimmed = baseUrl.trim();
  if (!trimmed) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    || !parsed.hostname
    || parsed.username
    || parsed.password
  ) {
    return null;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

/** Build a direct Iris Drive explorer URL (`https://drive.iris.to/#/...`) for an index ref, nhash, or npub. */
export function hashtreeIndexExplorerUrl(
  refOrNhashOrNpub: string | null | undefined,
  baseUrl = DEFAULT_HASHTREE_EXPLORER_BASE_URL,
): string | null {
  if (!refOrNhashOrNpub) {
    return null;
  }
  const trimmedBase = normalizeExplorerBaseUrl(baseUrl);
  if (!trimmedBase) {
    return null;
  }
  const parsed = parseHashtreeIndexRef(refOrNhashOrNpub);
  if (parsed) {
    if (parsed.kind === 'mutable') {
      return `${trimmedBase}/#/${parsed.npub}/${parsed.path}`;
    }
    return parsed.path
      ? `${trimmedBase}/#/${parsed.nhash}/${parsed.path}`
      : `${trimmedBase}/#/${parsed.nhash}`;
  }
  const trimmed = refOrNhashOrNpub.trim();
  const bare = trimmed.replace(/^(?:htree:\/\/|nostr:)/i, '').toLowerCase();
  if (NPUB_PATTERN.test(bare)) {
    return `${trimmedBase}/#/${bare}`;
  }
  return null;
}

/** Shorten a Hashtree index ref for compact UI display while preserving its tree name. */
export function formatHashtreeIndexRefShort(ref: string): string {
  const parsed = parseHashtreeIndexRef(ref);
  if (!parsed) {
    return ref.length <= 36 ? ref : `${ref.slice(0, 18)}…${ref.slice(-12)}`;
  }
  if (parsed.kind === 'mutable') {
    return `${parsed.npub.slice(0, 12)}…${parsed.npub.slice(-6)}/${parsed.path}`;
  }
  const shortHash = `${parsed.nhash.slice(0, 14)}…${parsed.nhash.slice(-8)}`;
  return parsed.path ? `${shortHash}/${parsed.path}` : shortHash;
}

export function formatHashtreeIndexCompactNumber(count: number): string {
  if (!Number.isFinite(count) || count < 0) {
    return '0';
  }
  const whole = Math.floor(count);
  if (whole < 1_000) {
    return String(whole);
  }
  if (whole < 1_000_000) {
    const k = whole / 1_000;
    return `${k >= 100 ? Math.round(k) : Number(k.toFixed(1))}K`;
  }
  if (whole < 1_000_000_000) {
    const m = whole / 1_000_000;
    return `${m >= 100 ? Math.round(m) : Number(m.toFixed(1))}M`;
  }
  const b = whole / 1_000_000_000;
  return `${b >= 100 ? Math.round(b) : Number(b.toFixed(1))}B`;
}

export function formatHashtreeIndexCount(
  count: number | null | undefined,
  singular: string,
  plural = `${singular}s`,
): string | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
    return null;
  }
  const whole = Math.floor(count);
  const label = whole === 1 ? singular : plural;
  return `${formatHashtreeIndexCompactNumber(whole)} ${label}`;
}

/** Format a Unix-seconds timestamp as a compact relative age string. */
export function formatHashtreeIndexAge(
  unixSeconds: number | null | undefined,
  nowMs = Date.now(),
): string {
  if (typeof unixSeconds !== 'number' || !Number.isFinite(unixSeconds) || unixSeconds <= 0) {
    return 'Unknown';
  }
  const diffSeconds = Math.max(0, Math.floor(nowMs / 1_000 - unixSeconds));
  if (diffSeconds < 60) {
    return 'Just now';
  }
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function hashtreeIndexStatusLabel(status: HashtreeIndexStatus): string {
  switch (status) {
    case 'available':
      return 'Available';
    case 'cached':
      return 'Cached';
    case 'resolving':
      return 'Resolving';
    case 'unavailable':
    default:
      return 'Unavailable';
  }
}

export function hashtreeIndexSourceLabel(source: HashtreeIndexSource | undefined): string {
  switch (source) {
    case 'relay':
      return 'Root via relay';
    case 'fips':
      return 'Root via FIPS peer';
    case 'cache':
      return 'Cached root';
    case 'bundled':
      return 'Bundled root';
    case 'pinned':
      return 'Pinned root';
    case 'none':
    default:
      return '';
  }
}

export function areHashtreeIndexRefsDefault(
  refs: readonly string[],
  defaultRefs?: readonly string[],
): boolean {
  if (!defaultRefs) {
    return true;
  }
  const current = normalizeHashtreeIndexRefList([...refs]);
  const defaults = normalizeHashtreeIndexRefList([...defaultRefs]);
  return current.length === defaults.length && current.every((ref, index) => ref === defaults[index]);
}
