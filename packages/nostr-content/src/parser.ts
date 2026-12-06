import { encodeNpub } from './bech32.js';
import {
  HTTP_URL_REGEX,
  NOTE_URL_REGEX,
  createNoteEmbedFromParsedUrl,
  createNoteEmbedFromUrl,
  parseHashtreeAttachment,
  safeExternalUrl,
  trimUrlTrailingPunctuation,
  type NoteEmbed,
} from './embeds.js';
import { CUSTOM_EMOJI_PATTERN, extractCustomEmojiMap } from './emoji.js';
import { findNostrReferenceMatches, type NostrReferencePrefix } from './references.js';

export type NostrContentToken =
  | { type: 'text'; text: string }
  | {
      type: 'mention';
      pubkey: string;
      npub: string;
      bech32: string;
      prefix: NostrReferencePrefix;
      raw: string;
      relays?: string[];
    }
  | {
      type: 'event-ref';
      bech32: string;
      entityType: 'note' | 'nevent' | 'naddr';
      eventId?: string;
      pubkey?: string;
      kind?: number;
      identifier?: string;
      author?: string;
      relays?: string[];
      prefix: NostrReferencePrefix;
      raw: string;
    }
  | {
      type: 'url';
      url: string;
      raw: string;
      embed: NoteEmbed | null;
    }
  | {
      type: 'hashtag';
      tag: string;
      raw: string;
    }
  | {
      type: 'emoji';
      shortcode: string;
      url: string;
      raw: string;
    }
  | {
      type: 'timestamp';
      display: string;
      seconds: number;
      raw: string;
    };

export interface TokenizeNostrContentOptions {
  /** Event tags (used for NIP-30 custom emoji lookup). */
  tags?: readonly string[][];
  /** Also match bare `npub1...`, `nprofile1...`, `note1...`, `nevent1...`, `naddr1...` without `nostr:` or `@`. Default `false`. */
  allowBareReferences?: boolean;
  /** Also match `htree://` and `nhash1.../...` URLs. Default `true`. */
  allowHashtreeAttachments?: boolean;
  /** Resolve `:shortcode:` custom emojis backed by event `emoji` tags. Default `true`. */
  allowCustomEmoji?: boolean;
  /** Parse `#hashtag` tokens. Default `true`. */
  allowHashtags?: boolean;
  /** Require hashtags to contain at least one Unicode letter (skips pure numeric tags like `#123`). Default `false`. */
  requireHashtagLetter?: boolean;
  /** Parse video timestamps like `1:23` and `1:02:03`. Default `false`. */
  allowTimestamps?: boolean;
}

const NOTE_URL_SCAN_RE = new RegExp(NOTE_URL_REGEX.source, 'gi');
const HTTP_URL_SCAN_RE = new RegExp(HTTP_URL_REGEX.source, 'gi');
const EMOJI_SCAN_RE = new RegExp(CUSTOM_EMOJI_PATTERN.source, 'g');
const HASHTAG_RE = /(?:^|[\s(])#([\p{L}\p{N}_]+)(?![\p{L}\p{N}_])/gu;
const UNICODE_LETTER_RE = /\p{L}/u;
const TIMESTAMP_RE = /(?:^|\s)(\d{1,2}:\d{2}(?::\d{2})?)(?=\s|$)/gm;

interface CandidateToken {
  start: number;
  end: number;
  rank: number;
  token: NostrContentToken;
}

function parseTimestampSeconds(value: string): number {
  let total = 0;
  let part = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 58) { // ':'
      total = total * 60 + part;
      part = 0;
    } else {
      part = part * 10 + (code - 48);
    }
  }
  return total * 60 + part;
}

/**
 * Pure, deterministic tokenizer for Nostr note / bio / description content.
 * Handles URLs (including YouTube & Hashtree embeds), NIP-21/NIP-27 & `@npub1...`
 * / `@nprofile1...` mentions, NIP-19 event refs, NIP-30 custom emojis, hashtags,
 * and optional video timestamps with strict overlap precedence.
 */
export function tokenizeNostrContent(
  content: string,
  options: TokenizeNostrContentOptions = {},
): NostrContentToken[] {
  if (!content) {
    return [];
  }

  const allowBareReferences = options.allowBareReferences ?? false;
  const allowHashtreeAttachments = options.allowHashtreeAttachments ?? true;
  const allowCustomEmoji = options.allowCustomEmoji ?? true;
  const allowHashtags = options.allowHashtags ?? true;
  const requireHashtagLetter = options.requireHashtagLetter ?? false;
  const allowTimestamps = options.allowTimestamps ?? false;

  const candidates: CandidateToken[] = [];
  let match: RegExpExecArray | null;

  // Rank 0: URLs (fast char guard skips scanning plain-text notes)
  const mayHaveUrl = content.includes('://')
    || (allowHashtreeAttachments && (content.includes('nhash1') || content.includes('NHASH1')));
  if (mayHaveUrl) {
    const urlRegex = allowHashtreeAttachments ? NOTE_URL_SCAN_RE : HTTP_URL_SCAN_RE;
    urlRegex.lastIndex = 0;
    while ((match = urlRegex.exec(content)) !== null) {
      const { url } = trimUrlTrailingPunctuation(match[0]);
      if (!url) continue;
      let embed: NoteEmbed | null = null;
      if (allowHashtreeAttachments && parseHashtreeAttachment(url)) {
        embed = createNoteEmbedFromUrl(url);
      } else {
        const parsed = safeExternalUrl(url);
        if (!parsed) continue;
        embed = createNoteEmbedFromParsedUrl(url, parsed);
      }
      candidates.push({
        start: match.index,
        end: match.index + url.length,
        rank: 0,
        token: { type: 'url', url, raw: url, embed },
      });
    }
    urlRegex.lastIndex = 0;
  }

  // Rank 1: Nostr references (`nostr:...`, `@npub1...`, `@nprofile1...`, etc.)
  const refs = findNostrReferenceMatches(content, {
    allowBare: allowBareReferences,
    skipUrls: false, // URL overlap already resolved cleanly by rank 0
    includeEventRefs: true,
  });
  for (let i = 0; i < refs.length; i += 1) {
    const ref = refs[i]!;
    const { decoded } = ref;
    if (decoded.type === 'npub') {
      candidates.push({
        start: ref.start,
        end: ref.end,
        rank: 1,
        token: {
          type: 'mention',
          pubkey: decoded.pubkey,
          npub: decoded.bech32,
          bech32: decoded.bech32,
          prefix: ref.prefix,
          raw: ref.raw,
        },
      });
    } else if (decoded.type === 'nprofile') {
      candidates.push({
        start: ref.start,
        end: ref.end,
        rank: 1,
        token: {
          type: 'mention',
          pubkey: decoded.pubkey,
          npub: encodeNpub(decoded.pubkey),
          bech32: decoded.bech32,
          prefix: ref.prefix,
          raw: ref.raw,
          ...(decoded.relays.length > 0 ? { relays: decoded.relays } : {}),
        },
      });
    } else if (decoded.type === 'note') {
      candidates.push({
        start: ref.start,
        end: ref.end,
        rank: 1,
        token: {
          type: 'event-ref',
          bech32: decoded.bech32,
          entityType: 'note',
          eventId: decoded.id,
          prefix: ref.prefix,
          raw: ref.raw,
        },
      });
    } else if (decoded.type === 'nevent') {
      candidates.push({
        start: ref.start,
        end: ref.end,
        rank: 1,
        token: {
          type: 'event-ref',
          bech32: decoded.bech32,
          entityType: 'nevent',
          eventId: decoded.id,
          ...(decoded.author ? { author: decoded.author } : {}),
          ...(decoded.kind !== undefined ? { kind: decoded.kind } : {}),
          ...(decoded.relays.length > 0 ? { relays: decoded.relays } : {}),
          prefix: ref.prefix,
          raw: ref.raw,
        },
      });
    } else if (decoded.type === 'naddr') {
      candidates.push({
        start: ref.start,
        end: ref.end,
        rank: 1,
        token: {
          type: 'event-ref',
          bech32: decoded.bech32,
          entityType: 'naddr',
          pubkey: decoded.pubkey,
          kind: decoded.kind,
          identifier: decoded.identifier,
          ...(decoded.relays.length > 0 ? { relays: decoded.relays } : {}),
          prefix: ref.prefix,
          raw: ref.raw,
        },
      });
    }
  }

  // Rank 2: NIP-30 custom emoji
  if (allowCustomEmoji && options.tags && options.tags.length > 0 && content.includes(':')) {
    const emojiMap = extractCustomEmojiMap(options.tags);
    if (emojiMap.size > 0) {
      EMOJI_SCAN_RE.lastIndex = 0;
      while ((match = EMOJI_SCAN_RE.exec(content)) !== null) {
        const shortcode = match[1]!;
        const url = emojiMap.get(shortcode);
        if (!url) continue;
        candidates.push({
          start: match.index,
          end: match.index + match[0].length,
          rank: 2,
          token: { type: 'emoji', shortcode, url, raw: match[0] },
        });
      }
      EMOJI_SCAN_RE.lastIndex = 0;
    }
  }

  // Rank 3: Hashtags
  if (allowHashtags && content.includes('#')) {
    HASHTAG_RE.lastIndex = 0;
    while ((match = HASHTAG_RE.exec(content)) !== null) {
      const tag = match[1]!;
      if (requireHashtagLetter && !UNICODE_LETTER_RE.test(tag)) {
        continue;
      }
      const hashOffset = match[0].indexOf('#');
      const start = match.index + hashOffset;
      const raw = `#${tag}`;
      candidates.push({
        start,
        end: start + raw.length,
        rank: 3,
        token: { type: 'hashtag', tag, raw },
      });
    }
    HASHTAG_RE.lastIndex = 0;
  }

  // Rank 4: Video timestamps (opt-in)
  if (allowTimestamps && content.includes(':')) {
    TIMESTAMP_RE.lastIndex = 0;
    while ((match = TIMESTAMP_RE.exec(content)) !== null) {
      const display = match[1]!;
      const offset = match[0].indexOf(display);
      const start = match.index + offset;
      candidates.push({
        start,
        end: start + display.length,
        rank: 4,
        token: {
          type: 'timestamp',
          display,
          seconds: parseTimestampSeconds(display),
          raw: display,
        },
      });
    }
    TIMESTAMP_RE.lastIndex = 0;
  }

  if (candidates.length === 0) {
    return [{ type: 'text', text: content }];
  }

  if (candidates.length > 1) {
    candidates.sort((left, right) => left.start - right.start || left.rank - right.rank);
  }

  const tokens: NostrContentToken[] = [];
  let cursor = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    if (candidate.start < cursor) {
      continue;
    }
    if (candidate.start > cursor) {
      tokens.push({ type: 'text', text: content.slice(cursor, candidate.start) });
    }
    tokens.push(candidate.token);
    cursor = candidate.end;
  }

  if (cursor < content.length) {
    tokens.push({ type: 'text', text: content.slice(cursor) });
  }

  return tokens;
}
