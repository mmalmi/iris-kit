import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSharedLoginVault } from '../../../packages/identity/src/sharedLogin.ts';
import { readProfile, saveProfile, removeProfile } from '../src/profiles.ts';

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

async function fixture() {
  let accounts = [];
  const vault = createSharedLoginVault({
    readAll: async () => accounts,
    writeAll: async next => { accounts = next; },
  });
  const { pubkey } = await vault.createIdentity();
  const sign = (fields, created_at = 100, kind = 0) => vault.signEventForPubkey(pubkey, {
    kind, created_at, tags: [], content: JSON.stringify(fields),
  });
  return { pubkey, sign, cache: storage() };
}

test('cache accepts only the expected account’s signed profile and keeps just display fields', async () => {
  const { pubkey, sign, cache } = await fixture();
  const picture = 'https://example.com/avatar.png';
  const event = await sign({ name: 'alias', display_name: ' Ada ', picture, about: 'other metadata' });
  assert.equal(saveProfile('2'.repeat(64), event, cache), false);
  assert.equal(saveProfile(pubkey, await sign({ name: 'Note' }, 101, 1), cache), false);
  assert.equal(saveProfile(pubkey, { ...event, content: '{"name":"Forged"}' }, cache), false);
  assert.equal(readProfile(pubkey, cache), null);
  assert.equal(saveProfile(pubkey, event, cache), true);
  assert.deepEqual(readProfile(pubkey, cache), { id: event.id, created_at: 100, name: 'Ada', picture });
  assert.equal(saveProfile(pubkey, event, cache), false);
  assert.equal(saveProfile(pubkey, await sign({ name: 'Older' }, 99), cache), false);
  assert.equal(readProfile(pubkey, cache).name, 'Ada');
  removeProfile(pubkey, cache);
  assert.equal(readProfile(pubkey, cache), null);
});

test('same-second conflicts use the lower event id and a newer profile can remove its picture', async () => {
  const { pubkey, sign, cache } = await fixture();
  const versions = [await sign({ name: 'Ada' }), await sign({ name: 'Bob' })].sort((a,b) => a.id.localeCompare(b.id));
  assert.equal(saveProfile(pubkey, versions[1], cache), true);
  assert.equal(saveProfile(pubkey, versions[0], cache), true);
  assert.equal(saveProfile(pubkey, versions[1], cache), false);
  assert.equal(saveProfile(pubkey, await sign({ picture: 'https://example.com/avatar.png' }, 101), cache), true);
  assert.equal(saveProfile(pubkey, await sign({}, 102), cache), true);
  assert.equal(readProfile(pubkey, cache).picture, undefined);
  assert.equal(readProfile(pubkey, cache).name, undefined);
});

test('invalid images and unavailable storage do not break profile display', async () => {
  const { pubkey, sign, cache } = await fixture();
  let time = 10;
  for (const picture of ['data:image/svg+xml,bad', 'javascript:void(0)', '/bridge', 'https://user:pass@example.org/img']) {
    assert.equal(saveProfile(pubkey, await sign({ name: 'Iris', picture }, time++), cache), true);
    assert.equal(readProfile(pubkey, cache).picture, undefined);
  }
  const unavailable = { getItem() { throw Error('disabled'); }, setItem() { throw Error('quota'); } };
  assert.equal(saveProfile(pubkey, await sign({ name: 'Iris' }), unavailable), false);
  assert.equal(readProfile(pubkey, unavailable), null);
});
