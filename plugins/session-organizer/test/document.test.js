import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DAY_BUCKET_TABLE,
  DAY_BUCKETS,
  DEFAULT_COLLAPSED,
  GROUP_BY,
  GROUP_OPTIONS,
  MAX_SESSION_ID_LENGTH,
  MAX_TAG_LENGTH,
  daySectionKey,
  MAX_TAGS_PER_SESSION,
  emptyState,
  isLegacyState,
  isValidSessionId,
  normalizePrefs,
  normalizeState,
  normalizeTag,
  planTagOperation,
  setSessionTags,
  tagKey,
  TIMELINE_GROUP,
  VIEW_OPTIONS,
  viewOf,
} from '../src/shared/document.js';

test('normalizeTag trims, strips hashes, joins whitespace and bounds length', () => {
  assert.equal(normalizeTag('#alpha'), 'alpha');
  assert.equal(normalizeTag(' two  words '), 'two-words');
  assert.equal(normalizeTag('##bug'), 'bug');
  assert.equal(normalizeTag(''), '');
  assert.equal(normalizeTag(undefined), '');
  assert.equal(normalizeTag('x'.repeat(MAX_TAG_LENGTH + 8)).length, MAX_TAG_LENGTH);
});

test('planTagOperation removes first, adds new spellings and caps the list', () => {
  assert.deepEqual(planTagOperation(['A', 'b'], { add: ['a', 'c'] }).tags, ['A', 'b', 'c']);
  assert.deepEqual(planTagOperation(['A', 'b'], { remove: ['a'] }).tags, ['b']);
  assert.deepEqual(planTagOperation([], { add: ['#Review', 'review'] }).tags, ['Review']);

  const many = Array.from({ length: MAX_TAGS_PER_SESSION + 4 }, (_, index) => `tag-${index}`);
  assert.equal(planTagOperation([], { add: many }).tags.length, MAX_TAGS_PER_SESSION);
});

test('normalizePrefs supplies the board entry defaults and validates stored values', () => {
  assert.deepEqual(normalizePrefs({}), {
    archived: false,
    groupBy: 'day',
    collapsed: [...DEFAULT_COLLAPSED],
    view: 'board',
  });
  assert.deepEqual(normalizePrefs({ groupBy: 'tag', view: 'list', archived: true, collapsed: ['x'] }), {
    archived: true,
    groupBy: 'tag',
    collapsed: ['x'],
    view: 'list',
  });
  assert.equal(normalizePrefs({ groupBy: 'bogus' }).groupBy, 'day');
  assert.equal(normalizePrefs({ view: 'bogus' }).view, 'board');
});

test('normalizePrefs resets fold keys during migration only', () => {
  assert.deepEqual(normalizePrefs({ collapsed: ['tag:x'] }, true).collapsed, [...DEFAULT_COLLAPSED]);
  assert.deepEqual(normalizePrefs({ collapsed: ['tag:x'] }).collapsed, ['tag:x']);
});

test('isLegacyState detects version-1 documents and old group arrays', () => {
  assert.equal(isLegacyState({ version: 1 }), true);
  assert.equal(isLegacyState({ version: 2, groups: [] }), true);
  assert.equal(isLegacyState({ version: 2 }), false);
  assert.equal(isLegacyState(null), false);
});

test('normalizeState migrates version 1 by dropping groups and resetting folds', () => {
  const migrated = normalizeState({
    version: 1,
    groups: [{ id: 'g1', path: '/tmp/x' }],
    assignments: { 'session-1': 'g1' },
    prefs: { archived: true, collapsed: ['other'] },
    tags: { 'session-1': ['Review'] },
    updatedAt: 5,
  });
  assert.equal(migrated.version, 2);
  assert.equal(Object.hasOwn(migrated, 'groups'), false);
  assert.equal(Object.hasOwn(migrated, 'assignments'), false);
  assert.deepEqual(migrated.tags, { 'session-1': ['Review'] });
  assert.deepEqual(migrated.prefs, {
    archived: true,
    groupBy: 'day',
    collapsed: [...DEFAULT_COLLAPSED],
    view: 'board',
  });
  assert.equal(migrated.updatedAt, 5);
});

test('normalizeState keeps version-2 preferences and normalizes tags', () => {
  const state = normalizeState({
    version: 2,
    prefs: { groupBy: 'tag', view: 'list', collapsed: ['tag:x'] },
    tags: {
      'session-1': ['#Review', 'review', 'two words'],
      'session-2': 'not-an-array',
      '': ['ignored'],
    },
  });
  assert.deepEqual(state.tags, { 'session-1': ['Review', 'two-words'] });
  assert.deepEqual(state.prefs, {
    archived: false,
    groupBy: 'tag',
    collapsed: ['tag:x'],
    view: 'list',
  });
});

test('emptyState returns independent documents', () => {
  const first = emptyState();
  first.prefs.collapsed.push('tag:x');
  first.tags['session-1'] = ['a'];
  const second = emptyState();
  assert.deepEqual(second.prefs.collapsed, [...DEFAULT_COLLAPSED]);
  assert.deepEqual(second.tags, {});
});

test('tagKey lowercases without normalizing', () => {
  assert.equal(tagKey('Review'), 'review');
  assert.equal(tagKey('#A B'), '#a b');
  assert.equal(tagKey(undefined), '');
});

test('the view registry is the single source for switcher entries', () => {
  assert.deepEqual(GROUP_BY, GROUP_OPTIONS.map(option => option.value));
  assert.deepEqual(VIEW_OPTIONS.map(option => option.kind), ['board', 'list', 'list', 'list', 'list']);
  assert.deepEqual(VIEW_OPTIONS.slice(1).map(option => option.groupBy), GROUP_BY);
  assert.equal(GROUP_OPTIONS[0].value, TIMELINE_GROUP);
  assert.equal(normalizePrefs({}).groupBy, TIMELINE_GROUP);
  assert.equal(viewOf({ view: 'list' }), 'list');
  assert.equal(viewOf({ view: 'bogus' }), 'board');
  assert.equal(viewOf(undefined), 'board');
});

test('the cap holds when a full Session gains another tag', () => {
  const full = Array.from({ length: MAX_TAGS_PER_SESSION }, (_, index) => `tag-${index}`);
  assert.equal(planTagOperation(full, { add: ['overflow'] }).tags.length, MAX_TAGS_PER_SESSION);
  assert.deepEqual(planTagOperation(full, { add: ['overflow'] }), { tags: full, dropped: 1 });
});

test('planTagOperation reports drops for set and keeps duplicates quiet', () => {
  const many = Array.from({ length: MAX_TAGS_PER_SESSION + 1 }, (_, index) => `tag-${index}`);
  assert.equal(planTagOperation([], { add: many }).tags.length, MAX_TAGS_PER_SESSION);
  assert.equal(planTagOperation([], { add: many }).dropped, 1);
  assert.deepEqual(planTagOperation(['A'], { add: ['a'] }), { tags: ['A'], dropped: 0 });
  assert.deepEqual(planTagOperation(['a', 'b'], { remove: ['a'], add: ['c'] }), { tags: ['b', 'c'], dropped: 0 });
  assert.deepEqual(planTagOperation(['a'], { set: ['b', 'c'] }), { tags: ['b', 'c'], dropped: 0 });
});

test('setSessionTags owns the empty-key rule without mutating the input', () => {
  const tags = { a: ['x'], b: ['y'] };
  assert.deepEqual(setSessionTags(tags, 'a', []), { b: ['y'] });
  assert.deepEqual(setSessionTags(tags, 'a', ['z']), { a: ['z'], b: ['y'] });
  assert.deepEqual(tags, { a: ['x'], b: ['y'] });
});

test('dropped counts distinct tags, not duplicate requests', () => {
  const full = Array.from({ length: MAX_TAGS_PER_SESSION }, (_, index) => `tag-${index}`);
  assert.deepEqual(planTagOperation(full, { add: ['x', 'X'] }), { tags: full, dropped: 1 });
  assert.deepEqual(planTagOperation(full, { add: ['x', 'y', 'X'] }), { tags: full, dropped: 2 });
});

test('day buckets and the default collapse share one key', () => {
  assert.deepEqual([...DAY_BUCKETS], ['today', 'yesterday', 'week', 'earlier']);
  assert.deepEqual([...DEFAULT_COLLAPSED], [daySectionKey('earlier')]);
  assert.equal(daySectionKey('earlier'), 'day:earlier');
});

test('isValidSessionId uses the shared 200-character limit', () => {
  assert.equal(MAX_SESSION_ID_LENGTH, 200);
  assert.equal(isValidSessionId('x'.repeat(200)), true);
  assert.equal(isValidSessionId('x'.repeat(201)), false);
  assert.equal(isValidSessionId(''), false);
  assert.equal(isValidSessionId(5), false);
});

test('the day bucket table is the one ordered source', () => {
  assert.deepEqual(DAY_BUCKET_TABLE.map(bucket => bucket.key), [...DAY_BUCKETS]);
  assert.equal(DEFAULT_COLLAPSED[0], daySectionKey(DAY_BUCKETS[DAY_BUCKETS.length - 1]));
});
