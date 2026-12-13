import { SHARED_CLIENT_ID } from "../src/config.ts";
import { flodError } from "../src/errors.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Auth } from "../src/auth/session.ts";
import type { TokenFile } from "../src/auth/token-store.ts";
import { main } from "../src/cli.ts";
import type { Deps } from "../src/commands/deps.ts";
import type { Candidate } from "../src/core/types.ts";
import { DeleteStore } from "../src/store/deletes.ts";
import { DraftStore } from "../src/store/drafts.ts";
import { PreviewStore } from "../src/store/previews.ts";
import { v } from "./core/factory.ts";
import { FakeTidal } from "./fake-tidal.ts";
import { testConfig } from "./helpers.ts";

export class FakeAuth implements Auth {
  t: TokenFile | undefined = { schemaVersion: 1, accessToken: "a", expiresAt: Infinity, scopes: [...testConfig.scopes], country: "XX" };
  config() { return { ...testConfig, clientId: this.app ?? SHARED_CLIENT_ID }; }
  app: string | undefined;
  useApp(id: string | undefined) { this.app = id; this.t = undefined; }
  token() { return this.t; }
  async getAccessToken() { return "a"; }
  loginWorks = true;
  async login() {
    if (!this.loginWorks) throw flodError("AUTH_REQUIRED", "TIDAL refused the login");
    this.t = { schemaVersion: 1, accessToken: "a", expiresAt: Infinity, scopes: [...testConfig.scopes], country: "XX" };
    return this.t;
  }
  async finish() { return this.t!; }
  saveUser() {}
  requireScopes(s: string[]) {
    const missing = s.filter((x) => !this.t?.scopes.includes(x));
    if (missing.length) throw Object.assign(new Error("scope"), { code: "SCOPE_MISSING" });
  }
  logout() { this.t = undefined; }
}

export function testDeps(port = new FakeTidal(), stdin = ""): Deps & { port: FakeTidal; input: (s: string) => void; advance: (ms: number) => void } {
  const dir = mkdtempSync(join(tmpdir(), "flod-cli-"));
  let input = stdin;
  let clock = Date.parse("2026-12-09T10:00:00Z");
  return {
    port,
    auth: new FakeAuth(),
    drafts: new DraftStore(join(dir, "drafts")),
    previews: new PreviewStore(join(dir, "previews")),
    deletes: new DeleteStore(join(dir, "deletes")),
    clock: () => new Date(clock++ * 1),
    stdin: async () => input,
    openUrl: () => {},
    progress: () => {},
    input: (s: string) => { input = s; },
    advance: (ms: number) => { clock += ms; },
  };
}

export async function run(deps: Deps, ...argv: string[]) {
  return main(argv, deps);
}

export const M0_SONGS: Candidate[] = [
  { artist: "Jean-Michel Jarre", title: "Oxygène (Part IV)", year: 1976 },
  { artist: "Space", title: "Magic Fly", year: 1977 },
  { artist: "Cerrone", title: "Supernature", year: 1977 },
  { artist: "Kraftwerk", title: "Trans-Europe Express", year: 1977 },
  { artist: "Pink Floyd", title: "Time", year: 1973 },
  { artist: "Gazebo", title: "I Like Chopin", year: 1983 },
  { artist: "Ryan Paris", title: "Dolce Vita", year: 1983 },
  { artist: "Toto Cutugno", title: "L'italiano", year: 1983 },
  { artist: "Umberto Tozzi", title: "Gloria", year: 1979 },
  { artist: "Kraftwerk", title: "The Robots", year: 1978 },
];

/** Adds n made-up songs (3 versions each) to the fake and returns their candidates. */
export function syntheticSongs(port: FakeTidal, n: number, seconds = 160): Candidate[] {
  const out: Candidate[] = [];
  for (let i = 1; i <= n; i++) {
    const artist = `Synth Artist ${String.fromCharCode(64 + (i % 26) + 1)}${i}`;
    const title = `Song number ${i}`;
    const artists = [{ id: `ar${i}`, name: artist }];
    const album = { artistNames: [artist], title: `Album ${i}` };
    port.addSong(artist, title, [
      v({ id: `s${i}`, isrc: `S${i}`, title, artists, durationSeconds: seconds, album }),
      v({ id: `s${i}r`, isrc: `S${i}R`, title: `${title} (Remastered)`, artists, durationSeconds: seconds, album: { ...album, title: `Album ${i} (Remastered)` } }),
      v({ id: `s${i}a`, isrc: `S${i}A`, title: `${title} (2021 Remaster)`, artists, durationSeconds: seconds, mediaTags: ["DOLBY_ATMOS"], album: { ...album, title: `Album ${i} (Atmos)`, releaseDate: "1978-01-01" } }),
    ]);
    out.push({ artist, title, year: 1977 });
  }
  return out;
}

export function draftId(stdout: string): string {
  return /Draft ([a-z0-9]{6})/.exec(stdout)![1]!;
}

export function deleteId(stdout: string): string {
  return /Delete ID: ([a-z0-9]{6})/.exec(stdout)![1]!;
}

export function previewId(stdout: string): string {
  return /Preview ID: ([a-z0-9]{6})/.exec(stdout)![1]!;
}
