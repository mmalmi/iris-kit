import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compile } from 'svelte/compiler';

const switcherSource = readFileSync(new URL('./AccountSwitcher.svelte', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('AccountSwitcher is exported as a shared Svelte UI component', () => {
  assert.deepEqual(packageJson.exports['./AccountSwitcher.svelte'], {
    svelte: './src/AccountSwitcher.svelte',
    default: './src/AccountSwitcher.svelte',
  });
});

test('AccountSwitcher defaults to an add-profile label and allows custom labels', () => {
  assert.match(switcherSource, /export interface AccountSwitcherAccount/);
  assert.match(switcherSource, /inputLabel = 'Add profile'/);
  assert.match(switcherSource, /showAddForm = true/);
  assert.match(switcherSource, /\{#if showAddForm && !addFormCollapsible\}/);
  assert.match(switcherSource, /\{#if showAddForm && addFormCollapsible\}/);
  assert.match(switcherSource, /confirmRemove = false/);
  assert.match(switcherSource, /accountAvatar = undefined/);
  assert.match(switcherSource, /accountName = undefined/);
  assert.match(switcherSource, /onCreateProfile = undefined/);
  assert.match(switcherSource, /onExtensionLogin = undefined/);
  assert.match(switcherSource, /onRemoteSignerLogin = undefined/);
  assert.match(switcherSource, /sanitizeSafeHref\(account\.manageHref\)/);
  assert.match(switcherSource, /class="account-row"/);
  assert.match(switcherSource, /data-testid="account-item"/);
  assert.match(switcherSource, /imgProxy=\{false\}/);
  assert.match(switcherSource, /Current/);
  assert.match(switcherSource, /coolName\(/);
  assert.match(switcherSource, /displayedActionError/);
  assert.match(switcherSource, /classifyImmediateKeyInput/);
  assert.match(switcherSource, /effectiveAutoSubmitKey/);
  assert.doesNotMatch(switcherSource, /placeholder=/);
  const compiled = compile(switcherSource, { filename: 'AccountSwitcher.svelte', runes: true });
  assert.ok(compiled.js.code.length > 0);
});
