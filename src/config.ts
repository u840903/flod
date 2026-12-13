// Paths and the config file. Everything personal lives outside the repo.

import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ensureDir, readJson, writeJsonAtomic } from "./store/files.ts";
import { flodError } from "./errors.ts";

export interface Paths {
  configDir: string;
  configFile: string;
  tokenFile: string;
  pendingLoginFile: string;
  privateValuesFile: string;
  dataDir: string;
  draftsDir: string;
  previewsDir: string;
  deletesDir: string;
}

export function paths(env: NodeJS.ProcessEnv = process.env): Paths {
  const configDir = env.FLOD_CONFIG_DIR ?? join(homedir(), ".config", "flod");
  const dataDir = env.FLOD_DATA_DIR ?? join(homedir(), ".flod");
  return {
    configDir,
    configFile: join(configDir, "config.json"),
    tokenFile: join(configDir, "token.json"),
    pendingLoginFile: join(configDir, "pending-login.json"),
    privateValuesFile: join(configDir, "private-values.json"),
    dataDir,
    draftsDir: join(dataDir, "drafts"),
    previewsDir: join(dataDir, "previews"),
    deletesDir: join(dataDir, "deletes"),
  };
}

export interface Config {
  schemaVersion: 1;
  clientId: string;
  /** Optional. Sent to the token endpoint only when non-empty. */
  clientSecret?: string;
  redirectUri: string;
  scopes: string[];
}

export const REQUIRED_SCOPES = ["user.read", "search.read", "playlists.read", "playlists.write"];

/**
 * The shared flod app on developer.tidal.com, used by everyone who hasn't set up their own app.
 * Not a secret: login uses PKCE, and the token endpoint accepts it without a client secret (checked 2026-12-10).
 */
export const SHARED_CLIENT_ID = "5Fu6bMhUWdcK9Pj1";
export const REDIRECT_URI = "http://127.0.0.1:8765/callback";

export function sharedConfig(): Config {
  return { schemaVersion: 1, clientId: SHARED_CLIENT_ID, redirectUri: REDIRECT_URI, scopes: [...REQUIRED_SCOPES] };
}

export function usesSharedApp(c: Config): boolean {
  return c.clientId === SHARED_CLIENT_ID;
}

/** Writes the config for the user's own app, or deletes it to go back to the shared app. */
export function saveConfig(p: Paths, clientId: string | undefined): void {
  ensureDir(p.configDir);
  if (clientId === undefined) {
    rmSync(p.configFile, { force: true });
    return;
  }
  writeJsonAtomic(p.configFile, { ...sharedConfig(), clientId });
}

/** The config file, or the shared app when there is none. */
export function loadConfig(p: Paths = paths()): Config {
  ensureDir(p.configDir);
  const c = readJson<Config>(p.configFile, 1);
  if (!c) return sharedConfig();
  if (!c.clientId) throw flodError("CONFIG_MISSING", "config has no clientId");
  if (!c.redirectUri) throw flodError("CONFIG_MISSING", "config has no redirectUri");
  return { ...c, scopes: c.scopes?.length ? c.scopes : REQUIRED_SCOPES };
}
