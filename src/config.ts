// Paths and the config file. Everything personal lives outside the repo.

import { homedir } from "node:os";
import { join } from "node:path";
import { ensureDir, readJson } from "./store/files.ts";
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

export function loadConfig(p: Paths = paths()): Config {
  ensureDir(p.configDir);
  const c = readJson<Config>(p.configFile, 1);
  if (!c) throw flodError("CONFIG_MISSING", `no config at ${p.configFile}`);
  if (!c.clientId) throw flodError("CONFIG_MISSING", "config has no clientId");
  if (!c.redirectUri) throw flodError("CONFIG_MISSING", "config has no redirectUri");
  return { ...c, scopes: c.scopes?.length ? c.scopes : REQUIRED_SCOPES };
}
