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
  /** All pages, in playlist order. */
  getPlaylistEntries(id: string): Promise<PlaylistEntry[]>;
  createPlaylist(name: string, description: string, idempotencyKey: string): Promise<PlaylistSummary>;
  /** One call, at most 50 tracks, onDuplicates SKIP. */
  addTracks(id: string, trackIds: string[]): Promise<{ added: number; skipped: string[] }>;
}

export const SEARCH_LIMIT = 10;
export const DETAILS_BATCH = 20;
export const ADD_BATCH = 50;
