import { restoreBrowserSigner } from '../../../packages/identity/src/browserSigner.ts';
import { removeProfile } from './profiles.ts';
import {
  createSharedLoginVault,
  SharedLoginError,
  type SharedLoginSessionState,
  type SharedLoginVault,
  type SharedLoginVaultState,
  type SharedLoginVaultStore,
  type StoredSharedLoginIdentity,
} from '../../../packages/identity/src/sharedLogin.ts';

const LOCAL_STORAGE_KEY = 'iris-login:vault:v1';
const IDB_DB_NAME = 'iris-login-vault';
const IDB_STORE_NAME = 'kv';
const IDB_RECORD_KEY = 'snapshot';
const LOCK_NAME = 'iris-login:vault';

interface VaultSnapshot {
  version: 1;
  updatedAt: number;
  identities: StoredSharedLoginIdentity[];
  session?: SharedLoginSessionState | null;
}

let persistenceRequested = false;

function requestPersistentStorageBestEffort(): void {
  if (persistenceRequested) return;
  persistenceRequested = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      void navigator.storage.persist().catch(() => {});
    }
  } catch {
    // Best-effort only.
  }
}

function parseSnapshot(raw: unknown): VaultSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw)) {
    return { version: 1, updatedAt: 0, identities: raw as StoredSharedLoginIdentity[], session: null };
  }
  const obj = raw as Partial<VaultSnapshot>;
  if (!Array.isArray(obj.identities)) return null;
  const updatedAt = typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
  const session = obj.session && typeof obj.session === 'object' ? obj.session : null;
  return { version: 1, updatedAt, identities: obj.identities, session };
}

function readLocalStorageSnapshot(): VaultSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    return parseSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocalStorageSnapshot(snapshot: VaultSnapshot): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbSnapshot(): Promise<VaultSnapshot | null> {
  const db = await openVaultDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const req = tx.objectStore(IDB_STORE_NAME).get(IDB_RECORD_KEY);
      req.onsuccess = () => {
        const parsed = parseSnapshot(req.result);
        db.close();
        resolve(parsed);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeIdbSnapshot(snapshot: VaultSnapshot): Promise<boolean> {
  const db = await openVaultDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).put(snapshot, IDB_RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export function createBrowserVaultStore(): SharedLoginVaultStore {
  async function readLatestSnapshot(): Promise<VaultSnapshot | null> {
    const ls = readLocalStorageSnapshot();
    const idb = await readIdbSnapshot();
    if (ls && idb) {
      return ls.updatedAt >= idb.updatedAt ? ls : idb;
    }
    return ls ?? idb;
  }

  async function writeSnapshot(identities: StoredSharedLoginIdentity[], session: SharedLoginSessionState | null): Promise<void> {
    requestPersistentStorageBestEffort();
    const snapshot: VaultSnapshot = {
      version: 1,
      updatedAt: Date.now(),
      identities,
      ...(session ? { session } : {}),
    };
    const lsOk = writeLocalStorageSnapshot(snapshot);
    const idbOk = await writeIdbSnapshot(snapshot);
    if (!lsOk && !idbOk) {
      throw new SharedLoginError('STORAGE_FAILED', 'Browser storage is unavailable on login.iris.to.');
    }
  }

  return {
    async readAll(): Promise<StoredSharedLoginIdentity[]> {
      return (await readLatestSnapshot())?.identities ?? [];
    },
    async writeAll(identities: StoredSharedLoginIdentity[]): Promise<void> {
      const existing = await readLatestSnapshot();
      await writeSnapshot(identities, existing?.session ?? null);
    },
    async readState(): Promise<SharedLoginVaultState> {
      const latest = await readLatestSnapshot();
      return {
        identities: latest?.identities ?? [],
        session: latest?.session ?? null,
      };
    },
    async writeState(state: SharedLoginVaultState): Promise<void> {
      await writeSnapshot(state.identities, state.session ?? null);
    },
  };
}

let fallbackQueue: Promise<unknown> = Promise.resolve();

async function withVaultLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    return navigator.locks.request(LOCK_NAME, () => fn());
  }
  const next = fallbackQueue.then(fn, fn);
  fallbackQueue = next.catch(() => {});
  return next;
}

export function createBrowserSharedLoginVault(): SharedLoginVault {
  const vault = createSharedLoginVault(createBrowserVaultStore(), {
    withLock: withVaultLock,
    createRemoteSigner: (session) => restoreBrowserSigner(session, { onAuth: () => {} }),
  });
  return {
    ...vault,
    async removeIdentity(pubkey) {
      const removed = await vault.removeIdentity(pubkey);
      if (removed) removeProfile(pubkey.trim().toLowerCase());
      return removed;
    },
  };
}
