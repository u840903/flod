// Choosing playlists to delete, and the delete record's expiry. Pure.
// See docs/designs/implement-a-command-for-deleting.md, "Preview" and file 9.

import { flodError } from "../errors.ts";
import type { PlaylistSummary } from "../tidal/types.ts";
import { playlistLink } from "./render.ts";
import type { DeletePreview, DeleteRecord } from "./types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The playlists a delete preview lists: the given IDs in order (repeats removed, first kept),
 * or with `all` every owned playlist in listing order. Refuses IDs the user doesn't own.
 */
export function selectPlaylists(owned: PlaylistSummary[], ids: string[], all: boolean): DeletePreview["playlists"] {
  if (all && ids.length) throw flodError("INVALID_INPUT", "give playlist links or --all, not both", undefined, "flod delete preview <link|id>… | --all");
  if (!all && !ids.length) throw flodError("INVALID_INPUT", "give playlist links or IDs, or --all", undefined, "flod delete preview <link|id>… | --all");
  const byId = new Map(owned.map((p) => [p.id, p]));
  let chosen: PlaylistSummary[];
  if (all) {
    chosen = owned;
  } else {
    const unique = [...new Set(ids)];
    const notOwned = unique.filter((id) => !byId.has(id));
    if (notOwned.length) {
      throw flodError("NOT_OWNER", `not one of your playlists: ${notOwned.join(", ")}`, undefined,
        "flod deletes only playlists you made. Check the link with flod playlists.");
    }
    chosen = unique.map((id) => byId.get(id)!);
  }
  if (!chosen.length) throw flodError("INVALID_INPUT", "you have no playlists to delete");
  return chosen.map((p) => ({
    id: p.id,
    name: p.name,
    ...(p.numberOfItems !== undefined ? { numberOfItems: p.numberOfItems } : {}),
    ...(p.durationSeconds !== undefined ? { durationSeconds: p.durationSeconds } : {}),
    link: p.link ?? playlistLink(p.id),
  }));
}

/** ISO time 24 hours after d. */
export function addDay(d: Date): string {
  return new Date(d.getTime() + DAY_MS).toISOString();
}

/** A fresh record for a preview: every item pending, nothing deleted yet. */
export function newRecord(preview: DeletePreview, now: Date): DeleteRecord {
  return {
    schemaVersion: 1,
    kind: "delete-record",
    id: preview.id,
    startedAt: now.toISOString(),
    expiresAt: addDay(now),
    items: preview.playlists.map((p) => ({ playlistId: p.id, name: p.name, description: "", status: "pending" })),
    steps: [],
  };
}

export function isExpired(r: DeleteRecord, now: Date): boolean {
  return now.getTime() > Date.parse(r.expiresAt);
}

/** TIDAL's create call accepts only PUBLIC or UNLISTED; anything else (PRIVATE) comes back UNLISTED. */
export function restoreAccessType(a?: string): "PUBLIC" | "UNLISTED" {
  return a === "PUBLIC" ? "PUBLIC" : "UNLISTED";
}
