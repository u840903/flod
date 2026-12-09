import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { paths, type Config, type Paths } from "../src/config.ts";

export function tempPaths(): Paths {
  const dir = mkdtempSync(join(tmpdir(), "flod-test-"));
  return paths({ FLOD_CONFIG_DIR: join(dir, "config"), FLOD_DATA_DIR: join(dir, "data") });
}

export const testConfig: Config = {
  schemaVersion: 1,
  clientId: "test-client",
  redirectUri: "http://127.0.0.1:8765/callback",
  scopes: ["user.read", "search.read", "playlists.read", "playlists.write"],
};

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}
