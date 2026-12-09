// Pure draft operations. Every function returns new objects. See docs/designs/flod.md, "Commands" and file 41.

import { flodError } from "../errors.ts";
import type { TrackVersion } from "../tidal/types.ts";
import { rankVersions } from "./rank.ts";
import type { Candidate, Draft, Flag, QualityMode, Row } from "./types.ts";
import { isYearConflict, versionYear } from "./year.ts";

export const DEFAULT_TARGET_SECONDS = 2 * 60 * 60;

export function newDraft(opts: {
  id: string; title: string; interpretation: string; createdAt: string;
  targetSeconds?: number; qualityMode?: QualityMode;
}): Draft {
  return {
    schemaVersion: 1,
    id: opts.id,
    title: opts.title,
    interpretation: opts.interpretation,
    createdAt: opts.createdAt,
    targetSeconds: opts.targetSeconds ?? DEFAULT_TARGET_SECONDS,
    toleranceSeconds: 300,
    qualityMode: opts.qualityMode ?? "original-first",
    rules: {},
    notes: [],
    rows: [],
    order: [],
  };
}

/** Builds a row from a candidate and the versions found for it. Flags are set later by refreshFlags. */
export function buildRow(n: number, claim: Candidate, versions: TrackVersion[], mode: QualityMode): Row {
  const r = rankVersions(claim, versions, mode);
  return { n, state: "active", claim, status: r.status, match: r.match, alternatives: r.alternatives, versions, flags: [] };
}

/** Appends rows built from candidates, numbered after the highest number used so far. */
export function addRows(draft: Draft, items: { claim: Candidate; versions: TrackVersion[] }[]): { draft: Draft; changed: number[] } {
  let next = draft.rows.reduce((m, r) => Math.max(m, r.n), 0) + 1;
  const rows = items.map((i) => buildRow(next++, i.claim, i.versions, draft.qualityMode));
  const d = { ...draft, rows: [...draft.rows, ...rows], order: [...draft.order, ...rows.map((r) => r.n)] };
  return { draft: refreshFlags(d), changed: rows.map((r) => r.n) };
}

/** The year a rule is tested against: the claim's year, otherwise the evidence year. */
export function ruleYear(row: Row): number | undefined {
  return row.claim.year ?? row.match?.evidenceYear ?? (row.match ? versionYear(row.match) : undefined);
}

function breaksRule(row: Row, rules: Draft["rules"]): boolean {
  const y = ruleYear(row);
  if (y === undefined) return false;
  return (rules.yearMax !== undefined && y > rules.yearMax) || (rules.yearMin !== undefined && y < rules.yearMin);
}

/** Recomputes every flag from the current matches, rules and order. */
export function refreshFlags(draft: Draft): Draft {
  const seenId = new Map<string, number>();
  const seenIsrc = new Map<string, number>();
  const dupOf = new Map<number, number>();
  const byN = new Map(draft.rows.map((r) => [r.n, r]));
  for (const n of draft.order) {
    const m = byN.get(n)?.match;
    if (!m) continue;
    const first = seenId.get(m.id) ?? seenIsrc.get(m.isrc);
    if (first !== undefined) dupOf.set(n, first);
    else {
      seenId.set(m.id, n);
      seenIsrc.set(m.isrc, n);
    }
  }
  const rows = draft.rows.map((r) => {
    const flags: Flag[] = [];
    if (r.match) {
      if (isYearConflict(r.claim.year, r.match.evidenceYear)) flags.push("year_conflict");
      if (breaksRule(r, draft.rules)) flags.push("rule_broken");
      if (r.match.ai === true) flags.push("ai");
      if (r.state === "active" && dupOf.has(r.n)) flags.push("duplicate");
    }
    return { ...r, flags };
  });
  return { ...draft, rows };
}

/** For a row flagged duplicate: the earlier row it repeats. */
export function duplicateOf(draft: Draft, n: number): number | undefined {
  const byN = new Map(draft.rows.map((r) => [r.n, r]));
  const m = byN.get(n)?.match;
  if (!m) return undefined;
  for (const k of draft.order) {
    if (k === n) return undefined;
    const o = byN.get(k)?.match;
    if (o && (o.id === m.id || o.isrc === m.isrc)) return k;
  }
  return undefined;
}

export type Op =
  | { op: "drop" | "restore"; rows: number[] }
  | { op: "use"; row: number; alt: number }
  | { op: "move"; row: number; position: number }
  | { op: "rule"; yearMax?: number; yearMin?: number; clear?: true }
  | { op: "quality"; mode: QualityMode }
  | { op: "note"; text: string };

function bad(msg: string): never {
  throw flodError("INVALID_INPUT", msg, undefined, msg);
}

function rowNumber(s: string | undefined, text: string): number {
  if (!s || !/^\d+$/.test(s)) bad(`"${text}": expected a row number, got "${s ?? ""}"`);
  return Number(s);
}

/** Parses one edit operation, such as "drop 7 12", "use 15b" or "rule year<=1979". */
export function parseOp(text: string): Op {
  const t = text.trim();
  const [word, ...rest] = t.split(/\s+/);
  switch (word) {
    case "drop":
    case "restore":
      if (rest.length === 0) bad(`"${t}": give at least one row number`);
      return { op: word, rows: rest.map((r) => rowNumber(r, t)) };
    case "use": {
      const m = /^(\d+)([abc])$/.exec(rest[0] ?? "");
      if (!m || rest.length !== 1) bad(`"${t}": expected "use <row><a|b|c>", for example "use 15b"`);
      return { op: "use", row: Number(m[1]), alt: "abc".indexOf(m[2]!) };
    }
    case "move":
      if (rest.length !== 2) bad(`"${t}": expected "move <row> <position>"`);
      return { op: "move", row: rowNumber(rest[0], t), position: rowNumber(rest[1], t) };
    case "rule": {
      const r = rest.join("");
      if (r === "clear") return { op: "rule", clear: true };
      const m = /^year(<=|>=)(\d{4})$/.exec(r);
      if (!m) bad(`"${t}": expected "rule year<=YYYY", "rule year>=YYYY" or "rule clear"`);
      return m[1] === "<=" ? { op: "rule", yearMax: Number(m[2]) } : { op: "rule", yearMin: Number(m[2]) };
    }
    case "quality":
      if (rest[0] !== "original-first" && rest[0] !== "atmos-first") bad(`"${t}": expected "quality original-first" or "quality atmos-first"`);
      return { op: "quality", mode: rest[0] };
    case "note":
      if (rest.length === 0) bad(`"${t}": the note is empty`);
      return { op: "note", text: t.slice(4).trim() };
    default:
      return bad(`"${t}": unknown operation; use drop, restore, use, move, rule, quality or note`);
  }
}

function getRow(draft: Draft, n: number): Row {
  const r = draft.rows.find((x) => x.n === n);
  if (!r) bad(`row ${n} does not exist`);
  return r;
}

function replaceRow(draft: Draft, row: Row): Draft {
  return { ...draft, rows: draft.rows.map((r) => (r.n === row.n ? row : r)) };
}

/** Where a restored row goes back: after the nearest active row with a lower number. */
function restorePosition(order: number[], n: number): number {
  let pos = 0;
  order.forEach((k, i) => { if (k < n) pos = i + 1; });
  return pos;
}

/** Applies one operation. Returns the new draft and the row numbers it changed. */
export function applyOp(draft: Draft, op: Op): { draft: Draft; changed: number[] } {
  let d = draft;
  let changed: number[] = [];
  switch (op.op) {
    case "drop":
      for (const n of op.rows) {
        const r = getRow(d, n);
        if (r.state === "dropped") bad(`row ${n} is already dropped`);
        d = { ...replaceRow(d, { ...r, state: "dropped" }), order: d.order.filter((k) => k !== n) };
      }
      changed = op.rows;
      break;
    case "restore":
      for (const n of op.rows) {
        const r = getRow(d, n);
        if (r.state === "active") bad(`row ${n} is not dropped`);
        const order = [...d.order];
        order.splice(restorePosition(order, n), 0, n);
        d = { ...replaceRow(d, { ...r, state: "active" }), order };
      }
      changed = op.rows;
      break;
    case "use": {
      const r = getRow(d, op.row);
      const alt = r.alternatives[op.alt];
      if (!r.match || !alt) bad(`row ${op.row} has no alternative ${"abc"[op.alt]}`);
      const alternatives = r.alternatives.map((a, i) => (i === op.alt ? r.match! : a));
      d = replaceRow(d, { ...r, match: alt, alternatives, status: "matched", chosen: true });
      changed = [op.row];
      break;
    }
    case "move": {
      const r = getRow(d, op.row);
      if (r.state !== "active") bad(`row ${op.row} is dropped; restore it first`);
      if (op.position < 1 || op.position > d.order.length) bad(`position ${op.position} is outside 1–${d.order.length}`);
      const order = d.order.filter((k) => k !== op.row);
      order.splice(op.position - 1, 0, op.row);
      d = { ...d, order };
      changed = [op.row];
      break;
    }
    case "rule": {
      const rules = op.clear ? {} : { ...d.rules, ...(op.yearMax !== undefined ? { yearMax: op.yearMax } : {}), ...(op.yearMin !== undefined ? { yearMin: op.yearMin } : {}) };
      d = { ...d, rules };
      break;
    }
    case "quality":
      d = {
        ...d,
        qualityMode: op.mode,
        rows: d.rows.map((r) => (r.chosen ? r : { ...buildRow(r.n, r.claim, r.versions, op.mode), state: r.state })),
      };
      break;
    case "note":
      d = { ...d, notes: [...d.notes, op.text] };
      break;
  }
  const before = new Map(draft.rows.map((r) => [r.n, JSON.stringify(r.flags)]));
  d = refreshFlags(d);
  if (op.op === "rule" || op.op === "quality") {
    changed = d.rows.filter((r) => {
      const old = draft.rows.find((x) => x.n === r.n)!;
      return before.get(r.n) !== JSON.stringify(r.flags) || old.match?.id !== r.match?.id || old.status !== r.status;
    }).map((r) => r.n);
  } else {
    // Flags of other rows can change too, for example a duplicate that is no longer one.
    const extra = d.rows.filter((r) => before.get(r.n) !== JSON.stringify(r.flags)).map((r) => r.n);
    changed = [...new Set([...changed, ...extra])];
  }
  return { draft: d, changed };
}

/** Applies operations in order. Either all succeed or none do (the input draft is never changed). */
export function applyOps(draft: Draft, texts: string[]): { draft: Draft; changed: number[] } {
  const ops = texts.map(parseOp);
  let d = draft;
  const changed = new Set<number>();
  for (const op of ops) {
    const r = applyOp(d, op);
    d = r.draft;
    r.changed.forEach((n) => changed.add(n));
  }
  return { draft: d, changed: [...changed].sort((a, b) => a - b) };
}
