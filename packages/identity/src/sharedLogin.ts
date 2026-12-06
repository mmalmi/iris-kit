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
export const DEFAULT_SHARED_LOGIN_BRIDGE_PATH = '/bridge';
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
] as const;

export const IRIS_LOGIN_QUERY_PARAM = 'irisLogin';
export const IRIS_LOGIN_ENABLED_STORAGE_KEY = 'iris:shared-login:enabled';
export const IRIS_LOGIN_SELECTION_STORAGE_KEY = 'iris:shared-login:selection';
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
const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_SIGNUP_REQUEST_ID_LENGTH = 128;

export interface SharedLoginAccount {
  pubkey: string;
  npub: string;
  name?: string;
  createdAt: number;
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

export function normalizeSharedLoginName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
  return trimmed.length > 0 ? trimmed : undefined;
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
  origin: string = DEFAULT_SHARED_LOGIN_ORIGIN,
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
  allowedOrigins: readonly string[] = DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS,
): boolean {
  if (!origin) return false;
  let normalized: string;
  try {
    normalized = normalizeOrigin(origin);
  } catch {
    return false;
  }
  for (const candidate of allowedOrigins) {
    try {
      if (normalizeOrigin(candidate) === normalized) return true;
    } catch {
      // Ignore invalid allowlist entry.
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

export function writeSharedLoginSelection(
  selection: SharedLoginSelection | null,
  storage: SharedLoginStorage | null = defaultStorage(),
): void {
  try {
    if (!storage) return;
    if (!selection) {
      storage.removeItem(IRIS_LOGIN_SELECTION_STORAGE_KEY);
      return;
    }
    if (selection.kind === 'signed_out') {
      storage.setItem(IRIS_LOGIN_SELECTION_STORAGE_KEY, JSON.stringify({ kind: 'signed_out' }));
      return;
    }
    const pubkey = normalizeSharedLoginPubkey(selection.pubkey);
    if (!pubkey) return;
    const payload = selection.kind === 'shared'
      ? { kind: 'shared', pubkey, ...(normalizeSharedLoginName(selection.name) ? { name: normalizeSharedLoginName(selection.name) } : {}) }
      : { kind: 'local', pubkey };
    storage.setItem(IRIS_LOGIN_SELECTION_STORAGE_KEY, JSON.stringify(payload));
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
  return name ? { pubkey, npub, name, createdAt } : { pubkey, npub, createdAt };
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
  | 'createAccount'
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
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  doc?: Pick<Document, 'createElement' | 'body' | 'documentElement'>;
}

export interface SharedLoginClient {
  readonly origin: string;
  ping(options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<boolean>;
  listAccounts(options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<SharedLoginAccount[]>;
  createAccount(options?: {
    name?: string;
    signupRequestId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<SharedLoginAccount>;
  updateAccountMetadata(
    pubkey: string,
    metadata: { name?: string },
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

export function createSharedLoginClient(options: SharedLoginClientOptions = {}): SharedLoginClient {
  const origin = normalizeOrigin(options.origin ?? DEFAULT_SHARED_LOGIN_ORIGIN);
  const bridgePath = options.bridgePath ?? DEFAULT_SHARED_LOGIN_BRIDGE_PATH;
  const bridgeUrl = new URL(bridgePath, origin).toString();
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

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
      const result = await request('listAccounts', undefined, optionsArg);
      const raw = result.accounts;
      if (!Array.isArray(raw)) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid account list.');
      }
      return raw
        .map((entry) => parseSharedLoginAccount(entry))
        .filter((entry): entry is SharedLoginAccount => Boolean(entry));
    },

    async createAccount(optionsArg = {}): Promise<SharedLoginAccount> {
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
      return account;
    },

    async updateAccountMetadata(pubkey, metadata, optionsArg = {}): Promise<SharedLoginAccount> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Account pubkey must be 64-char hex.');
      }
      const name = normalizeSharedLoginName(metadata.name);
      const result = await request(
        'updateAccountMetadata',
        { pubkey: normalizedPubkey, ...(name ? { name } : {}) },
        optionsArg,
      );
      const account = parseSharedLoginAccount(result.account);
      if (!account || account.pubkey !== normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Shared login returned an invalid updated account.');
      }
      return account;
    },

    async getPublicKey(expectedPubkey, optionsArg = {}): Promise<string> {
      const normalizedExpected = normalizeSharedLoginPubkey(expectedPubkey);
      if (!normalizedExpected) {
        throw new SharedLoginError('INVALID_REQUEST', 'Selected pubkey must be 64-char hex.');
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
      const result = await request(
        'signEvent',
        { pubkey: normalizedExpected, event: sanitizedDraft },
        optionsArg,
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
      const result = await request(
        'nip44Encrypt',
        { pubkey: normalizedExpected, recipientPubkey: normalizedRecipient, plaintext },
        optionsArg,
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
      const result = await request(
        'nip44Decrypt',
        { pubkey: normalizedExpected, senderPubkey: normalizedSender, ciphertext },
        optionsArg,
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

// ============================================================================
// Signer-origin vault & bridge host (used by login.iris.to and unit tests)
// ============================================================================

export interface StoredSharedLoginIdentity {
  pubkey: string;
  nsec: string;
  name?: string;
  createdAt: number;
  updatedAt: number;
  createdByOrigin?: string;
  signupRequestId?: string;
}

export interface SharedLoginVaultStore {
  readAll(): Promise<StoredSharedLoginIdentity[]>;
  writeAll(identities: StoredSharedLoginIdentity[]): Promise<void>;
}

export interface SharedLoginVault {
  listPublicAccounts(): Promise<SharedLoginAccount[]>;
  listStoredIdentities(): Promise<StoredSharedLoginIdentity[]>;
  createIdentity(options?: {
    name?: string;
    signupRequestId?: string;
    createdByOrigin?: string;
  }): Promise<SharedLoginAccount>;
  importNsec(nsec: string, options?: { name?: string }): Promise<SharedLoginAccount>;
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

function validateStoredIdentity(
  value: unknown,
  resolveKey: (nsec: string) => CachedVaultKey | null,
): StoredSharedLoginIdentity | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  const pubkey = normalizeSharedLoginPubkey(candidate.pubkey);
  if (!pubkey || typeof candidate.nsec !== 'string') return null;
  const cached = resolveKey(candidate.nsec);
  if (!cached || cached.pubkey !== pubkey) return null;
  const createdAt = typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
    ? candidate.createdAt
    : Date.now();
  const updatedAt = typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
    ? candidate.updatedAt
    : createdAt;
  const name = normalizeSharedLoginName(candidate.name);
  const createdByOrigin = typeof candidate.createdByOrigin === 'string' ? candidate.createdByOrigin : undefined;
  const signupRequestId = normalizeSignupRequestId(candidate.signupRequestId);
  return {
    pubkey,
    nsec: candidate.nsec,
    ...(name ? { name } : {}),
    createdAt,
    updatedAt,
    ...(createdByOrigin ? { createdByOrigin } : {}),
    ...(signupRequestId ? { signupRequestId } : {}),
  };
}

export function createSharedLoginVault(
  store: SharedLoginVaultStore,
  options: { withLock?: <T>(fn: () => Promise<T>) => Promise<T>; now?: () => number } = {},
): SharedLoginVault {
  const withLock = options.withLock ?? (async <T>(fn: () => Promise<T>) => fn());
  const now = options.now ?? (() => Date.now());
  const decodedKeyCache = new Map<string, CachedVaultKey>();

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
    return {
      pubkey: identity.pubkey,
      npub: decodedKeyCache.get(identity.nsec)?.npub ?? nip19.npubEncode(identity.pubkey),
      ...(identity.name ? { name: identity.name } : {}),
      createdAt: identity.createdAt,
    };
  }

  async function readValidated(): Promise<StoredSharedLoginIdentity[]> {
    const raw = await store.readAll();
    const byPubkey = new Map<string, StoredSharedLoginIdentity>();
    const activeNsecs = new Set<string>();
    for (const item of raw) {
      const valid = validateStoredIdentity(item, resolveCachedKey);
      if (valid) {
        byPubkey.set(valid.pubkey, valid);
        activeNsecs.add(valid.nsec);
      }
    }
    for (const cachedNsec of [...decodedKeyCache.keys()]) {
      if (!activeNsecs.has(cachedNsec)) evictCachedKey(cachedNsec);
    }
    return [...byPubkey.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  return {
    async listPublicAccounts(): Promise<SharedLoginAccount[]> {
      const identities = await readValidated();
      return identities.map(toPublicAccount);
    },

    async listStoredIdentities(): Promise<StoredSharedLoginIdentity[]> {
      return readValidated();
    },

    async createIdentity(createOptions = {}): Promise<SharedLoginAccount> {
      const name = normalizeSharedLoginName(createOptions.name);
      const signupRequestId = normalizeSignupRequestId(createOptions.signupRequestId);
      const createdByOrigin = createOptions.createdByOrigin;

      return withLock(async () => {
        const identities = await readValidated();
        if (signupRequestId) {
          const existing = identities.find((item) =>
            item.signupRequestId === signupRequestId
            && (!createdByOrigin || !item.createdByOrigin || item.createdByOrigin === createdByOrigin),
          );
          if (existing) {
            if (name && existing.name !== name) {
              existing.name = name;
              existing.updatedAt = now();
              await store.writeAll(identities);
            }
            return toPublicAccount(existing);
          }
        }

        const secretKey = generateSecretKey();
        try {
          const pubkey = getPublicKey(secretKey).toLowerCase();
          const nsec = nip19.nsecEncode(secretKey);
          const timestamp = now();
          const next: StoredSharedLoginIdentity = {
            pubkey,
            nsec,
            ...(name ? { name } : {}),
            createdAt: timestamp,
            updatedAt: timestamp,
            ...(createdByOrigin ? { createdByOrigin } : {}),
            ...(signupRequestId ? { signupRequestId } : {}),
          };
          identities.push(next);
          await store.writeAll(identities);
          cacheDecodedKey(nsec, secretKey, pubkey);
          return toPublicAccount(next);
        } finally {
          secretKey.fill(0);
        }
      });
    },

    async importNsec(rawNsec: string, importOptions = {}): Promise<SharedLoginAccount> {
      const trimmed = rawNsec.trim();
      let decoded: ReturnType<typeof nip19.decode>;
      try {
        decoded = nip19.decode(trimmed);
      } catch {
        throw new SharedLoginError('INVALID_REQUEST', 'Enter a valid nsec secret key.');
      }
      if (decoded.type !== 'nsec') {
        throw new SharedLoginError('INVALID_REQUEST', 'Enter a valid nsec secret key.');
      }
      const secretKey = decoded.data as Uint8Array;
      const pubkey = getPublicKey(secretKey).toLowerCase();
      const canonicalNsec = nip19.nsecEncode(secretKey);
      const name = normalizeSharedLoginName(importOptions.name);

      return withLock(async () => {
        try {
          const identities = await readValidated();
          const existing = identities.find((item) => item.pubkey === pubkey);
          const timestamp = now();
          if (existing) {
            if (name) {
              existing.name = name;
              existing.updatedAt = timestamp;
              await store.writeAll(identities);
            }
            cacheDecodedKey(existing.nsec, secretKey, pubkey);
            return toPublicAccount(existing);
          }
          const created: StoredSharedLoginIdentity = {
            pubkey,
            nsec: canonicalNsec,
            ...(name ? { name } : {}),
            createdAt: timestamp,
            updatedAt: timestamp,
          };
          identities.push(created);
          await store.writeAll(identities);
          cacheDecodedKey(canonicalNsec, secretKey, pubkey);
          return toPublicAccount(created);
        } finally {
          secretKey.fill(0);
        }
      });
    },

    async updateMetadata(pubkey: string, metadata: { name?: string }): Promise<SharedLoginAccount> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
      }
      const name = normalizeSharedLoginName(metadata.name);
      return withLock(async () => {
        const identities = await readValidated();
        const target = identities.find((item) => item.pubkey === normalizedPubkey);
        if (!target) {
          throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Shared identity not found.');
        }
        if (name !== undefined && target.name !== name) {
          target.name = name;
          target.updatedAt = now();
          await store.writeAll(identities);
        }
        return toPublicAccount(target);
      });
    },

    async removeIdentity(pubkey: string): Promise<boolean> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) return false;
      return withLock(async () => {
        const identities = await readValidated();
        const remaining = identities.filter((item) => item.pubkey !== normalizedPubkey);
        if (remaining.length === identities.length) return false;
        await store.writeAll(remaining);
        for (const [nsec, cached] of [...decodedKeyCache.entries()]) {
          if (cached.pubkey === normalizedPubkey) evictCachedKey(nsec);
        }
        return true;
      });
    },

    async hasIdentity(pubkey: string): Promise<boolean> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) return false;
      const identities = await readValidated();
      return identities.some((item) => item.pubkey === normalizedPubkey);
    },

    async signEventForPubkey(pubkey: string, draft: EventTemplate): Promise<Event> {
      const normalizedPubkey = normalizeSharedLoginPubkey(pubkey);
      if (!normalizedPubkey) {
        throw new SharedLoginError('INVALID_REQUEST', 'Invalid pubkey.');
      }
      const cleanDraft = sanitizeSharedLoginEventDraft(draft, normalizedPubkey);
      const identities = await readValidated();
      const identity = identities.find((item) => item.pubkey === normalizedPubkey);
      if (!identity) {
        throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Selected shared identity was not found.');
      }
      const cached = resolveCachedKey(identity.nsec);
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
      const identities = await readValidated();
      const identity = identities.find((item) => item.pubkey === normalizedPubkey);
      if (!identity) {
        throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Selected shared identity was not found.');
      }
      const cached = resolveCachedKey(identity.nsec);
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
      const identities = await readValidated();
      const identity = identities.find((item) => item.pubkey === normalizedPubkey);
      if (!identity) {
        throw new SharedLoginError('ACCOUNT_NOT_FOUND', 'Selected shared identity was not found.');
      }
      const cached = resolveCachedKey(identity.nsec);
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
  storeBackend?: SharedLoginStoreBackend;
  allowedOrigins?: readonly string[];
  win?: SharedLoginBridgeHostWindow;
}

export function createSharedLoginBridgeHost(options: SharedLoginBridgeHostOptions) {
  const allowedOrigins = new Set(
    (options.allowedOrigins ?? DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS).map(normalizeOrigin),
  );
  const hostWindow: SharedLoginBridgeHostWindow | null = options.win
    ?? (typeof window !== 'undefined' ? (window as unknown as SharedLoginBridgeHostWindow) : null);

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
          const accounts = await options.vault.listPublicAccounts();
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { accounts },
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
        case 'updateAccountMetadata': {
          const params = request.params ?? {};
          if (typeof params.pubkey !== 'string') {
            throw new SharedLoginError('INVALID_REQUEST', 'Missing pubkey.');
          }
          const account = await options.vault.updateMetadata(params.pubkey, {
            name: typeof params.name === 'string' ? params.name : undefined,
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
          const accounts = await options.vault.listPublicAccounts();
          const latest = accounts.at(-1);
          if (!latest) {
            throw new SharedLoginError('NO_ACCOUNT', 'No shared identity exists yet.');
          }
          return {
            response: {
              protocol: SHARED_LOGIN_PROTOCOL,
              id,
              ok: true,
              result: { pubkey: latest.pubkey },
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
    if (!allowedOrigins.has(event.origin)) return;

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
