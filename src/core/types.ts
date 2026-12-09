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
