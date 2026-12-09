import { test } from "node:test";
import assert from "node:assert/strict";
import { addRows, applyOps, parseOp } from "../../src/core/draft.ts";
import { FlodError } from "../../src/errors.ts";
import { sampleDraft } from "./drafts-fixture.ts";
import { v } from "./factory.ts";

const invalid = (e: unknown) => e instanceof FlodError && e.code === "INVALID_INPUT";

test("rows are numbered from 1 and keep their numbers when more are added", () => {
  const d = sampleDraft();
  assert.deepEqual(d.rows.map((r) => r.n), [1, 2, 3, 4]);
  assert.deepEqual(d.order, [1, 2, 3, 4]);
  const more = addRows(applyOps(d, ["drop 4"]).draft, [{ claim: { artist: "Space", title: "Tender Force" }, versions: [] }]).draft;
  assert.deepEqual(more.rows.map((r) => r.n), [1, 2, 3, 4, 5]);
});

test("row statuses come from ranking", () => {
  const d = sampleDraft();
  assert.deepEqual(d.rows.map((r) => r.status), ["matched", "matched", "not_found", "matched"]);
});

test("parseOp grammar", () => {
  assert.deepEqual(parseOp("drop 7 12"), { op: "drop", rows: [7, 12] });
  assert.deepEqual(parseOp("use 15b"), { op: "use", row: 15, alt: 1 });
  assert.deepEqual(parseOp("move 7 3"), { op: "move", row: 7, position: 3 });
  assert.deepEqual(parseOp("rule year<=1979"), { op: "rule", yearMax: 1979 });
  assert.deepEqual(parseOp("rule year>=1975"), { op: "rule", yearMin: 1975 });
  assert.deepEqual(parseOp("rule clear"), { op: "rule", clear: true });
  assert.deepEqual(parseOp("quality atmos-first"), { op: "quality", mode: "atmos-first" });
  assert.deepEqual(parseOp("note less disco"), { op: "note", text: "less disco" });
  for (const bad of ["drop", "drop x", "use 15d", "move 7", "rule year<1979", "quality best", "note", "shuffle"]) {
    assert.throws(() => parseOp(bad), invalid, bad);
  }
});

test("drop and move keep row numbers; restore puts a row back where it was", () => {
  let d = applyOps(sampleDraft(), ["drop 2", "move 4 1"]).draft;
  assert.deepEqual(d.order, [4, 1, 3]);
  assert.equal(d.rows.find((r) => r.n === 2)!.state, "dropped");
  d = applyOps(d, ["restore 2"]).draft;
  assert.deepEqual(d.order, [4, 1, 2, 3]);
  assert.deepEqual(d.rows.map((r) => r.n), [1, 2, 3, 4]);
});

test("use swaps the match and the alternative, and quality leaves the chosen row alone", () => {
  const d0 = sampleDraft();
  const before = d0.rows[3]!;
  assert.equal(before.match!.id, "ox");
  assert.equal(before.alternatives[0]!.id, "ox-atmos");
  const d = applyOps(d0, ["use 4a"]).draft;
  const r = d.rows[3]!;
  assert.equal(r.match!.id, "ox-atmos");
  assert.equal(r.alternatives[0]!.id, "ox");
  assert.equal(r.chosen, true);
  const q = applyOps(applyOps(d0, ["use 4a"]).draft, ["quality original-first"]).draft;
  assert.equal(q.rows[3]!.match!.id, "ox-atmos");
});

test("quality re-ranks from stored versions", () => {
  const d = applyOps(sampleDraft(), ["quality atmos-first"]).draft;
  assert.equal(d.qualityMode, "atmos-first");
  assert.equal(d.rows[3]!.match!.id, "ox-atmos");
  assert.equal(d.rows[0]!.match!.id, "mf");
});

test("several operations: all or nothing", () => {
  const d = sampleDraft();
  assert.throws(() => applyOps(d, ["drop 1", "drop 99"]), invalid);
  assert.throws(() => applyOps(d, ["drop 1", "drop 1"]), invalid);
  assert.throws(() => applyOps(d, ["move 1 9"]), invalid);
  assert.throws(() => applyOps(d, ["use 3a"]), invalid);
  assert.throws(() => applyOps(d, ["restore 1"]), invalid);
  assert.throws(() => applyOps(applyOps(d, ["drop 1"]).draft, ["move 1 1"]), invalid);
  assert.deepEqual(d.order, [1, 2, 3, 4]);
  assert.ok(d.rows.every((r) => r.state === "active"));
});

test("rules set rule_broken using the claim year; clear removes it", () => {
  let d = applyOps(sampleDraft(), ["rule year>=1977"]).draft;
  assert.deepEqual(d.rows[3]!.flags, ["rule_broken"]);
  assert.deepEqual(applyOps(d, ["rule clear"]).draft.rows[3]!.flags, []);
  const r = applyOps(sampleDraft(), ["rule year<=1976"]);
  assert.ok(r.draft.rows[0]!.flags.includes("rule_broken"));
  assert.ok(r.changed.includes(1));
});

test("duplicates: the later row in playlist order is flagged, by track ID or ISRC", () => {
  let d = addRows(sampleDraft(), [{ claim: { artist: "Space", title: "Magic Fly", year: 1977 }, versions: [v({ id: "mf-other-id", isrc: "MF" })] }]).draft;
  assert.deepEqual(d.rows[4]!.flags, ["duplicate"]);
  assert.deepEqual(d.rows[0]!.flags, []);
  d = applyOps(d, ["move 5 1"]).draft;
  assert.deepEqual(d.rows[0]!.flags, ["duplicate"]);
  assert.deepEqual(d.rows[4]!.flags, []);
  d = applyOps(d, ["drop 5"]).draft;
  assert.deepEqual(d.rows[0]!.flags, []);
});

test("year_conflict when TIDAL's year is more than 2 years earlier than the claim", () => {
  const d = addRows(sampleDraft(), [{ claim: { artist: "Space", title: "Carry On, Turn Me On", year: 1980 }, versions: [v({ title: "Carry On, Turn Me On" })] }]).draft;
  assert.deepEqual(d.rows[4]!.flags, ["year_conflict"]);
});

test("notes are appended", () => {
  assert.deepEqual(applyOps(sampleDraft(), ["note less disco", "note more Jarre"]).draft.notes, ["less disco", "more Jarre"]);
});
