import assert from 'node:assert/strict';
import test from 'node:test';

import {
  activityDetail,
  archiveSessionWithConfirmation,
  isActiveWorkRefusal,
} from '../src/client/session-actions.js';

function refusal(activity) {
  return Object.assign(new Error('active work'), {
    name: 'WorkspaceArchiveError',
    rpcError: { code: 'workspace/session-active', details: { activity } },
  });
}

const t = (key, params) => (params?.detail === undefined ? key : `${key}:${params.detail}`);

test('archives directly when DSH accepts it', async () => {
  const calls = [];
  const result = await archiveSessionWithConfirmation('s1', {
    archiveSession: async (...args) => { calls.push(args); },
    confirm: () => true,
    t,
  });
  assert.deepEqual(result, { archived: true });
  assert.deepEqual(calls, [['s1']]);
});

test('passes a non-refusal error back without asking', async () => {
  const error = new Error('nope');
  let asked = false;
  const result = await archiveSessionWithConfirmation('s1', {
    archiveSession: async () => { throw error; },
    confirm: () => { asked = true; return true; },
    t,
  });
  assert.equal(result.archived, false);
  assert.equal(result.error, error);
  assert.equal(asked, false);
});

test('asks with the activity detail and retries with stopActivity', async () => {
  const calls = [];
  let first = true;
  const messages = [];
  const result = await archiveSessionWithConfirmation('s1', {
    archiveSession: async (...args) => {
      calls.push(args);
      if (first) { first = false; throw refusal([{ kind: 'turn' }, { kind: 'subagent' }]); }
    },
    confirm: (message) => { messages.push(message); return true; },
    t,
  });
  assert.deepEqual(result, { archived: true });
  assert.deepEqual(calls, [['s1'], ['s1', { stopActivity: true }]]);
  assert.deepEqual(messages, ['panel.archiveRunning:turn, subagent']);
});

test('does not retry when the confirmation is declined', async () => {
  const calls = [];
  const result = await archiveSessionWithConfirmation('s1', {
    archiveSession: async (...args) => { calls.push(args); throw refusal([]); },
    confirm: () => false,
    t,
  });
  assert.deepEqual(result, { archived: false, cancelled: true });
  assert.deepEqual(calls, [['s1']]);
});

test('falls back to the generic running-work detail', async () => {
  const messages = [];
  await archiveSessionWithConfirmation('s1', {
    archiveSession: async () => { throw refusal(undefined); },
    confirm: (message) => { messages.push(message); return false; },
    t,
  });
  assert.deepEqual(messages, ['panel.archiveRunning:panel.runningWork']);
});

test('returns the second failure after a confirmed retry', async () => {
  const second = new Error('still busy');
  let first = true;
  const result = await archiveSessionWithConfirmation('s1', {
    archiveSession: async () => {
      if (first) { first = false; throw refusal([]); }
      throw second;
    },
    confirm: () => true,
    t,
  });
  assert.equal(result.archived, false);
  assert.equal(result.error, second);
});

test('recognizes only the active-work refusal shape', () => {
  assert.equal(isActiveWorkRefusal(refusal([])), true);
  assert.equal(isActiveWorkRefusal(new Error('x')), false);
  assert.equal(isActiveWorkRefusal(null), false);
  assert.equal(activityDetail(refusal([{ kind: 'turn' }, {}])), 'turn');
});
