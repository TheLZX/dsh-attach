#!/usr/bin/env node
/**
 * Standalone ACP v1 entry point.
 *
 * Thin wrapper around `lib/client/acp.js`: the adapter itself owns argument
 * parsing and the stdin/stdout JSON-RPC lifecycle.
 */
import { main } from '../lib/client/acp.js';

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
