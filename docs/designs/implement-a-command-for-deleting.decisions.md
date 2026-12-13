# Decisions made by verk

Choices made without the user while designing and building
[implement-a-command-for-deleting.md](implement-a-command-for-deleting.md). Review the `judgment` entries first.

## D1: Where do delete previews and undo copies live?
*   **Phase / gate:** egm-draft step 3, Author Decides Architecture (storage)
*   **Options:** inside `~/.flod/previews/` with a `kind` field; a separate folder `~/.flod/deletes/`; as ordinary drafts
*   **Chosen:** a separate folder `~/.flod/deletes/` (`FLOD_DATA_DIR/deletes`), with its own store class
*   **Source:** brief: "A separate store under `~/.flod/deletes/` with `schemaVersion: 1` and a `kind` field. The current previews folder is not touched. (B4)"
*   **Why:** `previewsForDraft` reads every file in the previews folder as a save preview, so a delete file there would break `flod save preview`; a separate folder also makes a save ID unusable with `flod delete apply` and the reverse.

## D2: How does undo write to TIDAL without copying saveApply?
*   **Phase / gate:** egm-draft step 3, Author Decides Architecture (undo write path)
*   **Options:** undo through drafts and `flod save`; a new undo writer copied from `saveApply`; factor the add-in-batches-and-verify part of `saveApply` into a shared function used by both
*   **Chosen:** factor it into `fillPlaylist` in `src/commands/fill.ts`, used by `saveApply` and `deleteUndo`
*   **Source:** brief: "Undo reuses the create, add-in-batches, journal, resume and verify code of `saveApply` (factored out, not copied); it does not go through drafts."
*   **Why:** The owner wants undo in one step, so it can't go through save's preview; sharing the code keeps one tested write path.

## D3: Should undo keep repeated tracks?
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** keep `onDuplicates: "SKIP"` and drop repeats (report them); send `onDuplicates: "ADD"` for undo so repeats come back
*   **Chosen:** `addTracks` gets an optional `onDuplicates` argument; save keeps `SKIP`, undo sends `ADD`
*   **Source:** judgment
*   **Why:** The spec says ADD "adds every requested occurrence", and `remaining()` checks a prefix, which works with repeats, so undo can restore the exact track order at no extra cost.

## D4: What visibility does a restored playlist get?
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** always UNLISTED, as save does; the original visibility where the create call allows it
*   **Chosen:** the original if it was PUBLIC or UNLISTED; PRIVATE (which the create call doesn't accept) comes back UNLISTED, and undo says so
*   **Source:** judgment
*   **Why:** The create payload's `accessType` enum is `PUBLIC | UNLISTED` (spec `PlaylistsCreateOperation_Payload_Data_Attributes`); keeping the original is closer to "undo".

## D5: Should undo set the original creation date?
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** send `createdAt` from the snapshot (the create payload has the field); leave it out
*   **Chosen:** leave it out
*   **Source:** judgment
*   **Why:** It has never been tested live; if TIDAL refuses it, every undo fails, and this run can't test against TIDAL.

## D6: When is the snapshot taken, and from what?
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** at preview time; at apply time, right before each delete
*   **Chosen:** at apply time: apply lists the owner's playlists once (for the latest name, description and visibility), then reads each playlist's tracks just before deleting it
*   **Source:** brief: "the snapshot is taken at apply time so undo restores its latest contents."
*   **Why:** The owner decided a playlist changed after the preview is still deleted; the copy must hold what was actually deleted.

## D7: What happens to a playlist that is already gone at apply time?
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** fail the whole apply; skip it and say so
*   **Chosen:** skip it, mark it `gone` in the record, and list it in the output; a 404 on the DELETE call is treated the same way
*   **Source:** judgment
*   **Why:** Gone is the result the owner wanted, and it makes a rerun after a partial failure safe.

## D8: How is a 403 on DELETE /playlists/{id} reported?
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** leave it as SCOPE_MISSING ("log in again"); map it to NOT_OWNER
*   **Chosen:** NOT_OWNER, by extending `codeForStatus` to the path `/playlists/{id}`
*   **Source:** brief: "A 403 on `DELETE /playlists/{id}` maps to NOT_OWNER."
*   **Why:** flod already refuses playlists the owner doesn't make before calling, so a 403 there most likely means ownership, and "log in again" would be wrong advice.

## D9: New error codes?
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** add codes such as UNDO_EXPIRED; reuse the existing codes with specific fix texts
*   **Chosen:** reuse the existing codes (NOT_FOUND, NOT_OWNER, PARTIAL_WRITE, INVALID_INPUT) with fix texts that name the delete command
*   **Source:** judgment
*   **Why:** The error table is copied in four places; the existing codes already describe each case, and the message and fix carry the detail.

## D10: How long are undo copies and unapplied previews kept, and who removes them?
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** a timer; removal at the start of every `flod delete` command
*   **Chosen:** at the start of every `flod delete …` command, flod removes records whose `expiresAt` (24 hours after apply started) has passed and previews older than 24 hours that were never applied; a successful undo removes its record at once
*   **Source:** brief: "a file under `~/.flod/deletes/` that flod deletes automatically 24 hours after the delete (checked at the start of every `flod delete` command), and also deletes right after a successful undo."
*   **Why:** A CLI has no timer; this is the closest to the owner's "just for the session".

## D11: How are delete IDs printed, so Claude can't mix them up with save previews?
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** reuse "Preview ID:"; a distinct label
*   **Chosen:** the preview ends with `Delete ID: <id> — say "delete" to apply.`; the same ID is used for apply, undo and list
*   **Source:** judgment
*   **Why:** One ID per delete is easier for the owner and for Claude after a context reset; a distinct label keeps it apart from save's "Preview ID".

## D12: Permission entries for the new commands
*   **Phase / gate:** egm-draft step 3, Technical Plan
*   **Options:** all under "ask"; apply under "ask", preview, list and undo allowed
*   **Chosen:** `flod delete apply:*` under "ask" in `.claude/settings.json` and absent from SKILL.md `allowed-tools`; `flod delete preview:*`, `flod delete list` and `flod delete undo:*` allowed in both
*   **Source:** brief: "`flod delete apply <id>` (under \"ask\"), `flod delete undo <id>` (not under \"ask\")"
*   **Why:** The owner approves deletes through the preview and Claude Code's prompt, and wants undo to run without asking.

## D13: Verification for this run
*   **Phase / gate:** egm-draft step 5, Verification Plan
*   **Options:** include a live TIDAL check; fake TIDAL only, with the first real delete as a manual check
*   **Chosen:** fake TIDAL only; the first real delete and undo are manual checks
*   **Source:** brief: "The run is unattended and must not write to the owner's TIDAL account, so it tests against the fake TIDAL only."
*   **Why:** A live delete can't be undone exactly and needs the owner's account.

## D14: A playlist whose copy was saved turns out missing on a rerun: gone or deleted?
*   **Phase / gate:** egm-resolve step 4, review finding C1 (Blocker)
*   **Options:** mark it `gone` (as drafted); mark it `deleted` so undo restores it
*   **Chosen:** `deleted`; `gone` only when the read finds no playlist before any copy was saved; the apply-time listing no longer decides `gone`
*   **Source:** judgment
*   **Why:** A crash between TIDAL's delete and flod's save would otherwise lose the copy, which is the case the copy exists for.

## D15: Restore videos on undo?
*   **Phase / gate:** egm-resolve step 4, review finding (Stage 5 inventive catalyst #1)
*   **Options:** copy items as tracks and videos and restore both; tracks only, and name the loss
*   **Chosen:** tracks only; the undo output and the Overview name videos among the losses
*   **Source:** judgment
*   **Why:** It would widen the port and change the save write path, and adding videos has never been tested against TIDAL; flod only makes track playlists.

## D16: Handle tracks TIDAL refuses during undo?
*   **Phase / gate:** egm-resolve step 4, review finding (Stage 7 design #2)
*   **Options:** verify against planned-minus-skipped and protect half-done undos from purge; keep save's behaviour and record the risk
*   **Chosen:** keep save's behaviour; listed under Risks
*   **Source:** judgment
*   **Why:** `flod save apply` already behaves this way, and changing `fillPlaylist`'s check would change save too; the case is rare.

## D17: Purge on every flod command, or only on delete commands?
*   **Phase / gate:** egm-resolve step 4, review findings C3
*   **Options:** run purge in dispatch before every command; keep it on `flod delete …` and state that in Goals
*   **Chosen:** keep it on `flod delete …`; Goals, Privacy and Risks say so
*   **Source:** judgment
*   **Why:** Copies outlive 24 hours either way if flod isn't run; coupling every command to the delete store costs more than it gives for files with mode 0600 on the user's own machine.

## D18: When does the undo window end?
*   **Phase / gate:** egm-resolve step 4, review finding C2
*   **Options:** 24 h after apply first ran; 24 h after the latest delete
*   **Chosen:** 24 h after the latest delete (`expiresAt` is moved each time apply marks an item `deleted`)
*   **Source:** judgment
*   **Why:** A late rerun of a partial apply would otherwise leave newly deleted playlists with almost no undo time.

## D19: Silent 100-page limit when copying a playlist
*   **Phase / gate:** egm-resolve step 4, review finding C5
*   **Options:** keep the silent limit; compare with numberOfItems; throw when pages remain
*   **Chosen:** `getPlaylistEntries` throws INTERNAL when a cursor remains after 100 pages
*   **Source:** judgment
*   **Why:** A short copy before an irreversible delete must not happen silently; `numberOfItems` includes videos and would give false alarms.

## D20: Locking against concurrent runs
*   **Phase / gate:** egm-resolve step 4, review finding (Stage 7 design #6)
*   **Options:** a lock file per delete ID; not supported, listed as a risk
*   **Chosen:** not supported, listed as a risk
*   **Source:** judgment
*   **Why:** flod is single-user and Claude runs one command at a time.

## D21: How undo errors are worded and where `playlistLink` lives
*   **Phase / gate:** egm-resolve step 4, review findings (Stage 9 nits)
*   **Options:** keep "Run the same apply again" for undo; make the retry sentence a parameter
*   **Chosen:** `fillPlaylist` takes the whole retry sentence; `playlistLink` moves to `src/core/render.ts`
*   **Source:** judgment
*   **Why:** Undo must not tell the user to "run the same apply".

## D22: Undo with several deletes after a context reset
*   **Phase / gate:** egm-resolve step 4, review finding C7
*   **Options:** put undo under "ask"; keep it allowed and have the skill ask when several deletes exist
*   **Chosen:** keep it allowed (D12); SKILL.md: run undo only on an explicit undo request, and ask which delete when `flod delete list` shows more than one
*   **Source:** brief: "Undo needs no approval step."
*   **Why:** Keeps the owner's one-step undo while limiting the chance of undoing the wrong delete.

## D23: Fake TIDAL playlist IDs
*   **Phase / gate:** egm-resolve step 4, review finding C13
*   **Options:** UUID-shaped IDs for all fake playlists; keep `pl-N` for created ones with a counter, UUID-shaped for seeded ones
*   **Chosen:** keep `pl-N` from a counter that never goes down; seeded playlists use UUID-shaped IDs
*   **Source:** repo: pattern in test/save.test.ts and test/cli.test.ts (assert `pl-1`)
*   **Why:** Existing tests assert `pl-1`; seeded IDs must pass `playlistId()`.

## D24: Output wording when nothing was deleted or restored, and for one playlist
*   **Phase / gate:** implement round 1, texts of renderDeletePreview, renderDeleteResult and renderUndoResult
*   **Options:** print the templates as they are ("Deleted 0 playlists: ", "Restored 0 playlists as new playlists:", "recreate them" for one); special texts for these cases
*   **Chosen:** "Deleted 0 playlists." with no undo line when every item was already gone; "Nothing was deleted, so nothing was restored." when undo restores nothing; a one-playlist preview says "recreate it as a new playlist"; "(1 track)" in the singular
*   **Source:** judgment
*   **Why:** An undo line for a delete that removed nothing would invite a pointless undo; the templates only cover the plural case.

## D25: Which records `flod delete list` shows, and undo's own expiry check
*   **Phase / gate:** implement round 1, deleteList and deleteUndo
*   **Options:** list every unexpired record; list only unexpired records with at least one `deleted` item
*   **Chosen:** only unexpired records with at least one `deleted` item; undo also refuses an expired record itself (NOT_FOUND) in case purge couldn't remove it
*   **Source:** judgment
*   **Why:** A record whose apply failed before any delete has nothing to undo, and listing it would make Claude ask "which one" for no reason.

## D26: Progress lines of apply and undo
*   **Phase / gate:** implement round 1, deps.progress text
*   **Options:** `Deleted <i>/<n>` by position in the preview; by number deleted so far
*   **Chosen:** `Deleted <deleted so far>/<n>: <name>`; also `Already gone: <name>` during apply and `Restored: <name>` during undo
*   **Source:** judgment
*   **Why:** Counting deletes keeps the numbers right on a rerun that skips playlists done earlier.

## D27: Where the "Deleting" section goes in the plugin skill
*   **Phase / gate:** implement round 1, plugin/skills/flod/SKILL.md layout
*   **Options:** an unnumbered section; "9. Deleting" with Errors and "After a context reset" renumbered to 10 and 11
*   **Chosen:** "9. Deleting", later sections renumbered
*   **Source:** repo: the skill's sections are numbered in order
*   **Why:** Keeps the skill's numbered sequence; nothing outside `.verk/` refers to the old numbers.
