import { test } from "node:test";
import assert from "node:assert/strict";
import { addRows, applyOps } from "../../src/core/draft.ts";
import { buildPlan, hashDraft, remaining } from "../../src/core/save-plan.ts";
import { FlodError } from "../../src/errors.ts";
import { sampleDraft } from "./drafts-fixture.ts";
import { v } from "./factory.ts";

test("the plan holds matched active rows in order, leaving out not-found rows and duplicates", () => {
  let d = addRows(sampleDraft(), [{ claim: { artist: "Space", title: "Magic Fly", year: 1977 }, versions: [v({ id: "dup", isrc: "MF" })] }]).draft;
  d = applyOps(d, ["move 4 1"]).draft;
  const p = buildPlan(d, "2026-12-09T00:00:00Z");
  assert.deepEqual(p.trackIds, ["ox", "mf", "sn"]);
  assert.deepEqual(p.leftOut, [{ n: 3, why: "not found" }, { n: 5, why: "duplicate of 1" }]);
  assert.equal(p.name, "70s French Electro");
  assert.equal(p.description, "Made with flod · 3 tracks · 0:18:32");
  assert.ok(!p.description.includes("abc123"));
  assert.equal(buildPlan(d, "x", "Custom name").name, "Custom name");
  assert.equal(buildPlan(d, "x", "n".repeat(300)).name.length, 250);
});

test("check these lists ambiguous and flagged rows with a reason", () => {
  const d = applyOps(sampleDraft(), ["rule year>=1977"]).draft;
  assert.deepEqual(buildPlan(d, "x").checkThese, [{ n: 4, why: "rule_broken: 1976 vs year>=1977" }]);
});

test("the hash changes on every operation and not otherwise", () => {
  const d = sampleDraft();
  const h = hashDraft(d);
  assert.equal(hashDraft(structuredClone(d)), h);
  assert.equal(hashDraft({ ...d, rows: d.rows, title: d.title }), h, "key order doesn't matter");
  const seen = new Set([h]);
  for (const op of ["drop 1", "move 2 1", "use 4a", "rule year<=1979", "quality atmos-first", "note x"]) {
    const x = hashDraft(applyOps(d, [op]).draft);
    assert.ok(!seen.has(x), op);
    seen.add(x);
  }
});

test("remaining: empty playlist, start of the plan, a different playlist", () => {
  assert.deepEqual(remaining(["a", "b", "c"], []), ["a", "b", "c"]);
  assert.deepEqual(remaining(["a", "b", "c"], ["a", "b"]), ["c"]);
  assert.deepEqual(remaining(["a", "b", "c"], ["a", "b", "c"]), []);
  const changed = (e: unknown) => e instanceof FlodError && e.code === "PLAYLIST_CHANGED";
  assert.throws(() => remaining(["a", "b", "c"], ["b"]), changed);
  assert.throws(() => remaining(["a", "b"], ["a", "b", "x"]), changed);
});
