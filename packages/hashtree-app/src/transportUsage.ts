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
  syncPeers(peers: readonly PeerUsageSample[]): void;
}

export interface CreateTransportUsageStoreOptions extends TransportUsageLedgerOptions {
  storage?: TransportUsageStorageLike | null;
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

  const ledger = new TransportUsageLedger(storage, ledgerOptions);
  const { subscribe, set } = writable<TransportUsageState>(ledger.snapshot());

  let published = ledger.revision;
  function publish(): void {
    if (ledger.revision === published) return;
    published = ledger.revision;
    set(ledger.snapshot());
  }

  return {
    subscribe,
    getState(): TransportUsageState {
      return ledger.snapshot();
    },
    clearLifetime(): void {
      ledger.clearLifetime();
      publish();
    },
    syncBlossomBandwidth(stats: WorkerBlossomBandwidthStats): void {
      if (ledger.recordSources([{
        sourceKey: 'blossom:total',
        transport: 'blossom',
        bytesSent: stats.totalBytesSent,
        bytesReceived: stats.totalBytesReceived,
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
            bytesSent: relay.bytesSent,
            bytesReceived: relay.bytesReceived,
          }))
        : [{
            sourceKey: 'relay:aggregate',
            transport: 'relay' as const,
            bytesSent: stats.totalBytesSent,
            bytesReceived: stats.totalBytesReceived,
          }];
      if (ledger.recordSources(entries, updatedAt)) {
        publish();
      }
    },
    syncPeers(peers: readonly PeerUsageSample[]): void {
      if (peers.length === 0) return;
      if (ledger.recordSources(peers.map((peer) => ({
        sourceKey: `peer:${peer.id}`,
        transport: classifyPeerTransport(peer.transport),
        bytesSent: peer.bytesSent,
        bytesReceived: peer.bytesReceived,
      })), Date.now())) {
        publish();
      }
    },
  };
}
