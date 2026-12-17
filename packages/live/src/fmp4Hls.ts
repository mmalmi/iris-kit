// ISO-BMFF full boxes use big-endian fields. Keep initialization/fragment headers,
// byte offsets and media times; the growing video stays in its original Hashtree file.
interface Box { type: string; start: number; end: number }
const uint = (data: Uint8Array, at: number) =>
  ((data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3]) >>> 0;
const fourcc = (data: Uint8Array, at: number) =>
  String.fromCharCode(data[at], data[at + 1], data[at + 2], data[at + 3]);
const uint64 = (data: Uint8Array, at: number) => uint(data, at) * 0x100000000 + uint(data, at + 4);

function boxes(data: Uint8Array, start = 0, end = data.length): Box[] {
  const found: Box[] = [];
  for (let at = start; at < end;) {
    const type = fourcc(data, at + 4);
    const normal = uint(data, at);
    const header = normal === 1 ? 16 : 8;
    const size = normal === 1 ? uint64(data, at + 8) : normal || end - at;
    if (size < header || size > end - at) throw new Error('Invalid MP4 box');
    found.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return found;
}

function child(data: Uint8Array, parent: Box, name: string): Box {
  const box = boxes(data, parent.start, parent.end).find(entry => entry.type === name);
  if (!box) throw new Error('Missing MP4 ' + name);
  return box;
}

interface Fragment { start: number; time: number; endTime: number; presentation: number; endPresentation: number; sync: boolean }
interface Segment { start: number; end: number; duration: number }
interface DurationField { offset: number; wide: boolean }
interface TrackTiming {
  scale: number;
  media: DurationField;
  track: DurationField;
  defaultDuration: number;
  defaultFlags: number;
  end: number;
}

function durationField(data: Uint8Array, box: Box, track = false): DurationField {
  const version = data[box.start];
  if (version > 1) throw new Error('Unsupported MP4 duration version');
  const wide = version === 1;
  const offset = box.start + (wide ? 24 : 16) + (track ? 4 : 0);
  if (offset + (wide ? 8 : 4) > box.end) throw new Error('Invalid MP4 duration field');
  return { offset, wide };
}

function writeDuration(view: DataView, field: DurationField, ticks: number) {
  if (!Number.isSafeInteger(ticks) || ticks < 0) return;
  if (field.wide) view.setBigUint64(field.offset, BigInt(ticks));
  else if (ticks < 0xffffffff) view.setUint32(field.offset, ticks);
}

export class Fmp4HlsIndex {
  private header = new Uint8Array(16);
  private headerBytes = 0;
  private remaining = 0;
  private type = '';
  private at = 0;
  private boxStart = 0;
  private payload?: Uint8Array;
  private invalid = false;
  private compatible?: boolean;
  private videoTrack = 0;
  private tracks = new Map<number, TrackTiming>();
  private pendingEnds: [TrackTiming, number][] = [];
  private movie?: { data: Uint8Array; offset: number; duration: DurationField; scale: number; extended?: DurationField };
  private initBytes = 0;
  private pending?: Fragment;
  private current?: Fragment;
  private mediaEnd = 0;
  private segments: Segment[] = [];
  private targetDuration: number;

  constructor(
    private readonly onFragment?: (initBytes: number, timeMs: number, endMs: number, syncOffset?: number) => void,
    private readonly collectPlaylist = false,
    private readonly minSegmentSeconds = 6,
  ) {
    this.targetDuration = Math.max(2, Math.ceil(minSegmentSeconds));
  }

  get unsupported(): boolean {
    return this.invalid || this.compatible === false;
  }

  observe(data: Uint8Array): void {
    if (this.invalid) return;
    try {
      let i = 0;
      while (i < data.length) {
        if (!this.remaining) {
          if (!this.headerBytes) this.boxStart = this.at;
          const needed = this.headerBytes >= 8 && uint(this.header, 0) === 1 ? 16 : 8;
          const n = Math.min(needed - this.headerBytes, data.length - i);
          this.header.set(data.subarray(i, i + n), this.headerBytes);
          this.headerBytes += n; this.at += n; i += n;
          if (this.headerBytes < needed) continue;
          const normal = uint(this.header, 0);
          if (normal === 1 && needed === 8) continue;
          const size = normal === 1 ? uint64(this.header, 8) : normal;
          if (!Number.isSafeInteger(size) || size < needed) throw new Error('Unbounded MP4 box');
          this.remaining = size - needed;
          this.type = fourcc(this.header, 4);
          this.headerBytes = 0;
          if (this.type === 'moov' || this.type === 'moof') {
            if (this.remaining > 4 * 1024 * 1024) throw new Error('Oversized MP4 header');
            this.payload = new Uint8Array(this.remaining);
          }
          if (!this.remaining) this.finishBox();
          continue;
        }
        const n = Math.min(this.remaining, data.length - i);
        if (this.payload) this.payload.set(data.subarray(i, i + n), this.payload.length - this.remaining);
        this.remaining -= n; i += n; this.at += n;
        if (!this.remaining) this.finishBox();
      }
    } catch {
      this.invalid = true;
      this.payload = undefined;
    }
  }

  private initialization(data: Uint8Array) {
    const contents = boxes(data);
    let avc = false;
    let hasAudio = false;
    let aac = false;
    for (const trak of contents.filter(box => box.type === 'trak')) {
      const mdia = child(data, trak, 'mdia');
      const handler = fourcc(data, child(data, mdia, 'hdlr').start + 8);
      const stbl = child(data, child(data, mdia, 'minf'), 'stbl');
      const codec = fourcc(data, child(data, stbl, 'stsd').start + 12);
      if (handler === 'soun') {
        hasAudio = true;
        if (codec === 'mp4a') aac = true;
      }
      const tkhd = child(data, trak, 'tkhd');
      const media = durationField(data, child(data, mdia, 'mdhd'));
      const id = uint(data, tkhd.start + (data[tkhd.start] ? 20 : 12));
      const scale = uint(data, media.offset - 4);
      if (!id || !scale) throw new Error('Invalid MP4 track timescale or id');
      this.tracks.set(id, { scale, media, track: durationField(data, tkhd, true), defaultDuration: 0, defaultFlags: 0, end: 0 });
      if (handler === 'vide' && !this.videoTrack) {
        avc = codec === 'avc1' || codec === 'avc3';
        this.videoTrack = id;
      }
    }
    this.compatible = avc && (!hasAudio || aac);
    if (!this.videoTrack) throw new Error('Missing MP4 video track');
    const mvex = contents.find(box => box.type === 'mvex');
    if (!mvex) throw new Error('Not fragmented MP4');
    const mvhd = contents.find(box => box.type === 'mvhd');
    if (!mvhd) throw new Error('Missing MP4 movie header');
    const duration = durationField(data, mvhd);
    this.movie = { data, offset: this.at - data.length, duration, scale: uint(data, duration.offset - 4) };
    for (const box of boxes(data, mvex.start, mvex.end)) {
      if (box.type === 'mehd') {
        const wide = data[box.start] === 1;
        if (data[box.start] <= 1 && box.start + (wide ? 12 : 8) <= box.end)
          this.movie.extended = { offset: box.start + 4, wide };
      }
      if (box.type !== 'trex') continue;
      const track = this.tracks.get(uint(data, box.start + 4));
      if (track) {
        track.defaultDuration = uint(data, box.start + 12);
        track.defaultFlags = uint(data, box.start + 20);
      }
    }
  }

  private fragment(data: Uint8Array): Fragment | undefined {
    let video: Fragment | undefined;
    this.pendingEnds = [];
    for (const traf of boxes(data).filter(box => box.type === 'traf')) {
      const head = child(data, traf, 'tfhd').start;
      const id = uint(data, head + 4);
      const track = this.tracks.get(id);
      if (!track) continue;
      const flags = uint(data, head) & 0xffffff;
      let pos = head + 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
      const duration = flags & 8 ? uint(data, pos) : track.defaultDuration;
      pos += (flags & 8 ? 4 : 0) + (flags & 16 ? 4 : 0);
      const sampleFlags = flags & 32 ? uint(data, pos) : track.defaultFlags;
      const tfdt = child(data, traf, 'tfdt').start;
      const time = data[tfdt] ? uint64(data, tfdt + 4) : uint(data, tfdt + 4);
      let ticks = 0, first: number | undefined, firstComposition = 0, endPresentation = 0;
      for (const run of boxes(data, traf.start, traf.end).filter(box => box.type === 'trun')) {
        const options = uint(data, run.start) & 0xffffff;
        const count = uint(data, run.start + 4);
        if (count > 100_000) throw new Error('Invalid MP4 sample count');
        let p = run.start + 8 + (options & 1 ? 4 : 0);
        const firstFlags = options & 4 ? uint(data, p) : undefined;
        if (options & 4) p += 4;
        for (let i = 0; i < count; i++) {
          const sampleDuration = options & 0x100 ? uint(data, p) : duration;
          p += (options & 0x100 ? 4 : 0) + (options & 0x200 ? 4 : 0);
          const itemFlags = options & 0x400 ? uint(data, p) : sampleFlags;
          if (options & 0x400) p += 4;
          let composition = 0;
          if (options & 0x800) {
            composition = uint(data, p);
            if (data[run.start] === 1) composition |= 0; // Version 1 allows signed offsets.
            p += 4;
          }
          if (first === undefined) {
            first = firstFlags ?? itemFlags;
            firstComposition = composition;
          }
          ticks += sampleDuration;
          endPresentation = Math.max(endPresentation, ticks + composition);
        }
        if (p > run.end) throw new Error('Invalid MP4 sample table');
      }
      if (first === undefined) continue;
      this.pendingEnds.push([track, time + endPresentation]);
      if (id === this.videoTrack) video = {
        start: this.boxStart, time: time / track.scale, endTime: (time + ticks) / track.scale,
        presentation: (time + firstComposition) / track.scale, endPresentation: (time + endPresentation) / track.scale,
        sync: !(first & 0x10000) && ((first >>> 24) & 3) !== 1,
      };
    }
    return video;
  }

  private finishBox() {
    if (this.type === 'moov') this.initialization(this.payload!);
    if (this.type === 'moof') {
      if (!this.initBytes) this.initBytes = this.boxStart;
      this.pending = this.fragment(this.payload!);
    }
    if (this.type === 'mdat') {
      for (const [track, end] of this.pendingEnds) track.end = Math.max(track.end, end);
      this.pendingEnds = [];
      const next = this.pending;
      this.pending = undefined;
      if (next) this.onFragment?.(this.initBytes, next.presentation * 1000, next.endPresentation * 1000, next.sync ? next.start : undefined);
      if (!this.collectPlaylist || !this.compatible) return;
      // Allow slight encoder GOP jitter (e.g. 5.95s on a 6s target) so segments do not double in length.
      const minGap = this.minSegmentSeconds > 1 ? this.minSegmentSeconds - 0.25 : this.minSegmentSeconds;
      if (next?.sync && (!this.current || next.time - this.current.time >= minGap)) {
        if (this.current) {
          const duration = next.time - this.current.time;
          this.targetDuration = Math.max(this.targetDuration, Math.ceil(duration));
          this.segments.push({ start: this.current.start, end: next.start, duration });
        }
        this.current = { ...next, start: this.current ? next.start : this.initBytes };
      }
      if (this.current && next) this.current.endTime = Math.max(this.current.endTime, next.endTime);
      if (this.current) this.mediaEnd = this.at;
    }
    this.payload = undefined;
  }

  /** Finalize each track in its own media timescale. Chromium writes early, millisecond
   * placeholders here and Firefox uses those values to clamp native seeks. Keep the
   * initialization segment's mvhd/tkhd durations zero for fragmented MP4 playback. */
  archiveHeader(): { offset: number; bytes: Uint8Array } | undefined {
    if (!this.movie || this.invalid || !this.tracks.get(this.videoTrack)?.end) return;
    const { data, offset, duration, extended, scale } = this.movie;
    const bytes = data.slice();
    const view = new DataView(bytes.buffer);
    writeDuration(view, duration, 0);
    let seconds = 0;
    for (const track of this.tracks.values()) {
      writeDuration(view, track.track, 0);
      if (!track.end) continue;
      writeDuration(view, track.media, track.end);
      seconds = Math.max(seconds, track.end / track.scale);
    }
    if (extended) writeDuration(view, extended, Math.round(seconds * scale));
    return { offset, bytes };
  }

  playlist(live: boolean): string | undefined {
    if (this.unsupported || !this.initBytes || !this.current) return;
    const windowSize = this.minSegmentSeconds >= 5 ? 5 : 8;
    const sequence = live ? Math.max(0, this.segments.length - windowSize) : 0;
    const segments = this.segments.slice(sequence);
    const last = this.current;
    if (!live && this.mediaEnd > last.start && last.endTime > last.time)
      segments.push({ start: last.start, end: this.mediaEnd, duration: last.endTime - last.time });
    if (!segments.length) return;
    const target = live ? this.targetDuration : Math.max(this.targetDuration, Math.ceil(last.endTime - last.time));
    const lines = [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-TARGETDURATION:' + target,
      '#EXT-X-MEDIA-SEQUENCE:' + sequence,
      '#EXT-X-MAP:URI="media.mp4",BYTERANGE="' + this.initBytes + '@0"',
    ];
    for (const segment of segments) {
      lines.push('#EXTINF:' + segment.duration.toFixed(6) + ',', '#EXT-X-BYTERANGE:' + (segment.end - segment.start) + '@' + segment.start, 'media.mp4');
    }
    if (!live) lines.push('#EXT-X-ENDLIST');
    return lines.join('\n') + '\n';
  }
}
