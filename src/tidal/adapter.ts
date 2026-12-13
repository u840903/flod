// The only code that knows TIDAL's response shapes. Turns JSON:API documents into internal types.
// See docs/designs/flod.md, "Matching" and file 34.

import { flodError } from "../errors.ts";
import { debug } from "../debug.ts";
import { unwrap, type TidalClient } from "./client.ts";
import { ADD_BATCH, DETAILS_BATCH, SEARCH_LIMIT, type TidalPort } from "./port.ts";
import type { PlaylistEntry, PlaylistSummary, TrackVersion, UserInfo } from "./types.ts";

type Attrs = Record<string, unknown>;
interface Linkage { id: string; type: string; meta?: { itemId?: string } }
interface Resource {
  id: string;
  type: string;
  attributes?: Attrs;
  relationships?: Record<string, { data?: Linkage | Linkage[] | null; links?: { next?: string } }>;
  meta?: { itemId?: string };
}
interface Doc { data?: Resource | Resource[] | null; included?: Resource[]; links?: { next?: string }; meta?: Record<string, unknown> }

function shape(path: string, field: string): never {
  throw flodError("API_SHAPE_CHANGED", `missing ${field}`, { path });
}

function str(a: Attrs | undefined, key: string, path: string, type: string): string {
  const v = a?.[key];
  if (typeof v !== "string" || !v) shape(path, `${type}.attributes.${key}`);
  return v;
}

function optStr(a: Attrs | undefined, key: string): string | undefined {
  const v = a?.[key];
  return typeof v === "string" && v ? v : undefined;
}

function copyrightText(a: Attrs | undefined): string | undefined {
  const c = a?.copyright;
  if (typeof c === "string") return c;
  if (c && typeof c === "object" && typeof (c as { text?: unknown }).text === "string") return (c as { text: string }).text;
  return undefined;
}

function sharingLink(a: Attrs | undefined): string | undefined {
  const links = a?.externalLinks;
  if (!Array.isArray(links)) return undefined;
  const l = links.find((x) => x?.meta?.type === "TIDAL_SHARING" && typeof x.href === "string");
  return l?.href;
}

/** ISO 8601 duration such as PT1H2M3S → seconds. */
export function durationSeconds(iso: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso);
  if (!m) throw flodError("API_SHAPE_CHANGED", `bad duration ${iso}`);
  const [, d, h, mi, s] = m;
  return Math.round(Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(mi ?? 0) * 60 + Number(s ?? 0));
}

function linkageList(r: Resource, name: string): Linkage[] {
  const d = r.relationships?.[name]?.data;
  return Array.isArray(d) ? d : d ? [d] : [];
}

function index(doc: Doc): Map<string, Resource> {
  const m = new Map<string, Resource>();
  for (const r of doc.included ?? []) m.set(`${r.type}:${r.id}`, r);
  return m;
}

function artistOf(r: Resource | undefined, path: string): { id: string; name: string } | undefined {
  if (!r) return undefined;
  return { id: r.id, name: str(r.attributes, "name", path, "artists") };
}

/** Converts a GET /tracks document into TrackVersions. Tracks without an album are left out. */
export function tracksFromDocument(doc: Doc, path = "/tracks"): TrackVersion[] {
  const inc = index(doc);
  const data = Array.isArray(doc.data) ? doc.data : doc.data ? [doc.data] : [];
  const out: TrackVersion[] = [];
  for (const t of data) {
    if (t.type !== "tracks") continue;
    if (!t.id) shape(path, "tracks.id");
    const a = t.attributes;
    const albumRef = linkageList(t, "albums")[0];
    const albumRes = albumRef ? inc.get(`albums:${albumRef.id}`) : undefined;
    if (!albumRes) {
      debug("adapter.track_without_album", { id: t.id });
      continue;
    }
    if (!albumRes.id) shape(path, "albums.id");
    const albumArtists = linkageList(albumRes, "artists")
      .map((l) => artistOf(inc.get(`artists:${l.id}`), path)?.name)
      .filter((x): x is string => !!x);
    const albumType = optStr(albumRes.attributes, "albumType");
    const access = optStr(a, "accessType");
    const v: TrackVersion = {
      id: t.id,
      isrc: str(a, "isrc", path, "tracks"),
      title: str(a, "title", path, "tracks"),
      artists: linkageList(t, "artists").map((l) => artistOf(inc.get(`artists:${l.id}`), path)).filter((x): x is { id: string; name: string } => !!x),
      album: {
        id: albumRes.id,
        title: str(albumRes.attributes, "title", path, "albums"),
        artistNames: albumArtists,
        ...(albumType === "ALBUM" || albumType === "EP" || albumType === "SINGLE" ? { albumType } : {}),
        ...(optStr(albumRes.attributes, "releaseDate") ? { releaseDate: optStr(albumRes.attributes, "releaseDate")! } : {}),
        ...(copyrightText(albumRes.attributes) ? { copyright: copyrightText(albumRes.attributes)! } : {}),
      },
      durationSeconds: durationSeconds(str(a, "duration", path, "tracks")),
      mediaTags: Array.isArray(a?.mediaTags) ? (a.mediaTags as unknown[]).filter((x): x is string => typeof x === "string") : [],
    };
    const version = optStr(a, "version");
    if (version) v.version = version;
    if (typeof a?.ai === "boolean") v.ai = a.ai;
    if (access === "PUBLIC" || access === "UNLISTED" || access === "PRIVATE") v.accessType = access;
    if (typeof a?.popularity === "number") v.popularity = a.popularity;
    const cr = copyrightText(a);
    if (cr) v.copyright = cr;
    const link = sharingLink(a);
    if (link) v.link = link;
    out.push(v);
  }
  return out;
}

export function playlistFromResource(r: Resource, path = "/playlists"): PlaylistSummary {
  if (!r.id) shape(path, "playlists.id");
  const a = r.attributes;
  const p: PlaylistSummary = { id: r.id, name: str(a, "name", path, "playlists") };
  const description = optStr(a, "description");
  if (description) p.description = description;
  if (typeof a?.numberOfItems === "number") p.numberOfItems = a.numberOfItems;
  const d = optStr(a, "duration");
  if (d) p.durationSeconds = durationSeconds(d);
  const access = optStr(a, "accessType");
  if (access) p.accessType = access;
  const link = sharingLink(a);
  if (link) p.link = link;
  return p;
}

export function entriesFromDocument(doc: Doc): PlaylistEntry[] {
  const data = Array.isArray(doc.data) ? doc.data : [];
  return data
    .filter((x) => x.type === "tracks")
    .map((x) => {
      if (!x.meta?.itemId) shape("/playlists/{id}/relationships/items", "data.meta.itemId");
      return { itemId: x.meta.itemId, trackId: x.id };
    });
}

/** Reads page[cursor] from a JSON:API next link. */
export function nextCursor(doc: Doc): string | undefined {
  const next = doc.links?.next;
  if (!next) return undefined;
  return new URL(next, "https://openapi.tidal.com").searchParams.get("page[cursor]") ?? undefined;
}

const MAX_PAGES = 100;

export class TidalAdapter implements TidalPort {
  private readonly client: TidalClient;
  private readonly country: () => string;

  constructor(client: TidalClient, country: () => string) {
    this.client = client;
    this.country = country;
  }

  async getMe(): Promise<UserInfo> {
    const r = await unwrap(this.client.GET("/users/{id}", { params: { path: { id: "me" } } }));
    const u = (r.data as Doc).data as Resource | undefined;
    if (!u?.id) shape("/users/me", "users.id");
    return { id: u.id, country: str(u.attributes, "country", "/users/me", "users") };
  }

  async searchTrackIds(query: string): Promise<string[]> {
    const r = await unwrap(this.client.GET("/searchResults", {
      params: { query: { "filter[query]": query, include: ["tracks"], countryCode: this.country() } },
    }));
    const d = (r.data as Doc).data;
    const first = Array.isArray(d) ? d[0] : d ?? undefined;
    return linkageList(first ?? { id: "", type: "" }, "tracks").map((l) => l.id).slice(0, SEARCH_LIMIT);
  }

  async getTracks(ids: string[]): Promise<TrackVersion[]> {
    const byId = new Map<string, TrackVersion>();
    const unique = [...new Set(ids)];
    for (let i = 0; i < unique.length; i += DETAILS_BATCH) {
      const r = await unwrap(this.client.GET("/tracks", {
        params: { query: { "filter[id]": unique.slice(i, i + DETAILS_BATCH), include: ["albums.artists", "artists"], countryCode: this.country() } },
      }));
      for (const t of tracksFromDocument(r.data as Doc)) byId.set(t.id, t);
    }
    return ids.map((id) => byId.get(id)).filter((x): x is TrackVersion => !!x);
  }

  async listMyPlaylists(): Promise<PlaylistSummary[]> {
    const out: PlaylistSummary[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await unwrap(this.client.GET("/playlists", {
        params: { query: { "filter[owners.id]": ["me"], countryCode: this.country(), ...(cursor ? { "page[cursor]": cursor } : {}) } },
      }));
      const doc = r.data as Doc;
      for (const p of Array.isArray(doc.data) ? doc.data : []) out.push(playlistFromResource(p));
      cursor = nextCursor(doc);
      if (!cursor) break;
    }
    return out;
  }

  async getPlaylistEntries(id: string): Promise<PlaylistEntry[]> {
    const out: PlaylistEntry[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await unwrap(this.client.GET("/playlists/{id}/relationships/items", {
        params: { path: { id }, query: { countryCode: this.country(), ...(cursor ? { "page[cursor]": cursor } : {}) } },
      }));
      const doc = r.data as Doc;
      out.push(...entriesFromDocument(doc));
      cursor = nextCursor(doc);
      if (!cursor) return out;
    }
    // A copy must never be short without flod saying so (deletes keep this copy).
    throw flodError("INTERNAL", `playlist ${id} has more than ${MAX_PAGES} pages; flod can't copy it`);
  }

  async createPlaylist(name: string, description: string, idempotencyKey: string, accessType?: "PUBLIC" | "UNLISTED"): Promise<PlaylistSummary> {
    const r = await unwrap(this.client.POST("/playlists", {
      params: { header: { "Idempotency-Key": idempotencyKey } },
      body: { data: { type: "playlists", attributes: { name: name.slice(0, 250), description: description.slice(0, 500), accessType: accessType ?? "UNLISTED" } } },
    }));
    const p = (r.data as Doc).data as Resource | undefined;
    if (!p) shape("/playlists", "data");
    return playlistFromResource(p);
  }

  async addTracks(id: string, trackIds: string[], onDuplicates?: "SKIP" | "ADD"): Promise<{ added: number; skipped: string[] }> {
    if (trackIds.length === 0) return { added: 0, skipped: [] };
    if (trackIds.length > ADD_BATCH) throw flodError("INTERNAL", `addTracks called with ${trackIds.length} tracks (max ${ADD_BATCH})`);
    const r = await unwrap(this.client.POST("/playlists/{id}/relationships/items", {
      params: { path: { id } },
      body: { data: trackIds.map((t) => ({ id: t, type: "tracks" as const })), meta: { onDuplicates: onDuplicates ?? "SKIP" } },
    }));
    const skippedRaw = ((r.data as Doc | undefined)?.meta?.skipped ?? []) as Linkage[];
    const skipped = skippedRaw.map((s) => s.id);
    return { added: trackIds.length - skipped.length, skipped };
  }

  async deletePlaylist(id: string, idempotencyKey: string): Promise<void> {
    await unwrap(this.client.DELETE("/playlists/{id}", {
      params: { path: { id }, header: { "Idempotency-Key": idempotencyKey } },
    }), { anyOk: true });
  }
}
