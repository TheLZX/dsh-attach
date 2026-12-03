/**
 * Shared predicates for DSH session and workspace rows.
 *
 * The Host's subagent counter and the panel's list filter must agree on what
 * a subagent row is, and grouping must agree on a workspace's identity. The
 * Host's parent-link walk lives with `src/host/agents.js`.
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
 * Stable identity of a workspace row.
 * @param {object | null | undefined} workspace
 * @returns {string | undefined}
 */
export function workspaceIdOf(workspace) {
  return workspace?.workspaceId;
}
