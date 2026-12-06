import {
  MAX_SHARED_LOGIN_BLOCK_BYTES,
  MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES,
  MAX_SHARED_LOGIN_REF_BYTES,
  type SharedLoginRefFallbackInput,
  type SharedLoginRefPutInput,
  type SharedLoginRefRecord,
  type SharedLoginStoreBackend,
} from '../../../packages/identity/src/sharedLogin.ts';

const BLOCK_IDB_NAME = 'iris-login-blocks';
const BLOCK_IDB_VERSION = 1;
const BLOCKS_STORE_NAME = 'blocks';
const REFS_STORE_NAME = 'refs';
const FALLBACK_STORAGE_PREFIX = 'iris-login:ref:v1:';
const MAX_BLOCK_STORE_BYTES = 256 * 1024 * 1024;
const SUPERSEDED_GRACE_MS = 60_000;
const HEX_64_RE = /^[0-9a-f]{64}$/i;

interface StoredBlockRecord {
  hash: string;
  bytes: ArrayBuffer;
  byteLength: number;
  lastAccessed: number;
}

interface StoredRefEnvelope {
  key: string;
  ref: SharedLoginRefRecord;
  blockHashes: string[];
  previousBlockHashes?: string[];
  previousGraceUntil?: number;
}

interface StoredFallbackEnvelope {
  ref: SharedLoginRefRecord;
  bytesBase64: string;
}

function refKey(accountPubkey: string, namespace: string, writerOrigin: string): string {
  return `${namespace}:${accountPubkey.toLowerCase()}:${writerOrigin}`;
}

function fallbackStorageKey(accountPubkey: string, namespace: string, writerOrigin: string): string {
  return `${FALLBACK_STORAGE_PREFIX}${refKey(accountPubkey, namespace, writerOrigin)}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

function toBytes(value: unknown, maxBytes: number): Uint8Array | null {
  if (ArrayBuffer.isView(value) && value.byteLength > 0 && value.byteLength <= maxBytes) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer && value.byteLength > 0 && value.byteLength <= maxBytes) {
    return new Uint8Array(value);
  }
  return null;
}

function toStandaloneBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string, maxBytes: number): Uint8Array | null {
  try {
    const binary = atob(encoded);
    if (binary.length === 0 || binary.length > maxBytes) return null;
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function normalizeRef(raw: unknown): SharedLoginRefRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<SharedLoginRefRecord>;
  if (
    typeof c.accountPubkey !== 'string'
    || !HEX_64_RE.test(c.accountPubkey)
    || typeof c.namespace !== 'string'
    || !c.namespace
    || typeof c.writerOrigin !== 'string'
    || !c.writerOrigin
    || typeof c.rootHash !== 'string'
    || !HEX_64_RE.test(c.rootHash)
    || typeof c.source !== 'string'
    || !c.source
    || typeof c.digest !== 'string'
    || !HEX_64_RE.test(c.digest)
    || typeof c.bytesSha256 !== 'string'
    || !HEX_64_RE.test(c.bytesSha256)
    || typeof c.byteLength !== 'number'
    || !Number.isSafeInteger(c.byteLength)
    || c.byteLength <= 0
    || c.byteLength > MAX_SHARED_LOGIN_REF_BYTES
  ) {
    return null;
  }
  const graphRoot = typeof c.graphRoot === 'string' && HEX_64_RE.test(c.graphRoot)
    ? c.graphRoot.toLowerCase()
    : undefined;
  const chunkCount = typeof c.chunkCount === 'number' && Number.isSafeInteger(c.chunkCount) && c.chunkCount > 0
    ? c.chunkCount
    : 1;
  const updatedAt = typeof c.updatedAt === 'number' && Number.isFinite(c.updatedAt) ? c.updatedAt : 0;
  return {
    accountPubkey: c.accountPubkey.toLowerCase(),
    namespace: c.namespace,
    writerOrigin: c.writerOrigin,
    rootHash: c.rootHash.toLowerCase(),
    source: c.source,
    ...(graphRoot ? { graphRoot } : {}),
    digest: c.digest.toLowerCase(),
    bytesSha256: c.bytesSha256.toLowerCase(),
    byteLength: c.byteLength,
    chunkCount,
    updatedAt,
  };
}

function sanitizeBlockHashes(hashes: readonly string[] | undefined, rootHash: string): string[] {
  const set = new Set<string>([rootHash.toLowerCase()]);
  if (Array.isArray(hashes)) {
    for (const h of hashes) {
      if (typeof h === 'string' && HEX_64_RE.test(h)) {
        set.add(h.toLowerCase());
      }
      if (set.size >= 4096) break;
    }
  }
  return [...set];
}

function openBlockDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(BLOCK_IDB_NAME, BLOCK_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BLOCKS_STORE_NAME)) {
          const store = db.createObjectStore(BLOCKS_STORE_NAME, { keyPath: 'hash' });
          store.createIndex('byLastAccessed', 'lastAccessed');
        }
        if (!db.objectStoreNames.contains(REFS_STORE_NAME)) {
          db.createObjectStore(REFS_STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function listLocalFallbackEnvelopes(
  accountPubkey?: string,
  namespace?: string,
): StoredFallbackEnvelope[] {
  if (typeof localStorage === 'undefined') return [];
  const results: StoredFallbackEnvelope[] = [];
  const prefix = accountPubkey && namespace
    ? `${FALLBACK_STORAGE_PREFIX}${namespace}:${accountPubkey.toLowerCase()}:`
    : FALLBACK_STORAGE_PREFIX;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as Partial<StoredFallbackEnvelope> | null;
        const ref = normalizeRef(parsed?.ref);
        if (ref && typeof parsed?.bytesBase64 === 'string') {
          results.push({ ref, bytesBase64: parsed.bytesBase64 });
        }
      } catch {
        // Ignore malformed fallback entries.
      }
    }
  } catch {
    // Ignore storage enumeration failures.
  }
  return results;
}

function findLocalFallbackBlockByHash(hash: string): ArrayBuffer | null {
  const target = hash.toLowerCase();
  for (const env of listLocalFallbackEnvelopes()) {
    if (env.ref.rootHash !== target) continue;
    const bytes = base64ToBytes(env.bytesBase64, MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES);
    if (bytes && bytes.byteLength === env.ref.byteLength) {
      return toStandaloneBuffer(bytes);
    }
  }
  return null;
}

function writeLocalFallback(
  accountPubkey: string,
  namespace: string,
  writerOrigin: string,
  fallback: SharedLoginRefFallbackInput,
  rootHash: string,
): boolean {
  if (typeof localStorage === 'undefined') return false;
  const bytes = toBytes(fallback.bytes, MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES);
  if (!bytes) return false;
  const ref = normalizeRef({
    accountPubkey,
    namespace,
    writerOrigin,
    rootHash,
    source: fallback.source,
    graphRoot: fallback.graphRoot,
    digest: fallback.digest,
    bytesSha256: fallback.bytesSha256,
    byteLength: bytes.byteLength,
    chunkCount: 1,
    updatedAt: fallback.updatedAt,
  });
  if (!ref) return false;
  const key = fallbackStorageKey(accountPubkey, namespace, writerOrigin);
  try {
    const envelope: StoredFallbackEnvelope = {
      ref,
      bytesBase64: bytesToBase64(bytes),
    };
    localStorage.setItem(key, JSON.stringify(envelope));
    return true;
  } catch {
    try {
      localStorage.removeItem(key);
    } catch {
      // Fail open so nsec vault storage in localStorage is never affected.
    }
    return false;
  }
}

function removeLocalFallback(accountPubkey: string, namespace: string, writerOrigin: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(fallbackStorageKey(accountPubkey, namespace, writerOrigin));
    }
  } catch {
    // Ignore cleanup errors.
  }
}

async function evictUnpinnedBlocksIfOverBudget(db: IDBDatabase, now: number): Promise<void> {
  try {
    const readTx = db.transaction([BLOCKS_STORE_NAME, REFS_STORE_NAME], 'readonly');
    const [allRefs, allBlocks] = await Promise.all([
      idbReq<StoredRefEnvelope[]>(readTx.objectStore(REFS_STORE_NAME).getAll()),
      idbReq<StoredBlockRecord[]>(readTx.objectStore(BLOCKS_STORE_NAME).getAll()),
    ]);

    let totalBytes = 0;
    for (const block of allBlocks) {
      totalBytes += block.byteLength || 0;
    }
    if (totalBytes <= MAX_BLOCK_STORE_BYTES) return;

    const pinned = new Set<string>();
    for (const env of allRefs) {
      if (env.ref?.rootHash) pinned.add(env.ref.rootHash.toLowerCase());
      for (const h of env.blockHashes ?? []) pinned.add(h.toLowerCase());
      if (env.previousGraceUntil && env.previousGraceUntil > now) {
        for (const h of env.previousBlockHashes ?? []) pinned.add(h.toLowerCase());
      }
    }

    const evictable = allBlocks
      .filter((block) => !pinned.has(block.hash) && now - block.lastAccessed > SUPERSEDED_GRACE_MS)
      .sort((a, b) => a.lastAccessed - b.lastAccessed);

    const toDelete: string[] = [];
    for (const block of evictable) {
      if (totalBytes <= MAX_BLOCK_STORE_BYTES) break;
      toDelete.push(block.hash);
      totalBytes -= block.byteLength || 0;
    }
    if (toDelete.length === 0) return;

    await new Promise<void>((resolve, reject) => {
      const writeTx = db.transaction(BLOCKS_STORE_NAME, 'readwrite');
      const blocksStore = writeTx.objectStore(BLOCKS_STORE_NAME);
      for (const hash of toDelete) {
        blocksStore.delete(hash);
      }
      writeTx.oncomplete = () => resolve();
      writeTx.onerror = () => reject(writeTx.error ?? new Error('Block eviction failed'));
      writeTx.onabort = () => reject(writeTx.error ?? new Error('Block eviction aborted'));
    });
  } catch {
    // Best-effort GC.
  }
}

export function createBrowserSharedLoginStoreBackend(): SharedLoginStoreBackend {
  return {
    async blockHas(hash: string): Promise<boolean> {
      const normalized = hash.toLowerCase();
      if (!HEX_64_RE.test(normalized)) return false;
      const db = await openBlockDb();
      if (db) {
        try {
          const tx = db.transaction(BLOCKS_STORE_NAME, 'readonly');
          const key = await idbReq<IDBValidKey | undefined>(tx.objectStore(BLOCKS_STORE_NAME).getKey(normalized));
          if (key !== undefined) return true;
        } catch {
          // Fall through to compact fallback check.
        } finally {
          db.close();
        }
      }
      return findLocalFallbackBlockByHash(normalized) !== null;
    },

    async blockGet(hash: string): Promise<ArrayBuffer | null> {
      const normalized = hash.toLowerCase();
      if (!HEX_64_RE.test(normalized)) return null;
      const db = await openBlockDb();
      if (db) {
        try {
          const found = await new Promise<ArrayBuffer | null>((resolve, reject) => {
            const tx = db.transaction(BLOCKS_STORE_NAME, 'readwrite');
            const store = tx.objectStore(BLOCKS_STORE_NAME);
            const req = store.get(normalized);
            req.onsuccess = () => {
              const record = req.result as StoredBlockRecord | undefined;
              const bytes = record ? toBytes(record.bytes, MAX_SHARED_LOGIN_BLOCK_BYTES) : null;
              if (record && bytes) {
                const copy = toStandaloneBuffer(bytes);
                record.lastAccessed = Date.now();
                try {
                  store.put(record);
                } catch {
                  // Ignore touch update errors.
                }
                resolve(copy);
              } else {
                resolve(null);
              }
            };
            req.onerror = () => reject(req.error ?? new Error('Block read failed'));
          });
          if (found) return found;
        } catch {
          // Fall through to compact fallback check.
        } finally {
          db.close();
        }
      }
      return findLocalFallbackBlockByHash(normalized);
    },

    async blockPut(hash: string, rawBytes: Uint8Array | ArrayBuffer): Promise<boolean> {
      const normalized = hash.toLowerCase();
      if (!HEX_64_RE.test(normalized)) return false;
      const bytes = toBytes(rawBytes, MAX_SHARED_LOGIN_BLOCK_BYTES);
      if (!bytes) return false;
      const actualHash = await sha256Hex(bytes);
      if (actualHash !== normalized) return false;

      const db = await openBlockDb();
      if (!db) return false;
      try {
        const now = Date.now();
        const existingKey = await new Promise<IDBValidKey | undefined>((resolve, reject) => {
          const tx = db.transaction(BLOCKS_STORE_NAME, 'readonly');
          const req = tx.objectStore(BLOCKS_STORE_NAME).getKey(normalized);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        if (existingKey !== undefined) {
          return false;
        }
        const record: StoredBlockRecord = {
          hash: normalized,
          bytes: toStandaloneBuffer(bytes),
          byteLength: bytes.byteLength,
          lastAccessed: now,
        };
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(BLOCKS_STORE_NAME, 'readwrite');
          tx.objectStore(BLOCKS_STORE_NAME).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Block write failed'));
          tx.onabort = () => reject(tx.error ?? new Error('Block write aborted'));
        });
        return true;
      } catch {
        return false;
      } finally {
        db.close();
      }
    },

    async blockDelete(hash: string): Promise<boolean> {
      const normalized = hash.toLowerCase();
      if (!HEX_64_RE.test(normalized)) return false;
      const db = await openBlockDb();
      if (!db) return false;
      try {
        let existed = false;
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(BLOCKS_STORE_NAME, 'readwrite');
          const store = tx.objectStore(BLOCKS_STORE_NAME);
          const getReq = store.getKey(normalized);
          getReq.onsuccess = () => {
            if (getReq.result !== undefined) {
              existed = true;
              store.delete(normalized);
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Block delete failed'));
        });
        return existed;
      } catch {
        return false;
      } finally {
        db.close();
      }
    },

    async listRefs(accountPubkey: string, namespace: string): Promise<SharedLoginRefRecord[]> {
      const normalizedAccount = accountPubkey.toLowerCase();
      if (!HEX_64_RE.test(normalizedAccount) || !namespace) return [];
      const prefix = `${namespace}:${normalizedAccount}:`;
      const byWriter = new Map<string, SharedLoginRefRecord>();

      const db = await openBlockDb();
      if (db) {
        try {
          const tx = db.transaction(REFS_STORE_NAME, 'readonly');
          const all = await idbReq<StoredRefEnvelope[]>(tx.objectStore(REFS_STORE_NAME).getAll());
          for (const env of all) {
            if (!env?.key?.startsWith(prefix)) continue;
            const ref = normalizeRef(env.ref);
            if (ref) byWriter.set(ref.writerOrigin, ref);
          }
        } catch {
          // Fall through to localStorage fallback.
        } finally {
          db.close();
        }
      }

      for (const env of listLocalFallbackEnvelopes(normalizedAccount, namespace)) {
        if (!byWriter.has(env.ref.writerOrigin)) {
          byWriter.set(env.ref.writerOrigin, env.ref);
        }
      }

      return [...byWriter.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async putRef(input: SharedLoginRefPutInput & { writerOrigin: string }): Promise<SharedLoginRefRecord | null> {
      const ref = normalizeRef({
        accountPubkey: input.accountPubkey,
        namespace: input.namespace,
        writerOrigin: input.writerOrigin,
        rootHash: input.rootHash,
        source: input.source,
        graphRoot: input.graphRoot,
        digest: input.digest,
        bytesSha256: input.bytesSha256,
        byteLength: input.byteLength,
        chunkCount: input.chunkCount,
        updatedAt: input.updatedAt,
      });
      if (!ref) return null;

      const key = refKey(ref.accountPubkey, ref.namespace, ref.writerOrigin);
      const blockHashes = sanitizeBlockHashes(input.blockHashes, ref.rootHash);
      const now = Date.now();
      let idbOk = false;

      const db = await openBlockDb();
      if (db) {
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(REFS_STORE_NAME, 'readwrite');
            const store = tx.objectStore(REFS_STORE_NAME);
            const existingReq = store.get(key);
            existingReq.onsuccess = () => {
              const prev = existingReq.result as StoredRefEnvelope | undefined;
              const nextEnvelope: StoredRefEnvelope = {
                key,
                ref,
                blockHashes,
                ...(prev && prev.ref?.rootHash !== ref.rootHash
                  ? {
                      previousBlockHashes: prev.blockHashes,
                      previousGraceUntil: now + SUPERSEDED_GRACE_MS,
                    }
                  : prev?.previousBlockHashes
                    ? {
                        previousBlockHashes: prev.previousBlockHashes,
                        previousGraceUntil: prev.previousGraceUntil,
                      }
                    : {}),
              };
              store.put(nextEnvelope);
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error('Ref write failed'));
            tx.onabort = () => reject(tx.error ?? new Error('Ref write aborted'));
          });
          idbOk = true;
          await evictUnpinnedBlocksIfOverBudget(db, now);
        } catch {
          idbOk = false;
        } finally {
          db.close();
        }
      }

      let fallbackOk = false;
      if (input.fallback) {
        const fbBytes = toBytes(input.fallback.bytes, MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES);
        if (fbBytes) {
          const fbHash = await sha256Hex(fbBytes);
          fallbackOk = writeLocalFallback(
            ref.accountPubkey,
            ref.namespace,
            ref.writerOrigin,
            input.fallback,
            fbHash,
          );
        } else {
          removeLocalFallback(ref.accountPubkey, ref.namespace, ref.writerOrigin);
        }
      } else {
        removeLocalFallback(ref.accountPubkey, ref.namespace, ref.writerOrigin);
      }

      return idbOk || fallbackOk ? ref : null;
    },
  };
}
