// Records cleaned TIDAL responses for offline tests.
//   node scripts/record-fixtures.ts --case "<artist>" "<title>"
//   node scripts/record-fixtures.ts --golden      (reads test/golden/golden-50.json)
// Every response goes through src/tidal/clean.ts before it is written.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Cleaner } from "../src/tidal/clean.ts";
import { searchQuery } from "../src/core/normalize.ts";
import { makeClient, unwrap, type TidalClient } from "../src/tidal/client.ts";
import { loadConfig, paths } from "../src/config.ts";
import { TokenStore } from "../src/auth/token-store.ts";
import { writeJsonAtomic } from "../src/store/files.ts";
import { FlodError } from "../src/errors.ts";

export const SEARCH_FIXTURE_DIR = join(import.meta.dirname, "..", "test", "fixtures", "search");

export function fixtureKey(artist: string, title: string): string {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
  return createHash("sha1").update(`${norm(artist)}|${norm(title)}`).digest("hex").slice(0, 16);
}

type Doc = { data?: unknown; included?: unknown[] };
type Res = { id: string; type: string; attributes?: Record<string, unknown> };

export interface RecordedCase {
  key: string;
  trackIds: string[];
  tracks: Res[];
  firstIsrc?: string;
  isrcCount?: number;
  isrcHasNext?: boolean;
}

/** Search, then details in groups of 20, then the first result's ISRC page. Writes one fixture file. */
export async function recordCase(
  client: TidalClient, cleaner: Cleaner, artist: string, title: string, country: string, outDir = SEARCH_FIXTURE_DIR,
): Promise<RecordedCase> {
  const query = searchQuery(artist, title);
  const search = await unwrap(client.GET("/searchResults", {
    params: { query: { "filter[query]": query, include: ["tracks"], countryCode: country } },
  }));
  const sdoc = search.data as Doc;
  // M0 showed that data is an array with one searchResults resource.
  type SearchRes = { relationships?: { tracks?: { data?: { id: string }[] } } };
  const first = (Array.isArray(sdoc.data) ? sdoc.data[0] : sdoc.data) as SearchRes | undefined;
  const trackIds = (first?.relationships?.tracks?.data ?? []).map((t) => t.id);

  const details: unknown[] = [];
  const tracks: Res[] = [];
  for (let i = 0; i < trackIds.length; i += 20) {
    const ids = trackIds.slice(i, i + 20);
    const r = await unwrap(client.GET("/tracks", {
      params: { query: { "filter[id]": ids, include: ["albums.artists", "artists"], countryCode: country } },
    }));
    details.push(cleaner.json(r.data as never));
    tracks.push(...(((r.data as Doc).data as Res[]) ?? []));
  }

  const firstIsrc = tracks.map((t) => t.attributes?.isrc).find((x): x is string => typeof x === "string");
  let isrc: unknown = null;
  let isrcCount: number | undefined;
  let isrcHasNext: boolean | undefined;
  if (firstIsrc) {
    const r = await unwrap(client.GET("/tracks", {
      params: { query: { "filter[isrc]": [firstIsrc], include: ["albums.artists", "artists"], countryCode: country } },
    }));
    const doc = r.data as Doc & { links?: { next?: string } };
    isrc = cleaner.json(doc as never);
    isrcCount = Array.isArray(doc.data) ? doc.data.length : 0;
    isrcHasNext = typeof doc.links?.next === "string";
  }

  const key = fixtureKey(artist, title);
  writeJsonAtomic(join(outDir, `${key}.json`), {
    schemaVersion: 1,
    query: { artist, title },
    search: cleaner.json(sdoc as never),
    details,
    isrc,
  }, 0o644);
  return { key, trackIds, tracks, firstIsrc, isrcCount, isrcHasNext };
}

async function main(argv: string[]): Promise<void> {
  const p = paths();
  const config = loadConfig(p);
  const store = new TokenStore(config, p);
  const country = store.read()?.country;
  if (!country) throw new Error("No country in token file. Run npm run m0 (or flod login) first.");
  const client = makeClient({ tokens: store });
  const cleaner = new Cleaner();
  if (argv[0] === "--case" && argv[1] && argv[2]) {
    const r = await recordCase(client, cleaner, argv[1], argv[2], country);
    console.log(`recorded ${r.key}: ${r.trackIds.length} search results`);
  } else if (argv[0] === "--golden") {
    const file = join(import.meta.dirname, "..", "test", "golden", "golden-50.json");
    if (!existsSync(file)) throw new Error(`missing ${file}`);
    const list = JSON.parse(readFileSync(file, "utf8")) as { artist: string; title: string }[];
    for (const e of list) {
      const r = await recordCase(client, cleaner, e.artist, e.title, country);
      console.log(`recorded ${r.key} ${e.artist} – ${e.title}: ${r.trackIds.length} results`);
    }
  } else {
    console.error('usage: record-fixtures.ts --case "<artist>" "<title>" | --golden');
    process.exitCode = 2;
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof FlodError ? e.line() : e);
    process.exitCode = 1;
  });
}
