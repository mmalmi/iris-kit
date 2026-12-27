export {
  addCORPHeader,
  addCrossOriginHeaders,
} from '@hashtree/worker/sw-response-headers';

export interface HardenHtreeResponseOptions {
  /** FetchEvent `request.destination` (e.g. `'image'`, `'document'`). */
  requestDestination?: string | null;
  /** FetchEvent `request.mode` (e.g. `'navigate'`, `'cors'`). */
  requestMode?: string | null;
  /** Force `image/svg+xml` downgrade to `application/octet-stream` + `attachment`. */
  downgradeSvg?: boolean;
}

const ACTIVE_HTREE_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/xml',
  'text/xml',
  'text/xsl',
  'application/xslt+xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'text/x-javascript',
  'application/ecmascript',
  'text/ecmascript',
  'application/x-ecmascript',
  'text/x-ecmascript',
  'text/jscript',
  'text/livescript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/cache-manifest',
]);

const SAFE_HTREE_MIME_TYPES: Record<string, string> = {
  aac: 'audio/aac',
  avif: 'image/avif',
  css: 'text/css',
  flac: 'audio/flac',
  gif: 'image/gif',
  gz: 'application/gzip',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  json: 'application/json',
  m4a: 'audio/mp4',
  m4v: 'video/mp4',
  md: 'text/markdown',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  ogv: 'video/ogg',
  opus: 'audio/opus',
  pdf: 'application/pdf',
  png: 'image/png',
  tar: 'application/x-tar',
  txt: 'text/plain',
  wav: 'audio/wav',
  webm: 'video/webm',
  webp: 'image/webp',
  zip: 'application/zip',
};

function normalizedMimeType(contentType: string | null | undefined): string {
  return (contentType ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
}

export function isActiveHtreeMimeType(contentType: string | null | undefined): boolean {
  const mime = normalizedMimeType(contentType);
  if (!mime) return false;
  return ACTIVE_HTREE_MIME_TYPES.has(mime) || mime.endsWith('+xml') || mime.endsWith('+html');
}

export function guessSafeHtreeMimeType(path: string): string {
  const cleanPath = path.split(/[?#]/, 1)[0] ?? '';
  const lastSlash = cleanPath.lastIndexOf('/');
  const dotIndex = cleanPath.lastIndexOf('.');
  if (dotIndex < 0 || dotIndex < lastSlash) {
    return 'application/octet-stream';
  }
  const ext = cleanPath.slice(dotIndex + 1).toLowerCase();
  return SAFE_HTREE_MIME_TYPES[ext] ?? 'application/octet-stream';
}

export function sanitizeContentDisposition(value: string): string {
  const match = /^attachment;\s*filename="([\s\S]*)"$/i.exec(value.trim());
  if (!match) return value;
  const safeName = match[1]!
    .replace(/[\u0000-\u001f\u007f"\\/;]/g, '_')
    .replace(/^\.+$/, 'file')
    || 'file';
  return `attachment; filename="${safeName}"`;
}

function shouldKeepInlineImageSvg(options?: HardenHtreeResponseOptions): boolean {
  if (!options) return true;
  if (options.downgradeSvg) return false;
  if (options.requestMode === 'navigate') return false;
  if (options.requestDestination !== undefined && options.requestDestination !== 'image') {
    return false;
  }
  return true;
}

export function hardenHtreeResponseHeaders(
  headers: Headers,
  options?: HardenHtreeResponseOptions,
): void {
  headers.delete('Access-Control-Allow-Origin');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  headers.set('X-Content-Type-Options', 'nosniff');

  const disposition = headers.get('Content-Disposition');
  if (disposition) {
    headers.set('Content-Disposition', sanitizeContentDisposition(disposition));
  }

  const mime = normalizedMimeType(headers.get('Content-Type'));
  if (isActiveHtreeMimeType(mime)) {
    if (mime === 'image/svg+xml' && shouldKeepInlineImageSvg(options)) {
      headers.set('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
      return;
    }

    headers.set('Content-Type', 'application/octet-stream');
    headers.set('Content-Security-Policy', "sandbox; default-src 'none'");
    const currentDisposition = headers.get('Content-Disposition');
    if (!currentDisposition || !/^attachment(?:\s*;|$)/i.test(currentDisposition.trim())) {
      headers.set('Content-Disposition', 'attachment');
    }
    return;
  }

  headers.set('Content-Security-Policy', "script-src 'none'; frame-ancestors 'self'");
}

export function addHtreeSecurityHeaders(
  response: Response,
  options?: HardenHtreeResponseOptions,
): Response {
  if (response.type === 'opaque' || response.type === 'opaqueredirect') {
    return response;
  }
  const headers = new Headers(response.headers);
  hardenHtreeResponseHeaders(headers, options);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
