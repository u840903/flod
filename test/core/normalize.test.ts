import { test } from "node:test";
import assert from "node:assert/strict";
import { normArtist, normTitle, partNumber, searchQuery, similarity, titleMatches } from "../../src/core/normalize.ts";

test("accents, apostrophes and case are folded", () => {
  assert.equal(normTitle("L'Italiano"), "litaliano");
  assert.equal(normTitle("Oxygène"), "oxygene");
  assert.equal(normArtist("Françoise Hardy"), "francoise hardy");
  assert.equal(normArtist("Umberto Tozzi"), "umberto tozzi");
});

test("feat., ft., & and a leading 'the' are removed from artists", () => {
  assert.equal(normArtist("Cerrone feat. Laban"), "cerrone");
  assert.equal(normArtist("Cerrone ft. Laban"), "cerrone");
  assert.equal(normArtist("Cerrone & Bob Sinclar"), "cerrone");
  assert.equal(normArtist("The Buggles"), "buggles");
  assert.equal(normArtist("Jean-Michel Jarre"), "jean michel jarre");
});

test("version text in brackets or after a dash is removed from titles", () => {
  assert.equal(normTitle("The Robots (2009 Remaster)"), "the robots");
  assert.equal(normTitle("Gloria [Spanish Version]"), "gloria");
  assert.equal(normTitle("Supernature - Edit"), "supernature");
  assert.equal(normTitle("Trans-Europe Express"), "trans europe express");
  assert.equal(normTitle("(Do You Have) The Force"), "do you have the force");
});

test("part numbers are kept and compared", () => {
  assert.equal(partNumber("Oxygène (Part IV)"), 4);
  assert.equal(partNumber("Oxygène, Pt. 4"), 4);
  assert.equal(normTitle("Oxygène (Part IV)"), normTitle("Oxygène, Pt. 4"));
  assert.ok(titleMatches("Oxygène (Part IV)", "Oxygène, Pt. 4", 0.85));
  assert.ok(!titleMatches("Oxygène (Part IV)", "Oxygène, Pt. 2", 0.85));
});

test("similarity", () => {
  assert.equal(similarity("abc", "abc"), 1);
  assert.equal(similarity("a", "b"), 0);
  assert.ok(similarity("magic fly", "magic fly") === 1);
  assert.ok(similarity("time", "biding my time") < 0.85);
  assert.ok(similarity("space", "space aliens") < 0.9);
});

test("search queries write part numbers as TIDAL does", () => {
  assert.equal(searchQuery("Jean-Michel Jarre", "Oxygène (Part V)"), "Jean-Michel Jarre Oxygène Pt. 5");
  assert.equal(searchQuery("Jean-Michel Jarre", "Équinoxe, Part 7"), "Jean-Michel Jarre Équinoxe Pt. 7");
  assert.equal(searchQuery("Space", "Magic Fly"), "Space Magic Fly");
});
