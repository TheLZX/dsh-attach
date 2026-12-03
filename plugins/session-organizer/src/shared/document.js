/**
 * The organizer document: tags per Session and view preferences.
 *
 * This module is the single definition of the tag and preference rules. The
 * Host imports it to normalize what it reads and writes; the Client bundles it
 * through esbuild, so the two halves cannot drift. It has no Node or React
 * dependencies.
 *
 * Document shape (version 2):
 * `{ version: 2, tags: { [sessionId]: string[] }, prefs, updatedAt }`
 * Version 1 carried plugin-owned groups; they are dropped, because grouping
 * is derived from tags and attributes instead of stored as an entity.
 */

/** Case-insensitive identity of a tag, without changing its spelling. */
export function tagKey(value) {
  return String(value ?? '').toLowerCase();
}

/** Longest accepted Session id. */
export const MAX_SESSION_ID_LENGTH = 200;

/** @param {unknown} value @returns {boolean} */
export function isValidSessionId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_SESSION_ID_LENGTH;
}

/** Longest accepted tag, in characters. */
export const MAX_TAG_LENGTH = 32;

/** Distinct tags kept per Session. */
export const MAX_TAGS_PER_SESSION = 12;

/** Named grouping values used by the switch and the derivations. */
export const TIMELINE_GROUP = 'day';
export const TAG_GROUP = 'tag';
export const WORKSPACE_GROUP = 'workspace';
export const FLAT_GROUP = 'none';

/** Supported list-view groupings, in switcher order. */
export const GROUP_OPTIONS = Object.freeze([
  Object.freeze({ value: TIMELINE_GROUP, labelKey: 'panel.group.day' }),
  Object.freeze({ value: TAG_GROUP, labelKey: 'panel.group.tag' }),
  Object.freeze({ value: WORKSPACE_GROUP, labelKey: 'panel.group.workspace' }),
  Object.freeze({ value: FLAT_GROUP, labelKey: 'panel.group.none' }),
]);

export const GROUP_BY = GROUP_OPTIONS.map(option => option.value);

/** Board first, then one list entry per grouping. */
export const VIEW_OPTIONS = Object.freeze([
  Object.freeze({ kind: 'board', labelKey: 'panel.view.board' }),
  ...GROUP_OPTIONS.map(option => Object.freeze({
    kind: 'list',
    groupBy: option.value,
    labelKey: option.labelKey,
  })),
]);

/**
 * The panel's view mode for a preferences object; one place decides that an
 * unknown or missing value falls back to the board.
 * @param {unknown} prefs
 * @returns {'board' | 'list'}
 */
export function viewOf(prefs) {
  return isObject(prefs) && prefs.view === 'list' ? 'list' : 'board';
}

/**
 * Day buckets in Timeline order. `startOffsetMs` is the earliest age relative
 * to local midnight that still belongs to the bucket.
 */
export const DAY_BUCKET_TABLE = Object.freeze([
  Object.freeze({ key: 'today', startOffsetMs: 0 }),
  Object.freeze({ key: 'yesterday', startOffsetMs: -86_400_000 }),
  Object.freeze({ key: 'week', startOffsetMs: -7 * 86_400_000 }),
  Object.freeze({ key: 'earlier', startOffsetMs: -Infinity }),
]);

export const DAY_BUCKETS = Object.freeze(DAY_BUCKET_TABLE.map(bucket => bucket.key));

/** The bucket the board's Today column uses. */
export const TODAY_BUCKET = DAY_BUCKETS[0];

/** @param {string} bucket @returns {string} */
export function daySectionKey(bucket) {
  return `day:${bucket}`;
}

/** The collapse keys a fresh document starts with. */
export const DEFAULT_COLLAPSED = Object.freeze([daySectionKey(DAY_BUCKETS[DAY_BUCKETS.length - 1])]);

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * One tag spelling: no leading '#', single dashes, bounded length.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeTag(value) {
  return String(value ?? '')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .slice(0, MAX_TAG_LENGTH);
}

/**
 * Merge one tag operation and report additions the cap refused.
 * @param {readonly string[]} existing
 * @param {{ add?: readonly unknown[], remove?: readonly unknown[], set?: readonly unknown[] }} operation
 * @returns {{ tags: string[], dropped: number }}
 */
function mergePlan(existing, operation = {}) {
  const setMode = Array.isArray(operation.set);
  const removed = new Set((Array.isArray(operation.remove) ? operation.remove : [])
    .map(tag => tagKey(normalizeTag(tag)))
    .filter(key => key !== ''));
  const next = setMode
    ? []
    : (Array.isArray(existing) ? existing : []).filter(tag => !removed.has(tagKey(tag)));
  let dropped = 0;
  const droppedKeys = new Set();
  for (const raw of setMode ? operation.set : (Array.isArray(operation.add) ? operation.add : [])) {
    const tag = normalizeTag(raw);
    if (tag === '') continue;
    const key = tagKey(tag);
    if (next.some(existingTag => tagKey(existingTag) === key)) continue;
    if (next.length >= MAX_TAGS_PER_SESSION) {
      if (!droppedKeys.has(key)) { droppedKeys.add(key); dropped += 1; }
      continue;
    }
    next.push(tag);
  }
  return { tags: next, dropped };
}

/**
 * Apply removals and additions, deduplicating case-insensitively. Additions
 * beyond `MAX_TAGS_PER_SESSION` are dropped.
 * @param {readonly string[]} existing
 * @param {readonly unknown[] | undefined} add
 * @param {readonly unknown[] | undefined} remove
 * @returns {string[]}
 */
export function mergeTags(existing, add, remove) {
  return mergePlan(existing, { add, remove }).tags;
}

/**
 * Plan one tag operation over an existing list. The result is authoritative
 * for the request: `dropped` counts additions refused by the per-Session cap.
 * @param {readonly string[]} existing
 * @param {{ add?: readonly unknown[], remove?: readonly unknown[], set?: readonly unknown[] }} operation
 * @returns {{ tags: string[], dropped: number }}
 */
export function planTagOperation(existing, operation = {}) {
  return mergePlan(existing, operation);
}

/**
 * Set or remove one Session's tags in a tags map. The empty list deletes the
 * key, which is the only place that rule lives.
 * @param {Record<string, string[]>} tags
 * @param {string} sessionId
 * @param {readonly string[]} list
 * @returns {Record<string, string[]>}
 */
export function setSessionTags(tags, sessionId, list) {
  const next = isObject(tags) ? { ...tags } : {};
  if (!Array.isArray(list) || list.length === 0) delete next[sessionId];
  else next[sessionId] = [...list];
  return next;
}

/**
 * @param {unknown} value
 * @param {boolean} [resetCollapsed] - Drop the previous layout's fold keys while migrating.
 * @returns {{ archived: boolean, groupBy: string, collapsed: string[], view: 'board' | 'list' }}
 */
export function normalizePrefs(value, resetCollapsed = false) {
  const prefs = isObject(value) ? value : {};
  const groupBy = typeof prefs.groupBy === 'string' && GROUP_BY.includes(prefs.groupBy) ? prefs.groupBy : TIMELINE_GROUP;
  const collapsed = resetCollapsed
    ? [...DEFAULT_COLLAPSED]
    : Array.isArray(prefs.collapsed)
      ? prefs.collapsed.filter(key => typeof key === 'string' && key !== '').slice(0, 100)
      : [...DEFAULT_COLLAPSED];
  const view = viewOf(prefs);
  return { archived: prefs.archived === true, groupBy, collapsed, view };
}

/**
 * Whether a stored document predates the tags-only shape.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isLegacyState(value) {
  return isObject(value) && (value.version !== 2 || Array.isArray(value.groups));
}

/**
 * Coerce a stored document into version 2, dropping unknown and invalid rows.
 * @param {unknown} value
 * @returns {object}
 */
export function normalizeState(value) {
  const raw = isObject(value) ? value : {};
  const tags = {};
  if (isObject(raw.tags)) {
    for (const [sessionId, list] of Object.entries(raw.tags)) {
      if (!isValidSessionId(sessionId) || !Array.isArray(list)) continue;
      const normalized = mergeTags([], list, []);
      if (normalized.length > 0) tags[sessionId] = normalized;
    }
  }
  return {
    version: 2,
    tags,
    prefs: normalizePrefs(raw.prefs, isLegacyState(raw)),
    updatedAt: Number.isFinite(raw.updatedAt) ? Number(raw.updatedAt) : 0,
  };
}

/** @returns {object} a fresh document with independent arrays. */
export function emptyState() {
  return { version: 2, tags: {}, prefs: normalizePrefs(undefined), updatedAt: 0 };
}
