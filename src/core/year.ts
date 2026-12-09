// Years. See docs/designs/flod.md, "Version choice" → "Year".

import type { TrackVersion } from "../tidal/types.ts";
import { THRESHOLDS } from "./rank-rules.ts";

const P_YEAR = /(?:℗|\(P\))\s*(\d{4})/;

export function phonogramYear(copyright: string | undefined): number | undefined {
  const m = P_YEAR.exec(copyright ?? "");
  return m ? Number(m[1]) : undefined;
}

export function releaseYear(v: TrackVersion): number | undefined {
  const y = Number(v.album.releaseDate?.slice(0, 4));
  return Number.isFinite(y) && y > 1800 ? y : undefined;
}

/** The earliest of the album's release year and the track's ℗ year. TIDAL keeps original dates on most remasters (M0). */
export function versionYear(v: TrackVersion): number | undefined {
  const ys = [releaseYear(v), phonogramYear(v.copyright)].filter((y): y is number => y !== undefined);
  return ys.length ? Math.min(...ys) : undefined;
}

/** The earliest release year among versions with the pick's ISRC, and the pick's ℗ year. */
export function evidenceYear(pick: TrackVersion, versions: TrackVersion[]): { year?: number; source?: "release" | "copyright" } {
  const releases = versions.filter((v) => v.isrc === pick.isrc).map(releaseYear).filter((y): y is number => y !== undefined);
  const r = releases.length ? Math.min(...releases) : undefined;
  const p = phonogramYear(pick.copyright);
  if (r === undefined && p === undefined) return {};
  if (p !== undefined && (r === undefined || p < r)) return { year: p, source: "copyright" };
  return { year: r!, source: "release" };
}

/** True only when the evidence year is more than 2 years earlier than the claimed year. Later years are normal (reissues). */
export function isYearConflict(claimYear: number | undefined, evidence: number | undefined): boolean {
  return claimYear !== undefined && evidence !== undefined && claimYear - evidence > THRESHOLDS.yearConflictYears;
}
