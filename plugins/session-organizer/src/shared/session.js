/**
 * Shared predicates for DSH session and workspace rows.
 *
 * The Host's subagent counter and the panel's list filter must agree on what
 * a subagent row is, and grouping must agree on a workspace's identity.
 */

/**
 * Whether a Session list row is a subagent (not a root Session).
 * @param {object | null | undefined} session
 * @returns {boolean}
 */
export function isSubagentSession(session) {
  return session !== null && typeof session === 'object'
    && (session.origin === 'subagent'
      || session.parentId !== undefined
      || session.parentSessionId !== undefined);
}

/**
 * Stable identity of a workspace row.
 * @param {object | null | undefined} workspace
 * @returns {string | undefined}
 */
export function workspaceIdOf(workspace) {
  return workspace?.workspaceId ?? workspace?.id;
}
