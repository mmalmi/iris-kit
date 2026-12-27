import { safeExternalUrl } from './embeds.js';

export const LONGFORM_KIND = 30_023;
export const LONGFORM_DRAFT_KIND = 30_024;

export interface LongformEventLike {
  kind: number;
  tags: readonly (readonly string[])[];
}

export interface LongformMetadata {
  title: string;
  summary: string | null;
  image: string | null;
  publishedAt: number | null;
}

function getFirstTagValue(tags: readonly (readonly string[])[], name: string): string | null {
  for (const tag of tags) {
    if (tag[0] === name && typeof tag[1] === 'string') {
      return tag[1];
    }
  }
  return null;
}

export function isLongformEvent(event: Pick<LongformEventLike, 'kind'> | null | undefined): boolean {
  return event?.kind === LONGFORM_KIND || event?.kind === LONGFORM_DRAFT_KIND;
}

export function getLongformMetadata(event: LongformEventLike | null | undefined): LongformMetadata | null {
  if (!event || !isLongformEvent(event)) {
    return null;
  }

  const title = getFirstTagValue(event.tags, 'title')?.trim() || 'Longform post';
  const summary = getFirstTagValue(event.tags, 'summary')?.trim() || null;
  const rawImage = getFirstTagValue(event.tags, 'image');
  const image = rawImage ? (safeExternalUrl(rawImage)?.href ?? null) : null;
  const rawPublishedAt = getFirstTagValue(event.tags, 'published_at')?.trim() ?? '';
  let publishedAt: number | null = null;
  if (/^\d+$/.test(rawPublishedAt)) {
    const parsed = Number(rawPublishedAt);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      publishedAt = parsed;
    }
  }

  return {
    title,
    summary,
    image,
    publishedAt,
  };
}
