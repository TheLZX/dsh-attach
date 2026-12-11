/**
 * Local slash-command routing.
 *
 * The handlers live in AttachApp because they need terminal panels, sockets,
 * and session state. This module owns the registry: one entry per command,
 * carrying its metadata and handler together. Grouped commands declare their
 * subcommands (name, aliases, argument hint, run) and executeLocalCommand
 * routes through them, so the dispatch surface can be tested without a TUI.
 */

import { DETAIL_LEVELS } from './detail-level.js';
import { parseGoalCommand } from './goal.js';
import { parsePlanCommand } from './plan.js';

/**
 * Compose a grouped command's argument hint from its subcommands. Aliases stay
 * hidden; nested placeholders such as `new [cwd] [--preset <id>]` survive.
 */
export function groupedArgumentHint(subcommands) {
  const parts = Object.values(subcommands).map((subcommand) => (
    subcommand.argumentHint === undefined ? subcommand.name : `${subcommand.name} ${subcommand.argumentHint}`
  ));
  return `[${parts.join('|')}]`;
}

/** Split a slash command into its lower-case name and argument text. */
export function parseLocalCommand(line) {
  const text = String(line ?? '').trim();
  const [rawName = ''] = text.split(/\s+/u);
  return {
    name: rawName.toLowerCase(),
    rest: text.slice(rawName.length).trim(),
  };
}


function splitGroup(rest) {
  const text = String(rest ?? '').trim();
  if (text === '') return { sub: '', arg: '' };
  const [sub = '', ...parts] = text.split(/\s+/u);
  return { sub: sub.toLowerCase(), arg: parts.join(' ') };
}

function usage(context, line) {
  context.note(`usage: ${line}`, 'warn');
}

/**
 * Parse `/session new` arguments without breaking a cwd that contains spaces.
 * The only supported option is `--preset <id>` (or `--preset=<id>`).
 * @param {string} rest
 * @returns {{cwd: string, agentPreset: string, invalid: boolean}}
 */
export function parseNewSessionArgs(rest) {
  let text = String(rest ?? '').trim();
  let agentPreset = '';
  const preset = /(?:^|\s)--preset(?:=|\s+)(\S+)/u.exec(text);
  if (preset !== null) {
    const value = preset[1];
    if (value.startsWith('--')) return { cwd: '', agentPreset: '', invalid: true };
    agentPreset = value;
    text = `${text.slice(0, preset.index)} ${text.slice(preset.index + preset[0].length)}`.trim();
  } else if (/(?:^|\s)--preset(?:\s|$)/u.test(text)) {
    return { cwd: '', agentPreset: '', invalid: true };
  }
  if (text.startsWith('--') || /\s--\S/u.test(text)) {
    return { cwd: '', agentPreset: '', invalid: true };
  }
  return { cwd: text, agentPreset, invalid: false };
}

/**
 * Parse `/session archive` arguments: an optional id and the `--stop` flag.
 * @param {string} rest
 * @returns {{sessionId: string, stopActivity: boolean, invalid: boolean}}
 */
export function parseSessionArchiveArgs(rest) {
  let text = String(rest ?? '').trim();
  const stopActivity = /(?:^|\s)--stop(?:\s|$)/u.test(text);
  text = text.replace(/(?:^|\s)--stop(?=\s|$)/u, ' ').trim();
  if (text.startsWith('--') || /\s--\S/u.test(text)) {
    return { sessionId: '', stopActivity, invalid: true };
  }
  return { sessionId: text, stopActivity, invalid: false };
}

async function executeGoalGroup(rest, context) {
  await context.goal(parseGoalCommand(rest));
}

async function executePlanGroup(rest, context) {
  await context.plan(parsePlanCommand(rest));
}

/**
 * The local command registry: one entry per command, carrying its handler and
 * metadata together (see the module header for the shape and invariants).
 */
const registry = {
  help: { name: 'help', description: 'Show keys and commands', run: async (context) => context.help() },
  reconnect: { name: 'reconnect', description: 'Reconnect to the Host and reopen the session', run: async (context) => context.reconnect() },
  parent: { name: 'parent', description: 'Return to the parent session from a subagent', run: async (context) => context.parent() },
  desktop: { name: 'desktop', description: 'Focus DSH desktop and its current session', run: async (context) => context.desktop() },
  rewind: {
    name: 'rewind',
    description: 'Rewind to before a user message',
    argumentHint: '[seq]',
    run: async (context, rest) => context.rewind(rest),
  },
  links: { name: 'links', description: 'List markdown references (links, images, definitions) with raw targets', run: async (context) => context.links() },
  todo: {
    name: 'todo',
    description: 'Show the current todo list',
    run: async (context) => context.todos(),
  },
  resume: {
    name: 'resume',
    description: 'Resume a session, or pick one',
    argumentHint: '[id]',
    completion: { kind: 'session-id', archived: 'all' },
    run: async (context, rest) => {
      if (rest === '') await context.sessions();
      else await context.openSession(rest);
    },
  },
  new: {
    name: 'new',
    description: 'Create a session',
    argumentHint: '[cwd] [--preset <id>]',
    run: async (context, rest) => {
      const parsed = parseNewSessionArgs(rest);
      if (parsed.invalid) usage(context, '/new [cwd] [--preset <id>]');
      else if (parsed.agentPreset === '') await context.newSession(parsed.cwd);
      else await context.newSession(parsed.cwd, { agentPreset: parsed.agentPreset });
    },
  },
  rename: {
    name: 'rename',
    description: 'Rename the current session',
    argumentHint: '<title>',
    run: async (context, rest) => {
      if (rest === '') context.note('usage: /rename <title>', 'warn');
      else await context.rename(rest);
    },
  },
  cancel: { name: 'cancel', description: 'Cancel the running turn', run: async (context) => context.cancel() },
  steer: {
    name: 'steer',
    description: 'Interrupt the turn and steer it',
    argumentHint: '<text>',
    run: async (context, rest) => {
      if (rest === '') context.note('usage: /steer <text>', 'warn');
      else await context.submitPrompt(rest, 'steer');
    },
  },
  queue: {
    name: 'queue',
    description: 'Queue a message, or manage pending messages',
    argumentHint: '[text]',
    run: async (context, rest) => {
      if (rest === '') await context.queueManager();
      else await context.submitPrompt(rest, 'queue');
    },
  },
  find: {
    name: 'find',
    description: 'Search the loaded transcript',
    argumentHint: '[text]',
    run: async (context, rest) => context.find(rest),
  },
  detail: {
    name: 'detail',
    description: 'Set transcript detail level',
    argumentHint: `[${DETAIL_LEVELS.join('|')}]`,
    completion: { kind: 'detail-level' },
    run: async (context, rest) => context.detail(rest),
  },
  btw: {
    name: 'btw',
    description: 'Ask, list or fork side questions',
    argumentHint: '<question|fork <question>|list>',
    run: async (context, rest) => context.btw(rest),
  },
  approvals: {
    name: 'approvals',
    description: 'Show or edit auto-approval policy',
    run: async (context, rest) => context.approvals(rest),
    subcommands: {
      status: {
        name: 'status',
        description: 'Show the auto-approval policy and rules',
        run: async (context) => context.approvals('status'),
      },
      on: {
        name: 'on',
        description: 'Enable auto-approval',
        run: async (context) => context.approvals('on'),
      },
      off: {
        name: 'off',
        description: 'Disable auto-approval',
        run: async (context) => context.approvals('off'),
      },
      add: {
        name: 'add',
        description: 'Append a rule from JSON',
        argumentHint: '<json>',
        run: async (context, arg) => context.approvals(`add ${arg}`),
      },
      remove: {
        name: 'remove',
        description: 'Remove a rule by id',
        argumentHint: '<id>',
        run: async (context, arg) => context.approvals(`remove ${arg}`),
      },
      suggest: {
        name: 'suggest',
        description: 'Ask the model for a rule based on the last approval',
        run: async (context) => context.approvals('suggest'),
      },
    },
  },
  status: { name: 'status', description: 'Show session status', run: async (context) => context.status() },
  quit: {
    name: 'quit',
    description: 'Exit the attach client',
    run: async (context) => context.quit(),
  },
  peek: { name: 'peek', description: 'Toggle the bounded subagent peek', run: async (context) => context.togglePeek() },
  session: {
    name: 'session',
    aliases: ['sessions'],
    description: 'List, create, resume, fork, archive, pin or preset sessions',
    run: async (context) => context.sessions(),
    subcommands: {
      list: { name: 'list', description: 'Pick a session', run: async (context) => context.sessions() },
      new: {
        name: 'new',
        description: 'Create a session',
        argumentHint: '[cwd] [--preset <id>]',
        completion: { kind: 'preset-id', valuePrefix: 'new --preset', flag: '--preset' },
        run: async (context, arg) => {
          const parsed = parseNewSessionArgs(arg);
          if (parsed.invalid) usage(context, '/session new [cwd] [--preset <id>]');
          else if (parsed.agentPreset === '') await context.newSession(parsed.cwd);
          else await context.newSession(parsed.cwd, { agentPreset: parsed.agentPreset });
        },
      },
      resume: {
        name: 'resume',
        description: 'Resume a session',
        argumentHint: '[id]',
        completion: { kind: 'session-id', archived: 'all', valuePrefix: 'resume' },
        run: async (context, arg) => {
          if (arg === '') await context.sessions();
          else await context.openSession(arg);
        },
      },
      rename: {
        name: 'rename',
        description: 'Rename the current session',
        argumentHint: '<title>',
        run: async (context, arg) => {
          if (arg === '') usage(context, '/session rename <title>');
          else await context.rename(arg);
        },
      },
      fork: {
        name: 'fork',
        description: 'Fork a session and open the child',
        argumentHint: '[id]',
        completion: { kind: 'session-id', archived: 'all', valuePrefix: 'fork' },
        run: async (context, arg) => context.forkSession(arg),
      },
      archive: {
        name: 'archive',
        description: 'Archive a session',
        argumentHint: '[id] [--stop]',
        completion: { kind: 'session-id', archived: 'exclude', valuePrefix: 'archive' },
        run: async (context, arg) => {
          const parsed = parseSessionArchiveArgs(arg);
          if (parsed.invalid) usage(context, '/session archive [id] [--stop]');
          else await context.archiveSession(parsed.sessionId, { stopActivity: parsed.stopActivity });
        },
      },
      unarchive: {
        name: 'unarchive',
        description: 'Restore an archived session',
        argumentHint: '<id>',
        completion: { kind: 'session-id', archived: 'all', valuePrefix: 'unarchive' },
        run: async (context, arg) => {
          if (arg === '') usage(context, '/session unarchive <id>');
          else await context.unarchiveSession(arg);
        },
      },
      pin: {
        name: 'pin',
        description: 'Pin a session',
        argumentHint: '[id]',
        completion: { kind: 'session-id', archived: 'exclude', valuePrefix: 'pin' },
        run: async (context, arg) => context.pinSession(arg),
      },
      unpin: {
        name: 'unpin',
        description: 'Unpin a session',
        argumentHint: '[id]',
        completion: { kind: 'session-id', archived: 'exclude', valuePrefix: 'unpin' },
        run: async (context, arg) => context.unpinSession(arg),
      },
      presets: { name: 'presets', description: 'Show the Host agent-preset roster', run: async (context) => context.sessionPresets() },
      preset: {
        name: 'preset',
        description: 'Choose the preset for new sessions',
        argumentHint: '[id]',
        completion: { kind: 'preset-id', valuePrefix: 'preset' },
        run: async (context, arg) => {
          if (arg === '') await context.sessionPresetPicker();
          else await context.sessionPreset(arg);
        },
      },
      delete: {
        name: 'delete',
        description: 'Explain that DSH has no session deletion',
        argumentHint: '[id]',
        run: async (context, arg) => context.deleteSession(arg),
      },
    },
  },
  subagent: {
    name: 'subagent',
    description: 'List, control, preview or navigate subagents',
    run: async (context) => context.agents(),
    subcommands: {
      list: { name: 'list', description: 'List subagents', run: async (context) => context.agents() },
      continue: {
        name: 'continue',
        description: 'Send a follow-up to a continuable subagent',
        argumentHint: '[id] [text]',
        completion: { kind: 'subagent-id', valuePrefix: 'continue' },
        run: async (context, arg) => context.continueAgent(arg),
      },
      interrupt: {
        name: 'interrupt',
        description: 'Stop a running subagent after confirmation',
        argumentHint: '[id]',
        completion: { kind: 'subagent-id', valuePrefix: 'interrupt' },
        run: async (context, arg) => context.interruptAgent(arg),
      },
      preview: {
        name: 'preview',
        description: 'Open running subagents in Herdr panes',
        argumentHint: '[count]',
        completion: {
          kind: 'static',
          items: [
            { value: 'preview 1', label: 'preview 1', description: 'Open one running subagent' },
            { value: 'preview 2', label: 'preview 2', description: 'Open up to two running subagents' },
          ],
        },
        run: async (context, arg) => context.previewAgents(arg),
      },
      parent: { name: 'parent', description: 'Open the parent session', run: async (context) => context.parent() },
      peek: { name: 'peek', description: 'Toggle the bounded subagent peek', run: async (context) => context.togglePeek() },
    },
  },
  image: {
    name: 'image',
    description: 'Paste, list or clear clipboard images',
    run: async (context) => context.images(),
    subcommands: {
      paste: { name: 'paste', description: 'Attach an image from the clipboard', run: async (context) => context.pasteImage() },
      list: { name: 'list', description: 'Show attached images', run: async (context) => context.images() },
      clear: { name: 'clear', description: 'Clear attached images', run: async (context) => context.clearImages() },
    },
  },
  job: {
    name: 'job',
    description: 'List, open or stop background jobs',
    run: async (context) => context.jobs(),
    subcommands: {
      list: { name: 'list', description: 'List background jobs', run: async (context) => context.jobs() },
      output: {
        name: 'output',
        description: 'Open background job output',
        argumentHint: '<id>',
        completion: { kind: 'job-id', valuePrefix: 'output' },
        run: async (context, arg) => {
          if (arg === '') usage(context, '/job output <job-id>');
          else await context.jobOutput(arg);
        },
      },
      kill: {
        name: 'kill',
        description: 'Stop a background job',
        argumentHint: '<id>',
        completion: { kind: 'job-id', valuePrefix: 'kill' },
        run: async (context, arg) => {
          if (arg === '') usage(context, '/job kill <job-id>');
          else await context.killJob(arg);
        },
      },
    },
  },
  skills: {
    name: 'skills',
    description: 'Browse, inspect or run a skill',
    run: async (context) => context.skillsPicker(),
    subcommands: {
      list: { name: 'list', description: 'List available user skills', run: async (context) => context.skillsList() },
      show: {
        name: 'show',
        description: 'Show skill instructions',
        argumentHint: '<name>',
        completion: { kind: 'skill-name', valuePrefix: 'show' },
        run: async (context, arg) => {
          if (arg === '') usage(context, '/skills show <name>');
          else await context.skillShow(arg);
        },
      },
      run: {
        name: 'run',
        description: 'Invoke a skill in the next prompt',
        argumentHint: '<name> [args...]',
        completion: { kind: 'skill-name', valuePrefix: 'run' },
        run: async (context, arg) => {
          const trimmed = arg.trim();
          const name = trimmed.split(/\s+/u)[0] ?? '';
          if (name === '') usage(context, '/skills run <name> [args...]');
          else await context.skillRun(name, trimmed.slice(name.length).trim());
        },
      },
    },
  },
  goal: {
    name: 'goal',
    description: 'Show or manage the session goal',
    run: async (context, rest) => executeGoalGroup(rest, context),
    passthrough: true,
    subcommands: {
      status: { name: 'status', aliases: ['show'], description: 'Show phase, rounds, activation and next actions', run: async (context) => executeGoalGroup('status', context) },
      create: {
        name: 'create',
        aliases: ['set'],
        description: 'Create and arm a new goal',
        argumentHint: '<objective>',
        run: async (context, arg) => executeGoalGroup(`create ${arg}`, context),
      },
      edit: {
        name: 'edit',
        description: 'Edit the current objective',
        argumentHint: '[objective]',
        run: async (context, arg) => executeGoalGroup(`edit ${arg}`, context),
      },
      pause: { name: 'pause', description: 'Pause the goal and disarm continuation', run: async (context) => executeGoalGroup('pause', context) },
      resume: { name: 'resume', description: 'Resume or rearm a stopped goal', run: async (context) => executeGoalGroup('resume', context) },
      complete: { name: 'complete', description: 'Mark the goal complete (asks first)', run: async (context) => executeGoalGroup('complete', context) },
      clear: { name: 'clear', description: 'Clear the goal (asks first)', run: async (context) => executeGoalGroup('clear', context) },
    },
  },
  plan: {
    name: 'plan',
    description: 'Enter, leave or inspect plan mode',
    run: async (context, rest) => executePlanGroup(rest, context),
    passthrough: true,
    subcommands: {
      status: { name: 'status', aliases: ['show'], description: 'Show plan mode and pending state', run: async (context) => executePlanGroup('status', context) },
      enter: {
        name: 'enter',
        aliases: ['on'],
        description: 'Enter plan mode, optionally with a message',
        argumentHint: '[message]',
        run: async (context, arg) => executePlanGroup(`enter ${arg}`, context),
      },
      exit: { name: 'exit', aliases: ['off'], description: 'Leave plan mode', run: async (context) => executePlanGroup('exit', context) },
      approve: { name: 'approve', description: 'Approve in the plan-review panel when one is open', run: async (context) => executePlanGroup('approve', context) },
    },
  },
  sandbox: {
    name: 'sandbox',
    description: 'List or grant session writable roots',
    run: async (context) => context.sandbox(''),
    subcommands: {
      dirs: {
        name: 'dirs',
        aliases: ['list'],
        description: "List this session's runtime writable roots",
        run: async (context) => context.sandbox(''),
      },
      'allow-dir': {
        name: 'allow-dir',
        aliases: ['allow'],
        description: 'Register a directory for this session',
        argumentHint: '<path>',
        run: async (context, arg) => {
          if (arg === '') usage(context, '/sandbox allow-dir <path>');
          else await context.sandbox(`allow-dir ${arg}`);
        },
      },
      'revoke-dir': {
        name: 'revoke-dir',
        aliases: ['revoke'],
        description: 'Remove a registered directory',
        argumentHint: '<path>',
        run: async (context, arg) => {
          if (arg === '') usage(context, '/sandbox revoke-dir <path>');
          else await context.sandbox(`revoke-dir ${arg}`);
        },
      },
    },
  },
  history: {
    name: 'history',
    description: 'Load the next older page of session history',
    run: async (context) => context.loadEarlierHistory(),
  },
  model: {
    name: 'model',
    description: 'Select the session model; /model default sets the new-session default',
    argumentHint: '<provider> <model> | default',
    completion: { kind: 'model' },
    run: async (context, rest) => context.model(rest),
  },
  permission: {
    name: 'permission',
    description: 'Select the sandbox permission preset',
    argumentHint: '[mode]',
    completion: { kind: 'permission-preset' },
    run: async (context, rest) => context.permission(rest),
  },
};

for (const entry of Object.values(registry)) {
  if (entry.subcommands !== undefined) entry.argumentHint = groupedArgumentHint(entry.subcommands);
}

export const LOCAL_COMMAND_REGISTRY = Object.freeze(registry);

/** Resolve one parsed command name to its registry entry. */
function registryEntry(name) {
  const slash = name.startsWith('/') ? name.slice(1).toLowerCase() : name.toLowerCase();
  const direct = LOCAL_COMMAND_REGISTRY[slash];
  if (direct !== undefined) return direct;
  for (const candidate of Object.values(LOCAL_COMMAND_REGISTRY)) {
    if (Array.isArray(candidate.aliases) && candidate.aliases.includes(slash)) return candidate;
  }
  return undefined;
}

/** Resolve a subcommand by its name or one of its aliases. */
export function subcommandEntry(entry, name) {
  if (name === '' || entry.subcommands === undefined) return undefined;
  const direct = entry.subcommands[name];
  if (direct !== undefined) return direct;
  for (const candidate of Object.values(entry.subcommands)) {
    if (Array.isArray(candidate.aliases) && candidate.aliases.includes(name)) return candidate;
  }
  return undefined;
}

/** Usage line for a grouped command, derived from its argument hint. */
function commandUsage(entry) {
  const hint = typeof entry.argumentHint === 'string' ? ` ${entry.argumentHint}` : '';
  return `/${entry.name}${hint}`;
}

/**
 * Execute one local command, routing grouped commands through their registry
 * subcommands so metadata and behavior share a single source.
 *
 * @param {string} line
 * @param {object} context
 * @returns {Promise<boolean>} true when a local command handled the line
 */
export async function executeLocalCommand(line, context) {
  const { name, rest } = parseLocalCommand(line);
  const entry = registryEntry(name);
  if (entry === undefined) return false;
  const { sub, arg } = splitGroup(rest);
  const subcommand = subcommandEntry(entry, sub);
  if (subcommand !== undefined) {
    await subcommand.run(context, arg);
    return true;
  }
  if (sub !== '' && entry.subcommands !== undefined && entry.passthrough !== true) {
    usage(context, commandUsage(entry));
    return true;
  }
  await entry.run(context, rest);
  return true;
}
