# flod

Builds TIDAL playlists from a prompt such as "2 hours of 70s French electro". You talk to Claude Code; Claude suggests tracks, flod finds the right version of each on TIDAL (original before remaster before compilation; live, remix, cover and karaoke versions never picked by themselves), shows a draft table to revise, and saves it as a new unlisted playlist.

flod uses TIDAL's official API only.

## Requirements

* macOS, Node 26, [gitleaks](https://github.com/gitleaks/gitleaks)
* A TIDAL account and an app at [developer.tidal.com](https://developer.tidal.com)
* Claude Code

First-time setup: [docs/setup.md](docs/setup.md).

## Commands

| Command | Example |
|---|---|
| `flod login` | Opens TIDAL's login page and waits for it to finish. |
| `flod login finish '<address>'` | `flod login finish 'http://127.0.0.1:8765/callback?code=…&state=…'` |
| `flod logout` | Deletes the token. |
| `flod doctor` | Read-only checks: config, token, scopes, user, search, track details, playlists. |
| `flod draft new` | `flod draft new --title "70s French Electro" --interpretation "French electronic and space disco, 1970–1979" --target 120` |
| `flod draft list` | Lists drafts, newest first. |
| `flod draft show <id>` | `flod draft show k3x9qa` |
| `flod draft edit <id> <op>…` | `flod draft edit k3x9qa "drop 7 12" "use 15b" "rule year<=1979"` |
| `flod match <id>` | `echo '[{"artist":"Space","title":"Magic Fly","year":1977}]' \| flod match k3x9qa` |
| `flod playlists` | Your playlists with track count, length and link. |
| `flod load <link>` | `flod load https://tidal.com/browse/playlist/<id>` — copies a playlist into a new draft "<name> (v2)". |
| `flod save preview <id>` | `flod save preview k3x9qa --name "French Electro"` |
| `flod save apply <previewId>` | `flod save apply p7k2qx` — the only command that writes to TIDAL. |

Edit operations: `drop <n>…`, `restore <n>…`, `use <n><a|b|c>`, `move <n> <position>`, `rule year<=YYYY` / `rule year>=YYYY` / `rule clear`, `quality original-first|atmos-first`, `note <text>`.

## Where files live

* `~/.config/flod/` — `config.json` (client ID), `token.json` (mode 0600), pending login. Override with `FLOD_CONFIG_DIR`.
* `~/.flod/` — drafts and previews. Override with `FLOD_DATA_DIR`.
* Nothing personal is kept in this repository.

## Errors

Every failure prints one line, `ERROR <CODE>: <what happened>. <what to do>`, and exits with code 1.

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

## For maintainers

See [CLAUDE.md](CLAUDE.md) and the design, [docs/designs/flod.md](docs/designs/flod.md).

License: MIT.
