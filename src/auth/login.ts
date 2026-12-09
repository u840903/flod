// Browser login: OAuth authorization code with PKCE, redirect caught on a local listener.

import { createServer } from "node:http";
import { rmSync } from "node:fs";
import { challengeFor, createState, createVerifier } from "./pkce.ts";
import { tokenFromResponse, tokenRequest, type FetchLike, type TokenFile, type TokenStore } from "./token-store.ts";
import { readJson, writeJsonAtomic } from "../store/files.ts";
import { flodError } from "../errors.ts";
import type { Config, Paths } from "../config.ts";

export const AUTHORIZE_URL = "https://login.tidal.com/authorize";

interface PendingLogin {
  schemaVersion: 1;
  verifier: string;
  state: string;
  createdAt: number;
}

/** Builds the login link and saves the PKCE verifier and state for finishLogin. */
export function startLogin(config: Config, p: Paths, now: number = Date.now()): string {
  const verifier = createVerifier();
  const state = createState();
  writeJsonAtomic(p.pendingLoginFile, { schemaVersion: 1, verifier, state, createdAt: now } satisfies PendingLogin, 0o600);
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", config.scopes.join(" "));
  url.searchParams.set("code_challenge", challengeFor(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  return url.toString();
}

/** Listens on the redirect URI's port and resolves with the full redirect address. */
export function waitForRedirect(redirectUri: string, timeoutMs: number): Promise<string> {
  const target = new URL(redirectUri);
  const port = Number(target.port || 80);
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const address = new URL(req.url ?? "/", redirectUri);
      if (address.pathname !== target.pathname) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("Logged in to flod. You can close this tab.");
      clearTimeout(timer);
      server.close();
      resolve(address.toString());
    });
    const timer = setTimeout(() => {
      server.close();
      reject(flodError("AUTH_REQUIRED", "login was not finished in time", undefined,
        "Paste the address your browser shows into: flod login finish '<address>'"));
    }, timeoutMs);
    server.on("error", (e) => {
      clearTimeout(timer);
      reject(flodError("AUTH_REQUIRED", `cannot listen on port ${port}: ${e.message}`, undefined,
        "Paste the address your browser shows into: flod login finish '<address>'"));
    });
    server.listen(port, target.hostname);
  });
}

/** Exchanges the code in a redirect address for a token and saves it. */
export async function finishLogin(
  config: Config, p: Paths, store: TokenStore, address: string,
  fetchImpl: FetchLike = fetch, now: number = Date.now(),
): Promise<TokenFile> {
  const pending = readJson<PendingLogin>(p.pendingLoginFile, 1);
  if (!pending) throw flodError("AUTH_REQUIRED", "no login in progress");
  const url = new URL(address);
  const error = url.searchParams.get("error");
  if (error) throw flodError("AUTH_REQUIRED", `TIDAL refused the login: ${error} ${url.searchParams.get("error_description") ?? ""}`.trim());
  if (url.searchParams.get("state") !== pending.state) throw flodError("AUTH_REQUIRED", "login link expired or does not match");
  const code = url.searchParams.get("code");
  if (!code) throw flodError("AUTH_REQUIRED", "the address has no login code");
  const r = await tokenRequest(config, {
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    code_verifier: pending.verifier,
  }, fetchImpl);
  const token = tokenFromResponse(r, now, store.read());
  store.write(token);
  rmSync(p.pendingLoginFile, { force: true });
  return token;
}

export interface LoginIO {
  print: (line: string) => void;
  openUrl: (url: string) => void;
  timeoutMs?: number;
}

/** Full login: start the listener first, then show and open the link, then finish. */
export async function runLogin(config: Config, p: Paths, store: TokenStore, io: LoginIO): Promise<TokenFile> {
  const url = startLogin(config, p);
  const waiting = waitForRedirect(config.redirectUri, io.timeoutMs ?? 9 * 60_000);
  io.print(`Open this link to log in: ${url}`);
  io.openUrl(url);
  const address = await waiting;
  return finishLogin(config, p, store, address);
}
