/**
 * Archive a Session through DSH's public action.
 *
 * DSH refuses to archive a Session with active work with `WorkspaceArchiveError`
 * and `rpcError.code === 'workspace/session-active'`. The UI may ask the user
 * to confirm and retry with `{ stopActivity: true }`; this module owns that
 * error shape and the retry so the panel does not parse DSH protocol details.
 */

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isActiveWorkRefusal(error) {
  return error !== null && typeof error === 'object'
    && error.name === 'WorkspaceArchiveError'
    && error.rpcError?.code === 'workspace/session-active';
}

/**
 * Human-readable activity kinds from a refusal, or an empty string.
 * @param {unknown} error
 * @returns {string}
 */
export function activityDetail(error) {
  const activity = error?.rpcError?.details?.activity;
  if (!Array.isArray(activity)) return '';
  return activity
    .map(entry => (entry !== null && typeof entry === 'object' && typeof entry.kind === 'string' ? entry.kind : ''))
    .filter(Boolean)
    .join(', ');
}

/**
 * @param {string} id
 * @param {{ archiveSession: (id: string, options?: object) => Promise<unknown>,
 *   confirm: (message: string) => boolean, t: (key: string, params?: object) => string }} deps
 * @returns {Promise<{ archived: boolean, cancelled?: boolean, error?: unknown }>}
 */
export async function archiveSessionWithConfirmation(id, { archiveSession, confirm, t }) {
  try {
    await archiveSession(id);
    return { archived: true };
  } catch (error) {
    if (!isActiveWorkRefusal(error)) return { archived: false, error };
    const detail = activityDetail(error);
    const message = t('panel.archiveRunning', {
      detail: detail === '' ? t('panel.runningWork') : detail,
    });
    if (typeof confirm !== 'function' || confirm(message) !== true) {
      return { archived: false, cancelled: true };
    }
    try {
      await archiveSession(id, { stopActivity: true });
      return { archived: true };
    } catch (next) {
      return { archived: false, error: next };
    }
  }
}
