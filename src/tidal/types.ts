// flod's internal types for TIDAL data. They don't depend on TIDAL's response shapes.
// See docs/designs/flod.md, "Data types".

export interface TrackVersion {
  id: string;
  isrc: string;
  title: string;
  version?: string;
  /** In TIDAL's order; the first is treated as the main artist. */
  artists: { id: string; name: string }[];
  album: {
    id: string;
    title: string;
    albumType?: "ALBUM" | "EP" | "SINGLE";
    releaseDate?: string;
    copyright?: string;
    artistNames: string[];
  };
  durationSeconds: number;
  mediaTags: string[];
  ai?: boolean;
  accessType?: "PUBLIC" | "UNLISTED" | "PRIVATE";
  popularity?: number;
  copyright?: string;
  /** From externalLinks, type TIDAL_SHARING. */
  link?: string;
}

export interface PlaylistSummary {
  id: string;
  name: string;
  description?: string;
  numberOfItems?: number;
  durationSeconds?: number;
  accessType?: string;
  link?: string;
}

export interface PlaylistEntry {
  itemId: string;
  trackId: string;
}

export interface UserInfo {
  id: string;
  country: string;
}
