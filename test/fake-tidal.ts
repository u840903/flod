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
  /** Idempotency key → the summary it created, so a replay works even after a delete. */
  private readonly creates = new Map<string, PlaylistSummary>();
  private readonly notMineIds = new Set<string>();
  private nextItem = 1;
  private nextPlaylist = 1;
  private deleteFailAfter = Infinity;
  private deletesDone = 0;
  private crashAfterDelete = false;
  /** Called with the playlist ID at the start of every successful delete, before the playlist is removed. */
  onDelete: ((id: string) => void) | undefined;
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
  /** Deletes after the first n give UPSTREAM_UNAVAILABLE. */
  failDeleteAfter(n: number): this { this.deleteFailAfter = n; this.deletesDone = 0; return this; }
  /** The next delete removes the playlist, then throws UPSTREAM_UNAVAILABLE (as if flod lost the answer). */
  failAfterDelete(): this { this.crashAfterDelete = true; return this; }
  /** The playlist exists but isn't the user's: left out of listings, and a delete gives NOT_OWNER. */
  notMine(id: string): this { this.notMineIds.add(id); return this; }
  /** Seeds an owned playlist. */
  addPlaylist(id: string, name: string, trackIds: string[], extras: { description?: string; accessType?: string; numberOfItems?: number } = {}): this {
    const summary: PlaylistSummary = { id, name, link: `https://tidal.com/browse/playlist/${id}`, ...extras };
    this.playlists.set(id, { summary, entries: trackIds.map((trackId) => ({ itemId: `item-${this.nextItem++}`, trackId })) });
    return this;
  }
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
    return [...this.playlists.values()]
      .filter((p) => !this.notMineIds.has(p.summary.id))
      .map((p) => ({ ...p.summary, numberOfItems: p.summary.numberOfItems ?? p.entries.length }));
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

  async createPlaylist(name: string, description: string, idempotencyKey: string, accessType?: "PUBLIC" | "UNLISTED"): Promise<PlaylistSummary> {
    this.tick("createPlaylist");
    const existing = this.creates.get(idempotencyKey);
    if (existing) return existing;
    const id = `pl-${this.nextPlaylist++}`;
    const summary: PlaylistSummary = { id, name, link: `https://tidal.com/browse/playlist/${id}`, accessType: accessType ?? "UNLISTED", ...(description ? { description } : {}) };
    this.playlists.set(id, { summary, entries: [] });
    this.creates.set(idempotencyKey, summary);
    return summary;
  }

  async deletePlaylist(id: string, _idempotencyKey: string): Promise<void> {
    this.tick("deletePlaylist");
    if (!this.playlists.has(id)) throw flodError("NOT_FOUND", "TIDAL answered 404", { status: 404 });
    if (this.notMineIds.has(id)) throw flodError("NOT_OWNER", "TIDAL answered 403", { status: 403 });
    if (this.deletesDone >= this.deleteFailAfter) throw flodError("UPSTREAM_UNAVAILABLE", "TIDAL answered 503", { status: 503 });
    this.deletesDone++;
    this.onDelete?.(id);
    this.playlists.delete(id);
    if (this.crashAfterDelete) {
      this.crashAfterDelete = false;
      throw flodError("UPSTREAM_UNAVAILABLE", "network error: connection reset", { method: "DELETE" });
    }
  }

  async addTracks(id: string, trackIds: string[], onDuplicates: "SKIP" | "ADD" = "SKIP"): Promise<{ added: number; skipped: string[] }> {
    this.tick("addTracks");
    if (this.addsDone >= this.addFailAfter) throw flodError("UPSTREAM_UNAVAILABLE", "TIDAL answered 503", { status: 503 });
    this.addsDone++;
    const p = this.playlists.get(id);
    if (!p) throw flodError("NOT_FOUND", "TIDAL answered 404", { status: 404 });
    const present = new Set(p.entries.map((e) => e.trackId));
    const skipped: string[] = [];
    for (const t of trackIds) {
      if (onDuplicates === "SKIP" && present.has(t)) { skipped.push(t); continue; }
      p.entries.push({ itemId: `item-${this.nextItem++}`, trackId: t });
      present.add(t);
    }
    return { added: trackIds.length - skipped.length, skipped };
  }
}
