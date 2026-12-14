export type RelayStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface RelayInfo {
  url: string;
  status: RelayStatus;
}

export interface RelayConnectionStat {
  url: string;
  connected: boolean;
}

export interface RelayStatusSnapshot {
  connectedRelays: number;
  relayStatuses: Map<string, RelayStatus>;
  discoveredRelays: RelayInfo[];
  transportRelays: RelayInfo[];
}

export function normalizeRelayUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

function isLocalTransportRelay(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]';
  } catch {
    return false;
  }
}

export function relayStatusMapsEqual(a: Map<string, RelayStatus>, b: Map<string, RelayStatus>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a.entries()) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

export function relayInfoListsEqual(a: RelayInfo[], b: RelayInfo[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((relay, index) =>
    relay.url === b[index]?.url && relay.status === b[index]?.status
  );
}

function sortRelayInfos(relays: RelayInfo[]): RelayInfo[] {
  return [...relays].sort((left, right) => {
    if (left.status !== right.status) {
      return left.status === 'connected' ? -1 : 1;
    }
    return left.url.localeCompare(right.url);
  });
}

export type ConnectivityStatus = 'connected' | 'connecting' | 'disconnected';

export interface ConnectivityStateInput {
  connectedRelays: number;
  configuredRelays: number;
  connectedPeers?: number;
  followsPeers?: number;
  p2pEnabled?: boolean;
  online?: boolean;
}

export interface ConnectivityStateSummary {
  status: ConnectivityStatus;
  label: string;
  totalConnections: number;
  connectedRelays: number;
  configuredRelays: number;
  connectedPeers: number;
  followsPeers: number;
}

function normalizeCount(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function summarizeConnectivityState(input: ConnectivityStateInput): ConnectivityStateSummary {
  const connectedRelays = normalizeCount(input.connectedRelays);
  const configuredRelays = normalizeCount(input.configuredRelays);
  const connectedPeers = normalizeCount(input.connectedPeers);
  const followsPeers = Math.min(connectedPeers, normalizeCount(input.followsPeers));
  const totalConnections = connectedRelays + connectedPeers;

  if (input.online === false) {
    return {
      status: 'disconnected',
      label: 'Offline',
      totalConnections,
      connectedRelays,
      configuredRelays,
      connectedPeers,
      followsPeers,
    };
  }

  if (connectedPeers > 0) {
    const otherPeers = connectedPeers - followsPeers;
    const peerLabel = followsPeers > 0
      ? otherPeers > 0
        ? `${pluralize(followsPeers, 'follow')}, ${otherPeers} other`
        : pluralize(followsPeers, 'follow')
      : pluralize(connectedPeers, 'peer');
    const label = connectedRelays > 0
      ? `${peerLabel}, ${pluralize(connectedRelays, 'relay')}`
      : configuredRelays === 0
        ? `${peerLabel} (P2P)`
        : `${peerLabel}, 0 relays`;

    return {
      status: 'connected',
      label,
      totalConnections,
      connectedRelays,
      configuredRelays,
      connectedPeers,
      followsPeers,
    };
  }

  if (connectedRelays > 0) {
    return {
      status: 'connected',
      label: `${pluralize(connectedRelays, 'relay')}, no peers`,
      totalConnections,
      connectedRelays,
      configuredRelays,
      connectedPeers,
      followsPeers,
    };
  }

  if (configuredRelays > 0) {
    return {
      status: 'connecting',
      label: `Connecting to ${pluralize(configuredRelays, 'relay')}`,
      totalConnections,
      connectedRelays,
      configuredRelays,
      connectedPeers,
      followsPeers,
    };
  }

  if (input.p2pEnabled) {
    return {
      status: 'connecting',
      label: 'Connecting to peers',
      totalConnections,
      connectedRelays,
      configuredRelays,
      connectedPeers,
      followsPeers,
    };
  }

  return {
    status: 'disconnected',
    label: 'No relays configured',
    totalConnections,
    connectedRelays,
    configuredRelays,
    connectedPeers,
    followsPeers,
  };
}

export function buildRelayStatusSnapshot(
  configuredRelays: string[],
  stats: RelayConnectionStat[],
): RelayStatusSnapshot {
  const configuredNormalized = new Set<string>();
  const relayStatuses = new Map<string, RelayStatus>();
  const discoveredRelays: RelayInfo[] = [];
  const transportRelays: RelayInfo[] = [];
  const seenTransport = new Set<string>();
  let connectedRelays = 0;

  for (const url of configuredRelays) {
    const normalizedUrl = normalizeRelayUrl(url);
    if (!normalizedUrl) continue;
    configuredNormalized.add(normalizedUrl);
    relayStatuses.set(normalizedUrl, 'disconnected');
  }

  for (const relay of stats) {
    const normalizedUrl = normalizeRelayUrl(relay.url);
    if (!normalizedUrl || seenTransport.has(normalizedUrl)) continue;
    seenTransport.add(normalizedUrl);

    const status: RelayStatus = relay.connected ? 'connected' : 'disconnected';
    transportRelays.push({ url: normalizedUrl, status });

    if (configuredNormalized.has(normalizedUrl)) {
      relayStatuses.set(normalizedUrl, status);
    } else if (!isLocalTransportRelay(normalizedUrl)) {
      discoveredRelays.push({ url: normalizedUrl, status });
    }

    if (relay.connected) {
      connectedRelays++;
    }
  }

  return {
    connectedRelays,
    relayStatuses,
    discoveredRelays: sortRelayInfos(discoveredRelays),
    transportRelays: sortRelayInfos(transportRelays),
  };
}
