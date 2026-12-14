import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_SHARED_WALLET_ALLOWED_HTREE_APPS,
  DEFAULT_SHARED_WALLET_ALLOWED_ORIGINS,
  DEFAULT_SHARED_WALLET_BRIDGE_PATH,
  DEFAULT_SHARED_WALLET_EMBED_PATH,
  DEFAULT_SHARED_WALLET_ID,
  DEFAULT_SHARED_WALLET_ORIGIN,
  SHARED_WALLET_PROTOCOL,
  SharedWalletError,
  SharedWalletUnavailableError,
  applySharedWalletFlag,
  buildSharedWalletFramePolicy,
  createEngineBackedWalletClient,
  createFallbackWalletClient,
  createSharedWalletAppHelper,
  createSharedWalletBridgeHost,
  createSharedWalletClient,
  createSharedWalletPortClient,
  getSharedWalletBackupUrl,
  getSharedWalletEmbedUrl,
  getSharedWalletUrl,
  isDefaultSharedWalletOrigin,
  isSharedWalletEnabled,
  parseLocalHtreeWalletAppOrigin,
  parseSharedWalletParam,
  readSharedWalletSelection,
  resolveSharedWalletOrigin,
  sendTokenForAcceptedMints,
  stripSharedWalletParamFromUrl,
  writeSharedWalletSelection,
} from '../dist/sharedWallet.js';
import {
  createLocalCashuWalletClient,
  createLocalCashuWalletEngine,
} from '../dist/localWallet.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

function createFakeBridgeHarness({
  callerOrigin = 'https://social.iris.to',
  walletOrigin = DEFAULT_SHARED_WALLET_ORIGIN,
  allowedOrigins,
  authorizeSpend,
} = {}) {
  const wallets = new Map([
    [
      DEFAULT_SHARED_WALLET_ID,
      {
        id: DEFAULT_SHARED_WALLET_ID,
        name: 'Main Wallet',
        kind: 'main',
        createdAt: 1000,
        updatedAt: 1000,
        balance: 500,
        mints: [{ url: 'https://mint.example', name: 'mint.example', trusted: true }],
      },
    ],
  ]);
  const engineListeners = new Set();
  const buildSnapshot = (walletId) => {
    const entry = wallets.get(walletId);
    if (!entry) throw new SharedWalletError('WALLET_NOT_FOUND', `Wallet ${walletId} was not found.`);
    return {
      walletId: entry.id,
      walletName: entry.name,
      initialized: true,
      active: true,
      spendableBits: entry.balance,
      reservedBits: 0,
      totalBits: entry.balance,
      balances: entry.mints.map((mint) => ({
        mintUrl: mint.url,
        spendableBits: entry.balance,
        reservedBits: 0,
        totalBits: entry.balance,
      })),
      mints: entry.mints,
      history: [],
      updatedAt: Date.now(),
    };
  };
  const emitSnapshot = (walletId) => {
    const snapshot = buildSnapshot(walletId);
    for (const listener of engineListeners) listener(snapshot);
  };

  const engine = {
    async listWallets() {
      return {
        defaultWalletId: DEFAULT_SHARED_WALLET_ID,
        wallets: [...wallets.values()].map((entry) => ({
          id: entry.id,
          name: entry.name,
          kind: entry.kind,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
          spendableBits: entry.balance,
          reservedBits: 0,
          totalBits: entry.balance,
        })),
      };
    },
    async createWallet(input) {
      const id = `w${wallets.size + 1}`;
      const entry = {
        id,
        name: input.name ?? `Wallet ${wallets.size + 1}`,
        kind: input.kind ?? 'custom',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        balance: 0,
        mints: [],
      };
      wallets.set(id, entry);
      return {
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        spendableBits: 0,
        reservedBits: 0,
        totalBits: 0,
      };
    },
    async renameWallet(walletId, name) {
      const entry = wallets.get(walletId);
      if (!entry) throw new SharedWalletError('WALLET_NOT_FOUND', 'Wallet not found.');
      entry.name = name;
      entry.updatedAt = Date.now();
      return {
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        spendableBits: entry.balance,
        reservedBits: 0,
        totalBits: entry.balance,
      };
    },
    async initialize(walletId) { return buildSnapshot(walletId); },
    async getSnapshot(walletId) { return buildSnapshot(walletId); },
    async setActive(walletId) { return buildSnapshot(walletId); },
    async addMint(walletId, mintUrl) {
      const entry = wallets.get(walletId);
      entry.mints.push({ url: mintUrl, name: new URL(mintUrl).hostname, trusted: true });
      emitSnapshot(walletId);
      return buildSnapshot(walletId);
    },
    async setMintTrusted(walletId, mintUrl, trusted) {
      const entry = wallets.get(walletId);
      const mint = entry.mints.find((item) => item.url === mintUrl);
      if (mint) mint.trusted = trusted;
      emitSnapshot(walletId);
      return buildSnapshot(walletId);
    },
    async createMintInvoice(walletId, mintUrl, amountBits) {
      return {
        operationId: 'mint-1',
        amountBits,
        feeBits: 0,
        mintUrl,
        state: 'prepared',
        invoice: 'lnbc100n1test',
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      };
    },
    async refreshMint(_walletId, operationId) {
      return { operationId, amountBits: 10, feeBits: 0, mintUrl: 'https://mint.example', state: 'finalized' };
    },
    async claimExternalMintQuotes() {
      return { claimedCount: 1, claimedBits: 10, pendingCount: 0, failedCount: 0, lockedCount: 0, untrustedMints: [], error: null };
    },
    async prepareLockedMintClaim(_walletId, quote) {
      return { claimId: 'claim-1', mintUrl: quote.mintUrl, quoteId: quote.quoteId, amountBits: quote.amountBits, pubkey: quote.pubkey, outputs: [] };
    },
    async completeLockedMintClaim() {
      return { operationId: 'mint-2', amountBits: 10, feeBits: 0, mintUrl: 'https://mint.example', state: 'finalized' };
    },
    async sendToken(walletId, input) {
      const entry = wallets.get(walletId);
      if (!entry || entry.balance < input.amountBits) {
        throw new SharedWalletError('OPERATION_FAILED', 'Insufficient balance', false);
      }
      entry.balance -= input.amountBits;
      emitSnapshot(walletId);
      return {
        operationId: 'send-1',
        amountBits: input.amountBits,
        feeBits: 0,
        mintUrl: input.mintUrl ?? 'https://mint.example',
        state: 'pending',
        token: `cashuA_mock_${walletId}_${input.amountBits}`,
      };
    },
    async inspectToken() {
      return { mintUrl: 'https://mint.example', unit: 'sat', memo: null, known: true, trusted: true };
    },
    async receiveToken(walletId) {
      const entry = wallets.get(walletId);
      entry.balance += 21;
      emitSnapshot(walletId);
      return { operationId: 'recv-1', amountBits: 21, feeBits: 0, mintUrl: 'https://mint.example', state: 'finalized' };
    },
    async preparePayment(_walletId, input) {
      return { operationId: 'melt-1', amountBits: input.expectedBits, feeBits: 1, mintUrl: 'https://mint.example', state: 'prepared', status: 'prepared', totalBits: input.expectedBits + 1 };
    },
    async executePayment() {
      throw new SharedWalletError('OPERATION_FAILED', 'Mint timed out mid-melt', true);
    },
    async payInvoice(_walletId, input) {
      return { operationId: 'melt-2', amountBits: input.expectedBits, feeBits: 1, mintUrl: 'https://mint.example', state: 'finalized', status: 'paid' };
    },
    async refreshPayment(_walletId, operationId) {
      return { operationId, amountBits: 21, feeBits: 1, mintUrl: 'https://mint.example', state: 'finalized', status: 'paid' };
    },
    async cancelOperation() {
      return { ok: true };
    },
    subscribeSnapshots(listener) {
      engineListeners.add(listener);
      return () => engineListeners.delete(listener);
    },
  };

  const parentListeners = new Set();
  const childListeners = new Set();

  const parentWindow = {
    addEventListener(_type, fn) { parentListeners.add(fn); },
    removeEventListener(_type, fn) { parentListeners.delete(fn); },
    postMessage(data, _targetOrigin, transfer = []) {
      const ports = transfer.filter((item) => item instanceof MessagePort);
      queueMicrotask(() => {
        for (const fn of [...parentListeners]) {
          fn({ origin: walletOrigin, source: childWindow, data, ports });
        }
      });
    },
  };

  const childWindow = {
    parent: parentWindow,
    addEventListener(_type, fn) { childListeners.add(fn); },
    removeEventListener(_type, fn) { childListeners.delete(fn); },
    postMessage(data, _targetOrigin, transfer = []) {
      const ports = transfer.filter((item) => item instanceof MessagePort);
      queueMicrotask(() => {
        for (const fn of [...childListeners]) {
          fn({ origin: callerOrigin, source: parentWindow, data, ports });
        }
      });
    },
  };

  const doc = {
    body: {
      appendChild(frame) {
        frame.isConnected = true;
        frame.contentWindow = childWindow;
        queueMicrotask(() => frame.onload?.());
      },
    },
    documentElement: null,
    createElement() {
      return {
        style: {},
        isConnected: false,
        contentWindow: null,
        setAttribute() {},
        remove() { this.isConnected = false; },
      };
    },
  };

  const host = createSharedWalletBridgeHost({
    engine,
    allowedOrigins,
    win: childWindow,
    authorizeSpend,
  });
  host.start();

  const client = createSharedWalletClient({
    origin: walletOrigin,
    win: parentWindow,
    doc,
  });

  return { host, client, engine, emitSnapshot, childWindow, parentWindow };
}

test('origin gating enables *.iris.to by default and keeps htree/localhost off unless overridden', () => {
  assert.equal(isDefaultSharedWalletOrigin('https://social.iris.to'), true);
  assert.equal(isDefaultSharedWalletOrigin('https://video.iris.to'), true);
  assert.equal(isDefaultSharedWalletOrigin('https://iris.to'), true);
  assert.equal(isDefaultSharedWalletOrigin('http://localhost:5173'), false);
  assert.equal(isDefaultSharedWalletOrigin('htree://npub1test/social'), false);
  assert.equal(isDefaultSharedWalletOrigin('https://evil.example'), false);

  const storage = createMemoryStorage();
  assert.equal(isSharedWalletEnabled(storage, { origin: 'https://social.iris.to' }), true);
  assert.equal(isSharedWalletEnabled(storage, { origin: 'http://localhost:5173' }), false);

  assert.equal(parseSharedWalletParam('https://social.iris.to/?irisWallet=0'), false);
  assert.equal(parseSharedWalletParam('https://social.iris.to/#/wallet?irisWallet=1'), true);
  assert.equal(
    stripSharedWalletParamFromUrl('https://social.iris.to/wallet?foo=1&irisWallet=0#tab'),
    '/wallet?foo=1#tab',
  );

  let replaced = '';
  const applied = applySharedWalletFlag({
    href: 'https://social.iris.to/?irisWallet=0',
    storage,
    replaceUrl: (next) => { replaced = next; },
  });
  assert.equal(applied.enabled, false);
  assert.equal(applied.changed, true);
  assert.equal(replaced, '/');
  assert.equal(isSharedWalletEnabled(storage, { origin: 'https://social.iris.to' }), false);
});

test('selection persistence and wallet.iris.to deep-link URLs', () => {
  const storage = createMemoryStorage();
  assert.equal(readSharedWalletSelection(storage), DEFAULT_SHARED_WALLET_ID);
  assert.equal(writeSharedWalletSelection('routing-pocket', storage), 'routing-pocket');
  assert.equal(readSharedWalletSelection(storage), 'routing-pocket');
  assert.equal(getSharedWalletUrl({ walletId: 'default' }), 'https://wallet.iris.to/');
  assert.equal(getSharedWalletUrl({ walletId: 'routing-pocket' }), 'https://wallet.iris.to/?wallet=routing-pocket');
  assert.equal(getSharedWalletBackupUrl('routing-pocket'), 'https://wallet.iris.to/?wallet=routing-pocket#backup');
  assert.equal(getSharedWalletEmbedUrl({ walletId: 'default', theme: 'dark' }), 'https://wallet.iris.to/embed.html?theme=dark');
  assert.equal(getSharedWalletEmbedUrl({ walletId: 'routing-pocket', theme: 'light' }), 'https://wallet.iris.to/embed.html?wallet=routing-pocket&theme=light');

  const helper = createSharedWalletAppHelper({ storage });
  assert.equal(helper.getSelectedWalletId(), 'routing-pocket');
  assert.equal(helper.getBackupUrl(), 'https://wallet.iris.to/?wallet=routing-pocket#backup');
  assert.equal(helper.getEmbedUrl({ theme: 'dark' }), 'https://wallet.iris.to/embed.html?wallet=routing-pocket&theme=dark');
  helper.destroy();
});

test('bridge supports multi-wallet RPC, live snapshot push, MessagePort transfer, and spend policy', async () => {
  const spendAudit = [];
  const { host, client, emitSnapshot } = createFakeBridgeHarness({
    authorizeSpend(context) {
      spendAudit.push(context);
      if (context.purpose === 'routing' && (context.amountBits ?? 0) > 10) {
        throw new Error('Routing pocket cap exceeded');
      }
    },
  });

  try {
    const ping = await client.ping();
    assert.equal(ping.protocol, SHARED_WALLET_PROTOCOL);
    assert.equal(ping.defaultWalletId, 'default');
    assert.ok(ping.capabilities.includes('message-port'));

    const snapshots = [];
    const unsubscribe = client.subscribeSnapshots((snapshot) => snapshots.push(snapshot), 'default');

    const initial = await client.getSnapshot('default');
    assert.equal(initial.spendableBits, 500);

    const routing = await client.createWallet({ name: 'Routing Pocket', kind: 'routing' });
    assert.equal(routing.kind, 'routing');
    await client.receiveToken('cashuA_in', true, routing.id);
    const routingSnap = await client.getSnapshot(routing.id);
    assert.equal(routingSnap.spendableBits, 21);

    const token = await client.sendToken({ walletId: 'default', amountBits: 25, purpose: 'zap' });
    assert.equal(token.token, 'cashuA_mock_default_25');
    assert.equal(spendAudit.at(-1).origin, 'https://social.iris.to');
    assert.equal(spendAudit.at(-1).purpose, 'zap');

    emitSnapshot('default');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(snapshots.length >= 1);
    assert.equal(snapshots.at(-1).spendableBits, 475);
    unsubscribe();

    // Preserves paymentStarted across bridge error boundary.
    await assert.rejects(
      () => client.executePayment('intent-1', 'default'),
      (error) => error instanceof SharedWalletError && error.paymentStarted === true,
    );

    // Direct MessagePort pinned to routing wallet & purpose for future FIPS/Hashtree workers.
    const port = await client.openPort({ walletId: routing.id, purpose: 'routing' });
    const portClient = createSharedWalletPortClient(port);
    try {
      const microToken = await portClient.sendToken({ amountBits: 5 });
      assert.equal(microToken.token, `cashuA_mock_${routing.id}_5`);

      await assert.rejects(
        () => portClient.sendToken({ amountBits: 15 }),
        (error) => error instanceof SharedWalletError && error.code === 'SPEND_DENIED',
      );
      await assert.rejects(
        () => portClient.getSnapshot('default'),
        (error) => error instanceof SharedWalletError && error.code === 'SPEND_DENIED',
      );
    } finally {
      portClient.destroy();
    }
  } finally {
    client.destroy();
    host.stop();
  }
});

test('bridge rejects unauthorized origins and blocks seed export methods', async () => {
  const { host, childWindow } = createFakeBridgeHarness({
    callerOrigin: 'https://evil.example',
  });
  try {
    const replies = [];
    const fakeCaller = {
      postMessage(data) { replies.push(data); },
    };
    // Direct handleMessage from non-parent or unauthorized origin:
    const unauthorizedHost = createSharedWalletBridgeHost({
      engine: {
        listWallets: async () => ({ defaultWalletId: 'default', wallets: [] }),
        createWallet: async () => { throw new Error('nope'); },
        renameWallet: async () => { throw new Error('nope'); },
        initialize: async () => { throw new Error('nope'); },
        getSnapshot: async () => { throw new Error('nope'); },
        setActive: async () => { throw new Error('nope'); },
        addMint: async () => { throw new Error('nope'); },
        setMintTrusted: async () => { throw new Error('nope'); },
        createMintInvoice: async () => { throw new Error('nope'); },
        refreshMint: async () => { throw new Error('nope'); },
        claimExternalMintQuotes: async () => { throw new Error('nope'); },
        prepareLockedMintClaim: async () => { throw new Error('nope'); },
        completeLockedMintClaim: async () => { throw new Error('nope'); },
        sendToken: async () => { throw new Error('nope'); },
        inspectToken: async () => { throw new Error('nope'); },
        receiveToken: async () => { throw new Error('nope'); },
        preparePayment: async () => { throw new Error('nope'); },
        executePayment: async () => { throw new Error('nope'); },
        payInvoice: async () => { throw new Error('nope'); },
        refreshPayment: async () => { throw new Error('nope'); },
        cancelOperation: async () => ({ ok: true }),
      },
      win: { parent: fakeCaller, addEventListener() {}, removeEventListener() {} },
    });

    await unauthorizedHost.handleMessage({
      origin: 'https://evil.example',
      source: fakeCaller,
      data: { protocol: SHARED_WALLET_PROTOCOL, id: 'bad-1', method: 'ping' },
    });
    assert.equal(replies[0].ok, false);
    assert.equal(replies[0].error.code, 'UNAUTHORIZED_ORIGIN');

    await unauthorizedHost.handleMessage({
      origin: DEFAULT_SHARED_WALLET_ALLOWED_ORIGINS[0],
      source: fakeCaller,
      data: { protocol: SHARED_WALLET_PROTOCOL, id: 'bad-2', method: 'exportSeed' },
    });
    assert.equal(replies[1].ok, false);
    assert.equal(replies[1].error.code, 'INVALID_REQUEST');
    void childWindow;
  } finally {
    host.stop();
  }
});

function createMockCocoDeps() {
  const walletState = new Map();
  let opSeq = 0;

  const amt = (n) => ({ toNumber: () => (typeof n === 'number' ? n : n.toNumber()) });

  return {
    Amount: { from: amt },
    generateMnemonic: () => ({
      mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
      seed: new Uint8Array(64).fill(7),
    }),
    parseSecret: (raw) => {
      if (raw.trim() === 'valid-phrase') {
        return { seed: new Uint8Array(64).fill(9), mnemonic: 'valid-phrase' };
      }
      throw new Error('Bad secret');
    },
    getTokenMetadata: (token) => {
      if (!token.startsWith('cashuA')) throw new Error('Bad token');
      const [, mint, amount] = token.split('|');
      return { mint, unit: 'sat', amount: Number(amount), memo: 'test' };
    },
    createRepository: async (dbName) => ({
      name: dbName,
      async init() {},
      db: { close() {} },
    }),
    initializeCoco: async ({ repo }) => {
      const state = walletState.get(repo.name) ?? {
        mints: new Map(),
        balances: new Map(),
        history: [],
        listeners: new Map(),
      };
      walletState.set(repo.name, state);
      const fire = (ev) => {
        for (const fn of state.listeners.get(ev) ?? []) fn();
      };
      return {
        wallet: {
          balances: {
            byMint: async ({ trustedOnly } = {}) => {
              const out = {};
              for (const [url, bal] of state.balances) {
                const m = state.mints.get(url);
                if (trustedOnly && !m?.trusted) continue;
                out[url] = { spendable: amt(bal), reserved: amt(0), total: amt(bal) };
              }
              return out;
            },
          },
          encodeToken: (tok) => `cashuA|${tok.mint}|${tok.amount}`,
          restore: async () => {},
        },
        mint: {
          getAllMints: async () => [...state.mints.values()],
          addMint: async (url, { trusted = false } = {}) => {
            state.mints.set(url, { mintUrl: url, name: new URL(url).hostname, trusted });
          },
          trustMint: async (url) => {
            const m = state.mints.get(url);
            if (m) m.trusted = true;
          },
          untrustMint: async (url) => {
            const m = state.mints.get(url);
            if (m) m.trusted = false;
          },
          isTrustedMint: async (url) => state.mints.get(url)?.trusted === true,
        },
        history: {
          getPaginatedHistory: async () => state.history,
        },
        quotes: {
          mint: {
            create: async ({ mintUrl, amount }) => ({
              quoteId: `mq_${++opSeq}`,
              request: `lnbc${amount.toNumber()}n1mock`,
              expiry: Math.floor(Date.now() / 1000) + 600,
              mintUrl,
            }),
          },
          melt: {
            create: async ({ mintUrl }) => ({
              quoteId: `lq_${++opSeq}`,
              amount: amt(10),
              mintUrl,
            }),
          },
        },
        ops: {
          mint: {
            prepare: async ({ quote, amount }) => ({
              id: `mop_${++opSeq}`,
              mintUrl: quote.mintUrl,
              state: 'prepared',
              amount,
            }),
            refresh: async (id) => ({
              id,
              mintUrl: 'https://mint.example',
              state: 'finalized',
              amount: amt(50),
            }),
          },
          send: {
            prepare: async ({ mintUrl, amount }) => {
              const cur = state.balances.get(mintUrl) ?? 0;
              if (cur < amount.toNumber()) throw new Error('Insufficient funds');
              return { id: `sop_${++opSeq}`, mintUrl, state: 'prepared', amount, _val: amount.toNumber() };
            },
            execute: async (id) => {
              const firstMint = [...state.balances.entries()].find(([, v]) => v > 0);
              const [mintUrl, cur] = firstMint ?? ['https://mint.example', 0];
              const delta = Math.min(cur, 16);
              state.balances.set(mintUrl, cur - delta);
              const op = { id, mintUrl, state: 'finalized', amount: amt(delta), fee: amt(0) };
              fire('send:pending');
              return { operation: op, token: { mint: mintUrl, amount: delta } };
            },
            cancel: async () => {},
          },
          receive: {
            prepare: async ({ token }) => {
              const [, mint, amount] = token.split('|');
              const id = `rop_${++opSeq}`;
              state._pendingRecv = { id, mint, amount: Number(amount) };
              return { id, mintUrl: mint, state: 'prepared', amount: amt(Number(amount)) };
            },
            execute: async (id) => {
              const p = state._pendingRecv;
              state.balances.set(p.mint, (state.balances.get(p.mint) ?? 0) + p.amount);
              fire('receive-op:finalized');
              return { id, mintUrl: p.mint, state: 'finalized', amount: amt(p.amount) };
            },
            cancel: async () => {},
          },
          melt: {
            get: async () => undefined,
            getByQuote: async () => undefined,
            prepare: async ({ quote }) => ({
              id: `lop_${++opSeq}`,
              mintUrl: quote.mintUrl,
              state: 'prepared',
              amount: amt(10),
              fee_reserve: amt(1),
            }),
            execute: async (id) => ({
              id,
              mintUrl: 'https://mint.example',
              state: 'finalized',
              amount: amt(10),
              effectiveFee: amt(1),
            }),
            refresh: async (id) => ({
              id,
              mintUrl: 'https://mint.example',
              state: 'finalized',
              amount: amt(10),
              effectiveFee: amt(1),
            }),
            cancel: async () => {},
            reclaim: async () => {},
          },
        },
        on: (ev, fn) => {
          const set = state.listeners.get(ev) ?? new Set();
          set.add(fn);
          state.listeners.set(ev, set);
        },
        pauseSubscriptions: async () => {},
        resumeSubscriptions: async () => {},
        dispose: async () => {},
      };
    },
  };
}

function createMemoryMetaStore() {
  const map = new Map();
  return {
    async get(k) { return map.get(k); },
    async set(k, v) { map.set(k, v); },
    async delete(k) { map.delete(k); },
  };
}

test('createLocalCashuWalletEngine and createLocalCashuWalletClient handle multi-wallet, receive/send, backup, and mint matching', async () => {
  const metaStore = createMemoryMetaStore();
  const deps = createMockCocoDeps();
  const engine = await createLocalCashuWalletEngine({ metaStore, deps });
  const client = createEngineBackedWalletClient(engine);

  try {
    const list1 = await client.listWallets();
    assert.equal(list1.defaultWalletId, DEFAULT_SHARED_WALLET_ID);
    assert.equal(list1.wallets.length, 1);
    assert.equal(list1.wallets[0].name, 'Local Wallet');

    const backup = await engine.exportBackup();
    assert.ok(backup.mnemonic?.startsWith('abandon '));
    assert.equal(backup.seedHex.length, 128);

    const routing = await client.createWallet({ name: 'Routing Pocket', kind: 'routing' });
    assert.equal(routing.kind, 'routing');

    const snapshots = [];
    const unsub = client.subscribeSnapshots((snap) => snapshots.push(snap), routing.id);

    await client.addMint('https://mint.minibits.cash/Bitcoin/', routing.id);
    const recv = await client.receiveToken('cashuA|https://mint.minibits.cash/Bitcoin|50', true, routing.id);
    assert.equal(recv.amountBits, 50);

    const snap = await client.getSnapshot(routing.id);
    assert.equal(snap.spendableBits, 50);
    assert.equal(snap.balances[0].mintUrl, 'https://mint.minibits.cash/Bitcoin');
    assert.ok(snapshots.length >= 1);

    // sendTokenForAcceptedMints prefers routing wallet and matches mint without trailing slash.
    const funded = await sendTokenForAcceptedMints(client, {
      acceptedMints: ['https://mint.minibits.cash/Bitcoin/'],
      amountBits: 16,
      memo: 'Nostr VPN exit',
    });
    assert.ok(funded);
    assert.equal(funded.walletId, routing.id);
    assert.equal(funded.token, 'cashuA|https://mint.minibits.cash/Bitcoin|16');

    // No wallet has balance on an unaccepted mint -> returns null cleanly.
    const noMatch = await sendTokenForAcceptedMints(client, {
      acceptedMints: ['https://other.mint.example'],
      amountBits: 10,
    });
    assert.equal(noMatch, null);

    unsub();
  } finally {
    client.destroy();
    await engine.dispose();
  }

  // Also test createLocalCashuWalletClient convenience wrapper.
  const localClient = await createLocalCashuWalletClient({ metaStore, deps });
  try {
    const imported = await localClient.importWallet({ name: 'Restored', secret: 'valid-phrase' });
    assert.equal(imported.name, 'Restored');
    const bkp = await localClient.exportBackup(imported.id);
    assert.equal(bkp.mnemonic, 'valid-phrase');
  } finally {
    localClient.destroy();
  }
});

test('createFallbackWalletClient uses shared first, falls back only on unavailability, and preserves real errors', async () => {
  const localClient = await createLocalCashuWalletClient({
    metaStore: createMemoryMetaStore(),
    deps: createMockCocoDeps(),
  });
  let fallbackCalls = 0;

  // 1) Primary unavailable -> lazy fallback to local, backend flips to 'local'.
  const failingPrimary = {
    origin: DEFAULT_SHARED_WALLET_ORIGIN,
    connect: async () => { throw new SharedWalletUnavailableError('Bridge blocked'); },
    ping: async () => { throw new SharedWalletUnavailableError('Bridge blocked'); },
    listWallets: async () => { throw new SharedWalletUnavailableError('Bridge blocked'); },
    getSnapshot: async () => { throw new SharedWalletUnavailableError('Bridge blocked'); },
    sendToken: async () => { throw new SharedWalletError('SPEND_DENIED', 'Denied by policy'); },
    subscribeSnapshots: () => () => {},
    destroy() {},
  };

  const backends = [];
  const fb = createFallbackWalletClient({
    primary: () => failingPrimary,
    createFallback: async () => {
      fallbackCalls += 1;
      return localClient;
    },
    isPrimaryEnabled: () => true,
  });
  fb.onBackendChange((b) => backends.push(b));

  try {
    assert.equal(fb.getBackend(), 'idle');
    const wallets = await fb.listWallets();
    assert.equal(wallets.defaultWalletId, DEFAULT_SHARED_WALLET_ID);
    assert.equal(fb.getBackend(), 'local');
    assert.deepEqual(backends, ['local']);
    assert.equal(fallbackCalls, 1);

    // Subsequent calls reuse local without re-probing primary.
    const snap = await fb.getSnapshot();
    assert.equal(snap.walletId, DEFAULT_SHARED_WALLET_ID);
    assert.equal(fallbackCalls, 1);
  } finally {
    fb.destroy();
  }

  // 2) Real SPEND_DENIED or paymentStarted=true error on primary MUST NOT fall back to local!
  let fallbackTriggeredOnSpend = false;
  const strictPrimary = {
    origin: DEFAULT_SHARED_WALLET_ORIGIN,
    sendToken: async () => { throw new SharedWalletError('SPEND_DENIED', 'User declined'); },
    payInvoice: async () => { throw new SharedWalletError('BRIDGE_TIMEOUT', 'Uncertain', true); },
    subscribeSnapshots: () => () => {},
    destroy() {},
  };
  const strictFb = createFallbackWalletClient({
    primary: () => strictPrimary,
    createFallback: async () => {
      fallbackTriggeredOnSpend = true;
      return localClient;
    },
  });
  try {
    await assert.rejects(
      () => strictFb.sendToken({ amountBits: 10 }),
      (err) => err instanceof SharedWalletError && err.code === 'SPEND_DENIED',
    );
    await assert.rejects(
      () => strictFb.payInvoice({ invoice: 'lnbc10n1x', expectedBits: 10, intentId: 'i1', maxFeeBits: 2 }),
      (err) => err instanceof SharedWalletError && err.paymentStarted === true,
    );
    assert.equal(fallbackTriggeredOnSpend, false);
  } finally {
    strictFb.destroy();
  }

  // 3) Helper with fallbackClient skips shared bridge when disabled (e.g. htree:// origin).
  const helper = createSharedWalletAppHelper({
    defaultEnabled: false,
    storage: createMemoryStorage(),
    fallbackClient: () => createLocalCashuWalletClient({
      metaStore: createMemoryMetaStore(),
      deps: createMockCocoDeps(),
    }),
  });
  try {
    const client = helper.getClient();
    const list = await client.listWallets();
    assert.equal(list.wallets.length, 1);
    assert.equal(helper.getBackend(), 'local');
  } finally {
    helper.destroy();
  }
});

test('uses /bridge.html and /embed.html without rewrites and scopes same-publisher iris.localhost bridges to whitelisted apps', async () => {
  assert.equal(DEFAULT_SHARED_WALLET_BRIDGE_PATH, '/bridge.html');
  assert.equal(DEFAULT_SHARED_WALLET_EMBED_PATH, '/embed.html');

  const pubA = 'npub1xdhnr9mrv47kkrn95k6cwecearydeh8e895990n3acntwvmgk2dsdeeycm';
  const pubB = 'npub1yscmnnadrmvape0mvgzfx9uyl267klnhzy8znsr6ysl8wtxngpqsnx6dm0';
  const torrentsA = `http://torrents.${pubA}.iris.localhost:17321`;
  const walletA = `http://wallet.${pubA}.iris.localhost:17321`;
  const loginA = `http://login.${pubA}.iris.localhost:17321`;
  const untrustedA = `http://untrusted.${pubA}.iris.localhost:17321`;
  const torrentsB = `http://torrents.${pubB}.iris.localhost:17321`;
  const torrentsWrongPort = `http://torrents.${pubA}.iris.localhost:9999`;

  assert.deepEqual(parseLocalHtreeWalletAppOrigin(torrentsA), {
    protocol: 'http:',
    app: 'torrents',
    npub: pubA,
    port: '17321',
    origin: torrentsA,
  });
  assert.equal(parseLocalHtreeWalletAppOrigin('http://a.b.npub1abc.iris.localhost:17321'), null);

  assert.equal(resolveSharedWalletOrigin(torrentsA), walletA);
  assert.equal(resolveSharedWalletOrigin(untrustedA), DEFAULT_SHARED_WALLET_ORIGIN);
  assert.equal(resolveSharedWalletOrigin(walletA), DEFAULT_SHARED_WALLET_ORIGIN);
  assert.equal(resolveSharedWalletOrigin(loginA), DEFAULT_SHARED_WALLET_ORIGIN);
  assert.equal(resolveSharedWalletOrigin('https://torrents.iris.to'), DEFAULT_SHARED_WALLET_ORIGIN);

  assert.equal(isDefaultSharedWalletOrigin(torrentsA), true);
  assert.equal(isDefaultSharedWalletOrigin(untrustedA), false);
  assert.equal(isDefaultSharedWalletOrigin(walletA), false);
  assert.equal(isDefaultSharedWalletOrigin(loginA), false);

  const policy = buildSharedWalletFramePolicy();
  assert.equal(policy.version, 1);
  assert.equal(policy.default, 'none');
  assert.deepEqual(policy.paths['/bridge.html']?.samePublisherApps, [...DEFAULT_SHARED_WALLET_ALLOWED_HTREE_APPS]);
  assert.deepEqual(policy.paths['/embed.html']?.samePublisherApps, [...DEFAULT_SHARED_WALLET_ALLOWED_HTREE_APPS]);

  const replies = [];
  const parentWin = {
    postMessage(data, targetOrigin) {
      replies.push({ data, targetOrigin });
    },
  };
  const hostWin = {
    parent: parentWin,
    addEventListener() {},
    removeEventListener() {},
  };
  const engine = {
    listWallets: async () => [],
    subscribeSnapshots: () => () => {},
  };
  const localHost = createSharedWalletBridgeHost({
    engine,
    hostOrigin: walletA,
    win: hostWin,
  });

  for (const [origin, id] of [
    [torrentsA, 'ok-torrents'],
    [untrustedA, 'deny-untrusted'],
    [torrentsB, 'deny-other-npub'],
    [torrentsWrongPort, 'deny-wrong-port'],
    [walletA, 'deny-self'],
    [loginA, 'deny-login'],
    ['https://torrents.iris.to', 'deny-https-on-local'],
  ]) {
    await localHost.handleMessage({
      origin,
      source: parentWin,
      data: { protocol: SHARED_WALLET_PROTOCOL, id, method: 'ping' },
    });
  }

  assert.deepEqual(
    replies.map((entry) => [entry.data.id, entry.data.ok, entry.data.error?.code ?? null]),
    [
      ['ok-torrents', true, null],
      ['deny-untrusted', false, 'UNAUTHORIZED_ORIGIN'],
      ['deny-other-npub', false, 'UNAUTHORIZED_ORIGIN'],
      ['deny-wrong-port', false, 'UNAUTHORIZED_ORIGIN'],
      ['deny-self', false, 'UNAUTHORIZED_ORIGIN'],
      ['deny-login', false, 'UNAUTHORIZED_ORIGIN'],
      ['deny-https-on-local', false, 'UNAUTHORIZED_ORIGIN'],
    ],
  );

  // Production wallet.iris.to host rejects local iris.localhost origins.
  replies.length = 0;
  const prodHost = createSharedWalletBridgeHost({
    engine,
    hostOrigin: DEFAULT_SHARED_WALLET_ORIGIN,
    win: hostWin,
  });
  await prodHost.handleMessage({
    origin: torrentsA,
    source: parentWin,
    data: { protocol: SHARED_WALLET_PROTOCOL, id: 'deny-local-on-prod', method: 'ping' },
  });
  await prodHost.handleMessage({
    origin: 'https://torrents.iris.to',
    source: parentWin,
    data: { protocol: SHARED_WALLET_PROTOCOL, id: 'ok-prod', method: 'ping' },
  });
  assert.deepEqual(
    replies.map((entry) => [entry.data.id, entry.data.ok, entry.data.error?.code ?? null]),
    [
      ['deny-local-on-prod', false, 'UNAUTHORIZED_ORIGIN'],
      ['ok-prod', true, null],
    ],
  );
});
