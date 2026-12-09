// flod playlists, flod load. See docs/designs/flod.md, file 18.

import { classify } from "../core/classify.ts";
import { refreshFlags } from "../core/draft.ts";
import { formatDuration } from "../core/format.ts";
import type { Match, Row } from "../core/types.ts";
import { evidenceYear } from "../core/year.ts";
import { flodError } from "../errors.ts";
import type { Deps } from "./deps.ts";
import { tableAndFooter } from "./draft.ts";

export async function playlists(deps: Deps): Promise<string> {
  const ps = await deps.port.listMyPlaylists();
  if (!ps.length) return "No playlists.";
  return [
    "| Name | Tracks | Length | Link |",
    "|---|---|---|---|",
    ...ps.map((p) => `| ${p.name.replace(/\|/g, "\\|")} | ${p.numberOfItems ?? "?"} | ${p.durationSeconds !== undefined ? formatDuration(p.durationSeconds, "h:mm:ss") : "?"} | ${p.link ?? `https://tidal.com/browse/playlist/${p.id}`} |`),
  ].join("\n");
}

export function playlistId(arg: string): string {
  const m = /tidal\.com\/(?:browse\/)?playlist\/([0-9a-fA-F-]{8,})/.exec(arg);
  if (m) return m[1]!;
  if (/^[0-9a-fA-F-]{8,}$/.test(arg.trim())) return arg.trim();
  throw flodError("INVALID_INPUT", `"${arg}" is not a playlist link or ID`, undefined, "Give a link like https://tidal.com/browse/playlist/<id>.");
}

export async function load(deps: Deps, arg: string | undefined): Promise<string> {
  if (!arg) throw flodError("INVALID_INPUT", "give a playlist link or ID", undefined, "flod load <link>");
  const id = playlistId(arg);
  const all = await deps.port.listMyPlaylists();
  const summary = all.find((p) => p.id === id);
  const name = summary?.name ?? `playlist ${id.slice(0, 8)}`;
  const entries = await deps.port.getPlaylistEntries(id);
  const tracks = new Map((await deps.port.getTracks(entries.map((e) => e.trackId))).map((t) => [t.id, t]));

  const rows: Row[] = [];
  let missing = 0;
  for (const e of entries) {
    const t = tracks.get(e.trackId);
    if (!t) { missing++; continue; }
    const claim = { artist: t.artists[0]?.name ?? "?", title: t.title };
    const c = classify(t, claim);
    const ev = evidenceYear(t, [t]);
    const m: Match = { ...t, cls: c.cls, audioQuality: c.audioQuality, ...(ev.year !== undefined ? { evidenceYear: ev.year, evidenceSource: ev.source! } : {}), reason: "from playlist" };
    rows.push({ n: rows.length + 1, state: "active", claim, status: "matched", match: m, alternatives: [], versions: [t], flags: [] });
  }
  let d = deps.drafts.createDraft({ title: `${name} (v2)`.slice(0, 250), interpretation: `Loaded from ${name}`, createdAt: deps.clock().toISOString() });
  d = refreshFlags({ ...d, rows, order: rows.map((r) => r.n), source: { playlistId: id, name, entries } });
  deps.drafts.saveDraft(d);
  const note = missing ? `\n${missing} track(s) in the playlist are not available in your country and were left out.` : "";
  return `Draft ${d.id} created from "${name}" (${rows.length} tracks).${note}\n\n${tableAndFooter(d)}`;
}
