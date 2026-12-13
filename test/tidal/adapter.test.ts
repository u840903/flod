import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { durationSeconds, entriesFromDocument, nextCursor, playlistFromResource, tracksFromDocument, TidalAdapter } from "../../src/tidal/adapter.ts";
import { makeClient } from "../../src/tidal/client.ts";
import { FlodError } from "../../src/errors.ts";
import { SEARCH_FIXTURES, loadSearchFixtures } from "../fake-tidal.ts";
import { jsonResponse } from "../helpers.ts";

const M0 = join(import.meta.dirname, "..", "fixtures", "m0");

test("every recorded details document converts, and fields look right", () => {
  let n = 0;
  for (const f of loadSearchFixtures()) {
    for (const d of f.details) {
      for (const t of tracksFromDocument(d as never)) {
        n++;
        assert.ok(t.id && t.isrc && t.title, "required fields");
        assert.ok(t.durationSeconds > 0);
        assert.ok(t.album.id && t.album.title);
        assert.ok(t.artists.length > 0, `artists for ${t.id}`);
        assert.ok(t.album.artistNames.length > 0, `album artists for ${t.id}`);
        assert.match(t.link ?? "", /^https:\/\/tidal\.com\//);
      }
    }
  }
  assert.ok(n >= 150, `converted ${n} tracks`);
});

test("compilations show Various Artists as album artist", () => {
  const names = loadSearchFixtures().flatMap((f) => f.details.flatMap((d) => tracksFromDocument(d as never))).flatMap((t) => t.album.artistNames);
  assert.ok(names.includes("Various Artists"));
});

test("copyright text and Atmos tags come through", () => {
  const all = loadSearchFixtures().flatMap((f) => f.details.flatMap((d) => tracksFromDocument(d as never)));
  assert.ok(all.some((t) => /℗|\(P\)/.test(t.copyright ?? "")));
  assert.ok(all.some((t) => t.mediaTags.includes("DOLBY_ATMOS")));
});

test("durations parse", () => {
  assert.equal(durationSeconds("PT4M3S"), 243);
  assert.equal(durationSeconds("PT1H2M3S"), 3723);
  assert.equal(durationSeconds("PT27M31S"), 1651);
  assert.throws(() => durationSeconds("4:03"), (e: unknown) => e instanceof FlodError && e.code === "API_SHAPE_CHANGED");
});

test("a missing required field raises API_SHAPE_CHANGED; a missing optional one does not", () => {
  const doc = {
    data: [{ id: "1", type: "tracks", attributes: { title: "T", isrc: "I", duration: "PT1M" }, relationships: { albums: { data: [{ id: "a", type: "albums" }] }, artists: { data: [] } } }],
    included: [{ id: "a", type: "albums", attributes: { title: "A" } }],
  };
  const [t] = tracksFromDocument(doc);
  assert.equal(t!.version, undefined);
  assert.equal(t!.ai, undefined);
  const broken = structuredClone(doc);
  delete (broken.data[0]!.attributes as Record<string, unknown>).isrc;
  assert.throws(() => tracksFromDocument(broken), (e: unknown) => e instanceof FlodError && e.code === "API_SHAPE_CHANGED" && /isrc/.test(e.message));
});

test("tracks without an album are left out", () => {
  assert.equal(tracksFromDocument({ data: [{ id: "1", type: "tracks", attributes: { title: "T", isrc: "I", duration: "PT1M" } }] }).length, 0);
});

test("M0 playlist and item fixtures convert", () => {
  const pl = JSON.parse(readFileSync(join(M0, "10-playlists.json"), "utf8")).body;
  const ps = pl.data.map((r: never) => playlistFromResource(r));
  assert.ok(ps.length > 0 && ps.every((p: { name: string }) => p.name));
  const items = JSON.parse(readFileSync(join(M0, "08-items.json"), "utf8")).body;
  const entries = entriesFromDocument(items);
  assert.equal(entries.length, 5);
  assert.ok(entries.every((e) => e.itemId && e.trackId));
});

test("nextCursor reads page[cursor] from links.next", () => {
  assert.equal(nextCursor({ links: { next: "/playlists?page%5Bcursor%5D=abc&countryCode=SE" } }), "abc");
  assert.equal(nextCursor({}), undefined);
});

function adapterWith(handler: (url: URL, req: Request) => Response | Promise<Response>) {
  const seen: URL[] = [];
  const client = makeClient({ tokens: { getAccessToken: async () => "t" }, minIntervalMs: 0, sleep: async () => {},
    fetchImpl: async (r) => { const u = new URL(r.url); seen.push(u); return handler(u, r); } });
  return { adapter: new TidalAdapter(client, () => "SE"), seen };
}

test("getTracks asks in groups of 20 and keeps the requested order", async () => {
  const f = loadSearchFixtures()[0]!;
  const all = f.details.flatMap((d) => tracksFromDocument(d as never));
  const ids = all.map((t) => t.id);
  const docs = f.details as { data: { id: string }[] }[];
  const { adapter, seen } = adapterWith((u) => {
    const want = u.searchParams.get("filter[id]")!.split(",");
    const doc = docs.find((d) => d.data.some((x) => want.includes(x.id)))!;
    return jsonResponse(200, doc);
  });
  const reversed = [...ids].reverse();
  const got = await adapter.getTracks(reversed);
  assert.deepEqual(got.map((t) => t.id), reversed);
  assert.equal(seen.length, Math.ceil(ids.length / 20));
  assert.equal(seen[0]!.searchParams.get("include"), "albums.artists,artists");
  assert.equal(seen[0]!.searchParams.get("countryCode"), "SE");
});

test("searchTrackIds keeps the first 10", async () => {
  const raw = readFileSync(join(SEARCH_FIXTURES, readdirSync(SEARCH_FIXTURES)[0]!), "utf8");
  const { adapter, seen } = adapterWith(() => jsonResponse(200, JSON.parse(raw).search));
  const ids = await adapter.searchTrackIds("Space Magic Fly");
  assert.equal(ids.length, 10);
  assert.equal(seen[0]!.searchParams.get("filter[query]"), "Space Magic Fly");
});

test("listMyPlaylists follows paging cursors", async () => {
  const pages = [
    { data: [{ id: "p1", type: "playlists", attributes: { name: "A" } }], links: { next: "/playlists?page%5Bcursor%5D=c2" } },
    { data: [{ id: "p2", type: "playlists", attributes: { name: "B" } }] },
  ];
  const { adapter, seen } = adapterWith((u) => jsonResponse(200, u.searchParams.get("page[cursor]") === "c2" ? pages[1] : pages[0]));
  const ps = await adapter.listMyPlaylists();
  assert.deepEqual(ps.map((p) => p.id), ["p1", "p2"]);
  assert.equal(seen[0]!.searchParams.get("filter[owners.id]"), "me");
});

test("addTracks sends SKIP and reports skipped tracks; refuses more than 50", async () => {
  let body: unknown;
  const { adapter } = adapterWith(async (_u, r) => {
    body = await r.json();
    return jsonResponse(200, { meta: { skipped: [{ id: "2", type: "tracks", meta: { reason: "ALREADY_PRESENT" } }] } });
  });
  assert.deepEqual(await adapter.addTracks("pl", ["1", "2"]), { added: 1, skipped: ["2"] });
  assert.deepEqual((body as { meta: unknown }).meta, { onDuplicates: "SKIP" });
  await assert.rejects(adapter.addTracks("pl", Array.from({ length: 51 }, (_, i) => String(i))));
});

test("createPlaylist sends Idempotency-Key and UNLISTED", async () => {
  let req: Request | undefined;
  let body: { data: { attributes: Record<string, unknown> } } | undefined;
  const { adapter } = adapterWith(async (_u, r) => {
    req = r;
    body = await r.json();
    return jsonResponse(201, { data: { id: "new", type: "playlists", attributes: { name: "N" } } });
  });
  const p = await adapter.createPlaylist("N", "D", "prev-1");
  assert.equal(p.id, "new");
  assert.equal(req!.headers.get("idempotency-key"), "prev-1");
  assert.equal(body!.data.attributes.accessType, "UNLISTED");
});

/** A Response whose url is the request URL, as fetch would give; unwrap reads the path from it. */
function at(res: Response, url: URL): Response {
  Object.defineProperty(res, "url", { value: url.toString() });
  return res;
}

test("deletePlaylist sends DELETE to /v2/playlists/<id> with Idempotency-Key", async () => {
  let req: Request | undefined;
  const { adapter, seen } = adapterWith((_u, r) => { req = r; return new Response(null, { status: 204 }); });
  await adapter.deletePlaylist("abc", "k3x9qa-abc");
  assert.equal(req!.method, "DELETE");
  assert.equal(seen[0]!.pathname, "/v2/playlists/abc");
  assert.equal(req!.headers.get("idempotency-key"), "k3x9qa-abc");
});

test("deletePlaylist accepts a 200 with a document, a 200 with no body, and a 204", async () => {
  for (const make of [
    () => jsonResponse(200, { data: { id: "abc", type: "playlists" } }),
    () => new Response(null, { status: 200 }),
    () => new Response("", { status: 200, headers: { "content-type": "application/vnd.api+json" } }),
    () => new Response(null, { status: 204 }),
  ]) {
    const { adapter } = adapterWith(make);
    assert.equal(await adapter.deletePlaylist("abc", "k"), undefined);
  }
});

test("deletePlaylist maps 404 to NOT_FOUND and 403 to NOT_OWNER", async () => {
  let { adapter } = adapterWith((u) => at(jsonResponse(404, { errors: [{ code: "NOT_FOUND" }] }), u));
  await assert.rejects(adapter.deletePlaylist("abc", "k"), (e: unknown) => e instanceof FlodError && e.code === "NOT_FOUND");
  ({ adapter } = adapterWith((u) => at(jsonResponse(403, { errors: [{ code: "FORBIDDEN" }] }), u)));
  await assert.rejects(adapter.deletePlaylist("abc", "k"), (e: unknown) => e instanceof FlodError && e.code === "NOT_OWNER");
});

test("createPlaylist sends PUBLIC when asked", async () => {
  let body: { data: { attributes: Record<string, unknown> } } | undefined;
  const { adapter } = adapterWith(async (_u, r) => {
    body = await r.json();
    return jsonResponse(201, { data: { id: "new", type: "playlists", attributes: { name: "N" } } });
  });
  await adapter.createPlaylist("N", "D", "k", "PUBLIC");
  assert.equal(body!.data.attributes.accessType, "PUBLIC");
});

test("addTracks sends ADD when asked", async () => {
  let body: unknown;
  const { adapter } = adapterWith(async (_u, r) => { body = await r.json(); return jsonResponse(200, {}); });
  assert.deepEqual(await adapter.addTracks("pl", ["1", "1"], "ADD"), { added: 2, skipped: [] });
  assert.deepEqual((body as { meta: unknown }).meta, { onDuplicates: "ADD" });
});

test("playlistFromResource reads description", () => {
  assert.equal(playlistFromResource({ id: "p", type: "playlists", attributes: { name: "A", description: "Made with flod" } }).description, "Made with flod");
  assert.equal(playlistFromResource({ id: "p", type: "playlists", attributes: { name: "A", description: "" } }).description, undefined);
});

test("getPlaylistEntries throws INTERNAL when every page has a next cursor", async () => {
  let n = 0;
  const { adapter } = adapterWith(() => jsonResponse(200, {
    data: [{ id: String(++n), type: "tracks", meta: { itemId: `i${n}` } }],
    links: { next: `/playlists/p/relationships/items?page%5Bcursor%5D=c${n}` },
  }));
  await assert.rejects(adapter.getPlaylistEntries("p"), (e: unknown) => e instanceof FlodError && e.code === "INTERNAL" && /more than 100 pages/.test(e.message));
  assert.equal(n, 100);
});
