// Fails if personal data appears in any committed fixture. See docs/designs/flod.md, "Secrets and the public repo".
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { paths } from "../src/config.ts";

const FIXTURES = join(import.meta.dirname, "fixtures");

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const f = join(dir, n);
    return statSync(f).isDirectory() ? files(f) : [f];
  });
}

const all = files(FIXTURES).filter((f) => f.endsWith(".json"));

test("no personal field names in fixtures", () => {
  for (const f of all) {
    const text = readFileSync(f, "utf8");
    for (const key of ["email", "firstName", "lastName", "nostrPublicKey", "username"]) {
      assert.ok(!text.includes(`"${key}"`), `${f} contains field "${key}"`);
    }
  }
});

test("no email addresses in fixtures", () => {
  for (const f of all) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, f);
  }
});

test("no live user values in fixtures", (t) => {
  const file = paths().privateValuesFile;
  if (!existsSync(file)) {
    t.skip("no private-values.json on this machine");
    return;
  }
  const values = Object.values((JSON.parse(readFileSync(file, "utf8")) as { values: Record<string, string> }).values)
    .filter((v) => v.length >= 4);
  for (const f of all) {
    const text = readFileSync(f, "utf8");
    for (const v of values) assert.ok(!text.includes(v), `${f} contains a private value`);
  }
});
