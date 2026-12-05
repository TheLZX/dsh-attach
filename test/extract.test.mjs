import assert from 'node:assert/strict';
import test from 'node:test';

import { extractReferences } from '../lib/client/extract.js';
import { AssistantRow, NoteRow, ReasoningRow, UserRow } from '../lib/client/transcript.js';

test('extracts links, images, autolinks and definitions with raw targets', () => {
  const rows = [
    new AssistantRow('old [gone](http://old.example)'),
    new AssistantRow('# Report\n\n- [notes](/Users/lotuc/notes/file.md)\n- ![shot](/tmp/x.png)\n- bare https://example.com/x\n- [ref][1]\n\n[1]: http://example.com'),
  ];
  const refs = extractReferences(rows);
  assert.deepEqual(refs.map((ref) => `${ref.kind}:${ref.target}`), [
    'link:/Users/lotuc/notes/file.md',
    'image:/tmp/x.png',
    'link:https://example.com/x',
    'link:http://example.com',
    'def:http://example.com',
    'link:http://old.example',
  ]);
  assert.equal(refs.find((ref) => ref.kind === 'image')?.label, 'shot');
  assert.equal(refs.find((ref) => ref.kind === 'def')?.label, '1');
  assert.match(refs.at(-1).context, /^old /u);
});

test('extracts references nested in tables, quotes and lists', () => {
  const rows = [new AssistantRow('| a | b |\n|---|---|\n| [deep](./d.md) | z |\n\n> quote [q](./q.md)\n\n- item [i](./i.md)')];
  assert.deepEqual(extractReferences(rows).map((ref) => ref.target), ['./d.md', './q.md', './i.md']);
});

test('deduplicates by kind and target, keeping the newest context', () => {
  const rows = [
    new AssistantRow('first [a](/x.md) and [b](https://e.com)'),
    new AssistantRow('second [a](/x.md)'),
  ];
  const refs = extractReferences(rows);
  assert.equal(refs.length, 2);
  assert.match(refs.find((ref) => ref.target === '/x.md').context, /^second /u);
});

test('scans user message bodies too', () => {
  const refs = extractReferences([new UserRow('see [docs](https://example.com/user)')]);
  assert.deepEqual(refs.map((ref) => `${ref.kind}:${ref.target}:${ref.label}`), ['link:https://example.com/user:docs']);
});

test('ignores reasoning and notes even when they mention URLs', () => {
  const answer = new AssistantRow('参考：[文档](https://example.com/docs)');
  const reasoning = new ReasoningRow('thinking: see https://example.com/docs and https://example.com/extra');
  const note = new NoteRow('cannot open https://example.com/note');

  // The live transcript can put the streamed answer row before the reasoning
  // row for the same step; the answer's labels and context must still win.
  for (const rows of [[answer, reasoning, note], [reasoning, note, answer]]) {
    const refs = extractReferences(rows);
    assert.deepEqual(refs.map((ref) => ref.target), ['https://example.com/docs']);
    assert.equal(refs[0].label, '文档');
    assert.match(refs[0].context, /^参考/u);
  }
});

test('rows without markdown text carry no references', () => {
  assert.deepEqual(extractReferences([new AssistantRow(''), {}, { text: 'plain words only' }]), []);
  assert.deepEqual(extractReferences(undefined), []);
});

test('a streaming row still yields the references received so far', () => {
  const rows = [new AssistantRow('partial [link](./partial.md')];
  assert.deepEqual(extractReferences(rows), []);
  const closed = [new AssistantRow('partial [link](./partial.md)')];
  assert.deepEqual(extractReferences(closed).map((ref) => ref.target), ['./partial.md']);
});
