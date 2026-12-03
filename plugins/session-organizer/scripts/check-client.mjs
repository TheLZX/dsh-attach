/**
 * Fail when the committed client.js does not match the Client source.
 *
 * Builds to a temporary file with the same esbuild configuration and compares
 * bytes, so the check never rewrites the committed artifact.
 */
import { readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { root, runBuild } from './build-lib.mjs';

const outfile = join(tmpdir(), `dsh-session-organizer-client-${process.pid}.js`);
try {
  const result = runBuild(outfile, { logLevel: 'warning' });
  if (result.error !== undefined) {
    console.error(`cannot run esbuild: ${result.error.message}`);
    process.exit(2);
  }
  if ((result.status ?? 1) !== 0) process.exit(2);

  const fresh = readFileSync(outfile);
  const committed = readFileSync(join(root, 'client.js'));
  if (!fresh.equals(committed)) {
    console.error('client.js is stale: run `node scripts/build-client.mjs` and commit the result');
    process.exit(1);
  }
  console.log('client.js is up to date');
} finally {
  try { unlinkSync(outfile); } catch { /* the build may have failed before writing */ }
}
