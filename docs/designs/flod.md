# flod: build TIDAL playlists from a prompt

*   **Author:** Jan Griffioen-Jarfalk
*   **Status:** Implemented (revision 2, after a five-stage design review; Steps 0–6 done 2026-12-09)
*   **Date:** 2026-12-09

--------------------------------------------------------------------------------

## Overview

flod is a small command-line tool that runs on the owner's Mac. Claude Code drives it. The owner asks for a playlist in plain words, such as "2 hours of 70s French electro". Claude suggests tracks from its own music knowledge. flod then:

* looks each track up through TIDAL's official API;
* picks the original version;
* records the audio quality;
* keeps everything as a numbered draft that the owner revises in chat.

When the owner says "save to TIDAL", flod shows a preview. After the owner confirms, it creates the playlist in their account.

The split of work is fixed:

* **Claude:** taste, and how the request is interpreted.
* **flod's code:** the facts and every write to TIDAL. The facts are which TIDAL version matched, track lengths, totals, and what will be written.

This document plans two stages in detail:

* **M0:** a short test against the real API.
* **v1:** creating new playlists.

v1.1, which edits existing playlists, is described only by what it needs. Its detailed plan is written after M0.

### Readers and words

* **"The owner"** is the person who uses flod. The owner writes no code.
* **"The implementer"** is the Claude session that builds or maintains flod from this document. It has no memory of the design conversation.
* **"Claude"**, when describing how flod is used, is the Claude Code session that runs flod commands for the owner.

A glossary is at the end of this section. This document replaces the earlier brainstorm brief and review reports, which are not kept in the repository.

### Owner decisions (fixed constraints)

| ID | Decision |
|---|---|
| D1 | Build our own tool. Do not adopt or fork existing TIDAL MCP servers. |
| D2 | Use TIDAL's official API only. Never use `tidalapi` or TIDAL's app endpoints. If an operation is missing, cut the feature back (see "Risks and fallbacks"). |
| D3 | TypeScript, run directly by Node 26. No build step. |
| D4 | Editing (v1.1) works by loading the whole playlist, editing a copy, and saving only the differences. |
| D5 | The draft lives in a local file that code owns, not only in chat. |
| D6 | Saving takes a preview ID, never a list of track IDs typed by Claude. |
| D7 | v1 creates new playlists only. Until v1.1, "update X" means: load X, edit it, and save it as a new playlist "X (v2)". |
| D8 | The fallback table in "Risks and fallbacks" is accepted before M0 runs. |
| D9 | Track order matters. |
| D10 | Prefer the best audio quality: Dolby Atmos if available, otherwise hi-res, otherwise lossless. |
| D11 | Original version against Atmos is a per-draft setting, `qualityMode`: `original-first` (the default) or `atmos-first`. The default is reviewed after 5–10 real playlists. |
| D12 | A command-line tool plus a Claude Code skill. No MCP server in v1. |
| D13 | Types generated from a saved copy of TIDAL's spec (`openapi-typescript`). Calls go through `openapi-fetch`. |
| D14 | The token is stored in a file outside the repo, readable only by the owner. |
| D15 | The owner can play Dolby Atmos and will do the TIDAL developer portal setup. |

### Glossary

* **Candidate:** a track Claude suggests. It has artist, title, and optionally year, album and note.
* **Claim:** the candidate as Claude sent it, stored unchanged.
* **Version:** one TIDAL track that might be the candidate. For example, the 1977 album track, a 2014 remaster, or a live recording.
* **Version class:** the kind of version: `original`, `remaster`, `single`, `deluxe`, `compilation`, `live`, `remix`, `cover`, `karaoke` or `rerecording`.
* **Audio quality:** the best quality TIDAL lists for a version: `atmos`, `hires`, `lossless` or `unknown`.
* **Quality mode:** the per-draft setting `original-first` or `atmos-first`.
* **Match:** the version flod picked for a row.
* **Row:** one candidate plus its match, status, flags and alternatives. Each row has a fixed number.
* **Draft:** a local file holding the rows, rules and order for one playlist in progress.
* **Preview:** a stored, numbered save plan that the owner has seen. "Apply" carries out a preview.
* **Journal:** a per-preview file recording each write call, and the ID of the playlist created.
* **Call:** one HTTP request to TIDAL. This document always says "call", never "request" or "lookup".
* **Scope:** a permission the owner grants at login, for example `playlists.write`.
* **Fixture:** a recorded TIDAL response, with private data removed, used in offline tests.
* **Golden list:** 50 songs with the agreed correct TIDAL version, used to score version choice.
* **M0:** the first API test against the real account.

## The Problem

The owner regularly wants long themed playlists, about 2 hours each, for example "70s French electro" or "classic Italian songs from the 80s–90s". Today there are two ways:

1. **Build it by hand in the TIDAL app.** That means 30–40 searches per playlist: choose a version, add it, repeat.
2. **Ask ChatGPT for a list with TIDAL links.** This has worked well for choosing tracks. But the owner still opens every link and adds each track by hand. Opening the links is also how wrong or made-up tracks get caught.

Other options don't solve it:

* **TIDAL's radio and mixes** can't follow rules like "nothing after 1979".
* **Text-import services** (TuneMyMusic, Soundiiz) build a playlist from a pasted list. But they take whatever version matches first, often a compilation, live recording or cover, and they can't revise a playlist in a controlled way.

flod closes the gap between a good list and a finished playlist. It does the lookup and the version choice in code, and shows in one table what it found and why. It writes to TIDAL only after a preview.

Two risks shape the design:

* **Wrong tracks that look right.** Every row shows Claude's claim next to TIDAL's match, with a status, flags and a link.
* **Writes to the owner's account.** Saving always shows a preview first, and writes only what the preview showed.

## Goals

1. **Prompt to finished playlist without using the TIDAL app.** No manual searching, link opening or adding.
2. **Length on target.** (Softened by the owner on 2026-12-09: "2h isn't that important". The target and ±5 minutes are shown as a guide; flod and Claude don't enforce them.) A saved playlist is within ± 5 minutes of the target (2 hours unless the prompt says otherwise). TIDAL's durations are summed by code.
3. **Original version, chosen the same way every time.** On the golden list of 50 songs, flod picks the agreed version for at least 40 (80%). This rises to 90% after real use. Every row states why its version was chosen.
4. **Audio quality visible and selectable.** Every row shows its audio quality. When an Atmos version of the same song is among the versions flod searched, it is listed as an alternative (for example "12b"), or picked when the mode is `atmos-first`.
5. **Doubtful rows are visible.** Each row shows Claude's claim, TIDAL's match, a status (`matched`, `ambiguous` or `not_found`) and flags (`year_conflict`, `rule_broken`, `ai`, `duplicate`). A `not_found` row is never filled with a guess.
6. **Revise with short commands.** Commands look like "drop 7 12", "use 15b" and "rule year<=1979". Row numbers never change. flod prints only the rows that changed, plus totals.
7. **Safe writes.** A save writes exactly the previewed tracks in the previewed order. A failure says what was written and how to finish. A second save of an edited draft always creates a new playlist and never changes the earlier one.
8. **Maintainable without the owner writing code.** A later Claude session can find and fix a break caused by a TIDAL change, using `flod doctor`, offline tests and the saved spec.

## Non-Goals

* **The unofficial TIDAL API.**
* **Editing existing playlists in v1.** That is v1.1, after M0.
* **An MCP server in v1.**
* **Multiple users, hosting or scheduled refreshes.**
* **Other streaming services.**
* **Audio analysis, cover art, or learning the owner's taste.**
* **Outside music databases (MusicBrainz, Discogs) in v1.** TIDAL's own data plus Claude's claim is tried first. A database is added only if year conflicts turn out common in real use.
* **Deleting playlists, or refilling automatically to the target length.**
* **Genre information from TIDAL.** The track data has no genre field. Any genre in the draft is Claude's claim.
* **Rules other than year limits in v1.** For example artist exclusions or a maximum per artist. Claude applies style requests by choosing which rows to drop.

## Open Questions

M0 (2026-12-09, `docs/M0-results.md`) answered the API questions:
* **Atmos:** TIDAL tags Atmos versions `DOLBY_ATMOS`.
* **Writes:** they need only `playlists.write`.
* **Duplicate creates:** `Idempotency-Key` prevents them.
* **Order:** adding tracks keeps the order sent.
* **Batching:** comma-separated `filter[id]` works.
* **Rate limit:** the first `429` comes after about 15 calls in 5 seconds, with `Retry-After: 4`.
* **Editing:** removing by `itemId` and moving with `positionBefore` both work.

Still open:

* ~~**Listing app-made playlists.**~~ Resolved 2026-12-09: after the owner created "flod" in the app, `GET /playlists?filter[owners.id]=me` listed it. App-made playlists are listed. (Empty playlists come back without `numberOfItems`; flod shows "?".)
* **v1.1 conflict handling.** If the owner changed a playlist in the app while editing it in flod, should flod redo the edits on the fresh copy automatically, or show them again first? Deferred until v1.1 planning.

## Critical User Journeys (CUJs)

### CUJ 1: First-time setup

*   **Given**: The repo is cloned, Node 26 is installed, and the owner has a TIDAL account and a TIDAL developer account.
*   **When**: The owner asks Claude to set flod up. Claude follows `docs/setup.md`. The owner registers the app (Claude gives one step at a time), pastes the client ID into chat, and clicks the login link that `flod login` prints.
*   **Then**: `flod doctor` prints `OK` for config, token, scopes, user record, search and track details. The token file is at `~/.config/flod/token.json` with mode 0600, and the repo folder holds no personal data.

### CUJ 2: Create a draft from a prompt

*   **Given**: flod is set up and logged in.
*   **When**: The owner says "make me 2 hours of 70s French electro".
*   **Then**:
    * Claude writes a 2–4 line interpretation and runs `flod draft new` with it.
    * Claude sends about 45 candidates to `flod match`.
    * flod prints the numbered table, the total time against the target, a "Check these" list and a "Not found" list. That output is at most 32,000 characters.

### CUJ 3: Revise the draft

*   **Given**: A draft exists.
*   **When**: The owner says "drop 7 and 12, use 15b, nothing after 1979".
*   **Then**:
    * Claude runs `flod draft edit <id> "drop 7 12" "use 15b" "rule year<=1979"`.
    * Rows 7 and 12 are marked dropped and keep their numbers.
    * Row 15 switches to its alternative.
    * Rows whose year breaks the new rule get the `rule_broken` flag.
    * Only the changed rows and the new totals are printed.

### CUJ 4: Save to TIDAL

*   **Given**: The draft is close to the target length.
*   **When**: The owner says "save to TIDAL".
*   **Then**:
    * Claude runs `flod save preview`. It prints one plain sentence, for example "This will CREATE a new playlist '70s French Electro' with 38 tracks, 2:01:40". Then come the numbered list and the "Check these" rows.
    * After the owner confirms, Claude runs `flod save apply <previewId>`. Claude Code asks permission first.
    * flod creates the playlist as unlisted, adds the tracks in order, reads the playlist back to compare, and prints the link.
    * If it fails partway, flod prints how many tracks were saved and says to run the same apply again. A second apply adds only the missing tracks.

### CUJ 5: Something broke after a TIDAL change

*   **Given**: A command that worked before now fails.
*   **When**: The owner tells Claude it broke.
*   **Then**: Claude follows CLAUDE.md:
    1. Run `flod doctor`, which names the failing call, HTTP status and TIDAL request ID.
    2. Run `npm run spec:update` and `git diff --stat spec/`.
    3. Run `npm run gen:types && npm run typecheck` to see which code no longer fits.
    4. Fix `src/tidal/adapter.ts`.
    5. Confirm with `npm test` and `flod doctor`.

    The owner never reads or edits code.

## Risks and fallbacks

Each row was agreed before M0 runs (D8). If a check fails, the implementer applies the fallback and records it in `docs/M0-results.md`. No other workaround is allowed. In particular, never simulate reorder by removing and re-adding tracks, and never use unofficial endpoints.

| If M0 shows… | Then flod… |
|---|---|
| Search or track details don't work | Stops. The owner uses TuneMyMusic or Soundiiz with a list from Claude. |
| Search works, but creating playlists or adding tracks doesn't, including when writes need `w_usr` | Becomes read-only: the draft table, with checked TIDAL links, is the result. The owner adds tracks by hand, as in the ChatGPT workflow but without the checking. |
| Adding tracks doesn't keep the order they were sent in | Adds one track per call, in order. Slower, but correct. |
| Comma-separated `filter[id]` doesn't work | The client sends repeated keys instead (`explode: true`). |
| `mediaTags` never contains an Atmos value | Removes `atmos-first`. Audio quality is only `hires`, `lossless` or `unknown`. |
| The `Idempotency-Key` header has no effect | Safety rests on the journal alone, which records the playlist ID right after create. |
| The listener login doesn't finish when Claude runs it | The owner uses `flod login finish <redirect address>`, pasting the address from the browser. |
| Rate limits make 45 candidates take over 90 seconds | The number in the speed requirement is updated to the measured value. Matching stays one call at a time. |
| (v1.1) Removing by `itemId` or moving with `positionBefore` doesn't work | v1.1 editing becomes "save as X (v2)" only. |

Other risks:

* **Version choice depends on text.** The keyword rules may misjudge this catalog. Mitigation: the golden list with its 80% bar, `ambiguous` rows listed under "Check these", and the owner can always pick another version.
* **TIDAL dates are mostly reissue dates.** Mitigation: the year check is one-sided (see "Version choice"), and the claim year is shown next to TIDAL's.
* **AI-made sound-alikes.** Mitigation: the `ai` flag, and such tracks are never picked automatically.
* **Leaking personal data into the public repo.** Mitigation: a cleaner that keeps only listed fields, a privacy test, and gitleaks before each commit.

## Technical Plan (Architecture)

### Shape

flod is one TypeScript project, run directly by Node 26. It has four parts:

1. **Skill** (`.claude/skills/flod/SKILL.md`). The rules for how Claude runs a session. It holds no TIDAL facts.
2. **CLI** (`flod <command>`). Parses arguments, calls the core and the adapter, prints text. This is the only part Claude talks to.
3. **Core** (pure code: no network, no disk). Classifying and ranking versions, rules, draft operations, totals, save plans, and rendering text.
4. **TIDAL adapter.** The only code that knows TIDAL's request and response shapes. It turns JSON:API responses into small internal types. It also handles login, token, retries and batching.

```text
 Owner ──chat──▶ Claude Code ──(skill)──▶ flod CLI
                                              │
                       ┌──────────────────────┼─────────────────────┐
                       ▼                      ▼                     ▼
                 Core (pure)            Local store           TIDAL adapter
            classify, rank, rules,    ~/.flod/drafts/        client (fetch wrapper,
            draft ops, totals,        ~/.flod/previews/      Retry-After, refresh),
            save plan, render         ~/.config/flod/        adapter (JSON:API →
                                      (config, token)        internal types)
                                                                    │
                                                                    ▼
                                                        openapi.tidal.com/v2
```

The core never imports the adapter or the store. Commands pass adapter results into core functions and save core results through the store.

### Commands

Every command prints plain text in the formats under "Output formats". On failure it prints one line, `ERROR <CODE>: <what happened>. <what to do>`, and exits with code 1.

| Command | What it does | Writes to TIDAL |
|---|---|---|
| `flod login` | Browser login with OAuth authorization code and PKCE. Saves the PKCE verifier and state to `~/.config/flod/pending-login.json`, prints the login link, runs `open <link>`, and waits up to 9 minutes for the redirect on `127.0.0.1:8765`. On success it saves the token and the user's ID and country. | No |
| `flod login finish <redirect address>` | Finishes a pending login from an address the owner pasted from the browser. For use when the listener didn't catch the redirect. | No |
| `flod logout` | Deletes the token file. | No |
| `flod doctor` | Read-only live checks (see file 15). | No |
| `flod draft new --title <t> --interpretation <text> [--target <minutes>] [--quality original-first\|atmos-first]` | Creates a draft and prints its ID. | No |
| `flod draft list` | Lists drafts, newest first: ID, title, active row count, total time, date. | No |
| `flod draft show <id>` | Prints the full table and the footer. | No |
| `flod draft edit <id> <op> [<op> …]` | Applies the operations in order. Either all of them succeed or none do. Prints the changed rows and the footer. | No |
| `flod match <id>` | Reads candidates as JSON on stdin, matches all of them, then adds them as rows in one write to the draft file. Prints the new rows and the footer. | No |
| `flod playlists` | Lists the owner's playlists: name, track count, length, link. | No |
| `flod load <link or id>` | Copies an existing playlist into a new draft titled "<name> (v2)". | No |
| `flod save preview <id> [--name <n>]` | Builds and stores the save plan, then prints the preview. | No |
| `flod save apply <previewId>` | Carries out the stored plan, then reads the playlist back and compares. | Yes |

**Edit operations** (each is one command-line argument, quoted):

* `drop <n> [<n> …]` and `restore <n> [<n> …]`
* `use <n><a|b|c>`: switch to that alternative.
* `move <n> <position>`: position is 1-based, in the active order.
* `rule year<=<YYYY>`, `rule year>=<YYYY>` and `rule clear`
* `quality original-first|atmos-first`: re-ranks every row with stored versions. No new calls.
* `note <text>`: appends a free-text note for Claude, for example "less disco".

Claude Code's project settings allow every flod command without asking, except `flod save apply` and `flod logout`.

### Data types

These are the internal types. They don't depend on TIDAL's response shapes. "?" means the field may be missing.

```text
TrackVersion {
  id: string; isrc: string; title: string; version?: string
  artists: { id: string; name: string }[]          // in TIDAL's order; the first is treated as the main artist
  album: { id: string; title: string; albumType?: "ALBUM"|"EP"|"SINGLE";
           releaseDate?: string; copyright?: string; artistNames: string[] }
  durationSeconds: number; mediaTags: string[]; ai?: boolean
  accessType?: "PUBLIC"|"UNLISTED"|"PRIVATE"; popularity?: number; link?: string  // link from externalLinks
  copyright?: string                                // the track's own copyright text, which usually carries the ℗ year (M0)
}
PlaylistSummary { id; name; numberOfItems?; durationSeconds?; link? }
PlaylistEntry   { itemId: string; trackId: string }
UserInfo        { id: string; country: string }

Candidate { artist: string; title: string; year?: number; album?: string; note?: string }

Match = TrackVersion & { cls: VersionClass; audioQuality: "atmos"|"hires"|"lossless"|"unknown";
                         evidenceYear?: number; evidenceSource?: "release"|"copyright"; reason: string }

Row {
  n: number                         // fixed, never reused
  state: "active"|"dropped"
  claim: Candidate
  status: "matched"|"ambiguous"|"not_found"
  match: Match | null               // null only when status is not_found
  alternatives: Match[]             // up to 3, labelled a, b, c in order
  versions: TrackVersion[]          // every version considered; used to re-rank without new calls
  flags: ("year_conflict"|"rule_broken"|"ai"|"duplicate")[]
  chosen?: true                     // set by `use`; `quality` leaves the row alone
}

Draft {
  schemaVersion: 1; id: string; title: string; interpretation: string; createdAt: string
  targetSeconds: number; toleranceSeconds: 300; qualityMode: "original-first"|"atmos-first"
  rules: { yearMax?: number; yearMin?: number }; notes: string[]
  rows: Row[]; order: number[]      // row numbers of active rows, in playlist order
  source?: { playlistId: string; name: string; entries: PlaylistEntry[] }   // set by flod load
}

Preview {
  schemaVersion: 1; id: string; draftId: string; draftHash: string; createdAt: string
  name: string; description: string; trackIds: string[]
  items: { n; trackId; artist; title; seconds }[]       // for printing the preview
  checkThese: { n: number; why: string }[]; leftOut: { n: number; why: string }[]; totals: Totals
}

Journal { schemaVersion: 1; previewId: string; playlistId?: string; steps: { call; status; requestId?; at }[] }

Totals { activeCount; matchedSeconds; targetSeconds; deltaSeconds; withinTolerance: boolean;
         notFound: number; ambiguous: number; flagged: number }
```

`draftHash` is the SHA-256 of the draft file's full JSON, with object keys sorted. Any change to a saved draft changes the hash.

### Matching

For one `flod match` run, with all calls made one at a time:

1. **Search.** For each candidate, call `GET /searchResults?filter[query]=<artist> <title>&include=tracks&countryCode=<CC>` and keep the first 10 track IDs. (M0: each search returns 20.)
2. **Details.** Collect the track IDs from all searches. Call `GET /tracks?filter[id]=<up to 20 IDs>&include=albums.artists,artists&countryCode=<CC>` for each group of 20. (`albums.artists` brings each album's artists, needed to spot "Various Artists" compilations; checked live on 2026-12-09.)
3. **Filter**, for each candidate:
   * Keep versions whose first artist matches the claim's artist with a similarity of 0.9 or more after normalizing. Normalizing means: lower case, accents removed, a leading "the" removed, and anything after "feat.", "ft." or "&" removed.
   * Keep versions whose title matches with a similarity of 0.85 or more after removing version text in brackets or after a dash. Part numbers are kept and compared: "Oxygène (Part IV)" matches "Oxygène, Pt. 4" but never "Pt. 2" (M0 fixtures). A bracket at the very start is part of the title: "(Do You Have) The Force" (golden list).
   * Drop versions whose `accessType` is not `PUBLIC`.
4. **Classify** each remaining version (see "Version choice").
5. **Rank and set the status** (see "Version choice").
6. **Duplicates.** If two rows pick the same track ID, or the same ISRC, the later row gets the `duplicate` flag.
7. **Write.** Add all rows to the draft in one atomic write, then print. If a call fails for good (see "Calls and errors"), nothing is written. Running the command again starts over.

The expected cost for 45 candidates is 45 searches and about 23 detail calls: about 70 calls, or 25–40 seconds with the call spacing below. (M0: an ISRC lookup returned only 1–2 versions per recording, because remasters and compilations mostly have their own ISRCs, so flod doesn't make one.) Matches are stored in the draft, so revisions make no new calls. There is no cache.

### Version choice

**Classes.** The class rules live in `src/core/rank-rules.ts` as typed constants. Each version is tested against the classes below in this order, and the first one that matches wins:

| Class | Matches when |
|---|---|
| `karaoke` | "karaoke", "instrumental version" or "ringtone" appears in the version, track title or album title. Keywords are matched as whole words, with accents removed; unless a row says otherwise, they are looked for in the track title, version and album title. |
| `cover` | The first artist doesn't match the claim, but the title does. Also: "tribute", "originally performed", "made famous" or "in the style of". |
| `live` | "live", "en concert", "dal vivo", "in concerto" or "unplugged". |
| `remix` | "remix", "rmx", "mix", "dub", "edit", "extended" or "maxi", in the track title or version, except "original mix", "radio edit", "single edit", "single version" and "radio version". (M0: Gazebo's "(Single Edit)" with ℗1982 is the original 7" version.) |
| `rerecording` | "re-recorded", "rerecorded", "2.0", "new version", "nuova versione", "symphonic", or a language version such as "Spanish Version" or "[German Version]" (M0: Tozzi, Kraftwerk). |
| `compilation` | The album's `artistNames` include "Various Artists" (or "Artisti Vari", "Artistes Divers", "Varios Artistas"); or the album title contains "best of", "greatest hits", "hits", "collection", "anthology", "essential", "gold", "the very best", "le meilleur", "il meglio", "successi" or "grandes exitos". |
| `remaster` | "remaster", "remastered", "anniversary", "deluxe remaster" or "expanded". |
| `deluxe` | "deluxe", "special edition", "bonus track". |
| `single` | `albumType` is `SINGLE` or `EP`. |
| `original` | None of the above. |

**Audio quality** is read from `mediaTags`, separately from the class:
* `DOLBY_ATMOS` → `atmos`;
* otherwise `HIRES_LOSSLESS` → `hires`;
* otherwise `LOSSLESS` → `lossless`;
* otherwise `unknown`.

An original that is tagged Atmos stays class `original`.

**Never picked automatically:** `live`, `remix`, `cover`, `karaoke`, `rerecording`, and any version with `ai: true`.

**Ranking.** These classes can be picked automatically, in this order: `original`, `remaster`, `single`, `deluxe`, `compilation`.

* **Era first** (added at Step 3 from the M0 fixtures). A version's year is the earlier of its album's release year and its ℗ year. The reference year is the claim's year, or else the earliest year among the auto-pickable versions. Versions more than 2 years after the reference year are sorted after all versions that fit, in both modes. Without this, Kraftwerk's 2017 "3-D" re-recordings, which carry no keyword, would beat the 1978 album.
* **`original-first`:** sort by class, then audio quality (atmos > hires > lossless > unknown), then the earliest `releaseDate`, then the higher `popularity`.
* **`atmos-first`:** versions with `atmos` audio quality come first, and are then sorted as for `original-first`. All other versions follow, sorted as for `original-first`.
* **Album hint:** if the candidate has an `album` and a version's album title matches it (similarity 0.85 or more), that version moves to the front of its class, and always counts as fitting the era.
* **Pick:** the first version in the sorted list.
* **Alternatives:** the next 2 versions, plus the best `atmos` version if it isn't already among them. At most 3 in total. A version with the same ISRC and audio quality as one already offered is skipped, because it is the same recording.

**Status:**
* No versions remain after filtering → `not_found`. The row has no match and isn't counted in totals.
* All remaining versions are never-pick-automatically versions → `ambiguous`. The best of them is the match, and it is listed under "Check these".
* The top two are auto-pickable, in the same class with the same audio quality, on different albums with different ISRCs, with years (as in "Era first") more than 2 years apart, and the album hint doesn't settle it → `ambiguous`. The top one is kept as the match.
* Otherwise → `matched`.

**Year.** The evidence year is the earliest of:
* the release years of all versions considered with the pick's ISRC;
* the year after ℗ (or "(P)") in the pick's copyright text.

`year_conflict` is set only when the evidence year is **more than 2 years earlier** than the claim's year. A later TIDAL year is normal, because most TIDAL dates are reissues.

**Year rules** use the claim's year when there is one, otherwise the evidence year. A row that breaks a rule gets `rule_broken`. Flagged rows stay active until they are dropped.

`ai` is set whenever the match has `ai: true`. A missing `ai` field means "not AI". (M0 saw no `ai` field on any of 200 tracks. The owner has AI content turned off in TIDAL, which may explain this.)

**Reason text** is built from the classification evidence, for example "original album 1977 (Polydor ℗1977)", "remaster of original album (2014)" or "only a live version found".

### Saving

`flod save preview <id> [--name <n>]`:

1. Loads the draft. The plan's tracks are the matched active rows in `order`, skipping `not_found` rows and rows flagged `duplicate`.
2. The name is `--name` if given, otherwise the draft title, cut to 250 characters. The description is "Made with flod · <count> tracks · <h:mm:ss>". It contains no prompt text and no draft ID.
3. "Check these" lists every planned row whose status is `ambiguous` or that has flags, each with a reason.
4. Stores the preview, including `draftHash`, and prints the preview (see "Output formats").
5. If an earlier preview of this draft was applied, the preview adds: "An earlier save of this draft exists: <link>. This creates another playlist."

`flod save apply <previewId>`:

1. Loads the preview and its draft. If the draft's current hash differs from `draftHash`, it stops with `PREVIEW_STALE`.
2. Loads or creates the journal.
3. If the journal has no `playlistId`:
   * call `POST /playlists` with name, description and `accessType: "UNLISTED"`, and the header `Idempotency-Key: <previewId>`;
   * save the new ID to the journal immediately.

   (TIDAL offers only PUBLIC and UNLISTED. UNLISTED is the most private option.)
4. Reads the playlist's current track IDs (`GET /playlists/{id}/relationships/items`, all pages). If they aren't the first tracks of the plan, in the same order, it stops with `PLAYLIST_CHANGED` and writes nothing.
5. Adds the remaining tracks in order, in groups of 50, with `POST /playlists/{id}/relationships/items` and `meta.onDuplicates: "SKIP"`. A track that TIDAL reports in `meta.skipped` as `ALREADY_PRESENT` counts as present. Each call is written to the journal.
6. Reads the playlist back. If the list of track IDs equals the plan, it prints "Saved: <link> — <count> tracks, <h:mm:ss>". If not, it stops with `VERIFY_FAILED`, showing the first position that differs and the link, and writes nothing more.

**A failure during step 5** stops with `PARTIAL_WRITE`: "<k> of <m> tracks saved. Run the same apply again to finish." Running the same apply again resumes at step 4. Writes are never retried automatically after a 5xx error or a network error.

**A second save after editing** needs a new preview, which has a new ID and an empty journal. So it always creates a new playlist and never touches the earlier one.

### Calls and errors

**The client** (`src/tidal/client.ts`) wraps `fetch` and is passed to `openapi-fetch` as its `fetch` option:

* Base URL `https://openapi.tidal.com/v2`. Header `Content-Type: application/vnd.api+json` on calls with a body. Header `Accept: application/vnd.api+json`.
* Arrays in query strings are sent comma-separated: `querySerializer: { array: { style: "form", explode: false } }`. M0 checks this.
* `countryCode` is sent only on endpoints whose spec declares it. The generated types enforce this.
* **One call at a time, at least 350 ms apart.** (M0: the first `429` came after about 15 quick calls.) Each call clones the `Request` before sending, so it can be sent again.
* **`429`:** wait as long as `Retry-After` says (2 seconds if it's missing), up to 3 tries, for any method. A `429` means nothing was processed.
* **`5xx` or network error:** a `GET` is tried once more after 1 second. Writes are never tried again.
* **Token:** refreshed before a call when less than 60 seconds remain. On `403` whose error code is `UNAUTHORIZED`, refresh once and send the call again. The spec documents no `401`.
* Every error keeps the method, path, HTTP status, TIDAL's error code and the request ID from the response headers.

**Error codes** (`src/errors.ts`), each with its default fix text:

| Code | When | Fix text |
|---|---|---|
| `CONFIG_MISSING` | There is no `~/.config/flod/config.json`. | "Follow docs/setup.md." |
| `AUTH_REQUIRED` | There is no token. | "Run flod login and click the link." |
| `AUTH_EXPIRED` | Refresh failed, or a `403 UNAUTHORIZED` came back after refresh. | "Run flod login and click the link." |
| `SCOPE_MISSING` | The token lacks a scope the command needs. | "Run flod login again; approve all permissions." |
| `NOT_FOUND` | `404`, or `flod load` with an unknown playlist. | "Check the link or ID." |
| `NOT_OWNER` | A write to a playlist the owner doesn't own. | "flod only writes playlists you own." |
| `RATE_LIMITED` | Still `429` after 3 tries. | "Wait <s> seconds and run the command again." |
| `UPSTREAM_UNAVAILABLE` | `5xx` or a network error. | "TIDAL is not responding; try again later." |
| `API_CONFLICT` | `409`, with TIDAL's error code included. | "Run flod doctor; report the code." |
| `API_SHAPE_CHANGED` | `400`, `406`, `415` or `422`; a response that isn't JSON:API; or a missing required field (see file 34). | "TIDAL's API changed: <path>, <field>, spec saved <date>. Follow CLAUDE.md 'TIDAL changed'." |
| `PLAYLIST_CHANGED` | The playlist doesn't match the start of the plan. | "Nothing was written. Make a new preview." |
| `PARTIAL_WRITE` | An add call failed partway. | "<k> of <m> saved. Run the same apply again." |
| `VERIFY_FAILED` | The read-back differs from the plan. | "Saved, but TIDAL shows a different list from position <p>. Check <link>." |
| `PREVIEW_STALE` | The draft changed after the preview. | "Run flod save preview again." |
| `INVALID_INPUT` | A bad argument or bad candidate JSON. | Names the exact problem. |
| `INTERNAL` | Anything unexpected. | "Run flod doctor and report this." |

Problems with a single track (not found, ambiguous) are row statuses, not errors. Debug output goes to stderr only when `FLOD_DEBUG=1` is set, and it never includes tokens or the `Authorization` header. There is no log file.

### Output formats

**Row line**, in a Markdown table with the columns `#`, `Claude`, `TIDAL`, `Len`, `Q`, `Status`, `Why`, `Link`:

```text
| 7 | Space – Magic Fly (1977) | Magic Fly · 1977 | 4:03 | lossless | matched | original album 1977 | https://tidal.com/… |
| 12 | Cerrone – Supernature (1977) | Supernature · 1977 | 10:21 | hires | ambiguous year_conflict | two albums, 1977 and 1996 | https://tidal.com/… |
| 15b | ↳ alt | Supernature (Atmos) · 2021 | 10:19 | atmos | | atmos mix | https://tidal.com/… |
| 23 | Didier Marouani – X (1978) | – | – | – | not_found | | |
```

* Ambiguous rows print all their alternatives. Other rows print only an `atmos` alternative, if they have one. (Step 4: printing every alternative of every row with an Atmos alternative made `draft show` 18,376 characters for 45 rows, over the 16,000 limit.) `use` works with every alternative, printed or not.
* Dropped rows are printed only by `draft show`, as `~~7~~ (dropped)`.
* Lengths are written `m:ss`. Totals are written `h:mm:ss`.

**Footer:**

```text
Total 1:58:40 of 2:00:00 (−1:20, within ±5:00) · 38 active · 2 ambiguous · 3 not found
Rules: year<=1979 · Quality: original-first · Notes: less disco
Check these: 12 (ambiguous: two albums 1977/1996), 19 (year_conflict: Claude 1978, TIDAL 1974)
Not found: 23 Didier Marouani – X
```

**Preview:**

```text
This will CREATE a new unlisted playlist '70s French Electro' with 38 tracks, 2:01:40.
 1. Space – Magic Fly (4:03)
 …
Check these before saving: 12 (…), 19 (…)
Left out: 23 (not found), 31 (duplicate of 4)
Preview ID: p7k2qx — say "save" to apply.
```

### Secrets and the public repo

Nothing personal lives in the repo folder. Config, token, the pending login, drafts and previews live under `~/.config/flod/` and `~/.flod/`.

**Fixtures** go through one cleaner (`src/tidal/clean.ts`) that **keeps only listed fields**:

| Record type | Kept fields |
|---|---|
| `tracks` | `id`, `type`, and attributes `title`, `version`, `isrc`, `duration`, `mediaTags`, `copyright`, `accessType`, `ai`, `popularity`, `externalLinks`. Relationship links to albums and artists. |
| `albums` | `id`, `type`, and attributes `title`, `albumType`, `releaseDate`, `copyright`, `mediaTags`, `version`. Links to artists. |
| `artists` | `id`, `type`, `name`. |
| `playlists` | `id`, `type`, `numberOfItems`, `duration`. `name` is replaced with "playlist-<n>", unless it starts with "flod-m0-". |
| `users` | `id` replaced with "USER", country replaced with "XX". Everything else is dropped. |
| Any other record type | Dropped. |

**Headers** are dropped from fixtures, except `retry-after` and any `x-ratelimit-*` header.

`scripts/m0.ts` writes the live user values (user ID, email, first name, last name) to `~/.config/flod/private-values.json`, outside the repo. `test/privacy.test.ts` fails if any of those values, or any of the field names `email`, `firstName`, `lastName` or `nostrPublicKey`, or any text that looks like an email address, appears under `test/fixtures/`.

A pre-commit hook runs `gitleaks git --staged --redact`.

### M0: the API test

`scripts/m0.ts` uses the real login and client code. It runs these steps in order, prints `PASS` or `FAIL <value>` for each, writes `docs/M0-results.md`, and saves cleaned fixtures to `test/fixtures/m0/`. Playlists it creates are named `flod-m0-<yyyymmdd-hhmm>-<step>`. It never deletes anything; the owner deletes them in the app afterwards.

1. **Login.** Run `runLogin`. Record the granted scopes and the token lifetime.
2. **Refresh.** Set the saved expiry to the past and make one call. Record whether the refresh token changed.
3. **User.** `GET /users/me`. Record that the ID and country exist, and save private values to `~/.config/flod/private-values.json`.
4. **The 10 test songs.** For each, record the search and details fixtures, plus every `mediaTags` value seen. Note that "believed to have an Atmos release" is a guess; M0 records the facts.

   | # | Song | What it tests |
   |---|---|---|
   | 1 | Jean-Michel Jarre – Oxygène (Part IV), 1976 | Remastered album and compilations. Believed to have an Atmos release. |
   | 2 | Space – Magic Fly, 1977 | Single against album against compilations. |
   | 3 | Cerrone – Supernature, 1977 | Album against 12-inch edits and remixes. |
   | 4 | Kraftwerk – Trans-Europe Express, 1977 | Original against the "3-D The Catalogue" live re-recording. Believed to have an Atmos release. |
   | 5 | Pink Floyd – Time, 1973 | Control case: known Dolby Atmos release (2023). |
   | 6 | Gazebo – I Like Chopin, 1983 | Italo single, 12-inch mixes, many compilations. |
   | 7 | Ryan Paris – Dolce Vita, 1983 | A hit that is mostly on compilations, plus re-recordings. |
   | 8 | Toto Cutugno – L'italiano, 1983 | Many re-recordings and live versions. |
   | 9 | Umberto Tozzi – Gloria, 1979 | Laura Branigan's cover must be filtered out by artist. |
   | 10 | Kraftwerk – The Robots, 1978 | Original against the 1991 "The Mix" re-recording. |

5. **ISRC lookup.** For songs 1, 4 and 8, call `GET /tracks?filter[isrc]=…`. Record how many versions come back and whether there is a next page.
6. **Batching.** Call `GET /tracks` with 20 comma-separated IDs. Record whether all 20 came back. If not, try repeated keys and record which form works.
7. **Write scope.** `POST /playlists` with `Idempotency-Key: m0-<timestamp>`, then the same call again. Record whether one or two playlists exist. If the create call returns `403`, record "writes need w_usr". The fallback is read-only mode.
8. **Order.** Add 5 tracks in one call and read them back. Record whether the order matches. Add one of them again with `onDuplicates: SKIP` and record `meta.skipped`.
9. **v1.1 probes.** Remove one entry by `itemId`. Move one entry with `positionBefore`. Record the results only.
10. **Listing.** `GET /playlists?filter[owners.id]=me`. The owner types the name of a playlist they made in the TIDAL app, and M0 records whether it appears.
11. **Rate limit.** With retries off, search repeatedly. Stop at the first `429`, at 200 calls, or at 60 seconds. Record the call count, the elapsed time and the raw headers.
12. **Listener login.** Record whether step 1 finished through the listener or needed `flod login finish`.

**Stop point.** The implementer and the owner read `docs/M0-results.md` together. Fallbacks are applied from "Risks and fallbacks" before Step 2 of the work begins.

### v1.1 (later): edit existing playlists

v1.1 reuses the draft format. It needs:

* `source.entries` with `itemId`s, which `flod load` already records;
* an "update" plan built from removals by `itemId` (50 per call), additions at a position (`positionBefore`, 50 per call), and moves (20 per call, as few as possible);
* a backup of the playlist before every write;
* a check just before writing that stops if the playlist changed since it was loaded.

Its detailed plan is written after M0.

## Alternatives Considered

Each alternative names the decision it conflicts with.

### Alternative A: Adopt `sickn33/tidal-mcp` as it is

*   **Pros**:
    * It exists already (MIT, v1.6.0).
    * It covers search, reading playlists, creating playlists, and adding, removing and reordering tracks.
    * Writes are off by default, and each one needs a preview and an approval.
*   **Cons**:
    * It uses the unofficial `tidalapi` with TIDAL's app client IDs, so a TIDAL change can break it. This use is against TIDAL's terms.
    * It has one maintainer.
    * It has 124 tool definitions, and search returns up to 50 results per call.
    * It doesn't choose between versions.
*   **Reason for Rejection**: D1, D2. flod copies its idea of a preview followed by an approval.

### Alternative B: Fork `sickn33/tidal-mcp`

*   **Pros**: Full control of the code, starting from working search and writes.
*   **Cons**: The fork still uses the unofficial API underneath. Moving it to the official API means rewriting its TIDAL layer, which is most of flod, but in Python and in someone else's structure.
*   **Reason for Rejection**: D2.

### Alternative C: `yuhuacheng/tidal-mcp`

*   **Pros**: Small (7 tools), MIT.
*   **Cons**: No search. Can't add tracks to an existing playlist. Uses the unofficial API.
*   **Reason for Rejection**: It doesn't cover the workflow. It also conflicts with D2.

### Alternative D: No code. Claude writes a list, and TuneMyMusic or Soundiiz imports it

*   **Pros**: Works today, with no setup.
*   **Cons**: The service picks whatever version it matches first. The version isn't visible before saving. There is no controlled editing. The account is connected to an outside service.
*   **Reason for Rejection**: Choosing the version is flod's main value. This stays the fallback if M0 shows search doesn't work.

### Alternative E: MCP server instead of a CLI plus skill

*   **Pros**: Typed tools, and a permission prompt on each tool.
*   **Cons**:
    * Every code fix needs a reconnect.
    * Stray output on stdout breaks the connection.
    * Login and `doctor` need a CLI anyway.
    * Claude Code's per-command permissions give the same confirmation step.
*   **Reason for Rejection**: D12. The core has no CLI-specific code, so an MCP layer can be added later.

### Alternative F: Keep the draft only in the chat

*   **Pros**: No local state.
*   **Cons**:
    * Compaction can lose rows.
    * Every revision makes Claude retype about 45 rows.
    * A save built from retyped track IDs can write the wrong track.
*   **Reason for Rejection**: D5, D6.

### Alternative G: Let Claude choose versions instead of code

*   **Pros**: No keyword rules to maintain.
*   **Cons**:
    * Each track's versions would pass through Claude: about 10 versions with album details, roughly 1,000–3,000 tokens per track.
    * Picks would differ between runs.
    * The golden test couldn't run offline.
*   **Reason for Rejection**: Code ranks every version. Claude sees only the "Check these" rows, plus the optional album hint it supplies up front.

### Alternative H: An outside release database (MusicBrainz or Discogs) for original years

*   **Pros**: These record first-release dates, which TIDAL lacks.
*   **Cons**:
    * Another API, with its own matching problem: TIDAL track to database recording.
    * Another set of rate limits and another failure mode.
    * Claude's claimed year already covers most cases.
*   **Reason for Rejection**: Not needed until real use shows year conflicts are common. Listed under Future Improvements.

### Alternative I: TIDAL's TypeScript SDK (`@tidal-music/auth`, `@tidal-music/api`)

*   **Pros**: Official.
*   **Cons**: Its login package expects browser storage and window events. Making it run in Node needs workarounds that someone has to keep working.
*   **Reason for Rejection**: D13. flod uses generated types, `openapi-fetch`, and its own small PKCE login.

### Alternative J: Go or Python

*   **Pros**:
    * Go produces a single binary and starts fast.
    * Python with `uv` would also work.
*   **Cons**:
    * Go isn't installed, and its generators handle the 101 record types in `included` poorly.
    * Python has no official client, and the system Python is 3.9.
*   **Reason for Rejection**: D3.

### Alternative K: macOS Keychain for the token

*   **Pros**: The token is encrypted at rest.
*   **Cons**: From Node, the Keychain is reachable only through an unmaintained native module, or through the `security` command, which puts the secret on the command line about once an hour. It may also bring up macOS prompts.
*   **Reason for Rejection**: D14. The token file has mode 0600 and lives on a FileVault disk. A leaked token can be revoked, and can at most change playlists.

--------------------------------------------------------------------------------

## Non-Functional Requirements

* **Privacy.** No personal data in the repo (see "Secrets and the public repo"). Playlists are created unlisted. Text from TIDAL is printed as data, never treated as instructions.
* **Output size, measured as characters of flod's stdout:**
  * `flod match` with 45 candidates: at most 32,000 characters (about 8,000 tokens at 4 characters per token).
  * `flod draft edit` that changes up to 10 rows: at most 8,000 characters.
  * `flod draft show` with 45 rows: at most 16,000 characters.

  `test/cli.test.ts` checks these limits on fixture data.
* **Speed:**
  * `flod match` with 45 candidates finishes in at most 90 seconds at the rate limit M0 measures.
  * `flod draft edit` and `flod save preview` make no TIDAL calls and finish in under 1 second.
  * `flod save apply` for 45 tracks makes at most 5 calls: 1 create, 1 read, 1 add, 1 read-back, plus 1 more read for a second page.
* **Rollback.** Single user: an earlier commit is restored with `git checkout`. Local files carry `schemaVersion`, and flod refuses files with a version it doesn't know. v1 never changes an existing playlist.

--------------------------------------------------------------------------------

### Additional Resources

*   [TIDAL API spec](https://tidal-music.github.io/tidal-api-reference/tidal-api-oas.json), saved as [`spec/tidal-api-oas.json`](../../spec/tidal-api-oas.json), version 2026.12.08.2.

### Future Improvements

*   **v1.1: editing existing playlists**, planned after M0.
*   **An MCP layer** over the same core, if the CLI proves clumsy.
*   **A MusicBrainz year lookup**, if year conflicts turn out common.
*   **Raise the golden bar to 90%**, and set the default quality mode from real use (D11).
*   **Rules beyond year limits**, if Claude's handling of style notes proves unreliable.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Conventions (apply to every file)

* **Runtime.** Node 26, ES modules. `.ts` files run directly through Node's type stripping, so only erasable syntax is allowed: no `enum`, no `namespace`, no constructor parameter properties. Imports use `.ts` extensions. There is no JSON import; data lives in `.ts` files.
* **Dependencies.** Install the latest versions at Step 0 and pin them exactly (no `^`) in `package.json`, with a committed `package-lock.json`. Minimum versions:
  * runtime: `openapi-fetch` 0.13;
  * development: `typescript` 5.8 or later but below 6 (`erasableSyntaxOnly` needs 5.8, and `openapi-typescript` requires TypeScript 5), `openapi-typescript` 7, and `@types/node` 26 (or the newest available).
  * Installed at Step 0: `openapi-fetch` 0.17.0, `typescript` 5.9.3, `openapi-typescript` 7.13.0, `@types/node` 26.6.11.

  Everything else uses Node built-ins: `node:test`, `node:assert`, `node:util` (`parseArgs`), `node:http`, `node:crypto`, `node:fs`.
* **Paths.**
  * Config, token, pending login and private values: `~/.config/flod/`, mode 0700.
  * Drafts and previews: `~/.flod/`.
  * `FLOD_CONFIG_DIR` and `FLOD_DATA_DIR` override both. Tests set them to temporary folders.
* **Every JSON file flod writes** has `schemaVersion: 1` and is written atomically: write a temporary file, then rename it.
* **Install.** `npm install && npm link` puts `flod` on the PATH.
* **License.** MIT.

### Order of work

Each step ends with an exit check. Don't start a step until the previous step's check passes.

| Step | Files | Exit check |
|---|---|---|
| 0. Setup | 1–7, 26, 27, 29 | `git init` done. `git config core.hooksPath .githooks` set. `npm install` done. `npm run gen:types` done. `npm run typecheck` passes. The owner has registered the TIDAL app, and `~/.config/flod/config.json` exists. |
| 1. M0 | 20–25, 33, 35a (clean.ts), 45 (files.ts), 48, 49, 53, 59 (privacy test) | `npm run m0` has written `docs/M0-results.md` and `test/fixtures/m0/`. `npm test` passes, including the privacy test. **Stop: review the M0 results with the owner and apply fallbacks.** |
| 2. Adapter | 31, 32, 34, 50, 52 | Adapter, client and auth tests pass on the M0 fixtures. |
| 3. Core | 36–45, 51 | Core tests pass. `npm run coverage` passes. |
| 4. Store and commands | 12–19, 46, 47, 55, 56 | CLI and save tests pass. `flod doctor` prints all `OK` against the owner's account. |
| 5. Golden list | 49 (golden mode), 57 | The owner has checked the pending entries. `npm run golden` scores at least 40/50. |
| 6. Skill and docs | 8–11, 28, 58 | The three end-to-end prompts in the Verification Plan pass. |

### Target Files to Create/Modify

All paths are relative to the repository root. Every file is new, except `spec/tidal-api-oas.json`, which already exists.

#### 1. `package.json` (Create)

*   **Type / Scope**: Project manifest.
*   **Proposed Changes**:
    * `"type": "module"`, `"engines": {"node": ">=26"}`, `"bin": {"flod": "bin/flod.ts"}`.
    * Scripts:
      * `test`: `node --test "test/**/*.test.ts"`
      * `coverage`: `node --test --experimental-test-coverage --test-coverage-include="src/core/**" --test-coverage-include="src/store/**" --test-coverage-lines=85 "test/**/*.test.ts"`
      * `typecheck`: `tsc --noEmit`
      * `check`: `npm run typecheck && npm test`
      * `gen:types`: `openapi-typescript spec/tidal-api-oas.json -o src/tidal/schema.d.ts`
      * `spec:update`: `node scripts/update-spec.ts`
      * `m0`: `node scripts/m0.ts`
      * `fixtures:golden`: `node scripts/record-fixtures.ts --golden`
      * `golden`: `node test/golden/golden.check.ts`
    * Pinned dependencies, as in Conventions.

#### 2. `package-lock.json` (Create)

*   **Type / Scope**: Lockfile.
*   **Proposed Changes**: Generated by `npm install` and committed.

#### 3. `tsconfig.json` (Create)

*   **Type / Scope**: Type-check configuration.
*   **Proposed Changes**:
    * `"strict": true`, `"noEmit": true`, `"target": "esnext"`, `"module": "nodenext"`, `"moduleResolution": "nodenext"`.
    * `"allowImportingTsExtensions": true`, `"erasableSyntaxOnly": true`, `"verbatimModuleSyntax": true`.
    * `"types": ["node"]`, `"include": ["bin", "src", "scripts", "test"]`.

#### 4. `.nvmrc` (Create)

*   **Type / Scope**: Runtime pin.
*   **Proposed Changes**: `26`.

#### 5. `.gitignore` (Create)

*   **Type / Scope**: Backstop against committing secrets.
*   **Proposed Changes**: Ignores `node_modules/`, `.env*`, `*token*.json`, `private-values.json`, `*.log` and `.DS_Store`.

#### 6. `.githooks/pre-commit` (Create)

*   **Type / Scope**: Shell hook. Mark it executable.
*   **Proposed Changes**: `#!/bin/sh` followed by `gitleaks git --staged --redact || exit 1`. If `gitleaks` is missing, it prints "Install gitleaks: brew install gitleaks" and exits 1.

#### 7. `LICENSE` (Create)

*   **Type / Scope**: License.
*   **Proposed Changes**: MIT, © 2026 Jan Griffioen-Jarfalk.

#### 8. `README.md` (Create)

*   **Type / Scope**: Documentation for the owner.
*   **Proposed Changes**:
    * What flod does, and its requirements.
    * A pointer to `docs/setup.md`.
    * Each command with one example.
    * Where files live.
    * The error code table, copied from this design.
    * A statement that flod uses TIDAL's official API only.

#### 9. `CLAUDE.md` (Create)

*   **Type / Scope**: Instructions for whoever maintains flod. This is the only place the spec-update steps are written out in full.
*   **Proposed Changes**:
    * **Architecture.** One page: skill, CLI, core, store, adapter. The core never imports the adapter or the store.
    * **Commands.** `npm run check`, `npm run coverage`, `npm run golden`, `flod doctor`.
    * **"TIDAL changed".**
      1. `npm run spec:update`
      2. `git diff --stat spec/`
      3. `npm run gen:types && npm run typecheck`
      4. Fix `src/tidal/adapter.ts`, and only that file if possible.
      5. Record a fresh fixture with `node scripts/record-fixtures.ts --case "<artist>" "<title>"`.
      6. `npm run check`
      7. `flod doctor`
    * **Rules:**
      * Official API only.
      * Never simulate reorder by removing and re-adding tracks.
      * Never print raw TIDAL responses.
      * Never write without a stored preview.
      * Never commit uncleaned fixtures.
      * `openapi-fetch` is the only runtime dependency unless the owner agrees.
    * A link to this design and to `docs/M0-results.md`.

#### 10. `.claude/settings.json` (Create)

*   **Type / Scope**: Claude Code project permissions.
*   **Proposed Changes**:
    * Allow:
      * `Bash(flod login:*)`, `Bash(flod doctor)`, `Bash(flod draft:*)`, `Bash(flod match:*)`, `Bash(flod playlists)`, `Bash(flod load:*)`, `Bash(flod save preview:*)`
      * `Bash(npm run check)`, `Bash(npm test)`, `Bash(npm run typecheck)`, `Bash(npm run coverage)`, `Bash(npm run golden)`, `Bash(npm run gen:types)`
    * Ask: `Bash(flod save apply:*)`, `Bash(flod logout)`, `Bash(npm run m0)`, `Bash(npm run spec:update)`.

#### 11. `.claude/skills/flod/SKILL.md` (Create)

*   **Type / Scope**: Claude Code skill.
*   **Proposed Changes**: The frontmatter has `name: flod` and a description that triggers on making or changing TIDAL playlists. The rules:
    1. **Interpret first.** Write a 2–4 line interpretation: genres in and out, what "French" or "Italian" means, the year range, and the length. Ask one question only if the request mixes genre terms from different eras.
    2. **Start the draft.** Run `flod draft new --title "<t>" --interpretation "<text>"`. Use `--target` if the length isn't 2 hours.
    3. **Send candidates.** Suggest round(target minutes ÷ 3.3 × 1.3) real tracks, about 45 for 2 hours. Fill `year` and, when you know it, `album` with the original album. Prefer tracks you are sure exist. Pipe them as JSON into `flod match <id>`.
    4. **Show, don't retype.** Show flod's output as printed. Never compute totals or write rows yourself.
    5. **Rows to check.** For each row under "Check these", suggest in one line what to do: `use <n>b`, `drop <n>`, or keep it.
    6. **Revisions.** Turn the owner's words into `flod draft edit` operations. Only year limits become `rule`. For style requests ("less disco"), drop rows and add new candidates with `flod match`. Record the request with `note`.
    7. **Wrong length.** If the total is outside the tolerance, offer to add or drop tracks. Never do it without asking.
    8. **Saving.** Run `flod save preview`, show it, and run `flod save apply <previewId>` only after the owner says to save.
    9. **Errors.** On `ERROR <CODE>`, repeat the fix in plain words. For `AUTH_*`, run `flod login` and give the owner the link.
    10. **After a context reset**, run `flod draft list` to find the draft.
    11. **Never** paste raw JSON or track IDs into the chat.

    The skill also includes one worked example session and the error code table.

#### 12. `bin/flod.ts` (Create)

*   **Type / Scope**: Executable entry point.
*   **Proposed Changes**: Shebang `#!/usr/bin/env node`. It calls `main(process.argv.slice(2), realDeps())` from `src/cli.ts`, prints `stdout`/`stderr` from the result, and sets the exit code. An uncaught error becomes `ERROR INTERNAL`.

#### 13. `src/cli.ts` (Create)

*   **Type / Scope**: Command dispatch.
*   **Proposed Changes**:
    * `main(argv, deps): Promise<{ code: number; stdout: string; stderr: string }>`.
    * `deps = { port: TidalPort; auth: Auth; drafts: DraftStore; previews: PreviewStore; clock: () => Date; stdin: () => Promise<string>; openUrl: (u) => void; progress: (line) => void }`. `auth` (`src/auth/session.ts`) wraps config, token and login so tests can replace it. `progress` writes to stderr: the login link, and "searching 1–10 of 45" during `match`.
    * `realDeps()` builds the real adapter and store. Tests pass a fake port and a temporary store, so there is no environment switch for tests.
    * Sends each command to `src/commands/*.ts`. `--help` prints usage.
    * Turns `FlodError` into the error line and exit code 1.

#### 14. `src/commands/login.ts` (Create)

*   **Type / Scope**: `flod login`, `flod login finish`, `flod logout`.
*   **Proposed Changes**:
    * `login` calls `startLogin` (file 24), prints "Open this link to log in: <url>", calls `deps.openUrl`, then `waitForRedirect(9 minutes)`. On timeout it prints "Didn't see the login finish. Paste the address your browser shows into: flod login finish '<address>'" and exits 1.
    * `login finish <address>` calls `finishLogin(address)`.
    * Both then call `port.getMe()`, save the user ID and country into the token file, and print "Logged in as <id> (<country>). Scopes: …".
    * `logout` deletes the token file and the pending login file.

#### 15. `src/commands/doctor.ts` (Create)

*   **Type / Scope**: `flod doctor`.
*   **Proposed Changes**: Prints `OK` or `FAIL <code> <method> <path> <status> <requestId>` for each check, in this order:
    1. Config exists.
    2. Token exists, and refreshing works if it's needed.
    3. Granted scopes include `user.read search.read playlists.read playlists.write`.
    4. `getMe` works.
    5. Searching "Space Magic Fly" returns at least one track.
    6. Details for that track include a duration and an album.
    7. `listMyPlaylists` works.

    It stops at the first `FAIL` and exits 1. It never writes.

#### 16. `src/commands/draft.ts` (Create)

*   **Type / Scope**: `flod draft new|list|show|edit`.
*   **Proposed Changes**:
    * `new` checks `--target` (30–600 minutes) and `--quality`, creates the draft, and prints `Draft <id> created: "<title>", target <h:mm:ss>, quality <mode>`.
    * `list` lists drafts as described in "Commands".
    * `show` calls `renderTable(draft, {all: true})` and `renderFooter`.
    * `edit` parses each argument with `parseOp` (file 41). It applies all operations to a copy and, if every one succeeds, saves once and prints `renderTable(changedRows)` plus the footer. If any operation fails, it prints `INVALID_INPUT` naming that operation, and saves nothing.

#### 17. `src/commands/match.ts` (Create)

*   **Type / Scope**: `flod match <id>`.
*   **Proposed Changes**:
    * Reads stdin and checks it: a JSON array of 1–100 candidates. `artist` and `title` are non-empty strings of at most 200 characters. `year` is an integer from 1900 to 2100. `album` is at most 200 characters and `note` at most 200.
    * Runs the matching steps from the Technical Plan through `port` and `core/rank.ts`.
    * Assigns row numbers from the draft's highest number plus 1, and appends them to `order`.
    * Runs `applyRules` and the duplicate check.
    * Saves once and prints the new rows plus the footer.
    * On a call that fails for good, it saves nothing and prints the error.

#### 18. `src/commands/playlists.ts` (Create)

*   **Type / Scope**: `flod playlists`, `flod load`.
*   **Proposed Changes**:
    * `playlists` calls `port.listMyPlaylists()` and prints a table of name, tracks, length and link.
    * `load <link|id>`:
      1. Takes the playlist ID from `tidal.com/playlist/<id>` or `tidal.com/browse/playlist/<id>`, or uses the bare argument.
      2. Calls `port.getPlaylistEntries(id)` (all pages) and `port.getTracks(ids)` (in groups of 20).
      3. Builds rows with claim = TIDAL's artist and title, status `matched`, reason "from playlist", and the class and audio quality from classification.
      4. Sets `source`, creates the draft "<name> (v2)" with `interpretation` "Loaded from <name>", and prints the table.

#### 19. `src/commands/save.ts` (Create)

*   **Type / Scope**: `flod save preview|apply`.
*   **Proposed Changes**: Carries out "Saving" from the Technical Plan exactly, using `core/save-plan.ts`, `store/previews.ts` and `port`.

#### 20. `src/config.ts` (Create)

*   **Type / Scope**: Paths and config.
*   **Proposed Changes**:
    * `paths()` returns `configDir`, `tokenFile`, `pendingLoginFile`, `privateValuesFile`, `draftsDir` and `previewsDir`, and creates the folders with mode 0700.
    * `loadConfig()` reads `{schemaVersion: 1, clientId: string, redirectUri: "http://127.0.0.1:8765/callback", scopes: ["user.read", "search.read", "playlists.read", "playlists.write"]}`. It raises `CONFIG_MISSING` if the file is missing.

#### 21. `src/errors.ts` (Create)

*   **Type / Scope**: Error type.
*   **Proposed Changes**: `class FlodError extends Error { code; fix; details? }`, plus a `make(code, details)` helper that fills in the default fix text from the table in "Calls and errors".

#### 22. `src/debug.ts` (Create)

*   **Type / Scope**: Debug output.
*   **Proposed Changes**: `debug(event, fields)` writes one JSON line to stderr only when `FLOD_DEBUG=1`. It removes the keys `authorization`, `access_token`, `refresh_token`, `code`, `code_verifier` and `email`.

#### 23. `src/auth/pkce.ts` (Create)

*   **Type / Scope**: PKCE helpers.
*   **Proposed Changes**:
    * `createVerifier()` returns 64 characters from the URL-safe alphabet.
    * `challengeFor(v)` returns the base64url SHA-256 of `v`, without padding.
    * `createState()` returns 32 random URL-safe characters.

#### 24. `src/auth/login.ts` (Create)

*   **Type / Scope**: Login flow.
*   **Proposed Changes**:
    * `startLogin(config)` builds `https://login.tidal.com/authorize?response_type=code&client_id&redirect_uri&scope&code_challenge&code_challenge_method=S256&state`, saves `{verifier, state, createdAt}` to the pending login file, and returns the URL.
    * `waitForRedirect(timeoutMs)` starts an `http` server on the port in `redirectUri`, accepts `/callback`, replies with "Logged in. You can close this tab.", and returns the redirect address.
    * `finishLogin(address)`:
      1. Reads the pending login and checks `state`. If it doesn't match, raises `AUTH_REQUIRED` "login link expired".
      2. POSTs `grant_type=authorization_code`, `code`, `redirect_uri`, `client_id` and `code_verifier` as a form to `https://auth.tidal.com/v1/oauth2/token`.
      3. Saves the token and deletes the pending login.
    * `runLogin(config, deps)` combines the three. `scripts/m0.ts` uses it.

#### 25. `src/auth/token-store.ts` (Create)

*   **Type / Scope**: Token storage and refresh.
*   **Proposed Changes**:
    * `readToken()` and `writeToken()`. The file is atomic, mode 0600, and holds `{schemaVersion: 1, accessToken, refreshToken, expiresAt, scopes[], userId?, country?}`.
    * `getAccessToken(config, clock)` refreshes when less than 60 seconds remain. Refreshing posts `grant_type=refresh_token`, `refresh_token` and `client_id`, and saves the new access token, plus the new refresh token if one is returned.
    * Concurrent callers in one process share one refresh promise.
    * A failed refresh raises `AUTH_EXPIRED` and is not retried.
    * `requireScopes(list)` raises `SCOPE_MISSING`.

#### 26. `spec/tidal-api-oas.json` (Exists)

*   **Type / Scope**: Saved TIDAL API spec, version 2026.12.08.2.
*   **Proposed Changes**: Already in the repo. It is the source for the generated types.

#### 27. `spec/README.md` (Create)

*   **Type / Scope**: Spec notes.
*   **Proposed Changes**: The source URL, the version and the date fetched. "To update, follow CLAUDE.md 'TIDAL changed'."

#### 28. `scripts/update-spec.ts` (Create)

*   **Type / Scope**: Maintenance script.
*   **Proposed Changes**: Downloads the spec URL over `spec/tidal-api-oas.json`, and updates the version and date in `spec/README.md` from `info.version`. Nothing else.

#### 29. `src/tidal/schema.d.ts` (Create, generated)

*   **Type / Scope**: Generated types.
*   **Proposed Changes**: The output of `npm run gen:types`. It is committed and never edited by hand.

#### 30. (removed in revision 2: `used-endpoints.json`; the typecheck covers it)

#### 31. `src/tidal/types.ts` (Create)

*   **Type / Scope**: Internal types.
*   **Proposed Changes**: `TrackVersion`, `PlaylistSummary`, `PlaylistEntry` and `UserInfo`, exactly as in "Data types".

#### 32. `src/tidal/port.ts` (Create)

*   **Type / Scope**: Interface between the commands and TIDAL.
*   **Proposed Changes**: `interface TidalPort`. Every method either returns a value or throws a `FlodError` with a code from the error table.
    * `getMe(): Promise<UserInfo>`
    * `searchTrackIds(query: string): Promise<string[]>`: the first 10 IDs of the first page.
    * `getTracks(ids: string[]): Promise<TrackVersion[]>`: groups of 20 inside.
    * `listMyPlaylists(): Promise<PlaylistSummary[]>`: all pages.
    * `getPlaylistEntries(id: string): Promise<PlaylistEntry[]>`: all pages.
    * `createPlaylist(name, description, idempotencyKey): Promise<PlaylistSummary>`: throws `NOT_OWNER` or `SCOPE_MISSING` on `403`, or `API_CONFLICT` on `409`.
    * `addTracks(id: string, trackIds: string[]): Promise<{ added: number; skipped: string[] }>`: one call, at most 50 tracks, with `onDuplicates: SKIP`.

#### 33. `src/tidal/client.ts` (Create)

*   **Type / Scope**: HTTP layer.
*   **Proposed Changes**: `createClient(config, tokenStore, clock)` returns `openapi-fetch`'s `createClient<paths>({ baseUrl, fetch: flodFetch, querySerializer })`. `flodFetch` carries out every rule under "Calls and errors": headers, cloning, `429` handling, retrying `GET` once, refresh on `403 UNAUTHORIZED`, one call at a time, and error details. It also has an option, `retries: false`, that M0's rate-limit step uses.

#### 34. `src/tidal/adapter.ts` (Create)

*   **Type / Scope**: The only code that knows TIDAL's response shapes.
*   **Proposed Changes**:
    * Implements `TidalPort` with `client.ts`, and follows `links.next` for paged lists.
    * Turns `data` and `included` into internal types by matching `type` and `id`.
    * Turns ISO 8601 durations into seconds.
    * `link` comes from the `externalLinks` entry whose `meta.type` is `TIDAL_SHARING`. If there is none, `link` is left out.
    * **Required fields.** If one is missing, it throws `API_SHAPE_CHANGED`. Every other field may be missing and stays undefined.
      * track: `id`, `attributes.title`, `attributes.isrc`, `attributes.duration`
      * album: `id`, `attributes.title`
      * artist: `id`, `attributes.name`
      * playlist: `id`, `attributes.name`
      * user: `id`, `attributes.country`

#### 35a. `src/tidal/clean.ts` (Create)

*   **Type / Scope**: Fixture cleaner.
*   **Proposed Changes**: `cleanResponse(json, headers): {json, headers}`. It keeps only the fields listed in "Secrets and the public repo", replaces the values marked there, and drops all other record types and headers.

#### 36. `src/core/rank-rules.ts` (Create)

*   **Type / Scope**: Typed constants.
*   **Proposed Changes**:
    * `CLASS_RULES`: the class table from "Version choice", as data. Each entry has a `cls` name and keywords, with an optional album artist list and album type list.
    * `AUTO_ORDER`, `NEVER_AUTO`, `QUALITY_ORDER`.
    * `THRESHOLDS = { artist: 0.9, title: 0.85, album: 0.85, ambiguousYears: 2, yearConflictYears: 2 }`.

#### 37. `src/core/normalize.ts` (Create)

*   **Type / Scope**: Pure text functions.
*   **Proposed Changes**: `normArtist`, `normTitle` and `similarity`, with Sørensen–Dice similarity on character pairs, as described under "Matching".

#### 38. `src/core/classify.ts` (Create)

*   **Type / Scope**: Pure function.
*   **Proposed Changes**: `classify(v: TrackVersion, claim: Candidate): { cls; audioQuality; evidence: string[] }`, using `CLASS_RULES` in order and the audio quality rule.

#### 39. `src/core/rank.ts` (Create)

*   **Type / Scope**: Pure function.
*   **Proposed Changes**: `rankVersions(claim, versions, mode): { status; match: Match | null; alternatives: Match[] }`. It filters, classifies, sorts and picks, and sets the status as in "Version choice".

#### 40. `src/core/year.ts` (Create)

*   **Type / Scope**: Pure function.
*   **Proposed Changes**:
    * `evidenceYear(match, versions)`: the earliest release year among versions with the same ISRC, and the ℗ year read with `/(?:℗|\(P\))\s*(\d{4})/`.
    * `isYearConflict(claimYear, evidenceYear)`: true when evidence is more than 2 years earlier.

#### 41. `src/core/draft.ts` (Create)

*   **Type / Scope**: Pure draft operations.
*   **Proposed Changes**:
    * `newDraft(opts)` and `addRows(draft, rows)`.
    * `parseOp(text)`: the grammar from "Commands".
    * `applyOp(draft, op): { draft; changed: number[] }`. `useAlt` swaps the match with that alternative, so the old match becomes an alternative. `move` changes only `order`. `quality` re-ranks rows from their stored `versions`.
    * `applyRules(draft)` sets `rule_broken`.
    * `markDuplicates(draft)` sets `duplicate`.

    All of these are pure, returning new objects.

#### 42. `src/core/totals.ts` (Create)

*   **Type / Scope**: Pure function.
*   **Proposed Changes**: `totals(draft): Totals`, counting matched active rows only.

#### 43. `src/core/save-plan.ts` (Create)

*   **Type / Scope**: Pure function.
*   **Proposed Changes**:
    * `buildPlan(draft, name?): Omit<Preview, "id" | "createdAt">`, which includes `draftHash`.
    * `hashDraft(draft)`: SHA-256 of the JSON with sorted keys.
    * `remaining(planIds, currentIds)` returns the tracks still to add. It throws `PLAYLIST_CHANGED` if `currentIds` isn't the start of `planIds`.

#### 44. `src/core/render.ts` (Create)

*   **Type / Scope**: Pure text output.
*   **Proposed Changes**: `renderTable(draft, opts)`, `renderFooter(draft, totals)` and `renderPreview(preview)`, with the exact formats from "Output formats". `formatDuration(seconds, "m:ss" | "h:mm:ss")`.

#### 45. `src/store/files.ts` (Create)

*   **Type / Scope**: Disk helpers.
*   **Proposed Changes**: `readJson(path, schemaVersion)` throws `INTERNAL` "unknown file version" when the version doesn't match. `writeJsonAtomic(path, data, mode)`.

#### 46. `src/store/drafts.ts` (Create)

*   **Type / Scope**: Draft storage.
*   **Proposed Changes**: `createDraft`, `loadDraft(id or unique prefix)`, `saveDraft` and `listDrafts`. IDs are 6 lowercase letters and digits.

#### 47. `src/store/previews.ts` (Create)

*   **Type / Scope**: Preview and journal storage.
*   **Proposed Changes**: `savePreview`, `loadPreview`, `loadJournal`, `saveJournal` and `previewsForDraft(draftId)` (used for the "earlier save exists" line). IDs are 6 lowercase letters and digits.

#### 48. `scripts/m0.ts` (Create)

*   **Type / Scope**: The M0 API test.
*   **Proposed Changes**: Carries out the M0 steps from the Technical Plan exactly. Every fixture goes through `clean.ts`. It writes `docs/M0-results.md` as a table with one row per step (step, result, measured value, fallback applied), plus a "mediaTags seen" list and a "Decisions changed" section left for the owner and implementer to fill in.

#### 49. `scripts/record-fixtures.ts` (Create)

*   **Type / Scope**: Fixture recording.
*   **Proposed Changes**:
    * `--golden` records search, details and the ISRC page for each entry in `test/golden/golden-50.json`.
    * `--case "<artist>" "<title>"` records a single entry.
    * Every response goes through `clean.ts` and is saved as `test/fixtures/search/<sha1 of normalized artist|title>.json`, containing `{query, search, details, isrc}`.
    * `scripts/m0.ts` calls the same `recordCase` function for its 10 songs.

#### 50. `test/fake-tidal.ts` (Create)

*   **Type / Scope**: Test stand-in for TIDAL.
*   **Proposed Changes**: An in-memory `TidalPort` built from the fixture files (it uses `adapter`'s conversion functions on the stored JSON). It holds playlists in memory, applies adds with SKIP, and counts calls. It can be told to fail: `failAddAfter(n)`, `rateLimitOnce()`, `changePlaylistBeforeRead()`, `dropField(path)`.

#### 51. Core unit tests (Create)

Files: `test/core/normalize.test.ts`, `classify.test.ts`, `rank.test.ts`, `year.test.ts`, `draft.test.ts`, `totals.test.ts`, `save-plan.test.ts`, `render.test.ts`.

*   **Type / Scope**: Unit tests.
*   **Proposed Changes**:
    * French and Italian accents, and "feat." handling.
    * Each class with one example that should match and one that shouldn't.
    * An Atmos original stays `original`.
    * `ai` versions are never picked automatically.
    * Live-only versions give `ambiguous`.
    * Both tie rules.
    * The album hint.
    * The ℗ year.
    * The one-sided year conflict.
    * Row numbers stay fixed through drop and move.
    * `use` swaps the match and the alternative.
    * Several edit operations, all or nothing.
    * Duplicate flags.
    * Totals inside and outside the tolerance.
    * The hash changes on every operation.
    * `remaining` cases: an empty playlist, the start of the plan, a different playlist.
    * Render output matches the examples in "Output formats".

#### 52. `test/tidal/adapter.test.ts` and `test/tidal/client.test.ts` (Create)

*   **Type / Scope**: Adapter and client tests.
*   **Proposed Changes**:
    * **Adapter:** every M0 fixture converts without error; durations parse; paging works; groups of 20 and 50; `link` comes from `externalLinks`; a missing required field raises `API_SHAPE_CHANGED`, and a missing optional field doesn't.
    * **Client**, with a fake `fetch`: `429` waits for `Retry-After` and resends the same body; a POST is not retried after a `5xx`; a GET is retried once; `403 UNAUTHORIZED` refreshes once and resends; `countryCode` is present only where declared; comma-separated arrays; content type set.

#### 53. `test/auth.test.ts` (Create)

*   **Type / Scope**: Auth tests.
*   **Proposed Changes**:
    * The PKCE challenge matches the RFC 7636 example.
    * A state mismatch is rejected.
    * A refresh happens at 60 seconds left, using an injected clock.
    * Three parallel callers cause one refresh.
    * A failed refresh raises `AUTH_EXPIRED`, with no loop.
    * The token file has mode 0600.
    * `debug` output never contains token values.

#### 54. (merged into 52)

#### 55. `test/save.test.ts` (Create)

*   **Type / Scope**: Save flow tests with `fake-tidal`.
*   **Proposed Changes**:
    * A create saves tracks in order, 50 per call.
    * Applying the same preview twice creates no second playlist.
    * `failAddAfter(1)` gives `PARTIAL_WRITE`, and the next apply adds only the rest.
    * `changePlaylistBeforeRead` gives `PLAYLIST_CHANGED`, with nothing written.
    * A mismatched read-back gives `VERIFY_FAILED`.
    * Editing after a preview gives `PREVIEW_STALE`.
    * A second preview after an edit creates a new playlist and leaves the first one unchanged.
    * `duplicate` and `not_found` rows are left out of the plan.

#### 56. `test/cli.test.ts` (Create)

*   **Type / Scope**: CLI tests, run in-process.
*   **Proposed Changes**:
    * Calls `main(argv, deps)` with `fake-tidal` and temporary directories for: draft new → match (45 fixture candidates) → edit with several operations → show → preview → apply → draft list.
    * Checks exit codes, the error line format, and the output size limits from "Non-Functional Requirements".

#### 57. `test/golden/golden-50.json` and `test/golden/golden.check.ts` (Create)

*   **Type / Scope**: The golden list of 50 songs.
*   **Proposed Changes**:
    * Each entry: `{artist, title, year, album?, expectTrackId, expectAlbumId, category, checkedBy: "owner" | "claude" | "pending"}`.
    * Categories: at least 5 each of remaster, 12-inch single, compilation-only, famous live, cover-prone and Atmos pair. The rest are 70s–80s French electronic and 80s–90s Italian pop.
    * The implementer drafts the list after M0 and marks uncertain entries `pending`. The owner checks those by opening their links.
    * `golden.check.ts` runs `rankVersions` on each entry's fixture. A **hit** means the picked track ID equals `expectTrackId`, the pick's album ID equals `expectAlbumId`, or the pick has the same ISRC as the expected track (the same recording on another release), or the pick is in `alsoAccept` (other track IDs the owner accepted). Entries also carry `expectAlbumTitle` and `note` for the owner. It prints each miss with its reason and the score, and exits 1 below 40/50. It isn't part of `npm test`.

#### 58. `docs/setup.md` (Create)

*   **Type / Scope**: First-run guide.
*   **Proposed Changes**: Numbered steps, each saying who does it:
    1. (Owner) `brew install gitleaks`.
    2. (Owner) Create an app at developer.tidal.com. Set the redirect URI to `http://127.0.0.1:8765/callback`. Select the scopes `user.read search.read playlists.read playlists.write`. Copy the client ID.
    3. (Owner) Paste the client ID into chat.
    4. (Claude) Write `~/.config/flod/config.json`. Run `npm install && npm link && git config core.hooksPath .githooks`.
    5. (Owner) Click the login link from `flod login`.
    6. (Claude) Run `flod doctor`.

    The guide is updated with the exact portal steps used in M0.

#### 59. `docs/M0-results.md` and `test/privacy.test.ts` (Create)

*   **Type / Scope**: The M0 record, and the privacy check.
*   **Proposed Changes**:
    * `M0-results.md` is written by `scripts/m0.ts`, as file 48 describes.
    * `privacy.test.ts` checks every file under `test/fixtures/` as described in "Secrets and the public repo". When `private-values.json` is missing, for example on a fresh clone, it skips the value check but still checks field names and email patterns.

### Verification Plan

*   **Compilation/Build**: No build. `npm run typecheck` passes with `strict`.
*   **Unit Tests**: `npm test`, offline, passes on a fresh clone after `npm ci`.
*   **Static Analysis & Linting**: `tsc --noEmit`. `gitleaks` runs in the pre-commit hook. There is no separate linter.
*   **Test Coverage Requirement**: `npm run coverage` enforces at least 85% line coverage for `src/core/` and `src/store/`. Every error code in the table is produced by at least one test.
*   **E2E/Integration**:
    * `npm run m0` completes, and the results are reviewed with the owner.
    * `flod doctor` prints all `OK`.
    * `npm run golden` scores at least 40/50.
    * Three prompts run through Claude Code against the owner's account:
      * "2 hours of 70s French electro"
      * "classic Italian songs from the 80s–90s, 2 hours"
      * "90 minutes of 80s Italo disco, nothing after 1989"

      Each must produce a saved unlisted playlist (its length against the target shown, not enforced; see Goal 2), a status and reason on every row, flod output within the size limits, and no `rule_broken` row saved unless the owner approved it in "Check these".

--------------------------------------------------------------------------------

*Drafted with EGM*

## Step 6 results (2026-12-09)

The three verification prompts were run against the owner's account and saved as unlisted playlists:

| Prompt | Tracks | Length | Owner changes |
|---|---|---|---|
| 2 hours of 70s French electro | 31 | 3:24:46 | none (length accepted) |
| classic Italian songs from the 80s–90s, 2 hours | 45 | 3:19:36 | use 40a, use 43b |
| 90 minutes of 80s Italo disco, nothing after 1989 | 35 | 3:01:17 | none; `rule year<=1989` held |

Rule changes found by these runs:
* Search writes part numbers as TIDAL does ("Oxygène Pt. 5"); `searchQuery` in `src/core/normalize.ts`.
* "concerts" and "in concert" mark live albums.
* An album named "…Remix", "…Remixes" or "…RMX" marks its tracks as remixes.

Known weaknesses left: unfamiliar mix names in brackets ("Datura sonoro") are not seen as remixes; a "(Naked)" version can be picked when the original album isn't in the top 10 search results; compilations that carry the original date (GIANNAGOLD) can beat the original album.

## Easier setup for others (2026-12-10)

Requested by the owner after Step 6. Changes from the plan above:

* **Shared app.** `src/config.ts` carries the owner's client ID as `SHARED_CLIENT_ID`. With no config file, flod uses it, so a new user needs no developer account. A token refresh without the client secret was checked live. Not yet checked: whether TIDAL accepts logins from other accounts on an app that isn't approved for production. If it refuses, `flod setup --own-app` shows the portal steps and `flod setup --client-id <id>` saves the user's own app.
* **`flod setup`.** One command from install to login; replaces the hand-written config file. A config file without `clientId` is still `CONFIG_MISSING`.
* **Claude Code plugin.** The repo is a plugin and its own marketplace (`.claude-plugin/`). The skill moved to `skills/flod/` and pre-approves the read and draft commands with `allowed-tools`; `save apply` and `logout` still ask. `bin/flod` is on PATH for plugin users; it checks Node and installs `openapi-fetch` if the plugin cache has no `node_modules`.
* **Node 24.** Type stripping works on Node 24; all tests and `flod doctor` pass on 24.22.1. `engines` is `>=24`.
* **gitleaks** is needed only to work on flod, not to use it.
* **Update the same day: no Node for users.** The owner found needing Node a hurdle. `bun build --compile` turns `bin/flod.ts` into one program per platform (macOS arm64 and x64, Linux x64 and arm64, 85–104 MB). The release workflow builds them on a tag and publishes them with `SHA256SUMS`. The plugin moved to `plugin/` (skill, manifest, launcher), so installing it copies three files and runs no `npm install`; `plugin/bin/flod` downloads the program for its own version once and refuses a file whose checksum doesn't match. Node 24 is now needed only to work on flod. Windows isn't supported yet.

## Deleting playlists (2026-12-13)

Requested by the owner. Changes from the plan above:

* **The Non-Goal "Deleting playlists" is lifted for owned playlists.** `flod delete preview` lists the playlists the user made that will go, `flod delete apply <deleteId>` deletes them after approval, `flod delete undo <deleteId>` recreates them as new playlists within 24 hours, and `flod delete list` shows what can still be undone. Unfollowing playlists the user follows is still out of scope.
* **"v1 never changes an existing playlist" no longer holds for deletes.** Saving still only creates new playlists.
* The design is [implement-a-command-for-deleting.md](implement-a-command-for-deleting.md).
