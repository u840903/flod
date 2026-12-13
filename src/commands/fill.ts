// Filling a playlist from a planned list of track IDs, shared by flod save apply and flod delete undo.
// See docs/designs/implement-a-command-for-deleting.md, "Shared fill code", and docs/designs/flod.md, "Saving".

import { remaining } from "../core/save-plan.ts";
import { playlistLink } from "../core/render.ts";
import { flodError, FlodError } from "../errors.ts";
import { ADD_BATCH } from "../tidal/port.ts";
import type { Deps } from "./deps.ts";

export interface FillOptions {
  /** SKIP for save (repeats were removed from the plan); ADD for undo (repeats kept). */
  onDuplicates: "SKIP" | "ADD";
  /** The sentence that tells the user how to resume, for example "Run the same apply again: flod save apply abc123". */
  retryFix: string;
  /** Journal callback, called after every call that writes or checks. */
  step: (call: string, status: number | string) => void;
}

/**
 * Makes the playlist hold exactly trackIds, in order:
 * reads it, checks it holds the start of the plan, adds the rest 50 at a time, reads back and compares.
 */
export async function fillPlaylist(deps: Deps, playlistId: string, trackIds: string[], opts: FillOptions): Promise<void> {
  const link = playlistLink(playlistId);
  // The playlist must hold the start of the plan.
  const current = (await deps.port.getPlaylistEntries(playlistId)).map((e) => e.trackId);
  const todo = remaining(trackIds, current);

  // Add the rest in order, 50 per call.
  let saved = current.length;
  for (let i = 0; i < todo.length; i += ADD_BATCH) {
    const batch = todo.slice(i, i + ADD_BATCH);
    try {
      await deps.port.addTracks(playlistId, batch, opts.onDuplicates);
    } catch (e) {
      opts.step(`add ${batch.length}`, e instanceof FlodError ? e.code : "error");
      const why = e instanceof FlodError ? `${e.code}: ${e.message}` : String(e);
      throw flodError("PARTIAL_WRITE", `${saved} of ${trackIds.length} tracks saved to ${link} (${why})`,
        e instanceof FlodError ? e.details : undefined,
        `${saved} of ${trackIds.length} saved. ${opts.retryFix}`);
    }
    saved += batch.length;
    opts.step(`add ${batch.length}`, "ok");
  }

  // Read back and compare.
  const after = (await deps.port.getPlaylistEntries(playlistId)).map((e) => e.trackId);
  let i = 0;
  while (i < Math.max(after.length, trackIds.length) && after[i] === trackIds[i]) i++;
  if (i < Math.max(after.length, trackIds.length)) {
    const pos = i + 1;
    opts.step("verify", "failed");
    throw flodError("VERIFY_FAILED", `TIDAL shows a different list from position ${pos}`, undefined,
      `Saved, but TIDAL shows a different list from position ${pos}. Check ${link}.`);
  }
  opts.step("verify", "ok");
}
