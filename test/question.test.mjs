import assert from 'node:assert/strict';
import test from 'node:test';

import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';

import { QuestionPanel } from '../lib/client/panels.js';

function plain(lines) {
  return stripTerminalSequences(lines.join('\n'));
}

test('shows a focused input for a free-text question', () => {
  let answer = null;
  const panel = new QuestionPanel({
    questions: [{ id: 'q1', question: 'What should I name it?' }],
  }, {
    onSubmit: (value) => { answer = value; },
    requestRender: () => {},
  });
  panel.focused = true;

  assert.equal(panel.mode, 'custom');
  assert.match(plain(panel.render(70)), /your answer/);
  panel.handleInput('R');
  panel.handleInput('e');
  panel.handleInput('p');
  assert.match(plain(panel.render(70)), /Rep/);
  panel.handleInput('\r');
  assert.deepEqual(answer, { answers: [{ id: 'q1', selected: [], custom: 'Rep' }] });
});

test('a custom answer owns uppercase C and F keys', () => {
  let answer = null;
  const panel = new QuestionPanel({
    questions: [{ id: 'q1', question: 'Anything else?' }],
  }, {
    onSubmit: (value) => { answer = value; },
    requestRender: () => {},
  });
  panel.focused = true;

  panel.handleInput('C');
  panel.handleInput('F');
  assert.match(plain(panel.render(70)), /CF/);
  panel.handleInput('\r');
  assert.deepEqual(answer, { answers: [{ id: 'q1', selected: [], custom: 'CF' }] });
});

test('enters a free-text question after a multiple-choice question', () => {
  let answer = null;
  const panel = new QuestionPanel({
    questions: [
      { id: 'q1', question: 'Pick one', options: [{ label: 'A' }, { label: 'B' }] },
      { id: 'q2', question: 'Explain' },
    ],
  }, {
    onSubmit: (value) => { answer = value; },
    requestRender: () => {},
  });
  panel.focused = true;
  panel.handleInput('\r');
  assert.equal(panel.index, 1);
  assert.equal(panel.mode, 'custom');
  assert.match(plain(panel.render(70)), /your answer/);
  panel.handleInput('x');
  panel.handleInput('\r');
  assert.deepEqual(answer, { answers: [{ id: 'q1', selected: ['A'] }, { id: 'q2', selected: [], custom: 'x' }] });
});

test('wraps long option labels and descriptions instead of truncating them', () => {
  const label = 'Keep the existing behaviour, but explain every tradeoff in enough detail that the whole label stays readable';
  const description = 'This description explains the consequences of the choice and must also stay fully visible';
  const panel = new QuestionPanel({
    questions: [{ id: 'q1', question: 'Pick one', options: [{ label, description }, { label: 'B' }] }],
  }, {
    onSubmit: () => {},
    requestRender: () => {},
  });

  const lines = panel.contentLines(72).map(stripTerminalSequences);
  assert.ok(!lines.some((line) => line.includes('...')), 'no option text is cut off with an ellipsis');
  assert.match(lines[3], /^› ○ 1\. /u);
  assert.match(lines[4], /^ {7}\S/u, 'continuation lines hang under the label');
  assert.ok(lines.join(' ').replace(/\s+/gu, ' ').includes(label));
  assert.ok(lines.join(' ').replace(/\s+/gu, ' ').includes(description));
  for (const line of lines) assert.ok(visibleWidth(line) <= 66, 'every line fits the panel body');
});

test('keeps a wrapped highlighted option in view while moving', () => {
  const options = Array.from({ length: 12 }, (_, index) => ({
    label: `Option ${index + 1} ${'word '.repeat(20)}tail-${index + 1}`,
  }));
  const panel = new QuestionPanel({
    questions: [{ id: 'q1', question: 'Pick one', options }],
  }, {
    onSubmit: () => {},
    requestRender: () => {},
  });

  panel.render(72);
  for (let step = 0; step < 11; step += 1) {
    panel.handleInput('\x1b[B');
    panel.render(72);
  }

  assert.equal(panel.highlight, 11);
  const view = plain(panel.render(72));
  assert.match(view, /12\. Option 12/u, 'the highlighted wrapped option is on screen');
  assert.doesNotMatch(view, /1\. Option 1 /u, 'the viewport scrolled away from the first option');
});

test('wraps an unbroken long option label at a narrow width', () => {
  const label = 'abcdefghij'.repeat(6);
  const panel = new QuestionPanel({
    questions: [{ id: 'q1', question: 'Pick one', options: [{ label }, { label: 'B' }] }],
  }, {
    onSubmit: () => {},
    requestRender: () => {},
  });

  const lines = panel.contentLines(24).map(stripTerminalSequences);
  assert.ok(lines.join('').replace(/\s+/gu, '').includes(label));
  for (const line of lines) assert.ok(visibleWidth(line) <= 18, 'every line fits the narrow panel body');
});
