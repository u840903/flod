import type { Draft, Row, Totals } from "./types.ts";

/** Active rows that go into a save: matched or ambiguous, and not a duplicate. In playlist order. */
export function plannedRows(draft: Draft): Row[] {
  const byN = new Map(draft.rows.map((r) => [r.n, r]));
  return draft.order.map((n) => byN.get(n)!).filter((r) => r.match !== null && !r.flags.includes("duplicate"));
}

export function totals(draft: Draft): Totals {
  const active = draft.rows.filter((r) => r.state === "active");
  const matchedSeconds = plannedRows(draft).reduce((s, r) => s + r.match!.durationSeconds, 0);
  const deltaSeconds = matchedSeconds - draft.targetSeconds;
  return {
    activeCount: active.length,
    matchedSeconds,
    targetSeconds: draft.targetSeconds,
    deltaSeconds,
    withinTolerance: Math.abs(deltaSeconds) <= draft.toleranceSeconds,
    notFound: active.filter((r) => r.status === "not_found").length,
    ambiguous: active.filter((r) => r.status === "ambiguous").length,
    flagged: active.filter((r) => r.flags.length > 0).length,
  };
}
