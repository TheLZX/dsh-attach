/**
 * The localized notice for a tag response that dropped additions.
 * @param {number} dropped
 * @param {(key: string, params?: object) => string} t
 * @returns {string | null}
 */
export function tagLimitNotice(dropped, t) {
  return Number.isFinite(dropped) && dropped > 0
    ? t('panel.tagLimit', { count: dropped })
    : null;
}
