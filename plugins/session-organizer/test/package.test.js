import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('the package ships the host source files it imports', () => {
  assert.ok(Array.isArray(pkg.files));
  assert.ok(pkg.files.includes('src'), 'files must include src: index.js imports src/shared and src/host');
});
