import { test } from "node:test";
import assert from "node:assert/strict";
import { draftId, previewId, run, syntheticSongs, testDeps } from "./cli-helpers.ts";

async function setup(n = 60) {
  const deps = testDeps();
  const songs = syntheticSongs(deps.port, n);
  const id = draftId((await run(deps, "draft", "new", "--title", "Test mix", "--interpretation", "test")).stdout);
  deps.input(JSON.stringify(songs));
  const m = await run(deps, "match", id);
  assert.equal(m.code, 0, m.stderr);
  return { deps, id };
}

async function preview(deps: Awaited<ReturnType<typeof setup>>["deps"], id: string) {
  const r = await run(deps, "save", "preview", id);
  assert.equal(r.code, 0, r.stderr);
  return previewId(r.stdout);
}

const entries = (deps: Awaited<ReturnType<typeof setup>>["deps"], pl = "pl-1") => deps.port.playlists.get(pl)!.entries.map((e) => e.trackId);

test("a create saves tracks in order, 50 per call, and reads them back", async () => {
  const { deps, id } = await setup(60);
  const pid = await preview(deps, id);
  deps.port.calls.length = 0;
  const r = await run(deps, "save", "apply", pid);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^Saved: https:\/\/tidal\.com\/browse\/playlist\/pl-1 — 60 tracks, 2:40:00$/);
  assert.deepEqual(entries(deps), Array.from({ length: 60 }, (_, i) => `s${i + 1}`));
  assert.deepEqual(deps.port.calls, ["createPlaylist", "getPlaylistEntries", "addTracks", "addTracks", "getPlaylistEntries"]);
});

test("applying the same preview twice creates no second playlist", async () => {
  const { deps, id } = await setup(5);
  const pid = await preview(deps, id);
  assert.equal((await run(deps, "save", "apply", pid)).code, 0);
  const again = await run(deps, "save", "apply", pid);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(deps.port.playlists.size, 1);
  assert.equal(entries(deps).length, 5);
});

test("a failed add gives PARTIAL_WRITE; the next apply adds only the rest", async () => {
  const { deps, id } = await setup(60);
  const pid = await preview(deps, id);
  deps.port.failAddAfter(1);
  const r = await run(deps, "save", "apply", pid);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^ERROR PARTIAL_WRITE: 50 of 60 tracks saved .*Run the same apply again: flod save apply [a-z0-9]{6}$/);
  assert.equal(entries(deps).length, 50);
  deps.port.failAddAfter(Infinity);
  const r2 = await run(deps, "save", "apply", pid);
  assert.equal(r2.code, 0, r2.stderr);
  assert.equal(entries(deps).length, 60);
  assert.equal(deps.port.playlists.size, 1);
});

test("a playlist changed in the app gives PLAYLIST_CHANGED and nothing is written", async () => {
  const { deps, id } = await setup(5);
  const pid = await preview(deps, id);
  await run(deps, "save", "apply", pid);
  const before = entries(deps);
  deps.port.changePlaylistBeforeRead();
  const r = await run(deps, "save", "apply", pid);
  assert.match(r.stderr, /^ERROR PLAYLIST_CHANGED: .*Nothing was written/);
  assert.deepEqual(entries(deps), ["changed-in-app", ...before]);
});

test("a read-back that differs gives VERIFY_FAILED with the position", async () => {
  const { deps, id } = await setup(5);
  const pid = await preview(deps, id);
  const real = deps.port.getPlaylistEntries.bind(deps.port);
  let reads = 0;
  deps.port.getPlaylistEntries = async (x: string) => {
    if (++reads === 2) deps.port.swapNextRead();
    return real(x);
  };
  const r = await run(deps, "save", "apply", pid);
  assert.match(r.stderr, /^ERROR VERIFY_FAILED: TIDAL shows a different list from position 1\. Saved, but .* Check https:\/\/tidal\.com\/browse\/playlist\/pl-1\.$/);
});

test("editing after a preview gives PREVIEW_STALE", async () => {
  const { deps, id } = await setup(5);
  const pid = await preview(deps, id);
  await run(deps, "draft", "edit", id, "drop 2");
  const r = await run(deps, "save", "apply", pid);
  assert.match(r.stderr, /^ERROR PREVIEW_STALE: .*Run flod save preview again\.$/);
  assert.equal(deps.port.playlists.size, 0);
});

test("a second preview after an edit creates a new playlist and leaves the first unchanged", async () => {
  const { deps, id } = await setup(5);
  assert.equal((await run(deps, "save", "apply", await preview(deps, id))).code, 0);
  const first = entries(deps);
  await run(deps, "draft", "edit", id, "drop 2");
  const p2 = await run(deps, "save", "preview", id);
  assert.match(p2.stdout, /An earlier save of this draft exists: https:\/\/tidal\.com\/browse\/playlist\/pl-1\. This creates another playlist\./);
  assert.equal((await run(deps, "save", "apply", previewId(p2.stdout))).code, 0);
  assert.deepEqual(entries(deps, "pl-1"), first);
  assert.deepEqual(entries(deps, "pl-2"), first.filter((t) => t !== "s2"));
});

test("duplicate and not_found rows are left out of the plan", async () => {
  const { deps, id } = await setup(3);
  deps.input(JSON.stringify([{ artist: "Synth Artist C2", title: "Song number 2" }, { artist: "Nobody", title: "Nothing" }]));
  await run(deps, "match", id);
  const r = await run(deps, "save", "preview", id);
  assert.match(r.stdout, /Left out: 4 \(duplicate of 2\), 5 \(not found\)/);
  assert.match(r.stdout, /with 3 tracks/);
});

test("apply refuses a token without playlists.write", async () => {
  const { deps, id } = await setup(2);
  const pid = await preview(deps, id);
  (deps.auth as unknown as { t: { scopes: string[] } }).t.scopes = ["user.read"];
  assert.equal((await run(deps, "save", "apply", pid)).code, 1);
  assert.equal(deps.port.playlists.size, 0);
});
