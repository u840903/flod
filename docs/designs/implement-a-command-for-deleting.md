# Deleting playlists with flod

* **Author:** Jan K. Griffioen-Järfalk
* **Status:** Proposed
* **Date:** 2026-12-13

## Overview

flod can make TIDAL playlists but can't remove them, so the user has to delete them one by one in the TIDAL app. This design adds `flod delete`. It deletes one, several or all of the playlists the user made, after a preview the user approves. Within 24 hours, one command (`flod delete undo`) recreates the deleted playlists as new playlists.

Words used here:
* **The user** is the person whose TIDAL account flod works on. They talk to Claude, and Claude runs flod.
* **The project owner** made the design decisions cited as "(project owner, 2026-12-13)". The decisions are listed in [the decisions file](implement-a-command-for-deleting.decisions.md).
* **"Owned playlist"** means a playlist the user made, as TIDAL's `owners` filter returns it.

"Delete my old test playlists" means Claude picks the matching playlists from `flod playlists` and passes their links. flod itself never matches names.

TIDAL's delete is final, so undo can't be exact. Undo makes **new** playlists with the same name, description and tracks in the same order (repeated tracks included). These things don't come back:
* the old link;
* the followers;
* the creation date, and the "date added" of each track;
* videos in the playlist;
* tracks TIDAL no longer offers.

A private playlist comes back unlisted, because TIDAL's create call accepts only public or unlisted. flod's undo output says all of this.

## The Problem

* The user has test playlists and old drafts on TIDAL and wants them gone without clicking through the app. One example is the `flod-m0-…` playlists from M0, the live API test of 2026-12-09 recorded in `docs/M0-results.md`.
* `docs/designs/flod.md` lists "Deleting playlists" as a Non-Goal; v1 never changed existing playlists.
* A delete can't be undone in TIDAL. A wrong selection loses a playlist for good unless flod keeps a copy, for example when Claude reads "old playlists" too widely.
* The project owner wants copies kept only briefly ("just for the session"). flod is a command-line program that exits after each command and can't see Claude sessions, so "session" becomes 24 hours.

## Goals

* `flod delete preview <link|id>… | --all` lists exactly which owned playlists will be deleted. It stores that list and changes nothing on TIDAL.
* `flod delete apply <deleteId>` deletes exactly the stored list, after the user approves. The command is listed under "ask" in `.claude/settings.json`, so Claude Code asks the user before running it. Before each delete, flod saves a copy of that playlist on disk.
* `flod delete undo <deleteId>` recreates every deleted playlist from that delete in one step, with no second approval. It works until 24 hours after the last playlist in that delete was deleted.
* `flod delete list` shows the deletes that can still be undone, so Claude can find one after a context reset.
* A failed or interrupted apply or undo can be run again. A playlist whose copy was saved can always be restored, even if flod stopped right after TIDAL deleted it.
* flod refuses playlists the user didn't make, and says why.
* No new TIDAL permission is needed, so no user has to log in again.
* Copies don't stay around: the first `flod delete …` command run more than 24 hours after a delete removes them, and an undo that restores everything removes them at once.

## Non-Goals

* **Unfollowing playlists the user follows**, that is, removing them from the collection. It is a separate later change. It needs:
  * the `collection.read` and `collection.write` permissions;
  * a fix to how stored permission lists are upgraded (`src/config.ts:68,78`);
  * a new listing;
  * live tests.

  See "Future Improvements".
* **An exact undo.** See the list of losses in the Overview.
* **Restoring videos.** flod only reads and writes tracks today, and adding videos has never been tested against TIDAL.
* **Name matching inside flod.** Claude picks the playlists.
* **Deleting folders or mixes.**
* **Keeping copies longer than 24 hours.**
* **Soft delete**, meaning rename, hide and purge later.
* **A release.** Version numbers and tags don't change. Releasing stays a separate step by the project owner.

## Open Questions

* **What does TIDAL answer to `DELETE /playlists/{id}`?** The spec says 200 with a document. M0 never tested it. flod accepts any 2xx, with or without a body, and openapi-fetch 0.17 returns no data for an empty 2xx body. A 404 means the playlist is already gone, and a 403 is reported as NOT_OWNER. The user's first real delete confirms this; it is a manual check in the Verification Plan. If the answer differs, follow `CLAUDE.md`'s "TIDAL changed" steps.

## Critical User Journeys (CUJs)

### CUJ 1: Delete some playlists from a prompt

* **Given**: The user is logged in and has 12 playlists, 3 of them named `flod-m0-…`.
* **When**: The user says "delete my flod-m0 test playlists". Claude runs `flod playlists`, picks the three, and runs `flod delete preview <link> <link> <link>`.
* **Then**: flod prints the preview below. Nothing has changed on TIDAL.

  ```text
  This will DELETE 3 playlists from TIDAL. TIDAL can't undo this; flod can recreate them as new playlists for 24 hours (flod delete undo).
  | # | Name | Tracks | Length | Link |
  |---|---|---|---|---|
  | 1 | flod-m0-20261209-0055-7 | 10 | 0:42:13 | https://tidal.com/browse/playlist/… |
  | 2 | … | … | … | … |
  | 3 | … | … | … | … |
  Delete ID: k3x9qa — say "delete" to apply.
  ```

### CUJ 2: Approve and delete

* **Given**: CUJ 1's preview.
* **When**: The user says "delete". Claude runs `flod delete apply k3x9qa`, and Claude Code asks the user for permission.
* **Then**: For each playlist, flod saves a copy, then deletes it on TIDAL. It prints:

  ```text
  Deleted 3 playlists: flod-m0-20261209-0055-7, flod-m0-20261209-0056-7, flod-m0-20261209-0057-7
  Undo until 14 Dec 21:40: flod delete undo k3x9qa
  ```

### CUJ 3: Undo

* **Given**: CUJ 2, less than 24 hours ago.
* **When**: The user says "oops, revert that". Claude runs `flod delete undo k3x9qa`. No permission prompt appears.
* **Then**: flod creates three new playlists with the same names, descriptions and visibility, adds the tracks in their original order, and prints one line per playlist with its new link. It says that old links and followers are gone, and removes the copies.

### CUJ 4: Delete everything

* **Given**: The user says "delete all my playlists".
* **When**: Claude runs `flod delete preview --all`.
* **Then**: The preview lists every owned playlist. The rest is as in CUJ 2.

### CUJ 5: Something goes wrong halfway

* **Given**: An apply of 10 playlists.
* **When**: TIDAL fails on the 6th delete.
* **Then**: flod stops with `ERROR PARTIAL_WRITE: 5 of 10 playlists deleted (…). Run the same apply again: flod delete apply k3x9qa`. Running it again skips the 5 already deleted and continues. If the user runs undo instead, undo recreates the 5 that were deleted. It lists the other 5 as "not deleted", and ends this delete. To delete those 5 later, Claude makes a new preview.

### CUJ 6: After a context reset

* **Given**: Claude's context was reset after a delete.
* **When**: The user says "undo that delete". Claude runs `flod delete list`.
* **Then**: The list shows the delete ID, when it happened, the playlist names and the undo deadline. If it shows one delete, Claude runs `flod delete undo <id>`. If it shows several, Claude asks the user which one first.

## Technical Plan (Architecture)

### Shape

```text
flod delete preview  ──► listMyPlaylists ──► core: selectPlaylists ──► DeleteStore.savePreview ──► render
flod delete apply    ──► DeleteStore.loadPreview ──► listMyPlaylists (fresh name, description, visibility)
                          for each playlist not yet done:
                            getPlaylistEntries ──► DeleteStore.saveRecord (copy saved)   ← before the delete
                            port.deletePlaylist ──► DeleteStore.saveRecord (status: deleted)
flod delete undo     ──► DeleteStore.loadRecord
                          for each deleted playlist:
                            port.createPlaylist ──► saveRecord (restoredId)
                            fillPlaylist (shared with flod save apply)
                            saveRecord (status: restored)
                          DeleteStore.removeRecord
flod delete list     ──► DeleteStore.listRecords (local only)
every flod delete …  ──► DeleteStore.purge(now) first
```

The layers stay as `CLAUDE.md` describes:
* `src/core/` holds pure selection, expiry and rendering.
* `src/store/deletes.ts` holds the files.
* `src/tidal/adapter.ts` alone knows the DELETE call.
* `src/commands/delete.ts` connects them.

### Files on disk

Delete files live in `~/.flod/deletes/` (`FLOD_DATA_DIR/deletes`), not in `~/.flod/previews/`. A separate folder means a save preview ID passed to `flod delete apply` gives NOT_FOUND, and so does the reverse, so the two kinds of ID can't be mixed up.

* `<id>.preview.json` holds a `DeletePreview`. `delete preview` writes it, and nothing changes it afterwards.
* `<id>.record.json` holds a `DeleteRecord`. `delete apply` creates it before its first TIDAL call and updates it after every step. It holds the copies, and undo writes from it.

Both files carry `schemaVersion: 1` and are written atomically, with mode 0600. The record uses the same 6-character ID as its preview.

### Data types

```ts
interface DeletePreview {
  schemaVersion: 1;
  kind: "delete-preview";
  id: string;
  createdAt: string;            // ISO
  playlists: { id: string; name: string; numberOfItems?: number; durationSeconds?: number; link: string }[];
}

type DeleteItemStatus = "pending" | "deleted" | "gone" | "restored";
// pending:  not deleted yet (trackIds may already be saved)
// deleted:  deleted on TIDAL, copy saved; undo restores it
// gone:     TIDAL had no such playlist before flod copied it; nothing to restore
// restored: undo recreated it as restoredId

interface DeleteItem {
  playlistId: string;
  name: string;
  description: string;          // "" when none
  accessType?: string;          // as TIDAL reported it
  numberOfItems?: number;       // as TIDAL counted it (includes videos and unavailable items)
  trackIds?: string[];          // the copy: playlist order, repeats kept
  status: DeleteItemStatus;
  restoredId?: string;
}

interface DeleteRecord {
  schemaVersion: 1;
  kind: "delete-record";
  id: string;                   // = preview id
  startedAt: string;            // when apply first ran
  expiresAt: string;            // 24 h after the latest delete (or after startedAt until something is deleted)
  items: DeleteItem[];          // preview order
  steps: { call: string; status: number | string; at: string }[];
}
```

`PlaylistSummary` gains an optional `description`.

### Preview

1. The arguments are links or IDs (parsed as `flod load` parses them), or `--all`. Both together, or neither, is `INVALID_INPUT`.
2. One `listMyPlaylists()` call gets the owned playlists.
3. `selectPlaylists` does three things:
   * it removes repeated IDs, keeping the first;
   * it refuses IDs that aren't owned, with `NOT_OWNER`: "not one of your playlists: <ids>", fix "flod deletes only playlists you made. Check the link with flod playlists.";
   * with `--all`, it takes every owned playlist in listing order.

   An empty result is `INVALID_INPUT`: "you have no playlists to delete".
4. flod stores the preview and prints it. The text is as in CUJ 1. The heading says "1 playlist" or "<n> playlists". The `Tracks` and `Length` cells show `?` when TIDAL didn't give them, and a name has its `|` escaped.

### Apply

1. The preview is loaded first. An unknown or badly formed ID gives `NOT_FOUND` ("no delete preview "<id>"", fix "Run flod delete preview first."), even without a login.
2. The token must have `playlists.write`.
3. flod loads the record, or creates it with every item `pending`. It is saved before any TIDAL call.
4. If any item is `pending`, one listing call refreshes each pending item's name, description and visibility. This listing never decides that a playlist is gone; a playlist missing from it keeps the preview's data.
5. For each `pending` item, in order:
   1. If `trackIds` isn't set yet, read the playlist's tracks. A `NOT_FOUND` here marks the item `gone` (there is nothing to copy). Otherwise save the copy (`trackIds`, repeats kept) and **save the record**. A playlist that changed after the preview is still deleted, with its current tracks copied (project owner, 2026-12-13).
   2. Delete it on TIDAL, with an idempotency key made of the delete ID and the playlist ID.
   3. On success, or on `NOT_FOUND`, mark it `deleted`. The copy is saved, so it can be restored either way, which covers a crash between TIDAL's delete and flod's save. Set `expiresAt` to now + 24 hours, add a step, and save.
   4. Print a progress line: `Deleted 3/10: <name>`.
   5. On any other error, save the step and stop:
      * If nothing has been deleted in this run and nothing before it, the original error is shown as it is (for example `RATE_LIMITED`, `AUTH_EXPIRED` or `NOT_OWNER`).
      * Otherwise flod stops with `PARTIAL_WRITE`: "<k> of <n> playlists deleted (<code>: <message>)", fix "Run the same apply again: flod delete apply <id>".
6. flod prints the result:

   ```text
   Deleted <k> playlists: <name>, <name>
   Already gone: <name>
   Undo until <D Mon HH:MM>: flod delete undo <id>
   ```

   * The first line says "1 playlist" when k is 1.
   * The "Already gone" line appears only when some item is `gone`.
   * The time is the local time of `expiresAt`.

   Running apply again when every item is done prints the same result and makes no TIDAL calls.

### Undo

1. The record is loaded. If it is missing (never applied, expired and purged, or already undone): `NOT_FOUND`, "no delete "<id>" to undo", fix "Undo works for 24 hours after a delete. Run flod delete list."
2. The token must have `playlists.write`.
3. For each `deleted` item, in order:
   1. If it has no `restoredId`, create a playlist with the same name, description and visibility, using the idempotency key `<id>-undo-<playlistId>`. Visibility is PUBLIC or UNLISTED as before; anything else becomes UNLISTED. Save `restoredId`.
   2. Fill it with `fillPlaylist`, the code `flod save apply` uses, adding with repeats allowed.
   3. Mark it `restored` and save.
4. After every `deleted` item is restored, flod removes the record and preview. Items still `pending` stay on TIDAL, and this delete is finished.
5. flod prints:

   ```text
   Restored <k> playlists as new playlists:
   <name> → https://tidal.com/browse/playlist/<newId> (<n> tracks)
   New links: the old links and followers can't come back.
   ```

   * The first line says "1 playlist" when k is 1.
   * After the "New links" line, flod adds these lines only when they apply:
     * one per playlist that was private: `<name>: was private; restored as unlisted.`
     * one per playlist where TIDAL's `numberOfItems` is larger than the number of saved tracks: `<name>: <m> item(s) not restored (videos or tracks TIDAL no longer offers).`
     * one line naming every `pending` item: `Not deleted, still on TIDAL: <name>, <name>`
     * one line naming every `gone` item: `Already gone before the delete: <name>`

An error while filling keeps its code. `PARTIAL_WRITE`'s fix becomes "Run the same undo again: flod delete undo <id>". Running undo again resumes. The saved `restoredId` (and TIDAL's idempotency key) prevents a second create. `fillPlaylist` checks that what TIDAL holds is the start of the saved list, in order and repeats included, and adds the rest.

### List

`flod delete list` prints one line per record that hasn't expired, newest first:

```text
<id> · <D Mon HH:MM of startedAt> · <k> deleted: <name>, <name> · undo until <D Mon HH:MM>
```

With none, it prints exactly `Nothing to undo.` It makes no TIDAL calls and needs no login.

### Purge

Every `flod delete …` subcommand first removes these files:
* records whose `expiresAt` has passed, together with their previews;
* previews more than 24 hours old that have no record.

Purge never makes a command fail: it skips files it can't read, and does nothing when the folder doesn't exist.

### Shared fill code

`saveApply`'s steps 4–6 move into one function, `fillPlaylist`, used by save and undo. Steps 4–6 are:
* read the playlist;
* check that it holds the start of the plan;
* add the rest 50 at a time;
* read back and compare.

`fillPlaylist` takes the playlist, the planned track IDs, how to treat repeats (`SKIP` for save, `ADD` for undo), the retry sentence for the fix text, and the journal callback. Save's messages stay word for word the same.

### TIDAL port and adapter

* New: delete a playlist by ID with an idempotency key. Any 2xx is success, with or without a body. Other answers map to errors as today, so a 2xx with no body no longer fails with "empty response body".
* `createPlaylist` takes an optional visibility (default UNLISTED, as today).
* `addTracks` takes an optional repeats rule (default SKIP, as today).
* Reading a playlist's tracks fails, instead of silently returning part of the list, when there are still more pages after flod's 100-page limit. A copy can never be short without flod saying so.
* A 403 on `/playlists/<id>`, with nothing after the ID, is reported as `NOT_OWNER`. Today only the items path is. The only call that can get a 403 there is the new DELETE.

### Rules and permissions

* `CLAUDE.md`'s rule "Never write to TIDAL without a stored preview" becomes:

  > Never write to TIDAL without a stored plan: a save preview (`flod save preview` → `flod save apply <previewId>`), a delete preview (`flod delete preview` → `flod delete apply <deleteId>`), or, for `flod delete undo <deleteId>`, the stored copies of that delete. Undo needs no second approval (owner, 2026-12-13).

* `.claude/settings.json`:
  * allow `Bash(flod delete preview:*)`, `Bash(flod delete list)` and `Bash(flod delete undo:*)`;
  * ask `Bash(flod delete apply:*)`.
* The plugin skill's `allowed-tools` adds the same three. It never adds `flod delete apply`.
* The skill tells Claude two things:
  * run undo only when the user asks to undo or revert;
  * when `flod delete list` shows more than one delete, ask which one first.

### Rate and size

flod spaces TIDAL calls at least 350 ms apart (`src/tidal/client.ts`).

* **Apply** makes one listing call (more for over one page), plus at least 2 calls per playlist (read, delete). Deleting 100 playlists takes at least 70 seconds, and progress lines show where it is.
* **Undo** makes at least 4 calls per playlist (create, read, add, read back), plus 1 for every further 50 tracks.

## Risks and Mitigations

| Risk | Effect | Mitigation |
|---|---|---|
| flod stops after TIDAL deleted a playlist but before flod saved that | The record still says `pending` | The copy was saved before the DELETE. On rerun, a 404 marks it `deleted`, so undo restores it. A test covers this. |
| flod stops after TIDAL created a playlist during undo, before `restoredId` is saved | A second undo might create a duplicate | The create carries an idempotency key, as `flod save apply` already relies on. Whether TIDAL honours it is untested; at worst the user sees a duplicate and deletes it. |
| A track TIDAL won't add back during undo | Undo stops with `VERIFY_FAILED` or `PLAYLIST_CHANGED`, the same behaviour `flod save apply` has today | The undo output names the playlist; the user can check it in the app. Accepted. |
| The copies live only on this computer | Undo fails on another machine, or after the data folder is wiped | Accepted; stated here and in the skill. |
| Two flod processes running on the same delete at once | Record writes can overlap | Not supported. Claude runs one command at a time. Accepted. |
| A 403 on DELETE that is really a lost permission | Shown as NOT_OWNER instead of "log in again" | Preview has already checked ownership. `flod doctor` still reports missing permissions. |
| Undo runs without a prompt | Claude could recreate playlists after misreading the user | The skill runs undo only on an explicit request, and asks when several deletes exist. Undo only creates playlists and never deletes, so a wrong undo can be removed with another delete. |
| `--all` lists at most 100 pages of playlists | A very large account isn't fully covered | The preview shows exactly what will go; anything past the limit is untouched. |
| Copies outlive 24 hours if no `flod delete` command runs | Names and track IDs stay on disk | Stated in Goals. The files have mode 0600 and live outside the repo. Removing flod leaves `~/.flod/deletes/`, which may hold unexpired copies until deleted by hand. |

## Alternatives Considered

### Alternative A: Delete and unfollow in one change

* **Pros**: Covers everything first asked for.
* **Cons**:
  * flod can't list followed playlists today.
  * The new permissions wouldn't reach users with their own TIDAL app (`src/config.ts:68,78`).
  * Every existing user would have to log in again, and `flod doctor` would fail for them until they did.
* **Reason for Rejection**: It needs a permission migration and a new listing that can't be tested here. Unfollowing is staged for a later change (project owner, 2026-12-13; decisions file, brief).

### Alternative B: Undo as an ordinary draft restored with `flod save`

* **Pros**: No new write path, and `CLAUDE.md`'s preview rule stays as it is.
* **Cons**:
  * Two steps and a permission prompt to undo.
  * Drafts don't keep description, visibility or repeated tracks.
  * Copies would sit among the user's drafts.
* **Reason for Rejection**: It loses data that undo can keep, and adds a step the project owner didn't want (decisions D2, D12). Sharing `fillPlaylist` with `flod save apply` still leaves one write path.

### Alternative C: Soft delete

* **Pros**: Exact undo. The playlist is renamed, hidden and moved, then purged later, so the link and followers survive.
* **Cons**:
  * Followers still see a renamed playlist until the purge.
  * It needs a second approved step to really delete.
  * Hiding a playlist (PRIVATE) isn't possible through the update call, which accepts only PUBLIC or UNLISTED.
* **Reason for Rejection**: It doesn't remove the playlist, and it can't hide it.

### Alternative D: Keep the copies in memory

* **Pros**: Nothing personal on disk.
* **Cons**: flod exits after each command and has no background process, so the copies would be gone before the user could ask for undo.
* **Reason for Rejection**: It can't work with flod's design.

### Alternative E: Delete previews in `~/.flod/previews/` with a `kind` field

* **Pros**: One folder.
* **Cons**: A save preview ID could be passed to `flod delete apply`, and the reverse. Each store would have to check the kind of every file.
* **Reason for Rejection**: A separate folder keeps the two kinds of ID apart with no checks.

## Non-Functional Requirements

* **Safety.**
  * No TIDAL write happens without a stored plan.
  * The copy of a playlist is on disk before its DELETE call.
  * Recorded statuses, together with 404-as-done, prevent double deletes.
  * `restoredId` prevents double creates, as long as flod gets to save it. See Risks for the case where it doesn't.
  * `flod delete apply` is under "ask".
* **Privacy.**
  * Copies hold names, descriptions and track IDs.
  * They live in `~/.flod/deletes/`, never in the repo, with mode 0600.
  * They are removed as described in Goals.
  * Output goes through `src/core/render.ts`, with TIDAL text escaped.
* **Rollback.** Older flod versions never read `~/.flod/deletes/`. See Risks for leftover copies.
* **Dependencies.** None added.

## Additional Resources

* `docs/designs/flod.md`: "Saving", "Calls and errors" and Non-Goals.
* `spec/tidal-api-oas.json`:
  * `DELETE /playlists/{id}`;
  * the create payload's `accessType` (`PUBLIC | UNLISTED`);
  * the add payload's `onDuplicates` (`ADD | FAIL | SKIP`).
* [The decisions file](implement-a-command-for-deleting.decisions.md).

## Future Improvements

* **Unfollow** (stage 2), in this order:
  1. Merge `REQUIRED_SCOPES` into stored config scopes.
  2. Turn on `collection.*` for the shared app, then test a live login.
  3. Add a collection listing with an owned/followed column.
  4. Unfollow through `DELETE /userCollectionPlaylists/me/relationships/items`, with the IDs in the body, 50 per call. Undo is a POST on the same path.
* **Restoring more.** The original creation date (`createdAt` on create), each track's date added (`meta.addedAt` on add), and videos. All are in the spec, and none has been tested live.

## Detailed Implementation Plan

### Phases

Each phase ends with `npm run check` passing.

1. **Port, adapter, client and shared fill.** Items 2–5, 11, 12, 20, 21. The existing suite must stay green; save's output is unchanged.
2. **Core and store.** Items 1, 6, 7, 9, 10, 18, 19.
3. **Commands, CLI and fakes.** Items 8, 13–17.
4. **Docs and permissions.** Items 22–26.

### Target Files to Create/Modify

#### 1. `src/core/types.ts` (Modify)

* **Type / Scope**: TypeScript types.
* **Proposed Changes**: Add `DeletePreview`, `DeleteItemStatus`, `DeleteItem` and `DeleteRecord` exactly as in "Data types".

#### 2. `src/tidal/types.ts` (Modify)

* **Type / Scope**: TypeScript types.
* **Proposed Changes**: Add `description?: string` to `PlaylistSummary`.

#### 3. `src/tidal/port.ts` (Modify)

* **Type / Scope**: Interface.
* **Proposed Changes**:
  * Add `deletePlaylist(id: string, idempotencyKey: string): Promise<void>`.
  * `createPlaylist(name, description, idempotencyKey, accessType?: "PUBLIC" | "UNLISTED")`.
  * `addTracks(id, trackIds, onDuplicates?: "SKIP" | "ADD")`. Update the doc comment to "One call, at most 50 tracks; onDuplicates defaults to SKIP."
  * `getPlaylistEntries`'s comment gains: "Throws INTERNAL if the playlist has more pages than flod reads."

#### 4. `src/tidal/adapter.ts` (Modify)

* **Type / Scope**: The TIDAL adapter.
* **Proposed Changes**:
  * `playlistFromResource` reads `description` with `optStr`.
  * `createPlaylist` sends `accessType ?? "UNLISTED"`.
  * `addTracks` sends `onDuplicates ?? "SKIP"`.
  * `getPlaylistEntries` throws `flodError("INTERNAL", "playlist <id> has more than <MAX_PAGES> pages; flod can't copy it")` when a cursor is still left after `MAX_PAGES`. `listMyPlaylists` keeps its silent limit.
  * New `deletePlaylist(id, key)`: calls `DELETE /playlists/{id}` with the path `id` and the header `Idempotency-Key`, through `unwrap(..., { anyOk: true })` (see 5), and returns nothing.

#### 5. `src/tidal/client.ts` (Modify)

* **Type / Scope**: HTTP error mapping.
* **Proposed Changes**:
  * `unwrap(result, opts?: { anyOk?: boolean })`. With `anyOk`, any `response.ok` resolves, whatever the body. Everything else is unchanged.
  * `codeForStatus`: before the generic 403 rule, a 403 whose path matches `/\/playlists\/[^/]+$/` returns `NOT_OWNER`. Add a comment that only DELETE reaches this path with a 403.

#### 6. `src/store/deletes.ts` (Create)

* **Type / Scope**: Disk store.
* **Proposed Changes**: The class `DeleteStore(dir)`.
  * **ID handling.** A private `key(id)` trims and lowercases the ID and checks `/^[a-z0-9]{6}$/`. Every method that takes an ID uses it. An invalid ID behaves like an unknown one, so no path outside `dir` is ever built.
  * `savePreview(p: Omit<DeletePreview, "id">): DeletePreview` picks a `newId()` for which neither `<id>.preview.json` nor `<id>.record.json` exists.
  * `loadPreview(id): DeletePreview` throws `NOT_FOUND` (`no delete preview "<id>"`, fix `Run flod delete preview first.`).
  * `loadRecord(id): DeleteRecord | undefined`, `saveRecord(r)`, and `removeRecord(id)`, which removes `<id>.record.json` and `<id>.preview.json` if present.
  * `listRecords(): DeleteRecord[]` returns records newest first by `startedAt`. It returns `[]` when the folder is missing, and skips files that `readJson` rejects.
  * `purge(now: Date)` follows the rules in "Purge". It does nothing when the folder is missing, skips unreadable files, and never throws.
  * Writes go through `writeJsonAtomic`; reads go through `readJson(path, 1)`.

#### 7. `src/config.ts` (Modify)

* **Type / Scope**: Paths.
* **Proposed Changes**: Add `deletesDir: join(dataDir, "deletes")` to `Paths` and `paths()`.

#### 8. `src/commands/deps.ts` (Modify)

* **Type / Scope**: Dependency set.
* **Proposed Changes**: Add `deletes: DeleteStore`.

#### 9. `src/core/delete-plan.ts` (Create)

* **Type / Scope**: Pure logic. It imports types from `src/tidal/types.ts` and `./types.ts`, and the value `flodError` from `src/errors.ts`, as `save-plan.ts` does.
* **Proposed Changes**:
  * `selectPlaylists(owned: PlaylistSummary[], ids: string[], all: boolean): DeletePreview["playlists"]` follows the rules in "Preview". A missing link becomes `playlistLink(id)`.
  * `newRecord(preview: DeletePreview, now: Date): DeleteRecord` sets `startedAt = now` and `expiresAt = now + 24 h`, makes every item `pending` with the name from the preview and description `""`, and leaves `steps` empty.
  * `addDay(d: Date): string` returns the ISO time 24 hours after `d`.
  * `isExpired(r: DeleteRecord, now: Date): boolean` is `now > expiresAt`.
  * `restoreAccessType(a?: string): "PUBLIC" | "UNLISTED"`.

#### 10. `src/core/render.ts` (Modify)

* **Type / Scope**: Output.
* **Proposed Changes**:
  * `playlistLink(id)` returns `https://tidal.com/browse/playlist/<id>`, exported for `save.ts`, `fill.ts` and `delete.ts`.
  * `localTime(iso, timeZone?)` builds `D Mon HH:MM` (for example `14 Dec 21:40`) from `Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).formatToParts`. With `timeZone` undefined it uses the system zone.
  * Add these, with the texts in the Technical Plan, and escape names with `cell()`:
    * `renderDeletePreview(p)`;
    * `renderDeleteResult(r, timeZone?)`;
    * `renderUndoResult(r)`;
    * `renderDeleteList(records, timeZone?)`.

#### 11. `src/commands/fill.ts` (Create)

* **Type / Scope**: Shared write logic.
* **Proposed Changes**: `fillPlaylist(deps, playlistId, trackIds, opts: { onDuplicates: "SKIP" | "ADD"; retryFix: string; step: (call: string, status: number | string) => void }): Promise<void>`.
  * It is `saveApply`'s steps 4–6 moved as they are.
  * The `PARTIAL_WRITE` message stays `<saved> of <n> tracks saved to <link> (<why>)`, and the fix becomes `<saved> of <n> saved. <retryFix>`.
  * `VERIFY_FAILED` keeps its text.

#### 12. `src/commands/save.ts` (Modify)

* **Type / Scope**: Command.
* **Proposed Changes**: `saveApply` calls `fillPlaylist` with `SKIP` and `retryFix: "Run the same apply again: flod save apply <previewId>"`. Its output is unchanged, and it uses `playlistLink` from `render.ts`.

#### 13. `src/commands/delete.ts` (Create)

* **Type / Scope**: Commands.
* **Proposed Changes**:
  * `deletePreview(deps, args: string[], all: boolean)`.
  * `deleteApply(deps, id?)`. Without an ID: `INVALID_INPUT` "give a delete ID", fix "flod delete apply <deleteId>".
  * `deleteUndo(deps, id?)`. Without an ID: the same, with "flod delete undo <deleteId>".
  * `deleteList(deps)`.

  Each one first calls `deps.deletes.purge(deps.clock())`. Progress lines go through `deps.progress`. The behaviour is exactly as in the Technical Plan. The header comment points to this design doc.

#### 14. `src/cli.ts` (Modify)

* **Type / Scope**: Dispatch.
* **Proposed Changes**:
  * Add `case "delete"`:
    * `preview` parses `opts(rest, { all: { type: "boolean" } })`;
    * `apply <id>` and `undo <id>` take `rest[0]`;
    * `list` takes nothing;
    * any other subcommand breaks to the existing `INVALID_INPUT`.
  * Add `deletes: new DeleteStore(p.deletesDir)` to `realDeps()`.
  * Add these `USAGE` lines after the `save apply` line, with the description column aligned with the existing lines:

    ```text
      flod delete preview <link|id>… | --all
      flod delete apply <deleteId>       deletes the previewed playlists on TIDAL
      flod delete undo <deleteId>        recreates them (within 24 hours)
      flod delete list                   deletes that can still be undone
    ```

#### 15. `test/fake-tidal.ts` (Modify)

* **Type / Scope**: Test fake.
* **Proposed Changes**:
  * **Created IDs.** They come from a counter that never goes down (`pl-1`, `pl-2`, …), so existing tests keep `pl-1`. The idempotency map stores the summary, so a replay works even after a delete.
  * `addPlaylist(id, name, trackIds, extras?: { description?; accessType?; numberOfItems? })` seeds an owned playlist. Tests use UUID-shaped IDs (for example `00000000-0000-4000-8000-000000000001`), which `playlistId()` accepts.
  * `listMyPlaylists` keeps `summary.numberOfItems` when it is set, and otherwise uses the entry count. It leaves out IDs marked `notMine(id)`.
  * `deletePlaylist(id, key)` records `"deletePlaylist"`. It throws `NOT_FOUND` for an unknown ID and `NOT_OWNER` for an ID marked `notMine`. It calls `onDelete?.(id)` before removing the playlist, and honours `failDeleteAfter(n)` (`UPSTREAM_UNAVAILABLE` after n deletes) and `failAfterDelete()` (the next delete removes the playlist, then throws `UPSTREAM_UNAVAILABLE`, like a crash after TIDAL committed it).
  * `createPlaylist` keeps the description and access type in the summary.
  * `addTracks` with `ADD` keeps repeats.

#### 16. `test/cli-helpers.ts` (Modify)

* **Type / Scope**: Test helpers.
* **Proposed Changes**:
  * `testDeps` adds `deletes: new DeleteStore(join(dir, "deletes"))`, and `advance(ms: number): void`, which moves the clock counter forward. Both go into its return type.
  * Add `deleteId(stdout)` using `/Delete ID: ([a-z0-9]{6})/`.

#### 17. `test/delete.test.ts` (Create)

* **Type / Scope**: End-to-end tests through `run(deps, …)`.
* **Proposed Changes**: One test each for these cases.
  * **Preview:**
    * Two links: both are listed, the calls are exactly `["listMyPlaylists"]`, and no playlist changes.
    * `--all` lists every owned playlist. A repeated ID is listed once.
    * A playlist marked `notMine`: `ERROR NOT_OWNER`, and no preview file is written.
    * Both IDs and `--all`, or neither: `INVALID_INPUT`. No owned playlists: `INVALID_INPUT`.
  * **Apply:**
    * Two playlists: the calls are exactly `listMyPlaylists, getPlaylistEntries, deletePlaylist, getPlaylistEntries, deletePlaylist`. The record keeps the track IDs with repeats. The output ends `Undo until <time>: flod delete undo <id>`.
    * The `onDelete` hook loads the record and sees the item's `trackIds` set, with status `pending`.
    * A playlist changed after the preview is still deleted, and its copy holds the changed tracks.
    * A playlist removed before apply reads it: `gone`, shown as `Already gone: <name>`.
    * `failDeleteAfter(1)` with 3 playlists: `ERROR PARTIAL_WRITE` naming `flod delete apply <id>`. A rerun deletes the other 2, with no second DELETE of the first.
    * `failAfterDelete()`: the rerun marks the item `deleted` (not `gone`), and undo restores it.
    * Apply twice: the second makes no TIDAL calls.
    * The first delete gets `NOT_OWNER`: the error is shown as `NOT_OWNER`, not PARTIAL_WRITE.
  * **IDs and permissions:**
    * Apply with an unknown ID gives `ERROR NOT_FOUND`, even with `auth.t` cleared.
    * A save preview ID passed to delete apply: `NOT_FOUND`. A delete ID passed to save apply: `NOT_FOUND`.
    * A token without `playlists.write`: exit 1, and no `deletePlaylist` call.
  * **Undo:**
    * It recreates each playlist with the same name, description and track order, repeats included, and keeps PUBLIC. It prints `New links: the old links and followers can't come back.` and removes the record.
    * PRIVATE comes back UNLISTED and prints `<name>: was private; restored as unlisted.`
    * `numberOfItems` greater than the saved tracks prints `<name>: <m> item(s) not restored (videos or tracks TIDAL no longer offers).`
    * A partial apply followed by undo lists `Not deleted, still on TIDAL: <name>`.
    * A failure in the middle (via `failAddAfter`), then a rerun: no second create, and the tracks are complete.
    * After `advance(24 h + 1 min)`: `NOT_FOUND`, and the files are gone.
    * Undo twice: the second gives `NOT_FOUND`.
    * A rerun of apply 23 hours after a partial apply moves `expiresAt` to the new deletes. Undo still works 23 hours after that.
  * **List and purge:**
    * `delete list` shows a live record, and prints `Nothing to undo.` when there is none.
    * Purge removes a preview more than 24 hours old that was never applied, and keeps a fresh one.

#### 18. `test/core/delete-plan.test.ts` (Create)

* **Type / Scope**: Unit tests.
* **Proposed Changes**:
  * `selectPlaylists`: order, repeats, not owned, `--all`, empty.
  * `newRecord`, `addDay` and `isExpired` around the boundary.
  * `restoreAccessType`.
  * Render tests go in `test/core/render.test.ts` (item 21b).

#### 19. `test/store/deletes.test.ts` (Create)

* **Type / Scope**: Unit tests.
* **Proposed Changes**:
  * Save and load a preview and a record.
  * Bad IDs (`../x`, `ABC`, too short) and unknown IDs: `loadPreview` throws `NOT_FOUND`, and `loadRecord` returns `undefined`.
  * `listRecords` returns records newest first, gives `[]` for a missing folder, and skips a corrupt file.
  * `removeRecord`.
  * `purge` for each case: expired; fresh; unapplied and old; unapplied and fresh; corrupt file; missing folder.
  * Files have mode 0600.

#### 20. `test/tidal/adapter.test.ts` (Modify)

* **Type / Scope**: Adapter tests with a stubbed fetch.
* **Proposed Changes**:
  * `deletePlaylist` sends DELETE to `/v2/playlists/<id>` with `Idempotency-Key`.
  * It accepts a 200 with a document, a 200 with an empty body, and a 204.
  * A 404 gives `NOT_FOUND`. A 403 gives `NOT_OWNER`: the stub's `Response` gets `url` set to the request URL with `Object.defineProperty`, because `unwrap` reads the path from `response.url`.
  * `createPlaylist` sends `PUBLIC` when asked.
  * `addTracks` sends `ADD` when asked.
  * `playlistFromResource` reads `description`.
  * `getPlaylistEntries` throws `INTERNAL` when every page has a next cursor.

#### 21. `test/tidal/client.test.ts` and `test/core/render.test.ts` (Modify)

* **Type / Scope**: Unit tests.
* **Proposed Changes**:
  * (a) `codeForStatus(403, undefined, "/v2/playlists/abc")` is `NOT_OWNER`, and the items path is still `NOT_OWNER`. `unwrap` with `anyOk` accepts a 200 with no data.
  * (b) `localTime` with `timeZone: "UTC"` gives `14 Dec 21:40`. Test each render function's exact first and last lines with `timeZone: "UTC"`, and check that `|` in a name is escaped.

#### 22. `CLAUDE.md` (Modify)

* **Type / Scope**: Repo instructions.
* **Proposed Changes**:
  * Reword the preview rule as in "Rules and permissions".
  * The architecture line for `src/store/*.ts` becomes "drafts, previews and delete copies under ~/.flod/ (FLOD_DATA_DIR)".
  * The rule "Nothing personal in the repo" lists "delete copies" with drafts and previews.

#### 23. `.claude/settings.json` (Modify)

* **Type / Scope**: Claude Code permissions for the repo.
* **Proposed Changes**: The entries in "Rules and permissions".

#### 24. `plugin/skills/flod/SKILL.md` (Modify)

* **Type / Scope**: The skill Claude follows.
* **Proposed Changes**:
  * Add `Bash(flod delete preview:*)`, `Bash(flod delete list)` and `Bash(flod delete undo:*)` to `allowed-tools`.
  * Add "deleting playlists" to the description line.
  * Add a section "Deleting" before "Errors" with these steps:
    1. When the user names playlists to delete, find them in `flod playlists` and pass their links to `flod delete preview`. For "all", use `--all`.
    2. Show the preview as printed.
    3. Run `flod delete apply <id>` only after the user says to delete; Claude Code asks for permission.
    4. Show the result, including the undo deadline.
    5. Run `flod delete undo <id>` only when the user asks to undo or revert, without asking again. Say that undo makes new links.
    6. After a context reset, run `flod delete list`. If it shows more than one delete, ask the user which one.

    The section also says that copies exist only on this computer.

#### 25. `README.md` (Modify)

* **Type / Scope**: User docs.
* **Proposed Changes**:
  * In the command table, change the `flod save apply` row's note to "creates the playlist on TIDAL".
  * Add exactly four rows:
    * `flod delete preview <link|id>… | --all` — "Lists the playlists that would be deleted; changes nothing."
    * `flod delete apply <deleteId>` — "Deletes them on TIDAL after you approve; keeps a copy for 24 hours."
    * `flod delete undo <deleteId>` — "Recreates them as new playlists (new links) within 24 hours."
    * `flod delete list` — "Deletes that can still be undone."

#### 26. `docs/designs/flod.md` (Modify)

* **Type / Scope**: Main design.
* **Proposed Changes**: Append a section "## Deleting playlists (2026-12-13)". It says three things:
  * the Non-Goal "Deleting playlists" is lifted for owned playlists;
  * "v1 never changes an existing playlist" no longer holds for deletes;
  * it links to this document.

  Earlier text stays unchanged, as with the existing dated sections.

### Verification Plan

The automated checks run offline against the fake TIDAL. The existing test suite, typecheck, coverage and golden score are baseline checks. The user's first real delete and undo are manual checks. `npm test` uses Node's spec reporter (`✔`/`✖` lines, `ℹ tests N`), which the probe's output confirms.

```json
{"scope": ["src/", "test/", "docs/", "README.md", "CLAUDE.md", "plugin/skills/flod/SKILL.md", ".claude/settings.json"],
 "checks": [
  {"id": "typecheck", "command": "npm run typecheck", "timeout_s": 300, "baseline": true},
  {"id": "tests", "command": "npm test", "timeout_s": 600, "baseline": true,
   "fail_regex": "^✖ (.+?) \\([0-9.]+ms\\)$", "count_regex": "ℹ tests (\\d+)"},
  {"id": "coverage", "command": "npm run coverage", "timeout_s": 600, "baseline": true},
  {"id": "golden", "command": "npm run golden", "timeout_s": 300, "baseline": true},
  {"id": "tests-delete", "command": "node --test test/delete.test.ts test/core/delete-plan.test.ts test/store/deletes.test.ts", "timeout_s": 300},
  {"id": "cli-help", "command": "node bin/flod.ts --help | grep -q 'flod delete preview' && node bin/flod.ts --help | grep -q 'flod delete undo'", "timeout_s": 60},
  {"id": "cli-delete-list", "command": "d=$(mktemp -d); FLOD_DATA_DIR=$d FLOD_CONFIG_DIR=$d node bin/flod.ts delete list | grep -qx 'Nothing to undo.'", "timeout_s": 60},
  {"id": "cli-apply-unknown", "command": "d=$(mktemp -d); out=$(FLOD_DATA_DIR=$d FLOD_CONFIG_DIR=$d node bin/flod.ts delete apply abcdef 2>&1); rc=$?; test $rc -eq 1 && echo \"$out\" | grep -q '^ERROR NOT_FOUND'", "timeout_s": 60},
  {"id": "permissions", "command": "node -e 'const s=require(\"./.claude/settings.json\").permissions; const sk=require(\"fs\").readFileSync(\"plugin/skills/flod/SKILL.md\",\"utf8\").split(\"\\n\").find(l=>l.startsWith(\"allowed-tools:\")); const want=[\"Bash(flod delete preview:*)\",\"Bash(flod delete list)\",\"Bash(flod delete undo:*)\"]; const ok=s.ask.includes(\"Bash(flod delete apply:*)\") && want.every(w=>s.allow.includes(w) && sk.includes(w)) && !s.allow.some(x=>/delete apply|flod delete:\\*|flod delete\\)|flod:\\*/.test(x)) && !/delete apply|flod delete:\\*|flod:\\*/.test(sk); process.exit(ok?0:1)'", "timeout_s": 60},
  {"id": "rule-text", "command": "grep -q 'flod delete undo' CLAUDE.md && grep -q 'Deleting playlists (2026-12-13)' docs/designs/flod.md && grep -q 'flod delete undo' README.md", "timeout_s": 60},
  {"id": "live-delete", "manual": "Ask Claude to delete the flod-m0-… test playlists. Claude runs flod playlists and flod delete preview with their links; check the list, say delete, and approve Claude Code's permission prompt for flod delete apply. The playlists are gone in the TIDAL app and the output ends with 'Undo until …'."},
  {"id": "live-undo", "manual": "Make a throwaway playlist, delete it with flod delete preview and flod delete apply, then ask Claude to undo: flod delete undo <id> creates a new playlist with the same name and tracks in the same order, and flod delete list then prints 'Nothing to undo.'"}
 ]}
```

*Drafted with EGM*
