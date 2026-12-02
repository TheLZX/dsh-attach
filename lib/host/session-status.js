/**
 * Host-side Session status facts for the terminal session board.
 *
 * The attach bridge is the only place that sees every Session's live
 * `turn/end` event and every interaction it is holding, so it keeps the small
 * amount of cross-Session state the TUI needs:
 *
 * - the last completed turn and whether it failed;
 * - the read position used to decide "finished while I was away";
 * - the highest-precedence pending interaction.
 *
 * The records live in Host memory and start empty. A turn that ends while this
 * bridge runs is unread until a client opens the Session (or marks it read);
 * history that ended before the bridge started reads as read. This mirrors the
 * Web client's reading-state lifetime without adding a new service dependency.
 */
const PENDING_RANK = Object.freeze({ approval: 0, 'plan review': 1, question: 1 });

/** Pending kinds the bridge can observe for one Session. */
function isApprovalVisible(approvals) {
  return approvals !== 'web' && approvals !== 'off';
}

function isQuestionVisible(questions) {
  return questions !== 'web' && questions !== 'off';
}

export class SessionStatus {
  #ctx;
  #pendingOf;
  #lastTurns = new Map();
  #readTurns = new Map();
  #pendingApprovalsVisible;
  #pendingQuestionsVisible;
  #dispose;

  /**
   * @param {object} ctx - Host Cordis context
   * @param {{approvals?: string, questions?: string}} config
   * @param {{pendingOf?: (sessionId: string) => object|null}} [options]
   */
  constructor(ctx, config = {}, { pendingOf } = {}) {
    this.#ctx = ctx;
    this.#pendingOf = typeof pendingOf === 'function' ? pendingOf : () => null;
    this.#pendingApprovalsVisible = isApprovalVisible(config?.approvals ?? 'tui');
    this.#pendingQuestionsVisible = isQuestionVisible(config?.questions ?? 'tui');
    const onEvent = (session, event) => this.#onSessionEvent(session, event);
    let dispose;
    try {
      dispose = typeof ctx?.on === 'function' ? ctx.on('session/event', onEvent) : undefined;
    } catch {
      // An older Host without the event bus still gets the bridge; it simply
      // cannot report completed turns.
      dispose = undefined;
    }
    this.#dispose = typeof dispose === 'function'
      ? dispose
      : () => ctx?.off?.('session/event', onEvent);
  }

  /** Whether at least one pending-interaction kind is visible to this bridge. */
  get pendingKnown() {
    return this.#pendingApprovalsVisible || this.#pendingQuestionsVisible;
  }

  /** Whether both approval and question requests are visible to this bridge. */
  get pendingComplete() {
    return this.#pendingApprovalsVisible && this.#pendingQuestionsVisible;
  }

  /** Record one completed turn. A turn that ends while the bridge runs is unread. */
  #onSessionEvent(session, event) {
    if (event?.type !== 'turn/end') return;
    const sessionId = String(session?.id ?? '');
    if (sessionId === '') return;
    const turn = Number(event?.data?.turn);
    if (!Number.isSafeInteger(turn) || turn < 0) return;
    this.#lastTurns.set(sessionId, {
      turn,
      at: Date.now(),
      failed: event?.data?.reason?.kind === 'error',
    });
  }

  /**
   * Add the board facts to one `session.list` row.
   *
   * @param {object} summary - `summarizeSession` output
   * @param {object|null} [pending] - highest-precedence pending interaction
   * @returns {object}
   */
  decorate(summary, pending = this.#pendingOf(String(summary?.sessionId ?? ''))) {
    const sessionId = String(summary?.sessionId ?? '');
    const lastTurn = this.#lastTurns.get(sessionId) ?? null;
    const readTurn = this.#readTurns.get(sessionId) ?? 0;
    return {
      ...summary,
      pending: pending ?? null,
      pendingKnown: this.pendingKnown,
      pendingComplete: this.pendingComplete,
      lastTurn,
      unread: lastTurn !== null && lastTurn.turn > readTurn,
    };
  }

  /**
   * Mark one Session read through its latest observed turn.
   *
   * The local map is authoritative for this bridge. When the Web reading
   * service is present, mirror the mark so a Web client and the TUI agree;
   * older profiles simply skip it.
   *
   * @param {string} sessionId
   */
  markRead(sessionId) {
    const id = String(sessionId ?? '');
    if (id === '') return;
    const lastTurn = this.#lastTurns.get(id);
    const throughTurn = lastTurn?.turn ?? this.#readTurns.get(id) ?? 0;
    this.#readTurns.set(id, Math.max(throughTurn, this.#readTurns.get(id) ?? 0));
    if (lastTurn === null || lastTurn === undefined) return;
    try {
      const service = typeof this.#ctx?.get === 'function' ? this.#ctx.get('sessionStatus') : undefined;
      if (service === null || service === undefined || typeof service.mark !== 'function') return;
      Promise.resolve(service.mark(id, { type: 'read', throughTurn: lastTurn.turn })).catch(() => {
        // Reading-state sync is best effort; the local record still advances.
      });
    } catch {
      // An optional Host service must never break opening a Session.
    }
  }

  dispose() {
    try {
      this.#dispose?.();
    } catch {
      // A Host shutting down may already have dropped its listeners.
    }
    this.#lastTurns.clear();
    this.#readTurns.clear();
  }
}

/**
 * Pick the highest-precedence pending interaction for the board.
 * Approvals outrank questions; within one kind the oldest wait wins.
 *
 * @param {Iterable<object>} entries - bridge pending entries
 * @param {string} sessionId
 * @returns {{kind: string, toolName: string|null, at: number, count: number}|null}
 */
export function summarizePending(entries, sessionId) {
  let best = null;
  let count = 0;
  for (const entry of entries) {
    if (entry?.settled === true || String(entry?.sessionId ?? '') !== String(sessionId)) continue;
    const planReview = entry.kind === 'question'
      && Array.isArray(entry.request?.questions)
      && entry.request.questions.some((question) => question?.intent?.kind === 'plan-review');
    const kind = planReview ? 'plan review' : entry.kind === 'question' ? 'question' : 'approval';
    const candidate = {
      kind,
      toolName: typeof entry.request?.toolName === 'string' ? entry.request.toolName : null,
      at: Number(entry.at) || 0,
    };
    count += 1;
    if (
      best === null ||
      PENDING_RANK[candidate.kind] < PENDING_RANK[best.kind] ||
      (PENDING_RANK[candidate.kind] === PENDING_RANK[best.kind] && candidate.at < best.at)
    ) {
      best = candidate;
    }
  }
  return best === null ? null : { ...best, count };
}
