/**
 * Framework-agnostic stale-chunk and service-worker update recovery helpers.
 *
 * When a new web release replaces hashed Vite chunks on the server while an
 * older tab is still open, lazy `import()` calls fail. These helpers confirm
 * whether the server actually serves a newer entry module before reloading,
 * guard against reload loops, and avoid sticky one-shot SW reload flags.
 */

export interface ChunkRecoveryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ChunkRecoveryOptions {
  /** Override the current page URL checked for an updated entry script. */
  documentUrl?: string;
  /** Override the currently running `<script type="module" src>` URL. */
  runningEntry?: string;
  /** Header sent so cache-first service workers stage a fresh shell before reload. */
  refreshHeader?: string;
  /** Timeout for the shell check fetch in milliseconds (default 15_000). */
  timeoutMs?: number;
  /** sessionStorage key guarding against reload loops for a release pair. */
  storageKey?: string;
  /** Return false to suppress automatic reload (e.g. unsaved composer draft or active call). */
  canReload?: () => boolean;
  /** Custom handler invoked instead of `location.reload()` when a newer release is confirmed. */
  onUpdateAvailable?: (nextEntryUrl: string) => void;
  /** Injectable fetch implementation (defaults to `globalThis.fetch`). */
  fetchImpl?: typeof fetch;
  /** Injectable storage (defaults to `window.sessionStorage`). */
  storage?: ChunkRecoveryStorage | null;
  /** Injectable reload trigger (defaults to `() => window.location.reload()`). */
  reload?: () => void;
  /** Return false if the triggering route/context is no longer active. */
  isActive?: () => boolean;
}

export interface ControllerReloadOptions {
  /** Minimum milliseconds between automatic controllerchange reloads (default 10_000). */
  cooldownMs?: number;
  /** sessionStorage key storing the last automatic reload timestamp. */
  storageKey?: string;
  /** Return false to skip reloading (e.g. test mode or unsaved state). */
  canReload?: () => boolean;
  /** Injectable storage (defaults to `window.sessionStorage`). */
  storage?: ChunkRecoveryStorage | null;
  /** Injectable clock (defaults to `Date.now`). */
  now?: () => number;
  /** Injectable reload trigger (defaults to `() => window.location.reload()`). */
  reload?: () => void;
  /** Injectable ServiceWorkerContainer-like event target. */
  serviceWorker?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
}

const DEFAULT_STORAGE_KEY = 'iris.chunkRecovery.pair';
const DEFAULT_SW_RELOAD_KEY = 'iris.swReloadAt';
const DEFAULT_REFRESH_HEADER = 'X-Iris-Refresh-Shell';
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_SW_COOLDOWN_MS = 10_000;
const MODULE_SCRIPT_SELECTOR = 'script[type="module"][src]';
const MODULE_SCRIPT_TAG_RE = /<script\b[^>]*>/gi;
const TYPE_MODULE_RE = /\btype\s*=\s*(?:"module"|'module'|module(?:\s|>|\/|$))/i;
const SRC_ATTR_RE = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i;

let inFlightCheck: Promise<boolean> | null = null;
let memoryLastPair = '';
let memoryLastSwReloadAt = 0;

/** Extract the first `<script type="module" src="...">` attribute from HTML. */
export function extractEntryModuleSrc(html: string): string | null {
  if (!html) return null;
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const src = doc.querySelector(MODULE_SCRIPT_SELECTOR)?.getAttribute('src')?.trim();
      if (src) return src;
    } catch {
      // Fall through to tag scanner.
    }
  }
  MODULE_SCRIPT_TAG_RE.lastIndex = 0;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = MODULE_SCRIPT_TAG_RE.exec(html)) !== null) {
    const tag = tagMatch[0];
    if (!TYPE_MODULE_RE.test(tag)) continue;
    const srcMatch = SRC_ATTR_RE.exec(tag);
    const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim();
    if (src) return src;
  }
  return null;
}

function defaultStorage(): ChunkRecoveryStorage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

function readPairGuard(storage: ChunkRecoveryStorage | null, key: string): string {
  try {
    const stored = storage?.getItem(key);
    if (stored) return stored;
  } catch {
    // Ignore storage errors (private mode / blocked storage).
  }
  try {
    const state = typeof history !== 'undefined' ? history.state as Record<string, unknown> | null : null;
    if (typeof state?.irisRecoveredShell === 'string') return state.irisRecoveredShell;
  } catch {
    // Ignore history access errors.
  }
  return memoryLastPair;
}

function writePairGuard(storage: ChunkRecoveryStorage | null, key: string, pair: string) {
  memoryLastPair = pair;
  try {
    storage?.setItem(key, pair);
  } catch {
    // Ignore storage errors.
  }
  try {
    if (typeof history !== 'undefined' && typeof history.replaceState === 'function') {
      const state = history.state && typeof history.state === 'object' ? history.state : {};
      history.replaceState({ ...state, irisRecoveredShell: pair }, '');
    }
  } catch {
    // Ignore history access errors.
  }
}

/**
 * Fetch the current page shell without cache and compare its entry module URL
 * against the running document. Reloads (or invokes `onUpdateAvailable`) at
 * most once per `(runningEntry, nextEntry)` pair if a newer release is live.
 */
export async function reloadIfAppUpdated(options: ChunkRecoveryOptions = {}): Promise<boolean> {
  if (inFlightCheck) return inFlightCheck;
  const run = (async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    if (options.isActive && !options.isActive()) return false;

    const runningEntry = options.runningEntry
      ?? (typeof document !== 'undefined'
        ? document.querySelector<HTMLScriptElement>(MODULE_SCRIPT_SELECTOR)?.src
        : undefined);
    const originalUrl = options.documentUrl
      ?? (typeof window !== 'undefined' ? window.location.href : undefined);
    if (!runningEntry || !originalUrl) return false;

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') return false;

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const refreshHeader = options.refreshHeader ?? DEFAULT_REFRESH_HEADER;
    const headers: Record<string, string> = refreshHeader ? { [refreshHeader]: '1' } : {};
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;

    try {
      const response = await fetchImpl(originalUrl.split('#')[0], {
        cache: 'no-store',
        headers,
        redirect: 'error',
        ...(signal ? { signal } : {}),
      });
      if (!response.ok || response.redirected) return false;
      const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
      if (!contentType.includes('text/html')) return false;

      const src = extractEntryModuleSrc(await response.text());
      if (!src) return false;
      if (options.isActive && !options.isActive()) return false;
      if (!options.documentUrl && typeof window !== 'undefined' && window.location.href !== originalUrl) {
        return false;
      }

      const base = new URL(originalUrl);
      const nextEntry = new URL(src, base);
      if (nextEntry.origin !== base.origin || nextEntry.href === runningEntry) return false;

      if (options.onUpdateAvailable) {
        options.onUpdateAvailable(nextEntry.href);
        return true;
      }
      if (options.canReload && !options.canReload()) return false;

      const storage = options.storage !== undefined ? options.storage : defaultStorage();
      const key = options.storageKey ?? DEFAULT_STORAGE_KEY;
      const pair = JSON.stringify([runningEntry, nextEntry.href]);
      if (readPairGuard(storage, key) === pair) return false;

      writePairGuard(storage, key, pair);
      const triggerReload = options.reload ?? (() => window.location.reload());
      triggerReload();
      return true;
    } catch {
      return false;
    }
  })();

  inFlightCheck = run.finally(() => {
    inFlightCheck = null;
  });
  return inFlightCheck;
}

/**
 * Listen for Vite's `vite:preloadError` event and reload once if the server
 * has moved to a newer entry module. Leaves real offline/network failures to
 * normal component error boundaries.
 */
export function installChunkRecovery(
  options: ChunkRecoveryOptions & { target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null } = {},
): () => void {
  const target = options.target !== undefined
    ? options.target
    : (typeof window !== 'undefined' ? window : null);
  if (!target) return () => {};

  const onPreloadError = () => {
    void reloadIfAppUpdated(options);
  };
  target.addEventListener('vite:preloadError', onPreloadError);
  return () => target.removeEventListener('vite:preloadError', onPreloadError);
}

/**
 * Wrap a foreground dynamic `import()` with one immediate retry (for transient
 * network blips) followed by `reloadIfAppUpdated`. Returns `null` when a shell
 * reload/update was triggered so callers can skip rendering an error state.
 */
export async function loadWithChunkRecovery<T>(
  load: () => Promise<T>,
  options: ChunkRecoveryOptions = {},
): Promise<T | null> {
  const startUrl = options.documentUrl ?? (typeof window !== 'undefined' ? window.location.href : undefined);
  const canRecover = () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    if (options.isActive && !options.isActive()) return false;
    if (!options.documentUrl && typeof window !== 'undefined' && window.location.href !== startUrl) return false;
    return true;
  };

  try {
    return await load();
  } catch (error) {
    if (!canRecover()) throw error;
  }

  try {
    return await load();
  } catch (error) {
    if (canRecover() && await reloadIfAppUpdated(options)) return null;
    throw error;
  }
}

/**
 * Reload when a new service worker takes control, using a timestamp cooldown
 * instead of a sticky boolean flag so long-lived tabs recover across multiple
 * deploys without ever entering a reload loop.
 */
export function reloadOnControllerChange(options: ControllerReloadOptions = {}): () => void {
  const sw = options.serviceWorker !== undefined
    ? options.serviceWorker
    : (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : null);
  if (!sw) return () => {};

  const cooldownMs = options.cooldownMs ?? DEFAULT_SW_COOLDOWN_MS;
  const key = options.storageKey ?? DEFAULT_SW_RELOAD_KEY;
  const now = options.now ?? Date.now;
  const reload = options.reload ?? (() => window.location.reload());

  const onControllerChange = () => {
    if (options.canReload && !options.canReload()) return;
    const storage = options.storage !== undefined ? options.storage : defaultStorage();
    const current = now();
    let last = memoryLastSwReloadAt;
    try {
      const raw = storage?.getItem(key);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > last) last = parsed;
      }
    } catch {
      // Ignore storage errors.
    }
    if (last > 0 && current - last < cooldownMs) return;

    memoryLastSwReloadAt = current;
    try {
      storage?.setItem(key, String(current));
    } catch {
      // Ignore storage errors.
    }
    reload();
  };

  sw.addEventListener('controllerchange', onControllerChange);
  return () => sw.removeEventListener('controllerchange', onControllerChange);
}
