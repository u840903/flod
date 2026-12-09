import { test } from "node:test";
import assert from "node:assert/strict";
import { Cleaner } from "../../src/tidal/clean.ts";

test("user records keep only a placeholder id and country", () => {
  const out = JSON.stringify(new Cleaner().json({
    data: { id: "123456", type: "users", attributes: { email: "a@b.se", firstName: "Jan", lastName: "G", nostrPublicKey: "npub1", country: "SE", username: "jg" } },
  }));
  assert.deepEqual(JSON.parse(out), { data: { type: "users", id: "USER", attributes: { country: "XX" } } });
});

test("playlist ids and names are replaced, except flod-m0 names", () => {
  const c = new Cleaner();
  const out = c.json({
    data: [
      { id: "uuid-1", type: "playlists", attributes: { name: "My secret mix", numberOfItems: 3, description: "private" } },
      { id: "uuid-2", type: "playlists", attributes: { name: "flod-m0-20261209-0100-7", numberOfItems: 5 } },
    ],
  }) as { data: { id: string; attributes: Record<string, unknown> }[] };
  assert.equal(out.data[0]!.id, "PLAYLIST-1");
  assert.equal(out.data[0]!.attributes.name, "playlist-PLAYLIST-1");
  assert.equal(out.data[0]!.attributes.description, undefined);
  assert.equal(out.data[1]!.attributes.name, "flod-m0-20261209-0100-7");
});

test("tracks keep listed attributes and album/artist linkage; unknown types are dropped", () => {
  const out = new Cleaner().json({
    data: [{ id: "1", type: "tracks", attributes: { title: "Magic Fly", isrc: "X", duration: "PT4M3S", secretField: 1 },
      relationships: { albums: { data: [{ id: "9", type: "albums" }] }, owners: { data: [{ id: "123456", type: "users" }] } } }],
    included: [{ id: "9", type: "albums", attributes: { title: "Magic Fly", releaseDate: "1977-01-01" } }, { id: "x", type: "userCollections", attributes: { a: 1 } }],
  }) as { data: { attributes: Record<string, unknown>; relationships: Record<string, unknown> }[]; included: unknown[] };
  assert.deepEqual(Object.keys(out.data[0]!.attributes).sort(), ["duration", "isrc", "title"]);
  assert.deepEqual(Object.keys(out.data[0]!.relationships), ["albums"]);
  assert.equal(out.included.length, 1);
});

test("error bodies keep only status and code", () => {
  assert.deepEqual(new Cleaner().json({ errors: [{ status: "403", code: "FORBIDDEN", detail: "user 123456 (a@b.se) may not", id: "occ" }] }),
    { errors: [{ status: "403", code: "FORBIDDEN" }] });
});

test("headers keep only rate-limit information", () => {
  const h = new Headers({ "retry-after": "2", "x-ratelimit-remaining": "0", "set-cookie": "s=1", "x-user": "123" });
  assert.deepEqual(new Cleaner().headers(h), { "retry-after": "2", "x-ratelimit-remaining": "0" });
});
