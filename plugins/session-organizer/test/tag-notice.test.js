import assert from 'node:assert/strict';
import test from 'node:test';

import { tagLimitNotice } from '../src/client/tag-notice.js';

const t = (key, params) => `${key}:${params?.count ?? ''}`;

test('tagLimitNotice renders only positive dropped counts', () => {
  assert.equal(tagLimitNotice(1, t), 'panel.tagLimit:1');
  assert.equal(tagLimitNotice(2, t), 'panel.tagLimit:2');
  assert.equal(tagLimitNotice(0, t), null);
  assert.equal(tagLimitNotice(Number.NaN, t), null);
});
