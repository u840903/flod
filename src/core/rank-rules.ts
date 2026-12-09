// The version-choice rules as data. See docs/designs/flod.md, "Version choice".
// Keywords are matched as whole words on lower-case text with accents removed.

export type VersionClass =
  | "karaoke" | "cover" | "live" | "remix" | "rerecording"
  | "compilation" | "remaster" | "deluxe" | "single" | "original";

export type AudioQuality = "atmos" | "hires" | "lossless" | "unknown";

/** Which text a keyword rule looks at. */
export type Field = "title" | "version" | "album";

export interface ClassRule {
  cls: VersionClass;
  keywords: string[];
  /** Phrases that cancel a keyword match, e.g. "radio edit" for "edit". */
  except?: string[];
  fields: Field[];
  /** Matches when any album artist is one of these. */
  albumArtists?: string[];
  /** Matches when the album type is one of these. */
  albumTypes?: ("ALBUM" | "EP" | "SINGLE")[];
}

const ALL: Field[] = ["title", "version", "album"];

/** Tested in this order; the first rule that matches wins. `cover` by artist is handled in classify. */
export const CLASS_RULES: ClassRule[] = [
  { cls: "karaoke", keywords: ["karaoke", "instrumental version", "ringtone"], fields: ALL },
  { cls: "cover", keywords: ["tribute", "originally performed", "made famous", "in the style of"], fields: ALL },
  { cls: "live", keywords: ["live", "en concert", "concerts", "in concert", "dal vivo", "in concerto", "unplugged"], fields: ALL },
  {
    cls: "remix",
    keywords: ["remix", "remixes", "rmx", "mix", "dub", "edit", "extended", "maxi"],
    // M0 fixtures: "(Single Edit)" on a ℗1982 compilation is the original 7" version.
    except: ["original mix", "radio edit", "single edit", "7 edit", "7 version", "radio version", "radio vers", "single version"],
    fields: ["title", "version"],
  },
  // Step 6, live: "Don't Cry Tonight (Panorama 80 Radio Edit)" on "Don't Cry Tonight (40th Anniversary Remix)".
  { cls: "remix", keywords: ["remix", "remixes", "rmx"], fields: ["album"] },
  {
    cls: "rerecording",
    // M0 fixtures: language versions ("Gloria [Spanish Version]", Kraftwerk "[German Version]") and
    // later versions ("[Version 2010]", "[Symphonic Version]") are other recordings.
    keywords: [
      "re recorded", "rerecorded", "2 0", "new version", "nuova versione", "symphonic",
      "spanish version", "german version", "english version", "french version", "italian version",
      "version espanol", "version en espanol", "deutsche version",
    ],
    fields: ALL,
  },
  {
    cls: "compilation",
    keywords: [
      "best of", "greatest hits", "hits", "collection", "anthology", "essential", "essentials", "gold",
      "the very best", "le meilleur", "il meglio", "successi", "grandes exitos", "exitos",
    ],
    albumArtists: ["various artists", "artisti vari", "artistes divers", "varios artistas", "verschiedene interpreten"],
    fields: ["album"],
  },
  { cls: "remaster", keywords: ["remaster", "remastered", "anniversary", "deluxe remaster", "expanded"], fields: ALL },
  { cls: "deluxe", keywords: ["deluxe", "special edition", "bonus track"], fields: ALL },
  { cls: "single", keywords: [], albumTypes: ["SINGLE", "EP"], fields: [] },
];

/** Classes that can be picked automatically, best first. */
export const AUTO_ORDER: VersionClass[] = ["original", "remaster", "single", "deluxe", "compilation"];

/** Classes that are never picked automatically. Versions with ai: true are also never picked. */
export const NEVER_AUTO: VersionClass[] = ["live", "remix", "cover", "karaoke", "rerecording"];

/** Best first. */
export const QUALITY_ORDER: AudioQuality[] = ["atmos", "hires", "lossless", "unknown"];

export const QUALITY_TAGS: [string, AudioQuality][] = [
  ["DOLBY_ATMOS", "atmos"],
  ["HIRES_LOSSLESS", "hires"],
  ["LOSSLESS", "lossless"],
];

export const THRESHOLDS = {
  artist: 0.9,
  title: 0.85,
  album: 0.85,
  /** Top two more than this many years apart (and otherwise tied) → ambiguous. */
  ambiguousYears: 2,
  /** Evidence year more than this many years before the claim → year_conflict. */
  yearConflictYears: 2,
  /** A version whose year is more than this many years after the reference year doesn't fit the era. */
  eraYears: 2,
};

export const MAX_ALTERNATIVES = 3;
