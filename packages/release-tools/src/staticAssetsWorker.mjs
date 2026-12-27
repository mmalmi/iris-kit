export function forwardedScheme(request) {
  const forwardedProto = request.headers.get('x-forwarded-proto');
  if (forwardedProto) return forwardedProto.toLowerCase();

  const visitor = request.headers.get('cf-visitor');
  if (!visitor) return '';
  try {
    const parsed = JSON.parse(visitor);
    return typeof parsed.scheme === 'string' ? parsed.scheme.toLowerCase() : '';
  } catch {
    return '';
  }
}

export function shouldRedirectToHttps(request, url) {
  const scheme = forwardedScheme(request);
  if (request.cf && !request.cf.tlsVersion) {
    return true;
  }
  return scheme === 'http' || (!scheme && url.protocol === 'http:');
}

export function isFingerprintedAsset(pathname) {
  return /^\/assets\/(?:.+\/)?[^/]+-[a-z0-9_-]{8,}\.[a-z0-9]+$/i.test(pathname);
}

export const DEFAULT_STATIC_ASSET_SECURITY_HEADERS = [
  ['x-content-type-options', 'nosniff'],
];

function mergeSecurityHeaders(securityHeaders = []) {
  const merged = new Map();
  for (const [name, value] of DEFAULT_STATIC_ASSET_SECURITY_HEADERS) {
    merged.set(name.toLowerCase(), [name, value]);
  }
  for (const [name, value] of securityHeaders) {
    merged.set(name.toLowerCase(), [name, value]);
  }
  return [...merged.values()];
}

export function applyWorkerHeaders(response, securityHeaders = [], { immutable = false } = {}) {
  if (!securityHeaders.length && !immutable) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of securityHeaders) {
    headers.set(name, value);
  }
  if (immutable) {
    headers.set('cache-control', 'public, max-age=31536000, immutable');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function createHttpsStaticAssetsWorker({
  rewriteRootToIndexHtml = false,
  securityHeaders = [],
  immutableFingerprintedAssets = false,
  spaRoutePredicate,
  releaseIdVar,
  onRequest,
} = {}) {
  const effectiveSecurityHeaders = mergeSecurityHeaders(securityHeaders);
  return {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      if (shouldRedirectToHttps(request, url)) {
        url.protocol = 'https:';
        url.port = '';
        return Response.redirect(url.toString(), 308);
      }

      if (typeof onRequest === 'function') {
        const custom = await onRequest(request, url, env, ctx);
        if (custom) return custom;
      }

      let targetRequest = request;
      if (
        releaseIdVar
        && env?.[releaseIdVar]
        && (url.pathname === '/' || url.pathname === '/index.html' || (typeof spaRoutePredicate === 'function' && spaRoutePredicate(url.pathname)))
      ) {
        const rewritten = new URL(url.toString());
        rewritten.pathname = rewriteRootToIndexHtml ? '/index.html' : '/';
        rewritten.searchParams.set('__iris_release', env[releaseIdVar]);
        targetRequest = new Request(rewritten, request);
      } else if (rewriteRootToIndexHtml && url.pathname === '/') {
        const rewritten = new URL(url.toString());
        rewritten.pathname = '/index.html';
        targetRequest = new Request(rewritten, request);
      }

      const response = await env.ASSETS.fetch(targetRequest);
      const immutable = immutableFingerprintedAssets
        && response.ok
        && isFingerprintedAsset(new URL(targetRequest.url).pathname);
      return applyWorkerHeaders(response, effectiveSecurityHeaders, { immutable });
    },
  };
}
