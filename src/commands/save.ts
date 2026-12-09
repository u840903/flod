// flod save preview|apply. See docs/designs/flod.md, "Saving" and file 19.

import { buildPlan, hashDraft, remaining } from "../core/save-plan.ts";
import { formatDuration } from "../core/format.ts";
import { renderPreview } from "../core/render.ts";
import type { Journal } from "../core/types.ts";
import { flodError, FlodError } from "../errors.ts";
import { ADD_BATCH } from "../tidal/port.ts";
import type { Deps } from "./deps.ts";

const link = (id: string) => `https://tidal.com/browse/playlist/${id}`;

export function savePreview(deps: Deps, id: string | undefined, name: string | undefined): string {
  if (!id) throw flodError("INVALID_INPUT", "give a draft ID", undefined, "flod save preview <id>");
  const d = deps.drafts.loadDraft(id);
  const plan = buildPlan(d, deps.clock().toISOString(), name);
  if (plan.trackIds.length === 0) throw flodError("INVALID_INPUT", "the draft has no tracks to save", undefined, "Match some candidates first.");
  const earlier = deps.previews.previewsForDraft(d.id).map((x) => x.journal.playlistId).filter((x): x is string => !!x).at(-1);
  const p = deps.previews.savePreview(plan);
  return renderPreview(p, earlier ? link(earlier) : undefined);
}

export async function saveApply(deps: Deps, previewId: string | undefined): Promise<string> {
  if (!previewId) throw flodError("INVALID_INPUT", "give a preview ID", undefined, "flod save apply <previewId>");
  // 1. The preview must still match its draft.
  const p = deps.previews.loadPreview(previewId);
  const d = deps.drafts.loadDraft(p.draftId);
  if (hashDraft(d) !== p.draftHash) throw flodError("PREVIEW_STALE", "the draft changed after this preview");
  deps.auth.requireScopes(["playlists.write"]);

  // 2–3. Journal; create once.
  const j: Journal = deps.previews.loadJournal(p.id);
  const step = (call: string, status: number | string) => {
    j.steps.push({ call, status, at: deps.clock().toISOString() });
    deps.previews.saveJournal(j);
  };
  if (!j.playlistId) {
    const created = await deps.port.createPlaylist(p.name, p.description, p.id);
    j.playlistId = created.id;
    step("create", "ok");
  }
  const pid = j.playlistId;

  // 4. The playlist must hold the start of the plan.
  const current = (await deps.port.getPlaylistEntries(pid)).map((e) => e.trackId);
  const todo = remaining(p.trackIds, current);

  // 5. Add the rest in order, 50 per call.
  let saved = current.length;
  for (let i = 0; i < todo.length; i += ADD_BATCH) {
    const batch = todo.slice(i, i + ADD_BATCH);
    try {
      await deps.port.addTracks(pid, batch);
    } catch (e) {
      step(`add ${batch.length}`, e instanceof FlodError ? e.code : "error");
      const why = e instanceof FlodError ? `${e.code}: ${e.message}` : String(e);
      throw flodError("PARTIAL_WRITE", `${saved} of ${p.trackIds.length} tracks saved to ${link(pid)} (${why})`,
        e instanceof FlodError ? e.details : undefined,
        `${saved} of ${p.trackIds.length} saved. Run the same apply again: flod save apply ${p.id}`);
    }
    saved += batch.length;
    step(`add ${batch.length}`, "ok");
  }

  // 6. Read back and compare.
  const after = (await deps.port.getPlaylistEntries(pid)).map((e) => e.trackId);
  let i = 0;
  while (i < Math.max(after.length, p.trackIds.length) && after[i] === p.trackIds[i]) i++;
  if (i < Math.max(after.length, p.trackIds.length)) {
    const pos = i + 1;
    step("verify", "failed");
    throw flodError("VERIFY_FAILED", `TIDAL shows a different list from position ${pos}`, undefined,
      `Saved, but TIDAL shows a different list from position ${pos}. Check ${link(pid)}.`);
  }
  step("verify", "ok");
  return `Saved: ${link(pid)} — ${p.trackIds.length} tracks, ${formatDuration(p.totals.matchedSeconds, "h:mm:ss")}`;
}
