// flod match <id>: candidates on stdin → rows. See docs/designs/flod.md, "Matching" and file 17.

import { addRows } from "../core/draft.ts";
import { searchQuery } from "../core/normalize.ts";
import { renderFooter, renderTable } from "../core/render.ts";
import { totals } from "../core/totals.ts";
import type { Candidate } from "../core/types.ts";
import { flodError } from "../errors.ts";
import type { TrackVersion } from "../tidal/types.ts";
import type { Deps } from "./deps.ts";

function bad(msg: string): never {
  throw flodError("INVALID_INPUT", msg, undefined, `Fix the candidate JSON: ${msg}.`);
}

function str(x: unknown, where: string, required: boolean): string | undefined {
  if (x === undefined && !required) return undefined;
  if (typeof x !== "string" || (required && !x.trim())) bad(`${where} must be a non-empty string`);
  if (x.length > 200) bad(`${where} is longer than 200 characters`);
  return x.trim();
}

export function parseCandidates(text: string): Candidate[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    bad("stdin is not valid JSON");
  }
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100) bad("expected a JSON array of 1–100 candidates");
  return raw.map((c, i) => {
    const at = `candidate ${i + 1}`;
    if (!c || typeof c !== "object" || Array.isArray(c)) bad(`${at} must be an object`);
    const o = c as Record<string, unknown>;
    const out: Candidate = { artist: str(o.artist, `${at}.artist`, true)!, title: str(o.title, `${at}.title`, true)! };
    if (o.year !== undefined) {
      if (!Number.isInteger(o.year) || (o.year as number) < 1900 || (o.year as number) > 2100) bad(`${at}.year must be a whole year from 1900 to 2100`);
      out.year = o.year as number;
    }
    const album = str(o.album, `${at}.album`, false);
    if (album) out.album = album;
    const note = str(o.note, `${at}.note`, false);
    if (note) out.note = note;
    return out;
  });
}

export async function match(deps: Deps, id: string | undefined): Promise<string> {
  if (!id) throw flodError("INVALID_INPUT", "give a draft ID", undefined, "echo '[…]' | flod match <id>");
  const draft = deps.drafts.loadDraft(id);
  const candidates = parseCandidates(await deps.stdin());

  // 1. Search, one call at a time.
  const idsPer: string[][] = [];
  for (const [i, c] of candidates.entries()) {
    if (i % 10 === 0) deps.progress(`searching ${i + 1}–${Math.min(i + 10, candidates.length)} of ${candidates.length}`);
    idsPer.push(await deps.port.searchTrackIds(searchQuery(c.artist, c.title)));
  }
  // 2. Details for every distinct ID, in groups of 20.
  const all = [...new Set(idsPer.flat())];
  deps.progress(`reading details for ${all.length} tracks`);
  const byId = new Map<string, TrackVersion>((await deps.port.getTracks(all)).map((t) => [t.id, t]));

  // 3–6. Filter, classify, rank and flag; 7. one write.
  const items = candidates.map((claim, i) => ({
    claim,
    versions: idsPer[i]!.map((x) => byId.get(x)).filter((x): x is TrackVersion => !!x),
  }));
  const r = addRows(draft, items);
  deps.drafts.saveDraft(r.draft);
  return `${renderTable(r.draft, { rows: r.changed })}\n\n${renderFooter(r.draft, totals(r.draft))}`;
}
