import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeletePreview, DeleteRecord } from "../../src/core/types.ts";
import { FlodError } from "../../src/errors.ts";
import { DeleteStore } from "../../src/store/deletes.ts";

function store() {
  const dir = join(mkdtempSync(join(tmpdir(), "flod-deletes-")), "deletes");
  return { dir, s: new DeleteStore(dir) };
}

const preview = (createdAt = "2026-12-13T10:00:00.000Z"): Omit<DeletePreview, "id"> => ({
  schemaVersion: 1, kind: "delete-preview", createdAt, playlists: [{ id: "a1", name: "Alpha", link: "https://tidal.com/browse/playlist/a1" }],
});

const record = (id: string, startedAt: string, expiresAt: string): DeleteRecord => ({
  schemaVersion: 1, kind: "delete-record", id, startedAt, expiresAt,
  items: [{ playlistId: "a1", name: "Alpha", description: "", trackIds: ["1", "1", "2"], status: "deleted" }], steps: [],
});

const notFound = (e: unknown) => e instanceof FlodError && e.code === "NOT_FOUND" && /no delete preview/.test(e.message) && e.fix === "Run flod delete preview first.";

test("a preview and a record save and load", () => {
  const { s } = store();
  const p = s.savePreview(preview());
  assert.match(p.id, /^[a-z0-9]{6}$/);
  assert.deepEqual(s.loadPreview(p.id), p);
  assert.deepEqual(s.loadPreview(` ${p.id.toUpperCase()} `), p);
  assert.equal(s.loadRecord(p.id), undefined);
  const r = record(p.id, "2026-12-13T11:00:00.000Z", "2026-12-14T11:00:00.000Z");
  s.saveRecord(r);
  assert.deepEqual(s.loadRecord(p.id), r);
});

test("bad and unknown IDs: loadPreview gives NOT_FOUND, loadRecord gives undefined", () => {
  const { s } = store();
  for (const id of ["../x", "ABC", "abc", "abcdef", "../../etc/passwd", "abc12/"]) {
    assert.throws(() => s.loadPreview(id), notFound, id);
    assert.equal(s.loadRecord(id), undefined, id);
  }
  assert.throws(() => s.saveRecord(record("../x", "a", "b")), (e: unknown) => e instanceof FlodError && e.code === "INTERNAL");
  s.removeRecord("../x");
});

test("listRecords returns newest first, [] for a missing folder, and skips a corrupt file", () => {
  const { dir, s } = store();
  assert.deepEqual(s.listRecords(), []);
  s.saveRecord(record("aaaaaa", "2026-12-13T09:00:00.000Z", "2026-12-14T09:00:00.000Z"));
  s.saveRecord(record("bbbbbb", "2026-12-13T12:00:00.000Z", "2026-12-14T12:00:00.000Z"));
  s.saveRecord(record("cccccc", "2026-12-13T10:00:00.000Z", "2026-12-14T10:00:00.000Z"));
  writeFileSync(join(dir, "dddddd.record.json"), "{ not json");
  writeFileSync(join(dir, "eeeeee.record.json"), JSON.stringify({ schemaVersion: 9 }));
  assert.deepEqual(s.listRecords().map((r) => r.id), ["bbbbbb", "cccccc", "aaaaaa"]);
});

test("removeRecord removes the record and its preview", () => {
  const { dir, s } = store();
  const p = s.savePreview(preview());
  s.saveRecord(record(p.id, "2026-12-13T11:00:00.000Z", "2026-12-14T11:00:00.000Z"));
  s.removeRecord(p.id);
  assert.deepEqual(readdirSync(dir), []);
  s.removeRecord(p.id);
});

test("purge removes expired records and old unapplied previews, keeps fresh ones, and survives corrupt files", () => {
  const { dir, s } = store();
  const now = new Date("2026-12-15T12:00:00.000Z");
  // Expired record with its preview.
  const expired = s.savePreview(preview("2026-12-13T10:00:00.000Z"));
  s.saveRecord(record(expired.id, "2026-12-13T10:00:00.000Z", "2026-12-14T11:59:59.000Z"));
  // Fresh record with an old preview: both kept.
  const live = s.savePreview(preview("2026-12-13T10:00:00.000Z"));
  s.saveRecord(record(live.id, "2026-12-15T10:00:00.000Z", "2026-12-16T10:00:00.000Z"));
  // Unapplied and old; unapplied and fresh.
  const old = s.savePreview(preview("2026-12-14T11:59:00.000Z"));
  const fresh = s.savePreview(preview("2026-12-14T12:01:00.000Z"));
  // Corrupt files are skipped.
  writeFileSync(join(dir, "zzzzzz.record.json"), "{ not json");
  writeFileSync(join(dir, "yyyyyy.preview.json"), "{ not json");

  s.purge(now);
  assert.equal(s.loadRecord(expired.id), undefined);
  assert.throws(() => s.loadPreview(expired.id), notFound);
  assert.ok(s.loadRecord(live.id));
  assert.ok(s.loadPreview(live.id));
  assert.throws(() => s.loadPreview(old.id), notFound);
  assert.ok(s.loadPreview(fresh.id));
  assert.ok(existsSync(join(dir, "zzzzzz.record.json")));
  assert.ok(existsSync(join(dir, "yyyyyy.preview.json")));
});

test("purge does nothing when the folder is missing, and never throws", () => {
  const { dir, s } = store();
  s.purge(new Date());
  assert.equal(existsSync(dir), false);
  // A directory where a record file should be: removing it fails, and purge still returns.
  mkdirSync(join(dir, "qqqqqq.record.json"), { recursive: true });
  mkdirSync(join(dir, "pppppp.preview.json"), { recursive: true });
  s.purge(new Date());
});

test("files have mode 0600", () => {
  const { dir, s } = store();
  const p = s.savePreview(preview());
  s.saveRecord(record(p.id, "2026-12-13T11:00:00.000Z", "2026-12-14T11:00:00.000Z"));
  for (const f of readdirSync(dir)) assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600, f);
});
