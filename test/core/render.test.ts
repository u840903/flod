import { test } from "node:test";
import assert from "node:assert/strict";
import { addRows, applyOps } from "../../src/core/draft.ts";
import { formatDelta } from "../../src/core/format.ts";
import { formatDuration, renderFooter, renderPreview, renderTable, TABLE_HEADER } from "../../src/core/render.ts";
import { buildPlan } from "../../src/core/save-plan.ts";
import { totals } from "../../src/core/totals.ts";
import { sampleDraft } from "./drafts-fixture.ts";
import { v } from "./factory.ts";

test("durations", () => {
  assert.equal(formatDuration(243, "m:ss"), "4:03");
  assert.equal(formatDuration(7120, "h:mm:ss"), "1:58:40");
  assert.equal(formatDelta(-80), "−1:20");
  assert.equal(formatDelta(725), "+12:05");
  assert.equal(formatDelta(3720), "+1:02:00");
});

test("table rows match the documented format", () => {
  const out = renderTable(sampleDraft());
  const lines = out.split("\n");
  assert.equal(lines.slice(0, 2).join("\n"), TABLE_HEADER);
  assert.equal(lines[2], "| 1 | Space – Magic Fly (1977) | Magic Fly · 1977 | 4:03 | lossless | matched | original album 1977 | https://tidal.com/browse/track/mf |");
  assert.equal(lines[4], "| 3 | Didier Marouani – X (1978) | – | – | – | not_found |  |  |");
  assert.match(lines[5]!, /^\| 4 \| Jean-Michel Jarre – Oxygène \(Part IV\) \(1976\) \| Oxygène, Pt. 4 · 1976 \| 4:08 \| lossless \| matched \|/);
  assert.match(lines[6]!, /^\| 4a \| ↳ alt \| Oxygène, Pt. 4 \(2016 Remaster\) · 1976 \| 4:03 \| atmos \|  \| remaster/, "Atmos alternative shown");
  assert.equal(lines.length, 7, "row 1's compilation alternative is not shown");
});

test("dropped rows are shown only on request; selected rows only", () => {
  const d = applyOps(sampleDraft(), ["drop 2"]).draft;
  assert.ok(!renderTable(d).includes("~~2~~"));
  assert.match(renderTable(d, { showDropped: true }), /\| ~~2~~ \(dropped\) \| Cerrone – Supernature \(1977\) \|/);
  const only = renderTable(d, { rows: [1] }).split("\n");
  assert.equal(only.length, 3);
});

test("pipes and line breaks in TIDAL text can't break the table", () => {
  const d = addRows(sampleDraft(), [
    { claim: { artist: "Space\n| x |", title: "Magic|Fly" }, versions: [] },
    { claim: { artist: "Space", title: "Magic|Fly" }, versions: [v({ title: "Magic|Fly" })] },
  ]).draft;
  const lines = renderTable(d, { rows: [5, 6] }).split("\n");
  assert.equal(lines.length, 4);
  assert.ok(lines[2]!.includes("| Space \\| x \\| – Magic\\|Fly |"), lines[2]);
  assert.ok(lines[3]!.includes("| Magic\\|Fly · 1977 |"), lines[3]);
});

test("footer matches the documented format", () => {
  const d = applyOps(sampleDraft(), ["rule year>=1977", "note less disco"]).draft;
  const out = renderFooter(d, totals(d));
  assert.equal(out, [
    "Total 0:18:32 of 2:00:00 (−1:41:28, outside ±5:00) · 4 active · 0 ambiguous · 1 not found",
    "Rules: year>=1977 · Quality: original-first · Notes: less disco",
    "Check these: 4 (rule_broken: 1976 vs year>=1977)",
    "Not found: 3 Didier Marouani – X",
  ].join("\n"));
  const plain = sampleDraft();
  assert.match(renderFooter(plain, totals(plain)).split("\n")[1]!, /^Rules: none · Quality: original-first$/);
});

test("preview matches the documented format", () => {
  const d = sampleDraft();
  const p = { ...buildPlan(d, "x"), id: "p7k2qx" };
  assert.equal(renderPreview(p), [
    "This will CREATE a new unlisted playlist '70s French Electro' with 3 tracks, 0:18:32.",
    " 1. Space – Magic Fly (4:03)",
    " 2. Cerrone – Supernature (10:21)",
    " 3. Jean-Michel Jarre – Oxygène, Pt. 4 (4:08)",
    "Left out: 3 (not found)",
    'Preview ID: p7k2qx — say "save" to apply.',
  ].join("\n"));
  assert.match(renderPreview(p, "https://tidal.com/browse/playlist/x"), /An earlier save of this draft exists: https:\/\/tidal.com\/browse\/playlist\/x\. This creates another playlist\./);
});
