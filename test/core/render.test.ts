import { test } from "node:test";
import assert from "node:assert/strict";
import { addRows, applyOps } from "../../src/core/draft.ts";
import { formatDelta } from "../../src/core/format.ts";
import { formatDuration, localTime, playlistLink, renderDeleteList, renderDeletePreview, renderDeleteResult, renderFooter, renderPreview, renderTable, renderUndoResult, TABLE_HEADER } from "../../src/core/render.ts";
import type { DeleteItem, DeleteRecord } from "../../src/core/types.ts";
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

test("localTime gives D Mon HH:MM", () => {
  assert.equal(localTime("2026-12-14T21:40:00.000Z", "UTC"), "14 Dec 21:40");
  assert.equal(localTime("2026-01-05T07:03:00.000Z", "UTC"), "5 Jan 07:03");
  assert.equal(localTime("2026-12-14T21:40:00.000Z", "Europe/Stockholm"), "14 Dec 22:40");
  assert.match(localTime("2026-12-14T21:40:00.000Z"), /^\d{1,2} \S+ \d{2}:\d{2}$/);
  assert.equal(playlistLink("abc"), "https://tidal.com/browse/playlist/abc");
});

test("delete preview: heading, rows with ? for missing numbers, escaped names, and the ID line", () => {
  const out = renderDeletePreview({ schemaVersion: 1, kind: "delete-preview", id: "k3x9qa", createdAt: "2026-12-13T21:00:00.000Z", playlists: [
    { id: "a1", name: "flod-m0-20261209-0055-7", numberOfItems: 10, durationSeconds: 2533, link: "https://tidal.com/browse/playlist/a1" },
    { id: "b2", name: "Rock | Roll", link: "https://tidal.com/browse/playlist/b2" },
  ] }).split("\n");
  assert.equal(out[0], "This will DELETE 2 playlists from TIDAL. TIDAL can't undo this; flod can recreate them as new playlists for 24 hours (flod delete undo).");
  assert.equal(out[1], "| # | Name | Tracks | Length | Link |");
  assert.equal(out[3], "| 1 | flod-m0-20261209-0055-7 | 10 | 0:42:13 | https://tidal.com/browse/playlist/a1 |");
  assert.equal(out[4], "| 2 | Rock \\| Roll | ? | ? | https://tidal.com/browse/playlist/b2 |");
  assert.equal(out.at(-1), 'Delete ID: k3x9qa — say "delete" to apply.');
  const one = renderDeletePreview({ schemaVersion: 1, kind: "delete-preview", id: "k3x9qa", createdAt: "x", playlists: [{ id: "a1", name: "A", link: "l" }] });
  assert.match(one, /^This will DELETE 1 playlist from TIDAL\. TIDAL can't undo this; flod can recreate it as a new playlist for 24 hours/);
});

const item = (name: string, status: DeleteItem["status"], extra: Partial<DeleteItem> = {}): DeleteItem =>
  ({ playlistId: `id-${name}`, name, description: "", status, trackIds: ["1", "2", "2"], ...extra });
const rec = (items: DeleteItem[]): DeleteRecord => ({ schemaVersion: 1, kind: "delete-record", id: "k3x9qa",
  startedAt: "2026-12-13T21:30:00.000Z", expiresAt: "2026-12-14T21:40:00.000Z", items, steps: [] });

test("delete result: deleted names, already gone, and the undo line", () => {
  const out = renderDeleteResult(rec([item("A|1", "deleted"), item("B", "gone"), item("C", "deleted")]), "UTC").split("\n");
  assert.equal(out[0], "Deleted 2 playlists: A\\|1, C");
  assert.equal(out[1], "Already gone: B");
  assert.equal(out.at(-1), "Undo until 14 Dec 21:40: flod delete undo k3x9qa");
  assert.equal(renderDeleteResult(rec([item("A", "deleted")]), "UTC"), "Deleted 1 playlist: A\nUndo until 14 Dec 21:40: flod delete undo k3x9qa");
  assert.equal(renderDeleteResult(rec([item("B", "gone")]), "UTC"), "Deleted 0 playlists.\nAlready gone: B");
});

test("undo result: new links, the warning, and only the notes that apply", () => {
  const out = renderUndoResult(rec([
    item("A|1", "restored", { restoredId: "n1", accessType: "PUBLIC" }),
    item("Priv", "restored", { restoredId: "n2", accessType: "PRIVATE", numberOfItems: 5 }),
    item("Left", "pending"),
    item("Gone", "gone"),
  ])).split("\n");
  assert.deepEqual(out, [
    "Restored 2 playlists as new playlists:",
    "A\\|1 → https://tidal.com/browse/playlist/n1 (3 tracks)",
    "Priv → https://tidal.com/browse/playlist/n2 (3 tracks)",
    "New links: the old links and followers can't come back.",
    "Priv: was private; restored as unlisted.",
    "Priv: 2 item(s) not restored (videos or tracks TIDAL no longer offers).",
    "Not deleted, still on TIDAL: Left",
    "Already gone before the delete: Gone",
  ]);
  assert.equal(renderUndoResult(rec([item("A", "restored", { restoredId: "n1", trackIds: ["1"] })])),
    "Restored 1 playlist as new playlists:\nA → https://tidal.com/browse/playlist/n1 (1 track)\nNew links: the old links and followers can't come back.");
  assert.equal(renderUndoResult(rec([item("L", "pending")])), "Nothing was deleted, so nothing was restored.\nNot deleted, still on TIDAL: L");
});

test("delete list: one line per record, or Nothing to undo.", () => {
  assert.equal(renderDeleteList([]), "Nothing to undo.");
  assert.equal(renderDeleteList([rec([item("A|1", "deleted"), item("B", "pending"), item("C", "deleted")])], "UTC"),
    "k3x9qa · 13 Dec 21:30 · 2 deleted: A\\|1, C · undo until 14 Dec 21:40");
});
