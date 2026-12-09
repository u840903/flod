// In-memory TidalPort built from recorded fixtures. Holds playlists in memory and can be told to fail.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tracksFromDocument } from "../src/tidal/adapter.ts";
import { searchQuery } from "../src/core/normalize.ts";
import { flodError } from "../src/errors.ts";
import { SEARCH_LIMIT, type TidalPort } from "../src/tidal/port.ts";
import type { PlaylistEntry, PlaylistSummary, TrackVersion, UserInfo } from "../src/tidal/types.ts";

export const SEARCH_FIXTURES = join(import.meta.dirname, "fixtures", "search");

interface SearchFixture {
  query: { artist: string; title: string };
  search: { data: { relationships?: { tracks?: { data?: { id: string }[] } } }[] };
  details: unknown[];
}

export function loadSearchFixtures(dir = SEARCH_FIXTURES): SearchFixture[] {
  return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as SearchFixture);
}

export class FakeTidal implements TidalPort {
  readonly calls: string[] = [];
  readonly playlists = new Map<string, { summary: PlaylistSummary; entries: PlaylistEntry[] }>();
  private readonly searches = new Map<string, string[]>();
  private readonly tracks = new Map<string, TrackVersion>();
  private readonly creates = new Map<string, string>();
  private nextItem = 1;
  private addFailAfter = Infinity;
  private addsDone = 0;
  private rateLimitNext = false;
  private changeBeforeRead = false;
  private swapOnRead = false;

  constructor(fixtures: SearchFixture[] = loadSearchFixtures()) {
    for (const f of fixtures) {
      const ids = (f.search.data[0]?.relationships?.tracks?.data ?? []).map((x) => x.id);
      this.searches.set(searchQuery(f.query.artist, f.query.title).toLowerCase(), ids);
      for (const d of f.details) for (const t of tracksFromDocument(d as never)) this.tracks.set(t.id, t);
    }
  }

  failAddAfter(n: number): this { this.addFailAfter = n; this.addsDone = 0; return this; }
  rateLimitOnce(): this { this.rateLimitNext = true; return this; }
  changePlaylistBeforeRead(): this { this.changeBeforeRead = true; return this; }
  knownTrackIds(): string[] { return [...this.tracks.keys()]; }
  /** The next read of a playlist returns its first two entries swapped. */
  swapNextRead(): this { this.swapOnRead = true; return this; }
  /** Adds a song that searches for "<artist> <title>" find. */
  addSong(artist: string, title: string, versions: TrackVersion[]): this {
    this.searches.set(searchQuery(artist, title).toLowerCase(), versions.map((v) => v.id));
    for (const v of versions) this.tracks.set(v.id, v);
    return this;
  }

  private tick(name: string): void {
    this.calls.push(name);
    if (this.rateLimitNext) {
      this.rateLimitNext = false;
      throw flodError("RATE_LIMITED", "TIDAL answered 429", { status: 429 });
    }
  }

  async getMe(): Promise<UserInfo> { this.tick("getMe"); return { id: "USER", country: "XX" }; }

  async searchTrackIds(query: string): Promise<string[]> {
    this.tick("search");
    return (this.searches.get(query.toLowerCase()) ?? []).slice(0, SEARCH_LIMIT);
  }

  async getTracks(ids: string[]): Promise<TrackVersion[]> {
    for (let i = 0; i < new Set(ids).size; i += 20) this.tick("getTracks");
    return ids.map((id) => this.tracks.get(id)).filter((x): x is TrackVersion => !!x);
  }

  async listMyPlaylists(): Promise<PlaylistSummary[]> {
    this.tick("listMyPlaylists");
    return [...this.playlists.values()].map((p) => ({ ...p.summary, numberOfItems: p.entries.length }));
  }

  async getPlaylistEntries(id: string): Promise<PlaylistEntry[]> {
    this.tick("getPlaylistEntries");
    const p = this.playlists.get(id);
    if (!p) throw flodError("NOT_FOUND", "TIDAL answered 404", { status: 404 });
    if (this.changeBeforeRead) {
      this.changeBeforeRead = false;
      p.entries.unshift({ itemId: `item-${this.nextItem++}`, trackId: "changed-in-app" });
    }
    if (this.swapOnRead && p.entries.length > 1) {
      this.swapOnRead = false;
      const [a, b, ...rest] = p.entries;
      return [b!, a!, ...rest];
    }
    return [...p.entries];
  }

  async createPlaylist(name: string, _description: string, idempotencyKey: string): Promise<PlaylistSummary> {
    this.tick("createPlaylist");
    const existing = this.creates.get(idempotencyKey);
    if (existing) return this.playlists.get(existing)!.summary;
    const id = `pl-${this.playlists.size + 1}`;
    const summary = { id, name, link: `https://tidal.com/browse/playlist/${id}` };
    this.playlists.set(id, { summary, entries: [] });
    this.creates.set(idempotencyKey, id);
    return summary;
  }

  async addTracks(id: string, trackIds: string[]): Promise<{ added: number; skipped: string[] }> {
    this.tick("addTracks");
    if (this.addsDone >= this.addFailAfter) throw flodError("UPSTREAM_UNAVAILABLE", "TIDAL answered 503", { status: 503 });
    this.addsDone++;
    const p = this.playlists.get(id);
    if (!p) throw flodError("NOT_FOUND", "TIDAL answered 404", { status: 404 });
    const present = new Set(p.entries.map((e) => e.trackId));
    const skipped: string[] = [];
    for (const t of trackIds) {
      if (present.has(t)) { skipped.push(t); continue; }
      p.entries.push({ itemId: `item-${this.nextItem++}`, trackId: t });
      present.add(t);
    }
    return { added: trackIds.length - skipped.length, skipped };
  }
}
