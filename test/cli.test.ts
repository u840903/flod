import { test } from "node:test";
import assert from "node:assert/strict";
import { DraftStore } from "../src/store/drafts.ts";
import { draftId, FakeAuth, M0_SONGS, previewId, run, syntheticSongs, testDeps } from "./cli-helpers.ts";

const ERROR_LINE = /^ERROR [A-Z_]+: .+\. .+$/;

test("end to end: new → match 45 → edit → show → preview → apply → list, within the output limits", async () => {
  const deps = testDeps();
  const candidates = [...M0_SONGS, ...syntheticSongs(deps.port, 35)];
  const n = await run(deps, "draft", "new", "--title", "70s French Electro", "--interpretation", "French and European electronic music, 1970s.", "--target", "120");
  assert.equal(n.code, 0, n.stderr);
  assert.match(n.stdout, /^Draft [a-z0-9]{6} created: "70s French Electro", target 2:00:00, quality original-first$/);
  const id = draftId(n.stdout);

  deps.input(JSON.stringify(candidates));
  const m = await run(deps, "match", id);
  assert.equal(m.code, 0, m.stderr);
  assert.ok(m.stdout.length <= 32_000, `match printed ${m.stdout.length} characters`);
  assert.match(m.stdout, /\| 1 \| Jean-Michel Jarre – Oxygène \(Part IV\) \(1976\) \| Oxygène, Pt\. 4 · 1976 \|/);
  assert.match(m.stdout, /\| 45 \| /);
  assert.match(m.stdout, /^Total \d:\d\d:\d\d of 2:00:00/m);
  const searches = deps.port.calls.filter((c) => c === "search").length;
  assert.equal(searches, 45);

  const e = await run(deps, "draft", "edit", id, "drop 7 12", "use 15b", "rule year<=1979");
  assert.equal(e.code, 0, e.stderr);
  assert.ok(e.stdout.length <= 8_000, `edit printed ${e.stdout.length} characters`);
  assert.match(e.stdout, /\| 15 \| /);
  assert.ok(!/\| 3 \| /.test(e.stdout), "unchanged rows are not printed");

  const s = await run(deps, "draft", "show", id);
  assert.equal(s.code, 0);
  assert.ok(s.stdout.length <= 16_000, `show printed ${s.stdout.length} characters`);
  assert.match(s.stdout, /\| ~~7~~ \(dropped\) \|/);
  assert.match(s.stdout, /Rules: year<=1979/);

  const p = await run(deps, "save", "preview", id, "--name", "French Electro");
  assert.equal(p.code, 0, p.stderr);
  assert.match(p.stdout, /^This will CREATE a new unlisted playlist 'French Electro' with \d+ tracks, \d:\d\d:\d\d\./);

  deps.port.calls.length = 0;
  const a = await run(deps, "save", "apply", previewId(p.stdout));
  assert.equal(a.code, 0, a.stderr);
  assert.match(a.stdout, /^Saved: https:\/\/tidal\.com\/browse\/playlist\/pl-1 — \d+ tracks/);
  assert.ok(deps.port.calls.length <= 5, `apply made ${deps.port.calls.length} calls`);

  const l = await run(deps, "draft", "list");
  assert.match(l.stdout, new RegExp(`\\| ${id} \\| 70s French Electro \\| 43 \\|`));
});

test("errors print one ERROR line and exit 1", async () => {
  const deps = testDeps();
  const cases: [string[], string][] = [
    [["draft", "show", "nope00"], "NOT_FOUND"],
    [["draft", "new", "--title", "x"], "INVALID_INPUT"],
    [["draft", "new", "--title", "x", "--interpretation", "y", "--target", "10"], "INVALID_INPUT"],
    [["draft", "new", "--title", "x", "--interpretation", "y", "--quality", "best"], "INVALID_INPUT"],
    [["draft", "new", "--bogus"], "INVALID_INPUT"],
    [["frobnicate"], "INVALID_INPUT"],
    [["save", "apply", "zzzzzz"], "NOT_FOUND"],
  ];
  for (const [argv, code] of cases) {
    const r = await run(deps, ...argv);
    assert.equal(r.code, 1, argv.join(" "));
    assert.equal(r.stdout, "");
    assert.match(r.stderr, ERROR_LINE, argv.join(" "));
    assert.ok(r.stderr.startsWith(`ERROR ${code}:`), `${argv.join(" ")} → ${r.stderr}`);
  }
});

test("bad candidate JSON is refused and nothing is saved", async () => {
  const deps = testDeps();
  const id = draftId((await run(deps, "draft", "new", "--title", "x", "--interpretation", "y")).stdout);
  for (const input of ["not json", "[]", '[{"artist":"A"}]', '[{"artist":"A","title":"B","year":1800}]', JSON.stringify([{ artist: "A", title: "x".repeat(201) }])]) {
    deps.input(input);
    const r = await run(deps, "match", id);
    assert.equal(r.code, 1, input);
    assert.match(r.stderr, /^ERROR INVALID_INPUT: /);
  }
  assert.equal(deps.port.calls.length, 0);
});

test("a failed edit saves nothing", async () => {
  const deps = testDeps();
  const songs = syntheticSongs(deps.port, 3);
  const id = draftId((await run(deps, "draft", "new", "--title", "x", "--interpretation", "y")).stdout);
  deps.input(JSON.stringify(songs));
  await run(deps, "match", id);
  const r = await run(deps, "draft", "edit", id, "drop 1", "use 9z");
  assert.match(r.stderr, /^ERROR INVALID_INPUT: "use 9z"/);
  assert.ok(deps.drafts.loadDraft(id).rows.every((x) => x.state === "active"));
});

test("a search that fails partway saves nothing", async () => {
  const deps = testDeps();
  const songs = syntheticSongs(deps.port, 3);
  const id = draftId((await run(deps, "draft", "new", "--title", "x", "--interpretation", "y")).stdout);
  deps.input(JSON.stringify(songs));
  deps.port.rateLimitOnce();
  const r = await run(deps, "match", id);
  assert.match(r.stderr, /^ERROR RATE_LIMITED: /);
  assert.equal(deps.drafts.loadDraft(id).rows.length, 0);
});

test("drafts are found by unique prefix and listed newest first", async () => {
  const deps = testDeps();
  const a = draftId((await run(deps, "draft", "new", "--title", "First", "--interpretation", "y")).stdout);
  const b = draftId((await run(deps, "draft", "new", "--title", "Second", "--interpretation", "y")).stdout);
  assert.match((await run(deps, "draft", "show", a.slice(0, 6))).stdout, /"First"/);
  const list = (await run(deps, "draft", "list")).stdout;
  assert.ok(list.indexOf(b) < list.indexOf(a));
  assert.ok(deps.drafts instanceof DraftStore);
});

test("playlists and load", async () => {
  const deps = testDeps();
  const songs = syntheticSongs(deps.port, 3);
  const id = draftId((await run(deps, "draft", "new", "--title", "Mix", "--interpretation", "y")).stdout);
  deps.input(JSON.stringify(songs));
  await run(deps, "match", id);
  await run(deps, "save", "apply", previewId((await run(deps, "save", "preview", id)).stdout));
  const pl = await run(deps, "playlists");
  assert.match(pl.stdout, /\| Mix \| 3 \| \? \| https:\/\/tidal\.com\/browse\/playlist\/pl-1 \|/);
  const ld = await run(deps, "load", "https://tidal.com/browse/playlist/pl-1".replace("pl-1", "0000000a-pl"));
  assert.match(ld.stderr, /ERROR NOT_FOUND/);
  deps.port.playlists.set("0123456789abcdef", { summary: { id: "0123456789abcdef", name: "Old mix" }, entries: deps.port.playlists.get("pl-1")!.entries });
  const ok = await run(deps, "load", "https://tidal.com/playlist/0123456789abcdef");
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /^Draft [a-z0-9]{6} created from "Old mix" \(3 tracks\)\./);
  const d = deps.drafts.loadDraft(draftId(ok.stdout));
  assert.equal(d.title, "Old mix (v2)");
  assert.equal(d.source?.entries.length, 3);
});

test("--help prints usage", async () => {
  const r = await run(testDeps(), "--help");
  assert.equal(r.code, 0);
  assert.match(r.stdout, /flod save apply <previewId>/);
});

test("setup: logs in with the shared app, switches apps, and explains the own-app steps", async () => {
  const d = testDeps();
  const auth = d.auth as FakeAuth;
  let r = await run(d, "setup");
  assert.match(r.stdout, /Already set up \(the shared flod app\)/);

  auth.t = undefined;
  r = await run(d, "setup");
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Using the shared flod app/);

  r = await run(d, "setup", "--own-app");
  assert.match(r.stdout, /developer\.tidal\.com[\s\S]*127\.0\.0\.1:8765\/callback[\s\S]*playlists\.write/);

  r = await run(d, "setup", "--client-id", "abc");
  assert.match(r.stderr, /^ERROR INVALID_INPUT/);
  r = await run(d, "setup", "--client-id", "OwnApp123456");
  assert.match(r.stdout, /Using your own TIDAL app/);
  assert.equal(auth.app, "OwnApp123456");

  r = await run(d, "setup", "--shared");
  assert.match(r.stdout, /Using the shared flod app/);

  auth.t = undefined;
  auth.loginWorks = false;
  r = await run(d, "setup");
  assert.match(r.stderr, /flod setup --own-app/);
});
