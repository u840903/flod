// flod delete, end to end against the fake TIDAL. See docs/designs/implement-a-command-for-deleting.md, file 17.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { deleteId, draftId, previewId, run, syntheticSongs, testDeps, type FakeAuth } from "./cli-helpers.ts";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
const C = "00000000-0000-4000-8000-000000000003";
const link = (id: string) => `https://tidal.com/browse/playlist/${id}`;
const HOUR = 60 * 60 * 1000;

function setup() {
  const deps = testDeps();
  deps.port
    .addPlaylist(A, "flod-m0-a", ["t1", "t2", "t1", "t3"], { description: "first", accessType: "PUBLIC" })
    .addPlaylist(B, "flod-m0-b", ["t4", "t5"], { accessType: "UNLISTED" })
    .addPlaylist(C, "Keep me", ["t6"], { accessType: "PRIVATE" });
  return deps;
}
type D = ReturnType<typeof setup>;

async function preview(deps: D, ...args: string[]) {
  const r = await run(deps, "delete", "preview", ...args);
  assert.equal(r.code, 0, r.stderr);
  return deleteId(r.stdout);
}

async function apply(deps: D, id: string) {
  const r = await run(deps, "delete", "apply", id);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
}

const deletesDir = (deps: D) => (deps.deletes as unknown as { dir: string }).dir;
const files = (deps: D) => (existsSync(deletesDir(deps)) ? readdirSync(deletesDir(deps)) : []);
const entries = (deps: D, id: string) => deps.port.playlists.get(id)!.entries.map((e) => e.trackId);

// Preview

test("preview of two links lists both, makes one listing call, and changes nothing", async () => {
  const deps = setup();
  deps.port.calls.length = 0;
  const r = await run(deps, "delete", "preview", link(A), B);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.split("\n");
  assert.equal(lines[0], "This will DELETE 2 playlists from TIDAL. TIDAL can't undo this; flod can recreate them as new playlists for 24 hours (flod delete undo).");
  assert.equal(lines[3], `| 1 | flod-m0-a | 4 | ? | ${link(A)} |`);
  assert.equal(lines[4], `| 2 | flod-m0-b | 2 | ? | ${link(B)} |`);
  assert.match(lines.at(-1)!, /^Delete ID: [a-z0-9]{6} — say "delete" to apply\.$/);
  assert.deepEqual(deps.port.calls, ["listMyPlaylists"]);
  assert.equal(deps.port.playlists.size, 3);
  assert.deepEqual(entries(deps, A), ["t1", "t2", "t1", "t3"]);
});

test("preview --all lists every owned playlist; a repeated ID is listed once", async () => {
  const deps = setup();
  let r = await run(deps, "delete", "preview", "--all");
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /DELETE 3 playlists/);
  for (const id of [A, B, C]) assert.ok(r.stdout.includes(link(id)));
  r = await run(deps, "delete", "preview", A, link(A), A);
  assert.match(r.stdout, /DELETE 1 playlist from TIDAL/);
  assert.equal(r.stdout.split("\n").filter((l) => l.startsWith("| 1 ")).length, 1);
  assert.ok(!r.stdout.includes("| 2 "));
});

test("preview of a playlist the user didn't make gives NOT_OWNER and writes no preview", async () => {
  const deps = setup();
  deps.port.notMine(C);
  const r = await run(deps, "delete", "preview", A, C);
  assert.equal(r.code, 1);
  assert.equal(r.stderr, `ERROR NOT_OWNER: not one of your playlists: ${C}. flod deletes only playlists you made. Check the link with flod playlists.`);
  assert.deepEqual(files(deps), []);
});

test("preview with links and --all, with neither, or with no playlists gives INVALID_INPUT", async () => {
  const deps = setup();
  deps.port.calls.length = 0;
  let r = await run(deps, "delete", "preview", A, "--all");
  assert.match(r.stderr, /^ERROR INVALID_INPUT: give playlist links or --all, not both/);
  r = await run(deps, "delete", "preview");
  assert.match(r.stderr, /^ERROR INVALID_INPUT: give playlist links or IDs, or --all/);
  assert.deepEqual(deps.port.calls, []);
  r = await run(deps, "delete", "preview", "not a link");
  assert.match(r.stderr, /^ERROR INVALID_INPUT/);
  const empty = testDeps();
  r = await run(empty, "delete", "preview", "--all");
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^ERROR INVALID_INPUT: you have no playlists to delete/);
  r = await run(deps, "delete", "frobnicate");
  assert.match(r.stderr, /^ERROR INVALID_INPUT: unknown command/);
});

// Apply

test("apply copies then deletes each playlist, keeps repeats, and prints the undo line", async () => {
  const deps = setup();
  const id = await preview(deps, A, B);
  deps.port.calls.length = 0;
  const progress: string[] = [];
  deps.progress = (l) => progress.push(l);
  const out = await apply(deps, id);
  assert.deepEqual(deps.port.calls, ["listMyPlaylists", "getPlaylistEntries", "deletePlaylist", "getPlaylistEntries", "deletePlaylist"]);
  assert.equal(deps.port.playlists.has(A), false);
  assert.equal(deps.port.playlists.has(B), false);
  assert.ok(deps.port.playlists.has(C));
  const r = deps.deletes.loadRecord(id)!;
  assert.deepEqual(r.items.map((x) => [x.status, x.trackIds]), [["deleted", ["t1", "t2", "t1", "t3"]], ["deleted", ["t4", "t5"]]]);
  assert.equal(r.items[0]!.description, "first");
  assert.equal(r.items[0]!.accessType, "PUBLIC");
  const lines = out.split("\n");
  assert.equal(lines[0], "Deleted 2 playlists: flod-m0-a, flod-m0-b");
  assert.match(lines.at(-1)!, new RegExp(`^Undo until \\d{1,2} \\S+ \\d{2}:\\d{2}: flod delete undo ${id}$`));
  assert.deepEqual(progress, ["Deleted 1/2: flod-m0-a", "Deleted 2/2: flod-m0-b"]);
});

test("the copy is on disk, still pending, when TIDAL deletes the playlist", async () => {
  const deps = setup();
  const id = await preview(deps, A);
  const seen: unknown[] = [];
  deps.port.onDelete = (pid) => {
    const item = deps.deletes.loadRecord(id)!.items.find((x) => x.playlistId === pid)!;
    seen.push([item.status, item.trackIds]);
  };
  await apply(deps, id);
  assert.deepEqual(seen, [["pending", ["t1", "t2", "t1", "t3"]]]);
});

test("a playlist changed after the preview is still deleted, with its current tracks copied", async () => {
  const deps = setup();
  const id = await preview(deps, A);
  deps.port.playlists.get(A)!.entries.push({ itemId: "x", trackId: "t9" });
  deps.port.playlists.get(A)!.summary.name = "renamed";
  const out = await apply(deps, id);
  assert.equal(deps.port.playlists.has(A), false);
  const it = deps.deletes.loadRecord(id)!.items[0]!;
  assert.deepEqual(it.trackIds, ["t1", "t2", "t1", "t3", "t9"]);
  assert.equal(it.name, "renamed");
  assert.match(out, /^Deleted 1 playlist: renamed$/m);
});

test("a playlist removed before apply reads it is marked gone", async () => {
  const deps = setup();
  const id = await preview(deps, A, B);
  deps.port.playlists.delete(B);
  const out = await apply(deps, id);
  assert.deepEqual(deps.deletes.loadRecord(id)!.items.map((x) => x.status), ["deleted", "gone"]);
  assert.match(out, /^Deleted 1 playlist: flod-m0-a\nAlready gone: flod-m0-b\nUndo until /);
});

test("a failed delete gives PARTIAL_WRITE; the rerun deletes the rest without deleting the first again", async () => {
  const deps = setup();
  const id = await preview(deps, A, B, C);
  deps.port.failDeleteAfter(1);
  const r = await run(deps, "delete", "apply", id);
  assert.equal(r.code, 1);
  assert.match(r.stderr, new RegExp(`^ERROR PARTIAL_WRITE: 1 of 3 playlists deleted \\(UPSTREAM_UNAVAILABLE: TIDAL answered 503\\).*Run the same apply again: flod delete apply ${id}$`));
  assert.deepEqual(deps.deletes.loadRecord(id)!.items.map((x) => x.status), ["deleted", "pending", "pending"]);
  deps.port.failDeleteAfter(Infinity);
  deps.port.calls.length = 0;
  const out = await apply(deps, id);
  assert.equal(deps.port.calls.filter((c) => c === "deletePlaylist").length, 2);
  assert.equal(deps.port.playlists.size, 0);
  assert.match(out, /^Deleted 3 playlists: flod-m0-a, flod-m0-b, Keep me$/m);
});

test("a crash after TIDAL deleted the playlist: the rerun marks it deleted and undo restores it", async () => {
  const deps = setup();
  const id = await preview(deps, A);
  deps.port.failAfterDelete();
  const r = await run(deps, "delete", "apply", id);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^ERROR UPSTREAM_UNAVAILABLE/);
  assert.equal(deps.port.playlists.has(A), false);
  assert.equal(deps.deletes.loadRecord(id)!.items[0]!.status, "pending");
  await apply(deps, id);
  assert.equal(deps.deletes.loadRecord(id)!.items[0]!.status, "deleted");
  const u = await run(deps, "delete", "undo", id);
  assert.equal(u.code, 0, u.stderr);
  assert.match(u.stdout, /^Restored 1 playlist as new playlists:\nflod-m0-a → https:\/\/tidal\.com\/browse\/playlist\/pl-1 \(4 tracks\)/);
  assert.deepEqual(entries(deps, "pl-1"), ["t1", "t2", "t1", "t3"]);
});

test("applying twice: the second makes no TIDAL calls and prints the same result", async () => {
  const deps = setup();
  const id = await preview(deps, A, B);
  const first = await apply(deps, id);
  deps.port.calls.length = 0;
  const second = await apply(deps, id);
  assert.deepEqual(deps.port.calls, []);
  assert.equal(second, first);
});

test("NOT_OWNER on the first delete is shown as it is, not as PARTIAL_WRITE", async () => {
  const deps = setup();
  const id = await preview(deps, A, B);
  deps.port.notMine(A);
  const r = await run(deps, "delete", "apply", id);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^ERROR NOT_OWNER: TIDAL answered 403/);
  assert.ok(deps.port.playlists.has(A));
  assert.ok(deps.port.playlists.has(B));
});

// IDs and permissions

test("apply with an unknown ID gives NOT_FOUND, even without a login", async () => {
  const deps = setup();
  (deps.auth as FakeAuth).t = undefined;
  for (const bad of ["abcdef", "../x", "ABC"]) {
    const r = await run(deps, "delete", "apply", bad);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /^ERROR NOT_FOUND: no delete preview ".*"\. Run flod delete preview first\.$/);
  }
  const r = await run(deps, "delete", "apply");
  assert.equal(r.stderr, "ERROR INVALID_INPUT: give a delete ID. flod delete apply <deleteId>");
  const u = await run(deps, "delete", "undo");
  assert.equal(u.stderr, "ERROR INVALID_INPUT: give a delete ID. flod delete undo <deleteId>");
});

test("save preview IDs and delete IDs can't be mixed up", async () => {
  const deps = setup();
  const songs = syntheticSongs(deps.port, 3);
  const d = draftId((await run(deps, "draft", "new", "--title", "T", "--interpretation", "i")).stdout);
  deps.input(JSON.stringify(songs));
  assert.equal((await run(deps, "match", d)).code, 0);
  const sp = previewId((await run(deps, "save", "preview", d)).stdout);
  const dp = await preview(deps, A);
  let r = await run(deps, "delete", "apply", sp);
  assert.match(r.stderr, /^ERROR NOT_FOUND: no delete preview/);
  r = await run(deps, "save", "apply", dp);
  assert.match(r.stderr, /^ERROR NOT_FOUND: no preview/);
  assert.ok(deps.port.playlists.has(A));
});

test("a token without playlists.write: exit 1 and no delete", async () => {
  const deps = setup();
  const id = await preview(deps, A);
  const auth = deps.auth as FakeAuth;
  auth.t = { ...auth.t!, scopes: ["user.read", "playlists.read"] };
  deps.port.calls.length = 0;
  const r = await run(deps, "delete", "apply", id);
  assert.equal(r.code, 1);
  assert.ok(!deps.port.calls.includes("deletePlaylist"));
  assert.ok(deps.port.playlists.has(A));
});

// Undo

test("undo recreates each playlist with name, description, order and repeats, keeps PUBLIC, and removes the record", async () => {
  const deps = setup();
  const id = await preview(deps, A, B);
  await apply(deps, id);
  const r = await run(deps, "delete", "undo", id);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.stdout.split("\n"), [
    "Restored 2 playlists as new playlists:",
    "flod-m0-a → https://tidal.com/browse/playlist/pl-1 (4 tracks)",
    "flod-m0-b → https://tidal.com/browse/playlist/pl-2 (2 tracks)",
    "New links: the old links and followers can't come back.",
  ]);
  const a = deps.port.playlists.get("pl-1")!;
  assert.equal(a.summary.name, "flod-m0-a");
  assert.equal(a.summary.description, "first");
  assert.equal(a.summary.accessType, "PUBLIC");
  assert.deepEqual(entries(deps, "pl-1"), ["t1", "t2", "t1", "t3"]);
  assert.equal(deps.port.playlists.get("pl-2")!.summary.accessType, "UNLISTED");
  assert.deepEqual(entries(deps, "pl-2"), ["t4", "t5"]);
  assert.equal(deps.deletes.loadRecord(id), undefined);
  assert.deepEqual(files(deps), []);
});

test("a private playlist comes back unlisted, and says so", async () => {
  const deps = setup();
  const id = await preview(deps, C);
  await apply(deps, id);
  const r = await run(deps, "delete", "undo", id);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^Keep me: was private; restored as unlisted\.$/m);
  assert.equal(deps.port.playlists.get("pl-1")!.summary.accessType, "UNLISTED");
});

test("items TIDAL counted but flod couldn't copy are named after undo", async () => {
  const deps = testDeps();
  deps.port.addPlaylist(A, "With videos", ["t1", "t2"], { numberOfItems: 5 });
  const id = await preview(deps, A);
  await apply(deps, id);
  const r = await run(deps, "delete", "undo", id);
  assert.match(r.stdout, /^With videos: 3 item\(s\) not restored \(videos or tracks TIDAL no longer offers\)\.$/m);
});

test("undo after a partial apply lists the playlists that were not deleted", async () => {
  const deps = setup();
  const id = await preview(deps, A, B, C);
  deps.port.failDeleteAfter(1);
  assert.equal((await run(deps, "delete", "apply", id)).code, 1);
  const r = await run(deps, "delete", "undo", id);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^Restored 1 playlist as new playlists:/);
  assert.match(r.stdout, /^Not deleted, still on TIDAL: flod-m0-b, Keep me$/m);
  assert.ok(deps.port.playlists.has(B) && deps.port.playlists.has(C));
  assert.equal(deps.deletes.loadRecord(id), undefined);
});

test("a failure while filling, then a rerun: no second create, and the tracks are complete", async () => {
  const deps = setup();
  const many = Array.from({ length: 60 }, (_, i) => `m${i % 55}`);
  deps.port.addPlaylist("00000000-0000-4000-8000-000000000009", "Big", many);
  const id = await preview(deps, "00000000-0000-4000-8000-000000000009");
  await apply(deps, id);
  deps.port.failAddAfter(1);
  const r = await run(deps, "delete", "undo", id);
  assert.equal(r.code, 1);
  assert.match(r.stderr, new RegExp(`^ERROR PARTIAL_WRITE: 50 of 60 tracks saved to https://tidal\\.com/browse/playlist/pl-1 .*50 of 60 saved\\. Run the same undo again: flod delete undo ${id}$`));
  deps.port.failAddAfter(Infinity);
  deps.port.calls.length = 0;
  const r2 = await run(deps, "delete", "undo", id);
  assert.equal(r2.code, 0, r2.stderr);
  assert.ok(!deps.port.calls.includes("createPlaylist"));
  assert.deepEqual(entries(deps, "pl-1"), many);
});

test("after 24 hours undo gives NOT_FOUND and the copies are gone", async () => {
  const deps = setup();
  const id = await preview(deps, A);
  await apply(deps, id);
  deps.advance(24 * HOUR + 60_000);
  const r = await run(deps, "delete", "undo", id);
  assert.equal(r.code, 1);
  assert.equal(r.stderr, `ERROR NOT_FOUND: no delete "${id}" to undo. Undo works for 24 hours after a delete. Run flod delete list.`);
  assert.deepEqual(files(deps), []);
});

test("undo twice: the second gives NOT_FOUND", async () => {
  const deps = setup();
  const id = await preview(deps, A);
  await apply(deps, id);
  assert.equal((await run(deps, "delete", "undo", id)).code, 0);
  const r = await run(deps, "delete", "undo", id);
  assert.match(r.stderr, /^ERROR NOT_FOUND: no delete/);
  assert.equal(deps.port.playlists.size, 3);
});

test("a rerun 23 hours after a partial apply moves the deadline; undo works 23 hours after that", async () => {
  const deps = setup();
  const id = await preview(deps, A, B);
  deps.port.failDeleteAfter(1);
  assert.equal((await run(deps, "delete", "apply", id)).code, 1);
  const first = deps.deletes.loadRecord(id)!.expiresAt;
  deps.advance(23 * HOUR);
  deps.port.failDeleteAfter(Infinity);
  await apply(deps, id);
  const later = deps.deletes.loadRecord(id)!.expiresAt;
  assert.ok(Date.parse(later) - Date.parse(first) >= 23 * HOUR);
  deps.advance(23 * HOUR);
  const r = await run(deps, "delete", "undo", id);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^Restored 2 playlists/);
});

// List and purge

test("delete list shows a live record, and Nothing to undo. when there is none", async () => {
  const deps = setup();
  let r = await run(deps, "delete", "list");
  assert.equal(r.stdout, "Nothing to undo.");
  const id = await preview(deps, A, B);
  r = await run(deps, "delete", "list");
  assert.equal(r.stdout, "Nothing to undo.");
  await apply(deps, id);
  deps.port.calls.length = 0;
  (deps.auth as FakeAuth).t = undefined;
  r = await run(deps, "delete", "list");
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^${id} · \\d{1,2} \\S+ \\d{2}:\\d{2} · 2 deleted: flod-m0-a, flod-m0-b · undo until \\d{1,2} \\S+ \\d{2}:\\d{2}$`));
  assert.deepEqual(deps.port.calls, []);
  r = await run(deps, "delete", "list", "extra");
  assert.match(r.stderr, /^ERROR INVALID_INPUT/);
});

test("purge removes a preview never applied after 24 hours, and keeps a fresh one", async () => {
  const deps = setup();
  const old = await preview(deps, A);
  deps.advance(23 * HOUR);
  const fresh = await preview(deps, B);
  deps.advance(1 * HOUR + 60_000);
  assert.equal((await run(deps, "delete", "list")).stdout, "Nothing to undo.");
  assert.deepEqual(files(deps).sort(), [`${fresh}.preview.json`]);
  assert.ok(!existsSync(join(deletesDir(deps), `${old}.preview.json`)));
});
