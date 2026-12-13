// The interface between flod's commands and TIDAL. Every method returns a value or throws a FlodError.

import type { PlaylistEntry, PlaylistSummary, TrackVersion, UserInfo } from "./types.ts";

export interface TidalPort {
  getMe(): Promise<UserInfo>;
  /** The first 10 track IDs of the first search page. */
  searchTrackIds(query: string): Promise<string[]>;
  /** Details for the given IDs, in groups of 20, in the order asked. Tracks without an album are left out. */
  getTracks(ids: string[]): Promise<TrackVersion[]>;
  /** All pages. */
  listMyPlaylists(): Promise<PlaylistSummary[]>;
  /** All pages, in playlist order. Throws INTERNAL if the playlist has more pages than flod reads. */
  getPlaylistEntries(id: string): Promise<PlaylistEntry[]>;
  /** accessType defaults to UNLISTED. */
  createPlaylist(name: string, description: string, idempotencyKey: string, accessType?: "PUBLIC" | "UNLISTED"): Promise<PlaylistSummary>;
  /** One call, at most 50 tracks; onDuplicates defaults to SKIP. */
  addTracks(id: string, trackIds: string[], onDuplicates?: "SKIP" | "ADD"): Promise<{ added: number; skipped: string[] }>;
  /** Deletes a whole playlist. Any 2xx is success, with or without a body. */
  deletePlaylist(id: string, idempotencyKey: string): Promise<void>;
}

export const SEARCH_LIMIT = 10;
export const DETAILS_BATCH = 20;
export const ADD_BATCH = 50;
