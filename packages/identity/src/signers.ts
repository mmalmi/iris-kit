import * as nip19 from 'nostr-tools/nip19';
import * as nip44 from 'nostr-tools/nip44';
import { finalizeEvent, getPublicKey, verifyEvent, type Event, type EventTemplate as NostrIdentityEventDraft } from 'nostr-tools/pure';
import { privateKeyFromSeedWords, validateWords } from 'nostr-tools/nip06';
import { normalizeHexPubkey } from './profile.ts';

const SECRET_KEY_BECH32_RE = /(?:nsec1|ncryptsec1)/i;
const SECRET_KEY_HEX_TOKEN_RE = /(?:^|\s)[0-9a-f]{64}(?:\s|$)/i;

export const SECRET_KEY_NAME_ERROR = 'Enter a public name, not a secret key. Use Sign in instead.';

/**
 * Returns true if `value` contains secret key material (`nsec1…`, `ncryptsec1…`,
 * or a standalone 64-character hex key) that must never enter a public name field.
 */
export function containsSecretKey(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  return SECRET_KEY_BECH32_RE.test(value) || SECRET_KEY_HEX_TOKEN_RE.test(value);
}

export type Awaitable<T> = T | Promise<T>;

export interface NostrIdentityEventSigner {
  readonly method: 'secret_key' | 'nsec' | 'seed_phrase' | 'nip07' | 'nip46' | 'custom';
  getPublicKey(): Awaitable<string>;
  signEvent(draft: NostrIdentityEventDraft): Awaitable<Event>;
  nip44Encrypt?(recipientPubkey: string, plaintext: string): Awaitable<string>;
  nip44Decrypt?(senderPubkey: string, ciphertext: string): Awaitable<string>;
}

export interface Nip07LikeSigner {
  getPublicKey(): Promise<string>;
  signEvent(draft: NostrIdentityEventDraft): Promise<Event>;
  nip44?: {
    encrypt(recipientPubkey: string, plaintext: string): Promise<string>;
    decrypt(senderPubkey: string, ciphertext: string): Promise<string>;
  };
}

export interface Nip46LikeSigner {
  getPublicKey(): Awaitable<string>;
  signEvent(draft: NostrIdentityEventDraft): Awaitable<Event>;
  nip44Encrypt?(recipientPubkey: string, plaintext: string): Awaitable<string>;
  nip44Decrypt?(senderPubkey: string, ciphertext: string): Awaitable<string>;
}

const MAX_CACHED_CONVERSATION_KEYS = 128;

export function createNostrIdentitySignerFromSecretKey(
  secretKey: Uint8Array,
  method: NostrIdentityEventSigner['method'] = 'secret_key',
): NostrIdentityEventSigner {
  const signerPubkey = getPublicKey(secretKey);
  const conversationKeys = new Map<string, Uint8Array>();

  const getConversationKey = (peerPubkey: string): Uint8Array => {
    const cached = conversationKeys.get(peerPubkey);
    if (cached) {
      conversationKeys.delete(peerPubkey);
      conversationKeys.set(peerPubkey, cached);
      return cached;
    }
    const derived = nip44.v2.utils.getConversationKey(secretKey, peerPubkey);
    if (conversationKeys.size >= MAX_CACHED_CONVERSATION_KEYS) {
      const oldestKey = conversationKeys.keys().next().value;
      if (oldestKey !== undefined) {
        conversationKeys.get(oldestKey)?.fill(0);
        conversationKeys.delete(oldestKey);
      }
    }
    conversationKeys.set(peerPubkey, derived);
    return derived;
  };

  return {
    method,
    getPublicKey: () => signerPubkey,
    signEvent: (draft) => finalizeEvent(cloneDraft(draft), secretKey),
    nip44Encrypt: (recipientPubkey, plaintext) => nip44.v2.encrypt(
      plaintext,
      getConversationKey(requireHexPubkey(recipientPubkey, 'recipient')),
    ),
    nip44Decrypt: (senderPubkey, ciphertext) => nip44.v2.decrypt(
      ciphertext,
      getConversationKey(requireHexPubkey(senderPubkey, 'sender')),
    ),
  };
}

export function createNostrIdentitySignerFromNsec(nsec: string): NostrIdentityEventSigner {
  return createNostrIdentitySignerFromSecretKey(decodeNsecSecretKey(nsec), 'nsec');
}

export function createNostrIdentitySignerFromSeedPhrase(options: {
  seedWords: string;
  passphrase?: string;
}): NostrIdentityEventSigner {
  const seedWords = normalizeSeedWords(options.seedWords);
  if (!validateWords(seedWords)) throw new Error('invalid seed phrase');
  return createNostrIdentitySignerFromSecretKey(
    privateKeyFromSeedWords(seedWords, options.passphrase),
    'seed_phrase',
  );
}

export function createNostrIdentitySignerFromNip07(nostr: Nip07LikeSigner): NostrIdentityEventSigner {
  return createNostrIdentitySignerFromCustom({
    method: 'nip07',
    getPublicKey: () => nostr.getPublicKey(),
    signEvent: (draft) => nostr.signEvent(draft),
    ...(nostr.nip44 ? {
      nip44Encrypt: (recipientPubkey, plaintext) => nostr.nip44!.encrypt(recipientPubkey, plaintext),
      nip44Decrypt: (senderPubkey, ciphertext) => nostr.nip44!.decrypt(senderPubkey, ciphertext),
    } : {}),
  });
}

export function createNostrIdentitySignerFromNip46(signer: Nip46LikeSigner): NostrIdentityEventSigner {
  return createNostrIdentitySignerFromCustom({
    method: 'nip46',
    getPublicKey: () => signer.getPublicKey(),
    signEvent: (draft) => signer.signEvent(draft),
    ...(signer.nip44Encrypt ? {
      nip44Encrypt: (recipientPubkey, plaintext) => signer.nip44Encrypt!(recipientPubkey, plaintext),
    } : {}),
    ...(signer.nip44Decrypt ? {
      nip44Decrypt: (senderPubkey, ciphertext) => signer.nip44Decrypt!(senderPubkey, ciphertext),
    } : {}),
  });
}

export function createNostrIdentitySignerFromCustom(options: {
  method?: NostrIdentityEventSigner['method'];
  getPublicKey: () => Awaitable<string>;
  signEvent: (draft: NostrIdentityEventDraft) => Awaitable<Event>;
  nip44Encrypt?: (recipientPubkey: string, plaintext: string) => Awaitable<string>;
  nip44Decrypt?: (senderPubkey: string, ciphertext: string) => Awaitable<string>;
}): NostrIdentityEventSigner {
  return {
    method: options.method ?? 'custom',
    getPublicKey: options.getPublicKey,
    signEvent: async (draft) => {
      const expectedPubkey = await options.getPublicKey();
      const signed = await options.signEvent(cloneDraft(draft));
      validateSignedDraft(signed, draft, expectedPubkey);
      return signed;
    },
    ...(options.nip44Encrypt ? {
      nip44Encrypt: (recipientPubkey, plaintext) => options.nip44Encrypt!(
        requireHexPubkey(recipientPubkey, 'recipient'),
        plaintext,
      ),
    } : {}),
    ...(options.nip44Decrypt ? {
      nip44Decrypt: (senderPubkey, ciphertext) => options.nip44Decrypt!(
        requireHexPubkey(senderPubkey, 'sender'),
        ciphertext,
      ),
    } : {}),
  };
}

export function decodeNsecSecretKey(nsec: string): Uint8Array {
  const decoded = nip19.decode(nsec.trim());
  if (decoded.type !== 'nsec') throw new Error('expected nsec private key');
  return decoded.data as Uint8Array;
}

export interface ParseAccountKeyInputOptions {
  allowSecretKey?: boolean;
  allowPublicKey?: boolean;
  /** How to interpret a bare 64-char hex string. Defaults to 'public' when allowPublicKey is true, else 'secret'. */
  hexMode?: 'public' | 'secret';
}

export type ParsedAccountKeyInput =
  | {
      kind: 'secret';
      raw: string;
      nsec: string;
      secretKey: Uint8Array;
      pubkey: string;
      npub: string;
    }
  | {
      kind: 'public';
      raw: string;
      pubkey: string;
      npub: string;
    };

function decodeHexBytes32(hex: string): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Parse a user-entered Nostr key for sign-in / profile switching.
 * Supports `nsec1...` (secret key), `npub1...` / `nprofile1...` (read-only public key),
 * optional `nostr:` prefixes, and 64-character hex keys.
 */
export function parseAccountKeyInput(
  input: string,
  options: ParseAccountKeyInputOptions = {},
): ParsedAccountKeyInput | null {
  const allowSecretKey = options.allowSecretKey !== false;
  const allowPublicKey = options.allowPublicKey !== false;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const clean = trimmed.replace(/^nostr:/i, '');
  const normalizedHex = normalizeHexPubkey(clean);
  if (normalizedHex) {
    const hexMode = options.hexMode ?? (allowPublicKey ? 'public' : 'secret');
    if (hexMode === 'secret') {
      if (!allowSecretKey) return null;
      const secretKey = decodeHexBytes32(normalizedHex);
      try {
        const pubkey = getPublicKey(secretKey).toLowerCase();
        return {
          kind: 'secret',
          raw: trimmed,
          nsec: nip19.nsecEncode(secretKey),
          secretKey,
          pubkey,
          npub: nip19.npubEncode(pubkey),
        };
      } catch {
        secretKey.fill(0);
        return null;
      }
    }
    if (!allowPublicKey) return null;
    return {
      kind: 'public',
      raw: trimmed,
      pubkey: normalizedHex,
      npub: nip19.npubEncode(normalizedHex),
    };
  }

  try {
    const decoded = nip19.decode(clean);
    if (decoded.type === 'nsec') {
      if (!allowSecretKey) return null;
      const secretKey = new Uint8Array(decoded.data as Uint8Array);
      const pubkey = getPublicKey(secretKey).toLowerCase();
      return {
        kind: 'secret',
        raw: trimmed,
        nsec: nip19.nsecEncode(secretKey),
        secretKey,
        pubkey,
        npub: nip19.npubEncode(pubkey),
      };
    }
    if (decoded.type === 'npub' && typeof decoded.data === 'string') {
      if (!allowPublicKey) return null;
      const pubkey = normalizeHexPubkey(decoded.data);
      if (!pubkey) return null;
      return {
        kind: 'public',
        raw: trimmed,
        pubkey,
        npub: nip19.npubEncode(pubkey),
      };
    }
    if (decoded.type === 'nprofile' && decoded.data && typeof decoded.data === 'object') {
      if (!allowPublicKey) return null;
      const rawPubkey = (decoded.data as { pubkey?: unknown }).pubkey;
      const pubkey = typeof rawPubkey === 'string' ? normalizeHexPubkey(rawPubkey) : null;
      if (!pubkey) return null;
      return {
        kind: 'public',
        raw: trimmed,
        pubkey,
        npub: nip19.npubEncode(pubkey),
      };
    }
  } catch {
    return null;
  }

  return null;
}

function normalizeSeedWords(seedWords: string): string {
  return seedWords.trim().toLowerCase().replace(/\s+/g, ' ');
}

function cloneDraft(draft: NostrIdentityEventDraft): NostrIdentityEventDraft {
  return {
    kind: draft.kind,
    content: draft.content,
    created_at: draft.created_at,
    tags: draft.tags.map((tag: string[]) => tag.slice()),
  };
}

function requireHexPubkey(value: string, label: string): string {
  const normalized = normalizeHexPubkey(value);
  if (!normalized) throw new Error(`${label} pubkey must be 64-char hex`);
  return normalized;
}

function validateSignedDraft(event: Event, draft: NostrIdentityEventDraft, expectedPubkey: string): void {
  const normalizedExpectedPubkey = normalizeHexPubkey(expectedPubkey);
  if (!normalizedExpectedPubkey) throw new Error('expected signer pubkey must be 64-char hex');
  if (event.kind !== draft.kind) throw new Error('signed event kind mismatch');
  if (event.content !== draft.content) throw new Error('signed event content mismatch');
  if (event.created_at !== draft.created_at) throw new Error('signed event created_at mismatch');
  if (JSON.stringify(event.tags) !== JSON.stringify(draft.tags)) {
    throw new Error('signed event tags mismatch');
  }
  if (event.pubkey !== normalizedExpectedPubkey) throw new Error('signed event pubkey mismatch');
  if (!verifyEvent(event)) throw new Error('signed event signature verification failed');
}
