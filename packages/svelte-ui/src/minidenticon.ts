import { minidenticon } from 'minidenticons';

const MAX_IDENTICON_CACHE = 256;
const identiconUriCache = new Map<string, string>();

export function getMinidenticonUri(
  seed: string | null | undefined,
  saturation = 50,
  lightness = 50,
): string {
  const normalizedSeed = (typeof seed === 'string' ? seed.trim() : '') || 'iris';
  const key = `${normalizedSeed}\0${saturation}\0${lightness}`;
  const cached = identiconUriCache.get(key);
  if (cached !== undefined) {
    identiconUriCache.delete(key);
    identiconUriCache.set(key, cached);
    return cached;
  }
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(minidenticon(normalizedSeed, saturation, lightness))}`;
  if (identiconUriCache.size >= MAX_IDENTICON_CACHE) {
    const oldest = identiconUriCache.keys().next().value;
    if (oldest !== undefined) identiconUriCache.delete(oldest);
  }
  identiconUriCache.set(key, uri);
  return uri;
}
