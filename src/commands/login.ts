// flod login, flod login finish, flod logout. See docs/designs/flod.md, file 14.

import { flodError, FlodError } from "../errors.ts";
import type { Deps } from "./deps.ts";

async function afterLogin(deps: Deps, scopes: string[]): Promise<string> {
  const me = await deps.port.getMe();
  deps.auth.saveUser(me);
  return `Logged in as ${me.id} (${me.country}). Scopes: ${scopes.join(" ")}`;
}

export async function login(deps: Deps): Promise<string> {
  try {
    const t = await deps.auth.login({ print: deps.progress, openUrl: deps.openUrl });
    return await afterLogin(deps, t.scopes);
  } catch (e) {
    if (e instanceof FlodError && /not finished in time|cannot listen/.test(e.message)) {
      throw flodError("AUTH_REQUIRED", "didn't see the login finish", undefined,
        "Paste the address your browser shows into: flod login finish '<address>'");
    }
    throw e;
  }
}

export async function loginFinish(deps: Deps, address: string | undefined): Promise<string> {
  if (!address) throw flodError("INVALID_INPUT", "give the address from the browser", undefined, "flod login finish '<address>'");
  const t = await deps.auth.finish(address);
  return afterLogin(deps, t.scopes);
}

export function logout(deps: Deps): string {
  deps.auth.logout();
  return "Logged out. The token file is deleted.";
}
