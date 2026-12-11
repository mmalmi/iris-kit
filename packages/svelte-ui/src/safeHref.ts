const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'lightning:']);

/**
 * Allows safe relative navigation hrefs and explicit http(s)/mailto/lightning URLs,
 * rejecting control characters and scriptable schemes such as javascript:, vbscript:, or data:.
 */
export function sanitizeSafeHref(value: string | null | undefined): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (!trimmed || CONTROL_CHAR_REGEX.test(trimmed)) return '';

  if (
    trimmed.startsWith('#')
    || trimmed.startsWith('?')
    || trimmed.startsWith('./')
    || trimmed.startsWith('../')
    || (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\'))
  ) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return '';
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && (!parsed.hostname || parsed.username || parsed.password)) {
      return '';
    }
    return trimmed;
  } catch {
    return '';
  }
}
