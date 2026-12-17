import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SECRET_KEY_NAME_ERROR,
  classifyImmediateKeyInput,
  containsSecretKey,
  isImmediateKeyInput,
  isValidHexKey,
  isValidNpub,
  isValidNsec,
  sanitizeAuthErrorMessage,
  validateProfileNameInput,
} from './authInput.ts';

const VALID_NSEC = 'nsec14w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4s5l3rd9';
const VALID_NSEC_ONE = 'nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsmhltgl';
const VALID_NPUB = 'npub1424242424242424242424242424242424242424242424242424qamrcaj';
const INVALID_NSEC_CHECKSUM = 'nsec14w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4s5l3rd0';
const SECP256K1_ORDER_HEX = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141';
const SECP256K1_MAX_SCALAR_HEX = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140';

test('containsSecretKey catches full, partial, prefixed, encrypted, and 64-hex secrets without false positives', () => {
  assert.equal(containsSecretKey(VALID_NSEC), true);
  assert.equal(containsSecretKey(VALID_NSEC.toUpperCase()), true);
  assert.equal(containsSecretKey(`nostr:${VALID_NSEC}`), true);
  assert.equal(containsSecretKey(VALID_NSEC.slice(0, 20)), true);
  assert.equal(containsSecretKey('nsec1'), true);
  assert.equal(containsSecretKey('my key nsec1abc'), true);
  assert.equal(containsSecretKey('ncryptsec1qgg9947rlpvke7h2'), true);
  assert.equal(containsSecretKey('a'.repeat(64)), true);
  assert.equal(containsSecretKey(`  ${'ab'.repeat(32)}  `), true);

  assert.equal(containsSecretKey(''), false);
  assert.equal(containsSecretKey('Alice'), false);
  assert.equal(containsSecretKey('Martti Malmi'), false);
  assert.equal(containsSecretKey(VALID_NPUB), false);
  assert.equal(containsSecretKey('a'.repeat(63)), false);
  assert.equal(containsSecretKey('a'.repeat(65)), false);
  assert.equal(containsSecretKey(null), false);

  assert.equal(validateProfileNameInput(VALID_NSEC), SECRET_KEY_NAME_ERROR);
  assert.equal(validateProfileNameInput('Alice'), null);
});

test('isValidNsec, isValidNpub, and isValidHexKey enforce checksum and secp256k1 scalar bounds', () => {
  assert.equal(isValidNsec(VALID_NSEC), true);
  assert.equal(isValidNsec(VALID_NSEC_ONE), true);
  assert.equal(isValidNsec(`nostr:${VALID_NSEC}`), true);
  assert.equal(isValidNsec(VALID_NSEC.toUpperCase()), true);
  assert.equal(isValidNsec(`Nsec1${VALID_NSEC.slice(5)}`), false);
  assert.equal(isValidNsec(INVALID_NSEC_CHECKSUM), false);
  assert.equal(isValidNsec(VALID_NSEC.slice(0, 62)), false);
  assert.equal(isValidNsec(VALID_NPUB), false);

  assert.equal(isValidNpub(VALID_NPUB), true);
  assert.equal(isValidNpub(`nostr:${VALID_NPUB}`), true);
  assert.equal(isValidNpub(VALID_NSEC), false);

  assert.equal(isValidHexKey('0'.repeat(64), 'secret'), false);
  assert.equal(isValidHexKey(SECP256K1_ORDER_HEX, 'secret'), false);
  assert.equal(isValidHexKey(SECP256K1_MAX_SCALAR_HEX, 'secret'), true);
  assert.equal(isValidHexKey('0'.repeat(64), 'public'), true);
  assert.equal(isValidHexKey('g'.repeat(64), 'public'), false);
});

test('classifyImmediateKeyInput matches only complete valid keys according to options', () => {
  assert.equal(classifyImmediateKeyInput(VALID_NSEC), 'secret');
  assert.equal(classifyImmediateKeyInput(`  nostr:${VALID_NSEC}  `), 'secret');
  assert.equal(classifyImmediateKeyInput(VALID_NPUB), null);
  assert.equal(classifyImmediateKeyInput(VALID_NPUB, { allowPublicKey: true }), 'public');

  const validHex = 'ab'.repeat(32);
  assert.equal(classifyImmediateKeyInput(validHex), 'secret');
  assert.equal(classifyImmediateKeyInput(validHex, { allowHexKey: false }), null);
  assert.equal(classifyImmediateKeyInput(validHex, { allowPublicKey: true }), 'public');
  assert.equal(classifyImmediateKeyInput(validHex, { allowPublicKey: true, hexMode: 'secret' }), 'secret');

  assert.equal(isImmediateKeyInput(INVALID_NSEC_CHECKSUM), false);
  assert.equal(isImmediateKeyInput('bunker://abc?relay=wss://relay.example'), false);
  assert.equal(isImmediateKeyInput(''), false);
});

test('sanitizeAuthErrorMessage never echoes secret keys in error text', () => {
  assert.equal(
    sanitizeAuthErrorMessage(new Error(`Invalid ${VALID_NSEC}`), 'Enter a valid secret key.'),
    'Enter a valid secret key.',
  );
  assert.equal(
    sanitizeAuthErrorMessage(new Error('Network offline'), 'Fallback'),
    'Network offline',
  );
  assert.equal(sanitizeAuthErrorMessage(null, 'Fallback'), 'Fallback');
});
