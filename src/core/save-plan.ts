// The save plan and its checks. See docs/designs/flod.md, "Saving" and file 43.

import { createHash } from "node:crypto";
import { flodError } from "../errors.ts";
import { duplicateOf, ruleYear } from "./draft.ts";
import { formatDuration } from "./format.ts";
import { plannedRows, totals } from "./totals.ts";
import type { Draft, Preview, Row } from "./types.ts";

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  }
  return v;
}

/** SHA-256 of the draft's JSON with object keys sorted. */
export function hashDraft(draft: Draft): string {
  return createHash("sha256").update(JSON.stringify(sortKeys(draft))).digest("hex");
}

/** Why a row needs a look, or undefined. Used by the footer and the preview. */
export function checkReason(draft: Draft, row: Row): string | undefined {
  const parts: string[] = [];
  if (row.status === "ambiguous" && row.match) parts.push(`ambiguous: ${row.match.reason}`);
  for (const f of row.flags) {
    if (f === "year_conflict") parts.push(`year_conflict: Claude ${row.claim.year}, TIDAL ${row.match?.evidenceYear}`);
    if (f === "rule_broken") {
      const r = draft.rules;
      const rule = [r.yearMin !== undefined ? `year>=${r.yearMin}` : "", r.yearMax !== undefined ? `year<=${r.yearMax}` : ""].filter(Boolean).join(" ");
      parts.push(`rule_broken: ${ruleYear(row)} vs ${rule}`);
    }
    if (f === "ai") parts.push("ai: TIDAL marks this track as AI-made");
  }
  return parts.length ? parts.join("; ") : undefined;
}

export function buildPlan(draft: Draft, createdAt: string, name?: string): Omit<Preview, "id"> {
  const planned = plannedRows(draft);
  const t = totals(draft);
  const items = planned.map((r) => ({
    n: r.n,
    trackId: r.match!.id,
    artist: r.match!.artists[0]?.name ?? r.claim.artist,
    title: r.match!.title,
    seconds: r.match!.durationSeconds,
  }));
  const checkThese = planned.flatMap((r) => {
    const why = checkReason(draft, r);
    return why ? [{ n: r.n, why }] : [];
  });
  const byN = new Map(draft.rows.map((r) => [r.n, r]));
  const leftOut = draft.order.flatMap((n) => {
    const r = byN.get(n)!;
    if (r.status === "not_found") return [{ n, why: "not found" }];
    if (r.flags.includes("duplicate")) return [{ n, why: `duplicate of ${duplicateOf(draft, n)}` }];
    return [];
  });
  return {
    schemaVersion: 1,
    draftId: draft.id,
    draftHash: hashDraft(draft),
    createdAt,
    name: (name ?? draft.title).slice(0, 250),
    description: `Made with flod · ${items.length} tracks · ${formatDuration(t.matchedSeconds, "h:mm:ss")}`,
    trackIds: items.map((i) => i.trackId),
    items,
    checkThese,
    leftOut,
    totals: t,
  };
}

/** The tracks still to add. Throws PLAYLIST_CHANGED unless the playlist holds exactly the start of the plan. */
export function remaining(planIds: string[], currentIds: string[]): string[] {
  const ok = currentIds.length <= planIds.length && currentIds.every((id, i) => planIds[i] === id);
  if (!ok) {
    const at = currentIds.findIndex((id, i) => planIds[i] !== id);
    throw flodError("PLAYLIST_CHANGED", `the playlist differs from the plan at position ${at + 1}`);
  }
  return planIds.slice(currentIds.length);
}
