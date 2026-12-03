/**
 * Root-session subagent counts for the panel.
 *
 * The panel does not list subagent rows, so the Host derives each root Session's
 * `{ total, running }` from the session controller, walking `parentSessionId`
 * links up to the first non-subagent ancestor. Results are cached briefly; a
 * controller or list failure is a 503, never an empty map, so the panel can
 * keep the counts it already shows.
 *
 * No HTTP or Cordis imports: the factory takes a controller getter and a clock.
 */

import { isSubagentSession } from '../shared/session.js';

const DEFAULT_CACHE_MS = 5_000;
const LIST_TIMEOUT_MS = 5_000;

/** @param {object | null | undefined} session @returns {string | null} */
function parentSessionIdOf(session) {
  const parent = session?.parentSessionId;
  return typeof parent === 'string' && parent !== '' ? parent : null;
}

/** @param {string} message @returns {Error & { statusCode: number }} */
function unavailable(message) {
  return Object.assign(new Error(message), { statusCode: 503 });
}

/**
 * @param {{ getController: () => object | undefined | null,
 *   cacheMs?: number, now?: () => number }} options
 * @returns {{ counts: () => Promise<{ counts: Record<string, { total: number, running: number }> }> }}
 */
export function createSubagentCounts({ getController, cacheMs = DEFAULT_CACHE_MS, now = Date.now }) {
  let cache = { at: 0, value: null };

  async function counts() {
    const startedAt = now();
    if (cache.value !== null && startedAt - cache.at < cacheMs) return cache.value;

    const controller = getController();
    if (controller === undefined || controller === null || typeof controller.list !== 'function') {
      throw unavailable('the session controller is unavailable');
    }

    let items;
    try {
      const value = await controller.list({}, AbortSignal.timeout(LIST_TIMEOUT_MS));
      items = Array.isArray(value?.items) ? value.items : [];
    } catch (error) {
      throw unavailable(`cannot read the session list: ${error instanceof Error ? error.message : String(error)}`);
    }

    const byId = new Map();
    for (const item of items) {
      const id = typeof item?.sessionId === 'string' ? item.sessionId : '';
      if (id !== '') byId.set(id, item);
    }
    const result = {};
    const roots = new Map();
    const rootOf = (sessionId) => {
      if (roots.has(sessionId)) return roots.get(sessionId);
      let current = byId.get(sessionId);
      const seen = new Set();
      while (current !== undefined && isSubagentSession(current)) {
        if (seen.has(current.sessionId)) { current = undefined; break; }
        seen.add(current.sessionId);
        const parent = parentSessionIdOf(current);
        current = parent === null ? undefined : byId.get(parent);
      }
      const root = typeof current?.sessionId === 'string' ? current.sessionId : null;
      roots.set(sessionId, root);
      return root;
    };
    for (const item of items) {
      if (!isSubagentSession(item)) continue;
      const root = rootOf(item.sessionId);
      if (root === null) continue;
      const entry = result[root] ?? { total: 0, running: 0 };
      entry.total += 1;
      if (item.running === true) entry.running += 1;
      result[root] = entry;
    }

    const value = { counts: result };
    cache = { at: now(), value };
    return value;
  }

  return { counts };
}
