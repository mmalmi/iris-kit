import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {compile} from 'svelte/compiler';

test('the shared editor exports and compiles as a standalone Svelte 5 component', ()=>{
  const file='./PublicProfileEditor.svelte';
  const manifest=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(manifest.exports[file].svelte,'./src/PublicProfileEditor.svelte');
  const source=readFileSync(new URL(file,import.meta.url),'utf8');
  for(const generate of ['client','server']) {
    const {warnings}=compile(source,{filename:'PublicProfileEditor.svelte',generate});
    assert.deepEqual(warnings.map(w=>w.code),[]);
  }
});

test('picture and banner fields render as full-width rows with optional image upload support', ()=>{
  const source=readFileSync(new URL('./PublicProfileEditor.svelte',import.meta.url),'utf8');
  assert.match(source,/onuploadimage\?:\s*\(/);
  assert.match(source,/isImageField\s*=\s*\(key:\s*string\):\s*key is ImageField\s*=>\s*key === 'picture' \|\| key === 'banner'/);
  assert.match(source,/class="field wide"/);
  assert.match(source,/accept="image\/\*"/);
  assert.match(source,/aria-label=\{key==='picture'\?'Upload picture':'Upload banner'\}/);
});
