import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { HerdrReporter, createHerdrRequest, herdrContext, herdrEnvironment, herdrReportArgs, herdrReportMetadataArgs, resolveHerdrState } from '../lib/client/herdr.js';

const ENV = {
  HERDR_ENV: '1',
  HERDR_PANE_ID: 'w1:p1',
  HERDR_BIN_PATH: '/opt/homebrew/bin/herdr',
};

test('ignores environments outside a Herdr pane', () => {
  assert.equal(herdrContext({}), null);
  assert.equal(herdrContext({ HERDR_ENV: '1' }), null);
  assert.deepEqual(herdrContext(ENV), {
    pane: 'w1:p1',
    bin: '/opt/homebrew/bin/herdr',
    socket: null,
  });
});

test('captures only Herdr facts from a managed pane', () => {
  assert.deepEqual(herdrEnvironment({
    ...ENV,
    HERDR_SOCKET_PATH: '/tmp/herdr.sock',
    HERDR_WORKSPACE_ID: 'w1',
    PATH: '/usr/bin',
  }), {
    HERDR_ENV: '1',
    HERDR_PANE_ID: 'w1:p1',
    HERDR_BIN_PATH: '/opt/homebrew/bin/herdr',
    HERDR_SOCKET_PATH: '/tmp/herdr.sock',
    HERDR_WORKSPACE_ID: 'w1',
  });
  assert.deepEqual(herdrEnvironment({ HERDR_ENV: '0', HERDR_PANE_ID: 'p' }), {});
});

test('builds report-agent arguments with a resume command', () => {
  const args = herdrReportArgs(herdrContext(ENV), 'blocked', {
    seq: 7,
    message: 'bash approval',
    sessionId: 'session-a',
    resume: ['dsh-attach', '-s', 'session-a'],
  });
  assert.deepEqual(args, [
    'pane',
    'report-agent',
    'w1:p1',
    '--source',
    'dsh-attach',
    '--agent',
    'dsh',
    '--state',
    'blocked',
    '--seq',
    '7',
    '--message',
    'bash approval',
    '--agent-session-id',
    'session-a',
    '--',
    'dsh-attach',
    '-s',
    'session-a',
  ]);
});

test('builds pane metadata arguments for the session title', () => {
  const args = herdrReportMetadataArgs(herdrContext(ENV), {
    title: 'Fix the tests',
    displayAgent: 'Fix the tests',
  });
  assert.deepEqual(args, [
    'pane',
    'report-metadata',
    'w1:p1',
    '--source',
    'dsh-attach',
    '--agent',
    'dsh',
    '--title',
    'Fix the tests',
    '--display-agent',
    'Fix the tests',
  ]);
});

const flushQueue = () => new Promise((resolve) => setImmediate(resolve));

test('reports state changes, refreshes resume per session and releases once', async () => {
  const reports = [];
  const releases = [];
  const reporter = new HerdrReporter(ENV, {
    now: () => 100,
    spawn: (bin, args) => {
      reports.push({ bin, args });
      return { on() {}, unref() {}, kill() {} };
    },
    spawnSync: (bin, args) => {
      releases.push({ bin, args });
      return {};
    },
  });
  assert.equal(reporter.active, true);
  assert.equal(reporter.pane, 'w1:p1');
  assert.equal(reporter.report('working', { sessionId: 's1', resume: ['dsh-attach', '-s', 's1'] }), true);
  assert.equal(reporter.report('working', { sessionId: 's1', resume: ['dsh-attach', '-s', 's1'] }), false);
  assert.equal(reporter.report('blocked', { message: 'bash approval', sessionId: 's1' }), true);
  assert.equal(reporter.report('blocked', { message: 'bash approval', sessionId: 's1' }), false);
  assert.equal(reporter.report('idle', { sessionId: 's2', resume: ['dsh-attach', '-s', 's2'] }), true);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(reports.length, 3);
  assert.deepEqual(reports[0].args.slice(-6), ['--agent-session-id', 's1', '--', 'dsh-attach', '-s', 's1']);
  assert.ok(reports[1].args.includes('blocked'));
  assert.deepEqual(reports[2].args.slice(-6), ['--agent-session-id', 's2', '--', 'dsh-attach', '-s', 's2']);

  assert.equal(reporter.reportTitle('  Fix\n the tests  '), true);
  assert.equal(reporter.reportTitle('Fix the tests'), true, 'same title writes again so a lost spawn self-heals');
  await flushQueue();
  assert.equal(reports.length, 5);
  assert.ok(reports[3].args.includes('--title'));
  assert.ok(reports[3].args.includes('Fix the tests'));
  assert.ok(reports[3].args.includes('--display-agent'));
  assert.ok(reports[4].args.includes('--title'));
  assert.ok(reports[4].args.includes('Fix the tests'));

  assert.equal(reporter.release(), true);
  assert.equal(reporter.release(), false);
  assert.equal(releases.length, 2);
  assert.ok(releases[0].args.includes('--clear-title'));
  assert.ok(releases[0].args.includes('--clear-display-agent'));
  assert.ok(releases[1].args.includes('release-agent'));
  assert.equal(reporter.report('idle', { sessionId: 's3' }), false);
});


test('counts running background jobs as working', () => {
  assert.equal(resolveHerdrState(), 'idle');
  assert.equal(resolveHerdrState({ running: true }), 'working');
  assert.equal(resolveHerdrState({ subagents: 1 }), 'working');
  assert.equal(resolveHerdrState({ jobs: 1 }), 'working');
  assert.equal(resolveHerdrState({ jobs: 1, blocked: true }), 'blocked');
  assert.equal(resolveHerdrState({ jobs: 1, forcedState: 'idle' }), 'idle');
});

test('resync forgets dedupe so unchanged state reports again', async () => {
  const reports = [];
  const releases = [];
  const reporter = new HerdrReporter(ENV, {
    spawn: (bin, args) => { reports.push(args); return { on() {}, unref() {} }; },
    spawnSync: (bin, args) => { releases.push(args); return {}; },
  });

  assert.equal(reporter.report('idle', { sessionId: 's1', resume: ['dsh-attach'] }), true);
  assert.equal(reporter.report('idle', { sessionId: 's1', resume: ['dsh-attach'] }), false, 'dedupe drops repeats');
  assert.equal(reporter.resync(), true);
  assert.equal(reporter.report('idle', { sessionId: 's1', resume: ['dsh-attach'] }), true, 'resync forces a report');
  await flushQueue();
  assert.equal(reports.length, 2, 'dropped duplicate plus forced report');

  assert.equal(reporter.reportTitle('Work'), true);
  assert.equal(reporter.reportTitle('Work'), true, 'title writes are unconditional');
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(reports.length, 4);
  assert.equal(reporter.resync(), true);
});

test('report and release carry a per-process source that re-arms after release', async () => {
  const reports = [];
  const releases = [];
  const reporter = new HerdrReporter(ENV, {
    spawn: (bin, args) => { reports.push(args); return { on() {}, unref() {} }; },
    spawnSync: (bin, args) => { releases.push(args); return {}; },
  });
  const sourceOf = (args) => args[args.indexOf('--source') + 1];

  assert.equal(reporter.report('idle', { sessionId: 's1' }), true);
  await flushQueue();
  assert.ok(reports.length > 0);
  const source = sourceOf(reports[0]);
  assert.match(source, /^dsh-attach-\d+$/u, 'source is unique per process');
  for (const args of [...reports, ...releases]) {
    assert.equal(sourceOf(args), source, 'one source for the whole process');
  }
  assert.notEqual(source, 'dsh-attach', 'a released shared source cannot block the next process');
});

const SOCKET_ENV = { ...ENV, HERDR_SOCKET_PATH: '/tmp/herdr-test.sock' };
const resumeOf = (args) => (args.includes('--') ? args.slice(args.indexOf('--') + 1) : null);

test('clears a foreign session reference before reporting state', async () => {
  const reports = [];
  const calls = [];
  let foreign = { source: 'herdr:antigravity_cli', agent: 'agy' };
  const reporter = new HerdrReporter(SOCKET_ENV, {
    now: () => 1_000,
    spawn: (bin, args) => { reports.push(args); return { on() {}, unref() {} }; },
    request: async (method, params) => {
      calls.push({ method, params });
      if (method === 'pane.get') return { result: { pane: { agent_session: foreign } } };
      if (method === 'pane.clear_agent_authority') {
        foreign = null;
        return { result: { type: 'ok' } };
      }
      return null;
    },
  });

  assert.equal(reporter.report('working', { sessionId: 's1', resume: ['dsh-attach', '--reattach', 's1'] }), true);
  await flushQueue();

  assert.deepEqual(calls.map((call) => call.method), ['pane.get', 'pane.clear_agent_authority', 'pane.get']);
  assert.equal(calls[1].params.source, reporter.source);
  assert.equal(calls[1].params.pane_id, 'w1:p1');
  assert.equal(reports.length, 1, 'the reclaimed pane still gets the state report');
  assert.deepEqual(resumeOf(reports[0]), ['dsh-attach', '--reattach', 's1']);
});

test('restores the resume command after a reclaim that interrupts an unchanged session', async () => {
  const reports = [];
  let foreign = null;
  const reporter = new HerdrReporter(SOCKET_ENV, {
    now: () => 2_000,
    spawn: (bin, args) => { reports.push(args); return { on() {}, unref() {} }; },
    request: async (method) => {
      if (method === 'pane.get') return { result: { pane: { agent_session: foreign } } };
      if (method === 'pane.clear_agent_authority') {
        foreign = null;
        return { result: { type: 'ok' } };
      }
      return null;
    },
  });

  reporter.report('working', { sessionId: 's1', resume: ['dsh-attach', '--reattach', 's1'] });
  await flushQueue();
  assert.deepEqual(resumeOf(reports[0]), ['dsh-attach', '--reattach', 's1']);

  // Another integration grabbed the pane while the turn was running.
  foreign = { source: 'herdr:claude', agent: 'claude' };
  reporter.report('idle', { sessionId: 's1', resume: ['dsh-attach', '--reattach', 's1'] });
  await flushQueue();

  assert.equal(reports.length, 2);
  assert.deepEqual(resumeOf(reports[1]), ['dsh-attach', '--reattach', 's1'], 'unchanged session keeps its resume');
});

test('stops reclaiming when Herdr refuses to drop the foreign session', async () => {
  const reports = [];
  const calls = [];
  const stranger = { source: 'herdr:antigravity_cli', agent: 'agy' };
  const reporter = new HerdrReporter(SOCKET_ENV, {
    now: () => 3_000,
    spawn: (bin, args) => { reports.push(args); return { on() {}, unref() {} }; },
    request: async (method, params) => {
      calls.push({ method, params });
      // `pane.release_agent` cannot release an integration's own source, so a
      // clear that misses leaves the pane owned by the foreign agent.
      if (method === 'pane.get') return { result: { pane: { agent_session: stranger } } };
      return { result: { type: 'ok' } };
    },
  });

  reporter.report('idle', { sessionId: 's1', resume: ['dsh-attach', '--reattach', 's1'] });
  await flushQueue();

  assert.deepEqual(calls.map((call) => call.method), [
    'pane.get',
    'pane.clear_agent_authority',
    'pane.get',
  ]);
  assert.equal(reports.length, 1, 'the report is still attempted');
});

test('keeps its own session and survives an unreachable socket', async () => {
  const reports = [];
  const calls = [];
  const reporter = new HerdrReporter(SOCKET_ENV, {
    now: () => 4_000,
    spawn: (bin, args) => { reports.push(args); return { on() {}, unref() {} }; },
    request: async (method, params) => {
      calls.push({ method, params });
      if (method === 'pane.get') return null;
      throw new Error('boom');
    },
  });

  reporter.report('working', { sessionId: 's1', resume: ['dsh-attach'] });
  await flushQueue();
  assert.equal(calls.length, 1);
  assert.equal(reports.length, 1, 'a failed probe never blocks the report');

  const ownSource = reporter.source;
  const own = new HerdrReporter(SOCKET_ENV, {
    now: () => 5_000,
    spawn: () => ({ on() {}, unref() {} }),
    request: async (method) => {
      if (method === 'pane.get') {
        return { result: { pane: { agent_session: { source: ownSource, agent: 'dsh' } } } };
      }
      throw new Error('must not clear an own session');
    },
  });
  own.report('working', { sessionId: 's1' });
  await flushQueue();
});


test('talks to the Herdr socket one request at a time', { skip: process.platform === 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-attach-herdr-'));
  const socketPath = join(dir, 'api.sock');
  const seen = [];
  const open = new Set();
  const server = createServer((connection) => {
    open.add(connection);
    connection.on('close', () => open.delete(connection));
    let buffer = '';
    connection.setEncoding('utf8');
    connection.on('data', (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf('\n');
      if (newline === -1) return;
      const request = JSON.parse(buffer.slice(0, newline));
      seen.push(request);
      connection.end(`${JSON.stringify({ id: request.id, result: { type: 'ok', pane: { agent_session: null } } })}\n`);
    });
  });
  await new Promise((resolve) => server.listen(socketPath, resolve));
  try {
    const request = createHerdrRequest(socketPath, { timeoutMs: 500 });
    const response = await request('pane.get', { pane_id: 'w1:p1' });
    assert.equal(response.result.type, 'ok');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].method, 'pane.get');
    assert.deepEqual(seen[0].params, { pane_id: 'w1:p1' });
    assert.match(seen[0].id, /^dsh-attach:\d+:\d+$/u);
  } finally {
    for (const connection of open) connection.destroy();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test('gives up on an unanswered socket request', { skip: process.platform === 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-attach-herdr-'));
  const socketPath = join(dir, 'api.sock');
  const open = new Set();
  const server = createServer((connection) => {
    open.add(connection);
    connection.on('close', () => open.delete(connection));
  });
  await new Promise((resolve) => server.listen(socketPath, resolve));
  try {
    const request = createHerdrRequest(socketPath, { timeoutMs: 50 });
    assert.equal(await request('pane.get', { pane_id: 'w1:p1' }), null);
  } finally {
    for (const connection of open) connection.destroy();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
