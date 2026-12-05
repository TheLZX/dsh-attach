import { spawn, spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';

const SOURCE = 'dsh-attach';
/** Herdr answers on the socket quickly; a stuck server must not pile up work. */
const REQUEST_TIMEOUT_MS = 600;

/**
 * Herdr revokes report authority per (pane, source) when `release-agent` runs,
 * and silently drops later reports from a revoked source. The TUI quits with a
 * release on every exit, so a shared source would make the NEXT process in the
 * same pane unable to report. One source per process keeps each run's
 * authority independent of its predecessor's.
 */
function reporterSource() {
  return `${SOURCE}-${process.pid}`;
}
const AGENT = 'dsh';

/**
 * Read the caller context Herdr injects into every managed pane. Outside a
 * Herdr pane this returns null and every report becomes a no-op.
 * @param {NodeJS.ProcessEnv} env
 */
export function herdrContext(env = process.env) {
  if (env.HERDR_ENV !== '1') return null;
  const pane = typeof env.HERDR_PANE_ID === 'string' ? env.HERDR_PANE_ID : '';
  const bin = typeof env.HERDR_BIN_PATH === 'string' ? env.HERDR_BIN_PATH : '';
  if (pane === '' || bin === '') return null;
  return { pane, bin, socket: env.HERDR_SOCKET_PATH ?? null };
}

/**
 * Build the socket round trip used to inspect and reclaim this pane.
 *
 * `pane report-agent` reports fail silently when another integration owns the
 * pane, so the only way to notice is to ask Herdr directly. Resolution is
 * `null` on every failure: reclaiming is best effort and must never throw.
 *
 * @param {string|null} socketPath
 * @param {{timeoutMs?: number}} [options]
 * @returns {((method: string, params: object) => Promise<any>)|null}
 */
export function createHerdrRequest(socketPath, { timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  if (typeof socketPath !== 'string' || socketPath === '') return null;
  let counter = 0;
  return (method, params) => new Promise((resolve) => {
    let settled = false;
    let socket = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      try {
        socket?.destroy();
      } catch {
        // Already closed.
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    timer.unref?.();
    try {
      socket = createConnection(socketPath);
    } catch {
      clearTimeout(timer);
      finish(null);
      return;
    }
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      counter += 1;
      const id = `dsh-attach:${process.pid}:${counter}`;
      socket.write(`${JSON.stringify({ id, method, params })}\n`);
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf('\n');
      if (newline === -1) {
        if (buffer.length > 1_000_000) {
          clearTimeout(timer);
          finish(null);
        }
        return;
      }
      clearTimeout(timer);
      try {
        finish(JSON.parse(buffer.slice(0, newline)));
      } catch {
        finish(null);
      }
    });
    socket.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });
    socket.on('close', () => {
      clearTimeout(timer);
      finish(null);
    });
  });
}


/**
 * The Herdr facts worth passing to model shell commands.
 * Only inject them when this process is actually inside a managed Herdr pane.
 * @param {NodeJS.ProcessEnv} env
 * @returns {Record<string, string>}
 */
export function herdrEnvironment(env = process.env) {
  if (herdrContext(env) === null) return {};
  const result = {};
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('HERDR_') || typeof value !== 'string' || value === '') continue;
    result[key] = value;
  }
  return result;
}

/**
 * Build `herdr pane report-agent` arguments. The resume command is attached
 * after `--` and must start with a plain command name on PATH.
 */
export function herdrReportArgs(context, state, { seq, message, sessionId, resume, source = SOURCE } = {}) {
  const args = [
    'pane',
    'report-agent',
    context.pane,
    '--source',
    source,
    '--agent',
    AGENT,
    '--state',
    state,
    '--seq',
    String(seq),
  ];
  if (typeof message === 'string' && message.trim() !== '') args.push('--message', message.trim());
  if (typeof sessionId === 'string' && sessionId !== '') args.push('--agent-session-id', sessionId);
  if (Array.isArray(resume) && resume.length > 0) args.push('--', ...resume);
  return args;
}

/**
 * Build `herdr pane report-metadata` arguments for the visible pane title and
 * agent display name. These are presentation-only; lifecycle state continues
 * to come from `pane report-agent`. Herdr's metadata command has no `--seq`
 * flag, unlike `report-agent`; adding one makes the whole metadata update
 * silently fail.
 */
export function herdrReportMetadataArgs(context, { title, displayAgent, clear = false, source = SOURCE } = {}) {
  const args = [
    'pane',
    'report-metadata',
    context.pane,
    '--source',
    source,
    '--agent',
    AGENT,
  ];
  if (clear) {
    args.push('--clear-title', '--clear-display-agent');
  } else {
    if (typeof title === 'string' && title !== '') args.push('--title', title);
    if (typeof displayAgent === 'string' && displayAgent !== '') args.push('--display-agent', displayAgent);
  }
  return args;
}

/**
 * Resolve the Herdr agent state.
 *
 * Background jobs count as work even when the model turn has ended: `herdr
 * agent wait` must not return while a job started by this agent is still live.
 * @param {{forcedState?: string|null, blocked?: boolean, running?: boolean, subagents?: number, jobs?: number}} input
 * @returns {'idle'|'working'|'blocked'}
 */
export function resolveHerdrState({ forcedState = null, blocked = false, running = false, subagents = 0, jobs = 0 } = {}) {
  if (typeof forcedState === 'string' && forcedState !== '') return forcedState;
  if (blocked) return 'blocked';
  return running || subagents > 0 || jobs > 0 ? 'working' : 'idle';
}

/**
 * Best-effort Herdr lifecycle reporter. Reports are detached and failures are
 * ignored: Herdr must never slow down or block the TUI.
 */
export class HerdrReporter {
  #context;
  #source;
  #spawn;
  #spawnSync;
  #now;
  #request = null;
  #seq = 0;
  #lastState = null;
  #lastMessage = null;
  #lastSession = null;
  #lastResume = null;
  #lastTitle = null;
  #released = false;
  /** All child spawns run in call order: the agent record must exist before
   * the metadata write that addresses it, or Herdr drops the metadata. */
  #queue = Promise.resolve();

  constructor(env = process.env, {
    spawn: spawnImpl = spawn,
    spawnSync: spawnSyncImpl = spawnSync,
    now = Date.now,
    request: requestImpl,
  } = {}) {
    this.#context = herdrContext(env);
    this.#source = reporterSource();
    this.#spawn = spawnImpl;
    this.#spawnSync = spawnSyncImpl;
    this.#now = now;
    this.#request = typeof requestImpl === 'function'
      ? requestImpl
      : createHerdrRequest(this.#context?.socket ?? null);
  }

  get active() {
    return this.#context !== null;
  }

  get pane() {
    return this.#context?.pane ?? null;
  }

  get source() {
    return this.#source;
  }

  #nextSeq() {
    this.#seq = Math.max(this.#now(), this.#seq + 1);
    return this.#seq;
  }

  /**
   * Report one semantic state. Repeated identical states (and blocked
   * messages) are dropped; a session change also refreshes the resume command.
   *
   * The report is queued, not sent: before every state report the reporter
   * checks whether another integration took the pane over (see
   * `#reclaimOwnership`). Herdr drops reports from a pane whose session
   * reference another integration owns, so a hijacked pane would otherwise
   * freeze its sidebar state forever.
   */
  report(state, { message, sessionId, resume } = {}) {
    if (this.#context === null || this.#released) return false;
    const normalizedMessage = typeof message === 'string' && message.trim() !== '' ? message.trim() : null;
    const sessionChanged = typeof sessionId === 'string' && sessionId !== this.#lastSession;
    if (state === this.#lastState && normalizedMessage === this.#lastMessage && !sessionChanged) return false;
    this.#lastState = state;
    this.#lastMessage = normalizedMessage;
    if (typeof sessionId === 'string') this.#lastSession = sessionId;
    if (Array.isArray(resume) && resume.length > 0) this.#lastResume = resume;
    this.#reportQueued(state, {
      message: normalizedMessage ?? undefined,
      sessionId,
      resume: sessionChanged ? resume : undefined,
    });
    return true;
  }

  #reportQueued(state, { message, sessionId, resume }) {
    this.#enqueue(async () => {
      const reclaimed = await this.#reclaimOwnership();
      this.#spawnCommand(herdrReportArgs(this.#context, state, {
        seq: this.#nextSeq(),
        message,
        sessionId,
        // A reclaim clears our agent record, resume included: restore it even
        // when this report itself did not change session.
        resume: reclaimed ? this.#lastResume : resume,
        source: this.#source,
      }));
      if (reclaimed && this.#lastTitle !== null) {
        this.#spawnCommand(herdrReportMetadataArgs(this.#context, {
          title: this.#lastTitle,
          displayAgent: this.#lastTitle,
          source: this.#source,
        }));
      }
    });
  }

  /**
   * Report the session title as the pane title and visible agent name. Herdr
   * caps both at 80 characters. Non-empty titles write unconditionally: the
   * spawned write can be lost (it is killed after 1.5s) or cleared behind this
   * process's back, and a lost write must not silence every later one — the
   * metadata command is presentation-only and idempotent. Empty titles clear,
   * deduped so a stuck failed-open loop cannot spam clears.
   */
  reportTitle(title) {
    if (this.#context === null || this.#released) return false;
    const normalized = typeof title === 'string'
      ? title.replace(/\s+/gu, ' ').trim().slice(0, 80)
      : '';
    if (normalized === '') {
      if (this.#lastTitle === null) return false;
      this.#lastTitle = null;
      this.#run(herdrReportMetadataArgs(this.#context, { clear: true, source: this.#source }));
      return true;
    }
    this.#lastTitle = normalized;
    this.#run(herdrReportMetadataArgs(this.#context, {
      title: normalized,
      displayAgent: normalized,
      source: this.#source,
    }));
    return true;
  }

  /**
   * Forget every dedupe fact so the next report/title write unconditionally.
   * Used after a reconnect: the Host or Herdr may have dropped the pane's
   * agent record while the TUI's view of the state is unchanged.
   */
  resync() {
    if (this.#context === null || this.#released) return false;
    this.#lastState = null;
    this.#lastMessage = null;
    this.#lastSession = null;
    this.#lastTitle = null;
    return true;
  }

  /** Release this pane when the user actually quits the TUI. */
  release() {
    if (this.#context === null || this.#released) return false;
    this.#released = true;
    if (this.#lastTitle !== null) {
      const args = herdrReportMetadataArgs(this.#context, { clear: true, source: this.#source });
      try {
        this.#spawnSync(this.#context.bin, args, { stdio: 'ignore', timeout: 1_000 });
      } catch {
        // Best effort only.
      }
      this.#lastTitle = null;
    }
    const args = [
      'pane',
      'release-agent',
      this.#context.pane,
      '--source',
      this.#source,
      '--agent',
      AGENT,
      '--seq',
      String(this.#nextSeq()),
    ];
    try {
      this.#spawnSync(this.#context.bin, args, { stdio: 'ignore', timeout: 1_000 });
    } catch {
      // Herdr may already be gone; nothing to release.
    }
    return true;
  }

  /**
   * Take the pane back when another Herdr integration recorded its own session
   * reference there.
   *
   * Running a Herdr-integrated agent (Antigravity, Claude, Codex, ...) from a
   * model shell command reports that agent's conversation into the DSH pane,
   * because `dsh-attach` forwards `HERDR_*` to model shell requests. Herdr then
   * treats the pane as that agent's session: state reports from `dsh-attach`
   * are dropped (it is not one of Herdr's own agent sources, so it can neither
   * own nor replace the session) and the pane freezes at its last state.
   *
   * Clearing our own authority drops the foreign session reference together
   * with our record, so the queued report recreates both. Herdr only honours
   * this while we hold the pane; once another source holds it there is no way
   * back, which is why every state report checks first.
   *
   * @returns {Promise<boolean>} whether the pane was reclaimed
   */
  async #reclaimOwnership() {
    if (this.#request === null || this.#released) return false;
    if (await this.#foreignSession() === null) return false;
    await this.#request('pane.clear_agent_authority', {
      pane_id: this.pane,
      source: this.#source,
      seq: this.#nextSeq(),
    });
    return await this.#foreignSession() === null;
  }

  /** The session reference some other integration owns on this pane, if any. */
  async #foreignSession() {
    const response = await this.#request('pane.get', { pane_id: this.pane });
    const session = response?.result?.pane?.agent_session;
    if (session === null || typeof session !== 'object') return null;
    if (typeof session.source !== 'string' || session.source === '') return null;
    if (typeof session.agent !== 'string' || session.agent === '') return null;
    if (session.source === this.#source) return null;
    return { source: session.source, agent: session.agent };
  }

  #enqueue(task) {
    const run = this.#queue.then(task, () => {}).catch(() => {});
    this.#queue = run;
    return run;
  }

  #run(args) {
    this.#enqueue(() => this.#spawnCommand(args));
  }

  /** Detached, self-killing child: Herdr must never slow down or block the TUI. */
  #spawnCommand(args) {
    try {
      const child = this.#spawn(this.#context.bin, args, { stdio: 'ignore', detached: true });
      child.on?.('error', () => {});
      child.unref?.();
      const timer = setTimeout(() => {
        try {
          child.kill?.();
        } catch {
          // already exited
        }
      }, 1_500);
      timer.unref?.();
    } catch {
      // Best effort only.
    }
  }
}
