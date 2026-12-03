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
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const id = 'dsh-session-organizer';
const banner = `window.__ModuleLoader__.load({\n  id: ${JSON.stringify(id)},\n  factory: (require) => {\n    var module = { exports: {} };\n    var exports = module.exports;\n`;
const footer = `\n    return module.exports;\n  },\n});\n`;
const executable = process.env.ESBUILD ?? 'npx';
const args = executable === 'npx' ? ['--yes', 'esbuild@0.25.0'] : [];
args.push(
  join(root, 'src/client/index.jsx'),
  '--bundle',
  '--format=cjs',
  '--platform=browser',
  '--target=es2022',
  '--jsx=automatic',
  '--loader:.css=text',
  '--external:react',
  '--external:react/jsx-runtime',
  `--banner:js=${banner}`,
  `--footer:js=${footer}`,
  `--outfile=${join(root, 'client.js')}`,
  '--legal-comments=none',
  '--log-level=info',
);

const result = spawnSync(executable, args, { stdio: 'inherit', cwd: root });
if (result.error !== undefined) {
  console.error(`cannot run ${executable}: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
