import * as nip19 from 'nostr-tools/nip19';
import * as nip44 from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event, type EventTemplate } from 'nostr-tools/pure';

export interface SharedLoginEventSigner {
  readonly method: 'custom';
  getPublicKey(): Promise<string>;
  signEvent(draft: EventTemplate): Promise<Event>;
  nip44Encrypt(recipientPubkey: string, plaintext: string): Promise<string>;
  nip44Decrypt(senderPubkey: string, ciphertext: string): Promise<string>;
}

export const SHARED_LOGIN_PROTOCOL = 'iris-login-v1' as const;
export const DEFAULT_SHARED_LOGIN_ORIGIN = 'https://login.iris.to';
export const DEFAULT_SHARED_LOGIN_BRIDGE_PATH = '/bridge.html';
export const DEFAULT_SHARED_LOGIN_HTREE_APP = 'login';
export const DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS = [
  'https://social.iris.to',
  'https://video.iris.to',
  'https://chat.iris.to',
  'https://meet.iris.to',
  'https://audio.iris.to',
  'https://boards.iris.to',
  'https://calendar.iris.to',
  'https://contacts.iris.to',
  'https://git.iris.to',
  'https://maps.iris.to',
  'https://market.iris.to',
  'https://nostreddit.iris.to',
  'https://graph.iris.to',
  'https://appstore.iris.to',
  'https://enshittifier.iris.to',
  'https://groups.iris.to',
  'https://iris.to',
  'https://drive.iris.to',
  'https://games.iris.to',
  'https://torrents.iris.to',
  'https://wallet.iris.to',
] as const;

export const DEFAULT_SHARED_LOGIN_ALLOWED_HTREE_APPS = [
  'social',
  'video',
  'chat',
  'iris-chat-site',
  'meet',
  'meet-site',
  'audio',
  'boards',
  'calendar',
  'contacts',
  'git',
  'maps',
  'market',
  'nostreddit',
  'nostreddit-site',
  'graph',
  'appstore',
  'enshittifier',
  'groups',
  'iris-groups-site',
  'sites',
  'iris',
  'iris-client-site',
  'drive',
  'files',
  'games',
  'torrents',
  'wallet',
] as const;

export interface LocalHtreeAppOrigin {
  protocol: 'http:' | 'https:';
  app: string;
  npub: string;
  port: string;
  origin: string;
}

export interface SharedLoginFramePathPolicy {
  readonly samePublisherApps: readonly string[];
}

export interface SharedLoginFramePolicy {
  readonly version: 1;
  readonly default: 'none';
  readonly paths: Readonly<Record<string, SharedLoginFramePathPolicy>>;
}

const LOCAL_HTREE_APP_HOST_PATTERN = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.(npub1[0-9a-z]+)\.iris\.localhost$/i;
const HTREE_APP_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function parseLocalHtreeAppOrigin(value: string | null | undefined): LocalHtreeAppOrigin | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const match = LOCAL_HTREE_APP_HOST_PATTERN.exec(parsed.hostname);
    if (!match) return null;
    return {
      protocol: parsed.protocol,
      app: match[1].toLowerCase(),
      npub: match[2].toLowerCase(),
      port: parsed.port,
      origin: parsed.origin,
    };
  } catch {
    return null;
  }
}

function normalizeAllowedHtreeApps(apps?: readonly string[]): Set<string> {
  const result = new Set<string>();
  for (const raw of apps ?? DEFAULT_SHARED_LOGIN_ALLOWED_HTREE_APPS) {
    const normalized = raw.trim().toLowerCase();
    if (HTREE_APP_LABEL_PATTERN.test(normalized)) {
      result.add(normalized);
    }
  }
  return result;
}

export function resolveSharedLoginOrigin(
  currentOrigin: string | null | undefined = defaultWindowOrigin(),
  allowedHtreeApps?: readonly string[],
): string {
  const parsed = parseLocalHtreeAppOrigin(currentOrigin);
  if (parsed && parsed.app !== DEFAULT_SHARED_LOGIN_HTREE_APP) {
    const allowed = normalizeAllowedHtreeApps(allowedHtreeApps);
    if (allowed.has(parsed.app)) {
      const port = parsed.port ? `:${parsed.port}` : '';
      return `${parsed.protocol}//${DEFAULT_SHARED_LOGIN_HTREE_APP}.${parsed.npub}.iris.localhost${port}`;
    }
  }
  return DEFAULT_SHARED_LOGIN_ORIGIN;
}

export function buildSharedLoginFramePolicy(
  allowedHtreeApps: readonly string[] = DEFAULT_SHARED_LOGIN_ALLOWED_HTREE_APPS,
): SharedLoginFramePolicy {
  const apps = [...normalizeAllowedHtreeApps(allowedHtreeApps)];
  return {
    version: 1,
    default: 'none',
    paths: {
      [DEFAULT_SHARED_LOGIN_BRIDGE_PATH]: {
        samePublisherApps: apps,
      },
    },
  };
}

export const IRIS_LOGIN_QUERY_PARAM = 'irisLogin';
export const IRIS_LOGIN_ENABLED_STORAGE_KEY = 'iris:shared-login:enabled';
export const IRIS_LOGIN_SELECTION_STORAGE_KEY = 'iris:shared-login:selection';
export const IRIS_LOGIN_SELECTION_UPDATED_AT_STORAGE_KEY = 'iris:shared-login:selection-updated-at';
export const SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS = 'sign_event,nip44_encrypt,nip44_decrypt';
export const SHARED_LOGIN_SOCIAL_GRAPH_NAMESPACE = 'social-graph' as const;
export const MAX_SHARED_LOGIN_BLOCK_BYTES = 4 * 1024 * 1024;
export const MAX_SHARED_LOGIN_REF_BYTES = 128 * 1024 * 1024;
export const MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES = 256 * 1024;
export const DEFAULT_SHARED_LOGIN_CHUNK_BYTES = 1024 * 1024;

const HEX_PUBKEY_PATTERN = /^[0-9a-f]{64}$/;
const BLOB_NAMESPACE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_BLOB_SOURCE_LENGTH = 128;
const MAX_SHARED_LOGIN_NIP44_TEXT_LENGTH = 256 * 1024;
const DEFAULT_CONNECT_TIMEOUT_MS = 3_500;
const DEFAULT_REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_REMOTE_SIGNER_REQUEST_TIMEOUT_MS = 95_000;
const DEFAULT_SIGN_OUT_TIMEOUT_MS = 2_500;
const DEFAULT_EXTENSION_WAIT_MS = 400;
const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_SIGNUP_REQUEST_ID_LENGTH = 128;

export type SharedLoginAccountMethod = 'nsec' | 'nip46' | 'extension';

export interface SharedLoginRemoteSignerSession {
  pubkey: string;
  connection: string;
  clientKey: string;
}

export interface SharedLoginAccount {
  pubkey: string;
  npub: string;
  method?: SharedLoginAccountMethod;
  name?: string;
  createdAt: number;
}

export interface SharedLoginSessionState {
  status: 'active' | 'signed_out';
  activePubkey?: string;
  updatedAt: number;
  updatedByOrigin?: string;
}

export interface SharedLoginSession {
  status: 'active' | 'signed_out';
  activeAccount: SharedLoginAccount | null;
  accounts: SharedLoginAccount[];
  updatedAt: number;
}

export interface LocalNip07Extension {
  getPublicKey(): Promise<string>;
  signEvent(draft: EventTemplate): Promise<Event>;
  nip44?: {
    encrypt(recipientPubkey: string, plaintext: string): Promise<string>;
    decrypt(senderPubkey: string, ciphertext: string): Promise<string>;
  };
}

export interface SharedLoginRemoteSigner {
  getPublicKey(): string | Promise<string>;
  signEvent(draft: EventTemplate): Event | Promise<Event>;
  nip44Encrypt?(recipientPubkey: string, plaintext: string): string | Promise<string>;
  nip44Decrypt?(senderPubkey: string, ciphertext: string): string | Promise<string>;
}

export type SharedLoginSelection =
  | { kind: 'shared'; pubkey: string; name?: string }
  | { kind: 'local'; pubkey: string }
  | { kind: 'signed_out' };

export interface SharedLoginStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SharedLoginNip07Signer {
  readonly expectedPubkey: string;
  getPublicKey(): Promise<string>;
  signEvent(draft: EventTemplate): Promise<Event>;
  readonly nip44: {
    encrypt(recipientPubkey: string, plaintext: string): Promise<string>;
    decrypt(senderPubkey: string, ciphertext: string): Promise<string>;
  };
}

export type SharedLoginErrorCode =
  | 'BRIDGE_UNAVAILABLE'
  | 'BRIDGE_TIMEOUT'
  | 'UNAUTHORIZED_ORIGIN'
  | 'INVALID_REQUEST'
  | 'ACCOUNT_NOT_FOUND'
  | 'NO_ACCOUNT'
  | 'INVALID_EVENT'
  | 'SIGNING_FAILED'
  | 'STORAGE_FAILED'
  | 'ABORTED';

export class SharedLoginError extends Error {
  readonly code: SharedLoginErrorCode;

  constructor(code: SharedLoginErrorCode, message: string) {
    super(message);
    this.name = 'SharedLoginError';
    this.code = code;
  }
}

export class SharedLoginUnavailableError extends SharedLoginError {
  constructor(message = 'Shared login signer is unavailable.') {
    super('BRIDGE_UNAVAILABLE', message);
    this.name = 'SharedLoginUnavailableError';
  }
}

export function isSharedLoginUnavailableError(error: unknown): error is SharedLoginUnavailableError {
  return error instanceof SharedLoginError && (
    error.code === 'BRIDGE_UNAVAILABLE' || error.code === 'BRIDGE_TIMEOUT'
  );
}

export function normalizeSharedLoginPubkey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return HEX_PUBKEY_PATTERN.test(trimmed) ? trimmed : null;
}

const SHARED_LOGIN_SECRET_KEY_BECH32_RE = /(?:nsec1|ncryptsec1)/i;
const SHARED_LOGIN_SECRET_KEY_HEX_TOKEN_RE = /(?:^|\s)[0-9a-f]{64}(?:\s|$)/i;

function containsSecretKeyInSharedLoginName(value: string): boolean {
  return SHARED_LOGIN_SECRET_KEY_BECH32_RE.test(value) || SHARED_LOGIN_SECRET_KEY_HEX_TOKEN_RE.test(value);
}

export function normalizeSharedLoginName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
  if (!trimmed || containsSecretKeyInSharedLoginName(trimmed)) return undefined;
  return trimmed;
}

export function normalizeSharedLoginMethod(value: unknown): SharedLoginAccountMethod {
  if (value === 'nip46' || value === 'extension') return value;
  return 'nsec';
}

function parseSharedLoginBunkerConnection(value: string): { pubkey: string; relays: string[]; secret: string | null } | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const hostname = url.hostname.toLowerCase();
  if (
    url.protocol !== 'bunker:'
    || !HEX_PUBKEY_PATTERN.test(hostname)
    || (url.pathname && url.pathname !== '/')
    || url.username
    || url.password
    || url.port
    || url.hash
  ) {
    return null;
  }
  const rawRelays = url.searchParams.getAll('relay');
  const relays: string[] = [];
  const seen = new Set<string>();
  for (const entry of rawRelays) {
    let relayUrl: URL;
    try {
      relayUrl = new URL(entry);
    } catch {
      return null;
    }
    if (!['wss:', 'ws:'].includes(relayUrl.protocol) || relayUrl.username || relayUrl.password || relayUrl.hash) {
      return null;
    }
    const canonical = relayUrl.toString();
    if (!seen.has(canonical)) {
      seen.add(canonical);
      relays.push(canonical);
    }
  }
  if (relays.length === 0 || relays.length > 8) return null;
  return {
    pubkey: hostname,
    relays,
    secret: url.searchParams.get('secret'),
  };
}

function formatSecretFreeBunkerUrl(pubkey: string, relays: readonly string[]): string {
  const url = new URL(`bunker://${pubkey}`);
  for (const relay of relays) {
    url.searchParams.append('relay', relay);
  }
  return url.toString();
}

export function normalizeSharedLoginRemoteSignerSession(value: unknown): SharedLoginRemoteSignerSession | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  const pubkey = normalizeSharedLoginPubkey(candidate.pubkey);
  const clientKey = normalizeSharedLoginPubkey(candidate.clientKey);
  if (!pubkey || !clientKey || typeof candidate.connection !== 'string') return null;
  const parsed = parseSharedLoginBunkerConnection(candidate.connection);
  if (!parsed) return null;
  return {
    pubkey,
    connection: formatSecretFreeBunkerUrl(parsed.pubkey, parsed.relays),
    clientKey,
  };
}

export function isSharedLoginRemoteSignerSession(value: unknown): value is SharedLoginRemoteSignerSession {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.pubkey !== 'string'
    || typeof candidate.clientKey !== 'string'
    || typeof candidate.connection !== 'string'
    || !HEX_PUBKEY_PATTERN.test(candidate.pubkey)
    || !HEX_PUBKEY_PATTERN.test(candidate.clientKey)
  ) {
    return false;
  }
  const parsed = parseSharedLoginBunkerConnection(candidate.connection);
  return Boolean(parsed && parsed.secret === null);
}

function decodeSharedLoginSecretKey(rawSecret: string): Uint8Array | null {
  const trimmed = rawSecret.trim();
  if (!trimmed) return null;
  if (HEX_PUBKEY_PATTERN.test(trimmed.toLowerCase())) {
    const hex = trimmed.toLowerCase();
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) {
      bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    try {
      // Validate scalar is in secp256k1 range.
      getPublicKey(bytes);
      return bytes;
    } catch {
      bytes.fill(0);
      return null;
    }
  }
  try {
    const decoded = nip19.decode(trimmed);
    if (decoded.type !== 'nsec') return null;
    return new Uint8Array(decoded.data as Uint8Array);
  } catch {
    return null;
  }
}

function normalizeSignupRequestId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_SIGNUP_REQUEST_ID_LENGTH) return undefined;
  return trimmed;
}

export function normalizeOrigin(value: string): string {
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Shared login origin must use http or https.');
  }
  return parsed.origin;
}

export function getSharedLoginBackupUrl(
  npub?: string | null,
  origin: string = resolveSharedLoginOrigin(),
): string {
  const normalizedOrigin = normalizeOrigin(origin);
  const trimmed = typeof npub === 'string' ? npub.trim() : '';
  if (!trimmed) return `${normalizedOrigin}/`;
  return `${normalizedOrigin}/#backup=${encodeURIComponent(trimmed)}`;
}

export function encodeSharedLoginNpub(pubkey: string): string {
  const normalized = normalizeSharedLoginPubkey(pubkey);
  if (!normalized) {
    throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
  }
  return nip19.npubEncode(normalized);
}

function defaultStorage(): SharedLoginStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Parse ?irisLogin=1 or ?irisLogin=0 from a URL's query string (or hash query string).
 * Returns true for '1', false for '0', or null when absent/unrecognized.
 */
export function parseSharedLoginParam(href: string): boolean | null {
  try {
    const url = new URL(href);
    const fromSearch = url.searchParams.get(IRIS_LOGIN_QUERY_PARAM);
    if (fromSearch === '1') return true;
    if (fromSearch === '0') return false;

    const hashQueryIndex = url.hash.indexOf('?');
    if (hashQueryIndex >= 0) {
      const hashParams = new URLSearchParams(url.hash.slice(hashQueryIndex + 1));
      const fromHash = hashParams.get(IRIS_LOGIN_QUERY_PARAM);
      if (fromHash === '1') return true;
      if (fromHash === '0') return false;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Remove only the irisLogin query parameter while preserving pathname,
 * all other query parameters, and hash routes.
 */
export function stripSharedLoginParamFromUrl(href: string): string {
  try {
    const url = new URL(href);
    let changed = false;
    if (url.searchParams.has(IRIS_LOGIN_QUERY_PARAM)) {
      url.searchParams.delete(IRIS_LOGIN_QUERY_PARAM);
      changed = true;
    }
    let nextHash = url.hash;
    const hashQueryIndex = url.hash.indexOf('?');
    if (hashQueryIndex >= 0) {
      const hashBase = url.hash.slice(0, hashQueryIndex);
      const hashParams = new URLSearchParams(url.hash.slice(hashQueryIndex + 1));
      if (hashParams.has(IRIS_LOGIN_QUERY_PARAM)) {
        hashParams.delete(IRIS_LOGIN_QUERY_PARAM);
        const remaining = hashParams.toString();
        nextHash = remaining ? `${hashBase}?${remaining}` : hashBase;
        changed = true;
      }
    }
    if (!changed) return href;
    const search = url.searchParams.toString();
    return `${url.pathname}${search ? `?${search}` : ''}${nextHash}`;
  } catch {
    return href;
  }
}

let sessionEnabledOverride: boolean | null = null;

function defaultWindowOrigin(): string | null {
  try {
    return typeof window !== 'undefined' && typeof window.location?.origin === 'string'
      ? window.location.origin
      : null;
  } catch {
    return null;
  }
}

export function isDefaultSharedLoginOrigin(
  origin: string | null | undefined = defaultWindowOrigin(),
  allowedOrigins?: readonly string[],
  allowedHtreeApps?: readonly string[],
): boolean {
  if (!origin) return false;
  let normalized: string;
  try {
    normalized = normalizeOrigin(origin);
  } catch {
    return false;
  }
  const effectiveAllowedOrigins = allowedOrigins ?? DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS;
  for (const candidate of effectiveAllowedOrigins) {
    try {
      if (normalizeOrigin(candidate) === normalized) return true;
    } catch {
      // Ignore invalid allowlist entry.
    }
  }
  if (allowedOrigins === undefined || allowedHtreeApps !== undefined) {
    const localHtree = parseLocalHtreeAppOrigin(normalized);
    if (localHtree && localHtree.app !== DEFAULT_SHARED_LOGIN_HTREE_APP) {
      return normalizeAllowedHtreeApps(allowedHtreeApps).has(localHtree.app);
    }
  }
  return false;
}

export interface SharedLoginEnabledOptions {
  origin?: string | null;
  allowedOrigins?: readonly string[];
  defaultEnabled?: boolean;
}

export function isSharedLoginEnabled(
  storage: SharedLoginStorage | null = defaultStorage(),
  options: SharedLoginEnabledOptions = {},
): boolean {
  if (storage) {
    try {
      const stored = storage.getItem(IRIS_LOGIN_ENABLED_STORAGE_KEY);
      if (stored === '1') return true;
      if (stored === '0') return false;
    } catch {
      if (sessionEnabledOverride !== null) return sessionEnabledOverride;
    }
  } else if (sessionEnabledOverride !== null) {
    return sessionEnabledOverride;
  }
  if (typeof options.defaultEnabled === 'boolean') {
    return options.defaultEnabled;
  }
  return isDefaultSharedLoginOrigin(options.origin, options.allowedOrigins);
}

export interface ApplySharedLoginFlagOptions {
  href?: string;
  storage?: SharedLoginStorage | null;
  replaceUrl?: (nextRelativeUrl: string) => void;
  stripParam?: boolean;
  origin?: string | null;
  allowedOrigins?: readonly string[];
  defaultEnabled?: boolean;
}

export interface ApplySharedLoginFlagResult {
  enabled: boolean;
  flagFromUrl: boolean | null;
  changed: boolean;
}

export function applySharedLoginFlag(
  options: ApplySharedLoginFlagOptions = {},
): ApplySharedLoginFlagResult {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const href = options.href ?? (typeof window !== 'undefined' ? window.location.href : '');
  let origin = options.origin;
  if (origin === undefined && href) {
    try {
      origin = new URL(href).origin;
    } catch {
      origin = null;
    }
  }
  const enabledOptions: SharedLoginEnabledOptions = {
    origin,
    allowedOrigins: options.allowedOrigins,
    defaultEnabled: options.defaultEnabled,
  };
  const previous = isSharedLoginEnabled(storage, enabledOptions);
  const flagFromUrl = href ? parseSharedLoginParam(href) : null;

  let persisted = false;
  if (flagFromUrl !== null) {
    try {
      if (storage) {
        storage.setItem(IRIS_LOGIN_ENABLED_STORAGE_KEY, flagFromUrl ? '1' : '0');
        persisted = true;
        sessionEnabledOverride = null;
      } else {
        sessionEnabledOverride = flagFromUrl;
      }
    } catch {
      persisted = false;
      sessionEnabledOverride = flagFromUrl;
    }

    if (options.stripParam !== false && persisted && href) {
      const stripped = stripSharedLoginParamFromUrl(href);
      if (stripped !== href) {
        if (options.replaceUrl) {
          options.replaceUrl(stripped);
        } else if (typeof window !== 'undefined' && typeof window.history?.replaceState === 'function') {
          try {
            window.history.replaceState(window.history.state, '', stripped);
          } catch {
            // Leave URL intact if replaceState is unavailable.
          }
        }
      }
    }
  }

  const enabled = flagFromUrl !== null ? flagFromUrl : previous;
  return {
    enabled,
    flagFromUrl,
    changed: enabled !== previous,
  };
}

export function readSharedLoginSelection(
  storage: SharedLoginStorage | null = defaultStorage(),
): SharedLoginSelection | null {
  try {
    const raw = storage?.getItem(IRIS_LOGIN_SELECTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.kind === 'signed_out') return { kind: 'signed_out' };
    if (parsed.kind === 'local') {
      const pubkey = normalizeSharedLoginPubkey(parsed.pubkey);
      return pubkey ? { kind: 'local', pubkey } : null;
    }
    if (parsed.kind === 'shared') {
      const pubkey = normalizeSharedLoginPubkey(parsed.pubkey);
      if (!pubkey) return null;
      const name = normalizeSharedLoginName(parsed.name);
      return name ? { kind: 'shared', pubkey, name } : { kind: 'shared', pubkey };
    }
    return null;
  } catch {
    return null;
  }
}

export function readSharedLoginSelectionUpdatedAt(
  storage: SharedLoginStorage | null = defaultStorage(),
): number {
  try {
    const raw = storage?.getItem(IRIS_LOGIN_SELECTION_UPDATED_AT_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function writeSharedLoginSelection(
  selection: SharedLoginSelection | null,
  storage: SharedLoginStorage | null = defaultStorage(),
  options: { updatedAt?: number; preserveTimestamp?: boolean } = {},
): void {
  try {
    if (!storage) return;
    if (!selection) {
      storage.removeItem(IRIS_LOGIN_SELECTION_STORAGE_KEY);
      storage.removeItem(IRIS_LOGIN_SELECTION_UPDATED_AT_STORAGE_KEY);
      return;
    }
    const stamp = () => {
      if (options.preserveTimestamp) return;
      const ts = typeof options.updatedAt === 'number' && Number.isFinite(options.updatedAt) && options.updatedAt >= 0
        ? options.updatedAt
        : Date.now();
      storage.setItem(IRIS_LOGIN_SELECTION_UPDATED_AT_STORAGE_KEY, String(ts));
    };
    if (selection.kind === 'signed_out') {
      storage.setItem(IRIS_LOGIN_SELECTION_STORAGE_KEY, JSON.stringify({ kind: 'signed_out' }));
      stamp();
      return;
    }
    const pubkey = normalizeSharedLoginPubkey(selection.pubkey);
    if (!pubkey) return;
    const payload = selection.kind === 'shared'
      ? { kind: 'shared', pubkey, ...(normalizeSharedLoginName(selection.name) ? { name: normalizeSharedLoginName(selection.name) } : {}) }
      : { kind: 'local', pubkey };
    storage.setItem(IRIS_LOGIN_SELECTION_STORAGE_KEY, JSON.stringify(payload));
    stamp();
  } catch {
    // Selection persistence is best-effort if storage is denied.
  }
}

export function sanitizeSharedLoginEventDraft(
  draft: unknown,
  expectedPubkey?: string,
): EventTemplate {
  if (!draft || typeof draft !== 'object') {
    throw new SharedLoginError('INVALID_EVENT', 'Event draft must be an object.');
  }
  const candidate = draft as Record<string, unknown>;
  if (typeof candidate.kind !== 'number' || !Number.isSafeInteger(candidate.kind) || candidate.kind < 0) {
    throw new SharedLoginError('INVALID_EVENT', 'Event draft kind must be a non-negative integer.');
  }
  if (typeof candidate.content !== 'string') {
    throw new SharedLoginError('INVALID_EVENT', 'Event draft content must be a string.');
  }
  if (
    typeof candidate.created_at !== 'number'
    || !Number.isSafeInteger(candidate.created_at)
    || candidate.created_at < 0
  ) {
    throw new SharedLoginError('INVALID_EVENT', 'Event draft created_at must be a non-negative integer.');
  }
  if (!Array.isArray(candidate.tags)) {
    throw new SharedLoginError('INVALID_EVENT', 'Event draft tags must be an array.');
  }
  const tags: string[][] = [];
  for (const tag of candidate.tags) {
    if (!Array.isArray(tag) || !tag.every((item) => typeof item === 'string')) {
      throw new SharedLoginError('INVALID_EVENT', 'Event draft tags must contain string arrays.');
    }
    tags.push([...tag]);
  }
  if (candidate.pubkey !== undefined) {
    const draftPubkey = normalizeSharedLoginPubkey(candidate.pubkey);
    if (!draftPubkey) {
      throw new SharedLoginError('INVALID_EVENT', 'Event draft pubkey must be a 64-char hex pubkey.');
    }
    if (expectedPubkey && draftPubkey !== expectedPubkey) {
      throw new SharedLoginError('INVALID_EVENT', 'Event draft pubkey does not match selected profile.');
    }
  }
  return {
    kind: candidate.kind,
    content: candidate.content,
    created_at: candidate.created_at,
    tags,
  };
}

function tagsEqual(left: readonly string[][], right: readonly string[][]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i].length !== right[i].length) return false;
    for (let j = 0; j < left[i].length; j += 1) {
      if (left[i][j] !== right[i][j]) return false;
    }
  }
  return true;
}

export function verifySharedLoginSignedEvent(
  rawEvent: unknown,
  expectedPubkey: string,
  expectedDraft: EventTemplate,
): Event {
  const normalizedExpected = normalizeSharedLoginPubkey(expectedPubkey);
  if (!normalizedExpected) {
    throw new SharedLoginError('INVALID_EVENT', 'Expected pubkey must be 64-char hex.');
  }
  if (!rawEvent || typeof rawEvent !== 'object') {
    throw new SharedLoginError('INVALID_EVENT', 'Signer returned an invalid event.');
  }
  const candidate = rawEvent as Record<string, unknown>;
  if (
    typeof candidate.id !== 'string'
    || typeof candidate.pubkey !== 'string'
    || typeof candidate.sig !== 'string'
    || typeof candidate.kind !== 'number'
    || typeof candidate.content !== 'string'
    || typeof candidate.created_at !== 'number'
    || !Array.isArray(candidate.tags)
  ) {
    throw new SharedLoginError('INVALID_EVENT', 'Signer returned an incomplete event.');
  }
  const tags: string[][] = [];
  for (const tag of candidate.tags) {
    if (!Array.isArray(tag) || !tag.every((item) => typeof item === 'string')) {
      throw new SharedLoginError('INVALID_EVENT', 'Signer returned invalid event tags.');
    }
    tags.push([...tag]);
  }
  // Construct a fresh plain object so cached nostr-tools verification symbols cannot bypass verifyEvent.
  const plain: Event = {
    id: candidate.id,
    pubkey: candidate.pubkey.toLowerCase(),
    sig: candidate.sig,
    kind: candidate.kind,
    content: candidate.content,
    created_at: candidate.created_at,
    tags,
  };
  if (plain.pubkey !== normalizedExpected) {
    throw new SharedLoginError('INVALID_EVENT', 'Signed event pubkey does not match selected profile.');
  }
  if (
    plain.kind !== expectedDraft.kind
    || plain.content !== expectedDraft.content
    || plain.created_at !== expectedDraft.created_at
    || !tagsEqual(plain.tags, expectedDraft.tags)
  ) {
    throw new SharedLoginError('INVALID_EVENT', 'Signed event payload does not match requested draft.');
  }
  if (!verifyEvent(plain)) {
    throw new SharedLoginError('INVALID_EVENT', 'Signed event failed signature verification.');
  }
  return plain;
}

function verifyAccountProfile(raw: unknown, pubkey: string): Event {
  const event = raw as Event;
  if (event?.kind !== 0 || typeof event.content !== 'string' || event.content.length > 65536
    || !Number.isSafeInteger(event.created_at) || event.created_at < 0) {
    throw new SharedLoginError('INVALID_EVENT', 'Expected a signed Nostr profile.');
  }
  return verifySharedLoginSignedEvent(event, pubkey, event);
}

function parseSharedLoginAccount(value: unknown): SharedLoginAccount | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  const pubkey = normalizeSharedLoginPubkey(candidate.pubkey);
  if (!pubkey) return null;
  const npub = nip19.npubEncode(pubkey);
  if (typeof candidate.npub === 'string' && candidate.npub !== npub) return null;
  const createdAt = typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
    ? candidate.createdAt
    : Date.now();
  const name = normalizeSharedLoginName(candidate.name);
  const method = candidate.method === 'nip46' || candidate.method === 'extension' || candidate.method === 'nsec'
    ? candidate.method
    : undefined;
  return {
    pubkey,
    npub,
    ...(method ? { method } : {}),
    ...(name ? { name } : {}),
    createdAt,
  };
}

function parseSharedLoginSession(value: unknown): SharedLoginSession | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  const rawAccounts = Array.isArray(candidate.accounts) ? candidate.accounts : [];
  const accounts = rawAccounts
    .map((entry) => parseSharedLoginAccount(entry))
    .filter((entry): entry is SharedLoginAccount => Boolean(entry));
  const status = candidate.status === 'signed_out' ? 'signed_out' : 'active';
  const rawActive = candidate.activeAccount ? parseSharedLoginAccount(candidate.activeAccount) : null;
  const activeAccount = status === 'active'
    ? (rawActive ? accounts.find((item) => item.pubkey === rawActive.pubkey) ?? rawActive : null)
    : null;
  const updatedAt = typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt) && candidate.updatedAt >= 0
    ? candidate.updatedAt
    : 0;
  return {
    status: activeAccount ? 'active' : 'signed_out',
    activeAccount,
    accounts,
    updatedAt,
  };
}

export interface SharedLoginRefRecord {
  accountPubkey: string;
  namespace: string;
  writerOrigin: string;
  rootHash: string;
  source: string;
  graphRoot?: string;
  digest: string;
  bytesSha256: string;
  byteLength: number;
  chunkCount: number;
  updatedAt: number;
}

export interface SharedLoginRefFallbackInput {
  source: string;
  graphRoot?: string;
  digest: string;
  bytesSha256: string;
  updatedAt: number;
  bytes: Uint8Array | ArrayBuffer;
}

export interface SharedLoginRefPutInput {
  accountPubkey: string;
  namespace: string;
  writerOrigin?: string;
  rootHash: string;
  source: string;
  graphRoot?: string;
  digest: string;
  bytesSha256: string;
  byteLength: number;
  chunkCount: number;
  updatedAt: number;
  blockHashes?: string[];
  fallback?: SharedLoginRefFallbackInput;
}

export interface SharedLoginStoreBackend {
  blockHas(hash: string): Promise<boolean>;
  blockGet(hash: string): Promise<ArrayBuffer | null>;
  blockPut(hash: string, bytes: Uint8Array | ArrayBuffer): Promise<boolean>;
  blockDelete(hash: string): Promise<boolean>;
  listRefs(accountPubkey: string, namespace: string): Promise<SharedLoginRefRecord[]>;
  putRef(input: SharedLoginRefPutInput & { writerOrigin: string }): Promise<SharedLoginRefRecord | null>;
}

export interface SharedLoginPostMessageStoreStats {
  bytesSent: number;
  bytesReceived: number;
  blocksPut: number;
  blocksGet: number;
  blocksSkipped: number;
}

/**
 * Structural @hashtree/core Store implementation backed by login.iris.to/bridge.
 */
export interface SharedLoginPostMessageStore {
  put(hash: Uint8Array, data: Uint8Array): Promise<boolean>;
  get(hash: Uint8Array): Promise<Uint8Array | null>;
  has(hash: Uint8Array): Promise<boolean>;
  delete(hash: Uint8Array): Promise<boolean>;
  readonly stats: SharedLoginPostMessageStoreStats;
  readonly writtenHashes: ReadonlySet<string>;
}

function normalizeBlobNamespace(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return BLOB_NAMESPACE_PATTERN.test(trimmed) ? trimmed : null;
}

function normalizeBlobSource(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_BLOB_SOURCE_LENGTH ? trimmed : null;
}

function toBoundedBlobBytes(value: unknown, maxBytes: number): Uint8Array | null {
  if (ArrayBuffer.isView(value) && value.byteLength > 0 && value.byteLength <= maxBytes) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer && value.byteLength > 0 && value.byteLength <= maxBytes) {
    return new Uint8Array(value);
  }
  return null;
}

function toTransferableArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function hashBytesToHex(hash: Uint8Array): string {
  let out = '';
  for (let i = 0; i < hash.length; i += 1) {
    out += hash[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function parseSharedLoginRefRecord(raw: unknown): SharedLoginRefRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  const accountPubkey = normalizeSharedLoginPubkey(candidate.accountPubkey);
  const namespace = normalizeBlobNamespace(candidate.namespace);
  const rootHash = normalizeSharedLoginPubkey(candidate.rootHash);
  const source = normalizeBlobSource(candidate.source);
  const digest = normalizeSharedLoginPubkey(candidate.digest);
  const bytesSha256 = normalizeSharedLoginPubkey(candidate.bytesSha256);
  const graphRoot = candidate.graphRoot !== undefined
    ? normalizeSharedLoginPubkey(candidate.graphRoot)
    : undefined;
  let writerOrigin: string | null = null;
  if (typeof candidate.writerOrigin === 'string') {
    try {
      writerOrigin = normalizeOrigin(candidate.writerOrigin);
    } catch {
      writerOrigin = null;
    }
  }
  if (
    !accountPubkey
    || !namespace
    || !writerOrigin
    || !rootHash
    || !source
    || !digest
    || !bytesSha256
    || (candidate.graphRoot !== undefined && !graphRoot)
    || typeof candidate.byteLength !== 'number'
    || !Number.isSafeInteger(candidate.byteLength)
    || candidate.byteLength <= 0
    || candidate.byteLength > MAX_SHARED_LOGIN_REF_BYTES
  ) {
    return null;
  }
  const chunkCount = typeof candidate.chunkCount === 'number'
    && Number.isSafeInteger(candidate.chunkCount)
    && candidate.chunkCount > 0
    ? candidate.chunkCount
    : 1;
  const updatedAt = typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
    ? candidate.updatedAt
    : 0;
  return {
    accountPubkey,
    namespace,
    writerOrigin,
    rootHash,
    source,
    ...(graphRoot ? { graphRoot } : {}),
    digest,
    bytesSha256,
    byteLength: candidate.byteLength,
    chunkCount,
    updatedAt,
  };
}

export type SharedLoginBridgeMethod =
  | 'ping'
  | 'listAccounts'
  | 'getSession'
  | 'createAccount'
  | 'importNsec'
  | 'importRemoteSigner'
  | 'registerExtensionAccount'
  | 'setActiveAccount'
  | 'removeAccount'
  | 'signOut'
  | 'updateAccountMetadata'
  | 'getPublicKey'
  | 'signEvent'
  | 'nip44Encrypt'
  | 'nip44Decrypt'
  | 'blockHas'
  | 'blockGet'
  | 'blockPut'
  | 'blockDelete'
  | 'listRefs'
  | 'putRef';

export interface SharedLoginBridgeRequest {
  protocol: typeof SHARED_LOGIN_PROTOCOL;
  id: string;
  method: SharedLoginBridgeMethod;
  params?: Record<string, unknown>;
}

export type SharedLoginBridgeResponse =
  | {
      protocol: typeof SHARED_LOGIN_PROTOCOL;
      id: string;
      ok: true;
      result: Record<string, unknown>;
    }
  | {
      protocol: typeof SHARED_LOGIN_PROTOCOL;
      id: string;
      ok: false;
      error: { code: SharedLoginErrorCode; message: string };
    };

export interface SharedLoginClientOptions {
  origin?: string;
  bridgePath?: string;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
  remoteSignerTimeoutMs?: number;
  extensionWaitMs?: number;
  nip07?: LocalNip07Extension | (() => LocalNip07Extension | null | undefined) | null;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  doc?: Pick<Document, 'createElement' | 'body' | 'documentElement'>;
}

export interface SharedLoginClient {
  readonly origin: string;
  ping(options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<boolean>;
  listAccounts(options?: {
    includeExtension?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<SharedLoginAccount[]>;
  getSession(options?: {
    includeExtension?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<SharedLoginSession>;
  createAccount(options?: {
    name?: string;
    signupRequestId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<SharedLoginAccount>;
  importNsec(
    nsec: string,
    options?: {
      name?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<SharedLoginAccount>;
  importRemoteSignerSession(
    session: SharedLoginRemoteSignerSession,
    options?: {
      name?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<SharedLoginAccount>;
  registerExtensionAccount(
    input: string | { pubkey: string; name?: string },
    options?: {
      name?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<SharedLoginAccount>;
  setActiveAccount(
    pubkey: string,
    options?: {
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<SharedLoginSession>;
  removeAccount(
    pubkey: string,
    options?: {
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<{ removed: boolean; session: SharedLoginSession }>;
  signOut(options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<SharedLoginSession>;
  updateAccountMetadata(
    pubkey: string,
    metadata: { name?: string; profileEvent?: Event },
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<SharedLoginAccount>;
  getPublicKey(expectedPubkey: string, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<string>;
  signEvent(
    expectedPubkey: string,
    draft: EventTemplate,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<Event>;
  nip44Encrypt(
    expectedPubkey: string,
    recipientPubkey: string,
    plaintext: string,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<string>;
  nip44Decrypt(
    expectedPubkey: string,
    senderPubkey: string,
    ciphertext: string,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<string>;
  createNip07Signer(expectedPubkey: string): SharedLoginNip07Signer;
  createEventSigner(expectedPubkey: string): SharedLoginEventSigner;
  blockHas(
    hashHex: string,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<boolean>;
  blockGet(
    hashHex: string,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<Uint8Array | null>;
  blockPut(
    hashHex: string,
    bytes: Uint8Array | ArrayBuffer,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<boolean>;
  blockDelete(
    hashHex: string,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<boolean>;
  listRefs(
    accountPubkey: string,
    namespace: string,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<SharedLoginRefRecord[]>;
  putRef(
    input: SharedLoginRefPutInput,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<{ stored: boolean; ref: SharedLoginRefRecord | null }>;
  createPostMessageStore(options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }): SharedLoginPostMessageStore;
  destroy(): void;
}

function nextRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function resolveGlobalNip07(): LocalNip07Extension | null {
  try {
    if (typeof window === 'undefined') return null;
    const candidate = (window as unknown as { nostr?: unknown }).nostr as Partial<LocalNip07Extension> | undefined;
    if (candidate && typeof candidate.getPublicKey === 'function' && typeof candidate.signEvent === 'function') {
      return candidate as LocalNip07Extension;
    }
    return null;
  } catch {
    return null;
  }
}

export function createSharedLoginClient(options: SharedLoginClientOptions = {}): SharedLoginClient {
  const origin = normalizeOrigin(options.origin ?? resolveSharedLoginOrigin());
  const bridgePath = options.bridgePath ?? DEFAULT_SHARED_LOGIN_BRIDGE_PATH;
  const bridgeUrl = new URL(bridgePath, origin).toString();
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const remoteSignerTimeoutMs = options.remoteSignerTimeoutMs ?? DEFAULT_REMOTE_SIGNER_REQUEST_TIMEOUT_MS;
  const extensionWaitMs = options.extensionWaitMs ?? DEFAULT_EXTENSION_WAIT_MS;
  const accountMethods = new Map<string, SharedLoginAccountMethod>();
  let methodLookupPromise: Promise<void> | null = null;

  function resolveNip07(): LocalNip07Extension | null {
    if (options.nip07 === null) return null;
    if (typeof options.nip07 === 'function') {
      const candidate = options.nip07();
      return candidate && typeof candidate.getPublicKey === 'function' && typeof candidate.signEvent === 'function'
        ? candidate
        : null;
    }
    if (options.nip07) return options.nip07;
    return resolveGlobalNip07();
  }

  async function waitForLocalNip07(signal?: AbortSignal): Promise<LocalNip07Extension | null> {
    const immediate = resolveNip07();
    if (immediate || options.nip07 === null || extensionWaitMs <= 0) return immediate;
    const deadline = Date.now() + extensionWaitMs;
    while (Date.now() < deadline) {
      if (signal?.aborted) return null;
      await new Promise((resolve) => setTimeout(resolve, 50));
      const found = resolveNip07();
      if (found) return found;
    }
    return resolveNip07();
  }

  function cacheAccountMethod(account: SharedLoginAccount): void {
    accountMethods.set(account.pubkey, normalizeSharedLoginMethod(account.method));
  }

  function cacheAccountList(accounts: readonly SharedLoginAccount[]): void {
    for (const account of accounts) {
      cacheAccountMethod(account);
    }
  }

  let iframe: HTMLIFrameElement | null = null;
  let frameWindow: Window | null = null;
  let connectPromise: Promise<void> | null = null;
  let connected = false;
  let destroyed = false;

  const pending = new Map<string, {
    resolve: (result: Record<string, unknown>) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    abortCleanup?: () => void;
  }>();

  function hostWindow(): Pick<Window, 'addEventListener' | 'removeEventListener'> | null {
    if (options.win) return options.win;
    return typeof window !== 'undefined' ? window : null;
  }

  function hostDocument(): Pick<Document, 'createElement' | 'body' | 'documentElement'> | null {
    if (options.doc) return options.doc;
    return typeof document !== 'undefined' ? document : null;
  }

  let listening = false;

  function handleMessage(event: MessageEvent): void {
    // Enforce exact origin AND exact iframe sending window.
    if (event.origin !== origin) return;
    const expectedWindow = iframe?.contentWindow ?? frameWindow;
    if (!expectedWindow || event.source !== expectedWindow) return;
    const data = event.data as Partial<SharedLoginBridgeResponse> | null;
    if (!data || typeof data !== 'object' || data.protocol !== SHARED_LOGIN_PROTOCOL) return;
    if (typeof data.id !== 'string') return;
    const waiter = pending.get(data.id);
    if (!waiter) return;
    pending.delete(data.id);
    clearTimeout(waiter.timer);
    waiter.abortCleanup?.();
    if (data.ok === true && data.result && typeof data.result === 'object') {
      waiter.resolve(data.result);
    } else if (data.ok === false && data.error && typeof data.error === 'object') {
      const code = typeof data.error.code === 'string'
        ? data.error.code as SharedLoginErrorCode
        : 'SIGNING_FAILED';
      const message = typeof data.error.message === 'string'
        ? data.error.message
        : 'Shared login request failed.';
      waiter.reject(new SharedLoginError(code, message));
    } else {
      waiter.reject(new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid response.'));
    }
  }

  function rejectAllPending(error: Error): void {
    for (const [id, waiter] of pending) {
      pending.delete(id);
      clearTimeout(waiter.timer);
      waiter.abortCleanup?.();
      waiter.reject(error);
    }
  }

  function teardownFrame(reason?: Error): void {
    connected = false;
    connectPromise = null;
    frameWindow = null;
    if (iframe) {
      iframe.onload = null;
      iframe.onerror = null;
      iframe.remove();
      iframe = null;
    }
    if (listening) {
      hostWindow()?.removeEventListener('message', handleMessage);
      listening = false;
    }
    if (reason) {
      rejectAllPending(reason);
    }
  }

  function sendRaw(
    method: SharedLoginBridgeMethod,
    params: Record<string, unknown> | undefined,
    timeoutMs: number,
    signal?: AbortSignal,
    transfer?: Transferable[],
  ): Promise<Record<string, unknown>> {
    if (destroyed) {
      return Promise.reject(new SharedLoginUnavailableError('Shared login client has been closed.'));
    }
    if (signal?.aborted) {
      return Promise.reject(new SharedLoginError('ABORTED', 'Shared login request cancelled.'));
    }
    const targetWindow = iframe?.contentWindow ?? frameWindow;
    if (!targetWindow) {
      return Promise.reject(new SharedLoginUnavailableError('Shared login bridge frame is not mounted.'));
    }
    const id = nextRequestId();
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending.delete(id)) return;
        abortCleanup?.();
        reject(new SharedLoginError('BRIDGE_TIMEOUT', 'Shared login signer timed out.'));
      }, timeoutMs);

      let abortCleanup: (() => void) | undefined;
      if (signal) {
        const onAbort = () => {
          if (!pending.delete(id)) return;
          clearTimeout(timer);
          reject(new SharedLoginError('ABORTED', 'Shared login request cancelled.'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        abortCleanup = () => signal.removeEventListener('abort', onAbort);
      }

      pending.set(id, { resolve, reject, timer, abortCleanup });

      const message: SharedLoginBridgeRequest = {
        protocol: SHARED_LOGIN_PROTOCOL,
        id,
        method,
        ...(params ? { params } : {}),
      };
      try {
        if (transfer && transfer.length > 0) {
          targetWindow.postMessage(message, origin, transfer);
        } else {
          targetWindow.postMessage(message, origin);
        }
      } catch {
        if (pending.delete(id)) {
          clearTimeout(timer);
          abortCleanup?.();
          reject(new SharedLoginUnavailableError('Could not reach shared login bridge.'));
        }
      }
    });
  }

  function isFrameAlive(): boolean {
    if (!iframe) return false;
    if ('isConnected' in iframe && iframe.isConnected === false) return false;
    return Boolean(iframe.contentWindow);
  }

  async function ensureConnected(timeoutMs = connectTimeoutMs, signal?: AbortSignal): Promise<void> {
    if (destroyed) {
      throw new SharedLoginUnavailableError('Shared login client has been closed.');
    }
    if (signal?.aborted) {
      throw new SharedLoginError('ABORTED', 'Shared login request cancelled.');
    }
    if (connected && isFrameAlive()) {
      return;
    }
    if (iframe && !isFrameAlive()) {
      teardownFrame();
    }
    if (!connectPromise) {
      connectPromise = (async () => {
        const win = hostWindow();
        const doc = hostDocument();
        if (!win || !doc) {
          throw new SharedLoginUnavailableError('Shared login requires a browser document.');
        }
        const parent = doc.body ?? doc.documentElement;
        if (!parent) {
          throw new SharedLoginUnavailableError('Document is not ready for shared login.');
        }

        if (!listening) {
          win.addEventListener('message', handleMessage);
          listening = true;
        }

        const frame = doc.createElement('iframe');
        frame.src = bridgeUrl;
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        frame.title = 'Iris shared login';
        frame.style.display = 'none';
        frame.style.width = '0';
        frame.style.height = '0';
        frame.style.border = '0';
        frame.style.position = 'fixed';

        iframe = frame;

        let loadFailed = false;
        const loadPromise = new Promise<void>((resolve, reject) => {
          frame.onload = () => resolve();
          frame.onerror = () => {
            loadFailed = true;
            reject(new SharedLoginUnavailableError('Shared login bridge failed to load.'));
          };
        });

        parent.appendChild(frame);
        frameWindow = frame.contentWindow;

        const deadline = Date.now() + timeoutMs;
        let lastError: Error = new SharedLoginUnavailableError('Shared login bridge did not respond.');

        // Wait for iframe load (bounded by connect timeout), then probe with ping.
        let loadTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          await Promise.race([
            loadPromise,
            new Promise<void>((_, reject) => {
              loadTimer = setTimeout(() => {
                reject(new SharedLoginUnavailableError('Shared login bridge timed out while loading.'));
              }, timeoutMs);
            }),
          ]);
        } finally {
          if (loadTimer !== null) clearTimeout(loadTimer);
        }

        if (loadFailed || destroyed || iframe !== frame) {
          throw new SharedLoginUnavailableError('Shared login bridge could not be loaded.');
        }

        frameWindow = frame.contentWindow;
        while (Date.now() < deadline && !destroyed && iframe === frame) {
          const remaining = Math.max(150, Math.min(800, deadline - Date.now()));
          try {
            await sendRaw('ping', undefined, remaining);
            connected = true;
            return;
          } catch (error) {
            lastError = error instanceof Error ? error : new SharedLoginUnavailableError();
            if (Date.now() + 80 >= deadline) break;
            await new Promise((resolve) => setTimeout(resolve, 80));
          }
        }
        throw lastError instanceof SharedLoginError
          ? lastError
          : new SharedLoginUnavailableError(lastError.message);
      })().catch((error) => {
        const failure = error instanceof SharedLoginError
          ? error
          : new SharedLoginUnavailableError(error instanceof Error ? error.message : undefined);
        teardownFrame(failure);
        throw failure;
      });
    }

    if (!signal) {
      await connectPromise;
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(new SharedLoginError('ABORTED', 'Shared login request cancelled.'));
      signal.addEventListener('abort', onAbort, { once: true });
      connectPromise!.then(
        () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
        (error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  async function request(
    method: SharedLoginBridgeMethod,
    params?: Record<string, unknown>,
    optionsArg: { signal?: AbortSignal; timeoutMs?: number; transfer?: Transferable[] } = {},
  ): Promise<Record<string, unknown>> {
    const timeoutMs = optionsArg.timeoutMs ?? requestTimeoutMs;
    await ensureConnected(Math.min(connectTimeoutMs, timeoutMs), optionsArg.signal);
    return sendRaw(method, params, timeoutMs, optionsArg.signal, optionsArg.transfer);
  }

  async function resolveKnownMethod(
    normalizedPubkey: string,
    optionsArg: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<SharedLoginAccountMethod> {
    const cached = accountMethods.get(normalizedPubkey);
    if (cached) return cached;
    if (!methodLookupPromise) {
      methodLookupPromise = request(
        'listAccounts',
        { includeExtension: options.nip07 !== null },
        { signal: optionsArg.signal, timeoutMs: Math.min(optionsArg.timeoutMs ?? requestTimeoutMs, requestTimeoutMs) },
      )
        .then((result) => {
          if (Array.isArray(result.accounts)) {
            const parsed = result.accounts
              .map((entry) => parseSharedLoginAccount(entry))
              .filter((entry): entry is SharedLoginAccount => Boolean(entry));
            cacheAccountList(parsed);
          }
        })
        .catch(() => {
          // Fall back to direct bridge call below so caller receives the exact bridge error.
        })
        .finally(() => {
          methodLookupPromise = null;
        });
    }
    await methodLookupPromise;
    return accountMethods.get(normalizedPubkey) ?? 'nsec';
  }

  async function requireMatchingLocalNip07(
    normalizedExpected: string,
    signal?: AbortSignal,
  ): Promise<LocalNip07Extension> {
    const extension = await waitForLocalNip07(signal);
    if (!extension) {
      throw new SharedLoginError('SIGNING_FAILED', 'Browser extension (window.nostr) is not available.');
    }
    let rawPubkey: string;
    try {
      rawPubkey = await extension.getPublicKey();
    } catch {
      throw new SharedLoginError('SIGNING_FAILED', 'Browser extension rejected public key request.');
    }
    const actualPubkey = normalizeSharedLoginPubkey(rawPubkey);
    if (!actualPubkey || actualPubkey !== normalizedExpected) {
      throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Browser extension is switched to a different Nostr account.');
    }
    return extension;
  }

  async function filterExtensionAccountsForLocalBrowser(
    accounts: SharedLoginAccount[],
    explicitIncludeExtension: boolean | undefined,
    signal?: AbortSignal,
  ): Promise<{ accounts: SharedLoginAccount[]; hasLocalExtension: boolean }> {
    const hasExtensionAccount = accounts.some((account) => account.method === 'extension');
    if (!hasExtensionAccount) {
      return { accounts, hasLocalExtension: Boolean(resolveNip07()) };
    }
    if (explicitIncludeExtension === true) {
      return { accounts, hasLocalExtension: Boolean(resolveNip07()) };
    }
    const extension = await waitForLocalNip07(signal);
    if (extension) {
      return { accounts, hasLocalExtension: true };
    }
    return {
      accounts: accounts.filter((account) => account.method !== 'extension'),
      hasLocalExtension: false,
    };
  }

  const client: SharedLoginClient = {
    origin,

    async ping(optionsArg = {}): Promise<boolean> {
      try {
        await ensureConnected(optionsArg.timeoutMs ?? connectTimeoutMs, optionsArg.signal);
        await sendRaw('ping', undefined, optionsArg.timeoutMs ?? connectTimeoutMs, optionsArg.signal);
        return true;
      } catch {
        return false;
      }
    },

    async listAccounts(optionsArg = {}): Promise<SharedLoginAccount[]> {
      const requestIncludeExtension = optionsArg.includeExtension ?? (options.nip07 !== null);
      const result = await request(
        'listAccounts',
        requestIncludeExtension ? { includeExtension: true } : undefined,
        optionsArg,
      );
      const raw = result.accounts;
      if (!Array.isArray(raw)) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid account list.');
      }
      const parsed = raw
        .map((entry) => parseSharedLoginAccount(entry))
        .filter((entry): entry is SharedLoginAccount => Boolean(entry));
      cacheAccountList(parsed);
      const filtered = await filterExtensionAccountsForLocalBrowser(
        parsed,
        optionsArg.includeExtension,
        optionsArg.signal,
      );
      return filtered.accounts;
    },

    async getSession(optionsArg = {}): Promise<SharedLoginSession> {
      const requestIncludeExtension = optionsArg.includeExtension ?? (options.nip07 !== null);
      const result = await request(
        'getSession',
        requestIncludeExtension ? { includeExtension: true } : undefined,
        optionsArg,
      );
      const session = parseSharedLoginSession(result.session);
      if (!session) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid session.');
      }
      cacheAccountList(session.accounts);
      const filtered = await filterExtensionAccountsForLocalBrowser(
        session.accounts,
        optionsArg.includeExtension,
        optionsArg.signal,
      );
      const activeAccount = session.status === 'active' && session.activeAccount
        ? filtered.accounts.find((entry) => entry.pubkey === session.activeAccount!.pubkey)
          ?? (session.activeAccount.method === 'extension' && !filtered.hasLocalExtension
            ? null
            : session.activeAccount)
        : null;
      return {
        status: session.status === 'signed_out' || !activeAccount ? 'signed_out' : 'active',
        activeAccount,
        accounts: filtered.accounts,
        updatedAt: session.updatedAt,
      };
    },

    async createAccount(optionsArg = {}): Promise<SharedLoginAccount> {
      if (typeof optionsArg.name === 'string' && containsSecretKeyInSharedLoginName(optionsArg.name)) {
        throw new SharedLoginError('INVALID_REQUEST', 'Profile name cannot contain a secret key.');
      }
      const name = normalizeSharedLoginName(optionsArg.name);
      const signupRequestId = normalizeSignupRequestId(optionsArg.signupRequestId);
      const result = await request(
        'createAccount',
        {
          ...(name ? { name } : {}),
          ...(signupRequestId ? { signupRequestId } : {}),
        },
        optionsArg,
      );
      const account = parseSharedLoginAccount(result.account);
      if (!account) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid created account.');
      }
      cacheAccountMethod(account);
      return account;
    },

    async importNsec(rawSecret, optionsArg = {}): Promise<SharedLoginAccount> {
      if (typeof rawSecret !== 'string' || !rawSecret.trim()) {
        throw new SharedLoginError('INVALID_REQUEST', 'Enter a valid secret key.');
      }
      const name = normalizeSharedLoginName(optionsArg.name);
      const result = await request(
        'importNsec',
        {
          nsec: rawSecret.trim(),
          ...(name ? { name } : {}),
        },
        optionsArg,
      );
      const account = parseSharedLoginAccount(result.account);
      if (!account) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid imported account.');
      }
      cacheAccountMethod(account);
      return account;
    },

    async importRemoteSignerSession(sessionInput, optionsArg = {}): Promise<SharedLoginAccount> {
      const normalizedSession = normalizeSharedLoginRemoteSignerSession(sessionInput);
      if (!normalizedSession) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid remote signer session.');
      }
      const name = normalizeSharedLoginName(optionsArg.name);
      const result = await request(
        'importRemoteSigner',
        {
          session: normalizedSession,
          ...(name ? { name } : {}),
        },
        optionsArg,
      );
      const account = parseSharedLoginAccount(result.account);
      if (!account || account.pubkey !== normalizedSession.pubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid remote signer account.');
      }
      cacheAccountMethod(account);
      return account;
    },

    async registerExtensionAccount(input, optionsArg = {}): Promise<SharedLoginAccount> {
      const rawPubkey = typeof input === 'string' ? input : input?.pubkey;
      const rawName = optionsArg.name ?? (typeof input === 'object' && input ? input.name : undefined);
      const normalizedPubkey = normalizeSharedLoginPubkey(rawPubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Extension pubkey must be 64-char hex.');
      }
      const name = normalizeSharedLoginName(rawName);
      const result = await request(
        'registerExtensionAccount',
        {
          pubkey: normalizedPubkey,
          ...(name ? { name } : {}),
        },
        optionsArg,
      );
      const account = parseSharedLoginAccount(result.account);
      if (!account || account.pubkey !== normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid extension account.');
      }
      cacheAccountMethod(account);
      return account;
    },

    async setActiveAccount(pubkey, optionsArg = {}): Promise<SharedLoginSession> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Account pubkey must be 64-char hex.');
      }
      const result = await request(
        'setActiveAccount',
        { pubkey: normalizedPubkey, includeExtension: options.nip07 !== null },
        optionsArg,
      );
      const session = parseSharedLoginSession(result.session);
      if (!session) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid session.');
      }
      cacheAccountList(session.accounts);
      return session;
    },

    async removeAccount(pubkey, optionsArg = {}): Promise<{ removed: boolean; session: SharedLoginSession }> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Account pubkey must be 64-char hex.');
      }
      const result = await request(
        'removeAccount',
        { pubkey: normalizedPubkey, includeExtension: options.nip07 !== null },
        optionsArg,
      );
      const session = parseSharedLoginSession(result.session);
      if (!session) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid session.');
      }
      accountMethods.delete(normalizedPubkey);
      cacheAccountList(session.accounts);
      return { removed: result.removed === true, session };
    },

    async signOut(optionsArg = {}): Promise<SharedLoginSession> {
      const result = await request(
        'signOut',
        { includeExtension: options.nip07 !== null },
        optionsArg,
      );
      const session = parseSharedLoginSession(result.session);
      if (!session) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid session.');
      }
      cacheAccountList(session.accounts);
      return session;
    },

    async updateAccountMetadata(pubkey, metadata, optionsArg = {}): Promise<SharedLoginAccount> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Account pubkey must be 64-char hex.');
      }
      const name = normalizeSharedLoginName(metadata.name);
      const profileEvent = metadata.profileEvent === undefined
        ? undefined : verifyAccountProfile(metadata.profileEvent, normalizedPubkey);
      const result = await request(
        'updateAccountMetadata',
        { pubkey: normalizedPubkey, ...(name ? { name } : {}), ...(profileEvent ? { profileEvent } : {}) },
        optionsArg,
      );
      const account = parseSharedLoginAccount(result.account);
      if (!account || account.pubkey !== normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid updated account.');
      }
      cacheAccountMethod(account);
      return account;
    },

    async getPublicKey(expectedPubkey, optionsArg = {}): Promise<string> {
      const normalizedExpected = normalizeSharedLoginPubkey(expectedPubkey);
      if (!normalizedExpected) {
        throw new SharedLoginError('INVALID_REQUEST', 'Selected pubkey must be 64-char hex.');
      }
      const method = await resolveKnownMethod(normalizedExpected, optionsArg);
      if (method === 'extension') {
        await requireMatchingLocalNip07(normalizedExpected, optionsArg.signal);
        return normalizedExpected;
      }
      const result = await request('getPublicKey', { pubkey: normalizedExpected }, optionsArg);
      const returned = normalizeSharedLoginPubkey(result.pubkey);
      if (!returned || returned !== normalizedExpected) {
        throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Shared login returned a different profile key.');
      }
      return returned;
    },

    async signEvent(expectedPubkey, draft, optionsArg = {}): Promise<Event> {
      const normalizedExpected = normalizeSharedLoginPubkey(expectedPubkey);
      if (!normalizedExpected) {
        throw new SharedLoginError('INVALID_REQUEST', 'Selected pubkey must be 64-char hex.');
      }
      const sanitizedDraft = sanitizeSharedLoginEventDraft(draft, normalizedExpected);
      const method = await resolveKnownMethod(normalizedExpected, optionsArg);
      if (method === 'extension') {
        const extension = await requireMatchingLocalNip07(normalizedExpected, optionsArg.signal);
        let signed: Event;
        try {
          signed = await extension.signEvent(sanitizedDraft);
        } catch (error) {
          throw new SharedLoginError(
            'SIGNING_FAILED',
            error instanceof Error && error.message ? error.message : 'Browser extension rejected signing request.',
          );
        }
        const verified = verifySharedLoginSignedEvent(signed, normalizedExpected, sanitizedDraft);
        // Extension signing happens in the guest, outside the shared signer frame.
        if (verified.kind === 0) {
          void client.updateAccountMetadata(normalizedExpected, { profileEvent: verified }).catch(() => {});
        }
        return verified;
      }
      const timeoutMs = optionsArg.timeoutMs ?? (method === 'nip46' ? remoteSignerTimeoutMs : requestTimeoutMs);
      const result = await request(
        'signEvent',
        { pubkey: normalizedExpected, event: sanitizedDraft },
        { ...optionsArg, timeoutMs },
      );
      return verifySharedLoginSignedEvent(result.event, normalizedExpected, sanitizedDraft);
    },

    async nip44Encrypt(expectedPubkey, recipientPubkey, plaintext, optionsArg = {}): Promise<string> {
      const normalizedExpected = normalizeSharedLoginPubkey(expectedPubkey);
      const normalizedRecipient = normalizeSharedLoginPubkey(recipientPubkey);
      if (!normalizedExpected || !normalizedRecipient) {
        throw new SharedLoginError('INVALID_REQUEST', 'Pubkeys must be 64-char hex.');
      }
      if (typeof plaintext !== 'string' || plaintext.length > MAX_SHARED_LOGIN_NIP44_TEXT_LENGTH) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid NIP-44 plaintext.');
      }
      const method = await resolveKnownMethod(normalizedExpected, optionsArg);
      if (method === 'extension') {
        const extension = await requireMatchingLocalNip07(normalizedExpected, optionsArg.signal);
        if (!extension.nip44 || typeof extension.nip44.encrypt !== 'function') {
          throw new SharedLoginError('SIGNING_FAILED', 'Browser extension does not support NIP-44 encryption.');
        }
        let ciphertext: string;
        try {
          ciphertext = await extension.nip44.encrypt(normalizedRecipient, plaintext);
        } catch (error) {
          throw new SharedLoginError(
            'SIGNING_FAILED',
            error instanceof Error && error.message ? error.message : 'Browser extension NIP-44 encryption failed.',
          );
        }
        if (typeof ciphertext !== 'string' || !ciphertext) {
          throw new SharedLoginError('SIGNING_FAILED', 'Browser extension returned invalid NIP-44 ciphertext.');
        }
        return ciphertext;
      }
      const timeoutMs = optionsArg.timeoutMs ?? (method === 'nip46' ? remoteSignerTimeoutMs : requestTimeoutMs);
      const result = await request(
        'nip44Encrypt',
        { pubkey: normalizedExpected, recipientPubkey: normalizedRecipient, plaintext },
        { ...optionsArg, timeoutMs },
      );
      if (typeof result.ciphertext !== 'string' || !result.ciphertext) {
        throw new SharedLoginError('SIGNING_FAILED', 'Shared login returned invalid NIP-44 ciphertext.');
      }
      return result.ciphertext;
    },

    async nip44Decrypt(expectedPubkey, senderPubkey, ciphertext, optionsArg = {}): Promise<string> {
      const normalizedExpected = normalizeSharedLoginPubkey(expectedPubkey);
      const normalizedSender = normalizeSharedLoginPubkey(senderPubkey);
      if (!normalizedExpected || !normalizedSender) {
        throw new SharedLoginError('INVALID_REQUEST', 'Pubkeys must be 64-char hex.');
      }
      if (typeof ciphertext !== 'string' || !ciphertext || ciphertext.length > MAX_SHARED_LOGIN_NIP44_TEXT_LENGTH) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid NIP-44 ciphertext.');
      }
      const method = await resolveKnownMethod(normalizedExpected, optionsArg);
      if (method === 'extension') {
        const extension = await requireMatchingLocalNip07(normalizedExpected, optionsArg.signal);
        if (!extension.nip44 || typeof extension.nip44.decrypt !== 'function') {
          throw new SharedLoginError('SIGNING_FAILED', 'Browser extension does not support NIP-44 decryption.');
        }
        let plaintext: string;
        try {
          plaintext = await extension.nip44.decrypt(normalizedSender, ciphertext);
        } catch (error) {
          throw new SharedLoginError(
            'SIGNING_FAILED',
            error instanceof Error && error.message ? error.message : 'Browser extension NIP-44 decryption failed.',
          );
        }
        if (typeof plaintext !== 'string') {
          throw new SharedLoginError('SIGNING_FAILED', 'Browser extension returned invalid NIP-44 plaintext.');
        }
        return plaintext;
      }
      const timeoutMs = optionsArg.timeoutMs ?? (method === 'nip46' ? remoteSignerTimeoutMs : requestTimeoutMs);
      const result = await request(
        'nip44Decrypt',
        { pubkey: normalizedExpected, senderPubkey: normalizedSender, ciphertext },
        { ...optionsArg, timeoutMs },
      );
      if (typeof result.plaintext !== 'string') {
        throw new SharedLoginError('SIGNING_FAILED', 'Shared login returned invalid NIP-44 plaintext.');
      }
      return result.plaintext;
    },

    createNip07Signer(expectedPubkey: string): SharedLoginNip07Signer {
      const normalizedExpected = normalizeSharedLoginPubkey(expectedPubkey);
      if (!normalizedExpected) {
        throw new SharedLoginError('INVALID_REQUEST', 'Selected pubkey must be 64-char hex.');
      }
      return {
        expectedPubkey: normalizedExpected,
        getPublicKey: () => client.getPublicKey(normalizedExpected),
        signEvent: (draft) => client.signEvent(normalizedExpected, draft),
        nip44: {
          encrypt: (recipientPubkey, plaintext) => client.nip44Encrypt(normalizedExpected, recipientPubkey, plaintext),
          decrypt: (senderPubkey, ciphertext) => client.nip44Decrypt(normalizedExpected, senderPubkey, ciphertext),
        },
      };
    },

    createEventSigner(expectedPubkey: string): SharedLoginEventSigner {
      const nip07 = client.createNip07Signer(expectedPubkey);
      return {
        method: 'custom',
        getPublicKey: () => nip07.getPublicKey(),
        signEvent: async (draft) => {
          const verifiedPubkey = await nip07.getPublicKey();
          const sanitized = sanitizeSharedLoginEventDraft(draft, verifiedPubkey);
          const signed = await nip07.signEvent(sanitized);
          return verifySharedLoginSignedEvent(signed, verifiedPubkey, sanitized);
        },
        nip44Encrypt: (recipientPubkey, plaintext) => nip07.nip44.encrypt(recipientPubkey, plaintext),
        nip44Decrypt: (senderPubkey, ciphertext) => nip07.nip44.decrypt(senderPubkey, ciphertext),
      };
    },

    async blockHas(hashHex, optionsArg = {}): Promise<boolean> {
      const normalizedHash = normalizeSharedLoginPubkey(hashHex);
      if (!normalizedHash) {
        throw new SharedLoginError('INVALID_REQUEST', 'Block hash must be 64-char hex.');
      }
      const result = await request('blockHas', { hash: normalizedHash }, optionsArg);
      return result.exists === true;
    },

    async blockGet(hashHex, optionsArg = {}): Promise<Uint8Array | null> {
      const normalizedHash = normalizeSharedLoginPubkey(hashHex);
      if (!normalizedHash) {
        throw new SharedLoginError('INVALID_REQUEST', 'Block hash must be 64-char hex.');
      }
      const result = await request('blockGet', { hash: normalizedHash }, optionsArg);
      if (result.found !== true) return null;
      const bytes = toBoundedBlobBytes(result.bytes, MAX_SHARED_LOGIN_BLOCK_BYTES);
      if (!bytes) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared cache returned invalid block bytes.');
      }
      return bytes;
    },

    async blockPut(hashHex, rawBytes, optionsArg = {}): Promise<boolean> {
      const normalizedHash = normalizeSharedLoginPubkey(hashHex);
      const bytes = toBoundedBlobBytes(rawBytes, MAX_SHARED_LOGIN_BLOCK_BYTES);
      if (!normalizedHash || !bytes) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid shared cache block payload.');
      }
      const buffer = toTransferableArrayBuffer(bytes);
      const result = await request(
        'blockPut',
        { hash: normalizedHash, bytes: buffer },
        { ...optionsArg, transfer: [buffer] },
      );
      return result.stored === true;
    },

    async blockDelete(hashHex, optionsArg = {}): Promise<boolean> {
      const normalizedHash = normalizeSharedLoginPubkey(hashHex);
      if (!normalizedHash) {
        throw new SharedLoginError('INVALID_REQUEST', 'Block hash must be 64-char hex.');
      }
      const result = await request('blockDelete', { hash: normalizedHash }, optionsArg);
      return result.deleted === true;
    },

    async listRefs(accountPubkey, namespace, optionsArg = {}): Promise<SharedLoginRefRecord[]> {
      const normalizedAccount = normalizeSharedLoginPubkey(accountPubkey);
      const normalizedNamespace = normalizeBlobNamespace(namespace);
      if (!normalizedAccount || !normalizedNamespace) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid shared ref lookup parameters.');
      }
      const result = await request(
        'listRefs',
        { accountPubkey: normalizedAccount, namespace: normalizedNamespace },
        optionsArg,
      );
      if (!Array.isArray(result.refs)) return [];
      return result.refs
        .map((entry) => parseSharedLoginRefRecord(entry))
        .filter((entry): entry is SharedLoginRefRecord => (
          Boolean(entry) && entry!.accountPubkey === normalizedAccount && entry!.namespace === normalizedNamespace
        ));
    },

    async putRef(input, optionsArg = {}): Promise<{ stored: boolean; ref: SharedLoginRefRecord | null }> {
      const normalizedAccount = normalizeSharedLoginPubkey(input.accountPubkey);
      const normalizedNamespace = normalizeBlobNamespace(input.namespace);
      const rootHash = normalizeSharedLoginPubkey(input.rootHash);
      const source = normalizeBlobSource(input.source);
      const digest = normalizeSharedLoginPubkey(input.digest);
      const bytesSha256 = normalizeSharedLoginPubkey(input.bytesSha256);
      const graphRoot = input.graphRoot !== undefined
        ? normalizeSharedLoginPubkey(input.graphRoot)
        : undefined;
      if (
        !normalizedAccount
        || !normalizedNamespace
        || !rootHash
        || !source
        || !digest
        || !bytesSha256
        || (input.graphRoot !== undefined && !graphRoot)
        || !Number.isSafeInteger(input.byteLength)
        || input.byteLength <= 0
        || input.byteLength > MAX_SHARED_LOGIN_REF_BYTES
      ) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid shared ref metadata.');
      }

      const transfer: Transferable[] = [];
      let fallbackPayload: Record<string, unknown> | undefined;
      if (input.fallback) {
        const fbSource = normalizeBlobSource(input.fallback.source);
        const fbDigest = normalizeSharedLoginPubkey(input.fallback.digest);
        const fbSha = normalizeSharedLoginPubkey(input.fallback.bytesSha256);
        const fbGraphRoot = input.fallback.graphRoot !== undefined
          ? normalizeSharedLoginPubkey(input.fallback.graphRoot)
          : undefined;
        const fbBytes = toBoundedBlobBytes(input.fallback.bytes, MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES);
        if (fbSource && fbDigest && fbSha && (input.fallback.graphRoot === undefined || fbGraphRoot) && fbBytes) {
          const fbBuffer = toTransferableArrayBuffer(fbBytes);
          transfer.push(fbBuffer);
          fallbackPayload = {
            source: fbSource,
            ...(fbGraphRoot ? { graphRoot: fbGraphRoot } : {}),
            digest: fbDigest,
            bytesSha256: fbSha,
            updatedAt: Number.isFinite(input.fallback.updatedAt) ? input.fallback.updatedAt : Date.now(),
            bytes: fbBuffer,
          };
        }
      }

      const blockHashes = Array.isArray(input.blockHashes)
        ? input.blockHashes
            .map((h) => normalizeSharedLoginPubkey(h))
            .filter((h): h is string => Boolean(h))
            .slice(0, 4096)
        : undefined;

      const result = await request(
        'putRef',
        {
          accountPubkey: normalizedAccount,
          namespace: normalizedNamespace,
          rootHash,
          source,
          ...(graphRoot ? { graphRoot } : {}),
          digest,
          bytesSha256,
          byteLength: input.byteLength,
          chunkCount: Number.isSafeInteger(input.chunkCount) && input.chunkCount > 0 ? input.chunkCount : 1,
          updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now(),
          ...(blockHashes ? { blockHashes } : {}),
          ...(fallbackPayload ? { fallback: fallbackPayload } : {}),
        },
        { ...optionsArg, transfer },
      );
      const ref = result.ref ? parseSharedLoginRefRecord(result.ref) : null;
      return { stored: result.stored === true && Boolean(ref), ref };
    },

    createPostMessageStore(storeOptions = {}): SharedLoginPostMessageStore {
      return createSharedLoginPostMessageStore(client, storeOptions);
    },

    destroy(): void {
      destroyed = true;
      teardownFrame(new SharedLoginUnavailableError('Shared login client closed.'));
    },
  };

  return client;
}

export function createSharedLoginPostMessageStore(
  client: Pick<SharedLoginClient, 'blockHas' | 'blockGet' | 'blockPut' | 'blockDelete'>,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): SharedLoginPostMessageStore {
  const stats: SharedLoginPostMessageStoreStats = {
    bytesSent: 0,
    bytesReceived: 0,
    blocksPut: 0,
    blocksGet: 0,
    blocksSkipped: 0,
  };
  const writtenHashes = new Set<string>();

  return {
    stats,
    writtenHashes,
    async put(hash: Uint8Array, data: Uint8Array): Promise<boolean> {
      const hex = hashBytesToHex(hash);
      writtenHashes.add(hex);
      const exists = await client.blockHas(hex, options);
      if (exists) {
        stats.blocksSkipped += 1;
        return false;
      }
      const stored = await client.blockPut(hex, data, options);
      stats.blocksPut += 1;
      stats.bytesSent += data.byteLength;
      return stored;
    },
    async get(hash: Uint8Array): Promise<Uint8Array | null> {
      const hex = hashBytesToHex(hash);
      const bytes = await client.blockGet(hex, options);
      if (bytes) {
        stats.blocksGet += 1;
        stats.bytesReceived += bytes.byteLength;
      }
      return bytes;
    },
    async has(hash: Uint8Array): Promise<boolean> {
      return client.blockHas(hashBytesToHex(hash), options);
    },
    async delete(hash: Uint8Array): Promise<boolean> {
      return client.blockDelete(hashBytesToHex(hash), options);
    },
  };
}

export interface SharedLoginAppHelperOptions {
  origin?: string | null;
  storage?: SharedLoginStorage | null;
  allowedOrigins?: readonly string[];
  defaultEnabled?: boolean;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
  remoteSignerTimeoutMs?: number;
  extensionWaitMs?: number;
  nip07?: LocalNip07Extension | (() => LocalNip07Extension | null | undefined) | null;
  createClient?: (options: SharedLoginClientOptions) => SharedLoginClient;
}

export type SharedLoginStartupResolution =
  | {
      action: 'activate';
      account: SharedLoginAccount;
      accounts: SharedLoginAccount[];
      session: SharedLoginSession;
      reason: 'selection' | 'global_active' | 'fallback';
    }
  | {
      action: 'sign_out';
      accounts: SharedLoginAccount[];
      session: SharedLoginSession;
      reason: 'global_signed_out' | 'account_removed';
    }
  | {
      action: 'keep';
      accounts: SharedLoginAccount[];
      session?: SharedLoginSession;
      unavailable?: boolean;
    };

export interface SharedLoginAppHelper {
  getOrigin(): string;
  hasConfiguredOrigin(): boolean;
  isEnabled(storage?: SharedLoginStorage | null): boolean;
  initFlag(options?: Omit<ApplySharedLoginFlagOptions, 'defaultEnabled'>): boolean;
  getClient(): SharedLoginClient;
  destroy(): void;
  resetForTests(): void;
  bumpUserEpoch(): number;
  getUserEpoch(): number;
  getBackupUrl(npub?: string | null): string;
  readSelection(storage?: SharedLoginStorage | null): SharedLoginSelection | null;
  writeSelection(
    selection: SharedLoginSelection | null,
    storage?: SharedLoginStorage | null,
    options?: { updatedAt?: number; preserveTimestamp?: boolean },
  ): void;
  getSession(options?: {
    includeExtension?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<SharedLoginSession>;
  resolveStartupSession(options?: {
    currentAccountKind?: 'shared' | 'local' | 'none';
    currentPubkey?: string | null;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<SharedLoginStartupResolution>;
  createAccount(options?: {
    name?: string;
    signupRequestId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<SharedLoginAccount | null>;
  importNsec(
    secret: string,
    options?: {
      name?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<SharedLoginAccount | null>;
  importRemoteSigner(
    session: SharedLoginRemoteSignerSession,
    options?: {
      name?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<SharedLoginAccount | null>;
  registerExtension(
    input?: string | { pubkey?: string; name?: string },
    options?: {
      name?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<SharedLoginAccount | null>;
  selectSharedAccount(
    pubkey: string,
    options?: {
      name?: string;
      syncGlobal?: boolean;
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<void>;
  selectLocalAccount(pubkey: string): void;
  removeAccount(
    pubkey: string,
    options?: {
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<boolean>;
  signOut(options?: {
    localOnly?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<void>;
  createNip07Signer(expectedPubkey: string): SharedLoginNip07Signer;
  createEventSigner(expectedPubkey: string): SharedLoginEventSigner;
}

export function createSharedLoginAppHelper(options: SharedLoginAppHelperOptions = {}): SharedLoginAppHelper {
  let client: SharedLoginClient | null = null;
  let userSelectionEpoch = 0;

  function resolveStorage(explicit?: SharedLoginStorage | null): SharedLoginStorage | null {
    if (explicit !== undefined) return explicit;
    if (options.storage !== undefined) return options.storage;
    return defaultStorage();
  }

  function configuredOrigin(): string | null {
    if (typeof options.origin === 'string' && options.origin.trim()) {
      return options.origin.trim();
    }
    return null;
  }

  function hasConfiguredOrigin(): boolean {
    return configuredOrigin() !== null;
  }

  function getOrigin(): string {
    return configuredOrigin() ?? resolveSharedLoginOrigin();
  }

  function effectiveDefaultEnabled(): boolean | undefined {
    if (typeof options.defaultEnabled === 'boolean') return options.defaultEnabled;
    return hasConfiguredOrigin() ? true : undefined;
  }

  function isEnabled(storage?: SharedLoginStorage | null): boolean {
    return isSharedLoginEnabled(resolveStorage(storage), {
      allowedOrigins: options.allowedOrigins,
      defaultEnabled: effectiveDefaultEnabled(),
    });
  }

  function destroy(): void {
    if (client) {
      client.destroy();
      client = null;
    }
  }

  function getClient(): SharedLoginClient {
    if (!isEnabled()) {
      throw new SharedLoginUnavailableError('Shared login is disabled.');
    }
    if (!client) {
      const factory = options.createClient ?? createSharedLoginClient;
      client = factory({
        origin: getOrigin(),
        ...(options.connectTimeoutMs !== undefined ? { connectTimeoutMs: options.connectTimeoutMs } : {}),
        ...(options.requestTimeoutMs !== undefined ? { requestTimeoutMs: options.requestTimeoutMs } : {}),
        ...(options.remoteSignerTimeoutMs !== undefined ? { remoteSignerTimeoutMs: options.remoteSignerTimeoutMs } : {}),
        ...(options.extensionWaitMs !== undefined ? { extensionWaitMs: options.extensionWaitMs } : {}),
        ...(options.nip07 !== undefined ? { nip07: options.nip07 } : {}),
      });
    }
    return client;
  }

  function resolveNip07ForApp(): LocalNip07Extension | null {
    if (options.nip07 === null) return null;
    if (typeof options.nip07 === 'function') return options.nip07() ?? null;
    if (options.nip07) return options.nip07;
    return resolveGlobalNip07();
  }

  async function fetchSessionWithFallback(opts: {
    includeExtension?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}): Promise<SharedLoginSession> {
    const activeClient = getClient();
    try {
      return await activeClient.getSession(opts);
    } catch (error) {
      if (error instanceof SharedLoginError && error.code === 'INVALID_REQUEST') {
        const accounts = await activeClient.listAccounts(opts);
        const latest = accounts.at(-1) ?? null;
        return {
          status: latest ? 'active' : 'signed_out',
          activeAccount: latest,
          accounts,
          updatedAt: 0,
        };
      }
      throw error;
    }
  }

  const helper: SharedLoginAppHelper = {
    getOrigin,
    hasConfiguredOrigin,
    isEnabled,

    initFlag(flagOptions = {}): boolean {
      const result = applySharedLoginFlag({
        ...flagOptions,
        storage: flagOptions.storage !== undefined ? flagOptions.storage : resolveStorage(),
        allowedOrigins: flagOptions.allowedOrigins ?? options.allowedOrigins,
        defaultEnabled: effectiveDefaultEnabled(),
      });
      if (!result.enabled) {
        destroy();
      }
      return result.enabled;
    },

    getClient,
    destroy,

    resetForTests(): void {
      destroy();
      userSelectionEpoch = 0;
    },

    bumpUserEpoch(): number {
      userSelectionEpoch += 1;
      return userSelectionEpoch;
    },

    getUserEpoch(): number {
      return userSelectionEpoch;
    },

    getBackupUrl(npub?: string | null): string {
      return getSharedLoginBackupUrl(npub, getOrigin());
    },

    readSelection(storage?: SharedLoginStorage | null): SharedLoginSelection | null {
      return readSharedLoginSelection(resolveStorage(storage));
    },

    writeSelection(selection, storage, writeOptions): void {
      writeSharedLoginSelection(selection, resolveStorage(storage), writeOptions);
    },

    async getSession(sessionOptions = {}): Promise<SharedLoginSession> {
      return fetchSessionWithFallback(sessionOptions);
    },

    async resolveStartupSession(resolveOptions = {}): Promise<SharedLoginStartupResolution> {
      if (!isEnabled()) {
        return { action: 'keep', accounts: [] };
      }
      const startupEpoch = userSelectionEpoch;
      let session: SharedLoginSession;
      try {
        session = await fetchSessionWithFallback({
          timeoutMs: resolveOptions.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
          signal: resolveOptions.signal,
        });
      } catch {
        return { action: 'keep', accounts: [], unavailable: true };
      }
      if (!isEnabled() || userSelectionEpoch !== startupEpoch || resolveOptions.signal?.aborted) {
        return { action: 'keep', accounts: session.accounts, session };
      }

      const storage = resolveStorage();
      const selection = readSharedLoginSelection(storage);
      const selectionUpdatedAt = readSharedLoginSelectionUpdatedAt(storage);
      const currentKind = resolveOptions.currentAccountKind ?? 'none';
      const currentPubkey = normalizeSharedLoginPubkey(resolveOptions.currentPubkey);

      if (selection?.kind === 'shared') {
        const matched = session.accounts.find((entry) => entry.pubkey === selection.pubkey) ?? null;
        if (matched) {
          if (session.status === 'signed_out' && session.updatedAt > 0 && session.updatedAt > selectionUpdatedAt) {
            writeSharedLoginSelection({ kind: 'signed_out' }, storage, { updatedAt: session.updatedAt });
            return {
              action: 'sign_out',
              accounts: session.accounts,
              session,
              reason: 'global_signed_out',
            };
          }
          if (matched.name && matched.name !== selection.name) {
            writeSharedLoginSelection(
              { kind: 'shared', pubkey: matched.pubkey, name: matched.name },
              storage,
              { preserveTimestamp: true },
            );
          }
          if (currentKind !== 'shared' || currentPubkey !== matched.pubkey) {
            return {
              action: 'activate',
              account: matched,
              accounts: session.accounts,
              session,
              reason: 'selection',
            };
          }
          return { action: 'keep', accounts: session.accounts, session };
        }

        // Selected shared identity is no longer available in login.iris.to (removed or extension unavailable).
        if (session.status === 'active' && session.activeAccount) {
          writeSharedLoginSelection(
            { kind: 'shared', pubkey: session.activeAccount.pubkey, name: session.activeAccount.name },
            storage,
            { updatedAt: Math.max(Date.now(), session.updatedAt) },
          );
          return {
            action: 'activate',
            account: session.activeAccount,
            accounts: session.accounts,
            session,
            reason: 'fallback',
          };
        }
        writeSharedLoginSelection(null, storage);
        if (currentKind === 'shared' || currentPubkey === selection.pubkey) {
          return {
            action: 'sign_out',
            accounts: session.accounts,
            session,
            reason: 'account_removed',
          };
        }
        return { action: 'keep', accounts: session.accounts, session };
      }

      if (selection?.kind === 'signed_out') {
        if (session.status === 'active' && session.activeAccount && session.updatedAt > 0 && session.updatedAt > selectionUpdatedAt) {
          writeSharedLoginSelection(
            { kind: 'shared', pubkey: session.activeAccount.pubkey, name: session.activeAccount.name },
            storage,
            { updatedAt: session.updatedAt },
          );
          return {
            action: 'activate',
            account: session.activeAccount,
            accounts: session.accounts,
            session,
            reason: 'global_active',
          };
        }
        if (currentKind === 'shared') {
          return {
            action: 'sign_out',
            accounts: session.accounts,
            session,
            reason: 'global_signed_out',
          };
        }
        return { action: 'keep', accounts: session.accounts, session };
      }

      if (selection?.kind === 'local' || currentKind === 'local') {
        return { action: 'keep', accounts: session.accounts, session };
      }

      // Fresh app origin with no prior per-app selection: follow shared active session.
      if (session.status === 'active' && session.activeAccount) {
        writeSharedLoginSelection(
          { kind: 'shared', pubkey: session.activeAccount.pubkey, name: session.activeAccount.name },
          storage,
          { updatedAt: Math.max(Date.now(), session.updatedAt) },
        );
        return {
          action: 'activate',
          account: session.activeAccount,
          accounts: session.accounts,
          session,
          reason: 'global_active',
        };
      }
      if (session.status === 'signed_out' && currentKind === 'shared') {
        writeSharedLoginSelection({ kind: 'signed_out' }, storage, {
          updatedAt: session.updatedAt > 0 ? session.updatedAt : Date.now(),
        });
        return {
          action: 'sign_out',
          accounts: session.accounts,
          session,
          reason: 'global_signed_out',
        };
      }
      return { action: 'keep', accounts: session.accounts, session };
    },

    async createAccount(createOptions = {}): Promise<SharedLoginAccount | null> {
      if (!isEnabled()) return null;
      userSelectionEpoch += 1;
      try {
        const account = await getClient().createAccount(createOptions);
        writeSharedLoginSelection(
          { kind: 'shared', pubkey: account.pubkey, name: account.name },
          resolveStorage(),
        );
        return account;
      } catch (error) {
        if (isSharedLoginUnavailableError(error)) return null;
        throw error;
      }
    },

    async importNsec(secret, importOptions = {}): Promise<SharedLoginAccount | null> {
      if (!isEnabled()) return null;
      userSelectionEpoch += 1;
      try {
        const account = await getClient().importNsec(secret, importOptions);
        writeSharedLoginSelection(
          { kind: 'shared', pubkey: account.pubkey, name: account.name },
          resolveStorage(),
        );
        return account;
      } catch (error) {
        if (isSharedLoginUnavailableError(error)) return null;
        throw error;
      }
    },

    async importRemoteSigner(sessionInput, importOptions = {}): Promise<SharedLoginAccount | null> {
      if (!isEnabled()) return null;
      userSelectionEpoch += 1;
      try {
        const account = await getClient().importRemoteSignerSession(sessionInput, importOptions);
        writeSharedLoginSelection(
          { kind: 'shared', pubkey: account.pubkey, name: account.name },
          resolveStorage(),
        );
        return account;
      } catch (error) {
        if (isSharedLoginUnavailableError(error)) return null;
        throw error;
      }
    },

    async registerExtension(input, registerOptions = {}): Promise<SharedLoginAccount | null> {
      if (!isEnabled()) return null;
      userSelectionEpoch += 1;
      let pubkey = typeof input === 'string' ? normalizeSharedLoginPubkey(input) : normalizeSharedLoginPubkey(input?.pubkey);
      const name = registerOptions.name ?? (typeof input === 'object' && input ? input.name : undefined);
      if (!pubkey) {
        const extension = resolveNip07ForApp();
        if (!extension) {
          throw new SharedLoginError('SIGNING_FAILED', 'No Nostr browser extension found.');
        }
        pubkey = normalizeSharedLoginPubkey(await extension.getPublicKey());
        if (!pubkey) {
          throw new SharedLoginError('INVALID_REQUEST', 'Browser extension returned an invalid public key.');
        }
      }
      try {
        const account = await getClient().registerExtensionAccount({ pubkey, ...(name ? { name } : {}) }, registerOptions);
        writeSharedLoginSelection(
          { kind: 'shared', pubkey: account.pubkey, name: account.name },
          resolveStorage(),
        );
        return account;
      } catch (error) {
        if (isSharedLoginUnavailableError(error)) return null;
        throw error;
      }
    },

    async selectSharedAccount(pubkey, selectOptions = {}): Promise<void> {
      const normalized = normalizeSharedLoginPubkey(pubkey);
      if (!normalized) return;
      userSelectionEpoch += 1;
      writeSharedLoginSelection(
        { kind: 'shared', pubkey: normalized, ...(selectOptions.name ? { name: selectOptions.name } : {}) },
        resolveStorage(),
      );
      if (selectOptions.syncGlobal && isEnabled()) {
        try {
          await getClient().setActiveAccount(normalized, {
            timeoutMs: selectOptions.timeoutMs ?? DEFAULT_SIGN_OUT_TIMEOUT_MS,
            signal: selectOptions.signal,
          });
        } catch {
          // Best-effort global default sync; per-app choice is already persisted locally.
        }
      }
    },

    selectLocalAccount(pubkey): void {
      const normalized = normalizeSharedLoginPubkey(pubkey);
      if (!normalized) return;
      userSelectionEpoch += 1;
      writeSharedLoginSelection({ kind: 'local', pubkey: normalized }, resolveStorage());
    },

    async removeAccount(pubkey, removeOptions = {}): Promise<boolean> {
      const normalized = normalizeSharedLoginPubkey(pubkey);
      if (!normalized || !isEnabled()) return false;
      userSelectionEpoch += 1;
      const storage = resolveStorage();
      try {
        const { removed } = await getClient().removeAccount(normalized, {
          timeoutMs: removeOptions.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
          signal: removeOptions.signal,
        });
        if (removed) {
          const current = readSharedLoginSelection(storage);
          if (current?.kind === 'shared' && current.pubkey === normalized) {
            writeSharedLoginSelection(null, storage);
          }
        }
        return removed;
      } catch (error) {
        if (
          isSharedLoginUnavailableError(error)
          || (error instanceof SharedLoginError && error.code === 'INVALID_REQUEST')
        ) {
          return false;
        }
        throw error;
      }
    },

    async signOut(signOutOptions = {}): Promise<void> {
      userSelectionEpoch += 1;
      const storage = resolveStorage();
      const localTimestamp = Date.now();
      writeSharedLoginSelection({ kind: 'signed_out' }, storage, { updatedAt: localTimestamp });
      if (signOutOptions.localOnly || !isEnabled()) return;
      try {
        const session = await getClient().signOut({
          timeoutMs: signOutOptions.timeoutMs ?? DEFAULT_SIGN_OUT_TIMEOUT_MS,
          signal: signOutOptions.signal,
        });
        if (session.updatedAt > localTimestamp) {
          writeSharedLoginSelection({ kind: 'signed_out' }, storage, { updatedAt: session.updatedAt });
        }
      } catch {
        // Offline/blocked bridge: local signed_out state is already persisted.
      }
    },

    createNip07Signer(expectedPubkey: string): SharedLoginNip07Signer {
      return getClient().createNip07Signer(expectedPubkey);
    },

    createEventSigner(expectedPubkey: string): SharedLoginEventSigner {
      return getClient().createEventSigner(expectedPubkey);
    },
  };

  return helper;
}

// ============================================================================
// Signer-origin vault & bridge host (used by login.iris.to and unit tests)
// ============================================================================

export interface StoredSharedLoginIdentityBase {
  pubkey: string;
  name?: string;
  createdAt: number;
  updatedAt: number;
  createdByOrigin?: string;
  signupRequestId?: string;
}

export interface StoredSharedLoginNsecIdentity extends StoredSharedLoginIdentityBase {
  method?: 'nsec';
  nsec: string;
}

export interface StoredSharedLoginNip46Identity extends StoredSharedLoginIdentityBase {
  method: 'nip46';
  remoteSigner: SharedLoginRemoteSignerSession;
}

export interface StoredSharedLoginExtensionIdentity extends StoredSharedLoginIdentityBase {
  method: 'extension';
}

export type StoredSharedLoginIdentity =
  | StoredSharedLoginNsecIdentity
  | StoredSharedLoginNip46Identity
  | StoredSharedLoginExtensionIdentity;

export interface SharedLoginVaultState {
  identities: StoredSharedLoginIdentity[];
  session?: SharedLoginSessionState | null;
}

export interface SharedLoginVaultStore {
  readAll(): Promise<StoredSharedLoginIdentity[]>;
  writeAll(identities: StoredSharedLoginIdentity[]): Promise<void>;
  readState?(): Promise<SharedLoginVaultState>;
  writeState?(state: SharedLoginVaultState): Promise<void>;
}

export interface SharedLoginVault {
  listPublicAccounts(options?: { includeExtension?: boolean }): Promise<SharedLoginAccount[]>;
  listStoredIdentities(): Promise<StoredSharedLoginIdentity[]>;
  getSession(options?: { includeExtension?: boolean }): Promise<SharedLoginSession>;
  createIdentity(options?: {
    name?: string;
    signupRequestId?: string;
    createdByOrigin?: string;
  }): Promise<SharedLoginAccount>;
  importNsec(nsec: string, options?: { name?: string; createdByOrigin?: string }): Promise<SharedLoginAccount>;
  importRemoteSigner(
    session: SharedLoginRemoteSignerSession,
    options?: { name?: string; createdByOrigin?: string },
  ): Promise<SharedLoginAccount>;
  registerExtension(
    pubkey: string,
    options?: { name?: string; createdByOrigin?: string },
  ): Promise<SharedLoginAccount>;
  setActiveAccount(pubkey: string, options?: { updatedByOrigin?: string }): Promise<SharedLoginSession>;
  signOut(options?: { updatedByOrigin?: string }): Promise<SharedLoginSession>;
  updateMetadata(pubkey: string, metadata: { name?: string }): Promise<SharedLoginAccount>;
  removeIdentity(pubkey: string): Promise<boolean>;
  hasIdentity(pubkey: string): Promise<boolean>;
  signEventForPubkey(pubkey: string, draft: EventTemplate): Promise<Event>;
  nip44EncryptForPubkey(pubkey: string, recipientPubkey: string, plaintext: string): Promise<string>;
  nip44DecryptForPubkey(pubkey: string, senderPubkey: string, ciphertext: string): Promise<string>;
}

const MAX_CACHED_VAULT_KEYS = 32;
const MAX_CACHED_VAULT_CONVERSATION_KEYS = 128;

interface CachedVaultKey {
  readonly secretKey: Uint8Array;
  readonly pubkey: string;
  readonly npub: string;
  readonly conversationKeys: Map<string, Uint8Array>;
}

function wipeCachedVaultKey(entry: CachedVaultKey): void {
  entry.secretKey.fill(0);
  for (const key of entry.conversationKeys.values()) key.fill(0);
  entry.conversationKeys.clear();
}

function getStoredIdentityMethod(identity: StoredSharedLoginIdentity): SharedLoginAccountMethod {
  return normalizeSharedLoginMethod(identity.method);
}

function validateStoredSessionState(value: unknown): SharedLoginSessionState | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  const status = candidate.status === 'signed_out' ? 'signed_out' : candidate.status === 'active' ? 'active' : null;
  if (!status) return null;
  const updatedAt = typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt) && candidate.updatedAt >= 0
    ? candidate.updatedAt
    : 0;
  const updatedByOrigin = typeof candidate.updatedByOrigin === 'string' ? candidate.updatedByOrigin : undefined;
  if (status === 'signed_out') {
    return {
      status: 'signed_out',
      updatedAt,
      ...(updatedByOrigin ? { updatedByOrigin } : {}),
    };
  }
  const activePubkey = normalizeSharedLoginPubkey(candidate.activePubkey);
  if (!activePubkey) return null;
  return {
    status: 'active',
    activePubkey,
    updatedAt,
    ...(updatedByOrigin ? { updatedByOrigin } : {}),
  };
}

function validateStoredIdentity(
  value: unknown,
  resolveKey: (nsec: string) => CachedVaultKey | null,
): StoredSharedLoginIdentity | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  const pubkey = normalizeSharedLoginPubkey(candidate.pubkey);
  if (!pubkey) return null;
  const createdAt = typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
    ? candidate.createdAt
    : Date.now();
  const updatedAt = typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
    ? candidate.updatedAt
    : createdAt;
  const name = normalizeSharedLoginName(candidate.name);
  const createdByOrigin = typeof candidate.createdByOrigin === 'string' ? candidate.createdByOrigin : undefined;
  const signupRequestId = normalizeSignupRequestId(candidate.signupRequestId);
  const base: StoredSharedLoginIdentityBase = {
    pubkey,
    ...(name ? { name } : {}),
    createdAt,
    updatedAt,
    ...(createdByOrigin ? { createdByOrigin } : {}),
    ...(signupRequestId ? { signupRequestId } : {}),
  };

  if (candidate.method === 'extension') {
    return { ...base, method: 'extension' };
  }
  if (candidate.method === 'nip46') {
    const remoteSigner = normalizeSharedLoginRemoteSignerSession(candidate.remoteSigner);
    if (!remoteSigner || remoteSigner.pubkey !== pubkey) return null;
    return { ...base, method: 'nip46', remoteSigner };
  }
  if (candidate.method !== undefined && candidate.method !== 'nsec') return null;
  if (typeof candidate.nsec !== 'string') return null;
  const cached = resolveKey(candidate.nsec);
  if (!cached || cached.pubkey !== pubkey) return null;
  return {
    ...base,
    ...(candidate.method === 'nsec' ? { method: 'nsec' as const } : {}),
    nsec: candidate.nsec,
  };
}

export function createSharedLoginVault(
  store: SharedLoginVaultStore,
  options: {
    withLock?: <T>(fn: () => Promise<T>) => Promise<T>;
    now?: () => number;
    createRemoteSigner?: (session: SharedLoginRemoteSignerSession) => SharedLoginRemoteSigner;
  } = {},
): SharedLoginVault {
  const withLock = options.withLock ?? (async <T>(fn: () => Promise<T>) => fn());
  const now = options.now ?? (() => Date.now());
  const decodedKeyCache = new Map<string, CachedVaultKey>();
  let fallbackSession: SharedLoginSessionState | null = null;
  let lastTimestamp = 0;

  function nextTimestamp(minPrevious = 0): number {
    const floor = Math.max(lastTimestamp, minPrevious);
    const candidate = now();
    lastTimestamp = candidate > floor ? candidate : floor + 1;
    return lastTimestamp;
  }

  function evictCachedKey(nsec: string): void {
    const existing = decodedKeyCache.get(nsec);
    if (!existing) return;
    wipeCachedVaultKey(existing);
    decodedKeyCache.delete(nsec);
  }

  function cacheDecodedKey(nsec: string, secretKey: Uint8Array, pubkey: string): CachedVaultKey {
    const existing = decodedKeyCache.get(nsec);
    if (existing) {
      decodedKeyCache.delete(nsec);
      decodedKeyCache.set(nsec, existing);
      return existing;
    }
    if (decodedKeyCache.size >= MAX_CACHED_VAULT_KEYS) {
      const oldest = decodedKeyCache.keys().next().value;
      if (oldest !== undefined) evictCachedKey(oldest);
    }
    const entry: CachedVaultKey = {
      secretKey: new Uint8Array(secretKey),
      pubkey,
      npub: nip19.npubEncode(pubkey),
      conversationKeys: new Map(),
    };
    decodedKeyCache.set(nsec, entry);
    return entry;
  }

  function resolveCachedKey(nsec: string): CachedVaultKey | null {
    const existing = decodedKeyCache.get(nsec);
    if (existing) {
      decodedKeyCache.delete(nsec);
      decodedKeyCache.set(nsec, existing);
      return existing;
    }
    try {
      const decoded = nip19.decode(nsec);
      if (decoded.type !== 'nsec') return null;
      const secretKey = decoded.data as Uint8Array;
      const pubkey = getPublicKey(secretKey).toLowerCase();
      return cacheDecodedKey(nsec, secretKey, pubkey);
    } catch {
      return null;
    }
  }

  function getCachedConversationKey(entry: CachedVaultKey, peerPubkey: string): Uint8Array {
    const existing = entry.conversationKeys.get(peerPubkey);
    if (existing) {
      entry.conversationKeys.delete(peerPubkey);
      entry.conversationKeys.set(peerPubkey, existing);
      return existing;
    }
    const derived = nip44.v2.utils.getConversationKey(entry.secretKey, peerPubkey);
    if (entry.conversationKeys.size >= MAX_CACHED_VAULT_CONVERSATION_KEYS) {
      const oldest = entry.conversationKeys.keys().next().value;
      if (oldest !== undefined) {
        entry.conversationKeys.get(oldest)?.fill(0);
        entry.conversationKeys.delete(oldest);
      }
    }
    entry.conversationKeys.set(peerPubkey, derived);
    return derived;
  }

  function toPublicAccount(identity: StoredSharedLoginIdentity): SharedLoginAccount {
    const method = getStoredIdentityMethod(identity);
    const cachedNpub = method === 'nsec' && 'nsec' in identity ? decodedKeyCache.get(identity.nsec)?.npub : undefined;
    return {
      pubkey: identity.pubkey,
      npub: cachedNpub ?? nip19.npubEncode(identity.pubkey),
      method,
      ...(identity.name ? { name: identity.name } : {}),
      createdAt: identity.createdAt,
    };
  }

  async function readValidatedState(): Promise<{
    identities: StoredSharedLoginIdentity[];
    session: SharedLoginSessionState | null;
  }> {
    let rawIdentities: StoredSharedLoginIdentity[];
    let rawSession: SharedLoginSessionState | null;
    if (store.readState) {
      const state = await store.readState();
      rawIdentities = Array.isArray(state?.identities) ? state.identities : [];
      rawSession = validateStoredSessionState(state?.session);
    } else {
      rawIdentities = await store.readAll();
      rawSession = fallbackSession;
    }
    const byPubkey = new Map<string, StoredSharedLoginIdentity>();
    const activeNsecs = new Set<string>();
    for (const item of rawIdentities) {
      const valid = validateStoredIdentity(item, resolveCachedKey);
      if (valid) {
        byPubkey.set(valid.pubkey, valid);
        if (getStoredIdentityMethod(valid) === 'nsec' && 'nsec' in valid) {
          activeNsecs.add(valid.nsec);
        }
      }
    }
    for (const cachedNsec of [...decodedKeyCache.keys()]) {
      if (!activeNsecs.has(cachedNsec)) evictCachedKey(cachedNsec);
    }
    return {
      identities: [...byPubkey.values()].sort((a, b) => a.createdAt - b.createdAt),
      session: rawSession,
    };
  }

  async function writeValidatedState(
    identities: StoredSharedLoginIdentity[],
    session: SharedLoginSessionState | null,
  ): Promise<void> {
    if (store.writeState) {
      await store.writeState({ identities, session });
    } else {
      fallbackSession = session;
      await store.writeAll(identities);
    }
  }

  function buildPublicSession(
    identities: readonly StoredSharedLoginIdentity[],
    sessionState: SharedLoginSessionState | null,
    includeExtension: boolean,
  ): SharedLoginSession {
    const filtered = includeExtension
      ? identities
      : identities.filter((item) => getStoredIdentityMethod(item) !== 'extension');
    const accounts = filtered.map(toPublicAccount);
    if (!sessionState) {
      const latest = accounts.at(-1) ?? null;
      return {
        status: latest ? 'active' : 'signed_out',
        activeAccount: latest,
        accounts,
        updatedAt: 0,
      };
    }
    if (sessionState.status === 'signed_out') {
      return {
        status: 'signed_out',
        activeAccount: null,
        accounts,
        updatedAt: sessionState.updatedAt,
      };
    }
    const matched = sessionState.activePubkey
      ? accounts.find((item) => item.pubkey === sessionState.activePubkey) ?? null
      : null;
    if (matched) {
      return {
        status: 'active',
        activeAccount: matched,
        accounts,
        updatedAt: sessionState.updatedAt,
      };
    }
    // If active pubkey was filtered out (e.g. legacy client omitting extension accounts), fall back cleanly.
    const fallbackActive = !includeExtension && sessionState.activePubkey && identities.some((item) => item.pubkey === sessionState.activePubkey)
      ? accounts.at(-1) ?? null
      : null;
    return {
      status: fallbackActive ? 'active' : 'signed_out',
      activeAccount: fallbackActive,
      accounts,
      updatedAt: sessionState.updatedAt,
    };
  }

  function createRemoteSignerForIdentity(identity: StoredSharedLoginNip46Identity): SharedLoginRemoteSigner {
    if (!options.createRemoteSigner) {
      throw new SharedLoginError('SIGNING_FAILED', 'Remote signer transport is not configured.');
    }
    return options.createRemoteSigner(identity.remoteSigner);
  }

  return {
    async listPublicAccounts(listOptions = {}): Promise<SharedLoginAccount[]> {
      const includeExtension = listOptions.includeExtension !== false;
      const { identities } = await readValidatedState();
      const filtered = includeExtension
        ? identities
        : identities.filter((item) => getStoredIdentityMethod(item) !== 'extension');
      return filtered.map(toPublicAccount);
    },

    async listStoredIdentities(): Promise<StoredSharedLoginIdentity[]> {
      const { identities } = await readValidatedState();
      return identities;
    },

    async getSession(sessionOptions = {}): Promise<SharedLoginSession> {
      const includeExtension = sessionOptions.includeExtension !== false;
      const { identities, session } = await readValidatedState();
      return buildPublicSession(identities, session, includeExtension);
    },

    async createIdentity(createOptions = {}): Promise<SharedLoginAccount> {
      if (typeof createOptions.name === 'string' && containsSecretKeyInSharedLoginName(createOptions.name)) {
        throw new SharedLoginError('INVALID_REQUEST', 'Profile name cannot contain a secret key.');
      }
      const name = normalizeSharedLoginName(createOptions.name);
      const signupRequestId = normalizeSignupRequestId(createOptions.signupRequestId);
      const createdByOrigin = createOptions.createdByOrigin;

      return withLock(async () => {
        const { identities, session } = await readValidatedState();
        if (signupRequestId) {
          const existing = identities.find((item) =>
            item.signupRequestId === signupRequestId
            && (!createdByOrigin || !item.createdByOrigin || item.createdByOrigin === createdByOrigin),
          );
          if (existing) {
            const timestamp = nextTimestamp(session?.updatedAt ?? 0);
            if (name && existing.name !== name) {
              existing.name = name;
              existing.updatedAt = timestamp;
            }
            const nextSession: SharedLoginSessionState = {
              status: 'active',
              activePubkey: existing.pubkey,
              updatedAt: timestamp,
              ...(createdByOrigin ? { updatedByOrigin: createdByOrigin } : {}),
            };
            await writeValidatedState(identities, nextSession);
            return toPublicAccount(existing);
          }
        }

        const secretKey = generateSecretKey();
        try {
          const pubkey = getPublicKey(secretKey).toLowerCase();
          const nsec = nip19.nsecEncode(secretKey);
          const timestamp = nextTimestamp(session?.updatedAt ?? 0);
          const next: StoredSharedLoginNsecIdentity = {
            pubkey,
            method: 'nsec',
            nsec,
            ...(name ? { name } : {}),
            createdAt: timestamp,
            updatedAt: timestamp,
            ...(createdByOrigin ? { createdByOrigin } : {}),
            ...(signupRequestId ? { signupRequestId } : {}),
          };
          identities.push(next);
          const nextSession: SharedLoginSessionState = {
            status: 'active',
            activePubkey: pubkey,
            updatedAt: timestamp,
            ...(createdByOrigin ? { updatedByOrigin: createdByOrigin } : {}),
          };
          await writeValidatedState(identities, nextSession);
          cacheDecodedKey(nsec, secretKey, pubkey);
          return toPublicAccount(next);
        } finally {
          secretKey.fill(0);
        }
      });
    },

    async importNsec(rawNsec: string, importOptions = {}): Promise<SharedLoginAccount> {
      const secretKey = decodeSharedLoginSecretKey(rawNsec);
      if (!secretKey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Enter a valid nsec secret key.');
      }
      const pubkey = getPublicKey(secretKey).toLowerCase();
      const canonicalNsec = nip19.nsecEncode(secretKey);
      const name = normalizeSharedLoginName(importOptions.name);
      const createdByOrigin = importOptions.createdByOrigin;

      return withLock(async () => {
        try {
          const { identities, session } = await readValidatedState();
          const existingIndex = identities.findIndex((item) => item.pubkey === pubkey);
          const timestamp = nextTimestamp(session?.updatedAt ?? 0);
          const nextSession: SharedLoginSessionState = {
            status: 'active',
            activePubkey: pubkey,
            updatedAt: timestamp,
            ...(createdByOrigin ? { updatedByOrigin: createdByOrigin } : {}),
          };
          if (existingIndex >= 0) {
            const existing = identities[existingIndex]!;
            const mergedName = name ?? existing.name;
            const upgraded: StoredSharedLoginNsecIdentity = {
              pubkey,
              method: 'nsec',
              nsec: canonicalNsec,
              ...(mergedName ? { name: mergedName } : {}),
              createdAt: existing.createdAt,
              updatedAt: timestamp,
              ...(existing.createdByOrigin ? { createdByOrigin: existing.createdByOrigin } : createdByOrigin ? { createdByOrigin } : {}),
              ...(existing.signupRequestId ? { signupRequestId: existing.signupRequestId } : {}),
            };
            identities[existingIndex] = upgraded;
            await writeValidatedState(identities, nextSession);
            cacheDecodedKey(canonicalNsec, secretKey, pubkey);
            return toPublicAccount(upgraded);
          }
          const created: StoredSharedLoginNsecIdentity = {
            pubkey,
            method: 'nsec',
            nsec: canonicalNsec,
            ...(name ? { name } : {}),
            createdAt: timestamp,
            updatedAt: timestamp,
            ...(createdByOrigin ? { createdByOrigin } : {}),
          };
          identities.push(created);
          await writeValidatedState(identities, nextSession);
          cacheDecodedKey(canonicalNsec, secretKey, pubkey);
          return toPublicAccount(created);
        } finally {
          secretKey.fill(0);
        }
      });
    },

    async importRemoteSigner(
      rawSession: SharedLoginRemoteSignerSession,
      importOptions = {},
    ): Promise<SharedLoginAccount> {
      const normalizedSession = normalizeSharedLoginRemoteSignerSession(rawSession);
      if (!normalizedSession) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid remote signer session.');
      }
      const pubkey = normalizedSession.pubkey;
      const name = normalizeSharedLoginName(importOptions.name);
      const createdByOrigin = importOptions.createdByOrigin;

      return withLock(async () => {
        const { identities, session } = await readValidatedState();
        const existingIndex = identities.findIndex((item) => item.pubkey === pubkey);
        const timestamp = nextTimestamp(session?.updatedAt ?? 0);
        const nextSession: SharedLoginSessionState = {
          status: 'active',
          activePubkey: pubkey,
          updatedAt: timestamp,
          ...(createdByOrigin ? { updatedByOrigin: createdByOrigin } : {}),
        };
        if (existingIndex >= 0) {
          const existing = identities[existingIndex]!;
          if (getStoredIdentityMethod(existing) === 'nsec') {
            // Never clobber an existing stored nsec when a remote signer for the same pubkey connects.
            if (name && existing.name !== name) {
              existing.name = name;
              existing.updatedAt = timestamp;
            }
            await writeValidatedState(identities, nextSession);
            return toPublicAccount(existing);
          }
          const mergedName = name ?? existing.name;
          const updated: StoredSharedLoginNip46Identity = {
            pubkey,
            method: 'nip46',
            remoteSigner: normalizedSession,
            ...(mergedName ? { name: mergedName } : {}),
            createdAt: existing.createdAt,
            updatedAt: timestamp,
            ...(existing.createdByOrigin ? { createdByOrigin: existing.createdByOrigin } : createdByOrigin ? { createdByOrigin } : {}),
          };
          identities[existingIndex] = updated;
          await writeValidatedState(identities, nextSession);
          return toPublicAccount(updated);
        }
        const created: StoredSharedLoginNip46Identity = {
          pubkey,
          method: 'nip46',
          remoteSigner: normalizedSession,
          ...(name ? { name } : {}),
          createdAt: timestamp,
          updatedAt: timestamp,
          ...(createdByOrigin ? { createdByOrigin } : {}),
        };
        identities.push(created);
        await writeValidatedState(identities, nextSession);
        return toPublicAccount(created);
      });
    },

    async registerExtension(
      rawPubkey: string,
      registerOptions = {},
    ): Promise<SharedLoginAccount> {
      const pubkey = normalizeSharedLoginPubkey(rawPubkey);
      if (!pubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Extension pubkey must be 64-char hex.');
      }
      const name = normalizeSharedLoginName(registerOptions.name);
      const createdByOrigin = registerOptions.createdByOrigin;

      return withLock(async () => {
        const { identities, session } = await readValidatedState();
        const existingIndex = identities.findIndex((item) => item.pubkey === pubkey);
        const timestamp = nextTimestamp(session?.updatedAt ?? 0);
        const nextSession: SharedLoginSessionState = {
          status: 'active',
          activePubkey: pubkey,
          updatedAt: timestamp,
          ...(createdByOrigin ? { updatedByOrigin: createdByOrigin } : {}),
        };
        if (existingIndex >= 0) {
          const existing = identities[existingIndex]!;
          // Preserve existing nsec or nip46 capability while activating this identity.
          if (name && existing.name !== name) {
            existing.name = name;
            existing.updatedAt = timestamp;
          }
          await writeValidatedState(identities, nextSession);
          return toPublicAccount(existing);
        }
        const created: StoredSharedLoginExtensionIdentity = {
          pubkey,
          method: 'extension',
          ...(name ? { name } : {}),
          createdAt: timestamp,
          updatedAt: timestamp,
          ...(createdByOrigin ? { createdByOrigin } : {}),
        };
        identities.push(created);
        await writeValidatedState(identities, nextSession);
        return toPublicAccount(created);
      });
    },

    async setActiveAccount(pubkey: string, activeOptions = {}): Promise<SharedLoginSession> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
      }
      return withLock(async () => {
        const { identities, session } = await readValidatedState();
        const target = identities.find((item) => item.pubkey === normalizedPubkey);
        if (!target) {
          throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Shared identity not found.');
        }
        const timestamp = nextTimestamp(session?.updatedAt ?? 0);
        const nextSession: SharedLoginSessionState = {
          status: 'active',
          activePubkey: normalizedPubkey,
          updatedAt: timestamp,
          ...(activeOptions.updatedByOrigin ? { updatedByOrigin: activeOptions.updatedByOrigin } : {}),
        };
        await writeValidatedState(identities, nextSession);
        return buildPublicSession(identities, nextSession, true);
      });
    },

    async signOut(signOutOptions = {}): Promise<SharedLoginSession> {
      return withLock(async () => {
        const { identities, session } = await readValidatedState();
        const timestamp = nextTimestamp(session?.updatedAt ?? 0);
        const nextSession: SharedLoginSessionState = {
          status: 'signed_out',
          updatedAt: timestamp,
          ...(signOutOptions.updatedByOrigin ? { updatedByOrigin: signOutOptions.updatedByOrigin } : {}),
        };
        await writeValidatedState(identities, nextSession);
        return buildPublicSession(identities, nextSession, true);
      });
    },

    async updateMetadata(pubkey: string, metadata: { name?: string }): Promise<SharedLoginAccount> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
      }
      const name = normalizeSharedLoginName(metadata.name);
      return withLock(async () => {
        const { identities, session } = await readValidatedState();
        const target = identities.find((item) => item.pubkey === normalizedPubkey);
        if (!target) {
          throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Shared identity not found.');
        }
        if (name !== undefined && target.name !== name) {
          target.name = name;
          target.updatedAt = now();
          await writeValidatedState(identities, session);
        }
        return toPublicAccount(target);
      });
    },

    async removeIdentity(pubkey: string): Promise<boolean> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) return false;
      return withLock(async () => {
        const { identities, session } = await readValidatedState();
        const remaining = identities.filter((item) => item.pubkey !== normalizedPubkey);
        if (remaining.length === identities.length) return false;
        let nextSession = session;
        if (session?.status === 'active' && session.activePubkey === normalizedPubkey) {
          const timestamp = nextTimestamp(session.updatedAt);
          const fallback = remaining.at(-1);
          nextSession = fallback
            ? { status: 'active', activePubkey: fallback.pubkey, updatedAt: timestamp }
            : { status: 'signed_out', updatedAt: timestamp };
        }
        await writeValidatedState(remaining, nextSession);
        for (const [nsec, cached] of [...decodedKeyCache.entries()]) {
          if (cached.pubkey === normalizedPubkey) evictCachedKey(nsec);
        }
        return true;
      });
    },

    async hasIdentity(pubkey: string): Promise<boolean> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) return false;
      const { identities } = await readValidatedState();
      return identities.some((item) => item.pubkey === normalizedPubkey);
    },

    async signEventForPubkey(pubkey: string, draft: EventTemplate): Promise<Event> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
      }
      const cleanDraft = sanitizeSharedLoginEventDraft(draft, normalizedPubkey);
      const { identities } = await readValidatedState();
      const identity = identities.find((item) => item.pubkey === normalizedPubkey);
      if (!identity) {
        throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Selected shared identity was not found.');
      }
      const method = getStoredIdentityMethod(identity);
      if (method === 'extension') {
        throw new SharedLoginError('SIGNING_FAILED', 'Browser extension identities must be signed locally via window.nostr.');
      }
      if (method === 'nip46') {
        const remote = createRemoteSignerForIdentity(identity as StoredSharedLoginNip46Identity);
        try {
          const signed = await remote.signEvent(cleanDraft);
          return verifySharedLoginSignedEvent(signed, normalizedPubkey, cleanDraft);
        } catch (error) {
          if (error instanceof SharedLoginError) throw error;
          throw new SharedLoginError(
            'SIGNING_FAILED',
            error instanceof Error && error.message ? error.message : 'Remote signer signing failed.',
          );
        }
      }
      const cached = resolveCachedKey((identity as StoredSharedLoginNsecIdentity).nsec);
      if (!cached) {
        throw new SharedLoginError('SIGNING_FAILED', 'Stored identity key is invalid.');
      }
      if (cached.pubkey !== normalizedPubkey) {
        throw new SharedLoginError('SIGNING_FAILED', 'Stored identity key mismatch.');
      }
      const signed = finalizeEvent(cleanDraft, cached.secretKey);
      return verifySharedLoginSignedEvent(signed, normalizedPubkey, cleanDraft);
    },

    async nip44EncryptForPubkey(pubkey: string, recipientPubkey: string, plaintext: string): Promise<string> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      const normalizedRecipient = normalizeSharedLoginPubkey(recipientPubkey);
      if (!normalizedPubkey || !normalizedRecipient) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
      }
      if (typeof plaintext !== 'string' || plaintext.length > MAX_SHARED_LOGIN_NIP44_TEXT_LENGTH) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid NIP-44 plaintext.');
      }
      const { identities } = await readValidatedState();
      const identity = identities.find((item) => item.pubkey === normalizedPubkey);
      if (!identity) {
        throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Selected shared identity was not found.');
      }
      const method = getStoredIdentityMethod(identity);
      if (method === 'extension') {
        throw new SharedLoginError('SIGNING_FAILED', 'Browser extension identities must encrypt locally via window.nostr.');
      }
      if (method === 'nip46') {
        const remote = createRemoteSignerForIdentity(identity as StoredSharedLoginNip46Identity);
        if (typeof remote.nip44Encrypt !== 'function') {
          throw new SharedLoginError('SIGNING_FAILED', 'Remote signer does not support NIP-44 encryption.');
        }
        try {
          const ciphertext = await remote.nip44Encrypt(normalizedRecipient, plaintext);
          if (typeof ciphertext !== 'string' || !ciphertext) {
            throw new SharedLoginError('SIGNING_FAILED', 'Remote signer returned invalid NIP-44 ciphertext.');
          }
          return ciphertext;
        } catch (error) {
          if (error instanceof SharedLoginError) throw error;
          throw new SharedLoginError(
            'SIGNING_FAILED',
            error instanceof Error && error.message ? error.message : 'Remote signer NIP-44 encryption failed.',
          );
        }
      }
      const cached = resolveCachedKey((identity as StoredSharedLoginNsecIdentity).nsec);
      if (!cached) {
        throw new SharedLoginError('SIGNING_FAILED', 'Stored identity key is invalid.');
      }
      if (cached.pubkey !== normalizedPubkey) {
        throw new SharedLoginError('SIGNING_FAILED', 'Stored identity key mismatch.');
      }
      try {
        const conversationKey = getCachedConversationKey(cached, normalizedRecipient);
        return nip44.v2.encrypt(plaintext, conversationKey);
      } catch {
        throw new SharedLoginError('SIGNING_FAILED', 'NIP-44 encryption failed.');
      }
    },

    async nip44DecryptForPubkey(pubkey: string, senderPubkey: string, ciphertext: string): Promise<string> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      const normalizedSender = normalizeSharedLoginPubkey(senderPubkey);
      if (!normalizedPubkey || !normalizedSender) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
      }
      if (typeof ciphertext !== 'string' || !ciphertext || ciphertext.length > MAX_SHARED_LOGIN_NIP44_TEXT_LENGTH) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid NIP-44 ciphertext.');
      }
      const { identities } = await readValidatedState();
      const identity = identities.find((item) => item.pubkey === normalizedPubkey);
      if (!identity) {
        throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Selected shared identity was not found.');
      }
      const method = getStoredIdentityMethod(identity);
      if (method === 'extension') {
        throw new SharedLoginError('SIGNING_FAILED', 'Browser extension identities must decrypt locally via window.nostr.');
      }
      if (method === 'nip46') {
        const remote = createRemoteSignerForIdentity(identity as StoredSharedLoginNip46Identity);
        if (typeof remote.nip44Decrypt !== 'function') {
          throw new SharedLoginError('SIGNING_FAILED', 'Remote signer does not support NIP-44 decryption.');
        }
        try {
          const plaintext = await remote.nip44Decrypt(normalizedSender, ciphertext);
          if (typeof plaintext !== 'string') {
            throw new SharedLoginError('SIGNING_FAILED', 'Remote signer returned invalid NIP-44 plaintext.');
          }
          return plaintext;
        } catch (error) {
          if (error instanceof SharedLoginError) throw error;
          throw new SharedLoginError(
            'SIGNING_FAILED',
            error instanceof Error && error.message ? error.message : 'Remote signer NIP-44 decryption failed.',
          );
        }
      }
      const cached = resolveCachedKey((identity as StoredSharedLoginNsecIdentity).nsec);
      if (!cached) {
        throw new SharedLoginError('SIGNING_FAILED', 'Stored identity key is invalid.');
      }
      if (cached.pubkey !== normalizedPubkey) {
        throw new SharedLoginError('SIGNING_FAILED', 'Stored identity key mismatch.');
      }
      try {
        const conversationKey = getCachedConversationKey(cached, normalizedSender);
        return nip44.v2.decrypt(ciphertext, conversationKey);
      } catch {
        throw new SharedLoginError('SIGNING_FAILED', 'NIP-44 decryption failed.');
      }
    },
  };
}

export interface SharedLoginBridgeHostWindow {
  readonly parent: unknown;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

export interface SharedLoginBridgeHostOptions {
  vault: SharedLoginVault;
  /** Best-effort notification of signed kind-0 events for saved accounts. */
  onProfile?: (event: Event) => void;
  storeBackend?: SharedLoginStoreBackend;
  allowedOrigins?: readonly string[];
  allowedHtreeApps?: readonly string[];
  hostOrigin?: string | null;
  win?: SharedLoginBridgeHostWindow;
}

export function createSharedLoginBridgeHost(options: SharedLoginBridgeHostOptions) {
  function observeProfile(event: Event): void {
    try { options.onProfile?.(event); } catch { /* Display caching must not block signing. */ }
  }

  const explicitAllowedOrigins = options.allowedOrigins !== undefined;
  const allowedOrigins = new Set(
    (options.allowedOrigins ?? DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS).map(normalizeOrigin),
  );
  const allowedHtreeApps = normalizeAllowedHtreeApps(options.allowedHtreeApps);
  const hostWindow: SharedLoginBridgeHostWindow | null = options.win
    ?? (typeof window !== 'undefined' ? (window as unknown as SharedLoginBridgeHostWindow) : null);

  function resolveCurrentHostOrigin(): string | null {
    if (options.hostOrigin !== undefined) return options.hostOrigin;
    return defaultWindowOrigin();
  }

  function isCallerOriginAllowed(rawOrigin: string): boolean {
    let callerOrigin: string;
    try {
      callerOrigin = normalizeOrigin(rawOrigin);
    } catch {
      return false;
    }
    const localHost = parseLocalHtreeAppOrigin(resolveCurrentHostOrigin());
    if (localHost) {
      const localCaller = parseLocalHtreeAppOrigin(callerOrigin);
      if (
        localCaller
        && localCaller.protocol === localHost.protocol
        && localCaller.npub === localHost.npub
        && localCaller.port === localHost.port
        && localCaller.app !== localHost.app
        && allowedHtreeApps.has(localCaller.app)
      ) {
        return true;
      }
      return explicitAllowedOrigins ? allowedOrigins.has(callerOrigin) : false;
    }
    return allowedOrigins.has(callerOrigin);
  }

  async function dispatchWithTransfer(
    request: SharedLoginBridgeRequest,
    callerOrigin: string,
  ): Promise<{ response: SharedLoginBridgeResponse; transfer: Transferable[] }> {
    const id = request.id;
    try {
      switch (request.method) {
        case 'ping':
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { version: 1 },
            },
            transfer: [],
          };
        case 'listAccounts': {
          const params = request.params ?? {};
          const includeExtension = params.includeExtension === true;
          const session = await options.vault.getSession({ includeExtension });
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { accounts: session.accounts, session },
            },
            transfer: [],
          };
        }
        case 'getSession': {
          const params = request.params ?? {};
          const includeExtension = params.includeExtension === true;
          const session = await options.vault.getSession({ includeExtension });
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { session },
            },
            transfer: [],
          };
        }
        case 'createAccount': {
          const params = request.params ?? {};
          const account = await options.vault.createIdentity({
            name: typeof params.name === 'string' ? params.name : undefined,
            signupRequestId: typeof params.signupRequestId === 'string' ? params.signupRequestId : undefined,
            createdByOrigin: callerOrigin,
          });
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { account },
            },
            transfer: [],
          };
        }
        case 'importNsec': {
          const params = request.params ?? {};
          if (typeof params.nsec !== 'string') {
            throw new SharedLoginError('INVALID_REQUEST', 'Missing secret key.');
          }
          const account = await options.vault.importNsec(params.nsec, {
            name: typeof params.name === 'string' ? params.name : undefined,
            createdByOrigin: callerOrigin,
          });
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { account },
            },
            transfer: [],
          };
        }
        case 'importRemoteSigner': {
          const params = request.params ?? {};
          const account = await options.vault.importRemoteSigner(
            params.session as SharedLoginRemoteSignerSession,
            {
              name: typeof params.name === 'string' ? params.name : undefined,
              createdByOrigin: callerOrigin,
            },
          );
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { account },
            },
            transfer: [],
          };
        }
        case 'registerExtensionAccount': {
          const params = request.params ?? {};
          if (typeof params.pubkey !== 'string') {
            throw new SharedLoginError('INVALID_REQUEST', 'Missing pubkey.');
          }
          const account = await options.vault.registerExtension(params.pubkey, {
            name: typeof params.name === 'string' ? params.name : undefined,
            createdByOrigin: callerOrigin,
          });
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { account },
            },
            transfer: [],
          };
        }
        case 'setActiveAccount': {
          const params = request.params ?? {};
          if (typeof params.pubkey !== 'string') {
            throw new SharedLoginError('INVALID_REQUEST', 'Missing pubkey.');
          }
          await options.vault.setActiveAccount(params.pubkey, { updatedByOrigin: callerOrigin });
          const session = await options.vault.getSession({
            includeExtension: params.includeExtension === true,
          });
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { session },
            },
            transfer: [],
          };
        }
        case 'removeAccount': {
          const params = request.params ?? {};
          if (typeof params.pubkey !== 'string') {
            throw new SharedLoginError('INVALID_REQUEST', 'Missing pubkey.');
          }
          const normalizedPubkey = normalizeSharedLoginPubkey(params.pubkey);
          if (!normalizedPubkey) {
            throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
          }
          const removed = await options.vault.removeIdentity(normalizedPubkey);
          const session = await options.vault.getSession({
            includeExtension: params.includeExtension === true,
          });
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { removed, session },
            },
            transfer: [],
          };
        }
        case 'signOut': {
          const params = request.params ?? {};
          await options.vault.signOut({ updatedByOrigin: callerOrigin });
          const session = await options.vault.getSession({
            includeExtension: params.includeExtension === true,
          });
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { session },
            },
            transfer: [],
          };
        }
        case 'updateAccountMetadata': {
          const params = request.params ?? {};
          if (typeof params.pubkey !== 'string') {
            throw new SharedLoginError('INVALID_REQUEST', 'Missing pubkey.');
          }
          const profileEvent = params.profileEvent === undefined
            ? undefined : verifyAccountProfile(params.profileEvent, params.pubkey);
          const account = await options.vault.updateMetadata(params.pubkey, {
            name: typeof params.name === 'string' ? params.name : undefined,
          });
          if (profileEvent) observeProfile(profileEvent);
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { account },
            },
            transfer: [],
          };
        }
        case 'getPublicKey': {
          const params = request.params ?? {};
          if (params.pubkey !== undefined) {
            const requested = normalizeSharedLoginPubkey(params.pubkey);
            if (!requested) {
              throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
            }
            if (!(await options.vault.hasIdentity(requested))) {
              throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Selected shared identity was not found.');
            }
            return {
              response: {
                protocol: SHARED_LOGIN_PROTOCOL,
                id,
                ok: true,
                result: { pubkey: requested },
              },
              transfer: [],
            };
          }
          const session = await options.vault.getSession({ includeExtension: false });
          const target = session.activeAccount ?? session.accounts.at(-1);
          if (!target) {
            throw new SharedLoginError('NO_ACCOUNT', 'No shared identity exists yet.');
          }
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { pubkey: target.pubkey },
            },
            transfer: [],
          };
        }
        case 'signEvent': {
          const params = request.params ?? {};
          if (typeof params.pubkey !== 'string') {
            throw new SharedLoginError('INVALID_REQUEST', 'Signing requires an explicit bound pubkey.');
          }
          const signed = await options.vault.signEventForPubkey(
            params.pubkey,
            params.event as EventTemplate,
          );
          if (signed.kind === 0) observeProfile(signed);
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { event: signed },
            },
            transfer: [],
          };
        }
        case 'nip44Encrypt': {
          const params = request.params ?? {};
          if (
            typeof params.pubkey !== 'string'
            || typeof params.recipientPubkey !== 'string'
            || typeof params.plaintext !== 'string'
          ) {
            throw new SharedLoginError('INVALID_REQUEST', 'NIP-44 encryption requires pubkey, recipientPubkey, and plaintext.');
          }
          const ciphertext = await options.vault.nip44EncryptForPubkey(
            params.pubkey,
            params.recipientPubkey,
            params.plaintext,
          );
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { ciphertext },
            },
            transfer: [],
          };
        }
        case 'nip44Decrypt': {
          const params = request.params ?? {};
          if (
            typeof params.pubkey !== 'string'
            || typeof params.senderPubkey !== 'string'
            || typeof params.ciphertext !== 'string'
          ) {
            throw new SharedLoginError('INVALID_REQUEST', 'NIP-44 decryption requires pubkey, senderPubkey, and ciphertext.');
          }
          const plaintext = await options.vault.nip44DecryptForPubkey(
            params.pubkey,
            params.senderPubkey,
            params.ciphertext,
          );
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { plaintext },
            },
            transfer: [],
          };
        }
        case 'blockHas': {
          const params = request.params ?? {};
          const hash = normalizeSharedLoginPubkey(params.hash);
          if (!hash) {
            throw new SharedLoginError('INVALID_REQUEST', 'Block hash must be 64-char hex.');
          }
          const exists = options.storeBackend ? await options.storeBackend.blockHas(hash) : false;
          return {
            response: { protocol: SHARED_LOGIN_PROTOCOL, id, ok: true, result: { exists } },
            transfer: [],
          };
        }
        case 'blockGet': {
          const params = request.params ?? {};
          const hash = normalizeSharedLoginPubkey(params.hash);
          if (!hash) {
            throw new SharedLoginError('INVALID_REQUEST', 'Block hash must be 64-char hex.');
          }
          const bytes = options.storeBackend ? await options.storeBackend.blockGet(hash) : null;
          if (!bytes) {
            return {
              response: { protocol: SHARED_LOGIN_PROTOCOL, id, ok: true, result: { found: false } },
              transfer: [],
            };
          }
          return {
            response: { protocol: SHARED_LOGIN_PROTOCOL, id, ok: true, result: { found: true, bytes } },
            transfer: [bytes],
          };
        }
        case 'blockPut': {
          const params = request.params ?? {};
          const hash = normalizeSharedLoginPubkey(params.hash);
          const bytes = toBoundedBlobBytes(params.bytes, MAX_SHARED_LOGIN_BLOCK_BYTES);
          if (!hash || !bytes) {
            throw new SharedLoginError('INVALID_REQUEST', 'Invalid shared cache block payload.');
          }
          const stored = options.storeBackend ? await options.storeBackend.blockPut(hash, bytes) : false;
          return {
            response: { protocol: SHARED_LOGIN_PROTOCOL, id, ok: true, result: { stored } },
            transfer: [],
          };
        }
        case 'blockDelete': {
          const params = request.params ?? {};
          const hash = normalizeSharedLoginPubkey(params.hash);
          if (!hash) {
            throw new SharedLoginError('INVALID_REQUEST', 'Block hash must be 64-char hex.');
          }
          const deleted = options.storeBackend ? await options.storeBackend.blockDelete(hash) : false;
          return {
            response: { protocol: SHARED_LOGIN_PROTOCOL, id, ok: true, result: { deleted } },
            transfer: [],
          };
        }
        case 'listRefs': {
          const params = request.params ?? {};
          const accountPubkey = normalizeSharedLoginPubkey(params.accountPubkey);
          const namespace = normalizeBlobNamespace(params.namespace);
          if (!accountPubkey || !namespace) {
            throw new SharedLoginError('INVALID_REQUEST', 'Invalid shared ref lookup parameters.');
          }
          const refs = options.storeBackend
            ? await options.storeBackend.listRefs(accountPubkey, namespace)
            : [];
          return {
            response: { protocol: SHARED_LOGIN_PROTOCOL, id, ok: true, result: { refs } },
            transfer: [],
          };
        }
        case 'putRef': {
          const params = request.params ?? {};
          const accountPubkey = normalizeSharedLoginPubkey(params.accountPubkey);
          const namespace = normalizeBlobNamespace(params.namespace);
          const rootHash = normalizeSharedLoginPubkey(params.rootHash);
          const source = normalizeBlobSource(params.source);
          const digest = normalizeSharedLoginPubkey(params.digest);
          const bytesSha256 = normalizeSharedLoginPubkey(params.bytesSha256);
          const graphRoot = params.graphRoot !== undefined
            ? normalizeSharedLoginPubkey(params.graphRoot)
            : undefined;
          const byteLength = typeof params.byteLength === 'number' ? params.byteLength : 0;
          const chunkCount = typeof params.chunkCount === 'number' && Number.isSafeInteger(params.chunkCount) && params.chunkCount > 0
            ? params.chunkCount
            : 1;
          if (
            !accountPubkey
            || !namespace
            || !rootHash
            || !source
            || !digest
            || !bytesSha256
            || (params.graphRoot !== undefined && !graphRoot)
            || !Number.isSafeInteger(byteLength)
            || byteLength <= 0
            || byteLength > MAX_SHARED_LOGIN_REF_BYTES
          ) {
            throw new SharedLoginError('INVALID_REQUEST', 'Invalid shared ref payload.');
          }
          let fallback: SharedLoginRefFallbackInput | undefined;
          if (params.fallback && typeof params.fallback === 'object') {
            const fb = params.fallback as Record<string, unknown>;
            const fbSource = normalizeBlobSource(fb.source);
            const fbDigest = normalizeSharedLoginPubkey(fb.digest);
            const fbSha = normalizeSharedLoginPubkey(fb.bytesSha256);
            const fbGraphRoot = fb.graphRoot !== undefined
              ? normalizeSharedLoginPubkey(fb.graphRoot)
              : undefined;
            const fbBytes = toBoundedBlobBytes(fb.bytes, MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES);
            if (fbSource && fbDigest && fbSha && (fb.graphRoot === undefined || fbGraphRoot) && fbBytes) {
              fallback = {
                source: fbSource,
                ...(fbGraphRoot ? { graphRoot: fbGraphRoot } : {}),
                digest: fbDigest,
                bytesSha256: fbSha,
                updatedAt: typeof fb.updatedAt === 'number' && Number.isFinite(fb.updatedAt) ? fb.updatedAt : Date.now(),
                bytes: fbBytes,
              };
            }
          }
          const blockHashes = Array.isArray(params.blockHashes)
            ? params.blockHashes
                .map((h) => normalizeSharedLoginPubkey(h))
                .filter((h): h is string => Boolean(h))
                .slice(0, 4096)
            : undefined;
          const ref = options.storeBackend
            ? await options.storeBackend.putRef({
                accountPubkey,
                namespace,
                writerOrigin: callerOrigin,
                rootHash,
                source,
                ...(graphRoot ? { graphRoot } : {}),
                digest,
                bytesSha256,
                byteLength,
                chunkCount,
                updatedAt: typeof params.updatedAt === 'number' && Number.isFinite(params.updatedAt)
                  ? params.updatedAt
                  : Date.now(),
                ...(blockHashes ? { blockHashes } : {}),
                ...(fallback ? { fallback } : {}),
              })
            : null;
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { stored: Boolean(ref), ref },
            },
            transfer: [],
          };
        }
        default:
          throw new SharedLoginError('INVALID_REQUEST', 'Unsupported method.');
      }
    } catch (error) {
      const code = error instanceof SharedLoginError ? error.code : 'SIGNING_FAILED';
      const message = error instanceof SharedLoginError ? error.message : 'Shared login request failed.';
      return {
        response: {
          protocol: SHARED_LOGIN_PROTOCOL,
          id,
          ok: false,
          error: { code, message },
        },
        transfer: [],
      };
    }
  }

  async function dispatch(
    request: SharedLoginBridgeRequest,
    callerOrigin: string,
  ): Promise<SharedLoginBridgeResponse> {
    return (await dispatchWithTransfer(request, callerOrigin)).response;
  }

  function onMessage(event: MessageEvent): void {
    if (!hostWindow) return;
    // Must be embedded in a parent frame, and message must come from exact parent window & exact allowed origin.
    if (hostWindow.parent === hostWindow) return;
    if (event.source !== hostWindow.parent) return;
    if (!isCallerOriginAllowed(event.origin)) return;

    const data = event.data as Partial<SharedLoginBridgeRequest> | null;
    if (!data || typeof data !== 'object' || data.protocol !== SHARED_LOGIN_PROTOCOL) return;
    if (typeof data.id !== 'string' || !data.id || typeof data.method !== 'string') return;

    const callerOrigin = event.origin;
    const replyTarget = event.source as {
      postMessage?: (message: unknown, targetOrigin: string, transfer?: Transferable[]) => void;
    } | null;
    const postReply = replyTarget?.postMessage;
    if (typeof postReply !== 'function') return;

    void dispatchWithTransfer(data as SharedLoginBridgeRequest, callerOrigin).then(({ response, transfer }) => {
      try {
        if (transfer.length > 0) {
          postReply.call(replyTarget, response, callerOrigin, transfer);
        } else {
          postReply.call(replyTarget, response, callerOrigin);
        }
      } catch {
        // Parent frame navigated away before response could be posted.
      }
    });
  }

  function start(): () => void {
    if (!hostWindow) return () => {};
    hostWindow.addEventListener('message', onMessage);
    return () => {
      hostWindow.removeEventListener('message', onMessage);
    };
  }

  return {
    allowedOrigins,
    dispatch,
    onMessage,
    start,
  };
}
