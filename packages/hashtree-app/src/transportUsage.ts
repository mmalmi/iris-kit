import { writable, type Readable } from 'svelte/store';
import type { WorkerBlossomBandwidthStats } from '@hashtree/core';
import {
  DEFAULT_RELAY_BANDWIDTH,
  DEFAULT_SOURCE_REFRESH_INTERVAL_MS,
  TRANSPORT_KINDS,
  TransportUsageLedger as BaseTransportUsageLedger,
  classifyPeerTransport,
  createEmptyTransportUsageMap,
  getDefaultTransportUsageStorage,
  getTransportUsageTotals,
  type PeerUsageSample,
  type RelayBandwidthServerUsage,
  type RelayBandwidthState,
  type TransportKind,
  type TransportUsageLedgerOptions,
  type TransportUsageMap,
  type TransportUsageSourceEntry,
  type TransportUsageState,
  type TransportUsageStorageLike,
  type TransportUsageTotals,
} from '@hashtree/worker/transport-usage';

export {
  DEFAULT_RELAY_BANDWIDTH,
  DEFAULT_SOURCE_REFRESH_INTERVAL_MS,
  TRANSPORT_KINDS,
  createEmptyTransportUsageMap,
  getTransportUsageTotals,
  type PeerUsageSample,
  type RelayBandwidthServerUsage,
  type RelayBandwidthState,
  type TransportKind,
  type TransportUsageLedgerOptions,
  type TransportUsageMap,
  type TransportUsageSourceEntry,
  type TransportUsageState,
  type TransportUsageStorageLike,
  type TransportUsageTotals,
};

export const DEFAULT_TRANSPORT_USAGE_STORAGE_KEY = 'iris-files:transport-usage:v1';

export class TransportUsageLedger extends BaseTransportUsageLedger {
  constructor(
    storage: TransportUsageStorageLike | null = getDefaultTransportUsageStorage(),
    optionsOrKey: string | TransportUsageLedgerOptions = DEFAULT_TRANSPORT_USAGE_STORAGE_KEY,
  ) {
    const resolved: TransportUsageLedgerOptions = typeof optionsOrKey === 'string'
      ? { storageKey: optionsOrKey }
      : { ...optionsOrKey, storageKey: optionsOrKey.storageKey ?? DEFAULT_TRANSPORT_USAGE_STORAGE_KEY };
    super(storage, resolved);
  }
}

export interface TransportUsageStore extends Readable<TransportUsageState> {
  getState(): TransportUsageState;
  clearLifetime(): void;
  syncBlossomBandwidth(stats: WorkerBlossomBandwidthStats): void;
  syncRelayBandwidth(stats: RelayBandwidthState): void;
  syncPeers(peers: readonly PeerUsageSample[], updatedAt?: number): void;
}

export interface CreateTransportUsageStoreOptions extends TransportUsageLedgerOptions {
  storage?: TransportUsageStorageLike | null;
}

interface SyncedPeerSample {
  transport: TransportKind;
  bytesSent: number;
  bytesReceived: number;
  syncedAt: number;
}

const MAX_CACHED_SYNCED_PEERS = 1024;

function normalizeBytes(value: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function transportUsageMapsEqual(a: TransportUsageMap, b: TransportUsageMap): boolean {
  for (const transport of TRANSPORT_KINDS) {
    const left = a[transport];
    const right = b[transport];
    if (
      left.bytesSent !== right.bytesSent
      || left.bytesReceived !== right.bytesReceived
      || left.updatedAt !== right.updatedAt
    ) {
      return false;
    }
  }
  return true;
}

export function transportUsageStatesEqual(a: TransportUsageState, b: TransportUsageState): boolean {
  return transportUsageMapsEqual(a.session, b.session)
    && transportUsageMapsEqual(a.lifetime, b.lifetime);
}

function isStorageLike(value: unknown): value is TransportUsageStorageLike {
  return value !== null
    && typeof value === 'object'
    && typeof (value as TransportUsageStorageLike).getItem === 'function';
}

export function createTransportUsageStore(
  options?: CreateTransportUsageStoreOptions | TransportUsageStorageLike | null,
): TransportUsageStore {
  let storage: TransportUsageStorageLike | null;
  let ledgerOptions: TransportUsageLedgerOptions;
  if (isStorageLike(options)) {
    storage = options;
    ledgerOptions = {};
  } else if (options === null) {
    storage = null;
    ledgerOptions = {};
  } else {
    storage = options?.storage !== undefined ? options.storage : getDefaultTransportUsageStorage();
    ledgerOptions = {
      storageKey: options?.storageKey,
      sourceRefreshIntervalMs: options?.sourceRefreshIntervalMs,
      skipZeroInitialSample: options?.skipZeroInitialSample,
    };
  }

  const refreshIntervalMs = ledgerOptions.sourceRefreshIntervalMs ?? DEFAULT_SOURCE_REFRESH_INTERVAL_MS;
  const ledger = new TransportUsageLedger(storage, ledgerOptions);
  let publishedState = ledger.snapshot();
  const { subscribe, set } = writable<TransportUsageState>(publishedState);
  const lastSyncedPeers = new Map<string, SyncedPeerSample>();

  let published = ledger.revision;
  function publish(): void {
    if (ledger.revision === published) return;
    published = ledger.revision;
    const nextState = ledger.snapshot();
    if (transportUsageStatesEqual(publishedState, nextState)) return;
    publishedState = nextState;
    set(nextState);
  }

  return {
    subscribe,
    getState(): TransportUsageState {
      return ledger.snapshot();
    },
    clearLifetime(): void {
      lastSyncedPeers.clear();
      ledger.clearLifetime();
      publish();
    },
    syncBlossomBandwidth(stats: WorkerBlossomBandwidthStats): void {
      if (ledger.recordSources([{
        sourceKey: 'blossom:total',
        transport: 'blossom',
        bytesSent: normalizeBytes(stats.totalBytesSent),
        bytesReceived: normalizeBytes(stats.totalBytesReceived),
      }], stats.updatedAt || Date.now())) {
        publish();
      }
    },
    syncRelayBandwidth(stats: RelayBandwidthState): void {
      const updatedAt = stats.updatedAt || Date.now();
      const entries = stats.relays.length > 0
        ? stats.relays.map((relay) => ({
            sourceKey: `relay:${relay.url}`,
            transport: 'relay' as const,
            bytesSent: normalizeBytes(relay.bytesSent),
            bytesReceived: normalizeBytes(relay.bytesReceived),
          }))
        : [{
            sourceKey: 'relay:aggregate',
            transport: 'relay' as const,
            bytesSent: normalizeBytes(stats.totalBytesSent),
            bytesReceived: normalizeBytes(stats.totalBytesReceived),
          }];
      if (ledger.recordSources(entries, updatedAt)) {
        publish();
      }
    },
    syncPeers(peers: readonly PeerUsageSample[], updatedAt = Date.now()): void {
      if (peers.length === 0) return;

      let entries: TransportUsageSourceEntry[] | null = null;
      for (let i = 0; i < peers.length; i++) {
        const peer = peers[i];
        const transport = classifyPeerTransport(peer.transport);
        const bytesSent = normalizeBytes(peer.bytesSent);
        const bytesReceived = normalizeBytes(peer.bytesReceived);
        const prev = lastSyncedPeers.get(peer.id);
        if (
          prev
          && prev.transport === transport
          && prev.bytesSent === bytesSent
          && prev.bytesReceived === bytesReceived
          && updatedAt - prev.syncedAt < refreshIntervalMs
        ) {
          continue;
        }
        if (!entries) entries = [];
        entries.push({
          sourceKey: `peer:${peer.id}`,
          transport,
          bytesSent,
          bytesReceived,
        });
        lastSyncedPeers.set(peer.id, {
          transport,
          bytesSent,
          bytesReceived,
          syncedAt: updatedAt,
        });
      }
      if (!entries) return;

      while (lastSyncedPeers.size > MAX_CACHED_SYNCED_PEERS) {
        const oldestKey = lastSyncedPeers.keys().next().value;
        if (oldestKey === undefined) break;
        lastSyncedPeers.delete(oldestKey);
      }

      if (ledger.recordSources(entries, updatedAt)) {
        publish();
      }
    },
  };
}
