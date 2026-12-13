// Plain-text output. See docs/designs/flod.md, "Output formats".
// Text from TIDAL is printed as data; pipes and line breaks are escaped so a title can't break the table.

import { formatDelta, formatDuration } from "./format.ts";
import { checkReason } from "./save-plan.ts";
import type { DeletePreview, DeleteRecord, Draft, Match, Preview, Row, Totals } from "./types.ts";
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

// Deleting playlists. See docs/designs/implement-a-command-for-deleting.md, "Preview", "Apply", "Undo" and "List".

/** `D Mon HH:MM`, for example `14 Dec 21:40`, in the given time zone (the system zone when undefined). */
export function localTime(iso: string, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone })
    .formatToParts(new Date(iso));
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("hour")}:${get("minute")}`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const names = (xs: { name: string }[]) => xs.map((x) => cell(x.name)).join(", ");

export function renderDeletePreview(p: DeletePreview): string {
  const n = p.playlists.length;
  return [
    `This will DELETE ${count(n, "playlist", "playlists")} from TIDAL. TIDAL can't undo this; flod can recreate ${n === 1 ? "it as a new playlist" : "them as new playlists"} for 24 hours (flod delete undo).`,
    "| # | Name | Tracks | Length | Link |",
    "|---|---|---|---|---|",
    ...p.playlists.map((x, i) => line([i + 1, x.name, x.numberOfItems ?? "?", x.durationSeconds !== undefined ? formatDuration(x.durationSeconds, "h:mm:ss") : "?", x.link])),
    `Delete ID: ${p.id} — say "delete" to apply.`,
  ].join("\n");
}

export function renderDeleteResult(r: DeleteRecord, timeZone?: string): string {
  const deleted = r.items.filter((x) => x.status === "deleted" || x.status === "restored");
  const gone = r.items.filter((x) => x.status === "gone");
  const lines = [deleted.length ? `Deleted ${count(deleted.length, "playlist", "playlists")}: ${names(deleted)}` : "Deleted 0 playlists."];
  if (gone.length) lines.push(`Already gone: ${names(gone)}`);
  if (deleted.length) lines.push(`Undo until ${localTime(r.expiresAt, timeZone)}: flod delete undo ${r.id}`);
  return lines.join("\n");
}

export function renderUndoResult(r: DeleteRecord): string {
  const restored = r.items.filter((x) => x.status === "restored");
  const lines: string[] = [];
  if (restored.length) {
    lines.push(`Restored ${count(restored.length, "playlist", "playlists")} as new playlists:`);
    for (const x of restored) lines.push(`${cell(x.name)} → ${playlistLink(x.restoredId ?? "")} (${count(x.trackIds?.length ?? 0, "track", "tracks")})`);
    lines.push("New links: the old links and followers can't come back.");
    for (const x of restored) if (x.accessType === "PRIVATE") lines.push(`${cell(x.name)}: was private; restored as unlisted.`);
    for (const x of restored) {
      const missing = (x.numberOfItems ?? 0) - (x.trackIds?.length ?? 0);
      if (missing > 0) lines.push(`${cell(x.name)}: ${missing} item(s) not restored (videos or tracks TIDAL no longer offers).`);
    }
  } else {
    lines.push("Nothing was deleted, so nothing was restored.");
  }
  const pending = r.items.filter((x) => x.status === "pending");
  const gone = r.items.filter((x) => x.status === "gone");
  if (pending.length) lines.push(`Not deleted, still on TIDAL: ${names(pending)}`);
  if (gone.length) lines.push(`Already gone before the delete: ${names(gone)}`);
  return lines.join("\n");
}

export function renderDeleteList(records: DeleteRecord[], timeZone?: string): string {
  if (!records.length) return "Nothing to undo.";
  return records.map((r) => {
    const deleted = r.items.filter((x) => x.status === "deleted");
    return `${r.id} · ${localTime(r.startedAt, timeZone)} · ${deleted.length} deleted: ${names(deleted)} · undo until ${localTime(r.expiresAt, timeZone)}`;
  }).join("\n");
}
