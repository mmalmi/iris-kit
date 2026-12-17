/**
 * Pure BUD-03 (kind 10063) Blossom server settings helpers for Iris webapps.
 *
 * Intentionally dependency-free so it works identically in Node unit tests,
 * SSR, and browser Svelte 5 apps.
 */

export const BLOSSOM_SERVER_LIST_KIND = 10063;
export const MAX_BLOSSOM_DISCOVERED_SERVERS = 6;

export interface BlossomServerItem {
  url: string;
  read?: boolean;
  write?: boolean;
  note?: string;
  managed?: boolean;
}

export interface BlossomServerUsage {
  url: string;
  bytesSent?: number;
  bytesReceived?: number;
  uploaded?: number;
  skipped?: number;
  failed?: number;
  lastError?: string | null;
}

export interface BlossomPublishResult {
  servers: readonly string[];
  preservedExistingCount?: number;
  message?: string;
}

export interface BlossomServerListEventTemplate {
  kind: typeof BLOSSOM_SERVER_LIST_KIND;
  created_at: number;
  tags: string[][];
  content: string;
}

export interface SanitizeBlossomUrlOptions {
  /** Allow loopback HTTP/HTTPS origins (localhost, 127.0.0.1, ::1). Use only in local tests. */
  allowLoopbackHttp?: boolean;
}

export interface PublishableBlossomOptions extends SanitizeBlossomUrlOptions {
  /** Include read-only servers in addition to write servers. Defaults to false (write servers only). */
  includeReadOnly?: boolean;
}

export interface MergeBlossomPublishOptions extends SanitizeBlossomUrlOptions {
  /** Replace existing published servers instead of preserving them. Defaults to false (merge-safe). */
  replace?: boolean;
}

export interface BuildBlossomTemplateOptions extends SanitizeBlossomUrlOptions {
  createdAt?: number;
  latestExistingCreatedAt?: number;
}

export interface DiscoveredBlossomPartition {
  /** Sanitized kind 10063 URLs not already listed in configuredServers. */
  uniqueDiscovered: string[];
  /** Normalized URLs from configuredServers that also appear in discoveredServers. */
  matchedConfiguredUrls: Set<string>;
}

function isIpv4Literal(host: string): boolean {
  return /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

function isPrivateOrReservedIpv4(host: string): boolean {
  const parts = host.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPublicGlobalUnicastIpv6(host: string): boolean {
  if (!host || host.startsWith(':')) return false;
  const segments = host.split(':');
  const firstSegment = segments[0] ?? '';
  if (!/^[0-9a-f]{1,4}$/.test(firstSegment)) return false;
  const firstHextet = Number.parseInt(firstSegment, 16);
  if (firstHextet < 0x2000 || firstHextet > 0x3fff) return false;
  if (firstHextet === 0x2001) {
    const secondSegment = segments[1] ?? '';
    if (/^[0-9a-f]{1,4}$/.test(secondSegment) && Number.parseInt(secondSegment, 16) === 0x0db8) {
      return false;
    }
  }
  return true;
}

function isLoopbackHost(host: string): boolean {
  return host === 'localhost'
    || host.endsWith('.localhost')
    || host === '127.0.0.1'
    || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
    || host === '::1';
}

function isAllowedPublicHostname(rawHostname: string): boolean {
  const lower = rawHostname.toLowerCase();
  const isBracketedIpv6 = lower.startsWith('[') && lower.endsWith(']');
  const unbracketed = isBracketedIpv6 ? lower.slice(1, -1) : lower;
  const host = unbracketed.replace(/\.+$/, '');
  if (!host) return false;
  if (isLoopbackHost(host)) return false;
  if (
    host === 'local'
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host.endsWith('.home.arpa')
  ) {
    return false;
  }
  if (isBracketedIpv6 || host.includes(':')) {
    return isPublicGlobalUnicastIpv6(host);
  }
  if (isIpv4Literal(host)) {
    return !isPrivateOrReservedIpv4(host);
  }
  if (!host.includes('.') || host.startsWith('.') || host.includes('..')) {
    return false;
  }
  return true;
}

function isAllowedTestLoopbackHost(rawHostname: string): boolean {
  const lower = rawHostname.toLowerCase();
  const unbracketed = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
  const host = unbracketed.replace(/\.+$/, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/**
 * Normalize a locally configured Blossom server URL (accepts http/https, including local daemons).
 * Returns `null` if invalid or containing credentials/query/fragment.
 */
export function normalizeBlossomServerUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  if (!parsed.hostname) return null;
  return parsed.href.replace(/\/+$/, '');
}

/**
 * Sanitize a Blossom server URL for BUD-03 kind 10063 discovery or publication.
 * Allows only public HTTPS servers without credentials, query strings, or fragments
 * (loopback HTTP/HTTPS only when explicitly opted in for local tests).
 */
export function sanitizePublishableBlossomUrl(
  raw: unknown,
  options: SanitizeBlossomUrlOptions = {},
): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;

  if (parsed.protocol === 'https:') {
    if (!isAllowedPublicHostname(parsed.hostname)) {
      if (!(options.allowLoopbackHttp && isAllowedTestLoopbackHost(parsed.hostname))) {
        return null;
      }
    }
  } else if (parsed.protocol === 'http:') {
    if (!(options.allowLoopbackHttp && isAllowedTestLoopbackHost(parsed.hostname))) {
      return null;
    }
  } else {
    return null;
  }

  return parsed.href.replace(/\/+$/, '');
}

/**
 * Extract publishable public HTTPS Blossom server URLs from a configured server list.
 * By default selects write-enabled servers (`write === true`).
 */
export function getPublishableWriteBlossomUrls(
  servers: readonly BlossomServerItem[],
  options: PublishableBlossomOptions = {},
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const includeReadOnly = options.includeReadOnly === true;

  for (const server of servers) {
    if (!includeReadOnly && server.write !== true) continue;
    if (includeReadOnly && server.write !== true && server.read === false) continue;
    const sanitized = sanitizePublishableBlossomUrl(server.url, options);
    if (!sanitized || seen.has(sanitized)) continue;
    seen.add(sanitized);
    out.push(sanitized);
  }

  return out;
}

/**
 * Merge Blossom server URLs for publishing a BUD-03 kind 10063 replaceable event.
 * Preserves existing published servers unless `replace: true`.
 */
export function mergeBlossomServersForPublish(
  existingUrls: readonly string[],
  additions: readonly string[],
  options: MergeBlossomPublishOptions = {},
): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();

  if (!options.replace) {
    for (const raw of existingUrls) {
      const sanitized = sanitizePublishableBlossomUrl(raw, options);
      if (sanitized && !seen.has(sanitized)) {
        seen.add(sanitized);
        merged.push(sanitized);
      }
    }
  }

  for (const raw of additions) {
    const sanitized = sanitizePublishableBlossomUrl(raw, options);
    if (sanitized && !seen.has(sanitized)) {
      seen.add(sanitized);
      merged.push(sanitized);
    }
  }

  return merged;
}

/**
 * Build an unsigned BUD-03 kind 10063 event template with sanitized `server` tags
 * and a strictly monotonic timestamp relative to any known existing event.
 */
export function buildBlossomServerListTemplate(
  servers: readonly string[],
  options: BuildBlossomTemplateOptions = {},
): BlossomServerListEventTemplate {
  const sanitized = mergeBlossomServersForPublish([], servers, {
    replace: true,
    allowLoopbackHttp: options.allowLoopbackHttp,
  });
  const now = options.createdAt ?? Math.floor(Date.now() / 1000);
  const latestExisting = options.latestExistingCreatedAt;
  const created_at = latestExisting !== undefined && latestExisting >= now
    ? latestExisting + 1
    : now;

  return {
    kind: BLOSSOM_SERVER_LIST_KIND,
    created_at,
    tags: [
      ['alt', 'File servers used by the user'],
      ...sanitized.map((url) => ['server', url]),
    ],
    content: '',
  };
}

/**
 * Partition the user's discovered BUD-03 kind 10063 URLs against locally configured servers so
 * Settings UIs can badge configured rows that are already in Nostr and list any extra Nostr
 * servers under a separate "Discovered" subsection without duplicating rows.
 */
export function partitionDiscoveredBlossomServers(
  configuredServers: readonly BlossomServerItem[],
  discoveredUrls: readonly string[],
  options: SanitizeBlossomUrlOptions = {},
): DiscoveredBlossomPartition {
  const configuredNormalized = new Set<string>();
  for (const server of configuredServers) {
    const norm = normalizeBlossomServerUrl(server.url);
    if (norm) configuredNormalized.add(norm);
  }

  const uniqueDiscovered: string[] = [];
  const seenDiscovered = new Set<string>();
  const matchedConfiguredUrls = new Set<string>();

  for (const raw of discoveredUrls) {
    const sanitized = sanitizePublishableBlossomUrl(raw, options);
    if (!sanitized || seenDiscovered.has(sanitized)) continue;
    seenDiscovered.add(sanitized);
    if (configuredNormalized.has(sanitized)) {
      matchedConfiguredUrls.add(sanitized);
    } else {
      uniqueDiscovered.push(sanitized);
    }
  }

  return { uniqueDiscovered, matchedConfiguredUrls };
}

/** Check whether the configured server list matches the default server list. */
export function areBlossomServersDefault(
  servers: readonly BlossomServerItem[],
  defaults?: readonly BlossomServerItem[],
): boolean {
  if (!defaults) return true;
  if (servers.length !== defaults.length) return false;
  for (let i = 0; i < servers.length; i += 1) {
    const a = servers[i];
    const b = defaults[i];
    const urlA = normalizeBlossomServerUrl(a.url) ?? a.url.trim().replace(/\/+$/, '');
    const urlB = normalizeBlossomServerUrl(b.url) ?? b.url.trim().replace(/\/+$/, '');
    if (urlA !== urlB) return false;
    if ((a.read !== false) !== (b.read !== false)) return false;
    if ((a.write === true) !== (b.write === true)) return false;
  }
  return true;
}

/** Compact display label for a Blossom server URL (host + optional path). */
export function formatBlossomHostLabel(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
    return `${parsed.host}${path}`;
  } catch {
    return trimmed.replace(/^https?:\/\//i, '');
  }
}

/** Format byte counters compactly for server activity summaries. */
export function formatBlossomBytes(bytes: number | undefined | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 ? Math.round(value) : Number(value.toFixed(1))} ${units[idx]}`;
}

/** Summarize a server's recent health status for UI indicators. */
export function getBlossomServerHealth(usage: BlossomServerUsage | undefined): 'error' | 'ok' | 'idle' {
  if (!usage) return 'idle';
  if (usage.lastError || (usage.failed ?? 0) > 0) return 'error';
  if ((usage.bytesSent ?? 0) > 0 || (usage.bytesReceived ?? 0) > 0 || (usage.uploaded ?? 0) > 0) {
    return 'ok';
  }
  return 'idle';
}

/** Format a concise human-readable failure message for a Blossom server row. */
export function formatBlossomFailureSummary(usage: BlossomServerUsage | undefined): string {
  if (!usage) return '';
  const failed = usage.failed ?? 0;
  const reason = usage.lastError?.trim();
  if (failed > 0 && reason) {
    return `${failed} failed · ${reason}`;
  }
  if (reason) {
    return reason;
  }
  if (failed > 0) {
    return `${failed} upload${failed === 1 ? '' : 's'} failed`;
  }
  return '';
}

/** Format a default confirmation message after publishing a kind 10063 list. */
export function formatBlossomPublishStatusMessage(result: BlossomPublishResult): string {
  if (result.message?.trim()) return result.message.trim();
  const count = result.servers.length;
  const kept = result.preservedExistingCount ?? 0;
  const suffix = kept > 0 ? ` (kept ${kept} existing)` : '';
  return `Published ${count} server${count === 1 ? '' : 's'} to Nostr (kind 10063)${suffix}.`;
}
