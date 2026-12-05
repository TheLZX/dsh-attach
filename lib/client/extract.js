/**
 * Structured references inside rendered-away markdown.
 *
 * The transcript renders markdown, so link targets can become invisible: an
 * image keeps only its alt text, a link shows only its label while OSC 8
 * hyperlinks are enabled, and reference definitions never render. This module
 * walks the same marked token tree the Markdown component renders and returns
 * every reference with its raw target, newest row first.
 */
import { Lexer } from 'marked';

import { isMessageBodyRow } from './transcript.js';

/** Walk block and inline tokens in source order, including table cells. */
function* walkTokens(tokens) {
  for (const token of tokens ?? []) {
    yield token;
    if (Array.isArray(token.tokens)) yield* walkTokens(token.tokens);
    if (Array.isArray(token.items)) for (const item of token.items) yield* walkTokens(item.tokens);
    if (token.type === 'table') {
      for (const cell of [...(token.header ?? []), ...(token.rows ?? []).flat()]) {
        yield* walkTokens(cell.tokens);
      }
    }
  }
}

/** Text of an inline token subtree, for the picker label. */
function tokenText(token) {
  if (typeof token?.text === 'string' && token.text !== '') return token.text;
  const parts = [];
  for (const child of token?.tokens ?? []) {
    const text = typeof child?.raw === 'string' && child.raw !== '' ? child.raw : child?.text;
    if (typeof text === 'string') parts.push(text);
  }
  return parts.join('');
}

/** One extracted reference. */
function reference(kind, target, label, context) {
  return { kind, target, label, context };
}

/** Links, images and autolinks inside one token tree. */
function collectInline(tokens, context, out, seen) {
  for (const token of walkTokens(tokens)) {
    if (token.type === 'link' || token.type === 'image') {
      const target = String(token.href ?? '');
      if (target === '' || seen.has(`${token.type}\u0000${target}`)) continue;
      seen.add(`${token.type}\u0000${target}`);
      out.push(reference(token.type, target, tokenText(token), context));
    }
  }
}

/** Reference definitions: token type `def`, emitted by the block lexer. */
function collectDefinitions(tokens, context, out, seen) {
  for (const token of walkTokens(tokens)) {
    if (token.type !== 'def') continue;
    const target = String(token.href ?? '');
    if (target === '' || seen.has(`def\u0000${target}`)) continue;
    seen.add(`def\u0000${target}`);
    out.push(reference('def', target, String(token.tag ?? token.id ?? ''), context));
  }
}

/**
 * Extract every markdown reference from transcript rows, newest row first.
 * Rows are the TUI's transcript components; only rows that render a user or
 * assistant message body carry references. Reasoning previews, notes and tool
 * output are skipped even when they contain URLs.
 * @param {Array<object>} rows
 * @returns {Array<{kind: 'link'|'image'|'def', target: string, label: string, context: string}>}
 */
export function extractReferences(rows) {
  const sourceRows = Array.isArray(rows) ? rows : [];
  const seen = new Set();
  const out = [];
  for (let index = sourceRows.length - 1; index >= 0; index -= 1) {
    const row = sourceRows[index];
    const text = isMessageBodyRow(row) && typeof row.text === 'string' ? row.text : '';
    if (text === '') continue;
    const context = text.replace(/\s+/gu, ' ').trim().slice(0, 120);
    try {
      const tokens = Lexer.lex(text);
      collectInline(tokens, context, out, seen);
      collectDefinitions(tokens, context, out, seen);
    } catch {
      // Unparsable markdown keeps no references; rendering shows the raw text.
    }
  }
  return out;
}
