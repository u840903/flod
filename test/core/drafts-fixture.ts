import { addRows, newDraft } from "../../src/core/draft.ts";
import type { Draft } from "../../src/core/types.ts";
import { v } from "./factory.ts";

/** A draft with 4 rows: 1 and 2 matched, 3 not found, 4 with an Atmos alternative. */
export function sampleDraft(): Draft {
  const d = newDraft({ id: "abc123", title: "70s French Electro", interpretation: "French electronic, 1970s", createdAt: "2026-12-09T00:00:00Z" });
  return addRows(d, [
    { claim: { artist: "Space", title: "Magic Fly", year: 1977 }, versions: [v({ id: "mf", isrc: "MF" }), v({ id: "mf-best", isrc: "MF2", album: { title: "Best of Space" } })] },
    { claim: { artist: "Cerrone", title: "Supernature", year: 1977 }, versions: [v({ id: "sn", isrc: "SN", title: "Supernature", artists: [{ id: "c", name: "Cerrone" }], durationSeconds: 621, album: { title: "Supernature", artistNames: ["Cerrone"] } })] },
    { claim: { artist: "Didier Marouani", title: "X", year: 1978 }, versions: [] },
    {
      claim: { artist: "Jean-Michel Jarre", title: "Oxygène (Part IV)", year: 1976 },
      versions: [
        v({ id: "ox", isrc: "OX", title: "Oxygène, Pt. 4", artists: [{ id: "j", name: "Jean-Michel Jarre" }], durationSeconds: 248, album: { title: "Oxygène", releaseDate: "1976-12-05", artistNames: ["Jean-Michel Jarre"] }, copyright: "℗ 1976 Disques Dreyfus" }),
        v({ id: "ox-atmos", isrc: "OXA", title: "Oxygène, Pt. 4 (2016 Remaster)", artists: [{ id: "j", name: "Jean-Michel Jarre" }], mediaTags: ["DOLBY_ATMOS"], album: { title: "Oxygène", releaseDate: "1976-12-05", artistNames: ["Jean-Michel Jarre"] } }),
      ],
    },
  ]).draft;
}
