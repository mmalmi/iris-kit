import { safeExternalUrl } from './embeds.js';

export const CUSTOM_EMOJI_SHORTCODE_RE = /^[a-zA-Z0-9_-]{1,50}$/;
export const CUSTOM_EMOJI_PATTERN = /:([a-zA-Z0-9_-]{1,50}):/g;

export type ReactionDisplay =
  | { kind: 'default-like' }
  | { kind: 'custom-emoji'; shortcode: string; url: string }
  | { kind: 'text'; text: string };

export function extractCustomEmojiTags(tags: readonly string[][] = []): string[][] {
  const result: string[][] = [];
  const names = new Set<string>();
  if (!Array.isArray(tags)) {
    return result;
  }
  for (const tag of tags) {
    if (!Array.isArray(tag)) continue;
    const [kind, name, src, set] = tag;
    if (
      kind !== 'emoji'
      || typeof name !== 'string'
      || !CUSTOM_EMOJI_SHORTCODE_RE.test(name)
      || names.has(name)
      || typeof src !== 'string'
    ) {
      continue;
    }
    const url = safeExternalUrl(src.trim());
    if (!url) {
      continue;
    }
    names.add(name);
    result.push(
      typeof set === 'string' && /^30030:[a-f0-9]{64}:/.test(set)
        ? ['emoji', name, url.href, set]
        : ['emoji', name, url.href],
    );
  }
  return result;
}

export function extractCustomEmojiMap(tags?: readonly string[][]): Map<string, string> {
  const map = new Map<string, string>();
  for (const tag of extractCustomEmojiTags(tags)) {
    map.set(tag[1]!, tag[2]!);
  }
  return map;
}

export function extractReactionEmoji(
  content: string,
  tags?: readonly string[][],
): { shortcode: string; url: string } | null {
  const shortcode = /^:([a-zA-Z0-9_-]{1,50}):$/.exec(content.trim())?.[1];
  if (!shortcode) {
    return null;
  }
  const url = extractCustomEmojiMap(tags).get(shortcode);
  return url ? { shortcode, url } : null;
}

export function usedCustomEmojiTags(
  content: string,
  tags: readonly string[][],
): string[][] {
  const names = new Set(Array.from(content.matchAll(CUSTOM_EMOJI_PATTERN), (match) => match[1]));
  return names.size ? extractCustomEmojiTags(tags).filter((tag) => names.has(tag[1]!)) : [];
}

/**
 * Resolve a kind 7 reaction's display representation:
 * - empty or `"+"` -> default heart like
 * - `:shortcode:` backed by a NIP-30 `["emoji", shortcode, url]` tag -> custom emoji image
 * - any other emoji or short reaction string -> literal text
 */
export function extractReactionDisplay(
  content: string,
  tags?: readonly string[][],
): ReactionDisplay {
  const trimmed = typeof content === 'string' ? content.trim() : '';
  if (!trimmed || trimmed === '+') {
    return { kind: 'default-like' };
  }
  const emoji = extractReactionEmoji(trimmed, tags);
  if (emoji) {
    return { kind: 'custom-emoji', shortcode: emoji.shortcode, url: emoji.url };
  }
  return { kind: 'text', text: trimmed };
}
