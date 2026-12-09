// flod setup: one command from a fresh install to a working login.
// With no options it uses the shared flod app; --client-id switches to the user's own app.

import { REDIRECT_URI, REQUIRED_SCOPES, usesSharedApp } from "../config.ts";
import { flodError, FlodError } from "../errors.ts";
import type { Deps } from "./deps.ts";
import { login } from "./login.ts";

export const OWN_APP_STEPS = `To use your own TIDAL app instead of the shared one:
  1. Sign in at https://developer.tidal.com and create an app (Dashboard → Create app).
  2. Add the redirect URI ${REDIRECT_URI}
  3. Turn on the scopes ${REQUIRED_SCOPES.join(", ")}
  4. Run: flod setup --client-id <the app's client ID>`;

export interface SetupOptions {
  "client-id"?: string;
  "own-app"?: boolean;
  shared?: boolean;
}

export async function setup(deps: Deps, o: SetupOptions): Promise<string> {
  if (o["own-app"]) return OWN_APP_STEPS;
  if (o["client-id"] !== undefined) {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(o["client-id"])) {
      throw flodError("INVALID_INPUT", "that doesn't look like a client ID", undefined, "Copy the client ID from your app at developer.tidal.com.");
    }
    deps.auth.useApp(o["client-id"]);
  } else if (o.shared) {
    deps.auth.useApp(undefined);
  } else if (deps.auth.token()?.country) {
    return `Already set up (${appName(deps)}) and logged in. Run flod doctor to check.`;
  }

  const shared = usesSharedApp(deps.auth.config());
  try {
    const who = await login(deps);
    return `${who}\nUsing ${appName(deps)}. Ready: ask Claude for a playlist.`;
  } catch (e) {
    if (shared && e instanceof FlodError && e.code.startsWith("AUTH")) {
      throw flodError(e.code, e.message, e.details, `${e.fix} If TIDAL refused the shared app, run flod setup --own-app.`);
    }
    throw e;
  }
}

function appName(deps: Deps): string {
  return usesSharedApp(deps.auth.config()) ? "the shared flod app" : "your own TIDAL app";
}
