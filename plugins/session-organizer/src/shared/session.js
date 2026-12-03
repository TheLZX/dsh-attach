/**
 * Shared predicates for DSH session and workspace rows.
 *
 * The Host's subagent counter and the panel's list filter must agree on what
 * a subagent row is, and grouping must agree on a workspace's identity.
 */

/**
 * Whether a Session list row is a subagent. DSH marks these with
 * `origin === 'subagent'`; a parent link alone is not enough, because a fork
 * keeps its parent id while remaining a normal Session.
 * @param {object | null | undefined} session
 * @returns {boolean}
 */
export function isSubagentSession(session) {
  return session !== null && typeof session === 'object' && session.origin === 'subagent';
}

/**
 * The parent link used to walk a subagent chain, or null when there is none.
 * @param {object | null | undefined} session
 * @returns {string | null}
 */
export function parentSessionIdOf(session) {
  const parent = session?.parentSessionId;
  return typeof parent === 'string' && parent !== '' ? parent : null;
}

/**
 * Stable identity of a workspace row.
 * @param {object | null | undefined} workspace
 * @returns {string | undefined}
 */
export function workspaceIdOf(workspace) {
  return workspace?.workspaceId ?? workspace?.id;
}
