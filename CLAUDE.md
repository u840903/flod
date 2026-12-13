# flod: notes for whoever maintains it

flod builds TIDAL playlists from a prompt. The owner talks to Claude Code; Claude runs the `flod` CLI. The owner does not write or read code. The design is [docs/designs/flod.md](docs/designs/flod.md); what the live API actually does is in [docs/M0-results.md](docs/M0-results.md).

## Architecture

```
.claude-plugin/marketplace.json  the repo is a Claude Code marketplace; its one plugin is plugin/
plugin/skills/flod/SKILL.md    how Claude runs a session (no TIDAL facts)
plugin/bin/flod                launcher on PATH for plugin users: downloads the release program, checks SHA256SUMS
bin/flod.ts → src/cli.ts       argument parsing, prints text (npm link for development; bun compiles it for releases)
src/commands/*.ts              one file per command; uses core, store and the TIDAL port
src/core/*.ts                  pure: ranking, rules, draft edits, totals, save plan, rendering
src/store/*.ts                 drafts, previews and delete copies under ~/.flod/ (FLOD_DATA_DIR)
src/auth/*.ts                  OAuth + PKCE login, token file under ~/.config/flod/ (FLOD_CONFIG_DIR)
src/tidal/client.ts            fetch wrapper: one call at a time, 350 ms apart, 429/5xx/refresh handling
src/tidal/adapter.ts           the ONLY code that knows TIDAL's JSON:API shapes
src/tidal/schema.d.ts          generated from spec/tidal-api-oas.json — never edit by hand
```

`src/core/` never imports `src/tidal/adapter.ts`, `src/store/` or anything that touches the network or disk (only types from `src/tidal/types.ts`).

Node 24 or newer runs the `.ts` files directly (type stripping): no build step, only erasable syntax — no `enum`, `namespace` or constructor parameter properties; imports end in `.ts`.

## Commands

* `npm run check` — typecheck and all tests (offline).
* `npm run coverage` — at least 85% of lines in `src/core/` and `src/store/`.
* `npm run build` — the release programs in `dist/` (Bun, pinned in devDependencies).
* `npm run golden` — version choice on the 50-song golden list; must stay at 40/50 or more (today 48/50).
* `flod doctor` — read-only live checks against the owner's account.

## TIDAL changed

When a command that worked before fails (often `ERROR API_SHAPE_CHANGED`):

1. `npm run spec:update`
2. `git diff --stat spec/`
3. `npm run gen:types && npm run typecheck`
4. Fix `src/tidal/adapter.ts`, and only that file if possible.
5. Record a fresh fixture: `node scripts/record-fixtures.ts --case "<artist>" "<title>"`
6. `npm run check`
7. `flod doctor`

## Rules

* Official TIDAL API only (`openapi.tidal.com/v2`, `login.tidal.com`, `auth.tidal.com`). No unofficial endpoints or libraries.
* Never simulate a reorder by removing and re-adding tracks.
* Never print raw TIDAL responses; print through `src/core/render.ts`.
* Never write to TIDAL without a stored plan: a save preview (`flod save preview` → `flod save apply <previewId>`), a delete preview (`flod delete preview` → `flod delete apply <deleteId>`), or, for `flod delete undo <deleteId>`, the stored copies of that delete. Undo needs no second approval (owner, 2026-12-13).
* Never commit fixtures that didn't go through `src/tidal/clean.ts`. `npm test` includes a privacy check; gitleaks runs before every commit.
* Nothing personal in the repo: config, token, drafts, previews and delete copies live in `~/.config/flod/` and `~/.flod/`.
* `openapi-fetch` is the only runtime dependency unless the owner agrees to another.
* Never print or log the client secret or tokens.
* `SHARED_CLIENT_ID` in `src/config.ts` is the owner's TIDAL app, used by everyone without their own app. It is not a secret (PKCE, no client secret needed). Changing it logs every shared-app user out.
* Releasing: raise `version` in `plugin/.claude-plugin/plugin.json` and `package.json` together, commit, push, then push the tag `v<version>`. `.github/workflows/release.yml` builds the four programs and the release; the plugin launcher downloads `v<its version>`, so a plugin version without a release doesn't run. Check the release exists before telling anyone to update.
* `FLOD_RELEASE_URL` points the launcher at another download folder (for testing it).
