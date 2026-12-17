import assert from 'node:assert/strict';
import test from 'node:test';
import * as nip19 from 'nostr-tools/nip19';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { SECRET_KEY_NAME_ERROR, containsSecretKey, parseAccountKeyInput } from './signers.ts';

test('parseAccountKeyInput parses nsec, npub, nprofile, nostr: URIs, and hex keys', () => {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk).toLowerCase();
  const nsec = nip19.nsecEncode(sk);
  const npub = nip19.npubEncode(pk);
  const nprofile = nip19.nprofileEncode({ pubkey: pk, relays: ['wss://relay.example'] });
  const skHex = Buffer.from(sk).toString('hex');

  const parsedNsec = parseAccountKeyInput(nsec);
  assert.ok(parsedNsec && parsedNsec.kind === 'secret');
  assert.equal(parsedNsec.pubkey, pk);
  assert.equal(parsedNsec.npub, npub);
  assert.equal(parsedNsec.nsec, nsec);

  const parsedNsecUri = parseAccountKeyInput(`nostr:${nsec}`);
  assert.ok(parsedNsecUri && parsedNsecUri.kind === 'secret');
  assert.equal(parsedNsecUri.pubkey, pk);

  const parsedNpub = parseAccountKeyInput(npub);
  assert.ok(parsedNpub && parsedNpub.kind === 'public');
  assert.equal(parsedNpub.pubkey, pk);
  assert.equal(parsedNpub.npub, npub);

  const parsedNprofile = parseAccountKeyInput(`nostr:${nprofile}`);
  assert.ok(parsedNprofile && parsedNprofile.kind === 'public');
  assert.equal(parsedNprofile.pubkey, pk);
  assert.equal(parsedNprofile.npub, npub);

  // Default hexMode when both secret and public keys are allowed is 'public' (safer for pasted hex pubkeys).
  const parsedHexDefault = parseAccountKeyInput(pk);
  assert.ok(parsedHexDefault && parsedHexDefault.kind === 'public');
  assert.equal(parsedHexDefault.pubkey, pk);

  // Explicit secret hexMode or secret-only mode treats 64-char hex as a secret key.
  const parsedHexSecret = parseAccountKeyInput(skHex, { hexMode: 'secret' });
  assert.ok(parsedHexSecret && parsedHexSecret.kind === 'secret');
  assert.equal(parsedHexSecret.pubkey, pk);
  assert.equal(parsedHexSecret.nsec, nsec);

  const parsedSecretOnly = parseAccountKeyInput(skHex, { allowPublicKey: false });
  assert.ok(parsedSecretOnly && parsedSecretOnly.kind === 'secret');
  assert.equal(parsedSecretOnly.pubkey, pk);

  // Disabling secret or public keys rejects the disallowed kind.
  assert.equal(parseAccountKeyInput(nsec, { allowSecretKey: false }), null);
  assert.equal(parseAccountKeyInput(npub, { allowPublicKey: false }), null);
  assert.equal(parseAccountKeyInput('not-a-key'), null);
  assert.equal(parseAccountKeyInput(''), null);
  assert.equal(parseAccountKeyInput('0'.repeat(64), { hexMode: 'secret' }), null);

  assert.equal(containsSecretKey(nsec), true);
  assert.equal(containsSecretKey(`nostr:${nsec}`), true);
  assert.equal(containsSecretKey('ncryptsec1example'), true);
  assert.equal(containsSecretKey(skHex), true);
  assert.equal(containsSecretKey(npub), false);
  assert.equal(containsSecretKey('Alice'), false);
  assert.match(SECRET_KEY_NAME_ERROR, /not a secret key/i);
});
