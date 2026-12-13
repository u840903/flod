// HTTP layer for TIDAL's official API. One call at a time, Retry-After on 429,
// one retry for GET on 5xx or network errors, token refresh on 403 UNAUTHORIZED.
// See docs/designs/flod.md, "Calls and errors".

import createClient, { type Client } from "openapi-fetch";
import type { paths } from "./schema.d.ts";
import { flodError, type CallDetails, type ErrorCode } from "../errors.ts";
import { debug } from "../debug.ts";

export const BASE_URL = "https://openapi.tidal.com/v2";
export const JSONAPI = "application/vnd.api+json";

export interface TokenSource {
  getAccessToken(force?: boolean): Promise<string>;
}

export interface FetchOptions {
  tokens: TokenSource;
  /** false turns off every automatic retry (used by M0's rate-limit step). */
  retries?: boolean;
  fetchImpl?: (req: Request) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  /** Minimum gap between calls. M0: TIDAL answered 429 after about 15 quick calls. Default 350 ms. */
  minIntervalMs?: number;
  now?: () => number;
  onCall?: (info: { method: string; path: string; status: number; attempt: number }) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Reads TIDAL's error code and occurrence id from a JSON:API error body, without consuming the response. */
export async function errorInfo(res: Response): Promise<{ tidalCode?: string; requestId?: string }> {
  let requestId: string | undefined;
  for (const [k, v] of res.headers) if (/request-?id/i.test(k)) requestId = v;
  try {
    const j = (await res.clone().json()) as { errors?: { code?: string; id?: string }[] };
    const e = j.errors?.[0];
    return { tidalCode: e?.code, requestId: requestId ?? e?.id };
  } catch {
    return requestId ? { requestId } : {};
  }
}

function retryAfterMs(res: Response): number {
  const h = res.headers.get("retry-after");
  if (!h) return 2000;
  const s = Number(h);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.max(0, d - Date.now()) : 2000;
}

export function makeFlodFetch(opts: FetchOptions): (req: Request) => Promise<Response> {
  const fetchImpl = opts.fetchImpl ?? ((r: Request) => fetch(r));
  const sleep = opts.sleep ?? defaultSleep;
  const retries = opts.retries ?? true;
  const minInterval = opts.minIntervalMs ?? 350;
  const now = opts.now ?? Date.now;
  let lastCallAt = -Infinity;
  let queue: Promise<unknown> = Promise.resolve();

  const send = async (original: Request): Promise<Response> => {
    const method = original.method.toUpperCase();
    const path = new URL(original.url).pathname;
    let rateTries = 0;
    let serverRetried = false;
    let refreshed = false;
    for (let attempt = 1; ; attempt++) {
      const headers = new Headers(original.headers);
      headers.set("Authorization", `Bearer ${await opts.tokens.getAccessToken(false)}`);
      headers.set("Accept", JSONAPI);
      if (method !== "GET" && method !== "HEAD") headers.set("Content-Type", JSONAPI);
      const req = new Request(original.clone(), { headers });
      const gap = lastCallAt + minInterval - now();
      if (gap > 0) await sleep(gap);
      lastCallAt = now();
      let res: Response;
      try {
        res = await fetchImpl(req);
      } catch (e) {
        if (retries && method === "GET" && !serverRetried) {
          serverRetried = true;
          await sleep(1000);
          continue;
        }
        throw flodError("UPSTREAM_UNAVAILABLE", `network error: ${(e as Error).message}`, { method, path });
      }
      opts.onCall?.({ method, path, status: res.status, attempt });
      debug("call", { method, path, status: res.status, attempt });

      if (res.status === 429 && retries && rateTries < 2) {
        rateTries++;
        await sleep(retryAfterMs(res));
        continue;
      }
      if ((res.status === 403 || res.status === 401) && !refreshed) {
        const { tidalCode } = await errorInfo(res);
        if (res.status === 401 || tidalCode === "UNAUTHORIZED") {
          refreshed = true;
          await opts.tokens.getAccessToken(true);
          continue;
        }
      }
      if (res.status >= 500 && retries && method === "GET" && !serverRetried) {
        serverRetried = true;
        await sleep(1000);
        continue;
      }
      return res;
    }
  };

  return (req: Request) => {
    const run = queue.then(() => send(req));
    queue = run.catch(() => undefined);
    return run;
  };
}

export type TidalClient = Client<paths>;

export function makeClient(opts: FetchOptions & { explodeArrays?: boolean }): TidalClient {
  return createClient<paths>({
    baseUrl: BASE_URL,
    fetch: makeFlodFetch(opts),
    headers: { "Content-Type": JSONAPI },
    querySerializer: { array: { style: "form", explode: opts.explodeArrays ?? false } },
  });
}

/** Maps an HTTP status to a flod error code. */
export function codeForStatus(status: number, tidalCode?: string, path = ""): ErrorCode {
  if (status === 401 || (status === 403 && tidalCode === "UNAUTHORIZED")) return "AUTH_EXPIRED";
  // A refusal on one playlist's items means the playlist isn't the owner's.
  if (status === 403 && /\/playlists\/[^/]+\/relationships\/items$/.test(path)) return "NOT_OWNER";
  // The same on the playlist itself. Only DELETE /playlists/{id} reaches this path with a 403.
  if (status === 403 && /\/playlists\/[^/]+$/.test(path)) return "NOT_OWNER";
  if (status === 403) return "SCOPE_MISSING";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "API_CONFLICT";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "UPSTREAM_UNAVAILABLE";
  if ([400, 406, 415, 422].includes(status)) return "API_SHAPE_CHANGED";
  return "INTERNAL";
}

/**
 * Returns data from an openapi-fetch result, or throws the matching FlodError.
 * With anyOk, any 2xx resolves whatever the body (data may then be undefined).
 */
export async function unwrap<T>(
  result: Promise<{ data?: T; error?: unknown; response: Response }>,
  opts: { anyOk?: boolean } = {},
): Promise<{ data: T; response: Response }> {
  const { data, error, response } = await result;
  if (response.ok && (opts.anyOk || data !== undefined || response.status === 202 || response.status === 204)) {
    return { data: data as T, response };
  }
  const url = new URL(response.url || BASE_URL);
  // openapi-fetch has already read the body; use the error it parsed.
  const first = (error as { errors?: { code?: string; id?: string }[] } | undefined)?.errors?.[0];
  let requestId = first?.id;
  for (const [k, v] of response.headers) if (/request-?id/i.test(k)) requestId = v;
  const info = { tidalCode: first?.code, requestId };
  const details: CallDetails = { path: url.pathname, status: response.status, ...info };
  const code = codeForStatus(response.status, info.tidalCode, url.pathname);
  if (response.ok) throw flodError("API_SHAPE_CHANGED", "empty response body", details);
  throw flodError(code, `TIDAL answered ${response.status}${info.tidalCode ? ` ${info.tidalCode}` : ""}`, details);
}
