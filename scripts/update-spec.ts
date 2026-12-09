// Downloads TIDAL's API spec over spec/tidal-api-oas.json and updates spec/README.md.
// Then follow CLAUDE.md, "TIDAL changed". See docs/designs/flod.md, file 28.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const URL = "https://tidal-music.github.io/tidal-api-reference/tidal-api-oas.json";
const dir = join(import.meta.dirname, "..", "spec");

const res = await fetch(URL);
if (!res.ok) throw new Error(`download failed: ${res.status}`);
const text = await res.text();
const version = (JSON.parse(text) as { info?: { version?: string } }).info?.version ?? "unknown";
writeFileSync(join(dir, "tidal-api-oas.json"), text);

const readmePath = join(dir, "README.md");
const today = new Date().toISOString().slice(0, 10);
const readme = readFileSync(readmePath, "utf8")
  .replace(/\* \*\*Version:\*\* .*/, `* **Version:** ${version}`)
  .replace(/\* \*\*Fetched:\*\* .*/, `* **Fetched:** ${today}`);
writeFileSync(readmePath, readme);
console.log(`spec ${version} saved (${today}). Next: git diff --stat spec/ && npm run gen:types && npm run typecheck`);
