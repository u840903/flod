import { test } from "node:test";
import assert from "node:assert/strict";
import { evidenceYear, isYearConflict, phonogramYear, versionYear } from "../../src/core/year.ts";
import { v } from "./factory.ts";

test("℗ year is read from ℗ and (P)", () => {
  assert.equal(phonogramYear("℗ 1991 Original (P) 1991 Digital Remaster (P) 2009 Kling Klang"), 1991);
  assert.equal(phonogramYear("(P) 1977 Polydor"), 1977);
  assert.equal(phonogramYear("© 2009 Parlophone"), undefined);
});

test("evidence year: earliest release with the same ISRC, or an earlier ℗ year", () => {
  const pick = v({ isrc: "X", album: { releaseDate: "2005-05-23" }, copyright: "℗ 1979 CGD" });
  const same = v({ isrc: "X", album: { releaseDate: "2000-01-01" } });
  const other = v({ isrc: "Y", album: { releaseDate: "1970-01-01" } });
  assert.deepEqual(evidenceYear(pick, [pick, same, other]), { year: 1979, source: "copyright" });
  const noP = v({ isrc: "Z", album: { releaseDate: "2005-01-01" } });
  assert.deepEqual(evidenceYear(noP, [noP, v({ isrc: "Z", album: { releaseDate: "1999-01-01" } })]), { year: 1999, source: "release" });
  assert.deepEqual(evidenceYear(v({ album: { releaseDate: undefined } }), []), {});
});

test("version year is the earlier of release and ℗", () => {
  assert.equal(versionYear(v({ album: { releaseDate: "2005-01-01" }, copyright: "℗ 1979" })), 1979);
  assert.equal(versionYear(v({ album: { releaseDate: "1973-03-01" }, copyright: "℗ 2016" })), 1973);
});

test("year conflict is one-sided: only an evidence year more than 2 years earlier", () => {
  assert.equal(isYearConflict(1978, 1974), true);
  assert.equal(isYearConflict(1978, 1976), false);
  assert.equal(isYearConflict(1978, 1996), false);
  assert.equal(isYearConflict(undefined, 1974), false);
});
