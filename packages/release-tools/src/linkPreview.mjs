export const NOSTR_API_ORIGIN = 'https://api.iris.to';
export const IMGPROXY_ORIGIN = 'https://imgproxy.iris.to';

const IMGPROXY_KEY_HEX = 'f66233cb160ea07078ff28099bfa3e3e654bc10aa4a745e12176c433d79b8996';
const IMGPROXY_SALT_HEX = '5e608e60945dcd2a787e8465d76ba34149894765061d39287609fb9d776caa0c';

const HEX_64_RE = /^[0-9a-f]{64}$/;
const SIG_128_RE = /^[0-9a-f]{128}$/;
const IMAGE_URL_RE = /https:\/\/[^\s"'<>()]+?\.(?:jpg|jpeg|png|gif|webp)(?:\?[^\s"'<>()]*)?/gi;
const INLINE_MEDIA_URL_RE =
  /https?:\/\/[^\s"'<>()]+?\.(?:jpg|jpeg|png|gif|webp|avif|mp4|webm|mov)(?:\?[^\s"'<>()]*)?/gi;

const BOT_UA_RE =
  /bot|crawl|spider|slurp|facebookexternalhit|facebot|twitterbot|discordbot|telegrambot|slackbot|whatsapp|signal|linkedinbot|embedly|vkshare|pinterest|applebot|googlebot|bingbot|duckduckbot|yandex|baiduspider|mastodon|misskey|pleroma|nostr|curl|wget|httpie|undici|node-fetch|python-requests|go-http-client|cfnetwork|preview|unfurl|meta-externalagent|oai-searchbot|claudebot|gptbot/i;

const textEncoder = new TextEncoder();
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

let cachedImgProxyKey;
let cachedImgProxySalt;

export function isInteractiveBrowserNavigation(headers) {
  const mode = headers?.get?.('sec-fetch-mode')?.toLowerCase();
  if (mode !== 'navigate') return false;
  const ua = headers?.get?.('user-agent') ?? '';
  if (!ua || BOT_UA_RE.test(ua)) return false;
  return true;
}

export function cleanSingleLine(value, limit = 200) {
  if (typeof value !== 'string') return '';
  return Array.from(
    value
      .replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, limit)
    .join('');
}

export function escapeHtmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export function sanitizeHttpsUrl(raw) {
  if (typeof raw !== 'string' || CONTROL_CHAR_RE.test(raw)) return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return '';
  return parsed.toString();
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(new ArrayBuffer(hex.length >> 1));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function urlSafeBase64(bytes) {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      BASE64URL_ALPHABET[(n >> 18) & 63] +
      BASE64URL_ALPHABET[(n >> 12) & 63] +
      BASE64URL_ALPHABET[(n >> 6) & 63] +
      BASE64URL_ALPHABET[n & 63];
  }
  if (i < bytes.length) {
    const b0 = bytes[i];
    if (i + 1 < bytes.length) {
      const b1 = bytes[i + 1];
      out +=
        BASE64URL_ALPHABET[b0 >> 2] +
        BASE64URL_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)] +
        BASE64URL_ALPHABET[(b1 & 15) << 2];
    } else {
      out += BASE64URL_ALPHABET[b0 >> 2] + BASE64URL_ALPHABET[(b0 & 3) << 4];
    }
  }
  return out;
}

export async function signImgProxyUrl(rawUrl, { width = 1200, height = 0, square = false } = {}) {
  const safe = sanitizeHttpsUrl(rawUrl);
  if (!safe) return '';
  if (safe.startsWith(`${IMGPROXY_ORIGIN}/`)) return safe;

  const w = Math.max(1, Math.min(1600, Math.round(width)));
  const h = height ? Math.max(1, Math.min(1600, Math.round(height))) : 0;
  const resize = square && h > 0 ? `rs:fill:${w}:${h}` : `rs:fit:${w}:${h}`;
  const path = `/${resize}/${urlSafeBase64(textEncoder.encode(safe))}.jpg`;

  try {
    if (!cachedImgProxySalt) cachedImgProxySalt = hexToBytes(IMGPROXY_SALT_HEX);
    if (!cachedImgProxyKey) {
      cachedImgProxyKey = crypto.subtle
        .importKey('raw', hexToBytes(IMGPROXY_KEY_HEX), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
        .catch((err) => {
          cachedImgProxyKey = undefined;
          throw err;
        });
    }
    const pathBytes = textEncoder.encode(path);
    const payload = new Uint8Array(new ArrayBuffer(cachedImgProxySalt.length + pathBytes.length));
    payload.set(cachedImgProxySalt, 0);
    payload.set(pathBytes, cachedImgProxySalt.length);
    const key = await cachedImgProxyKey;
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, payload));
    return `${IMGPROXY_ORIGIN}/${urlSafeBase64(sig)}${path}`;
  } catch {
    return '';
  }
}

export function parseProfileContent(event) {
  if (!event || event.kind !== 0 || typeof event.content !== 'string') return null;
  try {
    const parsed = JSON.parse(event.content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return {
      name: typeof parsed.name === 'string' ? cleanSingleLine(parsed.name, 80) : '',
      displayName: typeof parsed.display_name === 'string' ? cleanSingleLine(parsed.display_name, 80) : '',
      about: typeof parsed.about === 'string' ? cleanSingleLine(parsed.about, 240) : '',
      picture: typeof parsed.picture === 'string' ? sanitizeHttpsUrl(parsed.picture) : '',
      banner: typeof parsed.banner === 'string' ? sanitizeHttpsUrl(parsed.banner) : '',
      nip05: typeof parsed.nip05 === 'string' ? cleanSingleLine(parsed.nip05, 120) : '',
    };
  } catch {
    return null;
  }
}

export function displayNameFromProfile(profile, fallback = '') {
  return profile?.displayName || profile?.name || fallback;
}

export function extractEventImageUrl(event) {
  if (!event || typeof event !== 'object') return '';
  if (Array.isArray(event.tags)) {
    for (const tag of event.tags) {
      if (!Array.isArray(tag) || tag.length < 2) continue;
      if (tag[0] === 'image' || tag[0] === 'thumb') {
        const safe = sanitizeHttpsUrl(tag[1]);
        if (safe) return safe;
      }
      if (tag[0] === 'imeta') {
        let url = '';
        let mime = '';
        for (let i = 1; i < tag.length; i++) {
          const item = tag[i];
          if (typeof item !== 'string') continue;
          if (item.startsWith('url ')) url = sanitizeHttpsUrl(item.slice(4));
          else if (item.startsWith('m ')) mime = item.slice(2).trim().toLowerCase();
        }
        if (url && (!mime || mime.startsWith('image/'))) return url;
      }
    }
  }
  if (typeof event.content === 'string') {
    IMAGE_URL_RE.lastIndex = 0;
    const match = IMAGE_URL_RE.exec(event.content);
    if (match?.[0]) {
      const safe = sanitizeHttpsUrl(match[0]);
      if (safe) return safe;
    }
  }
  return '';
}

export function stripInlineMediaUrls(text) {
  if (typeof text !== 'string') return '';
  return text.replace(INLINE_MEDIA_URL_RE, ' ');
}

export function verifyCandidateEvent(
  raw,
  { expectedKind, expectedPubkey, expectedId, maxContentBytes = 128 * 1024, maxTags = 500, nowSec, verifyEvent } = {},
) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!Number.isSafeInteger(raw.kind) || raw.kind < 0 || raw.kind > 65_535) return null;
  if (expectedKind !== undefined && raw.kind !== expectedKind) return null;
  if (typeof raw.id !== 'string' || !HEX_64_RE.test(raw.id)) return null;
  if (expectedId !== undefined && raw.id !== expectedId) return null;
  if (typeof raw.pubkey !== 'string' || !HEX_64_RE.test(raw.pubkey)) return null;
  if (expectedPubkey !== undefined && raw.pubkey !== expectedPubkey) return null;
  if (typeof raw.sig !== 'string' || !SIG_128_RE.test(raw.sig)) return null;
  if (typeof raw.content !== 'string' || raw.content.length > maxContentBytes) return null;
  const maxCreatedAt = (nowSec ?? Math.floor(Date.now() / 1000)) + 900;
  if (!Number.isSafeInteger(raw.created_at) || raw.created_at < 0 || raw.created_at > maxCreatedAt) {
    return null;
  }
  if (!Array.isArray(raw.tags) || raw.tags.length > maxTags) return null;
  for (const tag of raw.tags) {
    if (!Array.isArray(tag) || tag.length > 32) return null;
    for (const item of tag) {
      if (typeof item !== 'string' || item.length > 4096) return null;
    }
  }
  const event = {
    id: raw.id,
    pubkey: raw.pubkey,
    created_at: raw.created_at,
    kind: raw.kind,
    tags: raw.tags,
    content: raw.content,
    sig: raw.sig,
  };
  if (typeof verifyEvent === 'function') {
    try {
      if (!verifyEvent(event)) return null;
    } catch {
      return null;
    }
  }
  return event;
}

export async function fetchNostrApiJson(
  path,
  { apiOrigin = NOSTR_API_ORIGIN, fetchImpl = globalThis.fetch, timeoutMs = 2500, signal } = {},
) {
  const origin = apiOrigin.replace(/\/+$/, '');
  const reqSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetchImpl(`${origin}${path}`, {
      headers: { Accept: 'application/json' },
      signal: reqSignal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export function buildMissingHeadTagsHtml(meta, seen = new Set()) {
  const tags = [];
  if (meta.description && !seen.has('name:description')) {
    tags.push(`<meta name="description" content="${escapeHtmlAttr(meta.description)}">`);
  }
  if (meta.robots && !seen.has('name:robots')) {
    tags.push(`<meta name="robots" content="${escapeHtmlAttr(meta.robots)}">`);
  }
  if (meta.canonical && !seen.has('link:canonical')) {
    tags.push(`<link rel="canonical" href="${escapeHtmlAttr(meta.canonical)}">`);
  }
  const ogPairs = [
    ['og:site_name', meta.siteName],
    ['og:type', meta.ogType],
    ['og:title', meta.title],
    ['og:description', meta.description],
    ['og:url', meta.ogUrl || meta.canonical],
    ['og:image', meta.image],
    ['og:image:alt', meta.image ? meta.imageAlt : ''],
  ];
  for (const [prop, value] of ogPairs) {
    if (value && !seen.has(`property:${prop}`)) {
      tags.push(`<meta property="${prop}" content="${escapeHtmlAttr(value)}">`);
    }
  }
  const twPairs = [
    ['twitter:card', meta.twitterCard],
    ['twitter:title', meta.title],
    ['twitter:description', meta.description],
    ['twitter:image', meta.image],
    ['twitter:image:alt', meta.image ? meta.imageAlt : ''],
  ];
  for (const [name, value] of twPairs) {
    if (value && !seen.has(`name:${name}`)) {
      tags.push(`<meta name="${name}" content="${escapeHtmlAttr(value)}">`);
    }
  }
  return tags.join('');
}

export async function rewritePreviewHtml(
  assetResponse,
  meta,
  {
    cacheControl,
    extraHeaders = [],
    rewriteRelativeAssets = false,
    removeJsonLd = false,
    HTMLRewriterImpl = globalThis.HTMLRewriter,
  } = {},
) {
  const headers = new Headers(assetResponse.headers);
  for (const [name, value] of extraHeaders) {
    if (!headers.has(name)) headers.set(name, value);
  }
  headers.set('Content-Type', 'text/html; charset=utf-8');
  if (cacheControl) headers.set('Cache-Control', cacheControl);
  headers.delete('Content-Length');
  headers.delete('ETag');

  const seen = new Set();
  const rewriter = new HTMLRewriterImpl()
    .on('head', {
      element(el) {
        el.onEndTag((endTag) => {
          const extra = buildMissingHeadTagsHtml(meta, seen);
          if (extra) endTag.before(extra, { html: true });
        });
      },
    })
    .on('title', {
      element(el) {
        if (meta.title) el.setInnerContent(meta.title, { html: false });
      },
    })
    .on('link[href]', {
      element(el) {
        if (rewriteRelativeAssets) {
          const value = el.getAttribute('href');
          if (value && value.startsWith('./')) el.setAttribute('href', `/${value.slice(2)}`);
        }
        if (el.getAttribute('rel') === 'canonical' && meta.canonical) {
          seen.add('link:canonical');
          el.setAttribute('href', meta.canonical);
        }
      },
    })
    .on('meta[name]', {
      element(el) {
        const name = el.getAttribute('name');
        if (!name) return;
        const map = {
          description: meta.description,
          robots: meta.robots,
          'twitter:card': meta.twitterCard,
          'twitter:title': meta.title,
          'twitter:description': meta.description,
          'twitter:image': meta.image,
          'twitter:image:alt': meta.imageAlt,
        };
        if (Object.hasOwn(map, name) && map[name]) {
          seen.add(`name:${name}`);
          el.setAttribute('content', map[name]);
        }
      },
    })
    .on('meta[property]', {
      element(el) {
        const prop = el.getAttribute('property');
        if (!prop) return;
        if (
          meta.isDefaultImage === false &&
          (prop === 'og:image:type' || prop === 'og:image:width' || prop === 'og:image:height')
        ) {
          el.remove();
          return;
        }
        const map = {
          'og:site_name': meta.siteName,
          'og:type': meta.ogType,
          'og:title': meta.title,
          'og:description': meta.description,
          'og:url': meta.ogUrl || meta.canonical,
          'og:image': meta.image,
          'og:image:alt': meta.imageAlt,
        };
        if (Object.hasOwn(map, prop) && map[prop]) {
          seen.add(`property:${prop}`);
          el.setAttribute('content', map[prop]);
        }
      },
    });

  if (rewriteRelativeAssets) {
    rewriter.on('script[src]', {
      element(el) {
        const value = el.getAttribute('src');
        if (value && value.startsWith('./')) el.setAttribute('src', `/${value.slice(2)}`);
      },
    });
  }
  if (removeJsonLd) {
    rewriter.on('script[type="application/ld+json"]', {
      element(el) {
        el.remove();
      },
    });
  }

  const transformed = rewriter.transform(
    new Response(assetResponse.body, {
      status: meta.status ?? 200,
      headers,
    }),
  );
  const html = await transformed.text();
  return new Response(html, {
    status: meta.status ?? 200,
    headers,
  });
}

export async function serveCrawlerPreview({
  request,
  cacheKeyUrl,
  fetchShell,
  resolveMeta,
  buildBrowserResponse,
  cache,
  waitUntil,
  rewriteOptions = {},
}) {
  const finalize = (response) =>
    request.method === 'HEAD'
      ? new Response(null, { status: response.status, headers: response.headers })
      : response;

  if (isInteractiveBrowserNavigation(request.headers)) {
    return finalize(await buildBrowserResponse());
  }

  const cacheKey = cache && cacheKeyUrl ? new Request(cacheKeyUrl, { method: 'GET' }) : null;
  if (cache && cacheKey) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) return finalize(hit);
    } catch {
      // Cache lookup is best-effort.
    }
  }

  const [shell, meta] = await Promise.all([fetchShell(), resolveMeta()]);
  const cacheControl =
    meta.cacheControl || `public, max-age=${meta.cacheMaxAge ?? 120}, stale-while-revalidate=600`;
  const rendered = await rewritePreviewHtml(shell, meta, {
    ...rewriteOptions,
    cacheControl,
  });

  if (cache && cacheKey && rendered.status === 200) {
    const putPromise = cache.put(cacheKey, rendered.clone()).catch(() => {});
    if (typeof waitUntil === 'function') waitUntil(putPromise);
  }
  return finalize(rendered);
}
