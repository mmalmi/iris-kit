import { decodeNip19Public, encodeNpub, isHex64, type DecodedNip19Public } from './bech32.js';
import { NOTE_URL_REGEX } from './embeds.js';

export type NostrReferencePrefix = 'nostr:' | 'nostr:@' | '@' | '';

export interface NostrReferenceMatch {
  start: number;
  end: number;
  raw: string;
  prefix: NostrReferencePrefix;
  bech32: string;
  decoded: DecodedNip19Public;
  kind: 'mention' | 'event-ref';
}

export interface FindNostrReferenceOptions {
  /** Also match bare `npub1...` / `nprofile1...` / `note1...` / `nevent1...` / `naddr1...` without `nostr:` or `@`. */
  allowBare?: boolean;
  /** Skip references embedded inside `http://`, `https://`, `htree://`, or `nhash1.../` URLs. Default `true`. */
  skipUrls?: boolean;
  /** Include `note`, `nevent`, and `naddr` event references in addition to `npub`/`nprofile` mentions. Default `true`. */
  includeEventRefs?: boolean;
}

export interface DirectProfileReference {
  pubkey: string;
  npub: string;
  relays?: string[];
}

const NOSTR_SCHEME_OR_AT_PREFIX_RE =
  /^(?:(?:web\+)?nostr:(?:@)?|@(?=(?:npub|nprofile|note|nevent|naddr)1))/i;

const NOSTR_ENTITY_BODY =
  '(?:npub1[023456789acdefghjklmnpqrstuvwxyz]{58}|note1[023456789acdefghjklmnpqrstuvwxyz]{58}|(?:nprofile|nevent|naddr)1[023456789acdefghjklmnpqrstuvwxyz]{8,})';
const NOSTR_MENTION_BODY =
  '(?:npub1[023456789acdefghjklmnpqrstuvwxyz]{58}|nprofile1[023456789acdefghjklmnpqrstuvwxyz]{8,})';

const PREFIXED_REFERENCE_RE = new RegExp(`(nostr:@?|@)(${NOSTR_ENTITY_BODY})(?![a-z0-9])`, 'gi');
const ANY_REFERENCE_RE = new RegExp(`(nostr:@?|@)?(${NOSTR_ENTITY_BODY})(?![a-z0-9])`, 'gi');
const PREFIXED_MENTION_RE = new RegExp(`(nostr:@?|@)(${NOSTR_MENTION_BODY})(?![a-z0-9])`, 'gi');
const ANY_MENTION_RE = new RegExp(`(nostr:@?|@)?(${NOSTR_MENTION_BODY})(?![a-z0-9])`, 'gi');
const URL_RANGE_RE = new RegExp(NOTE_URL_REGEX.source, 'gi');

const LOOSE_PREFIXED_PROFILE_MENTION_RE =
  /(?:(?<![a-z0-9_])nostr:@?|(?<![a-z0-9._+/-])@)(?:npub|nprofile)1[a-z0-9]{20,}(?![a-z0-9])/gi;
const LOOSE_ANY_PROFILE_MENTION_RE =
  /(?:(?<![a-z0-9_])nostr:@?|(?<![a-z0-9._+/-])@|(?<![a-z0-9_@:/.-]))(?:npub|nprofile)1[a-z0-9]{20,}(?![a-z0-9])/gi;

const LOOSE_PREFIXED_STRIP_RE =
  /(?:nostr:@?|@)(?:npub|nprofile|note|nevent|naddr)1[a-z0-9]{20,}/gi;
const LOOSE_ANY_STRIP_RE =
  /(?:nostr:@?|@)?(?:npub|nprofile|note|nevent|naddr)1[a-z0-9]{20,}/gi;
const LOOSE_EXTENDED_STRIP_RE =
  /(?:nostr:@?|@)?(?:npub|nsec|note|nprofile|nevent|naddr|nhash)1[a-z0-9]{10,}/gi;
const LEGACY_TAG_REF_RE = /#\[\d+\]/g;

// ASCII left-boundary lookup tables (faster than single-char RegExp.test)
const INVALID_BEFORE_NOSTR = new Uint8Array(128);
const INVALID_BEFORE_AT = new Uint8Array(128);
const INVALID_BEFORE_BARE = new Uint8Array(128);
for (let c = 0; c < 128; c += 1) {
  const isAlnum = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  if (isAlnum || c === 95) INVALID_BEFORE_NOSTR[c] = 1; // [a-z0-9_]
  if (isAlnum || c === 46 || c === 95 || c === 43 || c === 45) INVALID_BEFORE_AT[c] = 1; // [a-z0-9._+-]
  if (isAlnum || c === 95 || c === 64 || c === 58 || c === 47 || c === 46 || c === 45) {
    INVALID_BEFORE_BARE[c] = 1; // [a-z0-9_@:/.-]
  }
}

/**
 * Strip leading `nostr:`, `web+nostr:`, `nostr:@`, or `@` (when directly
 * preceding a public NIP-19 entity prefix such as `@npub1...` or `@nprofile1...`).
 * Plain handles like `@alice` are returned unchanged.
 */
export function stripNostrReferencePrefix(value: string): string {
  return value.trim().replace(NOSTR_SCHEME_OR_AT_PREFIX_RE, '');
}

/**
 * Decode a single public NIP-19 input (`npub1`, `nprofile1`, `note1`, `nevent1`, `naddr1`)
 * with optional `nostr:`, `web+nostr:`, or `@` prefix.
 */
export function parseNostrEntityInput(value: string): DecodedNip19Public | null {
  const cleaned = stripNostrReferencePrefix(value);
  if (!cleaned) {
    return null;
  }
  return decodeNip19Public(cleaned);
}

/**
 * Decode a direct profile input: 64-hex pubkey, `npub1...`, `nprofile1...`,
 * `nostr:npub1...`, `nostr:nprofile1...`, `@npub1...`, or `@nprofile1...`.
 */
export function parseNostrProfileInput(value: string): DirectProfileReference | null {
  const cleaned = stripNostrReferencePrefix(value);
  if (!cleaned) {
    return null;
  }
  if (isHex64(cleaned)) {
    const pubkey = cleaned.toLowerCase();
    return { pubkey, npub: encodeNpub(pubkey) };
  }
  const decoded = decodeNip19Public(cleaned);
  if (!decoded) {
    return null;
  }
  if (decoded.type === 'npub') {
    return { pubkey: decoded.pubkey, npub: decoded.bech32 };
  }
  if (decoded.type === 'nprofile') {
    return {
      pubkey: decoded.pubkey,
      npub: encodeNpub(decoded.pubkey),
      ...(decoded.relays.length > 0 ? { relays: decoded.relays } : {}),
    };
  }
  return null;
}

function collectUrlRanges(text: string): Array<[number, number]> {
  if (!text.includes('://') && !text.includes('nhash1') && !text.includes('NHASH1')) {
    return [];
  }
  const ranges: Array<[number, number]> = [];
  URL_RANGE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_RANGE_RE.exec(text)) !== null) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  URL_RANGE_RE.lastIndex = 0;
  return ranges;
}

function overlapsRange(ranges: readonly [number, number][], start: number, end: number): boolean {
  for (let i = 0; i < ranges.length; i += 1) {
    const [rStart, rEnd] = ranges[i]!;
    if (rStart >= end) break;
    if (start < rEnd && end > rStart) {
      return true;
    }
  }
  return false;
}

function normalizePrefix(rawPrefix: string | undefined): NostrReferencePrefix {
  if (!rawPrefix) return '';
  if (rawPrefix.length === 1) return '@';
  return rawPrefix.length === 6 ? 'nostr:' : 'nostr:@';
}

function hasValidLeftBoundary(
  text: string,
  index: number,
  prefix: NostrReferencePrefix,
): boolean {
  if (index <= 0) {
    return true;
  }
  const code = text.charCodeAt(index - 1);
  if (code >= 128) {
    return true;
  }
  if (prefix === 'nostr:' || prefix === 'nostr:@') {
    return INVALID_BEFORE_NOSTR[code] === 0;
  }
  if (prefix === '@') {
    return INVALID_BEFORE_AT[code] === 0;
  }
  return INVALID_BEFORE_BARE[code] === 0;
}

/**
 * Find all valid, checksum-verified NIP-19 references in free text.
 * Recognizes `nostr:npub1...`, `@npub1...`, `nostr:nprofile1...`, `@nprofile1...`,
 * and `note1`/`nevent1`/`naddr1` references while respecting email/word boundaries
 * and skipping tokens embedded inside URLs.
 */
export function findNostrReferenceMatches(
  text: string,
  options: FindNostrReferenceOptions = {},
): NostrReferenceMatch[] {
  if (!text || text.indexOf('1') < 0) {
    return [];
  }
  const allowBare = options.allowBare ?? false;
  const skipUrls = options.skipUrls ?? true;
  const includeEventRefs = options.includeEventRefs ?? true;

  if (!allowBare && !text.includes('@') && !text.includes(':')) {
    return [];
  }

  const regex = includeEventRefs
    ? (allowBare ? ANY_REFERENCE_RE : PREFIXED_REFERENCE_RE)
    : (allowBare ? ANY_MENTION_RE : PREFIXED_MENTION_RE);

  let urlRanges: Array<[number, number]> | null = null;
  const matches: NostrReferenceMatch[] = [];

  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;
    const prefix = normalizePrefix(match[1]);

    if (!hasValidLeftBoundary(text, start, prefix)) {
      continue;
    }
    if (skipUrls) {
      if (urlRanges === null) {
        urlRanges = collectUrlRanges(text);
      }
      if (urlRanges.length > 0 && overlapsRange(urlRanges, start, end)) {
        continue;
      }
    }

    const decoded = decodeNip19Public(match[2]!);
    if (!decoded) {
      continue;
    }
    const isMention = decoded.type === 'npub' || decoded.type === 'nprofile';
    if (!isMention && !includeEventRefs) {
      continue;
    }

    matches.push({
      start,
      end,
      raw,
      prefix,
      bech32: decoded.bech32,
      decoded,
      kind: isMention ? 'mention' : 'event-ref',
    });
  }
  regex.lastIndex = 0;

  return matches;
}

/**
 * Extract deduplicated lowercase 64-hex pubkeys from inline `npub` / `nprofile` mentions.
 */
export function extractMentionedPubkeys(
  content: string,
  options: { allowBare?: boolean; skipUrls?: boolean } = {},
): string[] {
  const matches = findNostrReferenceMatches(content, {
    allowBare: options.allowBare ?? false,
    skipUrls: options.skipUrls ?? true,
    includeEventRefs: false,
  });
  if (matches.length === 0) {
    return [];
  }
  if (matches.length === 1) {
    const first = matches[0]!.decoded;
    return first.type === 'npub' || first.type === 'nprofile' ? [first.pubkey] : [];
  }

  const pubkeys: string[] = [];
  const seen = new Set<string>();
  for (const match of matches) {
    if (match.decoded.type === 'npub' || match.decoded.type === 'nprofile') {
      const pubkey = match.decoded.pubkey;
      if (!seen.has(pubkey)) {
        seen.add(pubkey);
        pubkeys.push(pubkey);
      }
    }
  }
  return pubkeys;
}

/**
 * Build NIP-27 `p` mention tags and NIP-18 `q` quote tags from inline `nostr:` and `@`
 * references in authored content, preserving existing tags without duplicates.
 */
export function buildContentReferenceTags(
  content: string,
  existingTags: readonly string[][] = [],
  options: { allowBare?: boolean } = {},
): string[][] {
  const tags = existingTags.map((tag) => [...tag]);
  const seen = new Set<string>();
  for (const tag of tags) {
    if (tag.length >= 2) {
      seen.add(`${tag[0]}\0${tag[1]}`);
    }
  }
  const append = (tag: string[]) => {
    const key = `${tag[0]}\0${tag[1]}`;
    if (!seen.has(key)) {
      seen.add(key);
      tags.push(tag);
    }
  };

  for (const match of findNostrReferenceMatches(content, {
    allowBare: options.allowBare ?? false,
    skipUrls: true,
    includeEventRefs: true,
  })) {
    const { decoded } = match;
    if (decoded.type === 'npub' || decoded.type === 'nprofile') {
      append(['p', decoded.pubkey]);
    } else if (decoded.type === 'note') {
      append(['q', decoded.id]);
    } else if (decoded.type === 'nevent') {
      const relay = decoded.relays[0] ?? '';
      append(decoded.author ? ['q', decoded.id, relay, decoded.author] : ['q', decoded.id, relay]);
      if (decoded.author) {
        append(['p', decoded.author]);
      }
    } else if (decoded.type === 'naddr') {
      append([
        'q',
        `${decoded.kind}:${decoded.pubkey}:${decoded.identifier}`,
        decoded.relays[0] ?? '',
      ]);
      append(['p', decoded.pubkey]);
    }
  }

  return tags;
}

/**
 * Strip inline Nostr bech32 references (`nostr:...`, `@npub1...`, and optionally bare entities
 * and legacy `#[0]` tag indices) for search indexing, snippet previews, or quality scoring.
 */
export function stripNostrReferences(
  content: string,
  options: {
    replacement?: string;
    includeBare?: boolean;
    includeLegacyTagRefs?: boolean;
    includeNsecAndNhash?: boolean;
  } = {},
): string {
  const replacement = options.replacement ?? ' ';
  const includeBare = options.includeBare ?? true;
  const pattern = options.includeNsecAndNhash
    ? LOOSE_EXTENDED_STRIP_RE
    : includeBare
      ? LOOSE_ANY_STRIP_RE
      : LOOSE_PREFIXED_STRIP_RE;

  let out = content.replace(pattern, replacement);
  if (options.includeLegacyTagRefs) {
    out = out.replace(LEGACY_TAG_REF_RE, replacement);
  }
  return out;
}

/**
 * Count syntactic inline profile mentions (`nostr:npub1...`, `@npub1...`,
 * `nostr:nprofile1...`, `@nprofile1...`) for spam/quality heuristics.
 */
export function countNostrProfileMentions(
  content: string,
  options: { includeBare?: boolean } = {},
): number {
  if (!content || content.indexOf('1') < 0) {
    return 0;
  }
  const regex = options.includeBare
    ? LOOSE_ANY_PROFILE_MENTION_RE
    : LOOSE_PREFIXED_PROFILE_MENTION_RE;
  return content.match(regex)?.length ?? 0;
}

/**
 * Shorten a long bech32 string for compact display (e.g. `note1abcde…xyz123`).
 */
export function shortenNostrBech32(value: string, head = 10, tail = 6): string {
  if (value.length <= head + tail + 1) {
    return value;
  }
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}
