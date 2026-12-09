#!/usr/bin/env node
import { main, realDeps } from "../src/cli.ts";

try {
  const r = await main(process.argv.slice(2), realDeps());
  if (r.stdout) process.stdout.write(`${r.stdout}\n`);
  if (r.stderr) process.stderr.write(`${r.stderr}\n`);
  process.exitCode = r.code;
} catch (e) {
  process.stderr.write(`ERROR INTERNAL: ${e instanceof Error ? e.message : String(e)}. Run flod doctor and report this.\n`);
  process.exitCode = 1;
}
