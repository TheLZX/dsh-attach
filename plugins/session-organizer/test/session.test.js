import assert from 'node:assert/strict';
import test from 'node:test';

import { isSubagentSession } from '../src/shared/session.js';

test('only origin marks a subagent; a fork parent link does not', () => {
  assert.equal(isSubagentSession({ origin: 'subagent' }), true);
  assert.equal(isSubagentSession({ parentId: 'root' }), false);
  assert.equal(isSubagentSession({ parentSessionId: 'root' }), false);
  assert.equal(isSubagentSession({}), false);
  assert.equal(isSubagentSession(null), false);
});


