/**
 * Slash-command catalog for the attach client.
 *
 * Local commands are handled by the TUI itself. Host commands are discovered
 * from `ctx.commands` and executed by the Host, so their effects stay inside
 * the running Harness rather than becoming model prompts.
 *
 * The catalog derives completion items from LOCAL_COMMAND_REGISTRY (one
 * entry per command with its handler): grouped commands complete their
 * subcommands, `/session resume` completes Session titles/ids, and `/model`
 * completes provider/model pairs.
 */

import { sanitizeText, oneLine } from './transcript.js';
import { PERMISSION_PRESETS } from './permission-presets.js';
import { DETAIL_LEVELS } from './detail-level.js';
import { LOCAL_COMMAND_REGISTRY } from './local-commands.js';

function matches(haystack, needle) {
  return needle === '' || haystack.toLowerCase().includes(needle);
}

/** Explicit descriptions for Host subcommands whose hints are terse. */
const HOST_ARGUMENT_DESCRIPTIONS = Object.freeze({
  goal: {
    clear: 'Clear the current goal',
    complete: 'Mark the current goal complete',
    edit: 'Replace the goal objective',
    pause: 'Pause the current goal',
    resume: 'Resume a paused goal',
  },
  plan: {
    off: 'Leave plan mode',
    message: 'Enter plan mode for the next message',
  },
});

/** Values that are not expressible as `[a|b]` alternatives in the Host hint. */
const HOST_ARGUMENT_VALUES = Object.freeze({
  permission: PERMISSION_PRESETS,
});

/**
 * Build argument completions from a Host command's bracket alternatives.
 * A bare `<placeholder>` is free text and does not become a selectable item.
 */
export function hostArgumentCompletions(command, prefix = '') {
  const text = String(prefix ?? '').trimStart();
  if (text.includes(' ')) return [];
  const explicit = HOST_ARGUMENT_VALUES[command.name];
  if (explicit !== undefined) {
    return explicit
      .filter((item) => text === '' || item.label.toLowerCase().startsWith(text.toLowerCase()))
      .slice(0, 20);
  }
  const hint = typeof command?.argumentHint === 'string' ? command.argumentHint.trim() : '';
  if (!hint.startsWith('[') || !hint.endsWith(']')) return [];
  const descriptions = HOST_ARGUMENT_DESCRIPTIONS[command.name] ?? {};
  return hint
    .slice(1, -1)
    .split('|')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !part.startsWith('<'))
    .map((part) => {
      const [word, ...rest] = part.split(/\s+/u);
      const value = rest.length === 0 ? word : `${word} `;
      return {
        value,
        label: part,
        description: descriptions[word] ?? '',
      };
    })
    .filter((item) => text === '' || item.label.toLowerCase().startsWith(text.toLowerCase()))
    .slice(0, 20);
}

/**
 * Build pi-tui SlashCommand items for the local command set.
 * @param {{request(method: string, params?: object): Promise<any>}} client
 * @returns {Array<object>}
 */
export function localCommandItems(client, { sessionId = null } = {}) {
  return Object.values(LOCAL_COMMAND_REGISTRY)
    .filter((command) => command.visible !== false)
    .map((command) => ({
    name: command.name,
    description: command.description,
    ...(command.argumentHint === undefined ? {} : { argumentHint: command.argumentHint }),
    ...(COMMAND_COMPLETIONS[command.name] === undefined
      ? {}
      : {
          getArgumentCompletions: (prefix) => COMMAND_COMPLETIONS[command.name](prefix, client, { sessionId }),
        }),
  }));
}

/** Argument-completion sources keyed by registry command name. */
const COMMAND_COMPLETIONS = Object.freeze({
  session: (prefix, client, { sessionId }) => groupedCompletions('session', prefix, client, { sessionId }),
  subagent: (prefix, client, { sessionId }) => groupedCompletions('subagent', prefix, client, { sessionId }),
  image: (prefix, client, { sessionId }) => groupedCompletions('image', prefix, client, { sessionId }),
  job: (prefix, client, { sessionId }) => groupedCompletions('job', prefix, client, { sessionId }),
  skills: (prefix, client, { sessionId }) => groupedCompletions('skills', prefix, client, { sessionId }),
  goal: (prefix, client, { sessionId }) => groupedCompletions('goal', prefix, client, { sessionId }),
  plan: (prefix, client, { sessionId }) => groupedCompletions('plan', prefix, client, { sessionId }),
  sandbox: (prefix, client, { sessionId }) => groupedCompletions('sandbox', prefix, client, { sessionId }),
  approvals: (prefix) => approvalsCompletions(prefix),
  detail: (prefix) => detailCompletions(prefix),
  permission: (prefix) => permissionCompletions(prefix),
  resume: (prefix, client) => resumeCompletions(client, prefix),
  model: (prefix, client) => modelCompletions(client, prefix),
});

async function jobIdCompletions(client, subcommand, rest) {
  try {
    const value = await client.request('job.list');
    const needle = String(rest ?? '').trim().toLowerCase();
    return (Array.isArray(value?.jobs) ? value.jobs : [])
      .filter((job) => {
        const id = String(job?.id ?? '');
        return id !== '' && (needle === '' || `${id} ${job.label ?? ''}`.toLowerCase().includes(needle));
      })
      .slice(0, 30)
      .map((job) => ({
        value: `${subcommand} ${String(job.id)}`,
        label: `${subcommand} ${String(job.id)}`,
        description: `${job.kind ?? 'job'} · ${job.status ?? 'unknown'}${typeof job.label === 'string' && job.label !== '' ? ` · ${oneLine(job.label, 60)}` : ''}`,
      }));
  } catch {
    return [];
  }
}

/** Subcommand completion items derived from the registry entry's subcommands. */
function groupCompletionItems(name) {
  const entry = LOCAL_COMMAND_REGISTRY[name];
  return Object.values(entry?.subcommands ?? {}).map((sub) => ({
    value: `${sub.name}${sub.argumentHint !== undefined && sub.argumentHint !== '' ? ' ' : ''}`,
    label: sub.argumentHint !== undefined && sub.argumentHint !== '' ? `${sub.name} ${sub.argumentHint}` : sub.name,
    description: sub.description,
  }));
}

/**
 * Argument completions for grouped local commands such as `/job output <id>`.
 * @param {string} name
 * @param {string} argumentText
 * @param {{request(method: string, params?: object): Promise<any>}} client
 * @returns {Promise<Array<{value: string, label: string, description: string}>>}
 */
export async function groupedCompletions(name, argumentText, client, { sessionId = null } = {}) {
  const commands = groupCompletionItems(name);
  if (commands.length === 0) return [];
  const text = String(argumentText ?? '');
  const trimmed = text.trimStart();
  const firstSpace = trimmed.search(/\s/u);
  if (firstSpace < 0) {
    const needle = trimmed.toLowerCase();
    return commands
      .filter((item) => item.value.trim().startsWith(needle) || item.label.toLowerCase().startsWith(needle))
      .slice(0, 20)
      .map((item) => ({ ...item }));
  }

  const subcommand = trimmed.slice(0, firstSpace).toLowerCase();
  const rest = trimmed.slice(firstSpace + 1);
  if (name === 'job' && (subcommand === 'output' || subcommand === 'kill')) {
    return jobIdCompletions(client, subcommand, rest);
  }
  if (name === 'session') {
    if (subcommand === 'new') {
      const text = rest.trimStart();
      const preset = /^--preset(?:=|\s+)?(.*)$/u.exec(text);
      if (text === '' || preset !== null) {
        return presetCompletions(client, preset === null ? '' : preset[1], { subcommand: 'new --preset' });
      }
      return [];
    }
    if (subcommand === 'preset') {
      return presetCompletions(client, rest, { subcommand: 'preset' });
    }
    const archived = subcommand === 'archive' || subcommand === 'pin' || subcommand === 'unpin'
      ? 'exclude'
      : 'all';
    if (['resume', 'fork', 'archive', 'unarchive', 'pin', 'unpin'].includes(subcommand)) {
      const items = await sessionTargetCompletions(client, rest, { archived });
      return items.map((item) => ({
        value: `${subcommand} ${item.value}`,
        label: `${subcommand} ${item.label}`,
        description: item.description,
      }));
    }
  }
  if (name === 'subagent' && ['continue', 'interrupt', 'stop', 'cancel'].includes(subcommand)) {
    return subagentTargetCompletions(client, subcommand, rest, sessionId);
  }
  if (name === 'subagent' && subcommand === 'preview') {
    const needle = rest.trim();
    return [
      { value: 'preview 1', label: 'preview 1', description: 'Open one running subagent' },
      { value: 'preview 2', label: 'preview 2', description: 'Open up to two running subagents' },
    ].filter((item) => needle === '' || item.value.endsWith(needle));
  }
  if (name === 'skills' && (subcommand === 'show' || subcommand === 'run')) {
    return skillCompletions(client, subcommand, rest);
  }
  return [];
}

async function subagentTargetCompletions(client, subcommand, prefix, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return [];
  try {
    const value = await client.request('subagent.list', { sessionId });
    const needle = String(prefix ?? '').trim().toLowerCase();
    return (value?.supported === true && Array.isArray(value.items) ? value.items : [])
      .filter((item) => item?.kind === 'child' && typeof item.id === 'string' && item.id !== '')
      .filter((item) => needle === '' || `${item.id} ${item.label ?? ''} ${item.title ?? ''}`.toLowerCase().includes(needle))
      .slice(0, 30)
      .map((item) => ({
        value: `${subcommand} ${item.id}`,
        label: `${subcommand} ${sanitizeText(item.label ?? item.title ?? item.id)}`,
        description: sanitizeText([item.mode, item.activity].filter((part) => typeof part === 'string' && part !== '').join(' · ')),
      }));
  } catch {
    return [];
  }
}

async function skillCompletions(client, subcommand, prefix) {
  try {
    const value = await client.request('skill.list');
    const needle = String(prefix ?? '').trim().toLowerCase();
    return (Array.isArray(value?.skills) ? value.skills : [])
      .filter((skill) => typeof skill?.name === 'string' && skill.name !== '')
      .filter((skill) => needle === '' || `${skill.name} ${skill.description ?? ''}`.toLowerCase().includes(needle))
      .slice(0, 40)
      .map((skill) => ({
        value: `${subcommand} ${skill.name}`,
        label: `${subcommand} ${skill.name}`,
        description: sanitizeText(oneLine(skill.description ?? '', 100)),
      }));
  } catch {
    return [];
  }
}

/**
 * Detail levels for `/detail` and `Ctrl+G`.
 * @param {string} prefix
 * @returns {Array<{value: string, label: string, description: string}>}
 */
export function detailCompletions(prefix = '') {
  const text = String(prefix ?? '').trim().toLowerCase();
  const descriptions = {
    compact: 'Fold running and completed turn work',
    standard: 'Open the running turn, fold completed turns',
    verbose: 'Expand turn work, tools, and reasoning',
  };
  return DETAIL_LEVELS
    .filter((level) => text === '' || level.startsWith(text))
    .map((level) => ({ value: level, label: level, description: descriptions[level] }));
}

/**
 * Subcommands for `/approvals`.
 * @param {string} prefix
 * @returns {Array<{value: string, label: string, description: string}>}
 */
export function approvalsCompletions(prefix = '') {
  const text = String(prefix ?? '').trimStart().toLowerCase();
  const items = [
    { value: 'status', label: 'status', description: 'Show the auto-approval policy and rules' },
    { value: 'on', label: 'on', description: 'Enable auto-approval' },
    { value: 'off', label: 'off', description: 'Disable auto-approval' },
    { value: 'add ', label: 'add <json>', description: 'Append a rule from JSON' },
    { value: 'remove ', label: 'remove <id>', description: 'Remove a rule by id' },
    { value: 'suggest', label: 'suggest', description: 'Ask the model for a rule based on the last approval' },
  ];
  return items
    .filter((item) => text === '' || item.value.trim().startsWith(text) || item.label.toLowerCase().startsWith(text))
    .slice(0, 20);
}

/**
 * Sandbox presets for `/permission`.
 * @param {string} prefix
 * @returns {Array<{value: string, label: string, description: string}>}
 */
export function permissionCompletions(prefix = '') {
  const text = String(prefix ?? '').trim().toLowerCase();
  return PERMISSION_PRESETS
    .filter((item) => text === '' || item.value.toLowerCase().startsWith(text))
    .slice(0, 20)
    .map((item) => ({ value: item.value, label: item.label, description: item.description }));
}

/**
 * User-invocable skills as extra slash commands. Names that collide with a
 * local or Host command are omitted because command adjudication wins.
 * @param {Array<{name?: string, description?: string}>} skills
 * @param {Set<string>} reserved
 * @returns {Array<object>}
 */
export function skillCommandItems(skills, reserved = new Set()) {
  return (Array.isArray(skills) ? skills : [])
    .filter((skill) => typeof skill?.name === 'string' && /^[a-z0-9][a-z0-9-]*$/u.test(skill.name))
    .filter((skill) => !reserved.has(skill.name))
    .slice(0, 200)
    .map((skill) => {
      const description = sanitizeText(oneLine(skill.description ?? 'Skill', 120));
      const source = typeof skill.source === 'string' && skill.source !== '' ? ` · ${skill.source}` : '';
      const hint = typeof skill.argumentHint === 'string' && skill.argumentHint !== '' ? skill.argumentHint : undefined;
      return {
        name: skill.name,
        description: `skill${source}${description === '' ? '' : ` · ${description}`}`,
        ...(hint === undefined ? {} : { argumentHint: hint }),
      };
    });
}

/**
 * Rows for the searchable `/skills` picker.
 * @param {Array<object>} skills
 * @returns {Array<{value: string, label: string, description: string, meta: string, skill: object}>}
 */
export function skillPickerItems(skills) {
  return (Array.isArray(skills) ? skills : []).map((skill) => {
    const hint = typeof skill.argumentHint === 'string' && skill.argumentHint !== '' ? skill.argumentHint : '';
    const source = typeof skill.source === 'string' && skill.source !== ''
      ? (skill.source.startsWith('project-') ? 'project' : skill.source.startsWith('user-') ? 'user' : skill.source)
      : '';
    const meta = [source, skill.modelInvocable === false ? 'user-only' : 'model', hint]
      .filter((part) => part !== '')
      .join(' · ');
    return {
      value: skill.name,
      label: `${skill.name}${hint === '' ? '' : ` ${hint}`}`,
      description: sanitizeText(oneLine(skill.whenToUse ?? skill.description ?? '', 120)),
      meta: sanitizeText(meta),
      skill,
    };
  });
}

/**
 * Merge Host command descriptors after the local catalog, dropping duplicates.
 * @param {Array<object>} local
 * @param {Array<{name: string, description?: string, argumentHint?: string}>} host
 * @returns {Array<object>}
 */
export function mergeHostCommands(local, host) {
  const seen = new Set(local.map((command) => command.name));
  const merged = [...local];
  for (const command of Array.isArray(host) ? host : []) {
    if (typeof command?.name !== 'string' || !/^[a-z0-9_-]+$/u.test(command.name) || seen.has(command.name)) continue;
    seen.add(command.name);
    const argumentHint = typeof command.argumentHint === 'string' && command.argumentHint !== ''
      ? sanitizeText(command.argumentHint)
      : undefined;
    const completions = hostArgumentCompletions({ ...command, argumentHint });
    merged.push({
      name: command.name,
      description: typeof command.description === 'string' ? sanitizeText(command.description) : '',
      ...(argumentHint === undefined ? {} : { argumentHint }),
      ...(completions.length === 0 ? {} : {
        getArgumentCompletions: (prefix) => hostArgumentCompletions({ ...command, argumentHint }, prefix),
      }),
    });
  }
  return merged;
}

/**
 * Session suggestions shared by resume/fork/archive/pin.
 * @param {{request(method: string, params?: object): Promise<any>}} client
 * @param {string} prefix
 * @param {{archived?: 'all'|'exclude'|'only'}} [options] - archive filter
 * @returns {Promise<Array<{value: string, label: string, description: string}>>}
 */
export async function sessionTargetCompletions(client, prefix, { archived = 'exclude' } = {}) {
  try {
    const value = await client.request('session.list');
    let archivedIds = new Set();
    if (archived !== 'all') {
      const workspace = await client.request('workspace.list').catch(() => ({ archivedSessionIds: [] }));
      archivedIds = new Set((workspace?.archivedSessionIds ?? []).map(String));
    }
    const needle = String(prefix ?? '').trim().toLowerCase();
    return (value?.items ?? [])
      .filter((item) => item.origin !== 'subagent' && item.blank !== true)
      .filter((item) => {
        if (archived === 'all') return true;
        const isArchived = archivedIds.has(String(item.sessionId));
        return archived === 'only' ? isArchived : !isArchived;
      })
      .filter((item) => matches(`${item.title ?? ''} ${item.cwd ?? ''} ${item.sessionId}`, needle))
      .slice(0, 30)
      .map((item) => ({
        value: item.sessionId,
        label: sanitizeText(typeof item.title === 'string' && item.title !== '' ? item.title : `(untitled) ${item.sessionId.slice(0, 8)}`),
        description: sanitizeText([item.cwd, item.sessionId.slice(0, 8)].filter((part) => typeof part === 'string' && part !== '').join(' · ')),
      }));
  } catch {
    return [];
  }
}

/**
 * Session suggestions for `/resume`.
 * @param {{request(method: string, params?: object): Promise<any>}} client
 * @param {string} prefix
 * @returns {Promise<Array<{value: string, label: string, description: string}>>}
 */
export async function resumeCompletions(client, prefix) {
  return sessionTargetCompletions(client, prefix, { archived: 'all' });
}

/**
 * Agent-preset suggestions for `/session preset` and `/session new --preset`.
 * @param {{request(method: string, params?: object): Promise<any>}} client
 * @param {string} prefix
 * @param {{subcommand?: string}} [options] - text inserted before the preset id
 * @returns {Promise<Array<{value: string, label: string, description: string}>>}
 */
export async function presetCompletions(client, prefix = '', { subcommand = 'preset' } = {}) {
  try {
    const value = await client.request('session.presets');
    if (value?.supported !== true || !Array.isArray(value.presets)) return [];
    const needle = String(prefix ?? '').trim().toLowerCase();
    return value.presets
      .filter((preset) => preset !== null && typeof preset === 'object' && typeof preset.id === 'string' && preset.id !== '')
      .filter((preset) => needle === '' || `${preset.id} ${preset.name ?? ''}`.toLowerCase().includes(needle))
      .slice(0, 50)
      .map((preset) => {
        const markers = [preset.isDefault === true ? 'default' : '', preset.broken ? 'unavailable' : ''].filter(Boolean).join(' · ');
        return {
          value: `${subcommand} ${preset.id}`,
          label: sanitizeText(`${subcommand} ${preset.name ?? preset.id}`),
          description: sanitizeText([preset.description, markers].filter((part) => typeof part === 'string' && part !== '').join(' · ')),
        };
      });
  } catch {
    return [];
  }
}

/**
 * Provider/model suggestions for `/model`.
 * @param {{request(method: string, params?: object): Promise<any>}} client
 * @param {string} prefix
 * @returns {Promise<Array<{value: string, label: string, description: string}>>}
 */
export async function modelCompletions(client, prefix) {
  try {
    const catalog = await client.request('model.catalog');
    const needle = String(prefix ?? '').trim().toLowerCase();
    const items = [];
    if (matches('default', needle)) {
      items.push({
        value: 'default',
        label: 'default',
        description: 'Set the default model for new sessions',
      });
    }
    for (const group of catalog?.groups ?? []) {
      for (const model of group.models ?? []) {
        const label = `${group.id}/${model.id}`;
        if (matches(`${label} ${model.name ?? ''}`, needle)) {
          items.push({
            value: `${group.id} ${model.id}`,
            label: sanitizeText(label),
            description: sanitizeText(typeof model.name === 'string' ? model.name : ''),
          });
        }
      }
    }
    return items.slice(0, 50);
  } catch {
    return [];
  }
}
