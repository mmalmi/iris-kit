import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compile } from 'svelte/compiler';
import { encodeQrMatrix, encodeQrSvgPath } from '../dist/qrSvg.js';
import {
  buildTipRequestTemplate,
  clearLnurlMetadataCache,
  createTipReceiptFilter,
  decodeBolt11Sats,
  formatCompactSats,
  formatTipBadge,
  parseBolt11Millisats,
  parseBolt11PaymentHash,
  parseTipReceipt,
  requestTipInvoice,
  resolveLightningEndpoint,
  summarizeTipReceipts,
  tipPresetsForCurrency,
  validateLnurlUrl,
  verifyTipInvoice,
} from '../dist/tips.js';

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function encodeBech32(hrp, words) {
  const expand = [
    ...[...hrp].map((c) => c.charCodeAt(0) >> 5),
    0,
    ...[...hrp].map((c) => c.charCodeAt(0) & 31),
  ];
  const values = [...expand, ...words, 0, 0, 0, 0, 0, 0];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ff_ffff) << 5) ^ v;
    for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) chk ^= BECH32_GEN[i];
  }
  const mod = chk ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...checksum].map((w) => BECH32_CHARSET[w]).join('')}`;
}

function bytesToWords(bytes) {
  let acc = 0;
  let bits = 0;
  const out = [];
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.push((acc >>> bits) & 31);
    }
  }
  if (bits > 0) out.push((acc << (5 - bits)) & 31);
  return out;
}

function makeBolt11(amountPart, paymentHashHex = 'ab'.repeat(32)) {
  const timestampWords = [0, 0, 0, 0, 0, 0, 1];
  const hashBytes = Uint8Array.from(paymentHashHex.match(/../g).map((h) => parseInt(h, 16)));
  const hashWords = bytesToWords(hashBytes); // 52 words
  const pTag = BECH32_CHARSET.indexOf('p');
  const tagged = [pTag, Math.floor(hashWords.length / 32), hashWords.length % 32, ...hashWords];
  const sigWords = new Array(104).fill(0);
  return encodeBech32(`lnbc${amountPart}`, [...timestampWords, ...tagged, ...sigWords]);
}

test('validateLnurlUrl and resolveLightningEndpoint accept public HTTPS lud16/lud06 and block unsafe hosts', () => {
  assert.equal(
    resolveLightningEndpoint({ lud16: 'alice@example.com' }),
    'https://example.com/.well-known/lnurlp/alice',
  );
  assert.equal(
    resolveLightningEndpoint({ lud16: 'lightning:alice+tips@sub.example.org' }),
    'https://sub.example.org/.well-known/lnurlp/alice%2Btips',
  );
  const lud06 = encodeBech32('lnurl', bytesToWords(new TextEncoder().encode('https://pay.example.com/lnurlp/bob')));
  assert.equal(resolveLightningEndpoint({ lud06 }), 'https://pay.example.com/lnurlp/bob');

  for (const bad of [
    'http://example.com/.well-known/lnurlp/alice',
    'https://localhost/.well-known/lnurlp/alice',
    'https://127.0.0.1/.well-known/lnurlp/alice',
    'https://192.168.1.10/.well-known/lnurlp/alice',
    'https://10.0.0.1/.well-known/lnurlp/alice',
    'https://user:pass@example.com/.well-known/lnurlp/alice',
    'https://example.local/.well-known/lnurlp/alice',
  ]) {
    assert.equal(validateLnurlUrl(bad), null, `expected rejected: ${bad}`);
  }
  assert.equal(resolveLightningEndpoint({ lud16: 'alice@localhost' }), null);
  assert.equal(resolveLightningEndpoint({ lud16: 'alice@127.0.0.1' }), null);
});

test('BOLT11 parsing verifies checksum, millisats, and payment hash', () => {
  const hash = 'cd'.repeat(32);
  const inv21 = makeBolt11('210n', hash); // 210 * 100 = 21,000 msat = 21 sat
  assert.equal(parseBolt11Millisats(inv21), 21_000);
  assert.equal(decodeBolt11Sats(inv21), 21);
  assert.equal(parseBolt11PaymentHash(inv21), hash);
  assert.equal(verifyTipInvoice(inv21, 21_000), inv21);
  assert.equal(verifyTipInvoice(inv21, 22_000), null);
  // Corrupt checksum fails
  const corrupted = `${inv21.slice(0, -1)}${inv21.endsWith('q') ? 'p' : 'q'}`;
  assert.equal(parseBolt11Millisats(corrupted), null);
});

test('buildTipRequestTemplate supports profiles, posts, addressable items, and anonymous tips', () => {
  const recipient = 'a'.repeat(64);
  const eventId = 'b'.repeat(64);
  const coord = `30078:${recipient}:space-invaders`;

  const profileReq = buildTipRequestTemplate({
    recipientPubkey: recipient,
    amountSats: 100,
    relays: ['wss://relay.damus.io', 'http://bad.example'],
    comment: 'Great work!',
    createdAt: 1_700_000_000,
  });
  assert.equal(profileReq.kind, 9734);
  assert.deepEqual(profileReq.tags, [
    ['p', recipient],
    ['amount', '100000'],
    ['relays', 'wss://relay.damus.io'],
  ]);
  assert.equal(profileReq.content, 'Great work!');

  const gameReq = buildTipRequestTemplate({
    recipientPubkey: recipient,
    amountSats: 500,
    relays: ['wss://vault.iris.to'],
    eventId,
    eventCoordinate: coord,
    eventKind: 30078,
    anonymous: true,
    createdAt: 1_700_000_001,
  });
  assert.ok(gameReq.tags.some((t) => t[0] === 'e' && t[1] === eventId));
  assert.ok(gameReq.tags.some((t) => t[0] === 'a' && t[1] === coord));
  assert.ok(gameReq.tags.some((t) => t[0] === 'k' && t[1] === '30078'));
  assert.ok(gameReq.tags.some((t) => t[0] === 'anon'));
});

test('requestTipInvoice handles public, anonymous, and direct visibility modes and rejects mismatched invoices', async () => {
  clearLnurlMetadataCache();
  const recipient = '1'.repeat(64);
  const providerKey = '2'.repeat(64);
  const inv100 = makeBolt11('1u'); // 1u = 100,000 msat = 100 sats
  const invWrong = makeBolt11('2u'); // 200 sats
  const seenUrls = [];

  const mockFetch = async (url) => {
    seenUrls.push(String(url));
    if (String(url).includes('/.well-known/lnurlp/')) {
      return new Response(JSON.stringify({
        tag: 'payRequest',
        callback: 'https://pay.example.com/callback',
        minSendable: 1_000,
        maxSendable: 10_000_000,
        allowsNostr: true,
        nostrPubkey: providerKey,
        commentAllowed: 120,
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ pr: inv100 }), { status: 200 });
  };

  const signPublic = async (draft) => ({ ...draft, id: '3'.repeat(64), pubkey: '4'.repeat(64), sig: '5'.repeat(128) });
  const signAnon = async (draft) => ({ ...draft, id: '6'.repeat(64), pubkey: '7'.repeat(64), sig: '8'.repeat(128) });

  // Public
  const pubRes = await requestTipInvoice({
    recipientPubkey: recipient,
    profile: { lud16: 'dev@pay.example.com' },
    amountSats: 100,
    relays: ['wss://relay.damus.io'],
    comment: 'Love it',
    visibility: 'public',
    signEvent: signPublic,
    signAnonymousEvent: signAnon,
    fetchImpl: mockFetch,
  });
  assert.equal(pubRes.visibility, 'public');
  assert.equal(pubRes.zapRequest?.pubkey, '4'.repeat(64));
  assert.ok(new URL(pubRes.callbackUrl).searchParams.has('nostr'));

  // Anonymous
  const anonRes = await requestTipInvoice({
    recipientPubkey: recipient,
    profile: { lud16: 'dev@pay.example.com' },
    amountSats: 100,
    relays: ['wss://relay.damus.io'],
    visibility: 'anonymous',
    signEvent: signPublic,
    signAnonymousEvent: signAnon,
    fetchImpl: mockFetch,
  });
  assert.equal(anonRes.visibility, 'anonymous');
  assert.equal(anonRes.zapRequest?.pubkey, '7'.repeat(64));
  assert.ok(anonRes.zapRequest?.tags.some((t) => t[0] === 'anon'));

  // Direct (no nostr event)
  const directRes = await requestTipInvoice({
    recipientPubkey: recipient,
    profile: { lud16: 'dev@pay.example.com' },
    amountSats: 100,
    comment: 'Coffee',
    visibility: 'direct',
    signEvent: signPublic,
    signAnonymousEvent: signAnon,
    fetchImpl: mockFetch,
  });
  assert.equal(directRes.visibility, 'direct');
  assert.equal(directRes.zapRequest, null);
  assert.equal(new URL(directRes.callbackUrl).searchParams.has('nostr'), false);
  assert.equal(new URL(directRes.callbackUrl).searchParams.get('comment'), 'Coffee');

  // Mismatched invoice amount rejected
  await assert.rejects(
    requestTipInvoice({
      recipientPubkey: recipient,
      profile: { lud16: 'dev@pay.example.com' },
      amountSats: 100,
      visibility: 'direct',
      fetchImpl: async (url) => {
        if (String(url).includes('/.well-known/lnurlp/')) {
          return new Response(JSON.stringify({
            tag: 'payRequest',
            callback: 'https://pay.example.com/callback',
            minSendable: 1_000,
            maxSendable: 10_000_000,
          }), { status: 200 });
        }
        return new Response(JSON.stringify({ pr: invWrong }), { status: 200 });
      },
    }),
    /does not match/,
  );
});

test('parseTipReceipt and summarizeTipReceipts deduplicate, filter targets, and tally totals', () => {
  const recipient = 'a'.repeat(64);
  const sender = 'b'.repeat(64);
  const coord = `30078:${recipient}:tetris`;
  const inv50 = makeBolt11('500n'); // 50 sats
  const inv100 = makeBolt11('1u'); // 100 sats

  const r1 = {
    id: '1'.repeat(64),
    kind: 9735,
    pubkey: 'f'.repeat(64),
    created_at: 1000,
    tags: [
      ['p', recipient],
      ['a', coord],
      ['bolt11', inv50],
      ['description', JSON.stringify({
        kind: 9734,
        pubkey: sender,
        content: 'Nice game!',
        tags: [['p', recipient], ['a', coord], ['amount', '50000']],
      })],
    ],
  };
  const r2 = {
    id: '2'.repeat(64),
    kind: 9735,
    pubkey: 'f'.repeat(64),
    created_at: 1050,
    tags: [
      ['p', recipient],
      ['a', coord],
      ['bolt11', inv100],
      ['description', JSON.stringify({
        kind: 9734,
        pubkey: 'c'.repeat(64),
        content: '',
        tags: [['p', recipient], ['a', coord], ['amount', '100000'], ['anon', '']],
      })],
    ],
  };
  const forgedAmount = {
    id: '3'.repeat(64),
    kind: 9735,
    pubkey: 'f'.repeat(64),
    created_at: 1100,
    tags: [
      ['p', recipient],
      ['a', coord],
      ['bolt11', inv50],
      ['description', JSON.stringify({
        kind: 9734,
        pubkey: sender,
        content: 'Mismatch',
        tags: [['p', recipient], ['a', coord], ['amount', '999000']],
      })],
    ],
  };

  const summary = summarizeTipReceipts([r1, r1, r2, forgedAmount], {
    recipientPubkey: recipient,
    eventCoordinate: coord,
  });
  assert.equal(summary.tipCount, 2);
  assert.equal(summary.totalSats, 150);
  assert.equal(summary.receipts[0]?.anonymous, true);
  assert.equal(summary.receipts[1]?.comment, 'Nice game!');
  assert.equal(parseTipReceipt(r1, { eventCoordinate: '30078:' + recipient + ':other' }), null);

  const filter = createTipReceiptFilter({ eventCoordinate: coord, limit: 50 });
  assert.deepEqual(filter, { kinds: [9735], '#a': [coord], limit: 50 });
});

test('fiat-first formatting and presets work cleanly', () => {
  const rates = { SAT: 100_000_000, BTC: 1, USD: 100_000, EUR: 90_000, GBP: 80_000, CAD: 135_000, AUD: 150_000, JPY: 15_000_000, CHF: 88_000 };
  assert.deepEqual(tipPresetsForCurrency('USD'), [0.1, 0.5, 1, 5, 10, 25]);
  assert.deepEqual(tipPresetsForCurrency('SAT'), [21, 100, 500, 1000, 5000, 10000]);
  assert.equal(formatCompactSats(1500), '1.5K');
  assert.equal(formatTipBadge(1000, 'USD', rates, { locale: 'en-US' }), '$1.00');
  assert.equal(formatTipBadge(1, 'USD', rates, { locale: 'en-US' }), '1 sats');
  assert.equal(formatTipBadge(250, 'SAT', null), '250 sats');
});

test('encodeQrMatrix and encodeQrSvgPath produce valid QR symbols for Lightning invoices', () => {
  const longInvoice = `LIGHTNING:${makeBolt11('210n').toUpperCase()}`;
  const matrix = encodeQrMatrix(longInvoice);
  assert.ok(matrix);
  assert.ok(matrix.version >= 6 && matrix.version <= 20);
  assert.equal(matrix.modules.length, matrix.size * matrix.size);

  const svg = encodeQrSvgPath(longInvoice, 3);
  assert.ok(svg);
  assert.equal(svg.size, matrix.size + 6);
  assert.ok(svg.path.startsWith('M'));

  // TipModal and TipButton compile with zero Svelte 5 warnings and use Tip terminology
  for (const file of ['./TipModal.svelte', './TipButton.svelte']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    const clientOut = compile(src, { filename: file, generate: 'client' });
    assert.deepEqual(clientOut.warnings, [], `${file} client warnings`);
    const serverOut = compile(src, { filename: file, generate: 'server' });
    assert.deepEqual(serverOut.warnings, [], `${file} server warnings`);
  }
  const modalSrc = readFileSync(new URL('./TipModal.svelte', import.meta.url), 'utf8');
  assert.ok(modalSrc.includes("verb = 'Tip'"));
  assert.ok(modalSrc.includes("currency = 'USD'"));
  assert.ok(modalSrc.includes('tip-visibility-anonymous'));
  assert.ok(modalSrc.includes('tip-visibility-direct'));
  assert.ok(modalSrc.includes('align-items: start;'), 'TipModal backdrop should anchor top edge to prevent vertical shifts');
  assert.ok(modalSrc.includes('box-sizing: border-box;'), 'TipModal dialog should use border-box sizing');
  assert.ok(modalSrc.includes('class="iris-tip-avatar"'), 'TipModal should reserve a fixed avatar slot');
  assert.ok(modalSrc.includes('class="iris-tip-unit-ghost"'), 'TipModal unit toggle should reserve stable width across currencies');
  assert.ok(modalSrc.includes('Checking Iris Wallet'), 'TipModal should reserve the shared wallet row while balance loads');
});
