import type { RelayConnection } from 'nostr-pubsub/pool';
import { generateSecretKey, verifyEvent } from 'nostr-tools/pure';
import {
  connectRemoteNostrIdentitySigner,
  parseBunkerConnection,
  type RemoteNostrIdentitySigner,
  type RemoteSignerTransport,
} from './remoteSigner.ts';
import type { NostrIdentityEventSigner } from './signers.ts';
import { showSignerApproval } from './signerDialog.ts';

const CONNECT_TIMEOUT_MS = 8_000;
const REPLY_TIMEOUT_MS = 90_000;
const HEX_TABLE: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export interface BrowserSignerSession {
  pubkey: string;
  connection: string;
  clientKey: string;
}

export interface BrowserSignerOptions {
  name?: string;
  permissions?: string;
  onAuth?: (url: string) => void;
  signal?: AbortSignal;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += HEX_TABLE[bytes[i]!]!;
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length >>> 1);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function isBrowserSignerSession(value: unknown): value is BrowserSignerSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<BrowserSignerSession>;
  if (typeof session.connection !== 'string' || typeof session.pubkey !== 'string' ||
      typeof session.clientKey !== 'string' || !/^[0-9a-f]{64}$/.test(session.clientKey) ||
      !/^[0-9a-f]{64}$/.test(session.pubkey)) return false;
  try { return parseBunkerConnection(session.connection).secret === null; }
  catch { return false; }
}

// Bind each publication to a socket on which the response subscription has
// already been sent. A fast signer can reply before another socket connects.
function createBrowserTransport(signal: AbortSignal): RemoteSignerTransport & { destroy(): void } {
  // Loaded on demand: most people sign in without a remote signer.
  const pool = import('nostr-pubsub/pool').then(({ RelayPool }) => new RelayPool({
    verifyEvent, // the default verifier needs WebAssembly, which the login page forbids
    maxWaitForConnection: CONNECT_TIMEOUT_MS,
    publishTimeout: REPLY_TIMEOUT_MS, // some relays never confirm a request the signer does answer
  }));
  let subscribed = new Map<string, Promise<RelayConnection>>();

  return {
    subscribe(relays, filters, receive) {
      const subscriptions = new Set<{ close(): void }>();
      let closed = false;
      subscribed = new Map(relays.map(url => {
        const connection = pool.then(relayPool => relayPool.ensureRelay(url, { abort: signal })).then(relay => {
          if (closed || signal.aborted) throw new Error('Signer connection closed');
          subscriptions.add(relay.subscribe(filters, { onevent: receive }));
          return relay;
        });
        // A cancelled connection can finish before the first publication.
        void connection.catch(() => {});
        return [url, connection];
      }));
      return { close() { closed = true; for (const sub of subscriptions) sub.close(); } };
    },
    async publish(relays, event) {
      await Promise.any(relays.map(async url => {
        const relay = await subscribed.get(url);
        if (!relay || signal.aborted) throw new Error('Signer connection closed');
        await relay.publish(event);
      }));
    },
    destroy() { void pool.then(relayPool => relayPool.destroy(), () => {}); },
  };
}

async function exchange<T>(connection: string, key: Uint8Array, resume: boolean, options: BrowserSignerOptions,
  action: (signer: RemoteNostrIdentitySigner) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const transport = createBrowserTransport(signal);
  let signer: RemoteNostrIdentitySigner | undefined;
  let approval: ReturnType<typeof showSignerApproval> | undefined;
  try {
    signer = await connectRemoteNostrIdentitySigner({
      connection, clientSecretKey: key, resume, switchRelays: !resume, signal, timeoutMs: REPLY_TIMEOUT_MS,
      permissions: options.permissions,
      clientMetadata: options.name ? { name: options.name } : undefined,
      transport,
      onAuth(url) {
        if (options.onAuth) return options.onAuth(url);
        approval?.close();
        approval = showSignerApproval(url, () => controller.abort());
      },
    });
    return await action(signer);
  } catch (error) {
    if (signal.aborted) throw new DOMException('Signer request cancelled.', 'AbortError');
    if (error instanceof Error && error.message.includes('did not respond')) {
      throw new Error('The signer did not respond. Open your signer and try again.');
    }
    // Remote errors may contain the pairing secret or the event being signed.
    throw new Error('Signer request failed. Check your signer and try again.');
  } finally {
    approval?.close();
    await signer?.close();
    controller.abort();
    transport.destroy();
    key.fill(0);
  }
}

export async function pairBrowserSigner(connection: string, options: BrowserSignerOptions = {}): Promise<BrowserSignerSession> {
  try { parseBunkerConnection(connection); }
  catch { throw new Error('Enter a bunker:// link from your signer, including its relay.'); }
  const key = generateSecretKey();
  return exchange(connection, key, false, options, async signer => ({
    pubkey: await signer.getPublicKey(), connection: signer.connection, clientKey: bytesToHex(key),
  }));
}

// Restore offline. Recheck the signer's identity on every new connection before
// sending a draft or asking it to encrypt or decrypt anything.
export function restoreBrowserSigner(session: BrowserSignerSession, options: BrowserSignerOptions = {}): NostrIdentityEventSigner {
  if (!isBrowserSignerSession(session)) throw new Error('Invalid signer session. Connect your signer again.');
  const { connection, pubkey, clientKey } = session;
  const withSigner = <T>(action: (signer: RemoteNostrIdentitySigner) => Promise<T>) =>
    exchange(connection, hexToBytes(clientKey), true, options, async signer => {
      if (await signer.getPublicKey() !== pubkey) throw new Error('Signer account changed');
      return action(signer);
    });
  return {
    method: 'nip46',
    getPublicKey: () => pubkey,
    signEvent: draft => withSigner(async signer => signer.signEvent(draft)),
    nip44Encrypt: (peer, text) => withSigner(async signer => signer.nip44Encrypt!(peer, text)),
    nip44Decrypt: (peer, text) => withSigner(async signer => signer.nip44Decrypt!(peer, text)),
  };
}

export { requestBrowserSigner } from './signerDialog.ts';
