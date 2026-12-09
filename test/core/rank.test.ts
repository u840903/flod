import { test } from "node:test";
import assert from "node:assert/strict";
import { rankVersions } from "../../src/core/rank.ts";
import { tracksFromDocument } from "../../src/tidal/adapter.ts";
import { loadSearchFixtures } from "../fake-tidal.ts";
import { v } from "./factory.ts";

const claim = { artist: "Space", title: "Magic Fly", year: 1977 };

test("no matching versions → not_found", () => {
  const r = rankVersions(claim, [v({ title: "Tender Force" }), v({ artists: [{ id: "x", name: "Space Aliens" }] })], "original-first");
  assert.equal(r.status, "not_found");
  assert.equal(r.match, null);
});

test("unplayable versions are dropped", () => {
  assert.equal(rankVersions(claim, [v({ accessType: "UNLISTED" })], "original-first").status, "not_found");
});

test("only live versions → ambiguous, with the live version as the match", () => {
  const r = rankVersions(claim, [v({ version: "Live" })], "original-first");
  assert.equal(r.status, "ambiguous");
  assert.equal(r.match?.cls, "live");
});

test("AI versions are never picked automatically", () => {
  const ai = v({ ai: true, mediaTags: ["DOLBY_ATMOS"] });
  const comp = v({ album: { title: "Best of Space", releaseDate: "1977-06-01" } });
  assert.equal(rankVersions(claim, [ai, comp], "atmos-first").match?.id, comp.id);
  assert.equal(rankVersions(claim, [ai], "original-first").status, "ambiguous");
});

test("original beats remaster beats compilation; quality breaks a class tie", () => {
  const comp = v({ album: { artistNames: ["Various Artists"] }, mediaTags: ["HIRES_LOSSLESS"] });
  const rem = v({ title: "Magic Fly (Remastered)" });
  const orig = v({});
  const origHires = v({ mediaTags: ["HIRES_LOSSLESS"] });
  const r = rankVersions(claim, [comp, rem, orig, origHires], "original-first");
  assert.equal(r.match?.id, origHires.id);
  assert.deepEqual(r.alternatives.map((a) => a.id).slice(0, 2), [orig.id, rem.id]);
});

test("atmos-first puts Atmos versions first; original-first offers the Atmos one as an alternative", () => {
  const orig = v({ mediaTags: ["HIRES_LOSSLESS"] });
  const atmosRem = v({ title: "Magic Fly (Remastered)", mediaTags: ["DOLBY_ATMOS"] });
  const c1 = v({ album: { title: "Best of" } });
  const c2 = v({ album: { title: "Gold" } });
  assert.equal(rankVersions(claim, [orig, atmosRem], "atmos-first").match?.id, atmosRem.id);
  const r = rankVersions(claim, [orig, c1, c2, atmosRem], "original-first");
  assert.equal(r.match?.id, orig.id);
  assert.ok(r.alternatives.some((a) => a.id === atmosRem.id));
  assert.ok(r.alternatives.length <= 3);
});

test("a version from far after the claimed year is tried after versions that fit", () => {
  const redo = v({ album: { title: "3-D The Catalogue", releaseDate: "2017-05-26" }, mediaTags: ["DOLBY_ATMOS"] });
  const rem = v({ title: "Magic Fly (2009 Remaster)", album: { releaseDate: "1977-01-01" } });
  assert.equal(rankVersions(claim, [redo, rem], "atmos-first").match?.id, rem.id);
});

test("tie rule: same class and quality, different albums, years far apart → ambiguous", () => {
  const a = v({ album: { title: "Supernature", releaseDate: "1977-01-01" } });
  const b = v({ album: { title: "Supernature Redux", releaseDate: "1996-01-01" } });
  const r = rankVersions({ artist: "Space", title: "Magic Fly" }, [a, b], "original-first");
  assert.equal(r.status, "ambiguous");
  assert.equal(r.match?.id, a.id);
  assert.match(r.match!.reason, /1977 and 1996/);
});

test("tie rule does not fire for the same recording (same ISRC) or close years", () => {
  const a = v({ isrc: "S", album: { releaseDate: "1977-01-01" } });
  const b = v({ isrc: "S", album: { title: "Other", releaseDate: "1996-01-01" } });
  assert.equal(rankVersions({ artist: "Space", title: "Magic Fly" }, [a, b], "original-first").status, "matched");
  const c = v({ album: { title: "Other", releaseDate: "1978-01-01" } });
  assert.equal(rankVersions({ artist: "Space", title: "Magic Fly" }, [a, c], "original-first").status, "matched");
});

test("the album hint settles a tie and moves a version to the front of its class", () => {
  const a = v({ album: { title: "Magic Fly", releaseDate: "1977-01-01" } });
  const b = v({ album: { title: "Deliverance", releaseDate: "1996-01-01" } });
  const r = rankVersions({ artist: "Space", title: "Magic Fly", album: "Deliverance" }, [a, b], "original-first");
  assert.equal(r.match?.id, b.id);
  assert.equal(r.status, "matched");
});

test("the 10 M0 songs pick the agreed versions", () => {
  const want: Record<string, [number, RegExp]> = {
    "The Robots": [1978, /The Man-Machine/],
    "I Like Chopin": [1983, /The Collection/],
    Gloria: [1979, /^Gloria$/],
    "Magic Fly": [1977, /^Magic Fly$/],
    Time: [1973, /^The Dark Side of the Moon$/],
    "L'italiano": [1983, /^L'Italiano$/],
    Supernature: [1977, /^3 - Supernature$/],
    "Trans-Europe Express": [1977, /^Trans-Europe Express \(2009 Remaster\)$/],
    "Dolce Vita": [1983, /^Ryan Paris$/],
    "Oxygène (Part IV)": [1976, /^Oxygène$/],
  };
  const m0 = new Set(["Kraftwerk|The Robots", "Gazebo|I Like Chopin", "Umberto Tozzi|Gloria", "Space|Magic Fly", "Pink Floyd|Time", "Toto Cutugno|L'italiano", "Cerrone|Supernature", "Kraftwerk|Trans-Europe Express", "Ryan Paris|Dolce Vita", "Jean-Michel Jarre|Oxygène (Part IV)"]);
  const fixtures = loadSearchFixtures().filter((f) => m0.has(`${f.query.artist}|${f.query.title}`));
  assert.equal(fixtures.length, 10);
  for (const f of fixtures) {
    const ids = (f.search.data[0]?.relationships?.tracks?.data ?? []).map((x) => x.id).slice(0, 10);
    const all = new Map(f.details.flatMap((d) => tracksFromDocument(d as never)).map((t) => [t.id, t]));
    const [year, album] = want[f.query.title]!;
    for (const mode of ["original-first", "atmos-first"] as const) {
      const r = rankVersions({ ...f.query, year }, ids.map((i) => all.get(i)!).filter(Boolean), mode);
      assert.equal(r.status, "matched", `${f.query.title} ${mode}`);
      assert.match(r.match!.album.title, album, `${f.query.title} ${mode}`);
    }
  }
});
