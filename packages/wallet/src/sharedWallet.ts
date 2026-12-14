export const SHARED_WALLET_PROTOCOL = 'iris-wallet-v1' as const;
export const DEFAULT_SHARED_WALLET_ORIGIN = 'https://wallet.iris.to';
export const DEFAULT_SHARED_WALLET_BRIDGE_PATH = '/bridge';
export const DEFAULT_SHARED_WALLET_EMBED_PATH = '/embed';
export const DEFAULT_SHARED_WALLET_ID = 'default';

export const DEFAULT_SHARED_WALLET_ALLOWED_ORIGINS = [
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
] as const;

export const IRIS_WALLET_QUERY_PARAM = 'irisWallet';
export const IRIS_WALLET_ENABLED_STORAGE_KEY = 'iris:shared-wallet:enabled';
export const IRIS_WALLET_SELECTION_STORAGE_KEY = 'iris:shared-wallet:wallet-id';

const WALLET_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const MAX_WALLET_NAME_LENGTH = 60;
const DEFAULT_CONNECT_TIMEOUT_MS = 4_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
const PAYMENT_REQUEST_TIMEOUT_MS = 45_000;
const CLAIM_REQUEST_TIMEOUT_MS = 45_000;
const TOKEN_REQUEST_TIMEOUT_MS = 120_000;

export type SharedWalletPurpose = 'interactive' | 'zap' | 'routing';
export type SharedWalletKind = 'main' | 'routing' | 'custom';
export type SharedWalletOperationKind = 'mint' | 'melt' | 'send' | 'receive';

export interface SharedWalletSummary {
  id: string;
  name: string;
  kind: SharedWalletKind;
  createdAt: number;
  updatedAt: number;
  spendableBits?: number;
  reservedBits?: number;
  totalBits?: number;
}

export interface SharedWalletBalance {
  mintUrl: string;
  spendableBits: number;
  reservedBits: number;
  totalBits: number;
}

export interface SharedWalletMint {
  url: string;
  name: string;
  trusted: boolean;
}

export interface SharedWalletHistoryItem {
  id: string;
  operationId: string | null;
  kind: SharedWalletOperationKind;
  state: string;
  amountBits: number;
  mintUrl: string;
  createdAt: number;
  updatedAt: number;
  error: string | null;
}

export interface SharedWalletSnapshot {
  walletId: string;
  walletName: string;
  initialized: boolean;
  active: boolean;
  spendableBits: number;
  reservedBits: number;
  totalBits: number;
  balances: SharedWalletBalance[];
  mints: SharedWalletMint[];
  history: SharedWalletHistoryItem[];
  updatedAt: number;
}

export interface SharedWalletPreparedOperation {
  operationId: string;
  amountBits: number;
  feeBits: number;
  mintUrl: string;
  state: string;
}

export interface SharedWalletMintInvoice extends SharedWalletPreparedOperation {
  invoice: string;
  expiresAt: number | null;
}

export interface SharedWalletPaymentResult extends SharedWalletPreparedOperation {
  status: 'paid' | 'pending';
}

export interface SharedWalletPaymentQuote extends SharedWalletPreparedOperation {
  status: 'prepared';
  totalBits: number;
}

export interface SharedWalletTokenResult extends SharedWalletPreparedOperation {
  token: string;
}

export interface SharedWalletTokenPreview {
  mintUrl: string;
  unit: string;
  memo: string | null;
  amountBits?: number;
  known: boolean;
  trusted: boolean;
}

export type SharedWalletExternalMintQuoteState = 'PAID' | 'ISSUED' | 'INFLIGHT';

export interface SharedWalletExternalMintQuote {
  mintUrl: string;
  quoteId: string;
  request: string;
  amountBits: number;
  state: SharedWalletExternalMintQuoteState;
  locked: boolean;
  expiresAt: number;
  paidAt?: number;
}

export interface SharedWalletLockedMintQuote {
  mintUrl: string;
  quoteId: string;
  request: string;
  amountBits: number;
  pubkey: string | null;
}

export interface SharedWalletBlindedMessage {
  amount: number;
  id: string;
  B_: string;
}

export interface SharedWalletPreparedLockedMintClaim {
  claimId: string;
  mintUrl: string;
  quoteId: string;
  amountBits: number;
  pubkey: string | null;
  outputs: SharedWalletBlindedMessage[];
}

export interface SharedWalletClaimExternalQuotesResult {
  claimedCount: number;
  claimedBits: number;
  pendingCount: number;
  failedCount: number;
  lockedCount: number;
  lockedQuotes?: SharedWalletLockedMintQuote[];
  untrustedMints: string[];
  unreachableMints?: string[];
  error: string | null;
}

export interface SharedWalletPingResult {
  protocol: typeof SHARED_WALLET_PROTOCOL;
  version: 1;
  defaultWalletId: string;
  capabilities: string[];
}

export interface SharedWalletListResult {
  defaultWalletId: string;
  wallets: SharedWalletSummary[];
}

export interface SharedWalletStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type SharedWalletErrorCode =
  | 'BRIDGE_UNAVAILABLE'
  | 'BRIDGE_TIMEOUT'
  | 'UNAUTHORIZED_ORIGIN'
  | 'INVALID_REQUEST'
  | 'WALLET_NOT_FOUND'
  | 'SPEND_DENIED'
  | 'OPERATION_FAILED'
  | 'ABORTED';

export class SharedWalletError extends Error {
  readonly code: SharedWalletErrorCode;
  readonly paymentStarted: boolean;

  constructor(code: SharedWalletErrorCode, message: string, paymentStarted = false) {
    super(message);
    this.name = 'SharedWalletError';
    this.code = code;
    this.paymentStarted = paymentStarted;
  }
}

export class SharedWalletUnavailableError extends SharedWalletError {
  constructor(message = 'Shared Cashu wallet is unavailable.') {
    super('BRIDGE_UNAVAILABLE', message, false);
    this.name = 'SharedWalletUnavailableError';
  }
}

export function isSharedWalletUnavailableError(error: unknown): error is SharedWalletUnavailableError {
  return error instanceof SharedWalletError && (
    error.code === 'BRIDGE_UNAVAILABLE' || error.code === 'BRIDGE_TIMEOUT'
  );
}

export function normalizeSharedWalletOrigin(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`Unsupported shared wallet origin protocol: ${url.protocol}`);
  }
  return url.origin;
}

export function normalizeSharedWalletId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || !WALLET_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function normalizeSharedWalletName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed) return undefined;
  return trimmed.slice(0, MAX_WALLET_NAME_LENGTH);
}

export function normalizeSharedWalletKind(value: unknown): SharedWalletKind {
  if (value === 'main' || value === 'routing' || value === 'custom') {
    return value;
  }
  return 'custom';
}

export function normalizeSharedWalletPurpose(value: unknown): SharedWalletPurpose | undefined {
  if (value === 'interactive' || value === 'zap' || value === 'routing') {
    return value;
  }
  return undefined;
}

export function getSharedWalletUrl(options: {
  origin?: string;
  walletId?: string;
  hash?: string;
} = {}): string {
  const origin = normalizeSharedWalletOrigin(options.origin ?? DEFAULT_SHARED_WALLET_ORIGIN);
  const url = new URL('/', origin);
  const walletId = normalizeSharedWalletId(options.walletId);
  if (walletId && walletId !== DEFAULT_SHARED_WALLET_ID) {
    url.searchParams.set('wallet', walletId);
  }
  if (options.hash) {
    url.hash = options.hash.startsWith('#') ? options.hash : `#${options.hash}`;
  }
  return url.toString();
}

export function getSharedWalletBackupUrl(
  walletId?: string,
  origin: string = DEFAULT_SHARED_WALLET_ORIGIN,
): string {
  return getSharedWalletUrl({ origin, walletId, hash: 'backup' });
}

export function getSharedWalletEmbedUrl(options: {
  origin?: string;
  embedPath?: string;
  walletId?: string;
  theme?: 'dark' | 'light';
} = {}): string {
  const origin = normalizeSharedWalletOrigin(options.origin ?? DEFAULT_SHARED_WALLET_ORIGIN);
  const url = new URL(options.embedPath ?? DEFAULT_SHARED_WALLET_EMBED_PATH, origin);
  const walletId = normalizeSharedWalletId(options.walletId);
  if (walletId && walletId !== DEFAULT_SHARED_WALLET_ID) {
    url.searchParams.set('wallet', walletId);
  }
  if (options.theme === 'dark' || options.theme === 'light') {
    url.searchParams.set('theme', options.theme);
  }
  return url.toString();
}

export function parseSharedWalletParam(href: string): boolean | null {
  try {
    const url = new URL(href);
    const fromSearch = url.searchParams.get(IRIS_WALLET_QUERY_PARAM);
    if (fromSearch === '1') return true;
    if (fromSearch === '0') return false;

    const hashQueryIndex = url.hash.indexOf('?');
    if (hashQueryIndex >= 0) {
      const hashParams = new URLSearchParams(url.hash.slice(hashQueryIndex + 1));
      const fromHash = hashParams.get(IRIS_WALLET_QUERY_PARAM);
      if (fromHash === '1') return true;
      if (fromHash === '0') return false;
    }
    return null;
  } catch {
    return null;
  }
}

export function stripSharedWalletParamFromUrl(href: string): string {
  try {
    const url = new URL(href);
    let changed = false;
    if (url.searchParams.has(IRIS_WALLET_QUERY_PARAM)) {
      url.searchParams.delete(IRIS_WALLET_QUERY_PARAM);
      changed = true;
    }
    let nextHash = url.hash;
    const hashQueryIndex = url.hash.indexOf('?');
    if (hashQueryIndex >= 0) {
      const hashBase = url.hash.slice(0, hashQueryIndex);
      const hashParams = new URLSearchParams(url.hash.slice(hashQueryIndex + 1));
      if (hashParams.has(IRIS_WALLET_QUERY_PARAM)) {
        hashParams.delete(IRIS_WALLET_QUERY_PARAM);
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

function defaultStorage(): SharedWalletStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function defaultWindowOrigin(): string | null {
  try {
    return typeof window !== 'undefined' && typeof window.location?.origin === 'string'
      ? window.location.origin
      : null;
  } catch {
    return null;
  }
}

export function isDefaultSharedWalletOrigin(
  origin: string | null | undefined = defaultWindowOrigin(),
  allowedOrigins: readonly string[] = DEFAULT_SHARED_WALLET_ALLOWED_ORIGINS,
): boolean {
  if (!origin) return false;
  let normalized: string;
  try {
    normalized = normalizeSharedWalletOrigin(origin);
  } catch {
    return false;
  }
  for (const candidate of allowedOrigins) {
    try {
      if (normalizeSharedWalletOrigin(candidate) === normalized) return true;
    } catch {
      // Ignore invalid allowlist entry.
    }
  }
  return false;
}

export interface SharedWalletEnabledOptions {
  origin?: string | null;
  allowedOrigins?: readonly string[];
  defaultEnabled?: boolean;
}

export function isSharedWalletEnabled(
  storage: SharedWalletStorage | null = defaultStorage(),
  options: SharedWalletEnabledOptions = {},
): boolean {
  if (storage) {
    try {
      const stored = storage.getItem(IRIS_WALLET_ENABLED_STORAGE_KEY);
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
  return isDefaultSharedWalletOrigin(options.origin, options.allowedOrigins);
}

export interface ApplySharedWalletFlagOptions {
  href?: string;
  storage?: SharedWalletStorage | null;
  replaceUrl?: (nextRelativeUrl: string) => void;
  stripParam?: boolean;
  origin?: string | null;
  allowedOrigins?: readonly string[];
  defaultEnabled?: boolean;
}

export interface ApplySharedWalletFlagResult {
  enabled: boolean;
  flagFromUrl: boolean | null;
  changed: boolean;
}

export function applySharedWalletFlag(
  options: ApplySharedWalletFlagOptions = {},
): ApplySharedWalletFlagResult {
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
  const enabledOptions: SharedWalletEnabledOptions = {
    origin,
    allowedOrigins: options.allowedOrigins,
    defaultEnabled: options.defaultEnabled,
  };
  const previous = isSharedWalletEnabled(storage, enabledOptions);
  const flagFromUrl = href ? parseSharedWalletParam(href) : null;

  let persisted = false;
  if (flagFromUrl !== null) {
    try {
      if (storage) {
        storage.setItem(IRIS_WALLET_ENABLED_STORAGE_KEY, flagFromUrl ? '1' : '0');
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
      const stripped = stripSharedWalletParamFromUrl(href);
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

export function readSharedWalletSelection(
  storage: SharedWalletStorage | null = defaultStorage(),
): string {
  if (!storage) return DEFAULT_SHARED_WALLET_ID;
  try {
    return normalizeSharedWalletId(storage.getItem(IRIS_WALLET_SELECTION_STORAGE_KEY))
      ?? DEFAULT_SHARED_WALLET_ID;
  } catch {
    return DEFAULT_SHARED_WALLET_ID;
  }
}

export function writeSharedWalletSelection(
  walletId: string | null,
  storage: SharedWalletStorage | null = defaultStorage(),
): string {
  const normalized = normalizeSharedWalletId(walletId) ?? DEFAULT_SHARED_WALLET_ID;
  if (!storage) return normalized;
  try {
    if (normalized === DEFAULT_SHARED_WALLET_ID) {
      storage.removeItem(IRIS_WALLET_SELECTION_STORAGE_KEY);
    } else {
      storage.setItem(IRIS_WALLET_SELECTION_STORAGE_KEY, normalized);
    }
  } catch {
    // Selection persistence is optional when storage is restricted.
  }
  return normalized;
}

export type SharedWalletBridgeMethod =
  | 'ping'
  | 'listWallets'
  | 'createWallet'
  | 'renameWallet'
  | 'initialize'
  | 'getSnapshot'
  | 'setActive'
  | 'addMint'
  | 'setMintTrusted'
  | 'createMintInvoice'
  | 'refreshMint'
  | 'claimExternalMintQuotes'
  | 'prepareLockedMintClaim'
  | 'completeLockedMintClaim'
  | 'sendToken'
  | 'inspectToken'
  | 'receiveToken'
  | 'preparePayment'
  | 'executePayment'
  | 'payInvoice'
  | 'refreshPayment'
  | 'cancelOperation'
  | 'subscribe'
  | 'openPort';

interface SharedWalletBridgeRequest {
  protocol: typeof SHARED_WALLET_PROTOCOL;
  id: string;
  method: SharedWalletBridgeMethod;
  params?: Record<string, unknown>;
}

interface SharedWalletBridgeResponse {
  protocol: typeof SHARED_WALLET_PROTOCOL;
  id: string;
  ok: boolean;
  result?: Record<string, unknown>;
  error?: {
    code: SharedWalletErrorCode;
    message: string;
    paymentStarted?: boolean;
  };
}

interface SharedWalletBridgeSnapshotEvent {
  protocol: typeof SHARED_WALLET_PROTOCOL;
  type: 'snapshot';
  walletId: string;
  snapshot: SharedWalletSnapshot;
}

export interface SharedWalletSendTokenInput {
  walletId?: string;
  mintUrl?: string;
  amountBits: number;
  memo?: string;
  purpose?: SharedWalletPurpose;
}

export interface SharedWalletPreparePaymentInput {
  walletId?: string;
  invoice: string;
  expectedBits: number;
  intentId: string;
  preferredMintUrl?: string;
  purpose?: SharedWalletPurpose;
}

export interface SharedWalletPayInvoiceInput extends SharedWalletPreparePaymentInput {
  maxFeeBits: number;
}

export interface SharedWalletCreateInput {
  name?: string;
  kind?: SharedWalletKind;
}

export interface SharedWalletSpendPolicyContext {
  origin: string;
  walletId: string;
  method: 'sendToken' | 'preparePayment' | 'executePayment' | 'payInvoice';
  amountBits?: number;
  purpose?: SharedWalletPurpose;
}

export interface SharedWalletBridgeEngine {
  listWallets(): Promise<SharedWalletListResult>;
  createWallet(input: SharedWalletCreateInput): Promise<SharedWalletSummary>;
  renameWallet(walletId: string, name: string): Promise<SharedWalletSummary>;
  initialize(walletId: string): Promise<SharedWalletSnapshot>;
  getSnapshot(walletId: string): Promise<SharedWalletSnapshot>;
  setActive(walletId: string, active: boolean): Promise<SharedWalletSnapshot>;
  addMint(walletId: string, mintUrl: string): Promise<SharedWalletSnapshot>;
  setMintTrusted(walletId: string, mintUrl: string, trusted: boolean): Promise<SharedWalletSnapshot>;
  createMintInvoice(walletId: string, mintUrl: string, amountBits: number): Promise<SharedWalletMintInvoice>;
  refreshMint(walletId: string, operationId: string): Promise<SharedWalletPreparedOperation>;
  claimExternalMintQuotes(
    walletId: string,
    quotes: SharedWalletExternalMintQuote[],
    skipMints?: string[],
  ): Promise<SharedWalletClaimExternalQuotesResult>;
  prepareLockedMintClaim(
    walletId: string,
    quote: SharedWalletLockedMintQuote,
  ): Promise<SharedWalletPreparedLockedMintClaim>;
  completeLockedMintClaim(
    walletId: string,
    claimId: string,
    signature: string,
    legacySignature?: string,
  ): Promise<SharedWalletPreparedOperation>;
  sendToken(
    walletId: string,
    input: { mintUrl?: string; amountBits: number; memo?: string; purpose?: SharedWalletPurpose },
  ): Promise<SharedWalletTokenResult>;
  inspectToken(walletId: string, token: string): Promise<SharedWalletTokenPreview>;
  receiveToken(walletId: string, token: string, trustMint?: boolean): Promise<SharedWalletPreparedOperation>;
  preparePayment(
    walletId: string,
    input: {
      invoice: string;
      expectedBits: number;
      intentId: string;
      preferredMintUrl?: string;
      purpose?: SharedWalletPurpose;
    },
  ): Promise<SharedWalletPaymentQuote | SharedWalletPaymentResult>;
  executePayment(
    walletId: string,
    intentId: string,
    purpose?: SharedWalletPurpose,
  ): Promise<SharedWalletPaymentResult>;
  payInvoice(
    walletId: string,
    input: {
      invoice: string;
      expectedBits: number;
      intentId: string;
      maxFeeBits: number;
      preferredMintUrl?: string;
      purpose?: SharedWalletPurpose;
    },
  ): Promise<SharedWalletPaymentResult>;
  refreshPayment(walletId: string, operationId: string): Promise<SharedWalletPaymentResult>;
  cancelOperation(
    walletId: string,
    operationId: string,
    kind: 'send' | 'receive' | 'melt',
  ): Promise<{ ok: true }>;
  subscribeSnapshots?(listener: (snapshot: SharedWalletSnapshot) => void): () => void;
}

export interface SharedWalletClient {
  readonly origin: string;
  connect(timeoutMs?: number, signal?: AbortSignal): Promise<void>;
  ping(signal?: AbortSignal): Promise<SharedWalletPingResult>;
  listWallets(signal?: AbortSignal): Promise<SharedWalletListResult>;
  createWallet(input?: SharedWalletCreateInput, signal?: AbortSignal): Promise<SharedWalletSummary>;
  renameWallet(walletId: string, name: string, signal?: AbortSignal): Promise<SharedWalletSummary>;
  initialize(walletId?: string, signal?: AbortSignal): Promise<SharedWalletSnapshot>;
  getSnapshot(walletId?: string, signal?: AbortSignal): Promise<SharedWalletSnapshot>;
  setActive(active: boolean, walletId?: string, signal?: AbortSignal): Promise<SharedWalletSnapshot>;
  addMint(mintUrl: string, walletId?: string, signal?: AbortSignal): Promise<SharedWalletSnapshot>;
  setMintTrusted(
    mintUrl: string,
    trusted: boolean,
    walletId?: string,
    signal?: AbortSignal,
  ): Promise<SharedWalletSnapshot>;
  createMintInvoice(
    mintUrl: string,
    amountBits: number,
    walletId?: string,
    signal?: AbortSignal,
  ): Promise<SharedWalletMintInvoice>;
  refreshMint(
    operationId: string,
    walletId?: string,
    signal?: AbortSignal,
  ): Promise<SharedWalletPreparedOperation>;
  claimExternalMintQuotes(
    quotes: SharedWalletExternalMintQuote[],
    skipMints?: string[],
    walletId?: string,
    signal?: AbortSignal,
  ): Promise<SharedWalletClaimExternalQuotesResult>;
  prepareLockedMintClaim(
    quote: SharedWalletLockedMintQuote,
    walletId?: string,
    signal?: AbortSignal,
  ): Promise<SharedWalletPreparedLockedMintClaim>;
  completeLockedMintClaim(
    claimId: string,
    signature: string,
    legacySignature?: string,
    walletId?: string,
    signal?: AbortSignal,
  ): Promise<SharedWalletPreparedOperation>;
  sendToken(input: SharedWalletSendTokenInput, signal?: AbortSignal): Promise<SharedWalletTokenResult>;
  inspectToken(token: string, walletId?: string, signal?: AbortSignal): Promise<SharedWalletTokenPreview>;
  receiveToken(
    token: string,
    trustMint?: boolean,
    walletId?: string,
    signal?: AbortSignal,
  ): Promise<SharedWalletPreparedOperation>;
  preparePayment(
    input: SharedWalletPreparePaymentInput,
    signal?: AbortSignal,
  ): Promise<SharedWalletPaymentQuote | SharedWalletPaymentResult>;
  executePayment(
    intentId: string,
    walletId?: string,
    purpose?: SharedWalletPurpose,
    signal?: AbortSignal,
  ): Promise<SharedWalletPaymentResult>;
  payInvoice(input: SharedWalletPayInvoiceInput, signal?: AbortSignal): Promise<SharedWalletPaymentResult>;
  refreshPayment(
    operationId: string,
    walletId?: string,
    signal?: AbortSignal,
  ): Promise<SharedWalletPaymentResult>;
  cancelOperation(
    operationId: string,
    kind: 'send' | 'receive' | 'melt',
    walletId?: string,
    signal?: AbortSignal,
  ): Promise<{ ok: true }>;
  subscribeSnapshots(
    listener: (snapshot: SharedWalletSnapshot) => void,
    walletId?: string,
  ): () => void;
  openPort(options?: { walletId?: string; purpose?: SharedWalletPurpose }, signal?: AbortSignal): Promise<MessagePort>;
  destroy(): void;
}

export interface SharedWalletClientOptions {
  origin?: string;
  bridgePath?: string;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
  paymentTimeoutMs?: number;
  claimTimeoutMs?: number;
  tokenTimeoutMs?: number;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  doc?: Pick<Document, 'createElement' | 'body' | 'documentElement'>;
}

let requestSequence = 0;
function nextRequestId(): string {
  requestSequence += 1;
  return `sw_${Date.now().toString(36)}_${requestSequence.toString(36)}`;
}

function defaultTimeoutForMethod(
  method: SharedWalletBridgeMethod,
  options: {
    requestTimeoutMs: number;
    paymentTimeoutMs: number;
    claimTimeoutMs: number;
    tokenTimeoutMs: number;
  },
): number {
  if (method === 'payInvoice' || method === 'executePayment' || method === 'preparePayment') {
    return options.paymentTimeoutMs;
  }
  if (
    method === 'claimExternalMintQuotes'
    || method === 'prepareLockedMintClaim'
    || method === 'completeLockedMintClaim'
  ) {
    return options.claimTimeoutMs;
  }
  if (method === 'sendToken') {
    return options.tokenTimeoutMs;
  }
  return options.requestTimeoutMs;
}

function methodMayMoveFunds(method: SharedWalletBridgeMethod): boolean {
  return method === 'payInvoice' || method === 'executePayment' || method === 'sendToken';
}

function resolveRequestedWalletId(value: unknown): string {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_SHARED_WALLET_ID;
  }
  const normalized = normalizeSharedWalletId(value);
  if (!normalized) {
    throw new SharedWalletError('INVALID_REQUEST', 'Invalid wallet identifier.');
  }
  return normalized;
}

function extractPaymentStarted(error: unknown): boolean {
  if (error instanceof SharedWalletError) return error.paymentStarted;
  if (error && typeof error === 'object' && 'paymentStarted' in error) {
    return Boolean((error as { paymentStarted?: unknown }).paymentStarted);
  }
  return false;
}

function normalizeBridgeError(error: unknown, method: SharedWalletBridgeMethod): SharedWalletError {
  if (error instanceof SharedWalletError) return error;
  const paymentStarted = extractPaymentStarted(error);
  const message = error instanceof Error && error.message.trim()
    ? error.message.trim().slice(0, 240)
    : `Shared wallet ${method} failed.`;
  return new SharedWalletError('OPERATION_FAILED', message, paymentStarted);
}

function buildRpcClientMethods(
  origin: string,
  send: (
    method: SharedWalletBridgeMethod,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<{ result: Record<string, unknown>; ports?: readonly MessagePort[] }>,
  subscribeLocal: (listener: (snapshot: SharedWalletSnapshot) => void, walletId?: string) => () => void,
  connectFn: (timeoutMs?: number, signal?: AbortSignal) => Promise<void>,
  destroyFn: () => void,
): SharedWalletClient {
  return {
    origin,
    connect: connectFn,
    async ping(signal) {
      const { result } = await send('ping', undefined, signal);
      return result as unknown as SharedWalletPingResult;
    },
    async listWallets(signal) {
      const { result } = await send('listWallets', undefined, signal);
      return result as unknown as SharedWalletListResult;
    },
    async createWallet(input = {}, signal) {
      const { result } = await send(
        'createWallet',
        {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.kind !== undefined ? { kind: input.kind } : {}),
        },
        signal,
      );
      return result.wallet as SharedWalletSummary;
    },
    async renameWallet(walletId, name, signal) {
      const { result } = await send('renameWallet', { walletId, name }, signal);
      return result.wallet as SharedWalletSummary;
    },
    async initialize(walletId, signal) {
      const { result } = await send('initialize', walletId ? { walletId } : undefined, signal);
      return result.snapshot as SharedWalletSnapshot;
    },
    async getSnapshot(walletId, signal) {
      const { result } = await send('getSnapshot', walletId ? { walletId } : undefined, signal);
      return result.snapshot as SharedWalletSnapshot;
    },
    async setActive(active, walletId, signal) {
      const { result } = await send(
        'setActive',
        { active, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return result.snapshot as SharedWalletSnapshot;
    },
    async addMint(mintUrl, walletId, signal) {
      const { result } = await send(
        'addMint',
        { mintUrl, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return result.snapshot as SharedWalletSnapshot;
    },
    async setMintTrusted(mintUrl, trusted, walletId, signal) {
      const { result } = await send(
        'setMintTrusted',
        { mintUrl, trusted, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return result.snapshot as SharedWalletSnapshot;
    },
    async createMintInvoice(mintUrl, amountBits, walletId, signal) {
      const { result } = await send(
        'createMintInvoice',
        { mintUrl, amountBits, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return result.invoice as SharedWalletMintInvoice;
    },
    async refreshMint(operationId, walletId, signal) {
      const { result } = await send(
        'refreshMint',
        { operationId, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return result.operation as SharedWalletPreparedOperation;
    },
    async claimExternalMintQuotes(quotes, skipMints, walletId, signal) {
      const { result } = await send(
        'claimExternalMintQuotes',
        {
          quotes,
          ...(skipMints?.length ? { skipMints } : {}),
          ...(walletId ? { walletId } : {}),
        },
        signal,
      );
      return result.claim as SharedWalletClaimExternalQuotesResult;
    },
    async prepareLockedMintClaim(quote, walletId, signal) {
      const { result } = await send(
        'prepareLockedMintClaim',
        { quote, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return result.claim as SharedWalletPreparedLockedMintClaim;
    },
    async completeLockedMintClaim(claimId, signature, legacySignature, walletId, signal) {
      const { result } = await send(
        'completeLockedMintClaim',
        {
          claimId,
          signature,
          ...(legacySignature ? { legacySignature } : {}),
          ...(walletId ? { walletId } : {}),
        },
        signal,
      );
      return result.operation as SharedWalletPreparedOperation;
    },
    async sendToken(input, signal) {
      const { result } = await send(
        'sendToken',
        {
          amountBits: input.amountBits,
          ...(input.mintUrl !== undefined ? { mintUrl: input.mintUrl } : {}),
          ...(input.memo !== undefined ? { memo: input.memo } : {}),
          ...(input.walletId ? { walletId: input.walletId } : {}),
          ...(input.purpose ? { purpose: input.purpose } : {}),
        },
        signal,
      );
      return result.token as SharedWalletTokenResult;
    },
    async inspectToken(token, walletId, signal) {
      const { result } = await send(
        'inspectToken',
        { token, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return result.preview as SharedWalletTokenPreview;
    },
    async receiveToken(token, trustMint = false, walletId, signal) {
      const { result } = await send(
        'receiveToken',
        { token, trustMint, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return result.operation as SharedWalletPreparedOperation;
    },
    async preparePayment(input, signal) {
      const { result } = await send(
        'preparePayment',
        {
          invoice: input.invoice,
          expectedBits: input.expectedBits,
          intentId: input.intentId,
          ...(input.preferredMintUrl ? { preferredMintUrl: input.preferredMintUrl } : {}),
          ...(input.walletId ? { walletId: input.walletId } : {}),
          ...(input.purpose ? { purpose: input.purpose } : {}),
        },
        signal,
      );
      return result.payment as SharedWalletPaymentQuote | SharedWalletPaymentResult;
    },
    async executePayment(intentId, walletId, purpose, signal) {
      const { result } = await send(
        'executePayment',
        {
          intentId,
          ...(walletId ? { walletId } : {}),
          ...(purpose ? { purpose } : {}),
        },
        signal,
      );
      return result.payment as SharedWalletPaymentResult;
    },
    async payInvoice(input, signal) {
      const { result } = await send(
        'payInvoice',
        {
          invoice: input.invoice,
          expectedBits: input.expectedBits,
          intentId: input.intentId,
          maxFeeBits: input.maxFeeBits,
          ...(input.preferredMintUrl ? { preferredMintUrl: input.preferredMintUrl } : {}),
          ...(input.walletId ? { walletId: input.walletId } : {}),
          ...(input.purpose ? { purpose: input.purpose } : {}),
        },
        signal,
      );
      return result.payment as SharedWalletPaymentResult;
    },
    async refreshPayment(operationId, walletId, signal) {
      const { result } = await send(
        'refreshPayment',
        { operationId, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return result.payment as SharedWalletPaymentResult;
    },
    async cancelOperation(operationId, kind, walletId, signal) {
      const { result } = await send(
        'cancelOperation',
        { operationId, kind, ...(walletId ? { walletId } : {}) },
        signal,
      );
      return { ok: result.ok === true } as { ok: true };
    },
    subscribeSnapshots: subscribeLocal,
    async openPort(options = {}, signal) {
      const { ports } = await send(
        'openPort',
        {
          ...(options.walletId ? { walletId: options.walletId } : {}),
          ...(options.purpose ? { purpose: options.purpose } : {}),
        },
        signal,
      );
      const port = ports?.[0];
      if (!port) {
        throw new SharedWalletError('OPERATION_FAILED', 'Shared wallet did not return a MessagePort.');
      }
      return port;
    },
    destroy: destroyFn,
  };
}

export function createSharedWalletClient(options: SharedWalletClientOptions = {}): SharedWalletClient {
  const origin = normalizeSharedWalletOrigin(options.origin ?? DEFAULT_SHARED_WALLET_ORIGIN);
  const bridgePath = options.bridgePath ?? DEFAULT_SHARED_WALLET_BRIDGE_PATH;
  const bridgeUrl = new URL(bridgePath, origin).toString();
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const timeouts = {
    requestTimeoutMs: options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    paymentTimeoutMs: options.paymentTimeoutMs ?? PAYMENT_REQUEST_TIMEOUT_MS,
    claimTimeoutMs: options.claimTimeoutMs ?? CLAIM_REQUEST_TIMEOUT_MS,
    tokenTimeoutMs: options.tokenTimeoutMs ?? TOKEN_REQUEST_TIMEOUT_MS,
  };

  let iframe: HTMLIFrameElement | null = null;
  let frameWindow: Window | null = null;
  let connectPromise: Promise<void> | null = null;
  let connected = false;
  let destroyed = false;
  let listening = false;

  const pending = new Map<string, {
    resolve: (value: { result: Record<string, unknown>; ports?: readonly MessagePort[] }) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    abortCleanup?: () => void;
    mayMoveFunds: boolean;
  }>();

  const snapshotListeners = new Map<string, Set<(snapshot: SharedWalletSnapshot) => void>>();

  function hostWindow(): Pick<Window, 'addEventListener' | 'removeEventListener'> | null {
    if (options.win) return options.win;
    return typeof window !== 'undefined' ? window : null;
  }

  function hostDocument(): Pick<Document, 'createElement' | 'body' | 'documentElement'> | null {
    if (options.doc) return options.doc;
    return typeof document !== 'undefined' ? document : null;
  }

  function emitSnapshot(snapshot: SharedWalletSnapshot): void {
    const walletId = normalizeSharedWalletId(snapshot.walletId) ?? DEFAULT_SHARED_WALLET_ID;
    const direct = snapshotListeners.get(walletId);
    if (direct) {
      for (const listener of direct) listener(snapshot);
    }
    const wildcard = snapshotListeners.get('*');
    if (wildcard) {
      for (const listener of wildcard) listener(snapshot);
    }
  }

  function handleMessage(event: MessageEvent): void {
    if (event.origin !== origin) return;
    const expectedWindow = iframe?.contentWindow ?? frameWindow;
    if (!expectedWindow || event.source !== expectedWindow) return;
    const data = event.data as Partial<SharedWalletBridgeResponse & SharedWalletBridgeSnapshotEvent> | null;
    if (!data || typeof data !== 'object' || data.protocol !== SHARED_WALLET_PROTOCOL) return;

    if (data.type === 'snapshot' && data.snapshot && typeof data.snapshot === 'object') {
      emitSnapshot(data.snapshot);
      return;
    }

    if (typeof data.id !== 'string') return;
    const waiter = pending.get(data.id);
    if (!waiter) return;
    pending.delete(data.id);
    clearTimeout(waiter.timer);
    waiter.abortCleanup?.();

    if (data.ok === true && data.result && typeof data.result === 'object') {
      waiter.resolve({ result: data.result, ports: event.ports });
    } else if (data.ok === false && data.error && typeof data.error === 'object') {
      const code = typeof data.error.code === 'string'
        ? data.error.code as SharedWalletErrorCode
        : 'OPERATION_FAILED';
      const message = typeof data.error.message === 'string'
        ? data.error.message
        : 'Shared wallet request failed.';
      waiter.reject(new SharedWalletError(code, message, Boolean(data.error.paymentStarted)));
    } else {
      waiter.reject(new SharedWalletError('INVALID_REQUEST', 'Shared wallet returned an invalid response.'));
    }
  }

  function rejectAllPending(error: Error): void {
    for (const [id, waiter] of pending) {
      pending.delete(id);
      clearTimeout(waiter.timer);
      waiter.abortCleanup?.();
      waiter.reject(
        error instanceof SharedWalletError
          ? new SharedWalletError(error.code, error.message, error.paymentStarted || waiter.mayMoveFunds)
          : error,
      );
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
    if (reason) rejectAllPending(reason);
  }

  function isFrameAlive(): boolean {
    if (!iframe) return false;
    if ('isConnected' in iframe && iframe.isConnected === false) return false;
    return Boolean(iframe.contentWindow);
  }

  function sendRaw(
    method: SharedWalletBridgeMethod,
    params: Record<string, unknown> | undefined,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ result: Record<string, unknown>; ports?: readonly MessagePort[] }> {
    if (destroyed) {
      return Promise.reject(new SharedWalletUnavailableError('Shared wallet client has been closed.'));
    }
    if (signal?.aborted) {
      return Promise.reject(new SharedWalletError('ABORTED', 'Shared wallet request cancelled.'));
    }
    const targetWindow = iframe?.contentWindow ?? frameWindow;
    if (!targetWindow) {
      return Promise.reject(new SharedWalletUnavailableError('Shared wallet bridge frame is not mounted.'));
    }
    const id = nextRequestId();
    const mayMoveFunds = methodMayMoveFunds(method);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending.delete(id)) return;
        abortCleanup?.();
        reject(new SharedWalletError('BRIDGE_TIMEOUT', 'Shared wallet request timed out.', mayMoveFunds));
      }, timeoutMs);

      let abortCleanup: (() => void) | undefined;
      if (signal) {
        const onAbort = () => {
          if (!pending.delete(id)) return;
          clearTimeout(timer);
          reject(new SharedWalletError('ABORTED', 'Shared wallet request cancelled.', false));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        abortCleanup = () => signal.removeEventListener('abort', onAbort);
      }

      pending.set(id, { resolve, reject, timer, abortCleanup, mayMoveFunds });
      const message: SharedWalletBridgeRequest = {
        protocol: SHARED_WALLET_PROTOCOL,
        id,
        method,
        ...(params ? { params } : {}),
      };
      try {
        targetWindow.postMessage(message, origin);
      } catch {
        if (pending.delete(id)) {
          clearTimeout(timer);
          abortCleanup?.();
          reject(new SharedWalletUnavailableError('Could not reach shared wallet bridge.'));
        }
      }
    });
  }

  async function ensureConnected(timeoutMs = connectTimeoutMs, signal?: AbortSignal): Promise<void> {
    if (destroyed) {
      throw new SharedWalletUnavailableError('Shared wallet client has been closed.');
    }
    if (signal?.aborted) {
      throw new SharedWalletError('ABORTED', 'Shared wallet request cancelled.');
    }
    if (connected && isFrameAlive()) return;
    if (connected && !isFrameAlive()) {
      teardownFrame(new SharedWalletUnavailableError('Shared wallet bridge frame disconnected.'));
    }
    if (connectPromise) return connectPromise;

    const win = hostWindow();
    const doc = hostDocument();
    if (!win || !doc) {
      throw new SharedWalletUnavailableError('Browser DOM is unavailable for shared wallet bridge.');
    }

    connectPromise = (async () => {
      if (!listening) {
        win.addEventListener('message', handleMessage);
        listening = true;
      }
      const frame = doc.createElement('iframe');
      frame.src = bridgeUrl;
      frame.style.display = 'none';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      iframe = frame;

      const mountTarget = doc.body ?? doc.documentElement;
      if (!mountTarget) {
        throw new SharedWalletUnavailableError('Document body is unavailable for shared wallet bridge.');
      }

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(loadTimer);
          frame.onload = null;
          frame.onerror = null;
          if (err) reject(err);
          else resolve();
        };
        const loadTimer = setTimeout(() => {
          finish(new SharedWalletError('BRIDGE_TIMEOUT', 'Shared wallet bridge failed to load in time.'));
        }, timeoutMs);
        frame.onload = () => finish();
        frame.onerror = () => finish(new SharedWalletUnavailableError('Shared wallet bridge failed to load.'));
        mountTarget.appendChild(frame);
      });

      frameWindow = frame.contentWindow;
      if (!frameWindow) {
        throw new SharedWalletUnavailableError('Shared wallet bridge window is unavailable.');
      }

      // Probe until the bridge script attaches its listener.
      const deadline = Date.now() + timeoutMs;
      let lastError: unknown;
      while (Date.now() < deadline) {
        const remaining = Math.max(250, Math.min(1_000, deadline - Date.now()));
        try {
          await sendRaw('ping', undefined, remaining, signal);
          connected = true;
          // Re-subscribe any active snapshot listeners.
          for (const walletId of snapshotListeners.keys()) {
            const subId = walletId === '*' ? undefined : walletId;
            void sendRaw('subscribe', subId ? { walletId: subId } : undefined, 2_000).catch(() => undefined);
          }
          return;
        } catch (error) {
          lastError = error;
          if (error instanceof SharedWalletError && error.code === 'ABORTED') throw error;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      throw lastError instanceof Error
        ? lastError
        : new SharedWalletUnavailableError('Shared wallet bridge did not respond to ping.');
    })().catch((error) => {
      teardownFrame(error instanceof Error ? error : new SharedWalletUnavailableError());
      throw error;
    }).finally(() => {
      if (!connected) connectPromise = null;
    });

    return connectPromise;
  }

  async function send(
    method: SharedWalletBridgeMethod,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ result: Record<string, unknown>; ports?: readonly MessagePort[] }> {
    await ensureConnected(connectTimeoutMs, signal);
    const timeoutMs = defaultTimeoutForMethod(method, timeouts);
    return sendRaw(method, params, timeoutMs, signal);
  }

  function subscribeSnapshots(
    listener: (snapshot: SharedWalletSnapshot) => void,
    walletId?: string,
  ): () => void {
    const key = walletId ? (normalizeSharedWalletId(walletId) ?? DEFAULT_SHARED_WALLET_ID) : '*';
    let set = snapshotListeners.get(key);
    if (!set) {
      set = new Set();
      snapshotListeners.set(key, set);
    }
    set.add(listener);
    if (connected) {
      const subParams = key === '*' ? undefined : { walletId: key };
      void sendRaw('subscribe', subParams, 2_000).catch(() => undefined);
    }
    return () => {
      const current = snapshotListeners.get(key);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) snapshotListeners.delete(key);
    };
  }

  return buildRpcClientMethods(
    origin,
    send,
    subscribeSnapshots,
    ensureConnected,
    () => {
      destroyed = true;
      snapshotListeners.clear();
      teardownFrame(new SharedWalletUnavailableError('Shared wallet client was destroyed.'));
    },
  );
}

export function createSharedWalletPortClient(
  port: MessagePort,
  options: {
    origin?: string;
    requestTimeoutMs?: number;
    paymentTimeoutMs?: number;
    claimTimeoutMs?: number;
    tokenTimeoutMs?: number;
  } = {},
): SharedWalletClient {
  const origin = options.origin ? normalizeSharedWalletOrigin(options.origin) : DEFAULT_SHARED_WALLET_ORIGIN;
  const timeouts = {
    requestTimeoutMs: options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    paymentTimeoutMs: options.paymentTimeoutMs ?? PAYMENT_REQUEST_TIMEOUT_MS,
    claimTimeoutMs: options.claimTimeoutMs ?? CLAIM_REQUEST_TIMEOUT_MS,
    tokenTimeoutMs: options.tokenTimeoutMs ?? TOKEN_REQUEST_TIMEOUT_MS,
  };
  let destroyed = false;
  const pending = new Map<string, {
    resolve: (value: { result: Record<string, unknown>; ports?: readonly MessagePort[] }) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    abortCleanup?: () => void;
    mayMoveFunds: boolean;
  }>();
  const snapshotListeners = new Map<string, Set<(snapshot: SharedWalletSnapshot) => void>>();

  const onMessage = (event: MessageEvent) => {
    const data = event.data as Partial<SharedWalletBridgeResponse & SharedWalletBridgeSnapshotEvent> | null;
    if (!data || typeof data !== 'object' || data.protocol !== SHARED_WALLET_PROTOCOL) return;
    if (data.type === 'snapshot' && data.snapshot && typeof data.snapshot === 'object') {
      const walletId = normalizeSharedWalletId(data.snapshot.walletId) ?? DEFAULT_SHARED_WALLET_ID;
      for (const listener of snapshotListeners.get(walletId) ?? []) listener(data.snapshot);
      for (const listener of snapshotListeners.get('*') ?? []) listener(data.snapshot);
      return;
    }
    if (typeof data.id !== 'string') return;
    const waiter = pending.get(data.id);
    if (!waiter) return;
    pending.delete(data.id);
    clearTimeout(waiter.timer);
    waiter.abortCleanup?.();
    if (data.ok === true && data.result && typeof data.result === 'object') {
      waiter.resolve({ result: data.result, ports: event.ports });
    } else if (data.ok === false && data.error && typeof data.error === 'object') {
      waiter.reject(new SharedWalletError(
        data.error.code ?? 'OPERATION_FAILED',
        data.error.message ?? 'Shared wallet request failed.',
        Boolean(data.error.paymentStarted),
      ));
    } else {
      waiter.reject(new SharedWalletError('INVALID_REQUEST', 'Shared wallet returned an invalid response.'));
    }
  };

  port.addEventListener('message', onMessage);
  port.start?.();

  function send(
    method: SharedWalletBridgeMethod,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ result: Record<string, unknown>; ports?: readonly MessagePort[] }> {
    if (destroyed) {
      return Promise.reject(new SharedWalletUnavailableError('Shared wallet port client was closed.'));
    }
    if (signal?.aborted) {
      return Promise.reject(new SharedWalletError('ABORTED', 'Shared wallet request cancelled.'));
    }
    const id = nextRequestId();
    const mayMoveFunds = methodMayMoveFunds(method);
    const timeoutMs = defaultTimeoutForMethod(method, timeouts);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending.delete(id)) return;
        abortCleanup?.();
        reject(new SharedWalletError('BRIDGE_TIMEOUT', 'Shared wallet request timed out.', mayMoveFunds));
      }, timeoutMs);
      let abortCleanup: (() => void) | undefined;
      if (signal) {
        const onAbort = () => {
          if (!pending.delete(id)) return;
          clearTimeout(timer);
          reject(new SharedWalletError('ABORTED', 'Shared wallet request cancelled.'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        abortCleanup = () => signal.removeEventListener('abort', onAbort);
      }
      pending.set(id, { resolve, reject, timer, abortCleanup, mayMoveFunds });
      port.postMessage({
        protocol: SHARED_WALLET_PROTOCOL,
        id,
        method,
        ...(params ? { params } : {}),
      } satisfies SharedWalletBridgeRequest);
    });
  }

  return buildRpcClientMethods(
    origin,
    send,
    (listener, walletId) => {
      const key = walletId ? (normalizeSharedWalletId(walletId) ?? DEFAULT_SHARED_WALLET_ID) : '*';
      let set = snapshotListeners.get(key);
      if (!set) {
        set = new Set();
        snapshotListeners.set(key, set);
      }
      set.add(listener);
      void send('subscribe', key === '*' ? undefined : { walletId: key }).catch(() => undefined);
      return () => {
        const current = snapshotListeners.get(key);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) snapshotListeners.delete(key);
      };
    },
    async () => {
      await send('ping');
    },
    () => {
      destroyed = true;
      snapshotListeners.clear();
      for (const [id, waiter] of pending) {
        pending.delete(id);
        clearTimeout(waiter.timer);
        waiter.abortCleanup?.();
        waiter.reject(new SharedWalletUnavailableError('Shared wallet port client was closed.'));
      }
      port.removeEventListener('message', onMessage);
      port.close?.();
    },
  );
}

export interface SharedWalletBridgeHostWindow {
  readonly parent: MessageEventSource | null;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

export interface SharedWalletBridgeHostOptions {
  engine: SharedWalletBridgeEngine;
  allowedOrigins?: readonly string[];
  win?: SharedWalletBridgeHostWindow | null;
  authorizeSpend?: (context: SharedWalletSpendPolicyContext) => void | Promise<void>;
}

export interface SharedWalletBridgeHost {
  start(): void;
  stop(): void;
  handleMessage(event: MessageEvent): Promise<void>;
}

export function createSharedWalletBridgeHost(
  options: SharedWalletBridgeHostOptions,
): SharedWalletBridgeHost {
  const allowedOrigins = new Set(
    (options.allowedOrigins ?? DEFAULT_SHARED_WALLET_ALLOWED_ORIGINS).map(normalizeSharedWalletOrigin),
  );
  const hostWindow: SharedWalletBridgeHostWindow | null = options.win
    ?? (typeof window !== 'undefined' ? (window as unknown as SharedWalletBridgeHostWindow) : null);

  type SubscriberTarget = {
    sendSnapshot(snapshot: SharedWalletSnapshot): void;
    walletIds: Set<string>;
  };

  const subscribers = new Set<SubscriberTarget>();
  const windowSubscribers = new Map<MessageEventSource, SubscriberTarget>();
  const openPorts = new Set<{ port: MessagePort; listener: (event: MessageEvent) => void; target: SubscriberTarget }>();
  let unsubscribeEngine: (() => void) | null = null;
  let started = false;

  function broadcastSnapshot(snapshot: SharedWalletSnapshot): void {
    const walletId = normalizeSharedWalletId(snapshot.walletId) ?? DEFAULT_SHARED_WALLET_ID;
    for (const subscriber of subscribers) {
      if (subscriber.walletIds.has('*') || subscriber.walletIds.has(walletId)) {
        try {
          subscriber.sendSnapshot(snapshot);
        } catch {
          // Drop stale subscriber silently.
        }
      }
    }
  }

  async function enforceSpendPolicy(context: SharedWalletSpendPolicyContext): Promise<void> {
    if (!options.authorizeSpend) return;
    try {
      await options.authorizeSpend(context);
    } catch (error) {
      if (error instanceof SharedWalletError) throw error;
      throw new SharedWalletError(
        'SPEND_DENIED',
        error instanceof Error && error.message ? error.message : 'Spend denied by wallet policy.',
      );
    }
  }

  async function dispatch(
    request: SharedWalletBridgeRequest,
    callerOrigin: string,
    subscriberTarget: SubscriberTarget,
    pinned?: { walletId?: string; purpose?: SharedWalletPurpose },
  ): Promise<{ response: SharedWalletBridgeResponse; transfer: Transferable[] }> {
    const id = request.id;
    const params = request.params ?? {};

    const effectiveWalletId = (): string => {
      const requested = resolveRequestedWalletId(params.walletId);
      if (pinned?.walletId && requested !== pinned.walletId && params.walletId !== undefined) {
        throw new SharedWalletError('SPEND_DENIED', 'This port is pinned to a different wallet.');
      }
      return pinned?.walletId ?? requested;
    };

    const effectivePurpose = (): SharedWalletPurpose | undefined => (
      pinned?.purpose ?? normalizeSharedWalletPurpose(params.purpose)
    );

    try {
      switch (request.method) {
        case 'ping':
          return {
            response: {
              protocol: SHARED_WALLET_PROTOCOL,
              id,
              ok: true,
              result: {
                protocol: SHARED_WALLET_PROTOCOL,
                version: 1,
                defaultWalletId: DEFAULT_SHARED_WALLET_ID,
                capabilities: [
                  'multi-wallet',
                  'cashu-token',
                  'bolt11',
                  'external-claims',
                  'message-port',
                ],
              },
            },
            transfer: [],
          };
        case 'listWallets': {
          const list = await options.engine.listWallets();
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: list as unknown as Record<string, unknown> },
            transfer: [],
          };
        }
        case 'createWallet': {
          const wallet = await options.engine.createWallet({
            name: normalizeSharedWalletName(params.name),
            kind: params.kind !== undefined ? normalizeSharedWalletKind(params.kind) : undefined,
          });
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { wallet } },
            transfer: [],
          };
        }
        case 'renameWallet': {
          const walletId = effectiveWalletId();
          const name = normalizeSharedWalletName(params.name);
          if (!name) {
            throw new SharedWalletError('INVALID_REQUEST', 'Wallet name is required.');
          }
          const wallet = await options.engine.renameWallet(walletId, name);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { wallet } },
            transfer: [],
          };
        }
        case 'initialize': {
          const walletId = effectiveWalletId();
          subscriberTarget.walletIds.add(walletId);
          const snapshot = await options.engine.initialize(walletId);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { snapshot } },
            transfer: [],
          };
        }
        case 'getSnapshot': {
          const walletId = effectiveWalletId();
          subscriberTarget.walletIds.add(walletId);
          const snapshot = await options.engine.getSnapshot(walletId);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { snapshot } },
            transfer: [],
          };
        }
        case 'setActive': {
          if (typeof params.active !== 'boolean') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing boolean active state.');
          }
          const walletId = effectiveWalletId();
          subscriberTarget.walletIds.add(walletId);
          const snapshot = await options.engine.setActive(walletId, params.active);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { snapshot } },
            transfer: [],
          };
        }
        case 'addMint': {
          if (typeof params.mintUrl !== 'string' || !params.mintUrl.trim()) {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing mintUrl.');
          }
          const walletId = effectiveWalletId();
          const snapshot = await options.engine.addMint(walletId, params.mintUrl);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { snapshot } },
            transfer: [],
          };
        }
        case 'setMintTrusted': {
          if (typeof params.mintUrl !== 'string' || typeof params.trusted !== 'boolean') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing mintUrl or trusted flag.');
          }
          const walletId = effectiveWalletId();
          const snapshot = await options.engine.setMintTrusted(walletId, params.mintUrl, params.trusted);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { snapshot } },
            transfer: [],
          };
        }
        case 'createMintInvoice': {
          if (typeof params.mintUrl !== 'string' || typeof params.amountBits !== 'number') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing mintUrl or amountBits.');
          }
          const walletId = effectiveWalletId();
          const invoice = await options.engine.createMintInvoice(walletId, params.mintUrl, params.amountBits);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { invoice } },
            transfer: [],
          };
        }
        case 'refreshMint': {
          if (typeof params.operationId !== 'string' || !params.operationId.trim()) {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing operationId.');
          }
          const walletId = effectiveWalletId();
          const operation = await options.engine.refreshMint(walletId, params.operationId);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { operation } },
            transfer: [],
          };
        }
        case 'claimExternalMintQuotes': {
          if (!Array.isArray(params.quotes)) {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing quotes array.');
          }
          const walletId = effectiveWalletId();
          const skipMints = Array.isArray(params.skipMints)
            ? params.skipMints.filter((entry): entry is string => typeof entry === 'string')
            : undefined;
          const claim = await options.engine.claimExternalMintQuotes(
            walletId,
            params.quotes as SharedWalletExternalMintQuote[],
            skipMints,
          );
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { claim } },
            transfer: [],
          };
        }
        case 'prepareLockedMintClaim': {
          if (!params.quote || typeof params.quote !== 'object') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing locked quote.');
          }
          const walletId = effectiveWalletId();
          const claim = await options.engine.prepareLockedMintClaim(
            walletId,
            params.quote as SharedWalletLockedMintQuote,
          );
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { claim } },
            transfer: [],
          };
        }
        case 'completeLockedMintClaim': {
          if (typeof params.claimId !== 'string' || typeof params.signature !== 'string') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing claimId or signature.');
          }
          const walletId = effectiveWalletId();
          const operation = await options.engine.completeLockedMintClaim(
            walletId,
            params.claimId,
            params.signature,
            typeof params.legacySignature === 'string' ? params.legacySignature : undefined,
          );
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { operation } },
            transfer: [],
          };
        }
        case 'sendToken': {
          if (typeof params.amountBits !== 'number') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing amountBits.');
          }
          const walletId = effectiveWalletId();
          const purpose = effectivePurpose();
          await enforceSpendPolicy({
            origin: callerOrigin,
            walletId,
            method: 'sendToken',
            amountBits: params.amountBits,
            purpose,
          });
          const token = await options.engine.sendToken(walletId, {
            amountBits: params.amountBits,
            mintUrl: typeof params.mintUrl === 'string' ? params.mintUrl : undefined,
            memo: typeof params.memo === 'string' ? params.memo : undefined,
            purpose,
          });
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { token } },
            transfer: [],
          };
        }
        case 'inspectToken': {
          if (typeof params.token !== 'string') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing token.');
          }
          const walletId = effectiveWalletId();
          const preview = await options.engine.inspectToken(walletId, params.token);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { preview } },
            transfer: [],
          };
        }
        case 'receiveToken': {
          if (typeof params.token !== 'string') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing token.');
          }
          const walletId = effectiveWalletId();
          const operation = await options.engine.receiveToken(
            walletId,
            params.token,
            params.trustMint === true,
          );
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { operation } },
            transfer: [],
          };
        }
        case 'preparePayment': {
          if (
            typeof params.invoice !== 'string'
            || typeof params.expectedBits !== 'number'
            || typeof params.intentId !== 'string'
          ) {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing invoice, expectedBits, or intentId.');
          }
          const walletId = effectiveWalletId();
          const purpose = effectivePurpose();
          await enforceSpendPolicy({
            origin: callerOrigin,
            walletId,
            method: 'preparePayment',
            amountBits: params.expectedBits,
            purpose,
          });
          const payment = await options.engine.preparePayment(walletId, {
            invoice: params.invoice,
            expectedBits: params.expectedBits,
            intentId: params.intentId,
            preferredMintUrl: typeof params.preferredMintUrl === 'string' ? params.preferredMintUrl : undefined,
            purpose,
          });
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { payment } },
            transfer: [],
          };
        }
        case 'executePayment': {
          if (typeof params.intentId !== 'string') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing intentId.');
          }
          const walletId = effectiveWalletId();
          const purpose = effectivePurpose();
          await enforceSpendPolicy({
            origin: callerOrigin,
            walletId,
            method: 'executePayment',
            purpose,
          });
          const payment = await options.engine.executePayment(walletId, params.intentId, purpose);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { payment } },
            transfer: [],
          };
        }
        case 'payInvoice': {
          if (
            typeof params.invoice !== 'string'
            || typeof params.expectedBits !== 'number'
            || typeof params.intentId !== 'string'
            || typeof params.maxFeeBits !== 'number'
          ) {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing invoice, expectedBits, intentId, or maxFeeBits.');
          }
          const walletId = effectiveWalletId();
          const purpose = effectivePurpose();
          await enforceSpendPolicy({
            origin: callerOrigin,
            walletId,
            method: 'payInvoice',
            amountBits: params.expectedBits,
            purpose,
          });
          const payment = await options.engine.payInvoice(walletId, {
            invoice: params.invoice,
            expectedBits: params.expectedBits,
            intentId: params.intentId,
            maxFeeBits: params.maxFeeBits,
            preferredMintUrl: typeof params.preferredMintUrl === 'string' ? params.preferredMintUrl : undefined,
            purpose,
          });
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { payment } },
            transfer: [],
          };
        }
        case 'refreshPayment': {
          if (typeof params.operationId !== 'string') {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing operationId.');
          }
          const walletId = effectiveWalletId();
          const payment = await options.engine.refreshPayment(walletId, params.operationId);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { payment } },
            transfer: [],
          };
        }
        case 'cancelOperation': {
          if (
            typeof params.operationId !== 'string'
            || (params.kind !== 'send' && params.kind !== 'receive' && params.kind !== 'melt')
          ) {
            throw new SharedWalletError('INVALID_REQUEST', 'Missing operationId or valid kind.');
          }
          const walletId = effectiveWalletId();
          const res = await options.engine.cancelOperation(walletId, params.operationId, params.kind);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: res },
            transfer: [],
          };
        }
        case 'subscribe': {
          const key = params.walletId ? effectiveWalletId() : (pinned?.walletId ?? '*');
          subscriberTarget.walletIds.add(key);
          return {
            response: { protocol: SHARED_WALLET_PROTOCOL, id, ok: true, result: { ok: true } },
            transfer: [],
          };
        }
        case 'openPort': {
          if (typeof MessageChannel === 'undefined') {
            throw new SharedWalletError('OPERATION_FAILED', 'MessageChannel is unavailable in this environment.');
          }
          const pinnedWalletId = params.walletId !== undefined
            ? effectiveWalletId()
            : pinned?.walletId;
          const pinnedPurpose = pinned?.purpose ?? normalizeSharedWalletPurpose(params.purpose);
          const channel = new MessageChannel();
          const portTarget: SubscriberTarget = {
            walletIds: new Set(pinnedWalletId ? [pinnedWalletId] : []),
            sendSnapshot(snapshot) {
              channel.port1.postMessage({
                protocol: SHARED_WALLET_PROTOCOL,
                type: 'snapshot',
                walletId: snapshot.walletId,
                snapshot,
              } satisfies SharedWalletBridgeSnapshotEvent);
            },
          };
          subscribers.add(portTarget);
          const portListener = (portEvent: MessageEvent) => {
            const portReq = portEvent.data as Partial<SharedWalletBridgeRequest> | null;
            if (!portReq || typeof portReq !== 'object' || portReq.protocol !== SHARED_WALLET_PROTOCOL) return;
            if (typeof portReq.id !== 'string' || typeof portReq.method !== 'string') return;
            void dispatch(
              portReq as SharedWalletBridgeRequest,
              callerOrigin,
              portTarget,
              { walletId: pinnedWalletId, purpose: pinnedPurpose },
            ).then(({ response, transfer }) => {
              if (transfer.length > 0) channel.port1.postMessage(response, transfer);
              else channel.port1.postMessage(response);
            });
          };
          channel.port1.addEventListener('message', portListener);
          channel.port1.start?.();
          openPorts.add({ port: channel.port1, listener: portListener, target: portTarget });
          return {
            response: {
              protocol: SHARED_WALLET_PROTOCOL,
              id,
              ok: true,
              result: {
                ok: true,
                ...(pinnedWalletId ? { walletId: pinnedWalletId } : {}),
                ...(pinnedPurpose ? { purpose: pinnedPurpose } : {}),
              },
            },
            transfer: [channel.port2],
          };
        }
        default:
          throw new SharedWalletError('INVALID_REQUEST', `Unsupported shared wallet method: ${String(request.method)}`);
      }
    } catch (error) {
      const normalized = normalizeBridgeError(error, request.method);
      return {
        response: {
          protocol: SHARED_WALLET_PROTOCOL,
          id,
          ok: false,
          error: {
            code: normalized.code,
            message: normalized.message,
            paymentStarted: normalized.paymentStarted,
          },
        },
        transfer: [],
      };
    }
  }

  async function handleMessage(event: MessageEvent): Promise<void> {
    const data = event.data as Partial<SharedWalletBridgeRequest> | null;
    if (!data || typeof data !== 'object' || data.protocol !== SHARED_WALLET_PROTOCOL) return;
    if (typeof data.id !== 'string' || typeof data.method !== 'string') return;

    const source = event.source;
    if (!source || typeof (source as Window).postMessage !== 'function') return;
    if (hostWindow?.parent && source !== hostWindow.parent) return;

    let callerOrigin: string;
    try {
      callerOrigin = normalizeSharedWalletOrigin(event.origin);
    } catch {
      return;
    }

    if (!allowedOrigins.has(callerOrigin)) {
      (source as Window).postMessage(
        {
          protocol: SHARED_WALLET_PROTOCOL,
          id: data.id,
          ok: false,
          error: {
            code: 'UNAUTHORIZED_ORIGIN',
            message: `Origin ${callerOrigin} is not allowed to use shared wallet.`,
          },
        } satisfies SharedWalletBridgeResponse,
        callerOrigin,
      );
      return;
    }

    let target = windowSubscribers.get(source);
    if (!target) {
      target = {
        walletIds: new Set<string>(),
        sendSnapshot(snapshot) {
          (source as Window).postMessage(
            {
              protocol: SHARED_WALLET_PROTOCOL,
              type: 'snapshot',
              walletId: snapshot.walletId,
              snapshot,
            } satisfies SharedWalletBridgeSnapshotEvent,
            callerOrigin,
          );
        },
      };
      windowSubscribers.set(source, target);
      subscribers.add(target);
    }

    const { response, transfer } = await dispatch(
      data as SharedWalletBridgeRequest,
      callerOrigin,
      target,
    );
    if (transfer.length > 0) {
      (source as Window).postMessage(response, callerOrigin, transfer);
    } else {
      (source as Window).postMessage(response, callerOrigin);
    }
  }

  const listener = (event: MessageEvent) => {
    void handleMessage(event);
  };

  return {
    start() {
      if (started) return;
      started = true;
      hostWindow?.addEventListener('message', listener);
      if (options.engine.subscribeSnapshots) {
        unsubscribeEngine = options.engine.subscribeSnapshots(broadcastSnapshot);
      }
    },
    stop() {
      if (!started) return;
      started = false;
      hostWindow?.removeEventListener('message', listener);
      unsubscribeEngine?.();
      unsubscribeEngine = null;
      for (const entry of openPorts) {
        entry.port.removeEventListener('message', entry.listener);
        entry.port.close?.();
        subscribers.delete(entry.target);
      }
      openPorts.clear();
      for (const target of windowSubscribers.values()) {
        subscribers.delete(target);
      }
      windowSubscribers.clear();
    },
    handleMessage,
  };
}

export interface SharedWalletAppHelperOptions {
  origin?: string;
  bridgePath?: string;
  embedPath?: string;
  allowedOrigins?: readonly string[];
  defaultEnabled?: boolean;
  storage?: SharedWalletStorage | null;
  clientOptions?: Omit<SharedWalletClientOptions, 'origin' | 'bridgePath'>;
}

export interface SharedWalletAppHelper {
  readonly origin: string;
  applyFlag(options?: Omit<ApplySharedWalletFlagOptions, 'storage' | 'allowedOrigins' | 'defaultEnabled'>): ApplySharedWalletFlagResult;
  isEnabled(origin?: string | null): boolean;
  getSelectedWalletId(): string;
  setSelectedWalletId(walletId: string | null): string;
  onSelectedWalletChange(listener: (walletId: string) => void): () => void;
  getClient(): SharedWalletClient;
  getManageUrl(walletId?: string): string;
  getBackupUrl(walletId?: string): string;
  getEmbedUrl(options?: { walletId?: string; theme?: 'dark' | 'light' }): string;
  destroy(): void;
}

export function createSharedWalletAppHelper(
  options: SharedWalletAppHelperOptions = {},
): SharedWalletAppHelper {
  const origin = normalizeSharedWalletOrigin(options.origin ?? DEFAULT_SHARED_WALLET_ORIGIN);
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const selectionListeners = new Set<(walletId: string) => void>();
  let client: SharedWalletClient | null = null;

  return {
    origin,
    applyFlag(flagOptions = {}) {
      return applySharedWalletFlag({
        ...flagOptions,
        storage,
        allowedOrigins: options.allowedOrigins,
        defaultEnabled: options.defaultEnabled,
      });
    },
    isEnabled(currentOrigin) {
      return isSharedWalletEnabled(storage, {
        origin: currentOrigin,
        allowedOrigins: options.allowedOrigins,
        defaultEnabled: options.defaultEnabled,
      });
    },
    getSelectedWalletId() {
      return readSharedWalletSelection(storage);
    },
    setSelectedWalletId(walletId) {
      const next = writeSharedWalletSelection(walletId, storage);
      for (const listener of selectionListeners) listener(next);
      return next;
    },
    onSelectedWalletChange(listener) {
      selectionListeners.add(listener);
      return () => selectionListeners.delete(listener);
    },
    getClient() {
      client ??= createSharedWalletClient({
        ...options.clientOptions,
        origin,
        bridgePath: options.bridgePath,
      });
      return client;
    },
    getManageUrl(walletId) {
      return getSharedWalletUrl({
        origin,
        walletId: walletId ?? readSharedWalletSelection(storage),
      });
    },
    getBackupUrl(walletId) {
      return getSharedWalletBackupUrl(
        walletId ?? readSharedWalletSelection(storage),
        origin,
      );
    },
    getEmbedUrl(embedOptions = {}) {
      return getSharedWalletEmbedUrl({
        origin,
        embedPath: options.embedPath,
        walletId: embedOptions.walletId ?? readSharedWalletSelection(storage),
        theme: embedOptions.theme,
      });
    },
    destroy() {
      client?.destroy();
      client = null;
      selectionListeners.clear();
    },
  };
}
