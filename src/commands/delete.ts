// flod delete preview|apply|undo|list. See docs/designs/implement-a-command-for-deleting.md,
// "Technical Plan" and file 13.

import { addDay, isExpired, newRecord, restoreAccessType, selectPlaylists } from "../core/delete-plan.ts";
import { renderDeleteList, renderDeletePreview, renderDeleteResult, renderUndoResult } from "../core/render.ts";
import type { DeleteRecord } from "../core/types.ts";
import { flodError, FlodError } from "../errors.ts";
import type { Deps } from "./deps.ts";
import { fillPlaylist } from "./fill.ts";
import { playlistId } from "./playlists.ts";

export async function deletePreview(deps: Deps, args: string[], all: boolean): Promise<string> {
  deps.deletes.purge(deps.clock());
  const ids = args.map(playlistId);
  // Links and --all together, or neither: INVALID_INPUT from selectPlaylists, before any TIDAL call.
  if (all === ids.length > 0) selectPlaylists([], ids, all);
  const owned = await deps.port.listMyPlaylists();
  const playlists = selectPlaylists(owned, ids, all);
  const p = deps.deletes.savePreview({ schemaVersion: 1, kind: "delete-preview", createdAt: deps.clock().toISOString(), playlists });
  return renderDeletePreview(p);
}

export async function deleteApply(deps: Deps, id: string | undefined): Promise<string> {
  deps.deletes.purge(deps.clock());
  if (!id) throw flodError("INVALID_INPUT", "give a delete ID", undefined, "flod delete apply <deleteId>");
  // 1–2. The preview first (NOT_FOUND even without a login), then the permission.
  const p = deps.deletes.loadPreview(id);
  deps.auth.requireScopes(["playlists.write"]);

  // 3. The record is on disk before any TIDAL call.
  const r = deps.deletes.loadRecord(p.id) ?? newRecord(p, deps.clock());
  deps.deletes.saveRecord(r);
  const step = (call: string, status: number | string) => {
    r.steps.push({ call, status, at: deps.clock().toISOString() });
    deps.deletes.saveRecord(r);
  };

  // 4. Fresh name, description and visibility. A playlist missing here keeps the preview's data.
  if (r.items.some((x) => x.status === "pending")) {
    const owned = new Map((await deps.port.listMyPlaylists()).map((s) => [s.id, s]));
    for (const it of r.items) {
      const s = it.status === "pending" ? owned.get(it.playlistId) : undefined;
      if (!s) continue;
      it.name = s.name;
      it.description = s.description ?? "";
      if (s.accessType !== undefined) it.accessType = s.accessType;
      if (s.numberOfItems !== undefined) it.numberOfItems = s.numberOfItems;
    }
    deps.deletes.saveRecord(r);
  }

  // 5. Copy, then delete, one playlist at a time.
  const total = r.items.length;
  const deletedCount = () => r.items.filter((x) => x.status === "deleted").length;
  for (const it of r.items) {
    if (it.status !== "pending") continue;
    let call = `read ${it.playlistId}`;
    try {
      if (!it.trackIds) {
        let entries;
        try {
          entries = await deps.port.getPlaylistEntries(it.playlistId);
        } catch (e) {
          if (!(e instanceof FlodError && e.code === "NOT_FOUND")) throw e;
          it.status = "gone";
          step(call, "NOT_FOUND");
          deps.progress(`Already gone: ${it.name}`);
          continue;
        }
        it.trackIds = entries.map((e) => e.trackId);
        step(call, "ok");
      }
      call = `delete ${it.playlistId}`;
      let status = "ok";
      try {
        await deps.port.deletePlaylist(it.playlistId, `${r.id}-${it.playlistId}`);
      } catch (e) {
        // Already gone: the copy is saved, so undo can still restore it.
        if (!(e instanceof FlodError && e.code === "NOT_FOUND")) throw e;
        status = "NOT_FOUND";
      }
      it.status = "deleted";
      r.expiresAt = addDay(deps.clock());
      step(call, status);
      deps.progress(`Deleted ${deletedCount()}/${total}: ${it.name}`);
    } catch (e) {
      step(call, e instanceof FlodError ? e.code : "error");
      const k = deletedCount();
      if (k === 0) throw e;
      const why = e instanceof FlodError ? `${e.code}: ${e.message}` : String(e);
      throw flodError("PARTIAL_WRITE", `${k} of ${total} playlists deleted (${why})`,
        e instanceof FlodError ? e.details : undefined, `Run the same apply again: flod delete apply ${r.id}`);
    }
  }

  // 6. The result.
  return renderDeleteResult(r);
}

export async function deleteUndo(deps: Deps, id: string | undefined): Promise<string> {
  const now = deps.clock();
  deps.deletes.purge(now);
  if (!id) throw flodError("INVALID_INPUT", "give a delete ID", undefined, "flod delete undo <deleteId>");
  // 1. The record (never applied, expired and purged, or already undone: not found).
  const found = deps.deletes.loadRecord(id);
  if (!found || isExpired(found, now)) {
    throw flodError("NOT_FOUND", `no delete "${id}" to undo`, undefined, "Undo works for 24 hours after a delete. Run flod delete list.");
  }
  const r: DeleteRecord = found;
  deps.auth.requireScopes(["playlists.write"]);
  const step = (call: string, status: number | string) => {
    r.steps.push({ call, status, at: deps.clock().toISOString() });
    deps.deletes.saveRecord(r);
  };

  // 3. Recreate each deleted playlist: create once, then fill (repeats kept).
  for (const it of r.items) {
    if (it.status !== "deleted") continue;
    if (!it.restoredId) {
      const created = await deps.port.createPlaylist(it.name, it.description, `${r.id}-undo-${it.playlistId}`, restoreAccessType(it.accessType));
      it.restoredId = created.id;
      step(`create ${it.playlistId}`, "ok");
    }
    await fillPlaylist(deps, it.restoredId, it.trackIds ?? [], {
      onDuplicates: "ADD",
      retryFix: `Run the same undo again: flod delete undo ${r.id}`,
      step,
    });
    it.status = "restored";
    deps.deletes.saveRecord(r);
    deps.progress(`Restored: ${it.name}`);
  }

  // 4. Every deleted playlist is back: this delete is finished.
  deps.deletes.removeRecord(r.id);
  return renderUndoResult(r);
}

export function deleteList(deps: Deps): string {
  const now = deps.clock();
  deps.deletes.purge(now);
  const live = deps.deletes.listRecords().filter((r) => !isExpired(r, now) && r.items.some((x) => x.status === "deleted"));
  return renderDeleteList(live);
}
