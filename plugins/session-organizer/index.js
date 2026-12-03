/**
 * `dsh-session-organizer` Host plugin.
 *
 * Owns one small tag document: user- or caller-assigned tags per session,
 * plus the panel's view preferences. It never writes DSH state — the Workspace
 * registry and the session log stay read-only, and a Workspace is just an
 * attribute the Client reads from DSH.
 *
 * Callers in this Host may inject `sessionOrganizerTags` and call
 * `add(sessionId, tags)`, `remove(sessionId, tags)`, `set(sessionId, tags)`,
 * or `get(sessionId)`.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  emptyState,
  isLegacyState,
  isObject,
  mergeTags,
  normalizePrefs,
  normalizeState,
} from './src/shared/document.js';

/** Stable Cordis plugin name. */
export const name = 'dsh-session-organizer';

const STATE_ROUTE = '/session-organizer/state';
const PREFS_ROUTE = '/session-organizer/prefs';
const TAGS_ROUTE = '/session-organizer/tags';
const AGENTS_ROUTE = '/session-organizer/agents';
const MAX_BODY_BYTES = 512 * 1024;

/**
 * Resolve the DSH data directory.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
function dshHome(env = process.env) {
  const configured = env.DSH_HOME?.trim();
  return configured === undefined || configured === '' ? join(homedir(), '.dsh') : configured;
}

/** @returns {string} */
function stateFile() {
  return join(dshHome(), 'session-organizer', 'state.json');
}

/**
 * Read the document and whether it predates the tags-only shape.
 * @returns {Promise<{ state: object, migrated: boolean }>}
 */
async function readDocument() {
  const file = stateFile();
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') {
      return { state: emptyState(), migrated: false };
    }
    throw error;
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { state: emptyState(), migrated: false };
  }
  const migrated = isLegacyState(raw);
  return { state: normalizeState(raw), migrated };
}

/**
 * @returns {Promise<object>}
 */
async function readState() {
  return (await readDocument()).state;
}

/**
 * @param {object} state
 * @returns {Promise<void>}
 */
async function writeState(state) {
  const file = stateFile();
  const text = `${JSON.stringify(state, null, 2)}\n`;
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) {
    throw Object.assign(new Error('organizer state is too large'), { statusCode: 413 });
  }
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, text, { mode: 0o600 });
  await rename(temporary, file);
}

const AGENTS_CACHE_MS = 5_000;
let agentsCache = { at: 0, value: { counts: {} } };

/**
 * Count live subagents per root Session. Subagent rows are excluded from the
 * Client list, so the Host derives them from the Session controller's catalog
 * and caches the result briefly.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @returns {Promise<{ counts: Record<string, { total: number, running: number }> }>}
 */
async function subagentCounts(ctx) {
  const now = Date.now();
  if (now - agentsCache.at < AGENTS_CACHE_MS) return agentsCache.value;
  const controller = ctx.get('sessionController') ?? ctx.sessionController;
  if (controller === undefined || controller === null || typeof controller.list !== 'function') {
    throw Object.assign(new Error('the session controller is unavailable'), { statusCode: 503 });
  }
  let items = [];
  try {
    const value = await controller.list({}, AbortSignal.timeout(5_000));
    items = Array.isArray(value?.items) ? value.items : [];
  } catch (error) {
    throw Object.assign(
      new Error(`cannot read the session list: ${error instanceof Error ? error.message : String(error)}`),
      { statusCode: 503 },
    );
  }
  const byId = new Map();
  for (const item of items) {
    const id = typeof item?.sessionId === 'string' ? item.sessionId : '';
    if (id !== '') byId.set(id, item);
  }
  const counts = {};
  const roots = new Map();
  const rootOf = (sessionId) => {
    if (roots.has(sessionId)) return roots.get(sessionId);
    let current = byId.get(sessionId);
    const seen = new Set();
    while (current !== undefined && current.origin === 'subagent') {
      if (seen.has(current.sessionId)) { current = undefined; break; }
      seen.add(current.sessionId);
      const parent = typeof current.parentSessionId === 'string' ? current.parentSessionId : '';
      current = parent === '' ? undefined : byId.get(parent);
    }
    const root = typeof current?.sessionId === 'string' ? current.sessionId : null;
    roots.set(sessionId, root);
    return root;
  };
  for (const item of items) {
    if (item?.origin !== 'subagent') continue;
    const root = rootOf(item.sessionId);
    if (root === null) continue;
    const entry = counts[root] ?? { total: 0, running: 0 };
    entry.total += 1;
    if (item.running === true) entry.running += 1;
    counts[root] = entry;
  }
  agentsCache = { at: now, value: { counts } };
  return agentsCache.value;
}

/** Serialize read-modify-write operations so two callers cannot drop a tag. */
let writeChain = Promise.resolve();
function enqueue(operation) {
  const run = writeChain.then(operation, operation);
  writeChain = run.then(() => {}, () => {});
  return run;
}

/**
 * @param {{ sessionId: string, add?: unknown[], remove?: unknown[], set?: unknown[] }} request
 * @returns {Promise<string[]>}
 */
function applyTags(request) {
  const sessionId = typeof request.sessionId === 'string' ? request.sessionId.trim() : '';
  if (sessionId === '' || sessionId.length > 200) {
    throw Object.assign(new Error('sessionId is required'), { statusCode: 400 });
  }
  return enqueue(async () => {
    const state = await readState();
    const existing = state.tags[sessionId] ?? [];
    const next = Array.isArray(request.set)
      ? mergeTags([], request.set, [])
      : mergeTags(existing, request.add, request.remove);
    const tags = { ...state.tags };
    if (next.length === 0) delete tags[sessionId];
    else tags[sessionId] = next;
    await writeState({ ...state, tags, updatedAt: Date.now() });
    return next;
  });
}

/**
 * @param {import('node:http').IncomingMessage} request
 * @returns {Promise<unknown>}
 */
async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw Object.assign(new Error('request body is too large'), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  if (size === 0) return null;
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * @param {import('node:http').ServerResponse} response
 * @param {number} status
 * @param {unknown} body
 */
function sendJson(response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text),
  });
  response.end(text);
}

/**
 * @param {import('@deepseek-ai/cordis').Context} webCtx
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @returns {boolean}
 */
function admit(webCtx, request, response) {
  const connection = webCtx.get('connection');
  const rejection = connection?.requestRejection?.(request);
  if (rejection !== undefined && rejection !== null) {
    response.writeHead(rejection);
    response.end();
    return false;
  }
  return true;
}

/**
 * Mount the organizer routes and expose the tag service.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: STATE_ROUTE,
      handler: async (request, response) => {
        if (!admit(webCtx, request, response)) return;
        if (request.method !== 'GET') {
          sendJson(response, 405, { code: 'method-not-allowed', message: 'GET is required' });
          return;
        }
        try {
          const document = await readDocument();
          sendJson(response, 200, { state: document.state, migrated: document.migrated });
        } catch (error) {
          sendJson(response, 500, { code: 'state-failed', message: String(error) });
        }
      },
    }), 'dsh-session-organizer: state route');

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: PREFS_ROUTE,
      handler: async (request, response) => {
        if (!admit(webCtx, request, response)) return;
        if (request.method !== 'PUT') {
          sendJson(response, 405, { code: 'method-not-allowed', message: 'PUT is required' });
          return;
        }
        try {
          const body = await readJsonBody(request);
          if (!isObject(body) || !isObject(body.prefs)) {
            sendJson(response, 400, { code: 'bad-prefs', message: 'prefs are required' });
            return;
          }
          const state = await enqueue(async () => {
            const current = await readState();
            const next = { ...current, prefs: normalizePrefs(body.prefs), updatedAt: Date.now() };
            await writeState(next);
            return next;
          });
          sendJson(response, 200, { state });
        } catch (error) {
          const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
          sendJson(response, status, { code: 'prefs-failed', message: error instanceof Error ? error.message : String(error) });
        }
      },
    }), 'dsh-session-organizer: prefs route');

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: AGENTS_ROUTE,
      handler: async (request, response) => {
        if (!admit(webCtx, request, response)) return;
        if (request.method !== 'GET') {
          sendJson(response, 405, { code: 'method-not-allowed', message: 'GET is required' });
          return;
        }
        try {
          sendJson(response, 200, await subagentCounts(webCtx));
        } catch (error) {
          const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
          sendJson(response, status, { code: 'agents-failed', message: error instanceof Error ? error.message : String(error) });
        }
      },
    }), 'dsh-session-organizer: agents route');

    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: TAGS_ROUTE,
      handler: async (request, response) => {
        if (!admit(webCtx, request, response)) return;
        if (request.method !== 'POST') {
          sendJson(response, 405, { code: 'method-not-allowed', message: 'POST is required' });
          return;
        }
        try {
          const body = await readJsonBody(request);
          if (!isObject(body)) {
            sendJson(response, 400, { code: 'bad-tags', message: 'a tag request object is required' });
            return;
          }
          const tags = await applyTags(body);
          sendJson(response, 200, { sessionId: body.sessionId, tags });
        } catch (error) {
          const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
          sendJson(response, status, { code: 'tags-failed', message: error instanceof Error ? error.message : String(error) });
        }
      },
    }), 'dsh-session-organizer: tags route');
  });

  const service = {
    /** @param {string} sessionId @returns {Promise<string[]>} */
    async get(sessionId) {
      const state = await readState();
      return state.tags[sessionId] ?? [];
    },
    /** @param {string} sessionId @param {string[]} tags @returns {Promise<string[]>} */
    add(sessionId, tags) {
      return applyTags({ sessionId, add: tags });
    },
    /** @param {string} sessionId @param {string[]} tags @returns {Promise<string[]>} */
    remove(sessionId, tags) {
      return applyTags({ sessionId, remove: tags });
    },
    /** @param {string} sessionId @param {string[]} tags @returns {Promise<string[]>} */
    set(sessionId, tags) {
      return applyTags({ sessionId, set: tags });
    },
  };
  ctx.effect(() => {
    const dispose = ctx.reflect?.provide?.('sessionOrganizerTags', service);
    return typeof dispose === 'function' ? dispose : () => {};
  }, 'dsh-session-organizer: tag service');
}
