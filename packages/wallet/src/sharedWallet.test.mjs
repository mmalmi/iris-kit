import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_SHARED_WALLET_ALLOWED_ORIGINS,
  DEFAULT_SHARED_WALLET_ID,
  DEFAULT_SHARED_WALLET_ORIGIN,
  SHARED_WALLET_PROTOCOL,
  SharedWalletError,
  applySharedWalletFlag,
  createSharedWalletAppHelper,
  createSharedWalletBridgeHost,
  createSharedWalletClient,
  createSharedWalletPortClient,
  getSharedWalletBackupUrl,
  getSharedWalletEmbedUrl,
  getSharedWalletUrl,
  isDefaultSharedWalletOrigin,
  isSharedWalletEnabled,
  parseSharedWalletParam,
  readSharedWalletSelection,
  stripSharedWalletParamFromUrl,
  writeSharedWalletSelection,
} from '../dist/sharedWallet.js';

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
  assert.equal(getSharedWalletEmbedUrl({ walletId: 'default', theme: 'dark' }), 'https://wallet.iris.to/embed?theme=dark');
  assert.equal(getSharedWalletEmbedUrl({ walletId: 'routing-pocket', theme: 'light' }), 'https://wallet.iris.to/embed?wallet=routing-pocket&theme=light');

  const helper = createSharedWalletAppHelper({ storage });
  assert.equal(helper.getSelectedWalletId(), 'routing-pocket');
  assert.equal(helper.getBackupUrl(), 'https://wallet.iris.to/?wallet=routing-pocket#backup');
  assert.equal(helper.getEmbedUrl({ theme: 'dark' }), 'https://wallet.iris.to/embed?wallet=routing-pocket&theme=dark');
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
