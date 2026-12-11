import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeSafeHref } from './safeHref.ts';

test('sanitizeSafeHref accepts safe relative and allowlisted protocol hrefs', () => {
  assert.equal(sanitizeSafeHref('#/profile'), '#/profile');
  assert.equal(sanitizeSafeHref('/settings/profile'), '/settings/profile');
  assert.equal(sanitizeSafeHref('./about'), './about');
  assert.equal(sanitizeSafeHref('?tab=1'), '?tab=1');
  assert.equal(sanitizeSafeHref('https://iris.to/u/alice'), 'https://iris.to/u/alice');
  assert.equal(sanitizeSafeHref('http://example.com'), 'http://example.com');
  assert.equal(sanitizeSafeHref('mailto:alice@example.com'), 'mailto:alice@example.com');
  assert.equal(sanitizeSafeHref('lightning:lnbc1test'), 'lightning:lnbc1test');
});

test('sanitizeSafeHref rejects scriptable schemes, control chars, and protocol-relative URLs', () => {
  assert.equal(sanitizeSafeHref('javascript:void(0)'), '');
  assert.equal(sanitizeSafeHref('\u0001javascript:void(0)'), '');
  assert.equal(sanitizeSafeHref('java\tscript:void(0)'), '');
  assert.equal(sanitizeSafeHref('java\nscript:void(0)'), '');
  assert.equal(sanitizeSafeHref('vbscript:msgbox(1)'), '');
  assert.equal(sanitizeSafeHref('data:text/html,hi'), '');
  assert.equal(sanitizeSafeHref('//evil.example/path'), '');
  assert.equal(sanitizeSafeHref('/\\evil.example/path'), '');
  assert.equal(sanitizeSafeHref('https://user:pass@example.com'), '');
  assert.equal(sanitizeSafeHref('custom-scheme:foo'), '');
});
