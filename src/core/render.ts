// Plain-text output. See docs/designs/flod.md, "Output formats".
// Text from TIDAL is printed as data; pipes and line breaks are escaped so a title can't break the table.

import { formatDelta, formatDuration } from "./format.ts";
import { checkReason } from "./save-plan.ts";
import type { Draft, Match, Preview, Row, Totals } from "./types.ts";
import { versionYear } from "./year.ts";

export { formatDuration } from "./format.ts";

export function playlistLink(id: string): string {
  return `https://tidal.com/browse/playlist/${id}`;
}

function cell(s: string | number | undefined): string {
  return String(s ?? "").replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
}

function claimText(r: Row): string {
  return `${r.claim.artist} – ${r.claim.title}${r.claim.year ? ` (${r.claim.year})` : ""}`;
}

function tidalText(m: Match): string {
  const y = versionYear(m);
  return `${m.title}${y ? ` · ${y}` : ""}`;
}

function line(cols: (string | number | undefined)[]): string {
  return `| ${cols.map(cell).join(" | ")} |`;
}

export const TABLE_HEADER = "| # | Claude | TIDAL | Len | Q | Status | Why | Link |\n|---|---|---|---|---|---|---|---|";

function rowLines(r: Row): string[] {
  if (r.state === "dropped") return [line([`~~${r.n}~~ (dropped)`, claimText(r), "", "", "", "", "", ""])];
  if (!r.match) return [line([r.n, claimText(r), "–", "–", "–", "not_found", "", ""])];
  const m = r.match;
  const status = [r.status, ...r.flags].join(" ");
  const out = [line([r.n, claimText(r), tidalText(m), formatDuration(m.durationSeconds, "m:ss"), m.audioQuality, status, m.reason, m.link])];
  // Ambiguous rows show every alternative; other rows show only an Atmos alternative (output size limits).
  r.alternatives.forEach((a, i) => {
    if (r.status !== "ambiguous" && a.audioQuality !== "atmos") return;
    out.push(line([`${r.n}${"abc"[i]}`, "↳ alt", tidalText(a), formatDuration(a.durationSeconds, "m:ss"), a.audioQuality, "", a.reason, a.link]));
  });
  return out;
}

/**
 * The draft table. With `rows`, only those rows (in playlist order, then dropped ones).
 * Dropped rows are printed only when `showDropped` is set.
 */
export function renderTable(draft: Draft, opts: { rows?: number[]; showDropped?: boolean } = {}): string {
  const byN = new Map(draft.rows.map((r) => [r.n, r]));
  const want = opts.rows ? new Set(opts.rows) : undefined;
  const active = draft.order.map((n) => byN.get(n)!);
  const dropped = draft.rows.filter((r) => r.state === "dropped").sort((a, b) => a.n - b.n);
  const rows = [...active, ...(opts.showDropped || want ? dropped : [])].filter((r) => !want || want.has(r.n));
  return [TABLE_HEADER, ...rows.flatMap(rowLines)].join("\n");
}

export function renderFooter(draft: Draft, t: Totals): string {
  const within = t.withinTolerance ? "within" : "outside";
  const lines = [
    `Total ${formatDuration(t.matchedSeconds, "h:mm:ss")} of ${formatDuration(t.targetSeconds, "h:mm:ss")} (${formatDelta(t.deltaSeconds)}, ${within} ±${formatDuration(draft.toleranceSeconds, "m:ss")}) · ${t.activeCount} active · ${t.ambiguous} ambiguous · ${t.notFound} not found`,
  ];
  const rules = [
    draft.rules.yearMin !== undefined ? `year>=${draft.rules.yearMin}` : "",
    draft.rules.yearMax !== undefined ? `year<=${draft.rules.yearMax}` : "",
  ].filter(Boolean).join(" ");
  lines.push(`Rules: ${rules || "none"} · Quality: ${draft.qualityMode}${draft.notes.length ? ` · Notes: ${draft.notes.join("; ")}` : ""}`);
  const byN = new Map(draft.rows.map((r) => [r.n, r]));
  const active = draft.order.map((n) => byN.get(n)!);
  const check = active.flatMap((r) => {
    const why = checkReason(draft, r);
    return why ? [`${r.n} (${why})`] : [];
  });
  if (check.length) lines.push(`Check these: ${check.join(", ")}`);
  const nf = active.filter((r) => r.status === "not_found").map((r) => `${r.n} ${r.claim.artist} – ${r.claim.title}`);
  if (nf.length) lines.push(`Not found: ${nf.join(", ")}`);
  return lines.join("\n");
}

export function renderPreview(p: Preview, earlierLink?: string): string {
  const lines = [`This will CREATE a new unlisted playlist '${p.name}' with ${p.items.length} tracks, ${formatDuration(p.totals.matchedSeconds, "h:mm:ss")}.`];
  if (earlierLink) lines.push(`An earlier save of this draft exists: ${earlierLink}. This creates another playlist.`);
  const width = String(p.items.length).length;
  p.items.forEach((it, i) => lines.push(`${String(i + 1).padStart(width + 1)}. ${it.artist} – ${it.title} (${formatDuration(it.seconds, "m:ss")})`));
  if (p.checkThese.length) lines.push(`Check these before saving: ${p.checkThese.map((c) => `${c.n} (${c.why})`).join(", ")}`);
  if (p.leftOut.length) lines.push(`Left out: ${p.leftOut.map((c) => `${c.n} (${c.why})`).join(", ")}`);
  lines.push(`Preview ID: ${p.id} — say "save" to apply.`);
  return lines.join("\n");
}
