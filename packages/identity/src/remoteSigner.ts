import type { Filter } from 'nostr-tools/filter';
import * as nip44 from 'nostr-tools/nip44';
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  verifyEvent,
  type Event,
  type EventTemplate,
} from 'nostr-tools/pure';
import { createNostrIdentitySignerFromNip46, type NostrIdentityEventSigner } from './signers.ts';

const NOSTR_CONNECT_KIND = 24133;
const NIP05_REGEX = /^(?:([\w.+-]+)@)?([\w_-]+(\.[\w_-]+)+)$/;

export interface BunkerPointer {
  pubkey: string;
  relays: string[];
  secret: string | null;
}

/** The caller owns relay connections and keeps remote-signing traffic scoped. */
export interface RemoteSignerTransport {
  subscribe(relays: string[], filters: Filter[], receive: (event: Event) => void): { close(): void };
  publish(relays: string[], event: Event): Promise<void>;
}
export interface RemoteNostrIdentitySigner extends NostrIdentityEventSigner {
  /** Connection without the single-use pairing secret, suitable for resuming. */
  readonly connection: string;
  close(): Promise<void>;
}
export interface RemoteSignerOptions {
  connection: string;
  relays?: string[];
  transport: RemoteSignerTransport;
  /** Reuse this key when restoring an application-owned remote signer session. */
  clientSecretKey?: Uint8Array;
  /** Resume an approved client key without replaying a single-use connect secret. */
  resume?: boolean;
  signal?: AbortSignal;
  permissions?: string;
  clientMetadata?: { name?: string; url?: string; image?: string };
  /** Ask the signer for its preferred relays on initial pairing. */
  switchRelays?: boolean;
  timeoutMs?: number;
  onAuth?: (url: string) => void;
}

function relayUrls(values: string[]): string[] {
  const urls = [...new Set(values.map(value => {
    const url = new URL(value);
    if (!['wss:', 'ws:'].includes(url.protocol) || url.username || url.password || url.hash) {
      throw new Error('Invalid remote signer relay');
    }
    return url.toString();
  }))];
  if (!urls.length || urls.length > 8) throw new Error('Invalid remote signer relays');
  return urls;
}

function toBunkerURL(pointer: BunkerPointer): string {
  const url = new URL(`bunker://${pointer.pubkey}`);
  for (const relay of pointer.relays) url.searchParams.append('relay', relay);
  if (pointer.secret) url.searchParams.set('secret', pointer.secret);
  return url.toString();
}

async function queryBunkerProfile(nip05: string, signal?: AbortSignal): Promise<BunkerPointer | null> {
  const match = nip05.match(NIP05_REGEX);
  if (!match) return null;
  const [, name = '_', domain] = match;
  try {
    const url = `https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`;
    const response = await fetch(url, { redirect: 'error', signal });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      names?: Record<string, unknown>;
      nip46?: Record<string, unknown>;
    };
    const pubkey = json?.names?.[name];
    if (typeof pubkey !== 'string') return null;
    const rawRelays = json?.nip46?.[pubkey];
    const relays = Array.isArray(rawRelays)
      ? rawRelays.filter((item): item is string => typeof item === 'string')
      : [];
    return { pubkey, relays, secret: null };
  } catch {
    return null;
  }
}

function matchFilter(filter: Filter, event: Event): boolean {
  if (filter.ids && !filter.ids.includes(event.id)) return false;
  if (filter.kinds && !filter.kinds.includes(event.kind)) return false;
  if (filter.authors && !filter.authors.includes(event.pubkey)) return false;
  for (const key in filter) {
    if (key.charCodeAt(0) !== 35) continue;
    const values = filter[key as `#${string}`];
    if (!values) continue;
    const tagName = key.slice(1);
    let matched = false;
    for (let i = 0; i < event.tags.length; i += 1) {
      const tag = event.tags[i];
      if (tag[0] === tagName && values.includes(tag[1])) {
        matched = true;
        break;
      }
    }
    if (!matched) return false;
  }
  if (filter.since && event.created_at < filter.since) return false;
  if (filter.until && event.created_at > filter.until) return false;
  return true;
}

function randomIdPrefix(): string {
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
      out += bytes[i]!.toString(16).padStart(2, '0');
    }
    return out;
  }
  return Math.random().toString(36).slice(2, 10) || 'req';
}

function clonePlainEvent(raw: unknown): Event | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.id !== 'string'
    || typeof candidate.pubkey !== 'string'
    || typeof candidate.sig !== 'string'
    || typeof candidate.kind !== 'number'
    || typeof candidate.created_at !== 'number'
    || typeof candidate.content !== 'string'
    || !Array.isArray(candidate.tags)
  ) {
    return null;
  }
  const tags: string[][] = [];
  for (let i = 0; i < candidate.tags.length; i += 1) {
    const tag = candidate.tags[i];
    if (!Array.isArray(tag) || !tag.every(item => typeof item === 'string')) return null;
    tags.push([...tag]);
  }
  return {
    id: candidate.id,
    pubkey: candidate.pubkey,
    sig: candidate.sig,
    kind: candidate.kind,
    created_at: candidate.created_at,
    content: candidate.content,
    tags,
  };
}

/** Parse a bunker link locally, without NIP-05 discovery or other network requests. */
export function parseBunkerConnection(value: string, relays?: string[]): BunkerPointer {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Invalid bunker link'); }
  if (url.protocol !== 'bunker:' || !/^[a-f0-9]{64}$/.test(url.hostname) ||
      (url.pathname && url.pathname !== '/') || url.username || url.password || url.port || url.hash) {
    throw new Error('Invalid bunker link');
  }
  return { pubkey: url.hostname, relays: relayUrls(relays?.length ? relays : url.searchParams.getAll('relay')), secret: url.searchParams.get('secret') };
}

/** Lightweight NIP-46 RPC over an injected relay transport with bounded lifecycle. */
export async function connectRemoteNostrIdentitySigner(options: RemoteSignerOptions): Promise<RemoteNostrIdentitySigner> {
  const timeout = options.timeoutMs ?? 30_000;
  if (!Number.isSafeInteger(timeout) || timeout <= 0) throw new RangeError('Invalid remote signer timeout');
  if (options.resume && !options.clientSecretKey) throw new Error('Resuming requires the original client key');
  options.signal?.throwIfAborted();
  const connection = options.connection.trim();
  const pointer = connection.toLowerCase().startsWith('bunker:')
    ? parseBunkerConnection(connection, options.relays)
    : await timed(queryBunkerProfile(connection, options.signal), timeout, options.signal);
  if (!pointer || !/^[a-f0-9]{64}$/.test(pointer.pubkey)) throw new Error('Invalid remote signer address');
  pointer.relays = relayUrls(options.relays?.length ? options.relays : pointer.relays);
  options.signal?.throwIfAborted();

  const controller = new AbortController();
  const clientKey = new Uint8Array(options.clientSecretKey ?? generateSecretKey());
  const clientPubkey = getPublicKey(clientKey);
  const conversationKey = nip44.v2.utils.getConversationKey(clientKey, pointer.pubkey);
  const idPrefix = randomIdPrefix();
  let serial = 0;
  let closed = false;
  let activeSubscription: { close(): void } | undefined;
  const pending = new Map<string, { resolve(value: string): void; reject(error: Error): void }>();
  const waitingForAuth = new Set<string>();

  const subscribe = (relays: string[]) => {
    activeSubscription?.close();
    activeSubscription = undefined;
    const filter: Filter = {
      kinds: [NOSTR_CONNECT_KIND],
      authors: [pointer.pubkey],
      '#p': [clientPubkey],
      limit: 0,
    };
    activeSubscription = options.transport.subscribe(relays, [filter], rawEvent => {
      if (closed || controller.signal.aborted) return;
      try {
        // Detach from mutable state and strip any cached nostr-tools verification symbol.
        const candidate = clonePlainEvent(rawEvent);
        if (!candidate || !matchFilter(filter, candidate) || !verifyEvent(candidate)) return;
        const decrypted = nip44.v2.decrypt(candidate.content, conversationKey);
        const message = JSON.parse(decrypted) as { id?: unknown; result?: unknown; error?: unknown };
        if (!message || typeof message !== 'object' || typeof message.id !== 'string') return;
        const { id, result, error } = message;
        if (result === 'auth_url' && waitingForAuth.has(id)) {
          waitingForAuth.delete(id);
          if (typeof error === 'string') {
            try {
              const url = new URL(error);
              if (url.protocol === 'https:' && !url.username && !url.password) options.onAuth?.(url.href);
            } catch { /* Never navigate to an untrusted scheme supplied by a signer. */ }
          }
          return;
        }
        const handler = pending.get(id);
        if (!handler) return;
        pending.delete(id);
        waitingForAuth.delete(id);
        if (error) {
          handler.reject(new Error(typeof error === 'string' ? error : 'Remote signer error'));
        } else if (typeof result === 'string') {
          handler.resolve(result);
        } else {
          handler.reject(new Error('Invalid remote signer response'));
        }
      } catch { /* Ignore malformed relay traffic. */ }
    });
  };

  const close = async () => {
    if (closed) return;
    closed = true;
    options.signal?.removeEventListener('abort', abort);
    const reason = new Error('Remote signer is closed');
    controller.abort(reason);
    const sub = activeSubscription;
    activeSubscription = undefined;
    sub?.close();
    for (const handler of pending.values()) handler.reject(reason);
    pending.clear();
    waitingForAuth.clear();
    clientKey.fill(0);
    conversationKey.fill(0);
  };
  const abort = () => { void close(); };
  options.signal?.addEventListener('abort', abort, { once: true });

  const sendRequest = async (method: string, params: string[], requestTimeout = timeout): Promise<string> => {
    if (closed) throw new Error('Remote signer is closed');
    if (!activeSubscription) subscribe(pointer.relays);
    const id = `${idPrefix}-${++serial}`;
    const signed = finalizeEvent({
      kind: NOSTR_CONNECT_KIND,
      tags: [['p', pointer.pubkey]],
      content: nip44.v2.encrypt(JSON.stringify({ id, method, params }), conversationKey),
      created_at: Math.floor(Date.now() / 1000),
    }, clientKey);
    const response = new Promise<string>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      waitingForAuth.add(id);
    });
    void response.catch(() => {});
    const failPublish = (error: unknown) => {
      const handler = pending.get(id);
      if (!handler) return;
      pending.delete(id);
      waitingForAuth.delete(id);
      handler.reject(error instanceof Error ? error : new Error('Failed to publish remote signer request'));
    };
    try {
      void Promise.resolve(options.transport.publish(pointer.relays, signed)).catch(failPublish);
    } catch (error) {
      failPublish(error);
    }
    try {
      return await timed(response, requestTimeout, controller.signal);
    } finally {
      pending.delete(id);
      waitingForAuth.delete(id);
    }
  };

  const request = async <T>(operation: () => Promise<T>): Promise<T> => {
    if (closed) throw new Error('Remote signer is closed');
    try { return await operation(); }
    catch (error) { await close(); throw error; }
  };

  if (options.signal?.aborted) {
    await close();
    throw options.signal.reason ?? new Error('Remote signer is closed');
  }
  subscribe(pointer.relays);

  let cachedPubkey: string;
  try {
    if (!options.resume) {
      const args = [pointer.pubkey, pointer.secret || ''];
      if (options.permissions || options.clientMetadata) args.push(options.permissions ?? '');
      if (options.clientMetadata) args.push(JSON.stringify(options.clientMetadata));
      const confirmation = await request(() => sendRequest('connect', args));
      if (confirmation !== 'ack' && (!pointer.secret || confirmation !== pointer.secret)) {
        throw new Error('Invalid signer confirmation');
      }
    }
    if (options.switchRelays) {
      // Older signers may not implement this optional request. Do not close a
      // valid connection just because they reject it or leave it unanswered.
      const result = await sendRequest('switch_relays', [], Math.min(timeout, 3000))
        .catch(() => 'null');
      if (closed) throw new Error('Remote signer is closed');
      if (result !== 'null') {
        const values: unknown = JSON.parse(result);
        if (!Array.isArray(values) || !values.every(value => typeof value === 'string')) {
          throw new Error('Invalid remote signer relays');
        }
        pointer.relays = relayUrls(values);
        subscribe(pointer.relays);
      }
    }
    cachedPubkey = await request(() => sendRequest('get_public_key', []));
    if (!/^[a-f0-9]{64}$/.test(cachedPubkey)) throw new Error('Invalid public key from remote signer');
  } catch (error) { await close(); throw error; }

  return Object.assign(createNostrIdentitySignerFromNip46({
    getPublicKey: () => request(async () => cachedPubkey),
    signEvent: (event: EventTemplate) => request(async () => {
      const resp = await sendRequest('sign_event', [JSON.stringify(event)]);
      const candidate = clonePlainEvent(JSON.parse(resp));
      if (!candidate || !verifyEvent(candidate)) {
        throw new Error('Remote signer returned an invalid signature');
      }
      return candidate;
    }),
    nip44Encrypt: (peer, plaintext) => request(() => sendRequest('nip44_encrypt', [peer, plaintext])),
    nip44Decrypt: (peer, ciphertext) => request(() => sendRequest('nip44_decrypt', [peer, ciphertext])),
  }), { connection: toBunkerURL({ ...pointer, secret: null }), close });
}

function timed<T>(operation: Promise<T>, timeout: number, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    const abort = () => { finish(); reject(signal?.reason ?? new Error('Remote signer is closed')); };
    const timer = setTimeout(() => { finish(); reject(new Error('Remote signer did not respond in time')); }, timeout);
    signal?.addEventListener('abort', abort, { once: true });
    operation.then(value => { finish(); resolve(value); }, error => { finish(); reject(error); });
    if (signal?.aborted) abort();
  });
}
