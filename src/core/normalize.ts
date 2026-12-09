// Text normalizing and similarity. See docs/designs/flod.md, "Matching".

/** Lower case, accents removed, punctuation turned into spaces, spaces collapsed. */
export function fold(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’'`´]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Lower case, accents removed, a leading "the" removed, and anything after "feat.", "ft." or "&" removed. */
export function normArtist(s: string): string {
  const cut = s.split(/\s+(?:feat\.?|ft\.?|featuring)\s+|\s*&\s*/i)[0] ?? s;
  return fold(cut).replace(/^the /, "");
}

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };

/** The part number in "Part IV", "Pt. 4", "Part 4", if any. */
export function partNumber(s: string): number | undefined {
  const m = /\b(?:part|pt\.?|teil|parte|partie)\s*([ivx]+|\d+)\b/i.exec(s);
  if (!m) return undefined;
  const raw = m[1]!.toLowerCase();
  return /^\d+$/.test(raw) ? Number(raw) : ROMAN[raw];
}

/**
 * Removes version text: anything in brackets, and anything after " - ".
 * Part numbers are kept as "part <n>", because "Oxygène (Part IV)" and "Oxygène, Pt. 4" are the same track
 * and "Pt. 2" is a different one (M0 fixtures).
 */
export function normTitle(s: string): string {
  const part = partNumber(s);
  const base = s
    // A bracket at the very start is part of the title: "(Do You Have) The Force".
    .replace(/(?!^)\s*[([{][^)\]}]*[)\]}]/g, " ")
    .replace(/\s+[-–—]\s+.*$/, "")
    .replace(/,?\s*\b(?:part|pt\.?|teil|parte|partie)\s*(?:[ivx]+|\d+)\b/gi, " ");
  const f = fold(base);
  return part === undefined ? f : `${f} part ${part}`;
}

function bigrams(s: string): Map<string, number> {
  const t = s.replace(/\s+/g, " ");
  const m = new Map<string, number>();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** Sørensen–Dice similarity on character pairs, 0..1. Equal strings give 1. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const x = bigrams(a);
  const y = bigrams(b);
  let shared = 0;
  let total = 0;
  for (const [g, n] of x) {
    total += n;
    shared += Math.min(n, y.get(g) ?? 0);
  }
  for (const n of y.values()) total += n;
  return (2 * shared) / total;
}

/** True when the claimed title and a TIDAL title name the same song. Different part numbers never match. */
export function titleMatches(claim: string, tidal: string, threshold: number): boolean {
  const pa = partNumber(claim);
  const pb = partNumber(tidal);
  if (pa !== undefined && pb !== undefined && pa !== pb) return false;
  return similarity(normTitle(claim), normTitle(tidal)) >= threshold;
}

/** True when text contains the phrase as whole words (both already folded). */
export function hasPhrase(text: string, phrase: string): boolean {
  return ` ${text} `.includes(` ${phrase} `);
}

/**
 * The text sent to TIDAL's search for a candidate. Part numbers are written the way TIDAL writes them
 * ("Oxygène (Part V)" → "Oxygène Pt. 5"): TIDAL's search ranks the bracketed Roman form poorly (Step 6, live).
 */
export function searchQuery(artist: string, title: string): string {
  const part = partNumber(title);
  if (part === undefined) return `${artist} ${title}`;
  const base = title
    .replace(/\s*[([{]\s*(?:part|pt\.?|teil|parte|partie)\s*(?:[ivx]+|\d+)\s*[)\]}]/gi, "")
    .replace(/,?\s*\b(?:part|pt\.?|teil|parte|partie)\s*(?:[ivx]+|\d+)\b/gi, "")
    .trim();
  return `${artist} ${base} Pt. ${part}`;
}
