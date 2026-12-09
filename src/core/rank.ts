// Filters, classifies, sorts and picks. See docs/designs/flod.md, "Version choice".

import type { TrackVersion } from "../tidal/types.ts";
import { artistMatches, classify } from "./classify.ts";
import { normTitle, similarity, titleMatches } from "./normalize.ts";
import { AUTO_ORDER, MAX_ALTERNATIVES, NEVER_AUTO, QUALITY_ORDER, THRESHOLDS, type VersionClass } from "./rank-rules.ts";
import type { Candidate, Match, QualityMode, Status } from "./types.ts";
import { evidenceYear, versionYear } from "./year.ts";

export interface RankResult {
  status: Status;
  match: Match | null;
  alternatives: Match[];
}

interface Scored {
  m: Match;
  year?: number;
  auto: boolean;
  fits: boolean;
  hint: boolean;
}

const CLASS_ORDER: VersionClass[] = [...AUTO_ORDER, ...NEVER_AUTO];

/** Steps 3 (filter) of "Matching": same artist, same title, playable. Duplicate IDs are removed. */
export function filterVersions(claim: Candidate, versions: TrackVersion[]): TrackVersion[] {
  const seen = new Set<string>();
  return versions.filter((v) => {
    if (seen.has(v.id)) return false;
    seen.add(v.id);
    return (v.accessType === undefined || v.accessType === "PUBLIC")
      && artistMatches(claim.artist, v)
      && titleMatches(claim.title, v.title, THRESHOLDS.title);
  });
}

function reasonFor(m: Omit<Match, "reason">, year: number | undefined, evidence: string[]): string {
  const kind = m.album.albumType ? m.album.albumType.toLowerCase() : "album";
  const p = /(?:℗|\(P\))\s*(\d{4})/.exec(m.copyright ?? "")?.[1];
  const where = `${kind} ${year ?? "?"}${p && Number(p) !== year ? ` (℗${p})` : ""}`;
  const why = evidence.length ? `, ${evidence[0]}` : "";
  return m.cls === "original" ? `original ${where}` : `${m.cls}: ${where}${why}`;
}

function toMatch(v: TrackVersion, claim: Candidate, all: TrackVersion[]): { m: Match; year?: number } {
  const c = classify(v, claim);
  const ev = evidenceYear(v, all);
  const year = versionYear(v);
  const base = {
    ...v,
    cls: c.cls,
    audioQuality: c.audioQuality,
    ...(ev.year !== undefined ? { evidenceYear: ev.year, evidenceSource: ev.source! } : {}),
  };
  return { m: { ...base, reason: reasonFor(base, year, c.evidence) }, year };
}

function compare(mode: QualityMode) {
  return (a: Scored, b: Scored): number => {
    const keys: [number, number][] = [
      [a.auto ? 0 : 1, b.auto ? 0 : 1],
      // Not in the first design: a version from far after the song's era (e.g. a 2017 re-recording
      // with no keyword) is tried only after versions that fit. M0 fixtures, Kraftwerk "The Robots".
      [a.fits ? 0 : 1, b.fits ? 0 : 1],
      ...(mode === "atmos-first" ? [[a.m.audioQuality === "atmos" ? 0 : 1, b.m.audioQuality === "atmos" ? 0 : 1] as [number, number]] : []),
      [CLASS_ORDER.indexOf(a.m.cls), CLASS_ORDER.indexOf(b.m.cls)],
      [a.hint ? 0 : 1, b.hint ? 0 : 1],
      [QUALITY_ORDER.indexOf(a.m.audioQuality), QUALITY_ORDER.indexOf(b.m.audioQuality)],
      [a.m.album.releaseDate ? Date.parse(a.m.album.releaseDate) : Infinity, b.m.album.releaseDate ? Date.parse(b.m.album.releaseDate) : Infinity],
      [-(a.m.popularity ?? 0), -(b.m.popularity ?? 0)],
    ];
    for (const [x, y] of keys) if (x !== y) return x < y ? -1 : 1;
    return 0;
  };
}

function isAmbiguousPair(a: Scored, b: Scored | undefined): boolean {
  if (!b || !b.auto) return false;
  if (a.m.cls !== b.m.cls || a.m.audioQuality !== b.m.audioQuality) return false;
  if (a.m.album.id === b.m.album.id || a.m.isrc === b.m.isrc) return false;
  if (a.hint !== b.hint) return false;
  if (a.year === undefined || b.year === undefined) return false;
  return Math.abs(a.year - b.year) > THRESHOLDS.ambiguousYears;
}

export function rankVersions(claim: Candidate, versions: TrackVersion[], mode: QualityMode): RankResult {
  const kept = filterVersions(claim, versions);
  if (kept.length === 0) return { status: "not_found", match: null, alternatives: [] };

  const raw = kept.map((v) => ({ ...toMatch(v, claim, kept), v }));
  const autoYears = raw.filter((r) => !r.v.ai && AUTO_ORDER.includes(r.m.cls)).map((r) => r.year).filter((y): y is number => y !== undefined);
  const refYear = claim.year ?? (autoYears.length ? Math.min(...autoYears) : undefined);
  const albumHint = claim.album ? normTitle(claim.album) : undefined;

  const scored: Scored[] = raw.map(({ m, year }) => {
    const hint = albumHint !== undefined && similarity(albumHint, normTitle(m.album.title)) >= THRESHOLDS.album;
    return {
      m,
      ...(year !== undefined ? { year } : {}),
      auto: !m.ai && AUTO_ORDER.includes(m.cls),
      // The album Claude named always fits.
      fits: hint || refYear === undefined || year === undefined || year <= refYear + THRESHOLDS.eraYears,
      hint,
    };
  });
  scored.sort(compare(mode));

  const top = scored[0]!;
  // Alternatives skip versions that repeat a recording already offered (same ISRC and audio quality).
  const offered = new Set([`${top.m.isrc}|${top.m.audioQuality}`]);
  const distinct = scored.slice(1).filter((s) => {
    const k = `${s.m.isrc}|${s.m.audioQuality}`;
    if (offered.has(k)) return false;
    offered.add(k);
    return true;
  });
  const alternatives = distinct.slice(0, 2).map((s) => s.m);
  const bestAtmos = distinct.find((s) => s.m.audioQuality === "atmos");
  if (bestAtmos && !alternatives.includes(bestAtmos.m)) alternatives.push(bestAtmos.m);

  let status: Status = "matched";
  let match = top.m;
  if (!top.auto) {
    status = "ambiguous";
    match = { ...top.m, reason: `only ${top.m.ai ? "AI" : top.m.cls} versions found` };
  } else if (isAmbiguousPair(top, scored[1])) {
    status = "ambiguous";
    match = { ...top.m, reason: `two ${top.m.cls} versions, ${top.year} and ${scored[1]!.year}` };
  }
  return { status, match, alternatives: alternatives.slice(0, MAX_ALTERNATIVES) };
}
