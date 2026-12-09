import type { TrackVersion } from "../../src/tidal/types.ts";

let next = 1;

/** A TrackVersion with sensible defaults: an original album track by "Space". */
export function v(over: Partial<Omit<TrackVersion, "album">> & { album?: Partial<TrackVersion["album"]> } = {}): TrackVersion {
  const id = over.id ?? `t${next++}`;
  const { album, ...rest } = over;
  return {
    id,
    isrc: `ISRC-${id}`,
    title: "Magic Fly",
    artists: [{ id: "a1", name: "Space" }],
    durationSeconds: 243,
    mediaTags: ["LOSSLESS"],
    accessType: "PUBLIC",
    link: `https://tidal.com/browse/track/${id}`,
    ...rest,
    album: { id: `al-${id}`, title: "Magic Fly", albumType: "ALBUM", releaseDate: "1977-01-01", artistNames: ["Space"], ...album },
  };
}
