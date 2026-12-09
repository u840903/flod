// Fixture cleaner: keeps only listed fields so no personal data reaches the public repo.
// See docs/designs/flod.md, "Secrets and the public repo".

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

const KEEP_ATTRIBUTES: Record<string, string[]> = {
  tracks: ["title", "version", "isrc", "duration", "mediaTags", "copyright", "accessType", "ai", "popularity", "externalLinks"],
  albums: ["title", "albumType", "releaseDate", "copyright", "mediaTags", "version"],
  artists: ["name"],
  searchResults: [],
  playlists: ["numberOfItems", "duration", "accessType"],
  users: ["country"],
};

const KEEP_RELATIONSHIPS: Record<string, string[]> = {
  tracks: ["albums", "artists"],
  albums: ["artists"],
  searchResults: ["tracks"],
};

const KEEP_HEADER = /^(retry-after|x-ratelimit-.*|x-rate-limit-.*)$/i;

function isObj(v: Json | undefined): v is Obj {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Replaces values that identify the owner with stable placeholders. One instance per recording run. */
export class Cleaner {
  private playlistIds = new Map<string, string>();
  private userIds = new Map<string, string>();

  private playlistId(id: string): string {
    if (!this.playlistIds.has(id)) this.playlistIds.set(id, `PLAYLIST-${this.playlistIds.size + 1}`);
    return this.playlistIds.get(id)!;
  }

  private userId(id: string): string {
    if (!this.userIds.has(id)) this.userIds.set(id, this.userIds.size === 0 ? "USER" : `USER-${this.userIds.size + 1}`);
    return this.userIds.get(id)!;
  }

  private linkage(v: Json): Json {
    if (Array.isArray(v)) return v.map((x) => this.linkage(x)).filter((x) => x !== null);
    if (!isObj(v)) return null;
    const type = typeof v.type === "string" ? v.type : "";
    const id = typeof v.id === "string" ? v.id : "";
    if (!(type in KEEP_ATTRIBUTES)) return null;
    const out: Obj = { type, id: type === "playlists" ? this.playlistId(id) : type === "users" ? this.userId(id) : id };
    if (isObj(v.meta) && typeof v.meta.itemId === "string") out.meta = { itemId: v.meta.itemId };
    return out;
  }

  private resource(v: Json): Json {
    if (!isObj(v)) return null;
    const type = typeof v.type === "string" ? v.type : "";
    const keep = KEEP_ATTRIBUTES[type];
    if (!keep) return null;
    const id = typeof v.id === "string" ? v.id : "";
    const out: Obj = { type, id: type === "playlists" ? this.playlistId(id) : type === "users" ? this.userId(id) : id };
    if (isObj(v.attributes)) {
      const attrs: Obj = {};
      for (const k of keep) if (k in v.attributes) attrs[k] = v.attributes[k]!;
      if (type === "playlists" && typeof v.attributes.name === "string") {
        attrs.name = v.attributes.name.startsWith("flod-m0-") ? v.attributes.name : `playlist-${out.id}`;
      }
      if (type === "users" && "country" in attrs) attrs.country = "XX";
      out.attributes = attrs;
    }
    const rels = KEEP_RELATIONSHIPS[type];
    if (rels && isObj(v.relationships)) {
      const r: Obj = {};
      for (const name of rels) {
        const rel = v.relationships[name];
        if (isObj(rel) && "data" in rel) {
          const relOut: Obj = { data: this.linkage(rel.data!) };
          if (isObj(rel.links) && typeof rel.links.next === "string") relOut.links = { next: rel.links.next };
          r[name] = relOut;
        }
      }
      out.relationships = r;
    }
    if (isObj(v.meta) && typeof v.meta.itemId === "string") out.meta = { itemId: v.meta.itemId };
    return out;
  }

  /** Cleans one JSON:API document. Anything not listed is dropped. */
  json(doc: Json): Json {
    if (!isObj(doc)) return null;
    const out: Obj = {};
    if ("data" in doc) {
      const d = doc.data!;
      out.data = Array.isArray(d) ? d.map((x) => this.resource(x) ?? this.linkage(x)).filter((x) => x !== null) : this.resource(d) ?? this.linkage(d);
    }
    if (Array.isArray(doc.included)) out.included = doc.included.map((x) => this.resource(x)).filter((x) => x !== null);
    if (isObj(doc.links) && typeof doc.links.next === "string") out.links = { next: doc.links.next };
    if (isObj(doc.meta) && Array.isArray(doc.meta.skipped)) out.meta = { skipped: this.linkageList(doc.meta.skipped) };
    if (Array.isArray(doc.errors)) {
      out.errors = doc.errors.map((e) => (isObj(e) ? { status: e.status ?? null, code: e.code ?? null } : null));
    }
    return out;
  }

  private linkageList(list: Json[]): Json[] {
    return list.map((x) => {
      if (!isObj(x)) return null;
      const l = this.linkage(x);
      if (isObj(l) && isObj(x.meta) && typeof x.meta.reason === "string") l.meta = { ...(isObj(l.meta) ? l.meta : {}), reason: x.meta.reason };
      return l;
    }).filter((x) => x !== null);
  }

  headers(h: Headers | Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    const entries = h instanceof Headers ? [...h.entries()] : Object.entries(h);
    for (const [k, v] of entries) if (KEEP_HEADER.test(k)) out[k.toLowerCase()] = v;
    return out;
  }
}
