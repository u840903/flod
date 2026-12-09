// flod draft new|list|show|edit. See docs/designs/flod.md, file 16.

import { applyOps } from "../core/draft.ts";
import { formatDuration } from "../core/format.ts";
import { renderFooter, renderTable } from "../core/render.ts";
import { totals } from "../core/totals.ts";
import type { Draft, QualityMode } from "../core/types.ts";
import { flodError } from "../errors.ts";
import type { Deps } from "./deps.ts";

export function tableAndFooter(d: Draft, rows?: number[]): string {
  return `${renderTable(d, rows ? { rows } : { showDropped: true })}\n\n${renderFooter(d, totals(d))}`;
}

export function parseQuality(q: string | undefined): QualityMode | undefined {
  if (q === undefined) return undefined;
  if (q !== "original-first" && q !== "atmos-first") throw flodError("INVALID_INPUT", `--quality must be original-first or atmos-first, not "${q}"`, undefined, "Use --quality original-first or --quality atmos-first.");
  return q;
}

export function draftNew(deps: Deps, o: { title?: string; interpretation?: string; target?: string; quality?: string }): string {
  if (!o.title?.trim()) throw flodError("INVALID_INPUT", "--title is required", undefined, "Give --title \"<title>\".");
  if (!o.interpretation?.trim()) throw flodError("INVALID_INPUT", "--interpretation is required", undefined, "Give --interpretation \"<2–4 lines>\".");
  let targetSeconds: number | undefined;
  if (o.target !== undefined) {
    const m = Number(o.target);
    if (!Number.isInteger(m) || m < 30 || m > 600) throw flodError("INVALID_INPUT", `--target must be whole minutes from 30 to 600, not "${o.target}"`, undefined, "For example --target 120.");
    targetSeconds = m * 60;
  }
  const quality = parseQuality(o.quality);
  const d = deps.drafts.createDraft({
    title: o.title.trim().slice(0, 250),
    interpretation: o.interpretation.trim(),
    createdAt: deps.clock().toISOString(),
    ...(targetSeconds !== undefined ? { targetSeconds } : {}),
    ...(quality ? { qualityMode: quality } : {}),
  });
  return `Draft ${d.id} created: "${d.title}", target ${formatDuration(d.targetSeconds, "h:mm:ss")}, quality ${d.qualityMode}`;
}

export function draftList(deps: Deps): string {
  const ds = deps.drafts.listDrafts();
  if (!ds.length) return "No drafts yet.";
  return [
    "| ID | Title | Active | Total | Created |",
    "|---|---|---|---|---|",
    ...ds.map((d) => {
      const t = totals(d);
      return `| ${d.id} | ${d.title.replace(/\|/g, "\\|")} | ${t.activeCount} | ${formatDuration(t.matchedSeconds, "h:mm:ss")} | ${d.createdAt.slice(0, 10)} |`;
    }),
  ].join("\n");
}

export function draftShow(deps: Deps, id: string | undefined): string {
  if (!id) throw flodError("INVALID_INPUT", "give a draft ID", undefined, "flod draft show <id>");
  const d = deps.drafts.loadDraft(id);
  return `Draft ${d.id}: "${d.title}"\n${d.interpretation}\n\n${tableAndFooter(d)}`;
}

export function draftEdit(deps: Deps, id: string | undefined, ops: string[]): string {
  if (!id) throw flodError("INVALID_INPUT", "give a draft ID", undefined, "flod draft edit <id> \"<op>\" …");
  if (!ops.length) throw flodError("INVALID_INPUT", "give at least one operation", undefined, "For example: flod draft edit <id> \"drop 7 12\" \"use 15b\".");
  const d = deps.drafts.loadDraft(id);
  const r = applyOps(d, ops);
  deps.drafts.saveDraft(r.draft);
  return r.changed.length ? tableAndFooter(r.draft, r.changed) : renderFooter(r.draft, totals(r.draft));
}
