import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { verifyEvent } from 'nostr-tools/pure';
import {
  formatSatsAmount,
  isFiatCurrency,
  type ExchangeRateCurrency,
  type ExchangeRateSnapshot,
  type ExchangeRateTable,
} from './exchangeRates.js';

export type TipVisibility = 'public' | 'anonymous' | 'direct';

export interface TipProfile {
  lud16?: string | null;
  lud06?: string | null;
  name?: string | null;
  display_name?: string | null;
  picture?: string | null;
}

export interface TipEventTemplate {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
}

export interface TipSignedEvent extends TipEventTemplate {
  id: string;
  pubkey: string;
  sig: string;
}

export type TipSigner = (event: TipEventTemplate) => Promise<TipSignedEvent>;

export interface LnurlPayMetadata {
  callback: string;
  metadata: string | null;
  minSendable: number;
  maxSendable: number;
  allowsNostr: boolean;
  nostrPubkey: string | null;
  commentAllowed: number;
}

export interface TipInvoiceResult {
  invoice: string;
  amountSats: number;
  amountMillisats: number;
  endpointUrl: string;
  callbackUrl: string;
  providerPubkey: string | null;
  paymentHash: string | null;
  visibility: TipVisibility;
  zapRequest: TipSignedEvent | null;
}

export interface TipSharedWalletSnapshotLike {
  walletId: string;
  spendableBits: number;
}

export interface TipSharedWalletPaymentResultLike {
  status: 'paid' | 'pending';
  amountBits: number;
  feeBits: number;
  operationId: string;
}

export interface TipSharedWalletClientLike {
  getSnapshot(walletId?: string, signal?: AbortSignal): Promise<TipSharedWalletSnapshotLike>;
  payInvoice(
    input: {
      walletId?: string;
      invoice: string;
      expectedBits: number;
      intentId: string;
      maxFeeBits: number;
      purpose?: 'interactive' | 'zap' | 'routing';
    },
    signal?: AbortSignal,
  ): Promise<TipSharedWalletPaymentResultLike>;
}

/** Structural interface matching `createSharedWalletAppHelper()` from `@iris/wallet`. */
export interface TipSharedWalletLike {
  readonly origin?: string;
  isEnabled(): boolean;
  getSelectedWalletId(): string;
  getManageUrl(walletId?: string): string;
  getClient(): TipSharedWalletClientLike;
}

export interface TipReceipt {
  id: string;
  senderPubkey: string;
  recipientPubkey: string;
  amountSats: number;
  amountMillisats: number;
  comment: string;
  createdAt: number;
  anonymous: boolean;
  eventId: string | null;
  eventCoordinate: string | null;
  bolt11: string;
  paymentHash: string | null;
}

export interface TipSummary {
  totalSats: number;
  tipCount: number;
  receipts: TipReceipt[];
}

export const KIND_TIP_REQUEST = 9734;
export const KIND_TIP_RECEIPT = 9735;
export const DEFAULT_TIP_SATS = 21;
export const MAX_TIP_COMMENT_LENGTH = 240;
export const MAX_TIP_SATS = 21_000_000;

const LNURL_FETCH_TIMEOUT_MS = 10_000;
const MAX_LNURL_JSON_BYTES = 64 * 1024;
const PROVIDER_CACHE_TTL_MS = 5 * 60 * 1_000;
const PROVIDER_CACHE_MAX = 128;

const HEX_PUBKEY_RE = /^[0-9a-f]{64}$/i;
const LUD16_USER_RE = /^[a-z0-9._+-]{1,128}$/i;
const FQDN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_GENERATORS = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

const metadataCache = new Map<string, { value: Promise<LnurlPayMetadata>; until: number }>();

function stripLightningScheme(value: string): string {
  return value.trim().replace(/^lightning:/i, '').trim();
}

function isDisallowedLnurlHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    !host
    || !host.includes('.')
    || host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host.includes(':')
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return true;
  }
  return false;
}

/** Validate a public HTTPS LNURL endpoint (blocks credentials, localhost, private IPs, fragments). */
export function validateLnurlUrl(rawUrl: unknown): URL | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password || parsed.hash) return null;
    if (isDisallowedLnurlHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function decodeBech32(value: string): { prefix: string; words: number[] } | null {
  const trimmed = stripLightningScheme(value);
  if (!trimmed || trimmed.length > 20_000 || (trimmed !== trimmed.toLowerCase() && trimmed !== trimmed.toUpperCase())) {
    return null;
  }
  const normalized = trimmed.toLowerCase();
  const sep = normalized.lastIndexOf('1');
  if (sep <= 0 || sep + 7 > normalized.length) return null;
  const prefix = normalized.slice(0, sep);
  const payload = normalized.slice(sep + 1);
  const words: number[] = [];
  for (let i = 0; i < payload.length; i += 1) {
    const w = BECH32_CHARSET.indexOf(payload[i]!);
    if (w < 0) return null;
    words.push(w);
  }
  const values: number[] = [];
  for (let i = 0; i < prefix.length; i += 1) values.push(prefix.charCodeAt(i) >> 5);
  values.push(0);
  for (let i = 0; i < prefix.length; i += 1) values.push(prefix.charCodeAt(i) & 31);
  values.push(...words);
  let checksum = 1;
  for (const part of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ff_ffff) << 5) ^ part;
    for (let bit = 0; bit < BECH32_GENERATORS.length; bit += 1) {
      if ((top >>> bit) & 1) checksum ^= BECH32_GENERATORS[bit]!;
    }
  }
  if (checksum !== 1) return null;
  return { prefix, words: words.slice(0, -6) };
}

function wordsToBytes(words: number[]): Uint8Array | null {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const w of words) {
    if (w < 0 || w > 31) return null;
    acc = (acc << 5) | w;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >>> bits) & 0xff);
    }
  }
  if (bits >= 5 || (acc & ((1 << bits) - 1)) !== 0) return null;
  return new Uint8Array(out);
}

/** Resolve a profile's `lud16` or `lud06` into a validated public HTTPS LNURL-pay URL. */
export function resolveLightningEndpoint(profile: TipProfile | null | undefined): string | null {
  const lud16 = typeof profile?.lud16 === 'string' ? stripLightningScheme(profile.lud16) : '';
  if (lud16) {
    const parts = lud16.split('@');
    if (parts.length === 2) {
      const [user, domain] = parts;
      if (user && domain && user !== '.' && user !== '..' && LUD16_USER_RE.test(user) && FQDN_RE.test(domain)) {
        const candidate = `https://${domain.toLowerCase()}/.well-known/lnurlp/${encodeURIComponent(user)}`;
        const valid = validateLnurlUrl(candidate);
        if (valid) return valid.href;
      }
    }
  }
  const lud06 = typeof profile?.lud06 === 'string' ? stripLightningScheme(profile.lud06) : '';
  if (lud06 && lud06.toLowerCase().startsWith('lnurl1')) {
    const decoded = decodeBech32(lud06);
    if (decoded && decoded.prefix === 'lnurl') {
      const bytes = wordsToBytes(decoded.words);
      if (bytes) {
        const urlText = new TextDecoder().decode(bytes);
        const valid = validateLnurlUrl(urlText);
        if (valid) return valid.href;
      }
    }
  }
  return null;
}

/** Parse exact millisatoshis from a checksum-verified BOLT11 invoice. Returns null if malformed or amountless. */
export function parseBolt11Millisats(invoice: string): number | null {
  const trimmed = stripLightningScheme(invoice);
  const decoded = decodeBech32(trimmed);
  if (!decoded || trimmed.length < 50) return null;
  const match = decoded.prefix.match(/^ln(?:bc|tb|bcrt|sb|tbs)([1-9]\d{0,17})([munp]?)$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  let millisats: number;
  switch (match[2]) {
    case 'm': millisats = amount * 100_000_000; break;
    case 'u': millisats = amount * 100_000; break;
    case 'n': millisats = amount * 100; break;
    case 'p': millisats = amount % 10 === 0 ? amount / 10 : 0; break;
    default: millisats = amount * 100_000_000_000;
  }
  return Number.isSafeInteger(millisats) && millisats > 0 ? millisats : null;
}

export function decodeBolt11Sats(invoice: string): number | null {
  const msats = parseBolt11Millisats(invoice);
  if (msats === null || msats < 1000) return null;
  return Math.floor(msats / 1000);
}

function invoiceHashes(invoice: string) {
  const decoded = decodeBech32(invoice);
  if (!decoded) return null;
  const end = decoded.words.length - 104;
  let paymentHash: string | null = null;
  let descriptionHash: string | null = null;
  let hasPlainDescription = false;
  for (let cursor = 7; cursor < end;) {
    if (cursor + 3 > end) return null;
    const tag = BECH32_CHARSET[decoded.words[cursor++]!];
    const length = decoded.words[cursor++]! * 32 + decoded.words[cursor++]!;
    if (cursor + length > end) return null;
    if (tag === 'p' || tag === 'h') {
      if (length !== 52) return null;
      const bytes = wordsToBytes(decoded.words.slice(cursor, cursor + length));
      if (!bytes || bytes.length !== 32) return null;
      if (tag === 'p') {
        if (paymentHash) return null;
        paymentHash = bytesToHex(bytes);
      } else {
        if (descriptionHash || hasPlainDescription) return null;
        descriptionHash = bytesToHex(bytes);
      }
    } else if (tag === 'd') {
      if (descriptionHash || hasPlainDescription) return null;
      hasPlainDescription = true;
    }
    cursor += length;
  }
  return paymentHash ? { paymentHash, descriptionHash } : null;
}

export function parseBolt11PaymentHash(invoice: string): string | null {
  if (parseBolt11Millisats(invoice) === null) return null;
  return invoiceHashes(invoice)?.paymentHash ?? null;
}

/** Bind the invoice to the exact signed request or original LNURL metadata bytes. */
export function verifyTipInvoice(pr: unknown, expectedAmountMillisats: number, description: string): string | null {
  if (typeof pr !== 'string' || typeof description !== 'string' || !description.trim()) return null;
  if (!Number.isSafeInteger(expectedAmountMillisats) || expectedAmountMillisats <= 0) return null;
  const trimmed = stripLightningScheme(pr);
  if (parseBolt11Millisats(trimmed) !== expectedAmountMillisats) return null;
  const hashes = invoiceHashes(trimmed);
  if (!hashes || hashes.descriptionHash !== bytesToHex(sha256(utf8ToBytes(description)))) return null;
  return trimmed;
}

export function lightningPaymentUrl(invoice: string): string {
  return `lightning:${stripLightningScheme(invoice)}`;
}

export function automaticTipFeeLimit(amountSats: number): number {
  return Math.max(3, Math.ceil(amountSats * 0.02));
}

async function fetchBoundedJson(
  url: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('Lightning provider timed out.')), LNURL_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Lightning provider error (${response.status}).`);
    }
    let text: string;
    if (response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let size = 0;
      let chunks = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_LNURL_JSON_BYTES) {
            await reader.cancel().catch(() => {});
            throw new Error('Lightning provider response is too large.');
          }
          chunks += decoder.decode(value, { stream: true });
        }
        text = chunks + decoder.decode();
      } finally {
        reader.releaseLock();
      }
    } else {
      text = await response.text();
      if (text.length > MAX_LNURL_JSON_BYTES) {
        throw new Error('Lightning provider response is too large.');
      }
    }
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid Lightning provider response.');
    }
    const record = parsed as Record<string, unknown>;
    if (record.status === 'ERROR') {
      const reason = typeof record.reason === 'string' && record.reason.trim()
        ? record.reason.trim().slice(0, 200)
        : 'Lightning provider rejected this request.';
      throw new Error(reason);
    }
    return record;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function clearLnurlMetadataCache(): void {
  metadataCache.clear();
  providers.clear();
}

export async function fetchLnurlPayMetadata(
  endpointUrl: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; bypassCache?: boolean } = {},
): Promise<LnurlPayMetadata> {
  const validEndpoint = validateLnurlUrl(endpointUrl);
  if (!validEndpoint) {
    throw new Error('Invalid Lightning address.');
  }
  const key = validEndpoint.href;
  const now = Date.now();
  if (!options.bypassCache && !options.fetchImpl) {
    const cached = metadataCache.get(key);
    if (cached && cached.until > now) return cached.value;
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const load = (async (): Promise<LnurlPayMetadata> => {
    const data = await fetchBoundedJson(key, fetchImpl, options.signal);
    if (data.tag !== 'payRequest' || typeof data.callback !== 'string') {
      throw new Error('This Lightning address does not accept tips.');
    }
    const callbackUrl = validateLnurlUrl(new URL(data.callback, key).href);
    if (!callbackUrl) {
      throw new Error('Lightning provider returned an unsafe callback URL.');
    }
    const minSendable = Number(data.minSendable);
    const maxSendable = Number(data.maxSendable);
    if (
      !Number.isSafeInteger(minSendable)
      || !Number.isSafeInteger(maxSendable)
      || minSendable < 1
      || maxSendable < minSendable
    ) {
      throw new Error('Lightning provider returned invalid payment limits.');
    }
    const rawPubkey = typeof data.nostrPubkey === 'string' ? data.nostrPubkey.trim().toLowerCase() : '';
    const nostrPubkey = HEX_PUBKEY_RE.test(rawPubkey) ? rawPubkey : null;
    const allowsNostr = data.allowsNostr === true && nostrPubkey !== null;
    const commentAllowed = Number.isSafeInteger(Number(data.commentAllowed)) && Number(data.commentAllowed) > 0
      ? Math.min(MAX_TIP_COMMENT_LENGTH, Number(data.commentAllowed))
      : 0;
    return {
      callback: callbackUrl.href,
      metadata: typeof data.metadata === 'string' ? data.metadata : null,
      minSendable,
      maxSendable,
      allowsNostr,
      nostrPubkey,
      commentAllowed,
    };
  })();

  if (!options.bypassCache && !options.fetchImpl) {
    const entry = { value: load, until: now + PROVIDER_CACHE_TTL_MS };
    metadataCache.set(key, entry);
    if (metadataCache.size > PROVIDER_CACHE_MAX) {
      const oldest = metadataCache.keys().next().value;
      if (oldest) metadataCache.delete(oldest);
    }
    try {
      return await load;
    } catch (error) {
      if (metadataCache.get(key) === entry) metadataCache.delete(key);
      throw error;
    }
  }
  return load;
}

// Never derive a provider from a receipt, request or callback URL.
interface ProviderEntry {
  endpoint: string;
  signer: string | null;
  until: number;
}
const providers = new Map<string, ProviderEntry>();

function cacheProvider(recipient: string, entry: ProviderEntry) {
  providers.delete(recipient);
  providers.set(recipient, entry);
  if (providers.size > PROVIDER_CACHE_MAX) providers.delete(providers.keys().next().value!);
}

export function knownTipProvider(recipientPubkey: string, profile?: TipProfile | null): string | null {
  const recipient = recipientPubkey.toLowerCase();
  const entry = providers.get(recipient);
  if (!entry) return null;
  if (entry.until <= Date.now() || (profile !== undefined && resolveLightningEndpoint(profile) !== entry.endpoint)) {
    providers.delete(recipient);
    return null;
  }
  return entry.signer;
}

/** Use only with metadata fetched from this recipient profile's validated endpoint. */
export function rememberTipProvider(
  recipientPubkey: string, profile: TipProfile,
  metadata: { allowsNostr?: unknown; nostrPubkey?: unknown },
): string | null {
  const recipient = recipientPubkey.toLowerCase();
  const endpoint = resolveLightningEndpoint(profile);
  const signer = typeof metadata.nostrPubkey === 'string' ? metadata.nostrPubkey.toLowerCase() : '';
  if (!endpoint || !HEX_PUBKEY_RE.test(recipient) || metadata.allowsNostr !== true || !HEX_PUBKEY_RE.test(signer)) {
    providers.delete(recipient);
    return null;
  }
  const until = metadataCache.get(endpoint)?.until ?? Date.now() + PROVIDER_CACHE_TTL_MS;
  cacheProvider(recipient, { endpoint, signer, until });
  return signer;
}

async function loadTipProvider(
  recipientPubkey: string, profile: TipProfile, endpoint: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal },
) {
  const recipient = recipientPubkey.toLowerCase();
  const entry = { endpoint, signer: knownTipProvider(recipient, profile), until: Date.now() + PROVIDER_CACHE_TTL_MS };
  cacheProvider(recipient, entry);
  try {
    options.signal?.throwIfAborted();
    const metadata = await fetchLnurlPayMetadata(endpoint, options);
    options.signal?.throwIfAborted();
    if (providers.get(recipient) === entry && resolveLightningEndpoint(profile) === endpoint) {
      rememberTipProvider(recipient, profile, metadata);
    }
    return metadata;
  } catch (error) {
    if (providers.get(recipient) === entry) providers.delete(recipient);
    throw error;
  }
}

export async function resolveTipProvider(
  recipientPubkey: string, profile: TipProfile,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<string | null> {
  const known = knownTipProvider(recipientPubkey, profile);
  if (known || options.signal?.aborted) return options.signal?.aborted ? null : known;
  const endpoint = resolveLightningEndpoint(profile);
  if (!endpoint || !HEX_PUBKEY_RE.test(recipientPubkey)) return null;
  try {
    const metadata = await loadTipProvider(recipientPubkey, profile, endpoint, options);
    if (providers.get(recipientPubkey.toLowerCase())?.endpoint !== endpoint ||
        resolveLightningEndpoint(profile) !== endpoint || !metadata.allowsNostr) return null;
    return knownTipProvider(recipientPubkey, profile);
  } catch {
    return null;
  }
}

export interface BuildTipRequestInput {
  recipientPubkey: string;
  amountSats: number;
  relays: readonly string[];
  comment?: string;
  eventId?: string | null;
  eventCoordinate?: string | null;
  eventKind?: number | null;
  anonymous?: boolean;
  createdAt?: number;
}

/** Build an unsigned NIP-57 kind:9734 tip request template for a profile, event, or addressable item. */
export function buildTipRequestTemplate(input: BuildTipRequestInput): TipEventTemplate {
  const pubkey = input.recipientPubkey.trim().toLowerCase();
  if (!HEX_PUBKEY_RE.test(pubkey)) {
    throw new Error('Invalid recipient identity.');
  }
  const sats = input.amountSats;
  if (!Number.isSafeInteger(sats) || sats <= 0 || sats > MAX_TIP_SATS) {
    throw new Error('Enter a valid tip amount.');
  }
  const cleanRelays = [...new Set(
    input.relays
      .map((r) => r.trim())
      .filter((r) => /^wss:\/\/[^/\s]+/i.test(r)),
  )].slice(0, 10);

  const tags: string[][] = [
    ['p', pubkey],
    ['amount', String(sats * 1000)],
  ];
  if (cleanRelays.length > 0) {
    tags.push(['relays', ...cleanRelays]);
  }
  if (input.eventId && HEX_PUBKEY_RE.test(input.eventId.trim())) {
    tags.push(['e', input.eventId.trim().toLowerCase()]);
  }
  if (input.eventCoordinate && /^\d+:[0-9a-f]{64}:[^\s]*$/i.test(input.eventCoordinate.trim())) {
    tags.push(['a', input.eventCoordinate.trim()]);
  }
  if (typeof input.eventKind === 'number' && Number.isSafeInteger(input.eventKind) && input.eventKind >= 0) {
    tags.push(['k', String(input.eventKind)]);
  }
  if (input.anonymous) {
    tags.push(['anon', '']);
  }
  const content = (input.comment ?? '').trim().slice(0, MAX_TIP_COMMENT_LENGTH);
  return {
    kind: KIND_TIP_REQUEST,
    created_at: input.createdAt ?? Math.floor(Date.now() / 1000),
    tags,
    content,
  };
}

export interface RequestTipInvoiceInput {
  recipientPubkey: string;
  profile: TipProfile | null | undefined;
  amountSats: number;
  relays?: readonly string[];
  comment?: string;
  visibility?: TipVisibility;
  eventId?: string | null;
  eventCoordinate?: string | null;
  eventKind?: number | null;
  signEvent?: TipSigner | null;
  signAnonymousEvent?: TipSigner | null;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

/** Resolve LNURL-pay, build/sign optional NIP-57 tip request, fetch and strictly verify the BOLT11 invoice. */
export async function requestTipInvoice(input: RequestTipInvoiceInput): Promise<TipInvoiceResult> {
  const endpointUrl = resolveLightningEndpoint(input.profile);
  if (!endpointUrl || !input.profile) {
    throw new Error('This recipient has no Lightning address.');
  }
  const amountSats = input.amountSats;
  if (!Number.isSafeInteger(amountSats) || amountSats <= 0 || amountSats > MAX_TIP_SATS) {
    throw new Error('Enter a valid tip amount.');
  }
  const amountMillisats = amountSats * 1000;
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const metadata = await loadTipProvider(input.recipientPubkey, input.profile, endpointUrl, {
    fetchImpl: input.fetchImpl, signal: input.signal,
  });

  if (amountMillisats < metadata.minSendable) {
    throw new Error(`Minimum tip is ${Math.ceil(metadata.minSendable / 1000).toLocaleString()} sats.`);
  }
  if (amountMillisats > metadata.maxSendable) {
    throw new Error(`Maximum tip is ${Math.floor(metadata.maxSendable / 1000).toLocaleString()} sats.`);
  }

  let effectiveVisibility: TipVisibility = input.visibility ?? (input.signEvent ? 'public' : 'anonymous');
  if (!metadata.allowsNostr) {
    effectiveVisibility = 'direct';
  } else if (effectiveVisibility === 'public' && !input.signEvent) {
    effectiveVisibility = input.signAnonymousEvent ? 'anonymous' : 'direct';
  } else if (effectiveVisibility === 'anonymous' && !input.signAnonymousEvent) {
    effectiveVisibility = 'direct';
  }

  const trimmedComment = (input.comment ?? '').trim().slice(0, MAX_TIP_COMMENT_LENGTH);
  let zapRequest: TipSignedEvent | null = null;
  if (effectiveVisibility !== 'direct' && metadata.allowsNostr) {
    const signer = effectiveVisibility === 'public' ? input.signEvent : input.signAnonymousEvent;
    if (signer) {
      const draft = buildTipRequestTemplate({
        recipientPubkey: input.recipientPubkey,
        amountSats,
        relays: input.relays ?? [],
        comment: trimmedComment,
        eventId: input.eventId,
        eventCoordinate: input.eventCoordinate,
        eventKind: input.eventKind,
        anonymous: effectiveVisibility === 'anonymous',
      });
      const targets = ['p', 'amount', 'e', 'a'].map((name) => [name, singleTag(draft.tags, name)] as const);
      zapRequest = await signer(draft);
      if (!signedEvent(zapRequest, KIND_TIP_REQUEST) ||
          targets.some(([name, value]) => singleTag(zapRequest!.tags, name) !== value)) {
        throw new Error('Invalid signed tip request.');
      }
    }
  }

  const callbackUrl = new URL(metadata.callback);
  callbackUrl.searchParams.set('amount', String(amountMillisats));
  const description = zapRequest ? JSON.stringify(zapRequest) : metadata.metadata;
  if (!description?.trim()) throw new Error('Lightning provider did not return payment metadata.');
  callbackUrl.searchParams.delete('nostr');
  if (zapRequest) callbackUrl.searchParams.set('nostr', description);
  if (trimmedComment && metadata.commentAllowed > 0) {
    callbackUrl.searchParams.set('comment', trimmedComment.slice(0, metadata.commentAllowed));
  }

  const invoicePayload = await fetchBoundedJson(callbackUrl.href, fetchImpl, input.signal);
  const verifiedInvoice = verifyTipInvoice(invoicePayload.pr, amountMillisats, description);
  if (!verifiedInvoice) {
    throw new Error('Lightning provider returned an invoice that does not match your tip request.');
  }

  return {
    invoice: verifiedInvoice,
    amountSats,
    amountMillisats,
    endpointUrl,
    callbackUrl: callbackUrl.href,
    providerPubkey: metadata.nostrPubkey,
    paymentHash: parseBolt11PaymentHash(verifiedInvoice),
    visibility: effectiveVisibility,
    zapRequest,
  };
}

export async function payTipWithSharedWallet(
  sharedWallet: TipSharedWalletLike,
  invoice: string,
  amountSats: number,
  intentId?: string,
  signal?: AbortSignal,
): Promise<TipSharedWalletPaymentResultLike> {
  const resolvedIntent = intentId || `tip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return sharedWallet.getClient().payInvoice(
    {
      walletId: sharedWallet.getSelectedWalletId(),
      invoice,
      expectedBits: amountSats,
      intentId: resolvedIntent,
      maxFeeBits: automaticTipFeeLimit(amountSats),
      purpose: 'zap',
    },
    signal,
  );
}

interface WebLnProvider {
  enable?: () => Promise<unknown>;
  sendPayment: (invoice: string) => Promise<unknown>;
}

export function hasWebLnProvider(): boolean {
  if (typeof window === 'undefined') return false;
  const provider = (window as Window & { webln?: WebLnProvider }).webln;
  return Boolean(provider && typeof provider.sendPayment === 'function');
}

export async function tryWebLnPayment(invoice: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const provider = (window as Window & { webln?: WebLnProvider }).webln;
  if (!provider || typeof provider.sendPayment !== 'function') return false;
  if (typeof provider.enable === 'function') {
    await provider.enable();
  }
  await provider.sendPayment(invoice);
  return true;
}

export interface TipReceiptFilterInput {
  recipientPubkey?: string | null;
  eventId?: string | null;
  eventCoordinate?: string | null;
  since?: number;
  limit?: number;
}

/** Build a standard Nostr filter for NIP-57 kind:9735 tip receipts. */
export function createTipReceiptFilter(input: TipReceiptFilterInput): Record<string, unknown> {
  const filter: Record<string, unknown> = {
    kinds: [KIND_TIP_RECEIPT],
  };
  if (input.eventId && HEX_PUBKEY_RE.test(input.eventId.trim())) {
    filter['#e'] = [input.eventId.trim().toLowerCase()];
  } else if (input.eventCoordinate && input.eventCoordinate.trim()) {
    filter['#a'] = [input.eventCoordinate.trim()];
  } else if (input.recipientPubkey && HEX_PUBKEY_RE.test(input.recipientPubkey.trim())) {
    filter['#p'] = [input.recipientPubkey.trim().toLowerCase()];
  }
  if (typeof input.since === 'number' && Number.isSafeInteger(input.since) && input.since > 0) {
    filter.since = input.since;
  }
  if (typeof input.limit === 'number' && Number.isSafeInteger(input.limit) && input.limit > 0) {
    filter.limit = input.limit;
  }
  return filter;
}

export interface TipReceiptMatch {
  recipientPubkey?: string | null;
  eventId?: string | null;
  eventCoordinate?: string | null;
  expectedProviderPubkey?: string | null;
}

// null means absent. An empty string marks an ambiguous or malformed tag.
function singleTag(tags: string[][], name: string): string | null {
  let value: string | null = null;
  for (const tag of tags) {
    if (tag[0] !== name) continue;
    if (value !== null || !tag[1]?.trim()) return '';
    value = tag[1];
  }
  return value;
}

function signedEvent(event: Partial<TipSignedEvent> | null | undefined, kind: number): event is TipSignedEvent {
  if (!event || event.kind !== kind || !Array.isArray(event.tags)) return false;
  const { id, pubkey, created_at, tags, content, sig } = event;
  if (!id || !pubkey || !sig || typeof content !== 'string' || typeof created_at !== 'number' ||
      !Number.isSafeInteger(created_at) || created_at < 0 ||
      !tags.every((tag) => Array.isArray(tag) && tag.every((field) => typeof field === 'string'))) return false;
  // verifyEvent memoizes on its argument. Never carry that marker across mutation or deserialization.
  try {
    return verifyEvent({ id, pubkey, created_at, tags, content, sig, kind });
  } catch {
    return false;
  }
}

/** Accept only a signed service attestation bound to this exact request and invoice. */
export function parseTipReceipt(
  event: Partial<TipSignedEvent> | null | undefined,
  expected: TipReceiptMatch = {},
): TipReceipt | null {
  const provider = expected.expectedProviderPubkey?.trim().toLowerCase();
  if (!provider || !HEX_PUBKEY_RE.test(provider) || event?.pubkey !== provider ||
      !signedEvent(event, KIND_TIP_RECEIPT)) return null;
  const bolt11 = singleTag(event.tags, 'bolt11');
  const description = singleTag(event.tags, 'description');
  if (!bolt11 || !description || description.length > MAX_LNURL_JSON_BYTES) return null;
  const amountMillisats = parseBolt11Millisats(bolt11);
  if (!amountMillisats || !verifyTipInvoice(bolt11, amountMillisats, description)) return null;
  let request: Partial<TipSignedEvent>;
  try {
    request = JSON.parse(description);
  } catch {
    return null;
  }
  if (!signedEvent(request, KIND_TIP_REQUEST)) return null;

  const recipientPubkey = singleTag(request.tags, 'p');
  const eventId = singleTag(request.tags, 'e');
  const eventCoordinate = singleTag(request.tags, 'a');
  const sender = singleTag(event.tags, 'P');
  if (!recipientPubkey || !HEX_PUBKEY_RE.test(recipientPubkey) ||
      recipientPubkey !== singleTag(event.tags, 'p') ||
      (sender !== null && sender !== request.pubkey) ||
      (eventId !== null && !HEX_PUBKEY_RE.test(eventId)) || eventId !== singleTag(event.tags, 'e') ||
      (eventCoordinate !== null && !/^\d+:[0-9a-f]{64}:[^\s]*$/i.test(eventCoordinate)) ||
      eventCoordinate !== singleTag(event.tags, 'a')) return null;
  for (const tags of [request.tags, event.tags]) {
    const amount = singleTag(tags, 'amount');
    if (amount !== null && amount !== String(amountMillisats)) return null;
  }
  if (expected.recipientPubkey && recipientPubkey !== expected.recipientPubkey.trim().toLowerCase()) return null;
  if (expected.eventId && eventId !== expected.eventId.trim().toLowerCase()) return null;
  if (expected.eventCoordinate && eventCoordinate !== expected.eventCoordinate.trim()) return null;

  return {
    id: event.id,
    senderPubkey: request.pubkey,
    recipientPubkey,
    amountSats: amountMillisats / 1000,
    amountMillisats,
    comment: request.content.trim().slice(0, MAX_TIP_COMMENT_LENGTH),
    createdAt: event.created_at,
    anonymous: request.tags.some((tag) => tag[0] === 'anon'),
    eventId,
    eventCoordinate,
    bolt11,
    paymentHash: parseBolt11PaymentHash(bolt11),
  };
}

/** Deduplicate and tally a collection of NIP-57 kind:9735 receipt events. */
export function summarizeTipReceipts(
  events: Iterable<Partial<TipSignedEvent>>,
  expected: TipReceiptMatch = {},
): TipSummary {
  const byPayment = new Map<string, TipReceipt>();
  for (const raw of events) {
    const parsed = parseTipReceipt(raw, expected);
    if (!parsed?.paymentHash || byPayment.has(parsed.paymentHash)) continue;
    byPayment.set(parsed.paymentHash, parsed);
  }
  const receipts = [...byPayment.values()].sort((a, b) => b.createdAt - a.createdAt);
  let totalSats = 0;
  for (const r of receipts) totalSats += r.amountSats;
  return {
    totalSats,
    tipCount: receipts.length,
    receipts,
  };
}

/** Compact human-readable sat count (e.g. `21`, `1.2K`, `15K`, `1.2M`). */
export function formatCompactSats(sats: number): string {
  if (!Number.isFinite(sats) || sats <= 0) return '0';
  if (sats >= 1_000_000) return `${(sats / 1_000_000).toFixed(sats >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (sats >= 1_000) return `${(sats / 1_000).toFixed(sats >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K`;
  return String(Math.floor(sats));
}

/** Fiat-first preset amounts for TipModal. */
export function tipPresetsForCurrency(currency: ExchangeRateCurrency): readonly number[] {
  if (currency === 'SAT') return [21, 100, 500, 1_000, 5_000, 10_000];
  if (currency === 'BTC') return [0.000001, 0.000005, 0.00001, 0.00005, 0.0001, 0.0005];
  if (currency === 'JPY') return [10, 50, 100, 500, 1_000, 2_500];
  return [0.1, 0.5, 1, 5, 10, 25];
}

/** Format a preset or display amount in the chosen currency. */
export function formatTipUnit(amount: number, currency: ExchangeRateCurrency, locale?: string | string[]): string {
  if (currency === 'SAT') {
    return `${formatCompactSats(amount)} sats`;
  }
  if (currency === 'BTC') {
    return `${amount.toFixed(8).replace(/\.?0+$/, '')} BTC`;
  }
  try {
    const whole = Number.isInteger(amount);
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: currency === 'JPY' || whole ? 0 : 2,
      maximumFractionDigits: currency === 'JPY' ? 0 : 2,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** Format a tip total badge (fiat-first when rates loaded & >= 1 cent, else compact sats). */
export function formatTipBadge(
  totalSats: number,
  currency: ExchangeRateCurrency,
  rates: ExchangeRateTable | Pick<ExchangeRateSnapshot, 'rates'> | null | undefined,
  options: { locale?: string | string[]; includeSatUnit?: boolean } = {},
): string {
  if (!(totalSats > 0)) return '';
  if (isFiatCurrency(currency)) {
    const fiat = formatSatsAmount(totalSats, currency, rates, { locale: options.locale });
    const zero = formatSatsAmount(0, currency, rates, { locale: options.locale });
    if (fiat !== '—' && fiat !== zero) return fiat;
  }
  const compact = formatCompactSats(totalSats);
  return options.includeSatUnit === false ? compact : `${compact} sats`;
}
