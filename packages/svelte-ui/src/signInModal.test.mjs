import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compile } from 'svelte/compiler';

const modalSource = readFileSync(new URL('./SignInModal.svelte', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('SignInModal and authInput are exported from @iris/svelte-ui', () => {
  assert.deepEqual(packageJson.exports['./SignInModal.svelte'], {
    svelte: './src/SignInModal.svelte',
    default: './src/SignInModal.svelte',
  });
  assert.deepEqual(packageJson.exports['./authInput'], {
    types: './src/authInput.ts',
    default: './dist/authInput.js',
  });
});

test('SignInModal rejects secret keys in the sign-up name field without pre-filling Sign in', () => {
  assert.match(modalSource, /onpaste=\{handleNamePaste\}/);
  assert.match(modalSource, /oninput=\{handleNameInput\}/);
  assert.match(modalSource, /if \(containsSecretKey\(pasted\)\)/);
  assert.match(modalSource, /event\.preventDefault\(\)/);
  assert.match(modalSource, /rejectSecretKeyInName\(\)/);
  assert.match(modalSource, /if \(containsSecretKey\(nameValue\)\)/);
  assert.match(modalSource, /function switchMode\(/);
  assert.match(modalSource, /clearSecrets\(\)/);
  // Must never copy nameValue or pasted secret into keyInput
  assert.doesNotMatch(modalSource, /keyInput\s*=\s*(?:pasted|nameValue)/);
});

test('SignInModal logs in immediately when the password key input is filled with a valid key', () => {
  assert.match(modalSource, /type="password"/);
  assert.match(modalSource, /classifyImmediateKeyInput\(trimmed/);
  assert.match(modalSource, /maybeAutoSubmitKey\(val\)/);
  assert.match(modalSource, /maybeAutoSubmitKey\(keyInput\)/);
  assert.match(modalSource, /attemptedAutoKey = trimmed/);
});

test('SignInModal makes Already have a profile? and Sign in point to the exact same target', () => {
  const createFooterMatch = modalSource.match(
    /\{#if showSignInFooter\}([\s\S]*?)\{\/if\}/,
  );
  assert.ok(createFooterMatch, 'expected sign-in footer block');
  const footer = createFooterMatch[1];
  // Both elements share safeSignInHref in href mode
  const hrefMatches = footer.match(/href=\{safeSignInHref\}/g) ?? [];
  assert.equal(hrefMatches.length, 2);
  // Both elements share switchMode('sign-in') in button mode
  const switchMatches = footer.match(/onclick=\{\(\) => void switchMode\('sign-in'\)\}/g) ?? [];
  assert.equal(switchMatches.length, 2);
  assert.match(footer, /alreadyHaveAccountLabel/);
  assert.match(footer, /signInSwitchLabel/);

  // Symmetric check for Don't have a profile? and Create a profile
  const signInFooterMatch = modalSource.match(
    /\{#if showCreateFooter\}([\s\S]*?)\{\/if\}/,
  );
  assert.ok(signInFooterMatch, 'expected create-profile footer block');
  const signInFooter = signInFooterMatch[1];
  assert.equal((signInFooter.match(/href=\{safeCreateProfileHref\}/g) ?? []).length, 2);
  assert.equal((signInFooter.match(/onclick=\{\(\) => void switchMode\('create-profile'\)\}/g) ?? []).length, 2);
});

test('SignInModal compiles cleanly with Svelte 5 runes', () => {
  const compiled = compile(modalSource, { filename: 'SignInModal.svelte', runes: true });
  assert.ok(compiled.js.code.length > 0);
  assert.deepEqual(compiled.warnings, []);
});
