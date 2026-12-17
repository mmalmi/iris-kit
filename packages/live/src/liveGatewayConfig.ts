/** Read-only upstreams for public NIP-53 HLS previews, shared by publishers and iris-live-hls. */
export const liveGatewayRelays = ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://temp.iris.to'] as const;
export const liveGatewayStorage = ['https://cdn.iris.to', 'https://upload.iris.to'] as const;

/** 6-second HLS segments keep Worker requests low (~1,300/viewer-hr) while staying responsive. */
export const LIVE_HLS_SEGMENT_SECONDS = 6;
/** 360p low-bitrate preview keeps bandwidth ~5-7x lower than HD source streams. */
export const LIVE_HLS_TARGET_BITRATE = 400_000;
export const LIVE_HLS_AUDIO_BITRATE = 48_000;
export const LIVE_HLS_OVERLAY_TEXT = 'HD on video.iris.to';

export interface LiveGatewayUrls {
  streaming: string;
  recording: string;
  media: string;
}

export function canPublishLiveGateway(
  relays: readonly string[],
  servers: readonly { url: string; write: boolean }[],
): boolean {
  const normalize = (value: string) => value.replace(/\/+$/, '');
  return relays.some(url => (liveGatewayRelays as readonly string[]).includes(normalize(url))) &&
    servers.some(server => server.write && (liveGatewayStorage as readonly string[]).includes(normalize(server.url)));
}

export function resolveLiveGatewayOrigin(
  relays: readonly string[],
  servers: readonly { url: string; write: boolean }[],
  defaultOrigin: string,
  options?: { allowTestOrigin?: boolean },
): string | undefined {
  let origin = canPublishLiveGateway(relays, servers) ? defaultOrigin.replace(/\/+$/, '') : undefined;
  if (options?.allowTestOrigin) {
    const scope = (typeof window !== 'undefined' ? window : globalThis) as typeof globalThis & {
      __testLiveGatewayOrigin?: string;
    };
    const testOrigin = scope.__testLiveGatewayOrigin;
    if (testOrigin && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]+)?$/.test(testOrigin)) {
      origin = testOrigin;
    }
  }
  return origin;
}

export function liveGatewayUrls(gatewayOrigin: string, pubkey: string, id: string): LiveGatewayUrls {
  const base = `${gatewayOrigin.replace(/\/+$/, '')}/live/${pubkey}/${id}`;
  return {
    streaming: `${base}/index.m3u8`,
    recording: `${base}/recording.m3u8`,
    media: `${base}/media.mp4`,
  };
}
