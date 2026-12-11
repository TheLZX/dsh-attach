import assert from 'node:assert/strict';
import test from 'node:test';

import {
  executeLocalCommand,
  LOCAL_COMMAND_REGISTRY,
  parseLocalCommand,
  parseNewSessionArgs,
  parseSessionArchiveArgs,
} from '../lib/client/local-commands.js';

function context() {
  const calls = [];
  const record = (name) => (...args) => { calls.push([name, ...args]); };
  return {
    calls,
    value: {
      help: record('help'),
      sessions: record('sessions'),
      agents: record('agents'),
      continueAgent: record('continueAgent'),
      interruptAgent: record('interruptAgent'),
      jobs: record('jobs'),
      skillsList: record('skillsList'),
      skillsPicker: record('skillsPicker'),
      skillShow: record('skillShow'),
      skillRun: record('skillRun'),
      todos: record('todos'),
      detail: record('detail'),
      btw: record('btw'),
      approvals: record('approvals'),
      sandbox: record('sandbox'),
      jobOutput: record('jobOutput'),
      killJob: record('killJob'),
      previewAgents: record('previewAgents'),
      togglePeek: record('togglePeek'),
      pasteImage: record('pasteImage'),
      images: record('images'),
      clearImages: record('clearImages'),
      parent: record('parent'),
      desktop: record('desktop'),
      rewind: record('rewind'),
      links: record('links'),
      openSession: record('openSession'),
      newSession: record('newSession'),
      forkSession: record('forkSession'),
      archiveSession: record('archiveSession'),
      unarchiveSession: record('unarchiveSession'),
      pinSession: record('pinSession'),
      unpinSession: record('unpinSession'),
      sessionPresets: record('sessionPresets'),
      sessionPresetPicker: record('sessionPresetPicker'),
      sessionPreset: record('sessionPreset'),
      deleteSession: record('deleteSession'),
      rename: record('rename'),
      cancel: record('cancel'),
      submitPrompt: record('submitPrompt'),
      queueManager: record('queueManager'),
      goal: record('goal'),
      plan: record('plan'),
      find: record('find'),
      loadEarlierHistory: record('loadEarlierHistory'),
      model: record('model'),
      permission: record('permission'),
      status: record('status'),
      quit: record('quit'),
      reconnect: record('reconnect'),
      note: record('note'),
    },
  };
}

test('parses command names and arguments', () => {
  assert.deepEqual(parseLocalCommand('  /ReName  My session  '), { name: '/rename', rest: 'My session' });
  assert.deepEqual(parseLocalCommand('/queue'), { name: '/queue', rest: '' });
});

test('parses new-session options without splitting a cwd with spaces', () => {
  assert.deepEqual(parseNewSessionArgs(''), { cwd: '', agentPreset: '', invalid: false });
  assert.deepEqual(parseNewSessionArgs('/tmp/work'), { cwd: '/tmp/work', agentPreset: '', invalid: false });
  assert.deepEqual(parseNewSessionArgs('/tmp/work --preset standard'), {
    cwd: '/tmp/work',
    agentPreset: 'standard',
    invalid: false,
  });
  assert.deepEqual(parseNewSessionArgs('--preset=standard /tmp/my work'), {
    cwd: '/tmp/my work',
    agentPreset: 'standard',
    invalid: false,
  });
  assert.equal(parseNewSessionArgs('--preset').invalid, true);
  assert.equal(parseNewSessionArgs('--bogus').invalid, true);
  assert.deepEqual(parseSessionArchiveArgs('abc --stop'), {
    sessionId: 'abc',
    stopActivity: true,
    invalid: false,
  });
  assert.deepEqual(parseSessionArchiveArgs('abc'), {
    sessionId: 'abc',
    stopActivity: false,
    invalid: false,
  });
  assert.equal(parseSessionArchiveArgs('--bogus').invalid, true);
});

test('dispatches local command handlers', async () => {
  const { value, calls } = context();
  const cases = [
    ['/help', ['help']],
    ['/session', ['sessions']],
    ['/session list', ['sessions']],
    ['/session new /tmp/work', ['newSession', '/tmp/work']],
    ['/session resume abc', ['openSession', 'abc']],
    ['/session resume', ['sessions']],
    ['/session rename Title', ['rename', 'Title']],
    ['/session fork', ['forkSession', '']],
    ['/session fork abc', ['forkSession', 'abc']],
    ['/session archive', ['archiveSession', '', { stopActivity: false }]],
    ['/session archive abc --stop', ['archiveSession', 'abc', { stopActivity: true }]],
    ['/session unarchive abc', ['unarchiveSession', 'abc']],
    ['/session pin', ['pinSession', '']],
    ['/session pin abc', ['pinSession', 'abc']],
    ['/session unpin', ['unpinSession', '']],
    ['/session unpin abc', ['unpinSession', 'abc']],
    ['/session presets', ['sessionPresets']],
    ['/session preset', ['sessionPresetPicker']],
    ['/session preset standard', ['sessionPreset', 'standard']],
    ['/session delete', ['deleteSession', '']],
    ['/session delete abc', ['deleteSession', 'abc']],
    ['/session new /tmp/work --preset standard', ['newSession', '/tmp/work', { agentPreset: 'standard' }]],
    ['/session new --preset standard /tmp/work', ['newSession', '/tmp/work', { agentPreset: 'standard' }]],
    ['/new /tmp/work --preset standard', ['newSession', '/tmp/work', { agentPreset: 'standard' }]],
    ['/subagent', ['agents']],
    ['/subagent list', ['agents']],
    ['/subagent preview 2', ['previewAgents', '2']],
    ['/subagent parent', ['parent']],
    ['/desktop', ['desktop']],
    ['/rewind', ['rewind', '']],
    ['/rewind 42', ['rewind', '42']],
    ['/links', ['links']],
    ['/subagent peek', ['togglePeek']],
    ['/subagent continue', ['continueAgent', '']],
    ['/subagent continue child-1 hello world', ['continueAgent', 'child-1 hello world']],
    ['/subagent interrupt child-1', ['interruptAgent', 'child-1']],
    ['/image', ['images']],
    ['/image list', ['images']],
    ['/image paste', ['pasteImage']],
    ['/image clear', ['clearImages']],
    ['/job', ['jobs']],
    ['/job list', ['jobs']],
    ['/job output abc', ['jobOutput', 'abc']],
    ['/job kill abc', ['killJob', 'abc']],
    ['/skills', ['skillsPicker']],
    ['/skills list', ['skillsList']],
    ['/skills show clojure-eval', ['skillShow', 'clojure-eval']],
    ['/skills run clojure-eval', ['skillRun', 'clojure-eval', '']],
    ['/skills run clojure-eval report.pdf verbose', ['skillRun', 'clojure-eval', 'report.pdf verbose']],
    ['/todo', ['todos']],
    ['/detail', ['detail', '']],
    ['/detail verbose', ['detail', 'verbose']],
    ['/btw where?', ['btw', 'where?']],
    ['/approvals', ['approvals', '']],
    ['/approvals status', ['approvals', 'status']],
    ['/approvals on', ['approvals', 'on']],
    ['/approvals off', ['approvals', 'off']],
    ['/approvals add {"id":"x"}', ['approvals', 'add {"id":"x"}']],
    ['/approvals remove x', ['approvals', 'remove x']],
    ['/approvals suggest', ['approvals', 'suggest']],
    ['/sandbox', ['sandbox', '']],
    ['/sandbox dirs', ['sandbox', '']],
    ['/sandbox list', ['sandbox', '']],
    ['/sandbox allow-dir /tmp/work', ['sandbox', 'allow-dir /tmp/work']],
    ['/sandbox allow /tmp/work', ['sandbox', 'allow-dir /tmp/work']],
    ['/sandbox revoke-dir /tmp/work', ['sandbox', 'revoke-dir /tmp/work']],
    ['/sandbox revoke /tmp/work', ['sandbox', 'revoke-dir /tmp/work']],
    ['/sandbox allow-dir', ['note', 'usage: /sandbox allow-dir <path>', 'warn']],
    ['/sandbox revoke-dir', ['note', 'usage: /sandbox revoke-dir <path>', 'warn']],
    ['/sandbox nonsense', ['note', 'usage: /sandbox [dirs|allow-dir <path>|revoke-dir <path>]', 'warn']],
    ['/goal', ['goal', { kind: 'status' }]],
    ['/goal status', ['goal', { kind: 'status' }]],
    ['/goal show', ['goal', { kind: 'status' }]],
    ['/goal pause', ['goal', { kind: 'pause' }]],
    ['/goal resume', ['goal', { kind: 'resume' }]],
    ['/goal clear', ['goal', { kind: 'clear' }]],
    ['/goal complete', ['goal', { kind: 'complete' }]],
    ['/goal edit fix the tests', ['goal', { kind: 'edit', objective: 'fix the tests' }]],
    ['/goal edit', ['goal', { kind: 'edit', objective: '' }]],
    ['/goal create ship it', ['goal', { kind: 'create', objective: 'ship it' }]],
    ['/goal ship it', ['goal', { kind: 'create', objective: 'ship it' }]],
    ['/goal set ship it', ['goal', { kind: 'create', objective: 'ship it' }]],
    ['/goal create', ['goal', { kind: 'usage', message: 'usage: /goal create <objective>' }]],
    ['/plan', ['plan', { kind: 'enter' }]],
    ['/plan enter', ['plan', { kind: 'enter' }]],
    ['/plan on', ['plan', { kind: 'enter' }]],
    ['/plan off', ['plan', { kind: 'exit' }]],
    ['/plan exit', ['plan', { kind: 'exit' }]],
    ['/plan status', ['plan', { kind: 'status' }]],
    ['/plan show', ['plan', { kind: 'status' }]],
    ['/plan approve', ['plan', { kind: 'approve' }]],
    ['/plan inspect the failing tests', ['plan', { kind: 'message', message: 'inspect the failing tests' }]],
    ['/plan edit the parser', ['plan', { kind: 'message', message: 'edit the parser' }]],
    ['/reconnect', ['reconnect']],
    ['/peek', ['togglePeek']],
    ['/parent', ['parent']],
    ['/resume abc', ['openSession', 'abc']],
    ['/resume', ['sessions']],
    ['/sessions', ['sessions']],
    ['/new /tmp/work', ['newSession', '/tmp/work']],
    ['/rename Title', ['rename', 'Title']],
    ['/cancel', ['cancel']],
    ['/steer now', ['submitPrompt', 'now', 'steer']],
    ['/queue later', ['submitPrompt', 'later', 'queue']],
    ['/queue', ['queueManager']],
    ['/find retry', ['find', 'retry']],
    ['/find', ['find', '']],
    ['/history', ['loadEarlierHistory']],
    ['/model provider/model', ['model', 'provider/model']],
    ['/model', ['model', '']],
    ['/permission', ['permission', '']],
    ['/permission workspace-write', ['permission', 'workspace-write']],
    ['/status', ['status']],
    ['/quit', ['quit']],
  ];
  for (const [line, expected] of cases) {
    calls.length = 0;
    assert.equal(await executeLocalCommand(line, value), true, line);
    assert.deepEqual(calls, [expected], line);
  }
});

test('reports usage for commands with required arguments', async () => {
  const { value, calls } = context();
  for (const line of ['/rename', '/steer', '/job output', '/job kill', '/skills show', '/skills run', '/skills bad', '/subagent bad', '/session rename', '/session unarchive', '/session new --preset', '/session archive --bogus', '/session bad']) {
    calls.length = 0;
    assert.equal(await executeLocalCommand(line, value), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'note');
    assert.match(calls[0][1], /^usage:/);
  }
});

test('derives grouped usage from the registry hint', async () => {
  const { value, calls } = context();
  const cases = [
    ['/image bad', '/image [paste|list|clear]'],
    ['/job bad', '/job [list|output <id>|kill <id>]'],
    ['/subagent stop child', '/subagent [list|continue [id] [text]|interrupt [id]|preview [count]|parent|peek]'],
    ['/session bad', '/session [list|new [cwd] [--preset <id>]|resume [id]|rename <title>|fork [id]|archive [id] [--stop]|unarchive <id>|pin [id]|unpin [id]|presets|preset [id]|delete [id]]'],
    ['/skills bad', '/skills [list|show <name>|run <name> [args...]]'],
    ['/sandbox bad', '/sandbox [dirs|allow-dir <path>|revoke-dir <path>]'],
    ['/approvals bad', '/approvals [status|on|off|add <json>|remove <id>|suggest]'],
  ];
  for (const [line, expected] of cases) {
    calls.length = 0;
    assert.equal(await executeLocalCommand(line, value), true, line);
    assert.deepEqual(calls, [['note', `usage: ${expected}`, 'warn']], line);
  }
});

test('every declared subcommand alias dispatches like its canonical name', async () => {
  const { value, calls } = context();
  for (const entry of Object.values(LOCAL_COMMAND_REGISTRY)) {
    for (const subcommand of Object.values(entry.subcommands ?? {})) {
      for (const alias of subcommand.aliases ?? []) {
        calls.length = 0;
        await executeLocalCommand(`/${entry.name} ${subcommand.name}`, value);
        const canonical = [...calls];
        calls.length = 0;
        await executeLocalCommand(`/${entry.name} ${alias}`, value);
        assert.deepEqual(calls, canonical, `/${entry.name} ${alias} should behave like ${subcommand.name}`);
        assert.ok(canonical.length > 0, `/${entry.name} ${subcommand.name} handled`);
      }
    }
  }
});

test('leaves non-local commands to the Host', async () => {
  const { value, calls } = context();
  assert.equal(await executeLocalCommand('/compact', value), false);
  assert.deepEqual(calls, []);
});
