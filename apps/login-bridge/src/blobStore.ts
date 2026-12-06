import {
  MAX_SHARED_LOGIN_BLOB_BYTES,
  MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES,
  type SharedLoginBlobMeta,
  type SharedLoginBlobPutInput,
  type SharedLoginBlobReadResult,
  type SharedLoginBlobStore,
} from '../../../packages/identity/src/sharedLogin.ts';

const BLOB_IDB_NAME = 'iris-login-blobs';
const BLOB_IDB_VERSION = 1;
const META_STORE_NAME = 'meta';
const BYTES_STORE_NAME = 'bytes';
const FALLBACK_STORAGE_PREFIX = 'iris-login:blob:v1:';
const HEX_64_RE = /^[0-9a-f]{64}$/i;

function blobKey(accountPubkey: string, namespace: string): string {
  return `${namespace}:${accountPubkey.toLowerCase()}`;
}

function fallbackKey(accountPubkey: string, namespace: string): string {
  return `${FALLBACK_STORAGE_PREFIX}${blobKey(accountPubkey, namespace)}`;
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

function normalizeMeta(raw: unknown): SharedLoginBlobMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<SharedLoginBlobMeta>;
  if (
    typeof candidate.accountPubkey !== 'string'
    || !HEX_64_RE.test(candidate.accountPubkey)
    || typeof candidate.namespace !== 'string'
    || !candidate.namespace
    || typeof candidate.source !== 'string'
    || !candidate.source
    || typeof candidate.digest !== 'string'
    || !HEX_64_RE.test(candidate.digest)
    || typeof candidate.bytesSha256 !== 'string'
    || !HEX_64_RE.test(candidate.bytesSha256)
    || typeof candidate.byteLength !== 'number'
    || !Number.isSafeInteger(candidate.byteLength)
    || candidate.byteLength <= 0
    || candidate.byteLength > MAX_SHARED_LOGIN_BLOB_BYTES
  ) {
    return null;
  }
  const graphRoot = typeof candidate.graphRoot === 'string' && HEX_64_RE.test(candidate.graphRoot)
    ? candidate.graphRoot.toLowerCase()
    : undefined;
  const updatedAt = typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
    ? candidate.updatedAt
    : 0;
  return {
    accountPubkey: candidate.accountPubkey.toLowerCase(),
    namespace: candidate.namespace,
    source: candidate.source,
    ...(graphRoot ? { graphRoot } : {}),
    digest: candidate.digest.toLowerCase(),
    bytesSha256: candidate.bytesSha256.toLowerCase(),
    byteLength: candidate.byteLength,
    updatedAt,
  };
}

function openBlobDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(BLOB_IDB_NAME, BLOB_IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(META_STORE_NAME)) {
          db.createObjectStore(META_STORE_NAME);
        }
        if (!db.objectStoreNames.contains(BYTES_STORE_NAME)) {
          db.createObjectStore(BYTES_STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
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

async function readIdbMeta(key: string): Promise<SharedLoginBlobMeta | null> {
  const db = await openBlobDb();
  if (!db) return null;
  try {
    const tx = db.transaction(META_STORE_NAME, 'readonly');
    const raw = await idbReq<unknown>(tx.objectStore(META_STORE_NAME).get(key));
    return normalizeMeta(raw);
  } catch {
    return null;
  } finally {
    db.close();
  }
}

async function readIdbBlob(key: string): Promise<SharedLoginBlobReadResult | null> {
  const db = await openBlobDb();
  if (!db) return null;
  try {
    const tx = db.transaction([META_STORE_NAME, BYTES_STORE_NAME], 'readonly');
    // Start both requests synchronously before any await for WebKit/Safari compatibility.
    const metaPromise = idbReq<unknown>(tx.objectStore(META_STORE_NAME).get(key));
    const bytesPromise = idbReq<unknown>(tx.objectStore(BYTES_STORE_NAME).get(key));
    const [rawMeta, rawBytes] = await Promise.all([metaPromise, bytesPromise]);
    const meta = normalizeMeta(rawMeta);
    const bytes = toBytes(rawBytes, MAX_SHARED_LOGIN_BLOB_BYTES);
    if (!meta || !bytes || bytes.byteLength !== meta.byteLength) return null;
    return { meta, bytes: toStandaloneBuffer(bytes) };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

async function writeIdbBlob(key: string, meta: SharedLoginBlobMeta, bytes: Uint8Array): Promise<boolean> {
  const db = await openBlobDb();
  if (!db) return false;
  try {
    const buffer = toStandaloneBuffer(bytes);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META_STORE_NAME, BYTES_STORE_NAME], 'readwrite');
      tx.objectStore(META_STORE_NAME).put(meta, key);
      tx.objectStore(BYTES_STORE_NAME).put(buffer, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to persist shared blob'));
      tx.onabort = () => reject(tx.error ?? new Error('Shared blob write aborted'));
    });
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

interface StoredFallbackEnvelope {
  meta: SharedLoginBlobMeta;
  bytesBase64: string;
}

function readLocalFallbackMeta(key: string): SharedLoginBlobMeta | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredFallbackEnvelope> | null;
    return normalizeMeta(parsed?.meta);
  } catch {
    return null;
  }
}

function readLocalFallbackBlob(key: string): SharedLoginBlobReadResult | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredFallbackEnvelope> | null;
    const meta = normalizeMeta(parsed?.meta);
    if (!meta || typeof parsed?.bytesBase64 !== 'string') return null;
    const bytes = base64ToBytes(parsed.bytesBase64, MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES);
    if (!bytes || bytes.byteLength !== meta.byteLength) return null;
    return { meta, bytes: toStandaloneBuffer(bytes) };
  } catch {
    return null;
  }
}

function writeLocalFallbackBlob(key: string, meta: SharedLoginBlobMeta, bytes: Uint8Array): boolean {
  if (typeof localStorage === 'undefined') return false;
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES) {
    return false;
  }
  try {
    const envelope: StoredFallbackEnvelope = {
      meta,
      bytesBase64: bytesToBase64(bytes),
    };
    localStorage.setItem(key, JSON.stringify(envelope));
    return true;
  } catch {
    // Fail open on QuotaExceededError so localStorage key vault writes are never impacted.
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore cleanup errors.
    }
    return false;
  }
}

function removeLocalFallbackBlob(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore cleanup errors.
  }
}

export function createBrowserSharedLoginBlobStore(): SharedLoginBlobStore {
  return {
    async getMeta(accountPubkey: string, namespace: string): Promise<SharedLoginBlobMeta | null> {
      const key = blobKey(accountPubkey, namespace);
      const idbMeta = await readIdbMeta(key);
      if (idbMeta) return idbMeta;
      return readLocalFallbackMeta(fallbackKey(accountPubkey, namespace));
    },

    async get(accountPubkey: string, namespace: string): Promise<SharedLoginBlobReadResult | null> {
      const key = blobKey(accountPubkey, namespace);
      const idbBlob = await readIdbBlob(key);
      if (idbBlob) return idbBlob;
      return readLocalFallbackBlob(fallbackKey(accountPubkey, namespace));
    },

    async put(input: SharedLoginBlobPutInput): Promise<SharedLoginBlobMeta | null> {
      const primaryBytes = toBytes(input.bytes, MAX_SHARED_LOGIN_BLOB_BYTES);
      if (!primaryBytes) return null;
      const primaryMeta = normalizeMeta({
        accountPubkey: input.accountPubkey,
        namespace: input.namespace,
        source: input.source,
        graphRoot: input.graphRoot,
        digest: input.digest,
        bytesSha256: input.bytesSha256,
        byteLength: primaryBytes.byteLength,
        updatedAt: input.updatedAt,
      });
      if (!primaryMeta) return null;

      const key = blobKey(primaryMeta.accountPubkey, primaryMeta.namespace);
      const lsKey = fallbackKey(primaryMeta.accountPubkey, primaryMeta.namespace);

      const idbOk = await writeIdbBlob(key, primaryMeta, primaryBytes);

      let fallbackOk = false;
      if (input.fallback) {
        const fbBytes = toBytes(input.fallback.bytes, MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES);
        const fbMeta = fbBytes ? normalizeMeta({
          accountPubkey: primaryMeta.accountPubkey,
          namespace: primaryMeta.namespace,
          source: input.fallback.source,
          graphRoot: input.fallback.graphRoot,
          digest: input.fallback.digest,
          bytesSha256: input.fallback.bytesSha256,
          byteLength: fbBytes.byteLength,
          updatedAt: input.fallback.updatedAt,
        }) : null;
        if (fbBytes && fbMeta) {
          fallbackOk = writeLocalFallbackBlob(lsKey, fbMeta, fbBytes);
        } else {
          removeLocalFallbackBlob(lsKey);
        }
      } else if (primaryBytes.byteLength <= MAX_SHARED_LOGIN_FALLBACK_BLOB_BYTES) {
        fallbackOk = writeLocalFallbackBlob(lsKey, primaryMeta, primaryBytes);
      } else {
        removeLocalFallbackBlob(lsKey);
      }

      return idbOk || fallbackOk ? primaryMeta : null;
    },
  };
}
