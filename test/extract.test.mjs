import assert from 'node:assert/strict';
import test from 'node:test';

import { extractReferences } from '../lib/client/extract.js';

test('extracts links, images, autolinks and definitions with raw targets', () => {
  const rows = [
    { text: 'old [gone](http://old.example)' },
    { text: '# Report\n\n- [notes](/Users/lotuc/notes/file.md)\n- ![shot](/tmp/x.png)\n- bare https://example.com/x\n- [ref][1]\n\n[1]: http://example.com' },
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
  const rows = [{ text: '| a | b |\n|---|---|\n| [deep](./d.md) | z |\n\n> quote [q](./q.md)\n\n- item [i](./i.md)' }];
  assert.deepEqual(extractReferences(rows).map((ref) => ref.target), ['./d.md', './q.md', './i.md']);
});

test('deduplicates by kind and target, keeping the newest context', () => {
  const rows = [
    { text: 'first [a](/x.md) and [b](https://e.com)' },
    { text: 'second [a](/x.md)' },
  ];
  const refs = extractReferences(rows);
  assert.equal(refs.length, 2);
  assert.match(refs.find((ref) => ref.target === '/x.md').context, /^second /u);
});

test('rows without markdown text carry no references', () => {
  assert.deepEqual(extractReferences([{ text: '' }, {}, { text: 'plain words only' }]), []);
  assert.deepEqual(extractReferences(undefined), []);
});

test('a streaming row still yields the references received so far', () => {
  const rows = [{ text: 'partial [link](./partial.md' }];
  assert.deepEqual(extractReferences(rows), []);
  const closed = [{ text: 'partial [link](./partial.md)' }];
  assert.deepEqual(extractReferences(closed).map((ref) => ref.target), ['./partial.md']);
});
