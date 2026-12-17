import { readEbmlHeader } from './ebml.js';
import { Fmp4HlsIndex } from './fmp4Hls.js';

export interface LiveJoinPoint {
  initBytes: number;
  mediaOffset: number;
}

/** Media timestamps in milliseconds and byte offsets in this rendition's growing file. */
export interface LiveDvrIndex {
  initBytes: number;
  edgeMs: number;
  points: [number, number][];
}

type Sample = (initBytes: number, timeMs: number, endMs: number, syncOffset?: number) => void;

function findLastItem<T>(items: readonly T[], predicate: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    if (predicate(items[i])) return items[i];
  }
  return undefined;
}

function uint(data: Uint8Array): number {
  let value = 0;
  for (const byte of data) value = value * 256 + byte;
  if (!Number.isSafeInteger(value)) throw new Error('Invalid EBML integer');
  return value;
}

function children(data: Uint8Array, each: (id: number, payload: Uint8Array) => void) {
  for (let at = 0; at < data.length;) {
    const h = readEbmlHeader(data, at);
    if (!h || h.size === null || h.payload + h.size > data.length) throw new Error('Invalid WebM metadata');
    at = h.payload + h.size;
    each(h.id, data.subarray(h.payload, at));
  }
}

/** Inspect block headers only. Encoded pixels/audio can contain any EBML signature. */
class WebmIndex {
  private offset = 0;
  private carry: Uint8Array = new Uint8Array(0);
  private left = 0;
  private element = 0;
  private readonly empty = new Uint8Array(0);
  private readonly small = new Uint8Array(11);
  private payload: Uint8Array = this.empty;
  private captureLen = 0;
  private copied = 0;
  private initBytes = 0;
  private scaleNs = 1_000_000;
  private videoTrack = 0;
  private audioTrack = 0;
  private clusterOffset = 0;
  private clusterTime?: number;
  private indexedCluster = false;
  private group?: { end: number; referenced: boolean; timeMs?: number };
  private disabled = false;

  constructor(private sample: Sample) {}

  observe(chunk: Uint8Array) {
    if (this.disabled || !chunk.length) return;
    let data = chunk;
    const base = this.offset - this.carry.length;
    this.offset += chunk.length;
    if (this.carry.length) {
      data = new Uint8Array(this.carry.length + chunk.length);
      data.set(this.carry);
      data.set(chunk, this.carry.length);
      this.carry = new Uint8Array(0);
    }
    try {
      let at = 0;
      while (at < data.length) {
        if (this.left) {
          const bytes = Math.min(this.left, data.length - at);
          const copy = Math.min(bytes, this.captureLen - this.copied);
          if (copy) this.payload.set(data.subarray(at, at + copy), this.copied);
          this.copied += copy;
          this.left -= bytes;
          at += bytes;
          if (!this.left) this.finishElement();
        } else {
          const h = readEbmlHeader(data, at);
          if (!h) { this.carry = data.slice(at); return; }
          const start = base + at;
          at = h.payload;
          this.element = h.id;
          if (h.id === 0x1f43b675) {
            this.initBytes ||= start;
            this.clusterOffset = start;
            this.clusterTime = undefined;
            this.indexedCluster = false;
          } else if (h.id === 0xa0 && h.size !== null) { // BlockGroup
            this.group = { end: base + at + h.size, referenced: false };
          } else if (h.id !== 0x18538067) { // Segment and Cluster may have unknown sizes.
            if (h.size === null) throw new Error('Unknown EBML leaf size');
            this.left = h.size;
            let capture = 0;
            if (h.id === 0x1549a966 || h.id === 0x1654ae6b) { // Info / Tracks
              if (h.size > 1024 * 1024) throw new Error('Oversized WebM metadata');
              capture = h.size;
            } else if (h.id === 0xe7 || h.id === 0xa3 || h.id === 0xa1) {
              capture = Math.min(h.size, 11); // Timestamp, or track vint + relative time + flags.
            } else if (h.id === 0xfb && this.group) this.group.referenced = true;
            this.captureLen = capture;
            this.payload = capture === 0 ? this.empty : capture <= this.small.length ? this.small : new Uint8Array(capture);
            this.copied = 0;
            if (!this.left) this.finishElement();
          }
        }
        if (this.group && base + at >= this.group.end) {
          if (this.group.timeMs !== undefined) this.block(this.group.timeMs, !this.group.referenced);
          this.group = undefined;
        }
      }
    } catch {
      // Unsupported containers can still be read sequentially.
      this.disabled = true;
    }
  }

  private finishElement() {
    const data = this.captureLen === this.payload.length ? this.payload : this.payload.subarray(0, this.captureLen);
    switch (this.element) {
      case 0x1549a966: // Segment Info
        children(data, (id, value) => { if (id === 0x2ad7b1) this.scaleNs = uint(value); });
        break;
      case 0x1654ae6b: // Tracks
        children(data, (id, entry) => {
          if (id !== 0xae) return;
          let number = 0, type = 0;
          children(entry, (key, value) => {
            if (key === 0xd7) number = uint(value);
            if (key === 0x83) type = uint(value);
          });
          if (type === 1 && !this.videoTrack) this.videoTrack = number;
          else if (type === 2 && !this.audioTrack) this.audioTrack = number;
        });
        break;
      case 0xe7: // Cluster Timestamp
        this.clusterTime = uint(data);
        break;
      case 0xa1: // Block
      case 0xa3: { // SimpleBlock
        const targetTrack = this.videoTrack || this.audioTrack;
        if (!targetTrack || this.clusterTime === undefined || !data[0]) return;
        const width = Math.clz32(data[0]) - 23;
        if (data.length < width + 3) return;
        let track = data[0] & (0xff >> width);
        for (let i = 1; i < width; i++) track = track * 256 + data[i];
        if (track !== targetTrack) return;
        const relative = (((data[width] << 8) | data[width + 1]) << 16) >> 16;
        const ms = (this.clusterTime + relative) * this.scaleNs / 1_000_000;
        if (this.element === 0xa3) this.block(ms, !!(data[width + 2] & 0x80));
        else if (this.group) this.group.timeMs = ms;
      }
    }
  }

  private block(ms: number, key: boolean) {
    // A demuxer drops dependent video blocks until the first keyframe in the cluster.
    const usable = key && !this.indexedCluster;
    this.sample(this.initBytes, ms, ms, usable ? this.clusterOffset : undefined);
    if (usable) this.indexedCluster = true;
  }
}

const RECENT_POINTS = 16;
const HISTORY_POINTS = 256 - RECENT_POINTS;

/** A bounded, progressively coarser history plus the latest keyframes for live joins. */
export class LiveVideoIndex {
  private readonly parser: WebmIndex | Fmp4HlsIndex;
  readonly hls?: Fmp4HlsIndex;
  private initBytes = 0;
  private edgeMs = 0;
  private spacing = 2000;
  private history: [number, number][] = [];
  private recent: [number, number][] = [];

  constructor(mimeType: string, collectPlaylist = false, minSegmentSeconds = 6) {
    if (mimeType.startsWith('video/mp4')) {
      const reader = new Fmp4HlsIndex(this.sample, collectPlaylist, minSegmentSeconds);
      if (collectPlaylist) this.hls = reader;
      this.parser = reader;
    } else {
      this.parser = new WebmIndex(this.sample);
    }
  }

  observe(chunk: Uint8Array): void { this.parser.observe(chunk); }

  private sample: Sample = (init, time, end, syncOffset) => {
    if (!init || !Number.isFinite(time) || !Number.isFinite(end)) return;
    this.initBytes = init;
    this.edgeMs = Math.max(this.edgeMs, Math.round(end));
    if (syncOffset === undefined) return;
    const ms = Math.max(0, Math.round(time));
    const previous = this.recent[this.recent.length - 1];
    if (previous && (ms <= previous[0] || syncOffset <= previous[1])) return;
    this.recent.push([ms, syncOffset]);
    if (this.recent.length <= RECENT_POINTS) return;
    const oldest = this.recent.shift()!;
    if (this.history.length && oldest[0] - this.history[this.history.length - 1][0] < this.spacing) return;
    this.history.push(oldest);
    if (this.history.length > HISTORY_POINTS) {
      this.spacing *= 2;
      this.history = this.history.filter((_, i) => i % 2 === 0);
    }
  };

  archiveHeader(): { offset: number; bytes: Uint8Array } | undefined {
    return this.parser instanceof Fmp4HlsIndex ? this.parser.archiveHeader() : undefined;
  }

  get dvr(): LiveDvrIndex | undefined {
    if (!this.recent.length) return;
    return { initBytes: this.initBytes, edgeMs: this.edgeMs, points: [...this.history, ...this.recent] };
  }

  get joinPoint(): LiveJoinPoint | null {
    // Include a few seconds of both tracks, matching the normal live player's buffer.
    const point = findLastItem(this.recent, ([ms]) => ms <= this.edgeMs - 3000) ?? this.recent[0];
    return point && point[1] > this.initBytes ? { initBytes: this.initBytes, mediaOffset: point[1] } : null;
  }
}
