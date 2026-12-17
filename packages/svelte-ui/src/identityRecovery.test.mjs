import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compile } from 'svelte/compiler';
import {
  IDENTITY_RECOVERY_METHODS,
  identityRecoveryRequestHasInput,
  normalizeIdentityCreateRequest,
  normalizeIdentityRecoveryRequest,
  shouldAutoSubmitRecoveryNsec,
} from '../dist/identityRecovery.js';

const panelSource = readFileSync(new URL('./IdentityRecoveryPanel.svelte', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('IdentityRecoveryPanel is exported as a shared Svelte UI component', () => {
  assert.deepEqual(packageJson.exports['./IdentityRecoveryPanel.svelte'], {
    svelte: './src/IdentityRecoveryPanel.svelte',
    default: './src/IdentityRecoveryPanel.svelte',
  });
});

test('identity recovery methods cover supported recovery options', () => {
  assert.deepEqual(IDENTITY_RECOVERY_METHODS.map((method) => method.id), [
    'nip07',
    'seed_phrase',
    'nip46',
    'nsec',
  ]);
  assert.deepEqual(IDENTITY_RECOVERY_METHODS.map((method) => method.label), [
    'Browser extension',
    'Seed phrase',
    'Link device',
    'Secret key',
  ]);
  assert.ok(IDENTITY_RECOVERY_METHODS.some((method) => method.icon === 'i-lucide-key-round'));
  assert.ok(IDENTITY_RECOVERY_METHODS.some((method) => method.icon === 'i-lucide-link'));
  assert.match(panelSource, /IDENTITY_RECOVERY_METHODS/);
  assert.match(panelSource, /methods/);
  assert.match(panelSource, /initialRequest/);
  assert.match(panelSource, /autoSubmitInitial/);
  assert.match(panelSource, /shouldAutoSubmit/);
  assert.match(panelSource, /showCreateNew/);
  assert.match(panelSource, /showCreateNewName/);
  assert.match(panelSource, /identity-create-name/);
  assert.match(panelSource, /onCreateNew/);
  assert.match(panelSource, /selected === 'nip07'/);
  assert.match(panelSource, /selected = null/);
});

test('identity create requests normalize optional profile names and reject secret keys', () => {
  assert.deepEqual(normalizeIdentityCreateRequest({ name: '  Ada Lovelace  ' }), {
    name: 'Ada Lovelace',
  });
  assert.deepEqual(normalizeIdentityCreateRequest({ name: '   ' }), {});
  assert.deepEqual(normalizeIdentityCreateRequest(), {});
  assert.throws(
    () => normalizeIdentityCreateRequest({ name: 'nsec14w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4s5l3rd9' }),
    /not a secret key/i,
  );
  assert.throws(
    () => normalizeIdentityCreateRequest({ name: 'ncryptsec1qgg9947rlpvke7h2' }),
    /not a secret key/i,
  );
  assert.throws(
    () => normalizeIdentityCreateRequest({ name: 'ab'.repeat(32) }),
    /not a secret key/i,
  );
  assert.match(panelSource, /onpaste=\{handleCreateNamePaste\}/);
  assert.match(panelSource, /oninput=\{handleCreateNameInput\}/);
  assert.match(panelSource, /shouldAutoSubmitRecoveryNsec/);
  assert.equal(
    shouldAutoSubmitRecoveryNsec({
      method: 'nsec',
      nsec: 'nsec14w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4s5l3rd9',
    }),
    true,
  );
  assert.equal(
    shouldAutoSubmitRecoveryNsec({ method: 'nsec', nsec: 'nsec1short' }),
    false,
  );
  const compiled = compile(panelSource, { filename: 'IdentityRecoveryPanel.svelte', runes: true });
  assert.ok(compiled.js.code.length > 0);
});

test('IdentityRecoveryPanel can hide the optional NIP-46 relay input', () => {
  assert.match(panelSource, /showNip46Relay/);
  assert.match(panelSource, /\{#if showNip46Relay\}/);
  assert.match(panelSource, /showNip46Relay && nip46Relay/);
});

test('identity recovery requests normalize credentials without long-lived signer state', () => {
  assert.deepEqual(normalizeIdentityRecoveryRequest({
    method: 'seed_phrase',
    seedWords: '  ABANDON   ABANDON  ',
    seedPassphrase: ' extra ',
  }), {
    method: 'seed_phrase',
    seedWords: 'abandon abandon',
    seedPassphrase: ' extra ',
  });
  assert.equal(identityRecoveryRequestHasInput({ method: 'nip07' }), true);
  assert.equal(identityRecoveryRequestHasInput({ method: 'nsec', nsec: '' }), false);
});
