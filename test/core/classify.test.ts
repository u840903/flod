import { test } from "node:test";
import assert from "node:assert/strict";
import { audioQuality, classify } from "../../src/core/classify.ts";
import { v } from "./factory.ts";

const claim = { artist: "Space", title: "Magic Fly" };
const cls = (over: Parameters<typeof v>[0]) => classify(v(over), claim).cls;

test("each class: one version that matches and one that doesn't", () => {
  const cases: [string, Parameters<typeof v>[0], Parameters<typeof v>[0]][] = [
    ["karaoke", { title: "Magic Fly (Karaoke Version)" }, { title: "Magic Fly" }],
    ["cover", { artists: [{ id: "x", name: "Space Aliens" }] }, { artists: [{ id: "a1", name: "Space" }] }],
    ["cover", { album: { title: "A Tribute to Space" } }, { album: { title: "Space Odyssey" } }],
    ["live", { version: "Live" }, { version: "Original" }],
    ["live", { album: { title: "Les concerts en Chine 1981" } }, { album: { title: "Concerto pour un homme seul" } }],
    ["remix", { title: "Don't Cry Tonight (Panorama 80 Radio Edit)", album: { title: "Don't Cry Tonight (40th Anniversary Remix)" } }, { title: "Don't Cry Tonight (Radio Edit)", album: { title: "Tonight" } }],
    ["remix", { version: "Domenico Torti Remix" }, { version: "Original Mix" }],
    ["remix", { version: "Edit" }, { version: "Radio Edit" }],
    ["rerecording", { version: "Version 2.0" }, { version: "2009" }],
    ["rerecording", { version: "Spanish Version" }, { version: "Album Version" }],
    ["compilation", { album: { artistNames: ["Various Artists"] } }, { album: { artistNames: ["Space"] } }],
    ["compilation", { album: { title: "Best of Space" } }, { album: { title: "Bestiary" } }],
    ["remaster", { title: "Magic Fly (2009 Remaster)" }, { title: "Magic Fly" }],
    ["deluxe", { album: { title: "Magic Fly (Deluxe)" } }, { album: { title: "Magic Fly" } }],
    ["single", { album: { albumType: "SINGLE" } }, { album: { albumType: "ALBUM" } }],
  ];
  for (const [want, yes, no] of cases) {
    assert.equal(cls(yes), want, `${want} should match ${JSON.stringify(yes)}`);
    assert.notEqual(cls(no), want, `${want} should not match ${JSON.stringify(no)}`);
  }
});

test("the first matching class wins: a remix on a compilation is a remix", () => {
  assert.equal(cls({ version: "Extended Dance Version", album: { title: "80s: 100 Remixes", artistNames: ["Various Artists"] } }), "remix");
});

test("a single edit is not a remix", () => {
  assert.equal(cls({ title: "I Like Chopin (Single Edit)", album: { title: "The Collection" } }), "compilation");
});

test("keywords match whole words only", () => {
  assert.equal(cls({ album: { title: "Deliverance" } }), "original");
  assert.equal(cls({ album: { title: "Olivia" } }), "original");
});

test("an Atmos original stays original; audio quality is separate", () => {
  const r = classify(v({ mediaTags: ["DOLBY_ATMOS", "HIRES_LOSSLESS", "LOSSLESS"] }), claim);
  assert.equal(r.cls, "original");
  assert.equal(r.audioQuality, "atmos");
});

test("audio quality order", () => {
  assert.equal(audioQuality(["HIRES_LOSSLESS", "LOSSLESS"]), "hires");
  assert.equal(audioQuality(["LOSSLESS"]), "lossless");
  assert.equal(audioQuality([]), "unknown");
});
