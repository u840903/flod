// flod save preview|apply. See docs/designs/flod.md, "Saving" and file 19.

import { buildPlan, hashDraft } from "../core/save-plan.ts";
import { formatDuration } from "../core/format.ts";
import { playlistLink as link, renderPreview } from "../core/render.ts";
import type { Journal } from "../core/types.ts";
import { flodError } from "../errors.ts";
import type { Deps } from "./deps.ts";
import { fillPlaylist } from "./fill.ts";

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

  // 4–6. Read, check the start of the plan, add the rest, read back.
  await fillPlaylist(deps, pid, p.trackIds, { onDuplicates: "SKIP", retryFix: `Run the same apply again: flod save apply ${p.id}`, step });
  return `Saved: ${link(pid)} — ${p.trackIds.length} tracks, ${formatDuration(p.totals.matchedSeconds, "h:mm:ss")}`;
}
