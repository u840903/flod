import { test } from "node:test";
import assert from "node:assert/strict";
import { codeForStatus, makeClient, makeFlodFetch, unwrap } from "../../src/tidal/client.ts";
import { FlodError } from "../../src/errors.ts";
import { jsonResponse } from "../helpers.ts";

function tokens() {
  const calls: boolean[] = [];
  return { calls, getAccessToken: async (force = false) => { calls.push(force); return force ? "fresh" : "tok"; } };
}

test("429 waits for Retry-After and resends the same body", async () => {
  const bodies: string[] = [];
  const waits: number[] = [];
  let n = 0;
  const f = makeFlodFetch({
    tokens: tokens(),
    minIntervalMs: 0,
    sleep: async (ms) => { waits.push(ms); },
    fetchImpl: async (r) => { bodies.push(await r.text()); return ++n === 1 ? new Response("", { status: 429, headers: { "retry-after": "3" } }) : jsonResponse(201, {}); },
  });
  const res = await f(new Request("https://openapi.tidal.com/v2/playlists", { method: "POST", body: '{"a":1}' }));
  assert.equal(res.status, 201);
  assert.deepEqual(bodies, ['{"a":1}', '{"a":1}']);
  assert.deepEqual(waits, [3000]);
});

test("POST is not retried after a 5xx; GET is retried once", async () => {
  let n = 0;
  const f = makeFlodFetch({ tokens: tokens(), sleep: async () => {}, fetchImpl: async () => { n++; return jsonResponse(503, {}); } });
  assert.equal((await f(new Request("https://x/v2/playlists", { method: "POST", body: "{}" }))).status, 503);
  assert.equal(n, 1);
  n = 0;
  assert.equal((await f(new Request("https://x/v2/tracks"))).status, 503);
  assert.equal(n, 2);
});

test("retries: false returns the first 429", async () => {
  let n = 0;
  const f = makeFlodFetch({ tokens: tokens(), retries: false, sleep: async () => {}, fetchImpl: async () => { n++; return new Response("", { status: 429 }); } });
  assert.equal((await f(new Request("https://x/v2/searchResults"))).status, 429);
  assert.equal(n, 1);
});

test("403 UNAUTHORIZED refreshes once and resends; other 403s do not", async () => {
  const t = tokens();
  const auths: string[] = [];
  let n = 0;
  const f = makeFlodFetch({ tokens: t, sleep: async () => {}, fetchImpl: async (r) => {
    auths.push(r.headers.get("authorization")!);
    return ++n === 1 ? jsonResponse(403, { errors: [{ code: "UNAUTHORIZED" }] }) : jsonResponse(200, {});
  } });
  assert.equal((await f(new Request("https://x/v2/tracks"))).status, 200);
  assert.deepEqual(auths, ["Bearer tok", "Bearer tok"]);
  assert.ok(t.calls.includes(true), "forced a refresh");

  let m = 0;
  const g = makeFlodFetch({ tokens: tokens(), sleep: async () => {}, fetchImpl: async () => { m++; return jsonResponse(403, { errors: [{ code: "FORBIDDEN" }] }); } });
  assert.equal((await g(new Request("https://x/v2/playlists", { method: "POST", body: "{}" }))).status, 403);
  assert.equal(m, 1);
});

test("calls are spaced at least minIntervalMs apart", async () => {
  let clock = 0;
  const waits: number[] = [];
  const f = makeFlodFetch({ tokens: tokens(), minIntervalMs: 350, now: () => clock,
    sleep: async (ms) => { waits.push(ms); clock += ms; },
    fetchImpl: async () => { clock += 100; return jsonResponse(200, {}); } });
  await f(new Request("https://x/v2/tracks"));
  await f(new Request("https://x/v2/tracks"));
  assert.deepEqual(waits, [250]);
});

test("calls run one at a time", async () => {
  let active = 0;
  let peak = 0;
  const f = makeFlodFetch({ tokens: tokens(), fetchImpl: async () => {
    active++; peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active--; return jsonResponse(200, {});
  } });
  await Promise.all([1, 2, 3].map(() => f(new Request("https://x/v2/tracks"))));
  assert.equal(peak, 1);
});

test("client sends JSON:API content type, comma-separated arrays, and maps errors", async () => {
  const seen: Request[] = [];
  const client = makeClient({ tokens: tokens(), sleep: async () => {}, fetchImpl: async (r) => {
    seen.push(r);
    return r.method === "POST" ? jsonResponse(409, { errors: [{ code: "DUPLICATE", id: "occ-1" }] }) : jsonResponse(200, { data: [] });
  } });
  await unwrap(client.GET("/tracks", { params: { query: { "filter[id]": ["1", "2"], include: ["albums", "artists"] } } }));
  const url = new URL(seen[0]!.url);
  assert.equal(url.searchParams.get("filter[id]"), "1,2");
  assert.equal(url.searchParams.get("include"), "albums,artists");
  assert.equal(seen[0]!.headers.get("accept"), "application/vnd.api+json");

  await assert.rejects(
    unwrap(client.POST("/playlists", { body: { data: { type: "playlists", attributes: { name: "x" } } } })),
    (e: unknown) => e instanceof FlodError && e.code === "API_CONFLICT" && e.details?.tidalCode === "DUPLICATE" && e.details?.requestId === "occ-1",
  );
  assert.equal(seen[1]!.headers.get("content-type"), "application/vnd.api+json");
});

test("HTTP status → error code", () => {
  assert.equal(codeForStatus(403, "UNAUTHORIZED"), "AUTH_EXPIRED");
  assert.equal(codeForStatus(403, "FORBIDDEN", "/v2/playlists/abc/relationships/items"), "NOT_OWNER");
  assert.equal(codeForStatus(403, "FORBIDDEN", "/v2/playlists"), "SCOPE_MISSING");
  assert.equal(codeForStatus(403, undefined, "/v2/playlists/abc"), "NOT_OWNER");
  assert.equal(codeForStatus(403, undefined, "/v2/playlists/abc/relationships/items"), "NOT_OWNER");
  assert.equal(codeForStatus(404), "NOT_FOUND");
  assert.equal(codeForStatus(409), "API_CONFLICT");
  assert.equal(codeForStatus(429), "RATE_LIMITED");
  assert.equal(codeForStatus(503), "UPSTREAM_UNAVAILABLE");
  assert.equal(codeForStatus(422), "API_SHAPE_CHANGED");
  assert.equal(codeForStatus(418), "INTERNAL");
});

test("unwrap with anyOk accepts a 200 with no data; without it, that is API_SHAPE_CHANGED", async () => {
  const empty = () => Promise.resolve({ data: undefined, response: new Response(null, { status: 200 }) });
  const r = await unwrap(empty(), { anyOk: true });
  assert.equal(r.data, undefined);
  assert.equal(r.response.status, 200);
  await assert.rejects(unwrap(empty()), (e: unknown) => e instanceof FlodError && e.code === "API_SHAPE_CHANGED");
  await assert.rejects(
    unwrap(Promise.resolve({ data: undefined, error: { errors: [{ code: "NOT_FOUND" }] }, response: new Response(null, { status: 404 }) }), { anyOk: true }),
    (e: unknown) => e instanceof FlodError && e.code === "NOT_FOUND",
  );
});
