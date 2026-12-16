import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('extension ships the same note renderer as the site (run npm run sync-ext)', () => {
  assert.equal(read('extension/note.js'), read('public/note.js'));
  assert.equal(read('extension/note.css'), read('public/note.css'));
});

test('extension asks for host permissions only', () => {
  const m = JSON.parse(read('extension/manifest.json'));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.permissions, undefined);
  assert.deepEqual(m.host_permissions, ['https://trade-notes.fly.dev/*']);
});

test('renderer never assigns innerHTML (untrusted post text)', () => {
  for (const f of ['public/note.js', 'public/app.js', 'extension/content.js', 'extension/background.js', 'extension/options.js']) {
    assert.doesNotMatch(read(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, f);
  }
});

test('no "receipt" wording in the UI, extension or README', () => {
  for (const f of ['public/index.html', 'public/app.js', 'public/note.js', 'extension/manifest.json', 'extension/content.js', 'extension/options.html', 'README.md']) {
    assert.doesNotMatch(read(f), /receipt/i, f);
  }
});
