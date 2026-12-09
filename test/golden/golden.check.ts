// Scores version choice on the golden list. Not part of npm test. See docs/designs/flod.md, file 57.
// A hit: the pick is the expected track, on the expected album, or the same recording (same ISRC).
//   npm run golden            score, print misses, exit 1 below 40/50
//   npm run golden -- --all   also print hits

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureKey } from "../../scripts/record-fixtures.ts";
import { rankVersions } from "../../src/core/rank.ts";
import type { QualityMode } from "../../src/core/types.ts";
import { tracksFromDocument } from "../../src/tidal/adapter.ts";
import { SEARCH_LIMIT } from "../../src/tidal/port.ts";
import type { TrackVersion } from "../../src/tidal/types.ts";

export interface GoldenEntry {
  artist: string;
  title: string;
  year: number;
  album?: string;
  category: string;
  expectAlbumTitle: string;
  expectTrackId: string;
  expectAlbumId: string;
  checkedBy: "owner" | "claude" | "pending";
  /** Other track IDs the owner accepted. */
  alsoAccept?: string[];
  note?: string;
}

export const PASS_MARK = 40;
const FIXTURES = join(import.meta.dirname, "..", "fixtures", "search");

export function loadGolden(): GoldenEntry[] {
  return JSON.parse(readFileSync(join(import.meta.dirname, "golden-50.json"), "utf8")) as GoldenEntry[];
}

function versionsFor(e: GoldenEntry): { top: TrackVersion[]; all: Map<string, TrackVersion> } {
  const f = JSON.parse(readFileSync(join(FIXTURES, `${fixtureKey(e.artist, e.title)}.json`), "utf8"));
  const ids: string[] = (f.search.data[0]?.relationships?.tracks?.data ?? []).map((x: { id: string }) => x.id);
  const all = new Map<string, TrackVersion>(f.details.flatMap((d: never) => tracksFromDocument(d)).map((t: TrackVersion) => [t.id, t]));
  return { top: ids.slice(0, SEARCH_LIMIT).map((i) => all.get(i)).filter((x): x is TrackVersion => !!x), all };
}

export function score(mode: QualityMode = "original-first") {
  return loadGolden().map((e) => {
    const { top, all } = versionsFor(e);
    const expected = all.get(e.expectTrackId);
    const r = rankVersions({ artist: e.artist, title: e.title, year: e.year, ...(e.album ? { album: e.album } : {}) }, top, mode);
    const m = r.match;
    const hit = !!m && (m.id === e.expectTrackId || (e.alsoAccept ?? []).includes(m.id) || (!!e.expectAlbumId && m.album.id === e.expectAlbumId) || (!!expected && m.isrc === expected.isrc));
    const reachable = top.some((t) => t.id === e.expectTrackId || (expected && t.isrc === expected.isrc));
    return { e, r, hit, expected, reachable };
  });
}

if (import.meta.main) {
  const showAll = process.argv.includes("--all");
  const results = score();
  for (const { e, r, hit, expected, reachable } of results) {
    if (hit && !showAll) continue;
    const m = r.match;
    console.log(`${hit ? "HIT " : "MISS"} [${e.category}] ${e.artist} – ${e.title} (${e.year})${e.checkedBy === "pending" ? " (pending)" : ""}`);
    console.log(`     flod: ${r.status}${m ? ` · ${m.title} · ${m.album.title} · ${m.reason}` : ""}`);
    if (!hit) {
      console.log(`     want: ${expected ? `${expected.title} · ${expected.album.title}` : `track ${e.expectTrackId || "(none set)"}`}${reachable ? "" : " — not among the 10 results flod reads"}`);
    }
  }
  const hits = results.filter((x) => x.hit).length;
  const pending = results.filter((x) => x.e.checkedBy === "pending").length;
  console.log(`\nScore: ${hits}/${results.length} (pass mark ${PASS_MARK}). Pending owner check: ${pending}.`);
  process.exitCode = hits >= PASS_MARK ? 0 : 1;
}
