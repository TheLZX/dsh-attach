#!/usr/bin/env node
/**
 * Fail when the documented local command surface drifts from the registry.
 *
 * The registry is the single source: grouped hints are generated from their
 * subcommands. Exact-hint comparison applies to bracket-list hints (the
 * enum-style surface); free-form hints are only checked for presence because
 * docs may style them, and multi-row commands such as `/btw` document variants
 * whose words must all be covered by the hint.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { LOCAL_COMMAND_REGISTRY } from '../lib/client/local-commands.js';
import { hintAlternatives } from '../lib/client/command-catalog.js';

const root = process.cwd();
const problems = [];
const commands = Object.values(LOCAL_COMMAND_REGISTRY).filter((entry) => entry.visible !== false);

const table = (await readFile(join(root, 'docs/keybindings.md'), 'utf8'))
  .split('## Local commands')[1]
  ?.split('\n## ')[0] ?? '';
const rows = [...table.matchAll(/^\| `([^`]+)` \|/gmu)].map((match) => match[1].trim());
if (rows.length === 0) problems.push('docs/keybindings.md: local command table not found');

const documented = new Map();
for (const row of rows) {
  const [rawName, ...rest] = row.split(/\s+/u);
  const name = rawName.replace(/^\//u, '');
  const entry = commands.find((candidate) => candidate.name === name);
  if (entry === undefined) {
    problems.push(`docs/keybindings.md: unknown local command \`${row}\``);
    continue;
  }
  if (!documented.has(name)) documented.set(name, []);
  documented.get(name).push(rest.join(' '));
}

for (const entry of commands) {
  const variants = documented.get(entry.name);
  if (variants === undefined) {
    problems.push(`docs/keybindings.md: missing /${entry.name} row`);
    continue;
  }
  const expected = `/${entry.name}${entry.argumentHint === undefined ? '' : ` ${entry.argumentHint}`}`;
  if (variants.length === 1 && hintAlternatives(entry.argumentHint) !== null) {
    const actual = variants[0] === '' ? `/${entry.name}` : `/${entry.name} ${variants[0]}`;
    if (actual !== expected) {
      problems.push(`docs/keybindings.md: /${entry.name} documents "${actual}" but the registry hint is "${expected}"`);
    }
  }
  for (const variant of variants) {
    for (const token of variant.match(/[a-z][a-z-]*/gu) ?? []) {
      if (entry.argumentHint?.includes(token) !== true) {
        problems.push(`docs/keybindings.md: /${entry.name} documents "${token}" outside its hint`);
      }
    }
  }
}

// The /approvals blocks in the docs must match the declared subcommands in
// both directions: no stale words, no omitted subcommands.
const approvals = commands.find((entry) => entry.name === 'approvals');
const declared = new Set(Object.keys(approvals?.subcommands ?? {}));
for (const file of ['docs/usage.md', 'docs/configuration.md']) {
  const text = await readFile(join(root, file), 'utf8');
  const words = new Set();
  for (const line of text.split('\n')) {
    if (!line.startsWith('/approvals')) continue;
    const spec = line.slice('/approvals'.length).trim().split(/\s{2,}/u)[0];
    for (const part of spec.split('|')) {
      const word = part.trim().split(/\s+/u)[0];
      if (word !== '') words.add(word);
    }
  }
  if (words.size === 0) {
    problems.push(`${file}: no /approvals examples found`);
    continue;
  }
  for (const word of words) {
    if (!declared.has(word)) problems.push(`${file}: /approvals documents "${word}" but the registry does not declare it`);
  }
  for (const name of declared) {
    if (!words.has(name)) problems.push(`${file}: /approvals block omits "${name}"`);
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}
console.log(`commands OK: ${commands.length} local commands, ${rows.length} documented rows`);
