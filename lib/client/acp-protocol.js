/**
 * Pure Agent Client Protocol (ACP) v1 projections.
 *
 * Everything here maps DSH wire facts onto ACP JSON values without touching a
 * socket, a clock, or process state. `acp.js` owns transport, sessions, and
 * lifecycle; keeping the format rules separate makes them testable in isolation
 * and keeps the adapter readable.
 *
 * ACP reference: https://agentclientprotocol.com/protocol/overview
 */
import { isAbsolute, resolve } from 'node:path';

import { PERMISSION_PRESETS } from './permission-presets.js';

/** The ACP protocol version this adapter speaks. */
export const ACP_PROTOCOL_VERSION = 1;

/** Image media types the Host accepts on `session.prompt`. */
export const ACP_IMAGE_TYPES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

/**
 * A malformed request or a Host/runtime failure that must become a JSON-RPC
 * error response. `code` follows JSON-RPC 2.0 where possible.
 */
export class AcpError extends Error {
  /**
   * @param {string} message
   * @param {number} [code]
   * @param {unknown} [data]
   */
  constructor(message, code = -32603, data = undefined) {
    super(message);
    this.name = 'AcpError';
    this.code = code;
    if (data !== undefined) this.data = data;
  }
}

/** Build one `-32602 Invalid params` error. */
export function invalidParams(message) {
  return new AcpError(message, -32602);
}

/** The advertised ACP agent capabilities. */
export function agentCapabilities() {
  return {
    loadSession: true,
    promptCapabilities: { image: true, embeddedContext: true },
    sessionCapabilities: { list: {}, resume: {} },
  };
}

/**
 * Negotiate the ACP protocol version.
 *
 * ACP v1 is the baseline. A client that asks for a newer numeric version keeps
 * its number so it can decide how to degrade; anything unusable falls back to 1.
 *
 * @param {unknown} value
 * @returns {number}
 */
export function negotiateProtocolVersion(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < ACP_PROTOCOL_VERSION) return ACP_PROTOCOL_VERSION;
  return Math.trunc(number);
}

/** DSH's four permission presets projected as ACP modes. */
export const ACP_MODES = Object.freeze(PERMISSION_PRESETS.map((preset) => Object.freeze({
  id: preset.value,
  name: preset.label,
  description: preset.description,
})));

/** Options offered on every `session/request_permission` request. */
export const ACP_PERMISSION_OPTIONS = Object.freeze([
  Object.freeze({ optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' }),
  Object.freeze({ optionId: 'allow_always', name: 'Always allow in this session', kind: 'allow_always' }),
  Object.freeze({ optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }),
]);

/** Whether a value is one of DSH's permission presets. */
export function isAcpMode(value) {
  return PERMISSION_PRESETS.some((preset) => preset.value === value);
}

/**
 * Project the current permission into ACP's session mode state.
 *
 * @param {unknown} current - the live DSH permission preset, if known
 * @param {unknown} [fallback] - the configured preset, if any
 * @returns {{currentModeId: string, availableModes: ReadonlyArray<object>}}
 */
export function sessionModes(current, fallback = undefined) {
  const currentModeId = isAcpMode(current)
    ? current
    : isAcpMode(fallback)
      ? fallback
      : 'workspace-write';
  return { currentModeId, availableModes: ACP_MODES };
}

function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (typeof block === 'string') {
      parts.push(block);
      continue;
    }
    if (block === null || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    else if (block.type === 'image') parts.push('[image]');
  }
  return parts.join('');
}

/** Human-readable text of one DSH message payload. */
export function textOfMessage(message) {
  if (typeof message === 'string') return message;
  return textOfContent(message?.content);
}

/** Parse tool arguments without trusting their shape. */
export function toolArguments(value) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const parsed = JSON.parse(value);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function firstString(object, keys) {
  for (const key of keys) {
    if (typeof object?.[key] === 'string' && object[key].trim() !== '') return object[key].trim();
  }
  return '';
}

function firstLineNumber(object) {
  for (const key of ['line', 'line_number', 'lineNumber', 'start_line', 'startLine']) {
    const number = Number(object?.[key]);
    if (Number.isFinite(number) && number >= 1) return Math.trunc(number);
  }
  return null;
}

const EXECUTE_TOOLS = new Set(['bash', 'shell', 'exec', 'execute', 'run', 'command', 'sh', 'terminal']);
const READ_TOOLS = new Set(['read', 'read_file', 'readfile', 'view', 'cat', 'open', 'list', 'ls', 'list_dir']);
const EDIT_TOOLS = new Set([
  'write', 'write_file', 'edit', 'edit_file', 'apply_patch', 'patch', 'multi_edit',
  'str_replace', 'create_file', 'notebook_edit',
]);
const SEARCH_TOOLS = new Set(['grep', 'glob', 'search', 'find', 'ripgrep', 'search_files']);
const FETCH_TOOLS = new Set(['fetch', 'web_fetch', 'webfetch', 'http', 'http_get']);

/**
 * Map one DSH tool name onto an ACP `ToolKind`.
 *
 * @param {unknown} name
 * @returns {'read'|'edit'|'execute'|'search'|'fetch'|'other'}
 */
export function toolKindOf(name) {
  const normalized = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (normalized === '') return 'other';
  const parts = normalized.split(/[^a-z0-9]+/u).filter((part) => part !== '');
  const candidates = [
    normalized,
    parts.at(-1) ?? normalized,
    parts.slice(-2).join('_'),
  ];
  for (const candidate of candidates) {
    if (READ_TOOLS.has(candidate)) return 'read';
    if (EDIT_TOOLS.has(candidate)) return 'edit';
    if (EXECUTE_TOOLS.has(candidate)) return 'execute';
    if (SEARCH_TOOLS.has(candidate)) return 'search';
    if (FETCH_TOOLS.has(candidate)) return 'fetch';
  }
  return 'other';
}

/**
 * Human-readable title for one tool call.
 *
 * @param {unknown} name
 * @param {Record<string, unknown>|null} [args]
 * @returns {string}
 */
export function toolTitleOf(name, args = null) {
  const kind = toolKindOf(name);
  const path = firstString(args, ['path', 'file_path', 'file', 'notebook_path']);
  switch (kind) {
    case 'read':
      return path === '' ? 'Read' : `Read ${path}`;
    case 'edit':
      return path === '' ? 'Edit' : `Edit ${path}`;
    case 'execute': {
      const command = firstString(args, ['command', 'cmd', 'script']);
      return command === '' ? 'Run command' : `Run ${command}`;
    }
    case 'search': {
      const query = firstString(args, ['query', 'pattern', 'glob', 'q']);
      return query === '' ? 'Search' : `Search ${query}`;
    }
    case 'fetch': {
      const url = firstString(args, ['url', 'uri']);
      return url === '' ? 'Fetch' : `Fetch ${url}`;
    }
    default:
      return typeof name === 'string' && name.trim() !== '' ? name.trim() : 'Tool';
  }
}

/**
 * Extract absolute file locations for one tool call.
 *
 * Relative paths are resolved against the session workspace; when neither the
 * path nor the workspace is absolute the location is omitted rather than
 * guessed.
 *
 * @param {unknown} name
 * @param {Record<string, unknown>|null} [args]
 * @param {unknown} [cwd]
 * @returns {Array<{path: string, line?: number}>}
 */
export function toolLocationsOf(name, args = null, cwd = undefined) {
  const kind = toolKindOf(name);
  if (kind !== 'read' && kind !== 'edit' && kind !== 'search') return [];
  const raw = firstString(args, ['path', 'file_path', 'file', 'notebook_path']);
  if (raw === '') return [];
  let path = raw;
  if (!isAbsolute(path)) {
    if (typeof cwd !== 'string' || !isAbsolute(cwd)) return [];
    path = resolve(cwd, path);
  }
  const line = firstLineNumber(args);
  return [line === null ? { path } : { path, line }];
}

/**
 * Build the ACP `tool_call` update for one DSH `tool/call` event.
 *
 * @param {Record<string, any>} data
 * @param {{cwd?: unknown, toolCalls?: Map<string, {name: string, arguments?: unknown}>}} [context]
 * @returns {Record<string, any>|null}
 */
export function toolCallUpdateOf(data, { cwd = undefined, toolCalls = new Map() } = {}) {
  const callId = typeof data?.callId === 'string' ? data.callId : '';
  if (callId === '') return null;
  const known = toolCalls.get(callId);
  const name = typeof data?.name === 'string' && data.name !== ''
    ? data.name
    : (typeof known?.name === 'string' ? known.name : 'tool');
  const args = toolArguments(data?.arguments) ?? toolArguments(known?.arguments);
  const rawInput = args ?? (typeof data?.arguments === 'string' && data.arguments !== ''
    ? data.arguments
    : {});
  const update = {
    sessionUpdate: 'tool_call',
    toolCallId: callId,
    title: toolTitleOf(name, args),
    kind: toolKindOf(name),
    status: 'in_progress',
    rawInput,
  };
  const locations = toolLocationsOf(name, args, cwd);
  if (locations.length > 0) update.locations = locations;
  return update;
}

function errorTextOf(error) {
  if (typeof error === 'string') return error;
  if (error === null || typeof error !== 'object') return '';
  if (typeof error.message === 'string') return error.message;
  if (typeof error.error === 'string') return error.error;
  return '';
}

/**
 * Build the ACP `tool_call_update` for one DSH `tool/result` event.
 *
 * @param {Record<string, any>} data
 * @param {Map<string, {name: string, arguments?: unknown}>} [_toolCalls]
 * @returns {Record<string, any>|null}
 */
export function toolResultUpdateOf(data, _toolCalls = new Map()) {
  const rawMessage = data?.message;
  const message = rawMessage !== null && typeof rawMessage === 'object' ? rawMessage : {};
  const callId = typeof message.toolCallId === 'string'
    ? message.toolCallId
    : typeof data?.callId === 'string'
      ? data.callId
      : '';
  if (callId === '') return null;
  const isError = data?.error !== undefined || message.isError === true;
  let output = textOfContent(message.content);
  if (output === '' && typeof rawMessage === 'string') output = rawMessage;
  if (output === '' && typeof message.text === 'string') output = message.text;
  if (output === '' && data?.content !== undefined) output = textOfContent(data.content);
  if (output === '' && typeof data?.text === 'string') output = data.text;
  if (output === '' && typeof data?.output === 'string') output = data.output;
  if (output === '') output = errorTextOf(data?.error) || errorTextOf(message.error);
  return {
    sessionUpdate: 'tool_call_update',
    toolCallId: callId,
    status: isError ? 'failed' : 'completed',
    rawOutput: output,
    content: [{ type: 'content', content: { type: 'text', text: output } }],
  };
}

/**
 * Convert ACP prompt content blocks into DSH prompt text plus images.
 *
 * `resource` and `resource_link` blocks become readable text context because
 * the Host reads files itself; the adapter never performs client-side fs work.
 *
 * @param {unknown} content
 * @returns {{text: string, images: Array<{mediaType: string, data: string}>}}
 */
export function promptFromContent(content) {
  if (!Array.isArray(content) || content.length === 0) {
    throw invalidParams('prompt must be a non-empty array of content blocks');
  }
  const parts = [];
  const images = [];
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue;
    switch (block.type) {
      case 'text':
        if (typeof block.text === 'string' && block.text !== '') parts.push(block.text);
        break;
      case 'image': {
        const mediaType = typeof block.mimeType === 'string' ? block.mimeType : '';
        if (!ACP_IMAGE_TYPES.includes(mediaType)) {
          throw invalidParams(
            `unsupported image mimeType ${JSON.stringify(mediaType)}; DSH accepts ${ACP_IMAGE_TYPES.join(', ')}`,
          );
        }
        if (typeof block.data !== 'string' || block.data === '') {
          throw invalidParams('image content blocks need base64 data');
        }
        images.push({ mediaType, data: block.data });
        break;
      }
      case 'resource': {
        const resource = block.resource !== null && typeof block.resource === 'object' ? block.resource : {};
        const uri = typeof resource.uri === 'string' ? resource.uri : '';
        const mimeType = typeof resource.mimeType === 'string' ? resource.mimeType : '';
        if (resource.blob !== undefined) {
          parts.push(`[resource ${uri}${mimeType === '' ? '' : ` (${mimeType})`}: binary content omitted]`);
        } else {
          const text = typeof resource.text === 'string' ? resource.text : '';
          parts.push(`<resource uri="${uri}">\n${text}\n</resource>`);
        }
        break;
      }
      case 'resource_link': {
        const uri = typeof block.uri === 'string' ? block.uri : '';
        const name = typeof block.name === 'string' && block.name.trim() !== '' ? block.name.trim() : uri;
        const description = typeof block.description === 'string' ? block.description : '';
        parts.push(`[${name}](${uri})${description === '' ? '' : `\n${description}`}`);
        break;
      }
      case 'audio':
        parts.push('[audio content]');
        break;
      default:
        break;
    }
  }
  if (images.length > 8) throw invalidParams('at most 8 images can be attached to one prompt');
  const text = parts.join('\n\n');
  if (text.trim() === '' && images.length === 0) throw invalidParams('prompt content is empty');
  return { text, images };
}

/**
 * Project `model.catalog` onto ACP's session model state.
 *
 * @param {unknown} catalog
 * @param {unknown} [currentModelId]
 * @returns {{currentModelId: string, availableModels: Array<{modelId: string, name: string, description?: string}>}|undefined}
 */
export function modelStateFromCatalog(catalog, currentModelId = undefined) {
  const availableModels = [];
  const seen = new Set();
  for (const group of Array.isArray(catalog?.groups) ? catalog.groups : []) {
    const provider = typeof group?.id === 'string' ? group.id : '';
    if (provider === '') continue;
    for (const model of Array.isArray(group?.models) ? group.models : []) {
      const id = typeof model?.id === 'string' ? model.id : '';
      if (id === '') continue;
      const modelId = `${provider}/${id}`;
      if (seen.has(modelId)) continue;
      seen.add(modelId);
      const entry = {
        modelId,
        name: typeof model?.name === 'string' && model.name.trim() !== '' ? model.name.trim() : id,
      };
      if (typeof model?.description === 'string' && model.description !== '') entry.description = model.description;
      availableModels.push(entry);
    }
  }
  let current = typeof currentModelId === 'string' && currentModelId !== '' ? currentModelId : '';
  if (current === '') {
    const provider = typeof catalog?.default?.provider === 'string' ? catalog.default.provider : '';
    const model = typeof catalog?.default?.model === 'string' ? catalog.default.model : '';
    if (provider !== '' && model !== '') current = `${provider}/${model}`;
  }
  if (availableModels.length === 0) {
    if (current === '') return undefined;
    return { currentModelId: current, availableModels: [{ modelId: current, name: current }] };
  }
  if (!seen.has(current)) {
    if (current === '') {
      current = availableModels[0].modelId;
    } else {
      availableModels.unshift({ modelId: current, name: current });
    }
  }
  return { currentModelId: current, availableModels };
}

/**
 * Parse the ACP client's `session/request_permission` result.
 *
 * Accepts the spec shape (`{outcome: {outcome: 'selected', optionId}}`) as well
 * as the flat forms some clients send. Unknown selections fail closed.
 *
 * @param {unknown} value
 * @returns {'allow_once'|'allow_always'|'reject_once'|'cancelled'}
 */
export function permissionOutcomeOf(value) {
  if (value === null || typeof value !== 'object') return 'cancelled';
  const optionIds = ['allow_once', 'allow_always', 'reject_once'];
  const outcome = value.outcome !== undefined ? value.outcome : value;
  if (outcome === 'cancelled') return 'cancelled';
  if (typeof outcome === 'string') {
    if (optionIds.includes(outcome)) return outcome;
    if (outcome === 'selected' && typeof value.optionId === 'string') {
      return optionIds.includes(value.optionId) ? value.optionId : 'reject_once';
    }
    return 'reject_once';
  }
  if (outcome === null || typeof outcome !== 'object') return 'cancelled';
  if (outcome.outcome === 'cancelled') return 'cancelled';
  const optionId = outcome.optionId !== undefined ? outcome.optionId : value.optionId;
  if (typeof optionId !== 'string') return 'cancelled';
  return optionIds.includes(optionId) ? optionId : 'reject_once';
}

/**
 * Build the `toolCall` carried by one `session/request_permission` request.
 *
 * @param {Record<string, any>} message - a Host `approval` interaction
 * @param {{cwd?: unknown, toolCalls?: Map<string, {name: string, arguments?: unknown}>}} [context]
 * @returns {Record<string, any>}
 */
export function permissionToolCallOf(message, { cwd = undefined, toolCalls = new Map() } = {}) {
  const known = typeof message?.callId === 'string' ? toolCalls.get(message.callId) : undefined;
  const name = typeof message?.toolName === 'string' && message.toolName !== ''
    ? message.toolName
    : (typeof known?.name === 'string' ? known.name : 'tool');
  const rawArguments = known?.arguments ?? message?.arguments;
  const args = toolArguments(rawArguments);
  const rawInput = args ?? (typeof rawArguments === 'string' && rawArguments !== ''
    ? rawArguments
    : {});
  const toolCall = {
    toolCallId: typeof message?.callId === 'string' && message.callId !== ''
      ? message.callId
      : String(message?.requestId ?? 'approval'),
    title: toolTitleOf(name, args),
    kind: toolKindOf(name),
    status: 'pending',
    rawInput,
  };
  const locations = toolLocationsOf(name, args, cwd);
  if (locations.length > 0) toolCall.locations = locations;
  return toolCall;
}

/**
 * Replay a DSH snapshot's records as ACP `session/update` payloads.
 *
 * Superseded surface events are skipped exactly like the exec runner, so a
 * rewound or edited history is not replayed twice.
 *
 * @param {unknown} records
 * @param {{cwd?: unknown, toolCalls?: Map<string, {name: string, arguments?: unknown}>}} [context]
 * @returns {Array<Record<string, any>>}
 */
export function sessionUpdatesFromSnapshot(records, { cwd = undefined, toolCalls = new Map() } = {}) {
  const updates = [];
  for (const record of Array.isArray(records) ? records : []) {
    const event = record?.type === 'event' ? record.event : (record?.event ?? record);
    if (event === null || typeof event !== 'object') continue;
    if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') continue;
    const data = event.data !== null && typeof event.data === 'object' ? event.data : {};
    switch (event.type) {
      case 'user/message': {
        const text = textOfMessage(data.message) || textOfContent(data.content);
        if (text.trim() !== '') updates.push({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } });
        break;
      }
      case 'assistant/message': {
        const text = textOfMessage(data.message);
        if (text.trim() !== '') updates.push({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
        break;
      }
      case 'tool/call': {
        const callId = typeof data.callId === 'string' ? data.callId : '';
        if (callId === '') break;
        toolCalls.set(callId, {
          name: typeof data.name === 'string' ? data.name : 'tool',
          arguments: data.arguments,
        });
        const update = toolCallUpdateOf(data, { cwd, toolCalls });
        if (update !== null) updates.push(update);
        break;
      }
      case 'tool/result': {
        const update = toolResultUpdateOf(data, toolCalls);
        if (update !== null) updates.push(update);
        break;
      }
      default:
        break;
    }
  }
  return updates;
}
