import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/**
 * Render smoke tests for the built Client bundle.
 *
 * They evaluate `client.js` as the browser would, apply the plugin on a fake
 * context, and walk the panel with non-empty Sessions. That executes the
 * board/list derivations and the row, card, tag and section components, so a
 * helper that went missing during a refactor fails here instead of in the UI.
 *
 * Run `npm run build` first; `client.js` is the committed artifact.
 */
const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

const noop = () => {};
const Fragment = Symbol('Fragment');

function loadPanel(snapshot, { initialState = {} } = {}) {
  let captured;
  const fakeWindow = {
    __ModuleLoader__: { load(options) { captured = options; } },
    addEventListener() {},
    removeEventListener() {},
  };
  new Function('window', code)(fakeWindow);
  assert.ok(captured !== undefined, 'the bundle did not register a module');

  let hookIndex = 0;
  const reactStub = {
    Fragment,
    useState(initial) {
      const index = hookIndex;
      hookIndex += 1;
      if (Object.hasOwn(initialState, index)) return [initialState[index], noop];
      return [typeof initial === 'function' ? initial() : initial, noop];
    },
    useEffect: noop,
    useMemo: fn => fn(),
    useRef: value => ({ current: value }),
    useSyncExternalStore: () => snapshot,
  };
  const jsx = (type, props) => ({ type, props });
  const jsxStub = { jsx, jsxs: jsx, Fragment };
  const exported = captured.factory(name => {
    if (name === 'react') return reactStub;
    if (name === 'react/jsx-runtime') return jsxStub;
    throw new Error(`unexpected require ${name}`);
  });

  const registrations = [];
  const ctx = {
    locale: { bind: () => key => key, register: () => () => {} },
    shortcuts: { register: () => () => {} },
    effect: fn => { fn(); },
    slots: {
      inject: (_name, callback) => { callback(); },
      register: (options, component) => { registrations.push({ options, component }); },
    },
    uiWorkspace: {
      openSession() {},
      pinSession: async () => {},
      unpinSession: async () => {},
      archiveSession: async () => {},
      unarchiveSession: async () => {},
    },
    layout: { selectPanel() {} },
  };
  exported.apply(ctx);

  const main = registrations.find(entry => entry.options.name === 'main');
  assert.ok(main !== undefined, 'no main panel registration');
  assert.equal(typeof main.component, 'function');
  return main.component;
}

function walk(node, onNode) {
  if (node === null || node === undefined || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, onNode);
    return;
  }
  onNode(node);
  if (typeof node.type === 'function') {
    walk(node.type(node.props ?? {}), onNode);
    return;
  }
  walk(node.props?.children, onNode);
}

function renderPanel(snapshot, { list, statuses, workspaces }, options = {}) {
  const Panel = loadPanel(snapshot, options);
  const props = {
    t: key => key,
    useSessions: selector => selector(list),
    useSessionStatus: selector => selector(statuses),
    useWorkspaces: selector => selector(workspaces),
    openSession() {},
    pinSession: async () => {},
    unpinSession: async () => {},
    archiveSession: async () => {},
    unarchiveSession: async () => {},
    selectPanel() {},
  };
  const classes = new Set();
  const disabled = [];
  const controls = [];
  let tagEditors = 0;
  let nodes = 0;
  walk(Panel(props), (node) => {
    nodes += 1;
    if (typeof node.props?.className === 'string') {
      classes.add(node.props.className);
      if (node.props.className.split(/\s+/).includes('so-tagEditor')) tagEditors += 1;
    }
    if (node.props?.disabled === true) disabled.push(node);
    if (node.props && (node.props.type === 'checkbox'
      || node.props['aria-expanded'] !== undefined
      || node.props['aria-pressed'] !== undefined
      || node.props.children === 'panel.openTimeline'
      || node.props['aria-label'] === 'panel.readOnly'
      || node.props['aria-label'] === 'panel.tag')) {
      controls.push(node);
    }
  });
  return { nodes, classes, disabled, controls, tagEditors };
}

const NOW = Date.now();
const DAY = 86_400_000;

function fixture({ agents = {}, tags = {}, archived = [], pinned = [], extraOld = false } = {}) {
  const summary = {
    id: 'session-1',
    title: 'A named session',
    displayTitle: 'A named session',
    cwd: '/work/alpha',
    updatedAt: NOW,
    blank: false,
    retainedBy: { mainView: 1 },
  };
  const ids = ['session-1'];
  const byId = { 'session-1': summary };
  const statuses = new Map([['session-1', { running: false, completionUnread: false }]]);
  if (extraOld) {
    const old = { ...summary, id: 'session-2', title: 'An older session', updatedAt: NOW - 10 * DAY };
    ids.push('session-2');
    byId['session-2'] = old;
    statuses.set('session-2', { running: false, completionUnread: false });
  }
  return {
    list: { ids, byId },
    statuses,
    workspaces: { archivedSessionIds: archived, pinnedSessionIds: pinned, items: [] },
    agents,
    tags,
  };
}

const ready = (overrides = {}) => ({
  status: 'ready',
  state: null,
  error: null,
  loadError: null,
  writable: true,
  agents: {},
  ...overrides,
});

const hasClass = (classes, name) => [...classes]
  .some(value => value.split(/\s+/).includes(name));

test('the board renders one Session as a card', () => {
  const data = fixture();
  const { nodes, classes } = renderPanel(ready(), data);
  assert.ok(nodes > 5, `the panel rendered only ${nodes} nodes`);
  assert.ok(hasClass(classes, 'so-board'));
  assert.ok(hasClass(classes, 'so-card'));
  const { controls } = renderPanel(ready(), data);
  assert.ok(controls.some(node => node.props?.['aria-label'] === 'panel.tag'), 'board card offers tag editing');
});

test('a read-only document blocks tag editing but keeps browsing', () => {
  const data = fixture();
  const snapshot = ready({
    writable: false,
    state: {
      version: 2,
      tags: {},
      prefs: { archived: false, groupBy: 'tag', collapsed: [], view: 'list' },
      updatedAt: 1,
    },
  });
  const list = renderPanel(snapshot, data);
  const tagButton = list.controls.find(node => node.props?.['aria-label'] === 'panel.readOnly');
  assert.equal(tagButton?.props?.disabled, true, 'tag editing stays blocked');
  const checkbox = list.controls.find(node => node.props?.type === 'checkbox');
  assert.notEqual(checkbox?.props?.disabled, true, 'Show archived stays usable');
  const chevron = list.controls.find(node => node.props?.['aria-expanded'] !== undefined);
  assert.notEqual(chevron?.props?.disabled, true, 'sections stay collapsible');
  const viewButtons = list.controls.filter(node => node.props?.['aria-pressed'] !== undefined);
  assert.ok(viewButtons.length > 0);
  assert.ok(viewButtons.every(node => node.props?.disabled !== true), 'views stay switchable');

  const board = renderPanel(ready({ writable: false }), fixture({ extraOld: true }));
  const timeline = board.controls.find(node => node.props?.children === 'panel.openTimeline');
  assert.notEqual(timeline?.props?.disabled, true, 'Open timeline stays usable');
  const boardTag = board.controls.find(node => node.props?.['aria-label'] === 'panel.readOnly');
  assert.equal(boardTag?.props?.disabled, true, 'board tag editing stays blocked');
});

test('a multi-tag Session renders exactly one tag editor in Tags view', () => {
  const data = fixture({ tags: { 'session-1': ['a', 'b'] } });
  const snapshot = ready({
    state: {
      version: 2,
      tags: { 'session-1': ['a', 'b'] },
      prefs: { archived: false, groupBy: 'tag', collapsed: [], view: 'list' },
      updatedAt: 1,
    },
  });
  const { tagEditors } = renderPanel(snapshot, data, { initialState: { 2: 'session-1' } });
  assert.equal(tagEditors, 1);
});

test('a collapsed section cannot claim the tag editor', () => {
  const data = fixture({ tags: { 'session-1': ['a', 'b'] } });
  const snapshot = ready({
    state: {
      version: 2,
      tags: { 'session-1': ['a', 'b'] },
      prefs: { archived: false, groupBy: 'tag', collapsed: ['tag:a'], view: 'list' },
      updatedAt: 1,
    },
  });
  const { tagEditors } = renderPanel(snapshot, data, { initialState: { 2: 'session-1' } });
  assert.equal(tagEditors, 1);
});

test('the tag-limit notice renders', () => {
  const { classes } = renderPanel(ready(), fixture(), {
    initialState: { 6: 'Tag limit reached; 1 tag was not added.' },
  });
  assert.ok(hasClass(classes, 'so-notice'));
  assert.ok(hasClass(classes, 'muted'));
});

test('the list view renders a tagged, agent-running row', () => {
  const data = fixture({ tags: { 'session-1': ['Review'] }, agents: { 'session-1': { total: 2, running: 1 } } });
  const snapshot = ready({
    state: {
      version: 2,
      tags: { 'session-1': ['Review'] },
      prefs: { archived: false, groupBy: 'tag', collapsed: [], view: 'list' },
      updatedAt: 1,
    },
    agents: { 'session-1': { total: 2, running: 1 } },
  });
  const { classes } = renderPanel(snapshot, data);
  assert.ok(hasClass(classes, 'so-row'));
  assert.ok(hasClass(classes, 'so-tag'));
  assert.ok([...classes].some(value => value.split(/\s+/).includes('so-agentBadge') && value.includes('on')));
});
