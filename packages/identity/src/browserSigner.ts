import type { Filter } from 'nostr-tools/filter';
import { generateSecretKey, type Event } from 'nostr-tools/pure';
import {
  connectRemoteNostrIdentitySigner,
  parseBunkerConnection,
  type RemoteNostrIdentitySigner,
  type RemoteSignerTransport,
} from './remoteSigner.ts';
import type { NostrIdentityEventSigner } from './signers.ts';
import { showSignerApproval } from './signerDialog.ts';

const CONNECT_TIMEOUT_MS = 8_000;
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

interface RelayChannel {
  subscribe(filters: Filter[], receive: (event: Event) => void): { close(): void };
  publish(event: Event): Promise<void>;
  destroy(): void;
}

function openRelayChannel(url: string, signal: AbortSignal, onClosed?: () => void): Promise<RelayChannel> {
  return new Promise<RelayChannel>((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Signer connection closed'));
      return;
    }
    const ws = new WebSocket(url);
    const subscriptions = new Map<string, (event: Event) => void>();
    const pendingOk = new Map<string, { resolve(): void; reject(error: Error): void }>();
    let subSerial = 0;
    let opened = false;
    let destroyed = false;

    const failPending = (error: Error) => {
      for (const waiter of pendingOk.values()) waiter.reject(error);
      pendingOk.clear();
      subscriptions.clear();
    };

    const destroy = () => {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(connectTimer);
      signal.removeEventListener('abort', onAbort);
      const error = new Error('Signer connection closed');
      failPending(error);
      onClosed?.();
      if (!opened) reject(error);
      try {
        if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) ws.close();
      } catch { /* ignore close errors */ }
    };

    const onAbort = () => destroy();
    signal.addEventListener('abort', onAbort, { once: true });

    const connectTimer = setTimeout(() => {
      if (!opened && !destroyed) {
        const error = new Error('Signer relay connection timed out');
        destroyed = true;
        signal.removeEventListener('abort', onAbort);
        onClosed?.();
        reject(error);
        try { ws.close(); } catch { /* ignore */ }
      }
    }, CONNECT_TIMEOUT_MS);

    ws.addEventListener('open', () => {
      clearTimeout(connectTimer);
      if (destroyed || signal.aborted) {
        destroy();
        return;
      }
      opened = true;
      resolve({
        subscribe(filters, receive) {
          const subId = `s${++subSerial}`;
          subscriptions.set(subId, receive);
          ws.send(JSON.stringify(['REQ', subId, ...filters]));
          return {
            close() {
              subscriptions.delete(subId);
              if (ws.readyState === WebSocket.OPEN) {
                try { ws.send(JSON.stringify(['CLOSE', subId])); } catch { /* ignore */ }
              }
            },
          };
        },
        publish(event) {
          return new Promise<void>((res, rej) => {
            if (destroyed || signal.aborted || ws.readyState !== WebSocket.OPEN) {
              rej(new Error('Signer connection closed'));
              return;
            }
            const onPublishAbort = () => {
              pendingOk.delete(event.id);
              rej(new Error('Signer connection closed'));
            };
            const finish = (fn: () => void) => {
              signal.removeEventListener('abort', onPublishAbort);
              fn();
            };
            signal.addEventListener('abort', onPublishAbort, { once: true });
            pendingOk.set(event.id, {
              resolve: () => finish(res),
              reject: (error) => finish(() => rej(error)),
            });
            try {
              ws.send(JSON.stringify(['EVENT', event]));
            } catch (error) {
              pendingOk.delete(event.id);
              finish(() => rej(error instanceof Error ? error : new Error('Failed to send event')));
            }
          });
        },
        destroy,
      });
    });

    ws.addEventListener('message', messageEvent => {
      if (destroyed || typeof messageEvent.data !== 'string') return;
      let frame: unknown;
      try { frame = JSON.parse(messageEvent.data); } catch { return; }
      if (!Array.isArray(frame)) return;
      if (frame[0] === 'EVENT' && typeof frame[1] === 'string' && frame[2] && typeof frame[2] === 'object') {
        subscriptions.get(frame[1])?.(frame[2] as Event);
      } else if (frame[0] === 'OK' && typeof frame[1] === 'string') {
        const waiter = pendingOk.get(frame[1]);
        if (!waiter) return;
        pendingOk.delete(frame[1]);
        if (frame[2] === true) {
          waiter.resolve();
        } else {
          waiter.reject(new Error(typeof frame[3] === 'string' && frame[3] ? frame[3] : 'Relay rejected event'));
        }
      }
    });

    ws.addEventListener('error', () => {
      if (!opened && !destroyed) {
        destroyed = true;
        clearTimeout(connectTimer);
        signal.removeEventListener('abort', onAbort);
        onClosed?.();
        reject(new Error('Signer relay connection failed'));
      }
    });

    ws.addEventListener('close', () => {
      clearTimeout(connectTimer);
      signal.removeEventListener('abort', onAbort);
      const error = new Error('Signer relay connection closed');
      failPending(error);
      onClosed?.();
      if (!opened && !destroyed) {
        destroyed = true;
        reject(error);
      }
    });
  });
}

// Bind each publication to a socket on which the response subscription has
// already been sent. A fast signer can reply before another socket connects.
function createBrowserTransport(signal: AbortSignal): RemoteSignerTransport & { destroy(): void } {
  const relayPool = new Map<string, Promise<RelayChannel>>();
  const activeChannels = new Set<RelayChannel>();
  let subscribedChannels = new Map<string, Promise<RelayChannel>>();

  const ensureChannel = (url: string): Promise<RelayChannel> => {
    let existing = relayPool.get(url);
    if (!existing) {
      let channelRef: RelayChannel | undefined;
      const created = openRelayChannel(url, signal, () => {
        if (relayPool.get(url) === created) relayPool.delete(url);
        if (channelRef) activeChannels.delete(channelRef);
      }).then(channel => {
        channelRef = channel;
        activeChannels.add(channel);
        return channel;
      });
      void created.catch(() => {
        if (relayPool.get(url) === created) relayPool.delete(url);
      });
      relayPool.set(url, created);
      existing = created;
    }
    return existing;
  };

  return {
    subscribe(relays, filters, receive) {
      const subscriptions = new Set<{ close(): void }>();
      let closed = false;
      subscribedChannels = new Map(relays.map(url => {
        const channel = ensureChannel(url).then(relay => {
          if (closed || signal.aborted) throw new Error('Signer connection closed');
          subscriptions.add(relay.subscribe(filters, receive));
          return relay;
        });
        // A cancelled connection can finish before the first publication.
        void channel.catch(() => {});
        return [url, channel];
      }));
      return { close() { closed = true; for (const sub of subscriptions) sub.close(); } };
    },
    async publish(relays, event) {
      await Promise.any(relays.map(async url => {
        const relay = await subscribedChannels.get(url);
        if (!relay || signal.aborted) throw new Error('Signer connection closed');
        await relay.publish(event);
      }));
    },
    destroy() {
      for (const channel of activeChannels) channel.destroy();
      activeChannels.clear();
      relayPool.clear();
      subscribedChannels.clear();
    },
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
      connection, clientSecretKey: key, resume, switchRelays: !resume, signal, timeoutMs: 90_000,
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
