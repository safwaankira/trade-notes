import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseStatusUrl, statusIdOf, traderMatchesHandle, findTraderByHandle } from '../src/urls.js';

test('parses x.com and twitter.com status URLs', () => {
  assert.deepEqual(parseStatusUrl('https://x.com/FrancisCashFlow/status/2133217805667311848'), { handle: 'FrancisCashFlow', statusId: '2133217805667311848' });
  assert.deepEqual(parseStatusUrl('https://twitter.com/jimcramer/status/2133200000000000000?s=20'), { handle: 'jimcramer', statusId: '2133200000000000000' });
  assert.deepEqual(parseStatusUrl('x.com/a_b/status/1234567890/photo/1'), { handle: 'a_b', statusId: '1234567890' });
  assert.deepEqual(parseStatusUrl('https://mobile.twitter.com/X/status/123456789'), { handle: 'X', statusId: '123456789' });
  assert.deepEqual(parseStatusUrl('https://x.com/i/web/status/1234567890'), { handle: null, statusId: '1234567890' });
});

test('rejects non-status and foreign URLs', () => {
  for (const bad of ['', 'hello', 'https://x.com/FrancisCashFlow', 'https://evil.com/a/status/123456789', 'https://x.com/a/status/abc', 'javascript:alert(1)', 'https://x.com/has-dash/status/123456789', null, 42]) {
    assert.equal(parseStatusUrl(bad), null, String(bad));
  }
});

test('statusIdOf reads ids from stored source URLs', () => {
  assert.equal(statusIdOf('https://x.com/toiletkingcap/status/2133220559185973490'), '2133220559185973490');
  assert.equal(statusIdOf(null), null);
});

test('handle matching is exact and case-insensitive on source.handle', () => {
  const live = JSON.parse(readFileSync(new URL('./fixtures/traders_search.json', import.meta.url))).data.results;
  assert.equal(findTraderByHandle(live, 'franciscashflow')?.id, 2934);
  assert.equal(findTraderByHandle(live, '@FrancisCashFlow')?.id, 2934);
  assert.equal(findTraderByHandle(live, 'Francis'), null, 'substring of handle must not match');
  assert.equal(findTraderByHandle(live, 'FrancisCashFlow2'), null);
});

test('handle matching falls back to profileUrl and ignores other platforms', () => {
  assert.equal(traderMatchesHandle({ source: { platform: 'X', handle: null, profileUrl: 'https://x.com/SomeOne' } }, 'someone'), true);
  assert.equal(traderMatchesHandle({ source: { platform: 'TELEGRAM', handle: 'someone' } }, 'someone'), false);
  assert.equal(traderMatchesHandle({ source: null }, 'someone'), false);
});
