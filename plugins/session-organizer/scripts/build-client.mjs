/**
 * Bundle the Client half into the module-loader format DSH expects.
 *
 * Only `react` and `react/jsx-runtime` stay external: they come from the
 * browser's module table. Every Harness Client package is deliberately not
 * imported; the panel uses its own markup and theme tokens.
 *
 * Usage: node scripts/build-client.mjs
 * Set ESBUILD to an esbuild executable to avoid fetching one through npx.
 */
import { join } from 'node:path';

import { root, runBuild } from './build-lib.mjs';

const result = runBuild(join(root, 'client.js'));
if (result.error !== undefined) {
  console.error(`cannot run esbuild: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
