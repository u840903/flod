# M0 results

* **Run:** flod-m0-20261209-0056
* **Spec version:** see spec/README.md
* **Test playlists created:** names start with `flod-m0-20261209-0056`. Delete them in the TIDAL app.

| Step | Result | Measured | Fallback applied |
|---|---|---|---|
| 1 login | PASS | via existing token; scopes: search.read user.read playlists.write playlists.read; token valid ~239 min; refresh token: yes |  |
| 2 refresh | PASS | refreshed; refresh token rotated: no; new lifetime ~240 min |  |
| 3 user | PASS | GET /users/me: id present, country SE; fields returned: username, country, email, emailVerified, developerAccessTier |  |
| 4.1 Jean-Michel Jarre – Oxygène (Part IV) | PASS | 20 results, 20 with details, 0 tagged Atmos (remaster, compilations, believed Atmos) |  |
| 4.2 Space – Magic Fly | PASS | 20 results, 20 with details, 0 tagged Atmos (single vs album vs compilations) |  |
| 4.3 Cerrone – Supernature | PASS | 20 results, 20 with details, 3 tagged Atmos (album vs 12-inch edits and remixes) |  |
| 4.4 Kraftwerk – Trans-Europe Express | PASS | 20 results, 20 with details, 2 tagged Atmos (original vs 3-D live re-recording, believed Atmos) |  |
| 4.5 Pink Floyd – Time | PASS | 20 results, 20 with details, 0 tagged Atmos (control: known Atmos release) |  |
| 4.6 Gazebo – I Like Chopin | PASS | 20 results, 20 with details, 0 tagged Atmos (Italo single, 12-inch mixes, compilations) |  |
| 4.7 Ryan Paris – Dolce Vita | PASS | 20 results, 20 with details, 0 tagged Atmos (compilation-heavy hit, re-recordings) |  |
| 4.8 Toto Cutugno – L'italiano | PASS | 20 results, 20 with details, 0 tagged Atmos (re-recordings and live versions) |  |
| 4.9 Umberto Tozzi – Gloria | PASS | 20 results, 20 with details, 0 tagged Atmos (cover by Laura Branigan must be filtered) |  |
| 4.10 Kraftwerk – The Robots | PASS | 20 results, 20 with details, 1 tagged Atmos (original vs 1991 re-recording) |  |
| 4 mediaTags seen | PASS | DOLBY_ATMOS, HIRES_LOSSLESS, LOSSLESS |  |
| 4 fields present | INFO | copyright 200/200, isrc 200/200, accessType 200/200, externalLinks 200/200, popularity 200/200, version 56/200 |  |
| 5 isrc Oxygène (Part IV) | PASS | 2 versions on first page; next page: no |  |
| 5 isrc Trans-Europe Express | PASS | 1 versions on first page; next page: no |  |
| 5 isrc L'italiano | PASS | 1 versions on first page; next page: no |  |
| 6 batching | PASS | 20 of 20 returned with comma-separated filter[id] |  |
| 7 create | PASS | created unlisted playlist; repeat with same Idempotency-Key: 201, same playlist (no duplicate) |  |
| 8 order | PASS | 5 tracks added in the order sent |  |
| 8 skip | PASS | re-add with SKIP → 200; meta.skipped entries: 1 |  |
| 9 remove by itemId | PASS | DELETE → 200; entries 5 → 4 |  |
| 9 move with positionBefore | PASS | PATCH → 200; first entry is now the moved one: yes |  |
| 10 listing | PASS | 9 playlists; M0 playlist listed: yes; app playlist "flod" listed: no |  |
| 11 rate limit | INFO | first 429 after 17 calls in 6.3s; headers: retry-after=4 |  |
| 12 listener login | INFO | not tested this run (token already existed) |  |

## Decisions changed

Proposed by the implementer on 2026-12-09. **Pending the owner's confirmation**; nothing in the design changes until then.

Two M0 runs were made. The first found a bug in flod's own search parsing (TIDAL returns `data` as an array); the table above is from the second run. Test playlists to delete in the TIDAL app: `flod-m0-20261209-0055-7` and `flod-m0-20261209-0056-7`.

| # | Finding | Proposed change |
|---|---|---|
| 1 | `DOLBY_ATMOS` appears in `mediaTags` (6 of 200 tracks), along with `HIRES_LOSSLESS` and `LOSSLESS`. | Keep `atmos-first` and the Atmos alternative (D10, D11). Use the exact tag `DOLBY_ATMOS`. |
| 2 | Pink Floyd "Time" had no Atmos version in its top 20 search results, although an Atmos release exists. | Accept that Atmos is offered only "when found among the versions searched" (Goal 4 wording already says this). |
| 3 | The `ai` field was absent on all 200 tracks. | Keep the `ai` flag but treat a missing field as "not AI". Don't rely on it. |
| 4 | `version` is set on 56 of 200 tracks; `copyright`, `isrc`, `accessType`, `externalLinks` and `popularity` on all 200. `albumType` is ALBUM 122, SINGLE 29, EP 6. | No change; matches the design's assumptions. |
| 5 | An ISRC lookup returned only 1–2 versions per recording. Remasters and compilations mostly have their own ISRCs. | **Drop the ISRC widening step** (matching step 5). It costs up to one call per candidate and adds almost nothing. Keep using ISRC siblings among the search results for the evidence year. |
| 6 | Each search returns 20 track IDs, so details cost one call per candidate, not 3–5 in total as the design estimated. | **Use the top 10 search results per candidate.** About 45 searches + 23 detail calls ≈ 70 calls per 45-candidate match. |
| 7 | Rate limit: the first `429` came after 14–17 calls in about 5–6 seconds, with `Retry-After: 4`. | **Space calls at least 350 ms apart** so a 45-candidate match (~70 calls, ~25–40 s) rarely hits `429`. Keep `Retry-After` handling as a backstop. |
| 8 | Creating a playlist works with `playlists.write` alone (no `w_usr`). `Idempotency-Key` prevents a duplicate create. | No read-only fallback needed. Keep `Idempotency-Key` on create. |
| 9 | Adding keeps the order sent. `onDuplicates: SKIP` reports skipped tracks in `meta.skipped`. Remove by `itemId` and move with `positionBefore` both work. | No change for v1. v1.1 can edit playlists in place; the "save as v2" fallback isn't needed. |
| 10 | Listing returned 9 playlists (all unlisted, including the M0 ones), but not the owner's app playlist "flod". | Resolved 2026-12-09: the owner created "flod" in the app and a second listing returned it (10 playlists). App-made playlists are listed. |
| 11 | Login through the local listener worked when Claude ran it. The token lasts about 4 hours; the refresh token does not change on refresh. | No change. `flod login finish` stays as the fallback. |
| 12 | The client secret was configured and sent. Whether login works without it was not tested. | No change; keep sending it when configured. |
