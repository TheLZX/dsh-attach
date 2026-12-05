/**
 * Local slash-command routing.
 *
 * The handlers live in AttachApp because they need terminal panels, sockets,
 * and session state. This module owns parsing and the dispatch table so the
 * command surface can be tested without constructing a TUI.
 */

import { parseGoalCommand } from './goal.js';
import { parsePlanCommand } from './plan.js';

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

async function executeImageGroup(rest, context) {
  const { sub } = splitGroup(rest);
  if (sub === '' || sub === 'list') {
    context.images();
    return;
  }
  if (sub === 'paste') {
    await context.pasteImage();
    return;
  }
  if (sub === 'clear') {
    context.clearImages();
    return;
  }
  usage(context, '/image [paste|list|clear]');
}

async function executeJobGroup(rest, context) {
  const { sub, arg } = splitGroup(rest);
  if (sub === '' || sub === 'list') {
    await context.jobs();
    return;
  }
  if (sub === 'output') {
    if (arg === '') usage(context, '/job output <job-id>');
    else await context.jobOutput(arg);
    return;
  }
  if (sub === 'kill') {
    if (arg === '') usage(context, '/job kill <job-id>');
    else await context.killJob(arg);
    return;
  }
  usage(context, '/job [list|output <id>|kill <id>]');
}

async function executeSubagentGroup(rest, context) {
  const { sub, arg } = splitGroup(rest);
  if (sub === '' || sub === 'list') {
    await context.agents();
    return;
  }
  if (sub === 'preview') {
    await context.previewAgents(arg);
    return;
  }
  if (sub === 'parent') {
    await context.parent();
    return;
  }
  if (sub === 'peek') {
    context.togglePeek();
    return;
  }
  if (sub === 'continue') {
    await context.continueAgent(arg);
    return;
  }
  if (sub === 'interrupt' || sub === 'stop' || sub === 'cancel') {
    await context.interruptAgent(arg);
    return;
  }
  usage(context, '/subagent [list|continue [id] [text]|interrupt [id]|stop [id]|cancel [id]|preview [count]|parent|peek]');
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

async function executeSessionGroup(rest, context) {
  const { sub, arg } = splitGroup(rest);
  if (sub === '' || sub === 'list') {
    await context.sessions();
    return;
  }
  if (sub === 'new') {
    const parsed = parseNewSessionArgs(arg);
    if (parsed.invalid) {
      usage(context, '/session new [cwd] [--preset <id>]');
    } else if (parsed.agentPreset === '') {
      await context.newSession(parsed.cwd);
    } else {
      await context.newSession(parsed.cwd, { agentPreset: parsed.agentPreset });
    }
    return;
  }
  if (sub === 'resume') {
    if (arg === '') await context.sessions();
    else await context.openSession(arg);
    return;
  }
  if (sub === 'rename') {
    if (arg === '') usage(context, '/session rename <title>');
    else await context.rename(arg);
    return;
  }
  if (sub === 'fork') {
    await context.forkSession(arg);
    return;
  }
  if (sub === 'archive') {
    const parsed = parseSessionArchiveArgs(arg);
    if (parsed.invalid) usage(context, '/session archive [id] [--stop]');
    else await context.archiveSession(parsed.sessionId, { stopActivity: parsed.stopActivity });
    return;
  }
  if (sub === 'unarchive') {
    if (arg === '') usage(context, '/session unarchive <id>');
    else await context.unarchiveSession(arg);
    return;
  }
  if (sub === 'pin') {
    await context.pinSession(arg);
    return;
  }
  if (sub === 'unpin') {
    await context.unpinSession(arg);
    return;
  }
  if (sub === 'presets') {
    await context.sessionPresets();
    return;
  }
  if (sub === 'preset') {
    if (arg === '') await context.sessionPresetPicker();
    else await context.sessionPreset(arg);
    return;
  }
  if (sub === 'delete') {
    await context.deleteSession(arg);
    return;
  }
  usage(context, '/session [list|new [cwd] [--preset <id>]|resume [id]|rename <title>|fork [id]|archive [id] [--stop]|unarchive <id>|pin [id]|unpin [id]|presets|preset [id]|delete [id]]');
}


async function executeGoalGroup(rest, context) {
  await context.goal(parseGoalCommand(rest));
}

async function executePlanGroup(rest, context) {
  await context.plan(parsePlanCommand(rest));
}

async function executeSandboxGroup(rest, context) {
  const { sub, arg } = splitGroup(rest);
  if (sub === '' || sub === 'dirs' || sub === 'list') {
    await context.sandbox('');
    return;
  }
  if (sub === 'allow-dir' || sub === 'allow') {
    if (arg === '') usage(context, '/sandbox allow-dir <path>');
    else await context.sandbox(`allow-dir ${arg}`);
    return;
  }
  if (sub === 'revoke-dir' || sub === 'revoke') {
    if (arg === '') usage(context, '/sandbox revoke-dir <path>');
    else await context.sandbox(`revoke-dir ${arg}`);
    return;
  }
  usage(context, '/sandbox [dirs|allow-dir <path>|revoke-dir <path>]');
}

async function executeSkillGroup(rest, context) {
  const { sub, arg } = splitGroup(rest);
  if (sub === '') {
    await context.skillsPicker();
    return;
  }
  if (sub === 'list') {
    await context.skillsList();
    return;
  }
  if (sub === 'show') {
    if (arg === '') usage(context, '/skills show <name>');
    else await context.skillShow(arg);
    return;
  }
  if (sub === 'run') {
    const trimmed = arg.trim();
    const name = trimmed.split(/\s+/u)[0] ?? '';
    if (name === '') usage(context, '/skills run <name> [args...]');
    else await context.skillRun(name, trimmed.slice(name.length).trim());
    return;
  }
  usage(context, '/skills [list|show <name>|run <name> [args...]]');
}

/**
 * The local command registry: one entry per command, carrying its handler and
 * metadata together (see the module header for the shape and invariants).
 */
export const LOCAL_COMMAND_REGISTRY = Object.freeze({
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
  links: { name: 'links', description: 'List and copy links from the transcript', run: async (context) => context.links() },
  todo: {
    name: 'todo',
    aliases: ['todos'],
    description: 'Show the current todo list',
    run: async (context) => context.todos(),
  },
  resume: {
    name: 'resume',
    description: 'Resume a session, or pick one',
    argumentHint: '[id]',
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
    argumentHint: '[compact|standard|verbose]',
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
    argumentHint: '[on|off|add <json>|remove <id>|suggest]',
    run: async (context, rest) => context.approvals(rest),
  },
  status: { name: 'status', description: 'Show session status', run: async (context) => context.status() },
  quit: {
    name: 'quit',
    aliases: ['exit'],
    description: 'Exit the attach client',
    run: async (context) => context.quit(),
  },
  peek: { name: 'peek', description: 'Toggle the bounded subagent peek', run: async (context) => context.togglePeek() },
  'paste-image': { name: 'paste-image', description: 'Paste an image from the clipboard', run: async (context) => context.pasteImage() },
  session: {
    name: 'session',
    aliases: ['sessions'],
    description: 'List, create, resume, fork, archive, pin or preset sessions',
    argumentHint: '[list|new [cwd] [--preset <id>]|resume [id]|rename <title>|fork [id]|archive [id] [--stop]|unarchive <id>|pin [id]|unpin [id]|presets|preset [id]|delete [id]]',
    run: async (context, rest) => executeSessionGroup(rest, context),
    subcommands: {
      list: { name: 'list', description: 'Pick a session', run: async (context) => context.sessions() },
      new: {
        name: 'new',
        description: 'Create a session',
        argumentHint: '[cwd] [--preset <id>]',
        run: async (context, arg) => executeSessionGroup(`new ${arg}`, context),
      },
      resume: {
        name: 'resume',
        description: 'Resume a session',
        argumentHint: '[id]',
        run: async (context, arg) => executeSessionGroup(`resume ${arg}`, context),
      },
      rename: {
        name: 'rename',
        description: 'Rename the current session',
        argumentHint: '<title>',
        run: async (context, arg) => executeSessionGroup(`rename ${arg}`, context),
      },
      fork: {
        name: 'fork',
        description: 'Fork a session and open the child',
        argumentHint: '[id]',
        run: async (context, arg) => executeSessionGroup(`fork ${arg}`, context),
      },
      archive: {
        name: 'archive',
        description: 'Archive a session',
        argumentHint: '[id] [--stop]',
        run: async (context, arg) => executeSessionGroup(`archive ${arg}`, context),
      },
      unarchive: {
        name: 'unarchive',
        description: 'Restore an archived session',
        argumentHint: '<id>',
        run: async (context, arg) => executeSessionGroup(`unarchive ${arg}`, context),
      },
      pin: {
        name: 'pin',
        description: 'Pin a session',
        argumentHint: '[id]',
        run: async (context, arg) => executeSessionGroup(`pin ${arg}`, context),
      },
      unpin: {
        name: 'unpin',
        description: 'Unpin a session',
        argumentHint: '[id]',
        run: async (context, arg) => executeSessionGroup(`unpin ${arg}`, context),
      },
      presets: { name: 'presets', description: 'Show the Host agent-preset roster', run: async (context) => context.sessionPresets() },
      preset: {
        name: 'preset',
        description: 'Choose the preset for new sessions',
        argumentHint: '[id]',
        run: async (context, arg) => executeSessionGroup(`preset ${arg}`, context),
      },
    },
  },
  subagent: {
    name: 'subagent',
    aliases: ['subagents', 'agents'],
    description: 'List, control, preview or navigate subagents',
    argumentHint: '[list|continue [id] [text]|interrupt [id]|stop [id]|cancel [id]|preview [count]|parent|peek]',
    run: async (context, rest) => executeSubagentGroup(rest, context),
    subcommands: {
      list: { name: 'list', description: 'List subagents', run: async (context) => context.subagents('list') },
      continue: {
        name: 'continue',
        description: 'Send a follow-up to a continuable subagent',
        argumentHint: '[id] [text]',
        run: async (context, arg) => executeSubagentGroup(`continue ${arg}`, context),
      },
      interrupt: {
        name: 'interrupt',
        description: 'Stop a running subagent after confirmation',
        argumentHint: '[id]',
        run: async (context, arg) => executeSubagentGroup(`interrupt ${arg}`, context),
      },
      stop: {
        name: 'stop',
        description: 'Alias for interrupt',
        argumentHint: '[id]',
        run: async (context, arg) => executeSubagentGroup(`stop ${arg}`, context),
      },
      cancel: {
        name: 'cancel',
        description: 'Alias for interrupt',
        argumentHint: '[id]',
        run: async (context, arg) => executeSubagentGroup(`cancel ${arg}`, context),
      },
      preview: {
        name: 'preview',
        description: 'Open running subagents in Herdr panes',
        argumentHint: '[count]',
        run: async (context, arg) => executeSubagentGroup(`preview ${arg}`, context),
      },
      parent: { name: 'parent', description: 'Open the parent session', run: async (context) => context.parent() },
      peek: { name: 'peek', description: 'Toggle the bounded subagent peek', run: async (context) => context.togglePeek() },
    },
  },
  image: {
    name: 'image',
    description: 'Paste, list or clear clipboard images',
    argumentHint: '[paste|list|clear]',
    run: async (context, rest) => executeImageGroup(rest, context),
    subcommands: {
      paste: { name: 'paste', description: 'Attach an image from the clipboard', run: async (context) => context.pasteImage() },
      list: { name: 'list', description: 'Show attached images', run: async (context) => context.images() },
      clear: { name: 'clear', description: 'Clear attached images', run: async (context) => context.clearImages() },
    },
  },
  job: {
    name: 'job',
    aliases: ['jobs'],
    description: 'List, open or stop background jobs',
    argumentHint: '[list|output <id>|kill <id>]',
    run: async (context, rest) => executeJobGroup(rest, context),
    subcommands: {
      list: { name: 'list', description: 'List background jobs', run: async (context) => context.jobs() },
      output: {
        name: 'output',
        description: 'Open background job output',
        argumentHint: '<id>',
        run: async (context, arg) => executeJobGroup(`output ${arg}`, context),
      },
      kill: {
        name: 'kill',
        description: 'Stop a background job',
        argumentHint: '<id>',
        run: async (context, arg) => executeJobGroup(`kill ${arg}`, context),
      },
    },
  },
  skills: {
    name: 'skills',
    description: 'Browse, inspect or run a skill',
    argumentHint: '[list|show <name>|run <name> [args...]]',
    run: async (context, rest) => executeSkillGroup(rest, context),
    subcommands: {
      list: { name: 'list', description: 'List available user skills', run: async (context) => context.skillsList() },
      show: {
        name: 'show',
        description: 'Show skill instructions',
        argumentHint: '<name>',
        run: async (context, arg) => executeSkillGroup(`show ${arg}`, context),
      },
      run: {
        name: 'run',
        description: 'Invoke a skill in the next prompt',
        argumentHint: '<name> [args]',
        run: async (context, arg) => executeSkillGroup(`run ${arg}`, context),
      },
    },
  },
  goal: {
    name: 'goal',
    description: 'Show or manage the session goal',
    argumentHint: '[status|create <objective>|edit [objective]|pause|resume|complete|clear]',
    run: async (context, rest) => executeGoalGroup(rest, context),
    subcommands: {
      status: { name: 'status', description: 'Show phase, rounds, activation and next actions', run: async (context) => context.goal('status') },
      create: {
        name: 'create',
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
    argumentHint: '[status|enter [message]|exit]',
    run: async (context, rest) => executePlanGroup(rest, context),
    subcommands: {
      status: { name: 'status', description: 'Show plan mode and pending state', run: async (context) => executePlanGroup('status', context) },
      enter: {
        name: 'enter',
        description: 'Enter plan mode, optionally with a message',
        argumentHint: '[message]',
        run: async (context, arg) => executePlanGroup(`enter ${arg}`, context),
      },
      exit: { name: 'exit', description: 'Leave plan mode', run: async (context) => executePlanGroup('exit', context) },
      approve: { name: 'approve', description: 'Approve in the plan-review panel when one is open', run: async (context) => executePlanGroup('approve', context) },
    },
  },
  sandbox: {
    name: 'sandbox',
    description: 'List or grant session writable roots',
    argumentHint: '[dirs|allow-dir <path>|revoke-dir <path>]',
    run: async (context, rest) => executeSandboxGroup(rest, context),
    subcommands: {
      dirs: { name: 'dirs', description: "List this session's runtime writable roots", run: async (context) => context.sandbox('') },
      'allow-dir': {
        name: 'allow-dir',
        description: 'Register a directory for this session',
        argumentHint: '<path>',
        run: async (context, arg) => executeSandboxGroup(`allow-dir ${arg}`, context),
      },
      'revoke-dir': {
        name: 'revoke-dir',
        description: 'Remove a registered directory',
        argumentHint: '<path>',
        run: async (context, arg) => executeSandboxGroup(`revoke-dir ${arg}`, context),
      },
    },
  },
  history: {
    name: 'history',
    aliases: ['earlier'],
    description: 'Load the next older page of session history',
    run: async (context) => context.loadEarlierHistory(),
  },
  model: {
    name: 'model',
    description: 'Select the session model; /model default sets the new-session default',
    argumentHint: '<provider> <model> | default',
    run: async (context, rest) => context.model(rest),
  },
  permission: {
    name: 'permission',
    description: 'Select the sandbox permission preset',
    argumentHint: '[mode]',
    run: async (context, rest) => context.permission(rest),
  },
  'job-output': {
    name: 'job-output',
    visible: false,
    description: 'Open one background job output',
    argumentHint: '<job-id>',
    run: async (context, rest) => {
      if (rest === '') context.note('usage: /job-output <job-id>', 'warn');
      else await context.jobOutput(rest);
    },
  },
  'job-kill': {
    name: 'job-kill',
    visible: false,
    description: 'Stop one background job',
    argumentHint: '<job-id>',
    run: async (context, rest) => {
      if (rest === '') context.note('usage: /job-kill <job-id>', 'warn');
      else await context.killJob(rest);
    },
  },
  'subagents-preview': {
    name: 'subagents-preview',
    aliases: ['agents-preview'],
    visible: false,
    description: 'Open running subagents in Herdr preview panes',
    argumentHint: '[count]',
    run: async (context, rest) => context.previewAgents(rest),
  },
  images: {
    name: 'images',
    visible: false,
    description: 'List or clear clipboard images',
    argumentHint: '[list|clear]',
    run: async (context, rest) => {
      const { sub } = splitGroup(rest);
      if (sub === '' || sub === 'list') context.images();
      else if (sub === 'clear') context.clearImages();
      else usage(context, '/images [list|clear]');
    },
  },
});

/** Resolve one parsed command name to a registry entry, following aliases. */
function registryEntry(name) {
  const slash = name.startsWith('/') ? name.slice(1).toLowerCase() : name.toLowerCase();
  for (const entry of Object.values(LOCAL_COMMAND_REGISTRY)) {
    if (entry.name === slash) return entry;
    if (Array.isArray(entry.aliases) && entry.aliases.includes(slash)) return entry;
  }
  return undefined;
}

/**
 * Execute one local command.
 *
 * @param {string} line
 * @param {object} context
 * @returns {Promise<boolean>} true when a local command handled the line
 */
export async function executeLocalCommand(line, context) {
  const { name, rest } = parseLocalCommand(line);
  const entry = registryEntry(name);
  if (entry === undefined) return false;
  await entry.run(context, rest);
  return true;
}
