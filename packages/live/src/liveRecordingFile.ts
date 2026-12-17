import { cid, encodeTreeNode, encryptionMode, encryptObject, fixedChunker, LinkType, type Link } from '@hashtree/core';
import type { LiveCid, LiveHashTree, LiveStreamWriter } from './types.js';

const BLOCK_BYTES = 128 * 1024;
const LINKS_PER_NODE = 64;

/** One append-only Hashtree file. Published media blocks stay reusable at every later checkpoint. */
export class LiveRecordingFile {
  private tail: LiveStreamWriter;
  private levels: Link[][] = [];
  private committedBytes = 0;
  private committedChunks = 0;
  private root: LiveCid | null = null;

  constructor(private readonly tree: Pick<LiveHashTree, 'createStream' | 'putBlob'>) {
    this.tail = this.newTail();
  }

  private newTail() {
    return this.tree.createStream({ chunker: fixedChunker(BLOCK_BYTES) });
  }

  get stats(): { chunks: number; buffered: number; totalSize: number } {
    const { chunks, buffered, totalSize } = this.tail.stats;
    return { chunks: this.committedChunks + chunks, buffered, totalSize: this.committedBytes + totalSize };
  }

  append(bytes: Uint8Array): Promise<void> {
    return this.tail.append(bytes);
  }

  private async group(links: Link[]): Promise<Link> {
    if (links.length === 1) return links[0];
    const data = encodeTreeNode({ type: LinkType.File, links });
    // The index contains child decryption keys. Keep it in the same encryption suite as the media.
    const { ciphertext, key } = await encryptObject(data, encryptionMode(links[0].key!));
    const hash = await this.tree.putBlob(ciphertext);
    return { hash, key, type: LinkType.File, size: links.reduce((sum, link) => sum + link.size, 0) };
  }

  // Called in recorder order, between appends. Seal even a short last block so
  // the next checkpoint cannot make viewers fetch its contents a second time.
  async checkpoint(): Promise<LiveCid | null> {
    if (!this.tail.stats.totalSize) return this.root;
    const { hash, key, size } = await this.tail.finalize();
    const chunks = this.tail.stats.chunks;
    let link: Link = { hash, key, size, type: chunks === 1 ? LinkType.Blob : LinkType.File };
    const levels = this.levels.map(level => level.slice());
    let depth = 0;
    while (true) {
      const level = levels[depth] ??= [];
      level.push(link);
      if (level.length < LINKS_PER_NODE) break;
      link = await this.group(level);
      levels[depth++] = [];
    }

    // Complete subtrees are shared across roots. A viewer following a long
    // recording only reads the changing index branches and the new media.
    let tip: Link | undefined;
    for (const level of levels) {
      if (level.length) tip = await this.group(tip ? [...level, tip] : level);
    }
    const root = cid(tip!.hash, tip!.key);
    // Commit only after all writes succeed. A failed checkpoint can be retried
    // with the same tail and the preceding published root remains readable.
    this.levels = levels;
    this.committedBytes += size;
    this.committedChunks += chunks;
    this.tail = this.newTail();
    this.root = root;
    return root;
  }

  clear(): void {
    this.tail.clear();
    this.levels = [];
    this.committedBytes = this.committedChunks = 0;
    this.root = null;
  }
}
