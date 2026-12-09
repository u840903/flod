// M0: the API test against the owner's real TIDAL account.
//   npm run m0 -- [--app-playlist "<name of a playlist you made in the TIDAL app>"]
// Writes docs/M0-results.md and cleaned fixtures under test/fixtures/. Never deletes anything.
// Playlists it creates are named flod-m0-<yyyymmdd-hhmm>-<step>; delete them in the TIDAL app afterwards.
// See docs/designs/flod.md, "M0: the API test".

import { execFile } from "node:child_process";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadConfig, paths } from "../src/config.ts";
import { TokenStore } from "../src/auth/token-store.ts";
import { runLogin } from "../src/auth/login.ts";
import { makeClient, unwrap, type TidalClient } from "../src/tidal/client.ts";
import { Cleaner } from "../src/tidal/clean.ts";
import { writeJsonAtomic } from "../src/store/files.ts";
import { FlodError } from "../src/errors.ts";
import { recordCase, type RecordedCase } from "./record-fixtures.ts";

const ROOT = join(import.meta.dirname, "..");
const M0_DIR = join(ROOT, "test", "fixtures", "m0");

const SONGS: { artist: string; title: string; tests: string }[] = [
  { artist: "Jean-Michel Jarre", title: "Oxygène (Part IV)", tests: "remaster, compilations, believed Atmos" },
  { artist: "Space", title: "Magic Fly", tests: "single vs album vs compilations" },
  { artist: "Cerrone", title: "Supernature", tests: "album vs 12-inch edits and remixes" },
  { artist: "Kraftwerk", title: "Trans-Europe Express", tests: "original vs 3-D live re-recording, believed Atmos" },
  { artist: "Pink Floyd", title: "Time", tests: "control: known Atmos release" },
  { artist: "Gazebo", title: "I Like Chopin", tests: "Italo single, 12-inch mixes, compilations" },
  { artist: "Ryan Paris", title: "Dolce Vita", tests: "compilation-heavy hit, re-recordings" },
  { artist: "Toto Cutugno", title: "L'italiano", tests: "re-recordings and live versions" },
  { artist: "Umberto Tozzi", title: "Gloria", tests: "cover by Laura Branigan must be filtered" },
  { artist: "Kraftwerk", title: "The Robots", tests: "original vs 1991 re-recording" },
];

interface Row { step: string; result: "PASS" | "FAIL" | "INFO" | "SKIP"; value: string; fallback?: string }
const rows: Row[] = [];
function record(step: string, result: Row["result"], value: string, fallback?: string): void {
  rows.push({ step, result, value, fallback });
  console.log(`${result.padEnd(4)} ${step}: ${value}${fallback ? `  → fallback: ${fallback}` : ""}`);
}

async function attempt(step: string, fn: () => Promise<void>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (e) {
    record(step, "FAIL", e instanceof FlodError ? e.line() : String(e));
    return false;
  }
}

const cleaner = new Cleaner();
function saveFixture(name: string, data: unknown, headers?: Headers): void {
  writeJsonAtomic(join(M0_DIR, `${name}.json`), {
    schemaVersion: 1,
    headers: headers ? cleaner.headers(headers) : {},
    body: cleaner.json(data as never),
  }, 0o644);
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** TIDAL's error code from the body openapi-fetch already parsed. */
function tidalCode(error: unknown): string {
  return (error as { errors?: { code?: string }[] } | undefined)?.errors?.[0]?.code ?? "";
}

type Res = { id: string; type: string; attributes?: Record<string, unknown>; meta?: { itemId?: string } };

async function readItems(client: TidalClient, id: string, country: string): Promise<Res[]> {
  const out: Res[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = await unwrap(client.GET("/playlists/{id}/relationships/items", {
      params: { path: { id }, query: { countryCode: country, ...(cursor ? { "page[cursor]": cursor } : {}) } },
    }));
    const doc = r.data as { data?: Res[]; links?: { next?: string } };
    out.push(...(doc.data ?? []));
    const next = doc.links?.next;
    if (!next) break;
    cursor = new URL(next, "https://x").searchParams.get("page[cursor]") ?? undefined;
    if (!cursor) break;
  }
  return out;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { "app-playlist": { type: "string" } } });
  const p = paths();
  const config = loadConfig(p);
  const store = new TokenStore(config, p);
  const prefix = `flod-m0-${stamp()}`;
  console.log(`M0 run ${prefix}. Client secret configured: ${config.clientSecret ? "yes" : "no"}.`);

  // 1. Login
  let loginMethod = "existing token";
  const existing = store.read();
  if (!existing) {
    const ok = await attempt("1 login", async () => {
      await runLogin(config, p, store, {
        print: (l) => console.log(l),
        openUrl: (u) => execFile("open", [u]),
      });
      loginMethod = "listener";
    });
    if (!ok) {
      record("12 listener login", "FAIL", "listener did not finish", "use flod login finish <address>");
      return finish();
    }
  }
  const tok = store.read()!;
  const lifetimeMin = Math.round((tok.expiresAt - Date.now()) / 60000);
  record("1 login", "PASS", `via ${loginMethod}; scopes: ${tok.scopes.join(" ") || "(none reported)"}; token valid ~${lifetimeMin} min; refresh token: ${tok.refreshToken ? "yes" : "no"}`);
  const missingScopes = ["user.read", "search.read", "playlists.read", "playlists.write"].filter((s) => !tok.scopes.includes(s));
  if (missingScopes.length) record("1 scopes", "INFO", `not granted: ${missingScopes.join(", ")}`);

  // 2. Refresh
  await attempt("2 refresh", async () => {
    const before = store.read()!;
    store.write({ ...before, expiresAt: Date.now() - 1000 });
    await store.getAccessToken();
    const after = store.read()!;
    record("2 refresh", "PASS", `refreshed; refresh token rotated: ${after.refreshToken !== before.refreshToken ? "yes" : "no"}; new lifetime ~${Math.round((after.expiresAt - Date.now()) / 60000)} min`);
  });

  const client = makeClient({ tokens: store });

  // 3. User
  let country = tok.country ?? "";
  await attempt("3 user", async () => {
    const r = await unwrap(client.GET("/users/{id}", { params: { path: { id: "me" } } }));
    const u = (r.data as { data?: Res }).data;
    const attrs = u?.attributes ?? {};
    country = typeof attrs.country === "string" ? attrs.country : country;
    const t = store.read()!;
    store.write({ ...t, ...(u?.id ? { userId: u.id } : {}), ...(country ? { country } : {}) });
    const priv: Record<string, string> = {};
    if (u?.id) priv.userId = u.id;
    for (const [k, v] of Object.entries(attrs)) if (typeof v === "string" && k !== "country") priv[k] = v;
    writeJsonAtomic(p.privateValuesFile, { schemaVersion: 1, values: priv }, 0o600);
    saveFixture("03-user", r.data, r.response.headers);
    record("3 user", u?.id && country ? "PASS" : "FAIL", `GET /users/me: id ${u?.id ? "present" : "missing"}, country ${country || "missing"}; fields returned: ${Object.keys(attrs).join(", ") || "none"}`);
  });
  if (!country) {
    record("3 user", "FAIL", "no country; cannot continue");
    return finish();
  }

  // 4. The 10 test songs
  const recorded: (RecordedCase & { song: (typeof SONGS)[number] })[] = [];
  const mediaTags = new Set<string>();
  const fieldSeen: Record<string, number> = {};
  for (const [i, song] of SONGS.entries()) {
    await attempt(`4.${i + 1} ${song.artist} – ${song.title}`, async () => {
      const r = await recordCase(client, cleaner, song.artist, song.title, country);
      recorded.push({ ...r, song });
      for (const t of r.tracks) {
        for (const tag of (t.attributes?.mediaTags as string[] | undefined) ?? []) mediaTags.add(tag);
        for (const f of ["version", "copyright", "isrc", "ai", "accessType", "externalLinks", "popularity"]) {
          if (t.attributes && f in t.attributes) fieldSeen[f] = (fieldSeen[f] ?? 0) + 1;
        }
      }
      const atmos = r.tracks.filter((t) => ((t.attributes?.mediaTags as string[] | undefined) ?? []).some((x) => /ATMOS/i.test(x))).length;
      record(`4.${i + 1} ${song.artist} – ${song.title}`, r.trackIds.length ? "PASS" : "FAIL",
        `${r.trackIds.length} results, ${r.tracks.length} with details, ${atmos} tagged Atmos (${song.tests})`);
    });
  }
  const totalTracks = recorded.reduce((n, r) => n + r.tracks.length, 0);
  record("4 mediaTags seen", [...mediaTags].some((t) => /ATMOS/i.test(t)) ? "PASS" : "INFO",
    [...mediaTags].sort().join(", ") || "none",
    [...mediaTags].some((t) => /ATMOS/i.test(t)) ? undefined : "no Atmos tag: remove atmos-first");
  record("4 fields present", "INFO", Object.entries(fieldSeen).map(([k, v]) => `${k} ${v}/${totalTracks}`).join(", "));

  // 5. ISRC lookup for songs 1, 4, 8
  for (const idx of [0, 3, 7]) {
    const r = recorded.find((x) => x.song === SONGS[idx]);
    if (!r?.firstIsrc) {
      record(`5 isrc ${SONGS[idx]!.title}`, "SKIP", "no ISRC recorded");
      continue;
    }
    record(`5 isrc ${SONGS[idx]!.title}`, "PASS", `${r.isrcCount} versions on first page; next page: ${r.isrcHasNext ? "yes" : "no"}`);
  }

  // 6. Batching with 20 comma-separated IDs
  const allIds = [...new Set(recorded.flatMap((r) => r.trackIds))].slice(0, 20);
  await attempt("6 batching", async () => {
    if (allIds.length < 20) {
      record("6 batching", "SKIP", `only ${allIds.length} distinct track IDs available`);
      return;
    }
    const r = await unwrap(client.GET("/tracks", { params: { query: { "filter[id]": allIds, countryCode: country } } }));
    const n = ((r.data as { data?: unknown[] }).data ?? []).length;
    if (n === 20) {
      record("6 batching", "PASS", "20 of 20 returned with comma-separated filter[id]");
      return;
    }
    const exploded = makeClient({ tokens: store, explodeArrays: true });
    const r2 = await unwrap(exploded.GET("/tracks", { params: { query: { "filter[id]": allIds, countryCode: country } } }));
    const n2 = ((r2.data as { data?: unknown[] }).data ?? []).length;
    record("6 batching", n2 === 20 ? "INFO" : "FAIL", `comma-separated: ${n}/20; repeated keys: ${n2}/20`,
      n2 === 20 ? "use repeated keys (explode: true)" : undefined);
  });

  // 7. Write scope and Idempotency-Key
  let playlistId: string | undefined;
  const name7 = `${prefix}-7`;
  await attempt("7 create", async () => {
    const key = `m0-${Date.now()}`;
    const body = { data: { type: "playlists" as const, attributes: { name: name7, description: "flod M0 test. Safe to delete.", accessType: "UNLISTED" as const } } };
    const first = await client.POST("/playlists", { params: { header: { "Idempotency-Key": key } }, body });
    if (!first.response.ok) {
      saveFixture("07-create-error", first.error, first.response.headers);
      record("7 create", "FAIL", `POST /playlists → ${first.response.status} ${tidalCode(first.error)}`.trim(),
        first.response.status === 403 ? "read-only mode (writes need w_usr or are not allowed)" : undefined);
      return;
    }
    playlistId = (first.data as { data?: { id: string } }).data?.id;
    saveFixture("07-create", first.data, first.response.headers);
    const second = await client.POST("/playlists", { params: { header: { "Idempotency-Key": key } }, body });
    const secondId = (second.data as { data?: { id: string } } | undefined)?.data?.id;
    const same = second.response.ok && secondId === playlistId;
    record("7 create", "PASS", `created unlisted playlist; repeat with same Idempotency-Key: ${second.response.status}, ${same ? "same playlist (no duplicate)" : secondId ? "DIFFERENT playlist (duplicate created)" : "no playlist returned"}`,
      same ? undefined : "rely on the journal; Idempotency-Key does not prevent duplicates");
  });

  // 8. Order and SKIP
  const five = recorded.map((r) => r.trackIds[0]).filter((x): x is string => !!x).slice(0, 5);
  if (playlistId && five.length === 5) {
    await attempt("8 order", async () => {
      const add = await client.POST("/playlists/{id}/relationships/items", {
        params: { path: { id: playlistId! } },
        body: { data: five.map((id) => ({ id, type: "tracks" as const })) },
      });
      if (!add.response.ok) {
        record("8 order", "FAIL", `add → ${add.response.status} ${tidalCode(add.error)}`);
        return;
      }
      const items = await readItems(client, playlistId!, country);
      saveFixture("08-items", { data: items });
      const same = items.map((x) => x.id).join() === five.join();
      record("8 order", same ? "PASS" : "FAIL", same ? "5 tracks added in the order sent" : `sent ${five.join()} got ${items.map((x) => x.id).join()}`,
        same ? undefined : "add one track per call");
      const again = await client.POST("/playlists/{id}/relationships/items", {
        params: { path: { id: playlistId! } },
        body: { data: [{ id: five[0]!, type: "tracks" as const }], meta: { onDuplicates: "SKIP" as const } },
      });
      saveFixture("08-skip", again.data ?? again.error, again.response.headers);
      const skipped = ((again.data as { meta?: { skipped?: unknown[] } } | undefined)?.meta?.skipped ?? []).length;
      record("8 skip", again.response.ok && skipped === 1 ? "PASS" : "INFO", `re-add with SKIP → ${again.response.status}; meta.skipped entries: ${skipped}`);
    });
  } else {
    record("8 order", "SKIP", playlistId ? "fewer than 5 tracks found" : "no playlist (step 7 failed)");
  }

  // 9. v1.1 probes: remove by itemId, move with positionBefore
  if (playlistId) {
    await attempt("9 v1.1 probes", async () => {
      const items = await readItems(client, playlistId!, country);
      const withIds = items.filter((x) => x.meta?.itemId);
      if (withIds.length < 3) {
        record("9 v1.1 probes", "SKIP", `entries with itemId: ${withIds.length}`);
        return;
      }
      const victim = withIds[1]!;
      const del = await client.DELETE("/playlists/{id}/relationships/items", {
        params: { path: { id: playlistId! } },
        body: { data: [{ id: victim.id, type: "tracks" as const, meta: { itemId: victim.meta!.itemId! } }] },
      });
      const afterDel = await readItems(client, playlistId!, country);
      record("9 remove by itemId", del.response.ok && afterDel.length === items.length - 1 ? "PASS" : "FAIL",
        `DELETE → ${del.response.status}; entries ${items.length} → ${afterDel.length}`);
      const last = afterDel[afterDel.length - 1]!;
      const first = afterDel[0]!;
      const mv = await client.PATCH("/playlists/{id}/relationships/items", {
        params: { path: { id: playlistId! } },
        body: { data: [{ id: last.id, type: "tracks" as const, meta: { itemId: last.meta!.itemId! } }], meta: { mode: "INCREMENTAL" as const, positionBefore: first.meta!.itemId! } },
      });
      const afterMove = await readItems(client, playlistId!, country);
      record("9 move with positionBefore", mv.response.ok && afterMove[0]?.meta?.itemId === last.meta?.itemId ? "PASS" : "FAIL",
        `PATCH → ${mv.response.status}; first entry is now the moved one: ${afterMove[0]?.meta?.itemId === last.meta?.itemId ? "yes" : "no"}`);
    });
  } else {
    record("9 v1.1 probes", "SKIP", "no playlist");
  }

  // 10. Listing the owner's playlists
  await attempt("10 listing", async () => {
    const names: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await unwrap(client.GET("/playlists", {
        params: { query: { "filter[owners.id]": ["me"], countryCode: country, ...(cursor ? { "page[cursor]": cursor } : {}) } },
      }));
      const doc = r.data as { data?: Res[]; links?: { next?: string } };
      if (page === 0) saveFixture("10-playlists", r.data, r.response.headers);
      names.push(...(doc.data ?? []).map((x) => String(x.attributes?.name ?? "")));
      cursor = doc.links?.next ? new URL(doc.links.next, "https://x").searchParams.get("page[cursor]") ?? undefined : undefined;
      if (!cursor) break;
    }
    const m0Found = names.includes(name7);
    const app = values["app-playlist"];
    const appFound = app ? names.includes(app) : undefined;
    record("10 listing", names.length ? "PASS" : "FAIL",
      `${names.length} playlists; M0 playlist listed: ${playlistId ? (m0Found ? "yes" : "no") : "n/a"}; app playlist ${app ? `"${app}" listed: ${appFound ? "yes" : "no"}` : "not given (pass --app-playlist)"}`);
  });

  // 11. Rate limit, retries off
  await attempt("11 rate limit", async () => {
    const raw = makeClient({ tokens: store, retries: false });
    const start = Date.now();
    let calls = 0;
    let hit: Response | undefined;
    while (calls < 200 && Date.now() - start < 60_000) {
      const r = await raw.GET("/searchResults", { params: { query: { "filter[query]": "Space Magic Fly", countryCode: country } } });
      calls++;
      if (r.response.status === 429) {
        hit = r.response;
        break;
      }
    }
    const secs = ((Date.now() - start) / 1000).toFixed(1);
    if (hit) {
      const hdr = [...hit.headers].filter(([k]) => /rate|retry/i.test(k)).map(([k, v]) => `${k}=${v}`).join(", ");
      saveFixture("11-rate-limit", await hit.clone().json().catch(() => ({})), hit.headers);
      record("11 rate limit", "INFO", `first 429 after ${calls} calls in ${secs}s; headers: ${hdr || "none"}`);
    } else {
      record("11 rate limit", "INFO", `no 429 in ${calls} calls over ${secs}s (~${(calls / Number(secs)).toFixed(1)} calls/s, one at a time)`);
    }
  });

  // 12. Listener login
  record("12 listener login", "INFO", loginMethod === "listener" ? "listener caught the redirect" : "not tested this run (token already existed)");

  return finish();

  function finish(): void {
    const lines = [
      "# M0 results",
      "",
      `* **Run:** ${prefix}`,
      `* **Spec version:** see spec/README.md`,
      `* **Test playlists created:** names start with \`${prefix}\`. Delete them in the TIDAL app.`,
      "",
      "| Step | Result | Measured | Fallback applied |",
      "|---|---|---|---|",
      ...rows.map((r) => `| ${r.step} | ${r.result} | ${r.value.replace(/\|/g, "\\|")} | ${r.fallback ?? ""} |`),
      "",
      "## Decisions changed",
      "",
      "_To be filled in by the owner and implementer after reading the table above._",
      "",
    ];
    writeFileSync(join(ROOT, "docs", "M0-results.md"), lines.join("\n"));
    console.log("\nWrote docs/M0-results.md");
  }
}

main().catch((e) => {
  console.error(e instanceof FlodError ? e.line() : e);
  process.exitCode = 1;
});
