// Draft, row, preview and totals types. See docs/designs/flod.md, "Data types".

import type { PlaylistEntry, TrackVersion } from "../tidal/types.ts";
import type { AudioQuality, VersionClass } from "./rank-rules.ts";

export interface Candidate {
  artist: string;
  title: string;
  year?: number;
  album?: string;
  note?: string;
}

export type QualityMode = "original-first" | "atmos-first";
export type Status = "matched" | "ambiguous" | "not_found";
export type Flag = "year_conflict" | "rule_broken" | "ai" | "duplicate";

export type Match = TrackVersion & {
  cls: VersionClass;
  audioQuality: AudioQuality;
  evidenceYear?: number;
  evidenceSource?: "release" | "copyright";
  reason: string;
};

export interface Row {
  /** Fixed, never reused. */
  n: number;
  state: "active" | "dropped";
  claim: Candidate;
  status: Status;
  /** null only when status is not_found. */
  match: Match | null;
  /** Up to 3, labelled a, b, c in order. */
  alternatives: Match[];
  /** Every version considered; used to re-rank without new calls. */
  versions: TrackVersion[];
  flags: Flag[];
  /** Set when the owner picked the match with `use`; `quality` then leaves the row alone. */
  chosen?: true;
}

export interface Draft {
  schemaVersion: 1;
  id: string;
  title: string;
  interpretation: string;
  createdAt: string;
  targetSeconds: number;
  toleranceSeconds: 300;
  qualityMode: QualityMode;
  rules: { yearMax?: number; yearMin?: number };
  notes: string[];
  rows: Row[];
  /** Row numbers of active rows, in playlist order. */
  order: number[];
  source?: { playlistId: string; name: string; entries: PlaylistEntry[] };
}

export interface Totals {
  activeCount: number;
  matchedSeconds: number;
  targetSeconds: number;
  deltaSeconds: number;
  withinTolerance: boolean;
  notFound: number;
  ambiguous: number;
  flagged: number;
}

export interface PreviewItem {
  n: number;
  trackId: string;
  artist: string;
  title: string;
  seconds: number;
}

export interface Preview {
  schemaVersion: 1;
  id: string;
  draftId: string;
  draftHash: string;
  createdAt: string;
  name: string;
  description: string;
  trackIds: string[];
  items: PreviewItem[];
  checkThese: { n: number; why: string }[];
  leftOut: { n: number; why: string }[];
  totals: Totals;
}

export interface Journal {
  schemaVersion: 1;
  previewId: string;
  playlistId?: string;
  steps: { call: string; status: number | string; requestId?: string; at: string }[];
}

// Deleting playlists. See docs/designs/implement-a-command-for-deleting.md, "Data types".

export interface DeletePreview {
  schemaVersion: 1;
  kind: "delete-preview";
  id: string;
  /** ISO */
  createdAt: string;
  playlists: { id: string; name: string; numberOfItems?: number; durationSeconds?: number; link: string }[];
}

/**
 * pending:  not deleted yet (trackIds may already be saved)
 * deleted:  deleted on TIDAL, copy saved; undo restores it
 * gone:     TIDAL had no such playlist before flod copied it; nothing to restore
 * restored: undo recreated it as restoredId
 */
export type DeleteItemStatus = "pending" | "deleted" | "gone" | "restored";

export interface DeleteItem {
  playlistId: string;
  name: string;
  /** "" when none */
  description: string;
  /** As TIDAL reported it. */
  accessType?: string;
  /** As TIDAL counted it (includes videos and unavailable items). */
  numberOfItems?: number;
  /** The copy: playlist order, repeats kept. */
  trackIds?: string[];
  status: DeleteItemStatus;
  restoredId?: string;
}

export interface DeleteRecord {
  schemaVersion: 1;
  kind: "delete-record";
  /** = preview id */
  id: string;
  /** When apply first ran. */
  startedAt: string;
  /** 24 h after the latest delete (or after startedAt until something is deleted). */
  expiresAt: string;
  /** Preview order. */
  items: DeleteItem[];
  steps: { call: string; status: number | string; at: string }[];
}
