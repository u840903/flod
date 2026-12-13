import { test } from "node:test";
import assert from "node:assert/strict";
import { addDay, isExpired, newRecord, restoreAccessType, selectPlaylists } from "../../src/core/delete-plan.ts";
import type { DeletePreview } from "../../src/core/types.ts";
import { FlodError } from "../../src/errors.ts";
import type { PlaylistSummary } from "../../src/tidal/types.ts";

const owned: PlaylistSummary[] = [
  { id: "a1", name: "Alpha", numberOfItems: 10, durationSeconds: 2533, link: "https://tidal.com/browse/playlist/a1" },
  { id: "b2", name: "Beta" },
  { id: "c3", name: "Gamma", numberOfItems: 0 },
];

const code = (c: string, re?: RegExp) => (e: unknown) => e instanceof FlodError && e.code === c && (!re || re.test(e.message));

test("selectPlaylists keeps the given order, removes repeats and fills in missing links", () => {
  const got = selectPlaylists(owned, ["c3", "a1", "c3"], false);
  assert.deepEqual(got.map((p) => p.id), ["c3", "a1"]);
  assert.deepEqual(got[1], { id: "a1", name: "Alpha", numberOfItems: 10, durationSeconds: 2533, link: "https://tidal.com/browse/playlist/a1" });
  assert.deepEqual(selectPlaylists(owned, ["b2"], false), [{ id: "b2", name: "Beta", link: "https://tidal.com/browse/playlist/b2" }]);
});

test("selectPlaylists refuses playlists the user didn't make", () => {
  assert.throws(() => selectPlaylists(owned, ["a1", "zz", "yy"], false), (e: unknown) =>
    e instanceof FlodError && e.code === "NOT_OWNER" && e.message === "not one of your playlists: zz, yy" && /flod deletes only playlists you made/.test(e.fix));
});

test("selectPlaylists with --all takes every owned playlist in listing order", () => {
  assert.deepEqual(selectPlaylists(owned, [], true).map((p) => p.id), ["a1", "b2", "c3"]);
});

test("selectPlaylists: links and --all together, neither, or nothing owned is INVALID_INPUT", () => {
  assert.throws(() => selectPlaylists(owned, ["a1"], true), code("INVALID_INPUT"));
  assert.throws(() => selectPlaylists(owned, [], false), code("INVALID_INPUT"));
  assert.throws(() => selectPlaylists([], [], true), code("INVALID_INPUT", /no playlists to delete/));
});

test("newRecord makes every item pending and expires a day later", () => {
  const p: DeletePreview = { schemaVersion: 1, kind: "delete-preview", id: "abc123", createdAt: "2026-12-13T20:00:00.000Z",
    playlists: [{ id: "a1", name: "Alpha", link: "x" }, { id: "b2", name: "Beta", link: "y" }] };
  const now = new Date("2026-12-13T21:40:00.000Z");
  const r = newRecord(p, now);
  assert.deepEqual(r, {
    schemaVersion: 1, kind: "delete-record", id: "abc123", startedAt: "2026-12-13T21:40:00.000Z", expiresAt: "2026-12-14T21:40:00.000Z",
    items: [{ playlistId: "a1", name: "Alpha", description: "", status: "pending" }, { playlistId: "b2", name: "Beta", description: "", status: "pending" }],
    steps: [],
  });
});

test("addDay and isExpired around the boundary", () => {
  assert.equal(addDay(new Date("2026-12-31T23:30:00.000Z")), "2027-01-01T23:30:00.000Z");
  const r = { expiresAt: "2026-12-14T21:40:00.000Z" } as Parameters<typeof isExpired>[0];
  assert.equal(isExpired(r, new Date("2026-12-14T21:39:59.999Z")), false);
  assert.equal(isExpired(r, new Date("2026-12-14T21:40:00.000Z")), false);
  assert.equal(isExpired(r, new Date("2026-12-14T21:40:00.001Z")), true);
});

test("restoreAccessType keeps PUBLIC and makes everything else UNLISTED", () => {
  assert.equal(restoreAccessType("PUBLIC"), "PUBLIC");
  assert.equal(restoreAccessType("UNLISTED"), "UNLISTED");
  assert.equal(restoreAccessType("PRIVATE"), "UNLISTED");
  assert.equal(restoreAccessType(undefined), "UNLISTED");
});
