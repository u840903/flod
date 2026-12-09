// Classifies one version. See docs/designs/flod.md, "Version choice".

import type { TrackVersion } from "../tidal/types.ts";
import type { Candidate } from "./types.ts";
import { fold, hasPhrase, normArtist, similarity } from "./normalize.ts";
import { CLASS_RULES, QUALITY_TAGS, THRESHOLDS, type AudioQuality, type ClassRule, type Field, type VersionClass } from "./rank-rules.ts";

export function audioQuality(mediaTags: string[]): AudioQuality {
  for (const [tag, q] of QUALITY_TAGS) if (mediaTags.includes(tag)) return q;
  return "unknown";
}

export function artistMatches(claimArtist: string, v: TrackVersion): boolean {
  const first = v.artists[0]?.name;
  return first !== undefined && similarity(normArtist(claimArtist), normArtist(first)) >= THRESHOLDS.artist;
}

function fieldText(v: TrackVersion, f: Field): string {
  if (f === "title") return fold(v.title);
  if (f === "version") return fold(v.version ?? "");
  return fold(v.album.title);
}

function keywordHit(rule: ClassRule, v: TrackVersion): string | undefined {
  for (const f of rule.fields) {
    let text = fieldText(v, f);
    for (const e of rule.except ?? []) text = ` ${text} `.split(` ${fold(e)} `).join(" ").trim();
    const kw = rule.keywords.find((k) => hasPhrase(text, fold(k)));
    if (kw) return `"${kw}" in ${f}`;
  }
  return undefined;
}

function ruleHit(rule: ClassRule, v: TrackVersion): string | undefined {
  const kw = keywordHit(rule, v);
  if (kw) return kw;
  if (rule.albumArtists) {
    const a = v.album.artistNames.map(fold).find((n) => rule.albumArtists!.includes(n));
    if (a) return `album artist ${a}`;
  }
  if (rule.albumTypes && v.album.albumType && rule.albumTypes.includes(v.album.albumType)) {
    return `album type ${v.album.albumType}`;
  }
  return undefined;
}

export function classify(v: TrackVersion, claim: Candidate): { cls: VersionClass; audioQuality: AudioQuality; evidence: string[] } {
  const q = audioQuality(v.mediaTags);
  for (const rule of CLASS_RULES) {
    if (rule.cls === "cover" && !artistMatches(claim.artist, v)) return { cls: "cover", audioQuality: q, evidence: ["different artist"] };
    const hit = ruleHit(rule, v);
    if (hit) return { cls: rule.cls, audioQuality: q, evidence: [hit] };
  }
  return { cls: "original", audioQuality: q, evidence: [] };
}
