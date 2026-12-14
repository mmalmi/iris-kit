import {
  createEngineBackedWalletClient,
  DEFAULT_SHARED_WALLET_ID,
  normalizeSharedWalletId,
  normalizeSharedWalletKind,
  normalizeSharedWalletName,
  SharedWalletError,
  type SharedWalletBridgeEngine,
  type SharedWalletClient,
  type SharedWalletCreateInput,
  type SharedWalletKind,
  type SharedWalletMintInvoice,
  type SharedWalletPaymentQuote,
  type SharedWalletPaymentResult,
  type SharedWalletPreparedOperation,
  type SharedWalletSnapshot,
  type SharedWalletSummary,
  type SharedWalletTokenPreview,
  type SharedWalletTokenResult,
} from './sharedWallet.ts';

const MAX_TOKEN_LENGTH = 200_000;
const MAX_INVOICE_LENGTH = 20_000;
const MAX_BITS = 100_000_000;
const DEFAULT_META_DB_NAME = 'iris-local-wallet-meta-v1';
const DEFAULT_COCO_DB_PREFIX = 'iris-local-wallet-coco-v1-';
const REGISTRY_KEY = 'wallets-v1';
const INTENT_KEY_PREFIX = 'intent:';

export interface LocalCashuWalletRecord {
  id: string;
  name: string;
  kind: SharedWalletKind;
  seedHex: string;
  mnemonic: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface LocalCashuPaymentIntent {
  key: string;
  walletId: string;
  invoice: string;
  expectedBits: number;
  mintUrl: string;
  quoteId: string;
  operationId?: string;
  createdAt: number;
}

export interface LocalCashuWalletBackup {
  walletId: string;
  walletName: string;
  mnemonic: string | null;
  seedHex: string;
}

export interface LocalWalletKeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

interface CocoAmountLike {
  toNumber(): number;
}

interface CocoOperationLike {
  id: string;
  mintUrl: string;
  state: string;
  amount: CocoAmountLike;
  fee?: CocoAmountLike;
  fee_reserve?: CocoAmountLike;
  swap_fee?: CocoAmountLike;
  effectiveFee?: CocoAmountLike;
}

interface CocoManagerLike {
  wallet: {
    balances: {
      byMint(options?: { trustedOnly?: boolean }): Promise<
        Record<string, { spendable: CocoAmountLike; reserved: CocoAmountLike; total: CocoAmountLike }>
      >;
    };
    encodeToken(token: unknown): string;
    restore(mintUrl: string): Promise<void>;
  };
  mint: {
    getAllMints(): Promise<Array<{ mintUrl: string; name?: string; trusted: boolean; mintInfo?: { name?: string } }>>;
    addMint(mintUrl: string, options?: { trusted?: boolean }): Promise<unknown>;
    trustMint(mintUrl: string): Promise<void>;
    untrustMint(mintUrl: string): Promise<void>;
    isTrustedMint(mintUrl: string): Promise<boolean>;
  };
  history: {
    getPaginatedHistory(offset: number, limit: number): Promise<
      Array<{
        id: string;
        operationId?: string | null;
        type: 'mint' | 'melt' | 'send' | 'receive';
        state: string;
        amount: CocoAmountLike;
        mintUrl: string;
        createdAt: number;
        updatedAt: number;
        error?: string | null;
      }>
    >;
  };
  quotes: {
    mint: {
      create(input: { mintUrl: string; amount: unknown; method: 'bolt11' }): Promise<{
        quoteId: string;
        request: string;
        expiry: number | null;
      }>;
    };
    melt: {
      create(input: { mintUrl: string; method: 'bolt11'; methodData: { invoice: string } }): Promise<{
        quoteId: string;
        amount: CocoAmountLike;
      }>;
    };
  };
  ops: {
    mint: {
      prepare(input: { quote: unknown; amount: unknown }): Promise<CocoOperationLike>;
      refresh(operationId: string): Promise<CocoOperationLike>;
    };
    send: {
      prepare(input: { mintUrl: string; amount: unknown }): Promise<CocoOperationLike>;
      execute(operationId: string, options?: { memo?: string }): Promise<{
        operation: CocoOperationLike;
        token: unknown;
      }>;
      get?(operationId: string): Promise<CocoOperationLike | undefined>;
      cancel(operationId: string): Promise<void>;
      reclaim?(operationId: string): Promise<void>;
    };
    receive: {
      prepare(input: { token: string }): Promise<CocoOperationLike>;
      execute(operationId: string): Promise<CocoOperationLike>;
      cancel(operationId: string): Promise<void>;
    };
    melt: {
      get(operationId: string): Promise<CocoOperationLike | undefined>;
      getByQuote(input: { mintUrl: string; quoteId: string }): Promise<CocoOperationLike | undefined>;
      prepare(input: { quote: { mintUrl: string; quoteId: string; method: 'bolt11' } }): Promise<CocoOperationLike>;
      execute(operationId: string): Promise<CocoOperationLike>;
      refresh(operationId: string): Promise<CocoOperationLike>;
      cancel(operationId: string): Promise<void>;
      reclaim(operationId: string): Promise<void>;
    };
  };
  on(event: string, listener: () => void): void;
  pauseSubscriptions(): Promise<void>;
  resumeSubscriptions(): Promise<void>;
  dispose(): Promise<void>;
}

export interface LocalCashuRuntimeDeps {
  initializeCoco(options: {
    repo: unknown;
    seedGetter: () => Promise<Uint8Array>;
    subscriptions?: { slowPollingIntervalMs?: number; fastPollingIntervalMs?: number };
  }): Promise<CocoManagerLike>;
  createRepository(dbName: string): Promise<{ init(): Promise<void>; db?: { close?: () => void } }>;
  Amount: { from(value: number | CocoAmountLike): CocoAmountLike };
  getTokenMetadata(token: string): {
    mint: string;
    unit?: string;
    memo?: string | null;
    amount?: number | CocoAmountLike;
  };
  generateMnemonic(): { seed: Uint8Array; mnemonic: string };
  parseSecret?(raw: string): { seed: Uint8Array; mnemonic: string | null };
}

export interface LocalCashuWalletEngineOptions {
  metaDbName?: string;
  cocoDbPrefix?: string;
  metaStore?: LocalWalletKeyValueStore;
  deps?: LocalCashuRuntimeDeps;
}

export interface LocalCashuWalletEngine extends SharedWalletBridgeEngine {
  exportBackup(walletId?: string): Promise<LocalCashuWalletBackup>;
  importWallet(input: { name?: string; kind?: SharedWalletKind; secret: string }): Promise<SharedWalletSummary>;
  dispose(): Promise<void>;
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('Invalid hex seed.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function normalizeMintUrl(raw: string): string {
  const url = new URL(raw.trim());
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`Unsupported mint URL protocol: ${url.protocol}`);
  }
  return url.toString().replace(/\/+$/, '');
}

function assertBits(value: number): number {
  const bits = Math.floor(value);
  if (!Number.isSafeInteger(bits) || bits <= 0 || bits > MAX_BITS) {
    throw new SharedWalletError('INVALID_REQUEST', 'Amount must be between 1 and 100,000,000 sats.');
  }
  return bits;
}

function assertSatUnit(unit: string | undefined): void {
  if (unit && unit.toLowerCase() !== 'sat') {
    throw new Error(`Unsupported Cashu unit: ${unit}`);
  }
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : '';
  if (
    !message
    || /cashu[ab][a-z0-9_-]{40}/i.test(message)
    || /ln(?:bc|tb|bcrt|sb)[a-z0-9]{20}/i.test(message)
  ) {
    return 'Wallet operation failed.';
  }
  return message.slice(0, 240);
}

function operationFeeBits(op: CocoOperationLike): number {
  for (const field of [op.effectiveFee, op.fee, op.fee_reserve, op.swap_fee]) {
    if (field && typeof field.toNumber === 'function') {
      const n = field.toNumber();
      if (Number.isFinite(n) && n >= 0) return Math.round(n);
    }
  }
  return 0;
}

function toPreparedOperation(op: CocoOperationLike): SharedWalletPreparedOperation {
  return {
    operationId: op.id,
    amountBits: op.amount.toNumber(),
    feeBits: operationFeeBits(op),
    mintUrl: op.mintUrl,
    state: op.state,
  };
}

function toPaymentResult(op: CocoOperationLike): SharedWalletPaymentResult {
  if (op.state !== 'finalized' && op.state !== 'pending') {
    throw new Error(`Payment is ${op.state}.`);
  }
  return {
    ...toPreparedOperation(op),
    status: op.state === 'finalized' ? 'paid' : 'pending',
  };
}

function toPaymentQuote(op: CocoOperationLike): SharedWalletPaymentQuote {
  if (op.state !== 'prepared') {
    throw new Error(`Payment is ${op.state}.`);
  }
  const base = toPreparedOperation(op);
  return {
    ...base,
    status: 'prepared',
    totalBits: base.amountBits + base.feeBits,
  };
}

function createIndexedDbMetaStore(dbName: string): LocalWalletKeyValueStore {
  const STORE_NAME = 'meta';
  let dbPromise: Promise<IDBDatabase> | null = null;

  const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new SharedWalletError('OPERATION_FAILED', 'IndexedDB is unavailable for local wallet.'));
    }
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Could not open local wallet storage.'));
    });
    return dbPromise;
  };

  return {
    async get<T>(key: string): Promise<T | undefined> {
      const db = await openDb();
      return new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => {
          const row = req.result as { key: string; value: T } | undefined;
          resolve(row ? row.value : undefined);
        };
        req.onerror = () => reject(req.error ?? new Error('Failed reading local wallet state.'));
      });
    },
    async set(key: string, value: unknown): Promise<void> {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({ key, value });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed saving local wallet state.'));
      });
    },
    async delete(key: string): Promise<void> {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed deleting local wallet key.'));
      });
    },
  };
}

let cachedDefaultDeps: Promise<LocalCashuRuntimeDeps> | null = null;

async function loadDefaultCocoDeps(): Promise<LocalCashuRuntimeDeps> {
  if (cachedDefaultDeps) return cachedDefaultDeps;
  cachedDefaultDeps = (async (): Promise<LocalCashuRuntimeDeps> => {
    const [cocoCore, cocoIdb, bip39, english] = await Promise.all([
      import('@cashu/coco-core'),
      import('@cashu/coco-indexeddb'),
      import('@scure/bip39'),
      import('@scure/bip39/wordlists/english.js'),
    ]);
    const wordlist = english.wordlist;
    return {
      initializeCoco: (opts: {
        repo: unknown;
        seedGetter: () => Promise<Uint8Array>;
        subscriptions?: { slowPollingIntervalMs?: number; fastPollingIntervalMs?: number };
      }) => cocoCore.initializeCoco(opts as never) as unknown as Promise<CocoManagerLike>,
      createRepository: async (dbName: string) => {
        const repo = new cocoIdb.IndexedDbRepositories({ name: dbName });
        await repo.init();
        return repo as unknown as { init(): Promise<void>; db?: { close?: () => void } };
      },
      Amount: cocoCore.Amount as unknown as LocalCashuRuntimeDeps['Amount'],
      getTokenMetadata: (token: string) => (
        cocoCore.getTokenMetadata(token) as unknown as ReturnType<LocalCashuRuntimeDeps['getTokenMetadata']>
      ),
      generateMnemonic: () => {
        const mnemonic = bip39.generateMnemonic(wordlist, 128);
        return {
          mnemonic,
          seed: new Uint8Array(bip39.mnemonicToSeedSync(mnemonic)),
        };
      },
      parseSecret: (raw: string) => {
        const trimmed = raw.trim().replace(/\s+/g, ' ');
        const lowered = trimmed.toLowerCase();
        if (/^[0-9a-f]{128}$/.test(lowered)) {
          return { seed: hexToBytes(lowered), mnemonic: null };
        }
        if (bip39.validateMnemonic(lowered, wordlist)) {
          return { seed: new Uint8Array(bip39.mnemonicToSeedSync(lowered)), mnemonic: lowered };
        }
        throw new Error('Invalid 12/24-word recovery phrase or 64-byte hex seed.');
      },
    };
  })().catch((err) => {
    cachedDefaultDeps = null;
    throw new SharedWalletError(
      'OPERATION_FAILED',
      `Local Cashu wallet runtime dependencies (@cashu/coco-core, @cashu/coco-indexeddb, @scure/bip39) are unavailable: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  });
  return cachedDefaultDeps;
}

interface LocalWalletInstance {
  walletId: string;
  record: LocalCashuWalletRecord;
  manager: CocoManagerLike | null;
  repo: { db?: { close?: () => void } } | null;
  managerPromise: Promise<CocoManagerLike> | null;
  active: boolean;
  mutationTail: Promise<void>;
  broadcast: BroadcastChannel | null;
}

/**
 * Per-origin local Cashu wallet engine implementing `SharedWalletBridgeEngine`
 * backed by Coco + IndexedDB + NUT-13 mnemonics. Intended as a lazy fallback
 * when the shared `wallet.iris.to` bridge is unavailable or blocked.
 */
export async function createLocalCashuWalletEngine(
  options: LocalCashuWalletEngineOptions = {},
): Promise<LocalCashuWalletEngine> {
  const deps = options.deps ?? await loadDefaultCocoDeps();
  const metaStore = options.metaStore ?? createIndexedDbMetaStore(options.metaDbName ?? DEFAULT_META_DB_NAME);
  const cocoDbPrefix = options.cocoDbPrefix ?? DEFAULT_COCO_DB_PREFIX;

  const instances = new Map<string, LocalWalletInstance>();
  const snapshotListeners = new Set<(snapshot: SharedWalletSnapshot) => void>();
  let persistenceRequested = false;

  const requestPersistence = () => {
    if (persistenceRequested) return;
    persistenceRequested = true;
    try {
      void globalThis.navigator?.storage?.persist?.().catch(() => undefined);
    } catch {
      // Optional.
    }
  };

  const resolveId = (walletId?: string): string => {
    if (!walletId) return DEFAULT_SHARED_WALLET_ID;
    const normalized = normalizeSharedWalletId(walletId);
    if (!normalized) throw new SharedWalletError('INVALID_REQUEST', 'Invalid wallet identifier.');
    return normalized;
  };

  const readRegistry = async (): Promise<LocalCashuWalletRecord[]> => {
    const existing = await metaStore.get<LocalCashuWalletRecord[]>(REGISTRY_KEY);
    if (Array.isArray(existing) && existing.length > 0) return existing;
    const now = Date.now();
    const secret = deps.generateMnemonic();
    const initial: LocalCashuWalletRecord = {
      id: DEFAULT_SHARED_WALLET_ID,
      name: 'Local Wallet',
      kind: 'main',
      seedHex: bytesToHex(secret.seed),
      mnemonic: secret.mnemonic,
      createdAt: now,
      updatedAt: now,
    };
    await metaStore.set(REGISTRY_KEY, [initial]);
    return [initial];
  };

  const getRecord = async (walletId: string): Promise<LocalCashuWalletRecord> => {
    const records = await readRegistry();
    const found = records.find((r) => r.id === walletId);
    if (!found) throw new SharedWalletError('WALLET_NOT_FOUND', `Wallet ${walletId} was not found.`);
    return found;
  };

  const buildSnapshot = async (
    entry: LocalWalletInstance,
    manager: CocoManagerLike,
  ): Promise<SharedWalletSnapshot> => {
    const [byMint, mints, history] = await Promise.all([
      manager.wallet.balances.byMint(),
      manager.mint.getAllMints(),
      manager.history.getPaginatedHistory(0, 100),
    ]);
    const balances = Object.entries(byMint)
      .map(([mintUrl, b]) => ({
        mintUrl,
        spendableBits: b.spendable.toNumber(),
        reservedBits: b.reserved.toNumber(),
        totalBits: b.total.toNumber(),
      }))
      .sort((a, b) => b.totalBits - a.totalBits);

    return {
      walletId: entry.walletId,
      walletName: entry.record.name,
      initialized: true,
      active: entry.active,
      spendableBits: balances.reduce((sum, item) => sum + item.spendableBits, 0),
      reservedBits: balances.reduce((sum, item) => sum + item.reservedBits, 0),
      totalBits: balances.reduce((sum, item) => sum + item.totalBits, 0),
      balances,
      mints: mints.map((m) => {
        let host = m.mintUrl;
        try {
          host = new URL(m.mintUrl).hostname;
        } catch {
          // Keep raw url fallback.
        }
        return {
          url: m.mintUrl,
          name:
            (typeof m.mintInfo?.name === 'string' && m.mintInfo.name.trim())
            || (m.name && m.name !== m.mintUrl ? m.name : host),
          trusted: m.trusted,
        };
      }),
      history: history.map((h) => ({
        id: h.id,
        operationId: h.operationId ?? null,
        kind: h.type,
        state: h.state,
        amountBits: h.amount.toNumber(),
        mintUrl: h.mintUrl,
        createdAt: h.createdAt,
        updatedAt: h.updatedAt,
        error: h.error ? safeErrorMessage(new Error(h.error)) : null,
      })),
      updatedAt: Date.now(),
    };
  };

  const emitSnapshot = (snapshot: SharedWalletSnapshot) => {
    for (const listener of snapshotListeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate subscriber errors.
      }
    }
  };

  const notifyWalletChanged = async (entry: LocalWalletInstance, manager: CocoManagerLike) => {
    try {
      const snap = await buildSnapshot(entry, manager);
      emitSnapshot(snap);
      entry.broadcast?.postMessage('changed');
    } catch {
      // Non-fatal snapshot broadcast failure.
    }
  };

  const getInstance = async (walletId: string): Promise<{ entry: LocalWalletInstance; manager: CocoManagerLike }> => {
    const id = resolveId(walletId);
    const record = await getRecord(id);
    let entry = instances.get(id);
    if (!entry) {
      entry = {
        walletId: id,
        record,
        manager: null,
        repo: null,
        managerPromise: null,
        active: false,
        mutationTail: Promise.resolve(),
        broadcast: null,
      };
      instances.set(id, entry);
    } else {
      entry.record = record;
    }

    if (entry.manager) return { entry, manager: entry.manager };
    if (!entry.managerPromise) {
      entry.managerPromise = (async () => {
        requestPersistence();
        const repo = await deps.createRepository(`${cocoDbPrefix}${entry.walletId}`);
        const seedBytes = hexToBytes(entry.record.seedHex);
        const manager = await deps.initializeCoco({
          repo,
          seedGetter: async () => new Uint8Array(seedBytes),
          subscriptions: { slowPollingIntervalMs: 60_000, fastPollingIntervalMs: 10_000 },
        });
        entry.repo = repo;
        entry.manager = manager;

        if (typeof BroadcastChannel !== 'undefined') {
          entry.broadcast = new BroadcastChannel(`iris-local-wallet:${entry.walletId}`);
          entry.broadcast.addEventListener('message', () => {
            if (entry.manager) void notifyWalletChanged(entry, entry.manager);
          });
        }

        for (const ev of [
          'history:updated',
          'proofs:state-changed',
          'melt-op:finalized',
          'mint-op:finalized',
          'receive-op:finalized',
          'send:pending',
        ]) {
          manager.on(ev, () => {
            if (entry.manager) void notifyWalletChanged(entry, entry.manager);
          });
        }

        if (!entry.active) {
          await manager.pauseSubscriptions();
        }
        return manager;
      })().catch((err) => {
        entry.managerPromise = null;
        throw err;
      });
    }
    const manager = await entry.managerPromise;
    return { entry, manager };
  };

  const serialize = async <T>(entry: LocalWalletInstance, task: () => Promise<T>): Promise<T> => {
    let release = () => {};
    const turn = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = entry.mutationTail;
    entry.mutationTail = prev.catch(() => undefined).then(() => turn);
    await prev.catch(() => undefined);
    try {
      const locks = globalThis.navigator?.locks;
      return locks
        ? await locks.request(`iris-local-wallet:${entry.walletId}`, { mode: 'exclusive' }, task)
        : await task();
    } finally {
      release();
    }
  };

  const selectMintForAmount = async (
    manager: CocoManagerLike,
    amountBits: number,
    preferredMintUrl?: string,
  ): Promise<string> => {
    const balances = await manager.wallet.balances.byMint({ trustedOnly: true });
    const preferred = preferredMintUrl ? normalizeMintUrl(preferredMintUrl) : null;
    const candidates = Object.entries(balances)
      .filter(([, b]) => b.spendable.toNumber() >= amountBits)
      .sort(([leftUrl, left], [rightUrl, right]) => {
        if (leftUrl === preferred) return -1;
        if (rightUrl === preferred) return 1;
        return right.spendable.toNumber() - left.spendable.toNumber();
      });
    const mintUrl = candidates[0]?.[0];
    if (!mintUrl) throw new Error('Cashu balance is too low for this payment.');
    return mintUrl;
  };

  const intentStoreKey = (walletId: string, intentId: string) => `${INTENT_KEY_PREFIX}${walletId}:${intentId}`;

  const resolveIntent = async (
    walletId: string,
    manager: CocoManagerLike,
    input: { invoice: string; expectedBits: number; intentId: string; preferredMintUrl?: string },
  ): Promise<LocalCashuPaymentIntent> => {
    const invoice = input.invoice.trim();
    const expectedBits = assertBits(input.expectedBits);
    if (!invoice || invoice.length > MAX_INVOICE_LENGTH) throw new Error('Invalid Lightning invoice.');
    const existing = await metaStore.get<LocalCashuPaymentIntent>(intentStoreKey(walletId, input.intentId));
    if (existing) {
      if (existing.invoice !== invoice || existing.expectedBits !== expectedBits) {
        throw new Error('Payment intent was already used for another invoice.');
      }
      return existing;
    }
    const mintUrl = await selectMintForAmount(manager, expectedBits, input.preferredMintUrl);
    const quote = await manager.quotes.melt.create({
      mintUrl,
      method: 'bolt11',
      methodData: { invoice },
    });
    if (quote.amount.toNumber() !== expectedBits) {
      throw new Error('Mint returned a quote for the wrong amount.');
    }
    const intent: LocalCashuPaymentIntent = {
      key: input.intentId,
      walletId,
      invoice,
      expectedBits,
      mintUrl,
      quoteId: quote.quoteId,
      createdAt: Date.now(),
    };
    await metaStore.set(intentStoreKey(walletId, input.intentId), intent);
    return intent;
  };

  const getMeltOperation = async (manager: CocoManagerLike, intent: LocalCashuPaymentIntent) => {
    let op = intent.operationId
      ? await manager.ops.melt.get(intent.operationId)
      : await manager.ops.melt.getByQuote({ mintUrl: intent.mintUrl, quoteId: intent.quoteId });
    if (!op) {
      op = await manager.ops.melt.prepare({
        quote: { mintUrl: intent.mintUrl, quoteId: intent.quoteId, method: 'bolt11' },
      });
    }
    if (op.id !== intent.operationId) {
      await metaStore.set(intentStoreKey(intent.walletId, intent.key), { ...intent, operationId: op.id });
    }
    return op;
  };

  const resumeMelt = async (manager: CocoManagerLike, intent: LocalCashuPaymentIntent) => {
    let op = await getMeltOperation(manager, intent);
    if (op.state === 'prepared') op = await manager.ops.melt.execute(op.id);
    if (op.state === 'executing' || op.state === 'pending') op = await manager.ops.melt.refresh(op.id);
    return toPaymentResult(op);
  };

  return {
    async listWallets() {
      const records = await readRegistry();
      const wallets: SharedWalletSummary[] = [];
      for (const r of records) {
        const inst = instances.get(r.id);
        let balanceFields: Pick<SharedWalletSummary, 'spendableBits' | 'reservedBits' | 'totalBits'> = {};
        if (inst?.manager) {
          try {
            const snap = await buildSnapshot(inst, inst.manager);
            balanceFields = {
              spendableBits: snap.spendableBits,
              reservedBits: snap.reservedBits,
              totalBits: snap.totalBits,
            };
          } catch {
            // Omit cached balance on lookup error.
          }
        }
        wallets.push({
          id: r.id,
          name: r.name,
          kind: r.kind,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          ...balanceFields,
        });
      }
      return { defaultWalletId: DEFAULT_SHARED_WALLET_ID, wallets };
    },

    async createWallet(input: SharedWalletCreateInput = {}) {
      const records = await readRegistry();
      const kind = normalizeSharedWalletKind(input.kind);
      const name = normalizeSharedWalletName(input.name) ?? (kind === 'routing' ? 'Routing Pocket' : 'Wallet');
      const now = Date.now();
      const id = `w_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const secret = deps.generateMnemonic();
      const record: LocalCashuWalletRecord = {
        id,
        name,
        kind,
        seedHex: bytesToHex(secret.seed),
        mnemonic: secret.mnemonic,
        createdAt: now,
        updatedAt: now,
      };
      await metaStore.set(REGISTRY_KEY, [...records, record]);
      return {
        id: record.id,
        name: record.name,
        kind: record.kind,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        spendableBits: 0,
        reservedBits: 0,
        totalBits: 0,
      };
    },

    async importWallet(input) {
      if (!deps.parseSecret) {
        throw new SharedWalletError('OPERATION_FAILED', 'Wallet secret import is unavailable.');
      }
      const parsed = deps.parseSecret(input.secret);
      const records = await readRegistry();
      const kind = normalizeSharedWalletKind(input.kind);
      const name = normalizeSharedWalletName(input.name) ?? 'Imported Wallet';
      const now = Date.now();
      const id = `w_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const record: LocalCashuWalletRecord = {
        id,
        name,
        kind,
        seedHex: bytesToHex(parsed.seed),
        mnemonic: parsed.mnemonic,
        createdAt: now,
        updatedAt: now,
      };
      await metaStore.set(REGISTRY_KEY, [...records, record]);
      return {
        id: record.id,
        name: record.name,
        kind: record.kind,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        spendableBits: 0,
        reservedBits: 0,
        totalBits: 0,
      };
    },

    async renameWallet(walletId, name) {
      const id = resolveId(walletId);
      const cleanName = normalizeSharedWalletName(name);
      if (!cleanName) throw new SharedWalletError('INVALID_REQUEST', 'Wallet name cannot be empty.');
      const records = await readRegistry();
      const idx = records.findIndex((r) => r.id === id);
      if (idx < 0) throw new SharedWalletError('WALLET_NOT_FOUND', `Wallet ${id} was not found.`);
      const updated: LocalCashuWalletRecord = { ...records[idx], name: cleanName, updatedAt: Date.now() };
      const next = [...records];
      next[idx] = updated;
      await metaStore.set(REGISTRY_KEY, next);
      const inst = instances.get(id);
      if (inst) {
        inst.record = updated;
        if (inst.manager) void notifyWalletChanged(inst, inst.manager);
      }
      return {
        id: updated.id,
        name: updated.name,
        kind: updated.kind,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      };
    },

    async exportBackup(walletId) {
      const record = await getRecord(resolveId(walletId));
      return {
        walletId: record.id,
        walletName: record.name,
        mnemonic: record.mnemonic,
        seedHex: record.seedHex,
      };
    },

    async initialize(walletId) {
      const { entry, manager } = await getInstance(walletId);
      return buildSnapshot(entry, manager);
    },

    async getSnapshot(walletId) {
      const { entry, manager } = await getInstance(walletId);
      return buildSnapshot(entry, manager);
    },

    async setActive(walletId, active) {
      const { entry, manager } = await getInstance(walletId);
      entry.active = active;
      if (active) await manager.resumeSubscriptions();
      else await manager.pauseSubscriptions();
      return buildSnapshot(entry, manager);
    },

    async addMint(walletId, mintUrl) {
      const { entry, manager } = await getInstance(walletId);
      const clean = normalizeMintUrl(mintUrl);
      await serialize(entry, () => manager.mint.addMint(clean, { trusted: true }));
      const snap = await buildSnapshot(entry, manager);
      emitSnapshot(snap);
      return snap;
    },

    async setMintTrusted(walletId, mintUrl, trusted) {
      const { entry, manager } = await getInstance(walletId);
      const clean = normalizeMintUrl(mintUrl);
      await serialize(entry, () => (trusted ? manager.mint.trustMint(clean) : manager.mint.untrustMint(clean)));
      const snap = await buildSnapshot(entry, manager);
      emitSnapshot(snap);
      return snap;
    },

    async createMintInvoice(walletId, mintUrl, amountBits): Promise<SharedWalletMintInvoice> {
      const { entry, manager } = await getInstance(walletId);
      const clean = normalizeMintUrl(mintUrl);
      const bits = assertBits(amountBits);
      if (!(await manager.mint.isTrustedMint(clean))) {
        await serialize(entry, () => manager.mint.addMint(clean, { trusted: true }));
      }
      const quote = await manager.quotes.mint.create({
        mintUrl: clean,
        amount: deps.Amount.from(bits),
        method: 'bolt11',
      });
      const op = await serialize(entry, () => (
        manager.ops.mint.prepare({ quote, amount: deps.Amount.from(bits) })
      ));
      void notifyWalletChanged(entry, manager);
      return {
        ...toPreparedOperation(op),
        invoice: quote.request,
        expiresAt: quote.expiry,
      };
    },

    async refreshMint(walletId, operationId) {
      const { entry, manager } = await getInstance(walletId);
      const op = await manager.ops.mint.refresh(operationId);
      void notifyWalletChanged(entry, manager);
      return toPreparedOperation(op);
    },

    async claimExternalMintQuotes() {
      return {
        claimedCount: 0,
        claimedBits: 0,
        pendingCount: 0,
        failedCount: 0,
        lockedCount: 0,
        untrustedMints: [],
        error: 'External mint quote claiming is only available in wallet.iris.to.',
      };
    },

    async prepareLockedMintClaim() {
      throw new SharedWalletError('OPERATION_FAILED', 'Locked mint claims require wallet.iris.to.');
    },

    async completeLockedMintClaim() {
      throw new SharedWalletError('OPERATION_FAILED', 'Locked mint claims require wallet.iris.to.');
    },

    async sendToken(walletId, input): Promise<SharedWalletTokenResult> {
      const { entry, manager } = await getInstance(walletId);
      const bits = assertBits(input.amountBits);
      const mintUrl = input.mintUrl
        ? normalizeMintUrl(input.mintUrl)
        : await selectMintForAmount(manager, bits);
      const prepared = await serialize(entry, () => (
        manager.ops.send.prepare({ mintUrl, amount: deps.Amount.from(bits) })
      ));
      const executed = await serialize(entry, () => (
        manager.ops.send.execute(prepared.id, { memo: input.memo })
      ));
      void notifyWalletChanged(entry, manager);
      return {
        ...toPreparedOperation(executed.operation),
        token: manager.wallet.encodeToken(executed.token),
      };
    },

    async inspectToken(walletId, rawToken): Promise<SharedWalletTokenPreview> {
      const { manager } = await getInstance(walletId);
      const token = rawToken.trim();
      if (!token.startsWith('cashu') || token.length > MAX_TOKEN_LENGTH) {
        throw new Error('Invalid Cashu token.');
      }
      const meta = deps.getTokenMetadata(token);
      assertSatUnit(meta.unit);
      const mintUrl = normalizeMintUrl(meta.mint);
      const mint = (await manager.mint.getAllMints()).find((m) => m.mintUrl === mintUrl);
      const amountBits = meta.amount !== undefined
        ? deps.Amount.from(meta.amount).toNumber()
        : undefined;
      return {
        mintUrl,
        unit: meta.unit ?? 'sat',
        memo: meta.memo ?? null,
        ...(amountBits !== undefined ? { amountBits } : {}),
        known: Boolean(mint),
        trusted: mint?.trusted === true,
      };
    },

    async receiveToken(walletId, rawToken, trustMint = false) {
      const { entry, manager } = await getInstance(walletId);
      const token = rawToken.trim();
      if (!token.startsWith('cashu') || token.length > MAX_TOKEN_LENGTH) {
        throw new Error('Invalid Cashu token.');
      }
      const meta = deps.getTokenMetadata(token);
      assertSatUnit(meta.unit);
      const mintUrl = normalizeMintUrl(meta.mint);
      const mint = (await manager.mint.getAllMints()).find((m) => m.mintUrl === mintUrl);
      if (!mint) {
        await manager.mint.addMint(mintUrl, { trusted: trustMint === true });
      } else if (!mint.trusted && trustMint === true) {
        await manager.mint.trustMint(mintUrl);
      }
      if (!(await manager.mint.isTrustedMint(mintUrl))) {
        throw new Error('Confirm that you trust this token mint before receiving.');
      }
      const prepared = await serialize(entry, () => manager.ops.receive.prepare({ token }));
      const finalized = await serialize(entry, () => manager.ops.receive.execute(prepared.id));
      void notifyWalletChanged(entry, manager);
      return toPreparedOperation(finalized);
    },

    async preparePayment(walletId, input) {
      const { entry, manager } = await getInstance(walletId);
      return serialize(entry, async () => {
        const intent = await resolveIntent(entry.walletId, manager, input);
        let op = await getMeltOperation(manager, intent);
        if (op.state === 'prepared') return toPaymentQuote(op);
        if (op.state === 'executing' || op.state === 'pending') op = await manager.ops.melt.refresh(op.id);
        return toPaymentResult(op);
      });
    },

    async executePayment(walletId, intentId) {
      const { entry, manager } = await getInstance(walletId);
      const intent = await metaStore.get<LocalCashuPaymentIntent>(intentStoreKey(entry.walletId, intentId));
      if (!intent) throw new Error('Payment intent was not found.');
      const res = await serialize(entry, () => resumeMelt(manager, intent));
      void notifyWalletChanged(entry, manager);
      return res;
    },

    async payInvoice(walletId, input) {
      const { entry, manager } = await getInstance(walletId);
      const res = await serialize(entry, async () => {
        const intent = await resolveIntent(entry.walletId, manager, input);
        const op = await getMeltOperation(manager, intent);
        if (op.state === 'prepared') {
          const quote = toPaymentQuote(op);
          if (quote.feeBits > input.maxFeeBits) {
            await manager.ops.melt.cancel(op.id);
            await metaStore.delete(intentStoreKey(entry.walletId, input.intentId));
            throw new Error(`Lightning fee (${quote.feeBits} sats) exceeds limit (${input.maxFeeBits} sats).`);
          }
        }
        return resumeMelt(manager, intent);
      });
      void notifyWalletChanged(entry, manager);
      return res;
    },

    async refreshPayment(walletId, operationId) {
      const { entry, manager } = await getInstance(walletId);
      const op = await manager.ops.melt.refresh(operationId);
      void notifyWalletChanged(entry, manager);
      return toPaymentResult(op);
    },

    async cancelOperation(walletId, operationId, kind) {
      const { entry, manager } = await getInstance(walletId);
      await serialize(entry, async () => {
        if (kind === 'send') {
          const op = await manager.ops.send.get?.(operationId);
          if (op && op.state !== 'prepared' && manager.ops.send.reclaim) {
            await manager.ops.send.reclaim(operationId);
          } else {
            await manager.ops.send.cancel(operationId);
          }
        } else if (kind === 'receive') {
          await manager.ops.receive.cancel(operationId);
        } else {
          const op = await manager.ops.melt.get(operationId);
          if (op?.state === 'prepared') await manager.ops.melt.cancel(operationId);
          else await manager.ops.melt.reclaim(operationId);
        }
      });
      void notifyWalletChanged(entry, manager);
      return { ok: true };
    },

    subscribeSnapshots(listener) {
      snapshotListeners.add(listener);
      return () => snapshotListeners.delete(listener);
    },

    async dispose() {
      snapshotListeners.clear();
      for (const inst of instances.values()) {
        inst.broadcast?.close();
        inst.broadcast = null;
        if (inst.manager) {
          await inst.manager.dispose().catch(() => undefined);
        }
        inst.repo?.db?.close?.();
      }
      instances.clear();
    },
  };
}

export interface LocalCashuWalletClient extends SharedWalletClient {
  exportBackup(walletId?: string): Promise<LocalCashuWalletBackup>;
  importWallet(input: { name?: string; kind?: SharedWalletKind; secret: string }): Promise<SharedWalletSummary>;
}

/**
 * Convenience helper that creates a `LocalCashuWalletEngine` and wraps it as a `SharedWalletClient`
 * (compatible with `createSharedWalletAppHelper({ fallbackClient })`).
 */
export async function createLocalCashuWalletClient(
  options: LocalCashuWalletEngineOptions = {},
): Promise<LocalCashuWalletClient> {
  const engine = await createLocalCashuWalletEngine(options);
  const client = createEngineBackedWalletClient(engine, {
    origin: 'local',
    onDestroy: () => {
      void engine.dispose();
    },
  });
  return {
    ...client,
    exportBackup: (walletId) => engine.exportBackup(walletId),
    importWallet: (input) => engine.importWallet(input),
  };
}
