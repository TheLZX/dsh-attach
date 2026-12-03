import assert from 'node:assert/strict';
import test from 'node:test';

import { createSubagentCounts } from '../src/host/agents.js';

const ITEMS = [
  { sessionId: 'root', running: false },
  { sessionId: 'sub-1', origin: 'subagent', parentSessionId: 'root', running: true },
  { sessionId: 'sub-2', origin: 'subagent', parentSessionId: 'sub-1', running: true },
  { sessionId: 'sub-3', origin: 'subagent', parentSessionId: 'sub-1', running: true },
  { sessionId: 'orphan', origin: 'subagent', parentSessionId: 'ghost', running: true },
  { sessionId: 'root-2', running: true },
];

function controller(items = ITEMS) {
  return {
    calls: 0,
    async list() {
      this.calls += 1;
      return { items };
    },
  };
}

test('counts nested subagents under their root', async () => {
  const source = controller();
  const agents = createSubagentCounts({ getController: () => source, now: () => 0 });
  assert.deepEqual(await agents.counts(), {
    counts: { root: { total: 3, running: 3 } },
  });
});

test('serves the cache until it expires', async () => {
  const source = controller();
  let current = 0;
  const agents = createSubagentCounts({ getController: () => source, cacheMs: 1_000, now: () => current });

  await agents.counts();
  await agents.counts();
  assert.equal(source.calls, 1);

  current = 1_001;
  await agents.counts();
  assert.equal(source.calls, 2);
});

test('a fork with a parent link is not counted as a subagent', async () => {
  const source = controller([
    { sessionId: 'root', origin: 'main' },
    { sessionId: 'fork', origin: 'main', parentSessionId: 'root' },
    { sessionId: 'sub', origin: 'subagent', parentSessionId: 'fork', running: true },
  ]);
  const agents = createSubagentCounts({ getController: () => source, now: () => 0 });
  assert.deepEqual(await agents.counts(), {
    counts: { fork: { total: 1, running: 1 } },
  });
});

test('a missing controller is a 503', async () => {
  const agents = createSubagentCounts({ getController: () => undefined, now: () => 0 });
  await assert.rejects(agents.counts(), error => error?.statusCode === 503);
});

test('a list failure is a 503 and is not cached', async () => {
  let source;
  const agents = createSubagentCounts({ getController: () => source, now: () => 0 });

  source = { async list() { throw new Error('offline'); } };
  await assert.rejects(agents.counts(), (error) => error?.statusCode === 503
    && /offline/.test(error.message));

  source = controller();
  const value = await agents.counts();
  assert.deepEqual(value, { counts: { root: { total: 3, running: 3 } } });
});
