import assert from 'node:assert/strict';
import test from 'node:test';
import * as nip19 from 'nostr-tools/nip19';
import {
  buildContentReferenceTags,
  buildHashtreeAttachmentUrl,
  countNostrProfileMentions,
  createNoteEmbedFromImeta,
  createNoteEmbedFromUrl,
  decodeBlurhash,
  decodeNip19Public,
  detectYouTubeEmbedUrl,
  encodeNote,
  encodeNpub,
  extractCustomEmojiMap,
  extractCustomEmojiTags,
  extractMentionedPubkeys,
  extractReactionDisplay,
  findNostrReferenceMatches,
  formatLinkLabel,
  isValidBlurhash,
  parseHashAddressedMediaUrl,
  parseHashtreeAttachment,
  parseImetaDim,
  parseNostrEntityInput,
  parseNostrProfileInput,
  shortenNostrBech32,
  stripNostrReferencePrefix,
  stripNostrReferences,
  tokenizeNostrContent,
  trimUrlTrailingPunctuation,
  usedCustomEmojiTags,
} from './dist/index.js';

const ALICE_HEX = 'a'.repeat(64);
const BOB_HEX = 'b'.repeat(64);
const EVENT_HEX = '1'.repeat(64);
const ALICE_NPUB = nip19.npubEncode(ALICE_HEX);
const BOB_NPUB = nip19.npubEncode(BOB_HEX);
const ALICE_NPROFILE = nip19.nprofileEncode({
  pubkey: ALICE_HEX,
  relays: ['wss://relay.example.com'],
});
const NOTE_REF = nip19.noteEncode(EVENT_HEX);
const NEVENT_REF = nip19.neventEncode({
  id: EVENT_HEX,
  relays: ['wss://relay.example.com'],
  author: ALICE_HEX,
  kind: 1,
});
const NADDR_REF = nip19.naddrEncode({
  kind: 30023,
  pubkey: BOB_HEX,
  identifier: 'hello-nostr',
  relays: ['wss://relay.example.com'],
});
const NSEC_REF = nip19.nsecEncode(new Uint8Array(32).fill(7));

test('bech32 codec matches nostr-tools across all public NIP-19 types and rejects nsec/invalid inputs', () => {
  assert.equal(encodeNpub(ALICE_HEX), ALICE_NPUB);
  assert.equal(encodeNote(EVENT_HEX), NOTE_REF);

  assert.deepEqual(decodeNip19Public(ALICE_NPUB), {
    type: 'npub',
    pubkey: ALICE_HEX,
    bech32: ALICE_NPUB,
  });
  assert.deepEqual(decodeNip19Public(ALICE_NPUB.toUpperCase()), {
    type: 'npub',
    pubkey: ALICE_HEX,
    bech32: ALICE_NPUB,
  });
  assert.deepEqual(decodeNip19Public(ALICE_NPROFILE), {
    type: 'nprofile',
    pubkey: ALICE_HEX,
    relays: ['wss://relay.example.com'],
    bech32: ALICE_NPROFILE,
  });
  assert.deepEqual(decodeNip19Public(NOTE_REF), {
    type: 'note',
    id: EVENT_HEX,
    bech32: NOTE_REF,
  });
  assert.deepEqual(decodeNip19Public(NEVENT_REF), {
    type: 'nevent',
    id: EVENT_HEX,
    relays: ['wss://relay.example.com'],
    author: ALICE_HEX,
    kind: 1,
    bech32: NEVENT_REF,
  });
  assert.deepEqual(decodeNip19Public(NADDR_REF), {
    type: 'naddr',
    identifier: 'hello-nostr',
    pubkey: BOB_HEX,
    kind: 30023,
    relays: ['wss://relay.example.com'],
    bech32: NADDR_REF,
  });

  // Never decode nsec, mixed-case, or corrupted checksums
  assert.equal(decodeNip19Public(NSEC_REF), null);
  assert.equal(decodeNip19Public('Npub1' + ALICE_NPUB.slice(5)), null);
  assert.equal(decodeNip19Public(ALICE_NPUB.slice(0, -1) + (ALICE_NPUB.endsWith('q') ? 'p' : 'q')), null);
});

test('stripNostrReferencePrefix and direct input parsers handle nostr:, web+nostr:, and @ mentions', () => {
  assert.equal(stripNostrReferencePrefix(`@${ALICE_NPUB}`), ALICE_NPUB);
  assert.equal(stripNostrReferencePrefix(`nostr:${ALICE_NPUB}`), ALICE_NPUB);
  assert.equal(stripNostrReferencePrefix(`NOSTR:@${ALICE_NPUB}`), ALICE_NPUB);
  assert.equal(stripNostrReferencePrefix(`web+nostr:${ALICE_NPROFILE}`), ALICE_NPROFILE);
  assert.equal(stripNostrReferencePrefix(`@${NOTE_REF}`), NOTE_REF);
  assert.equal(stripNostrReferencePrefix('@alice'), '@alice');

  assert.deepEqual(parseNostrProfileInput(`@${ALICE_NPUB}`), {
    pubkey: ALICE_HEX,
    npub: ALICE_NPUB,
  });
  assert.deepEqual(parseNostrProfileInput(`@${ALICE_NPROFILE}`), {
    pubkey: ALICE_HEX,
    npub: ALICE_NPUB,
    relays: ['wss://relay.example.com'],
  });
  assert.deepEqual(parseNostrProfileInput(ALICE_HEX.toUpperCase()), {
    pubkey: ALICE_HEX,
    npub: ALICE_NPUB,
  });
  assert.equal(parseNostrProfileInput(`@${NOTE_REF}`), null);

  assert.equal(parseNostrEntityInput(`@${NEVENT_REF}`)?.type, 'nevent');
  assert.equal(parseNostrEntityInput(`nostr:${NADDR_REF}`)?.type, 'naddr');
});

test('findNostrReferenceMatches handles @npub, @nprofile, nostr:, punctuation, emojis, and excludes emails/URLs', () => {
  const text = [
    `gm @${ALICE_NPUB}, cc (@${BOB_NPUB})!`,
    `💍@${ALICE_NPROFILE} and nostr:${NOTE_REF}`,
    `email user@${ALICE_NPUB} url https://iris.to/@${BOB_NPUB} extended @${ALICE_NPUB}xyz`,
    `invalid @npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq`,
  ].join(' ');

  const matches = findNostrReferenceMatches(text);
  assert.deepEqual(
    matches.map((m) => ({ prefix: m.prefix, kind: m.kind, type: m.decoded.type, bech32: m.bech32 })),
    [
      { prefix: '@', kind: 'mention', type: 'npub', bech32: ALICE_NPUB },
      { prefix: '@', kind: 'mention', type: 'npub', bech32: BOB_NPUB },
      { prefix: '@', kind: 'mention', type: 'nprofile', bech32: ALICE_NPROFILE },
      { prefix: 'nostr:', kind: 'event-ref', type: 'note', bech32: NOTE_REF },
    ],
  );

  // Bare references stay ignored by default and work when opted in without leaving stray '@'
  assert.equal(findNostrReferenceMatches(`my key is ${ALICE_NPUB}`).length, 0);
  const bareAndAt = findNostrReferenceMatches(`hi @${ALICE_NPUB} and ${BOB_NPUB}`, { allowBare: true });
  assert.deepEqual(
    bareAndAt.map((m) => ({ raw: m.raw, prefix: m.prefix, pubkey: m.decoded.type === 'npub' ? m.decoded.pubkey : '' })),
    [
      { raw: `@${ALICE_NPUB}`, prefix: '@', pubkey: ALICE_HEX },
      { raw: BOB_NPUB, prefix: '', pubkey: BOB_HEX },
    ],
  );
  // Email still rejected even with allowBare: true
  assert.equal(findNostrReferenceMatches(`mail user@${ALICE_NPUB}`, { allowBare: true }).length, 0);

  // CJK text immediately following @npub still matches
  const cjk = findNostrReferenceMatches(`こんにちは@${ALICE_NPUB}さん`);
  assert.equal(cjk.length, 1);
  assert.equal(cjk[0]?.raw, `@${ALICE_NPUB}`);
});

test('extractMentionedPubkeys, buildContentReferenceTags, stripNostrReferences, and countNostrProfileMentions', () => {
  const content = `Hey @${ALICE_NPUB} check nostr:${NEVENT_REF} and @${NADDR_REF}`;
  assert.deepEqual(extractMentionedPubkeys(content), [ALICE_HEX]);

  const tags = buildContentReferenceTags(content, [['t', 'nostr']]);
  assert.deepEqual(tags, [
    ['t', 'nostr'],
    ['p', ALICE_HEX],
    ['q', EVENT_HEX, 'wss://relay.example.com', ALICE_HEX],
    ['q', `30023:${BOB_HEX}:hello-nostr`, 'wss://relay.example.com'],
    ['p', BOB_HEX],
  ]);

  assert.equal(
    stripNostrReferences(`gm @${ALICE_NPUB} and nostr:${BOB_NPUB}!`).replace(/\s+/g, ' ').trim(),
    'gm and !',
  );
  assert.equal(
    countNostrProfileMentions(`@${ALICE_NPUB} nostr:${BOB_NPUB} user@${ALICE_NPUB} https://iris.to/@${ALICE_NPUB}`),
    2,
  );
  assert.equal(shortenNostrBech32(NOTE_REF, 10, 6), `${NOTE_REF.slice(0, 10)}…${NOTE_REF.slice(-6)}`);
});

test('tokenizeNostrContent resolves URLs, @npub mentions, nostr: refs, hashtags, custom emoji, and timestamps', () => {
  const content = `Look https://en.wikipedia.org/wiki/Nostr_(protocol), @${ALICE_NPUB}! :iris: #Nostr 1:02:03`;
  const tokens = tokenizeNostrContent(content, {
    tags: [['emoji', 'iris', 'https://cdn.example/iris.png']],
    allowTimestamps: true,
  });

  assert.deepEqual(tokens, [
    { type: 'text', text: 'Look ' },
    {
      type: 'url',
      url: 'https://en.wikipedia.org/wiki/Nostr_(protocol)',
      raw: 'https://en.wikipedia.org/wiki/Nostr_(protocol)',
      embed: null,
    },
    { type: 'text', text: ', ' },
    {
      type: 'mention',
      pubkey: ALICE_HEX,
      npub: ALICE_NPUB,
      bech32: ALICE_NPUB,
      prefix: '@',
      raw: `@${ALICE_NPUB}`,
    },
    { type: 'text', text: '! ' },
    {
      type: 'emoji',
      shortcode: 'iris',
      url: 'https://cdn.example/iris.png',
      raw: ':iris:',
    },
    { type: 'text', text: ' ' },
    { type: 'hashtag', tag: 'Nostr', raw: '#Nostr' },
    { type: 'text', text: ' ' },
    { type: 'timestamp', display: '1:02:03', seconds: 3723, raw: '1:02:03' },
  ]);

  // URL containing /@npub1... stays a single URL token
  const urlTokens = tokenizeNostrContent(`See https://iris.to/@${ALICE_NPUB} now`);
  assert.deepEqual(
    urlTokens.map((t) => t.type),
    ['text', 'url', 'text'],
  );
});

test('embeds, imeta, custom emoji, reaction display, and blurhash helpers work consistently', () => {
  assert.deepEqual(trimUrlTrailingPunctuation('https://example.com/a_(b)).'), {
    url: 'https://example.com/a_(b)',
    trailing: ').',
  });
  assert.equal(formatLinkLabel('https://iris.to/'), 'iris.to');
  assert.equal(formatLinkLabel('https://www.example.com/path/', { stripWww: true }), 'example.com/path');
  assert.equal(
    detectYouTubeEmbedUrl(new URL('https://music.youtube.com/watch?v=lYBUbBu4W08&si=share123')),
    'https://www.youtube.com/embed/lYBUbBu4W08',
  );
  assert.deepEqual(parseHashtreeAttachment('htree://nhash1typed/nested/photo%20one.png'), {
    nhash: 'nhash1typed',
    path: 'nested/photo one.png',
    filename: 'photo one.png',
  });
  assert.equal(buildHashtreeAttachmentUrl('nhash1abc', 'a b.png'), 'htree://nhash1abc/a%20b.png');
  assert.equal(parseHashAddressedMediaUrl(`https://cdn.example/${'f'.repeat(64)}.webp`)?.hashHex, 'f'.repeat(64));

  const imgEmbed = createNoteEmbedFromUrl('https://cdn.example/pic.webp');
  assert.deepEqual(imgEmbed, { kind: 'image', url: 'https://cdn.example/pic.webp' });

  const blurhash = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';
  assert.equal(isValidBlurhash(blurhash), true);
  assert.equal(decodeBlurhash(blurhash, 4, 4)?.length, 64);
  assert.deepEqual(parseImetaDim('1920x1080'), { width: 1920, height: 1080 });

  const imetaEmbed = createNoteEmbedFromImeta([
    'imeta',
    `url https://origin.example/img.webp m image/webp dim 800x600 blurhash ${blurhash} x ${'c'.repeat(64)} fallback https://mirror.example/img.webp`,
  ]);
  assert.deepEqual(imetaEmbed, {
    kind: 'image',
    url: 'https://origin.example/img.webp',
    sha256: 'c'.repeat(64),
    fallbackUrls: ['https://mirror.example/img.webp'],
    blurhash,
    width: 800,
    height: 600,
  });

  const emojiTags = [
    ['emoji', 'iris', 'https://cdn.example/iris.png'],
    ['emoji', 'bad', 'javascript:alert(1)'],
  ];
  assert.equal(extractCustomEmojiTags(emojiTags).length, 1);
  assert.equal(extractCustomEmojiMap(emojiTags).get('iris'), 'https://cdn.example/iris.png');
  assert.equal(usedCustomEmojiTags('hi :iris:', emojiTags).length, 1);
  assert.deepEqual(extractReactionDisplay('+', emojiTags), { kind: 'default-like' });
  assert.deepEqual(extractReactionDisplay(':iris:', emojiTags), {
    kind: 'custom-emoji',
    shortcode: 'iris',
    url: 'https://cdn.example/iris.png',
  });
  assert.deepEqual(extractReactionDisplay('🔥', emojiTags), { kind: 'text', text: '🔥' });
});

test('decodeBlurhash matches reference spec within 1 LSB across dark, bright, and extreme DC hashes', () => {
  const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
  const decode83Ref = (s) => {
    let v = 0;
    for (let i = 0; i < s.length; i += 1) v = v * 83 + digits.indexOf(s[i]);
    return v;
  };
  const srgbToLin = (v) => {
    const f = v / 255;
    return f <= 0.04045 ? f / 12.92 : Math.pow((f + 0.055) / 1.055, 2.4);
  };
  const linToSrgb = (v) => {
    const c = Math.max(0, Math.min(1, v));
    return c <= 0.0031308
      ? Math.trunc(c * 12.92 * 255 + 0.5)
      : Math.trunc((1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255 + 0.5);
  };
  const refDecode = (hash, w, h) => {
    const sizeFlag = decode83Ref(hash[0]);
    const numY = Math.floor(sizeFlag / 9) + 1;
    const numX = (sizeFlag % 9) + 1;
    const maxVal = (decode83Ref(hash[1]) + 1) / 166;
    const colors = [];
    for (let i = 0; i < numX * numY; i += 1) {
      if (i === 0) {
        const val = decode83Ref(hash.slice(2, 6));
        colors.push([srgbToLin(val >> 16), srgbToLin((val >> 8) & 255), srgbToLin(val & 255)]);
      } else {
        const val = decode83Ref(hash.slice(4 + i * 2, 6 + i * 2));
        const sp = (q) => {
          const n = (q - 9) / 9;
          return Math.sign(n) * n * n * maxVal;
        };
        colors.push([sp(Math.floor(val / 361)), sp(Math.floor(val / 19) % 19), sp(val % 19)]);
      }
    }
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let j = 0; j < numY; j += 1) {
          for (let i = 0; i < numX; i += 1) {
            const basis = Math.cos((Math.PI * x * i) / w) * Math.cos((Math.PI * y * j) / h);
            const c = colors[i + j * numX];
            r += c[0] * basis;
            g += c[1] * basis;
            b += c[2] * basis;
          }
        }
        const p = 4 * (x + y * w);
        out[p] = linToSrgb(r);
        out[p + 1] = linToSrgb(g);
        out[p + 2] = linToSrgb(b);
        out[p + 3] = 255;
      }
    }
    return out;
  };

  for (const hash of [
    'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
    'LGF5]+Yk^6#M@-5c,1J5@[or[Q6.',
    'L00000fQfQfQfQfQfQfQfQfQfQfQ',
    'L~~~~~fQfQfQfQfQfQfQfQfQfQfQ',
    'U~TSUA~q~q~q~q~q~q~q~q~q~q~q~q~q~q~q',
  ]) {
    const actual = decodeBlurhash(hash, 16, 12);
    const expected = refDecode(hash, 16, 12);
    assert.ok(actual);
    for (let i = 0; i < expected.length; i += 1) {
      assert.ok(Math.abs(actual[i] - expected[i]) <= 1, `${hash} byte ${i}: ${actual[i]} vs ${expected[i]}`);
    }
  }
  assert.equal(decodeBlurhash('LEHV6nWB2yk8pyo0adR*.7kCMdn!', 16, 12), null);
});

test('precompiled regex scanners produce identical results across repeated calls and nested parens', () => {
  const sample = `Hi @${ALICE_NPUB} see https://example.com/a(b(c))). and nostr:${NOTE_REF} #nostr`;
  const first = tokenizeNostrContent(sample);
  const second = tokenizeNostrContent(sample);
  assert.deepEqual(second, first);
  assert.deepEqual(trimUrlTrailingPunctuation('https://example.com/a(b(c))).'), {
    url: 'https://example.com/a(b(c))',
    trailing: ').',
  });
});
