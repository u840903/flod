// Small disk helpers: versioned JSON files written atomically.

import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { flodError } from "../errors.ts";

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
}

export function readJson<T extends { schemaVersion: number }>(path: string, schemaVersion: number): T | undefined {
  if (!existsSync(path)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw flodError("INTERNAL", `file is not valid JSON: ${path}`);
  }
  const v = (parsed as { schemaVersion?: unknown }).schemaVersion;
  if (v !== schemaVersion) {
    throw flodError("INTERNAL", `unknown file version ${String(v)} in ${path} (expected ${schemaVersion})`);
  }
  return parsed as T;
}

/** Write a temporary file next to the target, then rename, so the target is never half-written. */
export function writeJsonAtomic(path: string, data: unknown, mode = 0o600): void {
  ensureDir(dirname(path));
  const tmp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode });
  renameSync(tmp, path);
}
