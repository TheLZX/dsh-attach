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

/** Longest accepted tag, in characters. */
export const MAX_TAG_LENGTH = 32;

/** Distinct tags kept per Session. */
export const MAX_TAGS_PER_SESSION = 12;

/** Supported list-view groupings, in switcher order. */
export const GROUP_OPTIONS = Object.freeze([
  Object.freeze({ value: 'day', labelKey: 'panel.group.day' }),
  Object.freeze({ value: 'tag', labelKey: 'panel.group.tag' }),
  Object.freeze({ value: 'workspace', labelKey: 'panel.group.workspace' }),
  Object.freeze({ value: 'none', labelKey: 'panel.group.none' }),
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

/** The collapse keys a fresh document starts with. */
export const DEFAULT_COLLAPSED = ['day:earlier'];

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
 * Apply removals and additions, deduplicating case-insensitively.
 * @param {readonly string[]} existing
 * @param {readonly unknown[] | undefined} add
 * @param {readonly unknown[] | undefined} remove
 * @returns {string[]}
 */
export function mergeTags(existing, add, remove) {
  const removed = new Set((Array.isArray(remove) ? remove : [])
    .map(tag => tagKey(normalizeTag(tag)))
    .filter(tag => tag !== ''));
  const next = (Array.isArray(existing) ? existing : []).filter(tag => !removed.has(tagKey(tag)));
  for (const raw of Array.isArray(add) ? add : []) {
    const tag = normalizeTag(raw);
    if (tag === '') continue;
    if (next.some(existingTag => tagKey(existingTag) === tagKey(tag))) continue;
    if (next.length >= MAX_TAGS_PER_SESSION) break;
    next.push(tag);
  }
  return next;
}

/**
 * Plan one tag operation over an existing list. The result is authoritative
 * for the request: `dropped` counts additions refused by the per-Session cap.
 * @param {readonly string[]} existing
 * @param {{ add?: readonly unknown[], remove?: readonly unknown[], set?: readonly unknown[] }} operation
 * @returns {{ tags: string[], dropped: number }}
 */
export function planTagOperation(existing, operation = {}) {
  const current = Array.isArray(existing) ? existing : [];
  const setMode = Array.isArray(operation.set);
  const tags = setMode
    ? mergeTags([], operation.set, [])
    : mergeTags(current, operation.add, operation.remove);

  const removed = new Set((Array.isArray(operation.remove) ? operation.remove : [])
    .map(tag => tagKey(normalizeTag(tag)))
    .filter(key => key !== ''));
  const base = setMode ? [] : current.filter(tag => !removed.has(tagKey(tag)));
  const baseKeys = new Set(base.map(tag => tagKey(tag)));
  const additions = new Set();
  for (const raw of setMode ? operation.set : (Array.isArray(operation.add) ? operation.add : [])) {
    const key = tagKey(normalizeTag(raw));
    if (key !== '' && !baseKeys.has(key)) additions.add(key);
  }
  const intended = base.length + additions.size;
  const dropped = tags.length >= MAX_TAGS_PER_SESSION ? Math.max(0, intended - tags.length) : 0;
  return { tags, dropped };
}

/**
 * @param {unknown} value
 * @param {boolean} [resetCollapsed] - Drop the previous layout's fold keys while migrating.
 * @returns {{ archived: boolean, groupBy: string, collapsed: string[], view: 'board' | 'list' }}
 */
export function normalizePrefs(value, resetCollapsed = false) {
  const prefs = isObject(value) ? value : {};
  const groupBy = typeof prefs.groupBy === 'string' && GROUP_BY.includes(prefs.groupBy) ? prefs.groupBy : 'day';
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
      if (sessionId === '' || sessionId.length > 200 || !Array.isArray(list)) continue;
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
