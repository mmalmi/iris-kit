import { encodeNpub } from './bech32.js';
import {
  HTTP_URL_REGEX,
  NOTE_URL_REGEX,
  createNoteEmbedFromUrl,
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
  return value.split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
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

  // Rank 0: URLs (including optional htree:// and nhash1.../ attachments)
  const urlRegex = new RegExp(
    allowHashtreeAttachments ? NOTE_URL_REGEX.source : HTTP_URL_REGEX.source,
    'gi',
  );
  let match: RegExpExecArray | null;
  while ((match = urlRegex.exec(content)) !== null) {
    const { url } = trimUrlTrailingPunctuation(match[0]);
    if (!url) continue;
    const embed = createNoteEmbedFromUrl(url);
    if (!embed && !safeExternalUrl(url)) {
      continue;
    }
    candidates.push({
      start: match.index,
      end: match.index + url.length,
      rank: 0,
      token: { type: 'url', url, raw: url, embed },
    });
  }

  // Rank 1: Nostr references (`nostr:...`, `@npub1...`, `@nprofile1...`, etc.)
  for (const ref of findNostrReferenceMatches(content, {
    allowBare: allowBareReferences,
    skipUrls: false, // URL overlap already resolved cleanly by rank 0
    includeEventRefs: true,
  })) {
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
  if (allowCustomEmoji && content.includes(':')) {
    const emojiMap = extractCustomEmojiMap(options.tags);
    if (emojiMap.size > 0) {
      const emojiRegex = new RegExp(CUSTOM_EMOJI_PATTERN.source, 'g');
      while ((match = emojiRegex.exec(content)) !== null) {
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
    }
  }

  // Rank 3: Hashtags
  if (allowHashtags && content.includes('#')) {
    const hashtagRegex = new RegExp(HASHTAG_RE.source, 'gu');
    while ((match = hashtagRegex.exec(content)) !== null) {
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
  }

  // Rank 4: Video timestamps (opt-in)
  if (allowTimestamps && content.includes(':')) {
    const timestampRegex = new RegExp(TIMESTAMP_RE.source, 'gm');
    while ((match = timestampRegex.exec(content)) !== null) {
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
  }

  candidates.sort((left, right) => left.start - right.start || left.rank - right.rank);

  const tokens: NostrContentToken[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === 'text') {
      prev.text += text;
    } else {
      tokens.push({ type: 'text', text });
    }
  };

  let cursor = 0;
  for (const candidate of candidates) {
    if (candidate.start < cursor) {
      continue;
    }
    if (candidate.start > cursor) {
      pushText(content.slice(cursor, candidate.start));
    }
    tokens.push(candidate.token);
    cursor = candidate.end;
  }

  if (cursor < content.length) {
    pushText(content.slice(cursor));
  }

  return tokens;
}
