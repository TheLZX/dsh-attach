import assert from 'node:assert/strict';
import test from 'node:test';

import { isSubagentSession, workspaceIdOf } from '../src/shared/session.js';

test('only origin marks a subagent; a fork parent link does not', () => {
  assert.equal(isSubagentSession({ origin: 'subagent' }), true);
  assert.equal(isSubagentSession({ origin: 'main', parentId: 'root' }), false);
  assert.equal(isSubagentSession({ origin: 'main', parentSessionId: 'root' }), false);
  assert.equal(isSubagentSession({ parentId: 'root' }), false);
  assert.equal(isSubagentSession({ parentSessionId: 'root' }), false);
  assert.equal(isSubagentSession({}), false);
  assert.equal(isSubagentSession(null), false);
});

test('workspaceIdOf reads the workspaceId field', () => {
  assert.equal(workspaceIdOf({ workspaceId: 'w1', id: 'legacy' }), 'w1');
  assert.equal(workspaceIdOf({ id: 'legacy' }), undefined);
  assert.equal(workspaceIdOf(undefined), undefined);
});
