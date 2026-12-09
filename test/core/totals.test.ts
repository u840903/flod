import { test } from "node:test";
import assert from "node:assert/strict";
import { applyOps } from "../../src/core/draft.ts";
import { totals } from "../../src/core/totals.ts";
import { sampleDraft } from "./drafts-fixture.ts";

test("totals count matched active rows only", () => {
  const t = totals(sampleDraft());
  assert.equal(t.activeCount, 4);
  assert.equal(t.matchedSeconds, 243 + 621 + 248);
  assert.equal(t.notFound, 1);
  assert.equal(t.ambiguous, 0);
  assert.equal(t.withinTolerance, false);
  assert.equal(totals(applyOps(sampleDraft(), ["drop 2"]).draft).matchedSeconds, 243 + 248);
});

test("tolerance is ±5 minutes, inclusive", () => {
  const d = sampleDraft();
  const at = (target: number) => totals({ ...d, targetSeconds: target });
  assert.equal(at(1112 + 300).withinTolerance, true);
  assert.equal(at(1112 - 300).withinTolerance, true);
  assert.equal(at(1112 + 301).withinTolerance, false);
  assert.equal(at(1112 + 301).deltaSeconds, -301);
});
