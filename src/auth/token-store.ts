// Token storage and refresh. The token file lives outside the repo with mode 0600.

import { readJson, writeJsonAtomic } from "../store/files.ts";
import { flodError } from "../errors.ts";
import { debug } from "../debug.ts";
import type { Config, Paths } from "../config.ts";

export const TOKEN_URL = "https://auth.tidal.com/v1/oauth2/token";
const REFRESH_MARGIN_MS = 60_000;

export interface TokenFile {
  schemaVersion: 1;
  accessToken: string;
  refreshToken?: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
  scopes: string[];
  userId?: string;
  country?: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  user_id?: string | number;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** POST a form to the token endpoint. Sends the client secret only when one is configured. */
export async function tokenRequest(config: Config, form: Record<string, string>, fetchImpl: FetchLike): Promise<TokenResponse> {
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  if (config.clientSecret) {
    headers.Authorization = "Basic " + Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
  }
  const body = new URLSearchParams({ client_id: config.clientId, ...form });
  let res: Response;
  try {
    res = await fetchImpl(TOKEN_URL, { method: "POST", headers, body });
  } catch (e) {
    throw flodError("UPSTREAM_UNAVAILABLE", `token endpoint unreachable: ${(e as Error).message}`, { method: "POST", path: TOKEN_URL });
  }
  const text = await res.text();
  if (!res.ok) {
    let tidalCode: string | undefined;
    try {
      const j = JSON.parse(text);
      tidalCode = j.error ?? j.errors?.[0]?.code;
    } catch { /* not JSON */ }
    debug("token.error", { status: res.status, tidalCode });
    const code = res.status >= 500 ? "UPSTREAM_UNAVAILABLE" : form.grant_type === "refresh_token" ? "AUTH_EXPIRED" : "AUTH_REQUIRED";
    throw flodError(code, `token endpoint refused (${form.grant_type})`, { method: "POST", path: TOKEN_URL, status: res.status, tidalCode });
  }
  return JSON.parse(text) as TokenResponse;
}

export function tokenFromResponse(r: TokenResponse, now: number, previous?: TokenFile): TokenFile {
  const t: TokenFile = {
    schemaVersion: 1,
    accessToken: r.access_token,
    expiresAt: now + (r.expires_in ?? 3600) * 1000,
    scopes: r.scope ? r.scope.split(/\s+/).filter(Boolean) : previous?.scopes ?? [],
  };
  const refreshToken = r.refresh_token ?? previous?.refreshToken;
  if (refreshToken) t.refreshToken = refreshToken;
  const userId = r.user_id !== undefined ? String(r.user_id) : previous?.userId;
  if (userId) t.userId = userId;
  if (previous?.country) t.country = previous.country;
  return t;
}

export class TokenStore {
  private refreshing: Promise<TokenFile> | undefined;
  private readonly config: Config;
  private readonly paths: Paths;
  private readonly clock: () => number;
  private readonly fetchImpl: FetchLike;

  constructor(config: Config, p: Paths, clock: () => number = Date.now, fetchImpl: FetchLike = fetch) {
    this.config = config;
    this.paths = p;
    this.clock = clock;
    this.fetchImpl = fetchImpl;
  }

  read(): TokenFile | undefined {
    return readJson<TokenFile>(this.paths.tokenFile, 1);
  }

  write(t: TokenFile): void {
    writeJsonAtomic(this.paths.tokenFile, t, 0o600);
  }

  /** Returns a valid access token, refreshing when less than 60 seconds remain or when forced. */
  async getAccessToken(force = false): Promise<string> {
    const t = this.read();
    if (!t) throw flodError("AUTH_REQUIRED", "not logged in");
    if (!force && t.expiresAt - this.clock() > REFRESH_MARGIN_MS) return t.accessToken;
    return (await this.refresh()).accessToken;
  }

  /** One refresh at a time per process; parallel callers share it. */
  refresh(): Promise<TokenFile> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh().finally(() => {
        this.refreshing = undefined;
      });
    }
    return this.refreshing;
  }

  private async doRefresh(): Promise<TokenFile> {
    const t = this.read();
    if (!t) throw flodError("AUTH_REQUIRED", "not logged in");
    if (!t.refreshToken) throw flodError("AUTH_EXPIRED", "token expired and there is no refresh token");
    const r = await tokenRequest(this.config, { grant_type: "refresh_token", refresh_token: t.refreshToken }, this.fetchImpl);
    const next = tokenFromResponse(r, this.clock(), t);
    this.write(next);
    debug("token.refreshed", { rotated: next.refreshToken !== t.refreshToken });
    return next;
  }

  requireScopes(required: string[]): void {
    const t = this.read();
    if (!t) throw flodError("AUTH_REQUIRED", "not logged in");
    const missing = required.filter((s) => !t.scopes.includes(s));
    if (missing.length) throw flodError("SCOPE_MISSING", `token lacks scopes: ${missing.join(", ")}`);
  }
}
