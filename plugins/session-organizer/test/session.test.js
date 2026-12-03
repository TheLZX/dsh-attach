import assert from 'node:assert/strict';
import test from 'node:test';

import { isSubagentSession, workspaceIdOf } from '../src/shared/session.js';

test('isSubagentSession covers origin and parent links', () => {
  assert.equal(isSubagentSession({ origin: 'subagent' }), true);
  assert.equal(isSubagentSession({ parentId: 'root' }), true);
  assert.equal(isSubagentSession({ parentSessionId: 'root' }), true);
  assert.equal(isSubagentSession({ origin: 'main' }), false);
  assert.equal(isSubagentSession({}), false);
  assert.equal(isSubagentSession(null), false);
});

test('workspaceIdOf prefers workspaceId and falls back to id', () => {
  assert.equal(workspaceIdOf({ workspaceId: 'w1', id: 'legacy' }), 'w1');
  assert.equal(workspaceIdOf({ id: 'legacy' }), 'legacy');
  assert.equal(workspaceIdOf(undefined), undefined);
});
