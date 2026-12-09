import { writeFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync, existsSync } from "node:fs";
import { challengeFor, createState, createVerifier } from "../src/auth/pkce.ts";
import { TokenStore, type FetchLike } from "../src/auth/token-store.ts";
import { startLogin, finishLogin } from "../src/auth/login.ts";
import { redact } from "../src/debug.ts";
import { FlodError } from "../src/errors.ts";
import { loadConfig, saveConfig, SHARED_CLIENT_ID, usesSharedApp } from "../src/config.ts";
import { jsonResponse, tempPaths, testConfig } from "./helpers.ts";

test("PKCE challenge matches the RFC 7636 appendix B example", () => {
  assert.equal(challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("verifier and state use the URL-safe alphabet and the right lengths", () => {
  assert.match(createVerifier(), /^[A-Za-z0-9\-._~]{64}$/);
  assert.match(createState(), /^[A-Za-z0-9\-._~]{32}$/);
});

function storeWith(fetchImpl: FetchLike, now: () => number) {
  const p = tempPaths();
  const s = new TokenStore(testConfig, p, now, fetchImpl);
  return { p, s };
}

test("token is refreshed when less than 60 seconds remain, not before", async () => {
  let t = 1_000_000;
  let calls = 0;
  const { s } = storeWith(async () => {
    calls++;
    return jsonResponse(200, { access_token: "new", refresh_token: "r2", expires_in: 3600 });
  }, () => t);
  s.write({ schemaVersion: 1, accessToken: "old", refreshToken: "r1", expiresAt: t + 61_000, scopes: [] });
  assert.equal(await s.getAccessToken(), "old");
  assert.equal(calls, 0);
  t += 2_000;
  assert.equal(await s.getAccessToken(), "new");
  assert.equal(calls, 1);
  assert.equal(s.read()!.refreshToken, "r2");
});

test("three parallel callers cause exactly one refresh", async () => {
  let calls = 0;
  const { s } = storeWith(async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 10));
    return jsonResponse(200, { access_token: "new", expires_in: 3600 });
  }, () => 0);
  s.write({ schemaVersion: 1, accessToken: "old", refreshToken: "r1", expiresAt: -1, scopes: [] });
  const tokens = await Promise.all([s.getAccessToken(), s.getAccessToken(), s.getAccessToken()]);
  assert.deepEqual(tokens, ["new", "new", "new"]);
  assert.equal(calls, 1);
  assert.equal(s.read()!.refreshToken, "r1", "keeps the old refresh token when none is returned");
});

test("a failed refresh raises AUTH_EXPIRED once, without looping", async () => {
  let calls = 0;
  const { s } = storeWith(async () => {
    calls++;
    return jsonResponse(400, { error: "invalid_grant" });
  }, () => 0);
  s.write({ schemaVersion: 1, accessToken: "old", refreshToken: "r1", expiresAt: -1, scopes: [] });
  await assert.rejects(s.getAccessToken(), (e: unknown) => e instanceof FlodError && e.code === "AUTH_EXPIRED");
  assert.equal(calls, 1);
});

test("token file is written with mode 0600", () => {
  const { p, s } = storeWith(async () => jsonResponse(500, {}), () => 0);
  s.write({ schemaVersion: 1, accessToken: "a", expiresAt: 0, scopes: [] });
  assert.equal(statSync(p.tokenFile).mode & 0o777, 0o600);
});

test("the client secret is sent as Basic auth only when configured", async () => {
  const seen: (string | null)[] = [];
  const fetchImpl: FetchLike = async (_u, init) => {
    seen.push(new Headers(init?.headers).get("authorization"));
    return jsonResponse(200, { access_token: "a", expires_in: 3600 });
  };
  const p = tempPaths();
  const noSecret = new TokenStore(testConfig, p, () => 0, fetchImpl);
  noSecret.write({ schemaVersion: 1, accessToken: "x", refreshToken: "r", expiresAt: -1, scopes: [] });
  await noSecret.getAccessToken();
  const withSecret = new TokenStore({ ...testConfig, clientSecret: "s3cret" }, p, () => 0, fetchImpl);
  withSecret.write({ schemaVersion: 1, accessToken: "x", refreshToken: "r", expiresAt: -1, scopes: [] });
  await withSecret.getAccessToken();
  assert.equal(seen[0], null);
  assert.equal(seen[1], "Basic " + Buffer.from("test-client:s3cret").toString("base64"));
});

test("login: state mismatch is rejected, a valid redirect saves the token and clears the pending login", async () => {
  const p = tempPaths();
  let form: URLSearchParams | undefined;
  const fetchImpl: FetchLike = async (_u, init) => {
    form = new URLSearchParams(String(init?.body));
    return jsonResponse(200, { access_token: "acc", refresh_token: "ref", expires_in: 3600, scope: "user.read playlists.write", user_id: 42 });
  };
  const store = new TokenStore(testConfig, p, () => 0, fetchImpl);
  const url = new URL(startLogin(testConfig, p, 0));
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), testConfig.scopes.join(" "));
  const state = url.searchParams.get("state")!;

  await assert.rejects(
    finishLogin(testConfig, p, store, `${testConfig.redirectUri}?code=abc&state=wrong`, fetchImpl, 0),
    (e: unknown) => e instanceof FlodError && e.code === "AUTH_REQUIRED",
  );
  const t = await finishLogin(testConfig, p, store, `${testConfig.redirectUri}?code=abc&state=${state}`, fetchImpl, 0);
  assert.equal(t.accessToken, "acc");
  assert.equal(t.userId, "42");
  assert.deepEqual(t.scopes, ["user.read", "playlists.write"]);
  assert.equal(form?.get("grant_type"), "authorization_code");
  assert.equal(challengeFor(form!.get("code_verifier")!), url.searchParams.get("code_challenge"));
  assert.equal(existsSync(p.pendingLoginFile), false);
});

test("debug redaction removes token values and secrets", () => {
  const out = JSON.stringify(redact({ access_token: "AAA", nested: { Authorization: "Bearer BBB", refreshToken: "CCC", ok: 1 }, client_secret: "DDD" }));
  for (const v of ["AAA", "BBB", "CCC", "DDD"]) assert.ok(!out.includes(v), `${v} leaked`);
  assert.ok(out.includes('"ok":1'));
});

test("no config file means the shared app; a broken one gives CONFIG_MISSING", () => {
  const p = tempPaths();
  assert.equal(loadConfig(p).clientId, SHARED_CLIENT_ID);
  assert.ok(usesSharedApp(loadConfig(p)));
  saveConfig(p, "ownapp12345");
  assert.equal(loadConfig(p).clientId, "ownapp12345");
  assert.equal(loadConfig(p).redirectUri, "http://127.0.0.1:8765/callback");
  saveConfig(p, undefined);
  assert.ok(usesSharedApp(loadConfig(p)));
  writeFileSync(p.configFile, JSON.stringify({ schemaVersion: 1, redirectUri: "x" }));
  assert.throws(() => loadConfig(p), (e: unknown) => e instanceof FlodError && e.code === "CONFIG_MISSING" && /flod setup/.test(e.fix));
});
