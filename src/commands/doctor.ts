// flod doctor: read-only live checks, stopping at the first failure. See docs/designs/flod.md, file 15.

import { REQUIRED_SCOPES } from "../config.ts";
import { FlodError } from "../errors.ts";
import type { Deps } from "./deps.ts";

export async function doctor(deps: Deps): Promise<{ code: number; stdout: string }> {
  const lines: string[] = [];
  let trackId = "";
  const checks: [string, () => Promise<void> | void][] = [
    ["config", () => { deps.auth.config(); }],
    ["token", async () => { await deps.auth.getAccessToken(); }],
    ["scopes", () => deps.auth.requireScopes(REQUIRED_SCOPES)],
    ["user", async () => { await deps.port.getMe(); }],
    ["search", async () => {
      const ids = await deps.port.searchTrackIds("Space Magic Fly");
      if (!ids.length) throw new Error("search returned no tracks");
      trackId = ids[0]!;
    }],
    ["track details", async () => {
      const [t] = await deps.port.getTracks([trackId]);
      if (!t || !(t.durationSeconds > 0) || !t.album.id) throw new Error("details lack a duration or an album");
    }],
    ["playlists", async () => { await deps.port.listMyPlaylists(); }],
  ];
  for (const [name, run] of checks) {
    try {
      await run();
      lines.push(`OK   ${name}`);
    } catch (e) {
      if (e instanceof FlodError) {
        const d = e.details ?? {};
        lines.push(`FAIL ${name}: ${e.code} ${[d.method, d.path, d.status, d.tidalCode, d.requestId].filter((x) => x !== undefined).join(" ")} — ${e.message}. ${e.fix}`.replace(/\s+—/, " —"));
      } else {
        lines.push(`FAIL ${name}: ${(e as Error).message}`);
      }
      return { code: 1, stdout: lines.join("\n") };
    }
  }
  return { code: 0, stdout: lines.join("\n") };
}
