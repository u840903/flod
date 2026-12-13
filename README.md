**flod** [fluːd] *noun* (Swedish): river; flood tide.

<hr />

TIDAL playlist builder for Claude Code that picks each song's original version

[![CI](https://github.com/u840903/flod/actions/workflows/ci.yml/badge.svg)](https://github.com/u840903/flod/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/u840903/flod)](https://github.com/u840903/flod/releases)

You ask Claude Code for a playlist in plain words. Claude suggests the tracks and flod does the TIDAL work: it finds each track, picks the right version, shows a draft to revise, and saves it as a new unlisted playlist.

> **You:** 2 hours of 70s French electro

| # | Claude | TIDAL | Len | Q | Status | Why |
|---|---|---|---|---|---|---|
| 8 | Space – Magic Fly (1977) | Magic Fly · 1977 | 4:20 | hires | matched | original album 1977 |
| 15 | Cerrone – Supernature (1977) | Supernature · 1977 | 9:45 | atmos | matched | original album 1977 |
| 41 | Jean-Michel Jarre – Oxygène (Part V) (1976) | Oxygène, Pt. 5 · 1976 | 10:16 | hires | matched | original album 1976 |
| 41a | ↳ alt | Oxygène, Pt. 5 · 1976 | 10:34 | atmos | | remaster: album 1976 (℗2026) |

```
Total 3:24:46 of 2:00:00 (+1:24:46, outside ±5:00) · 39 active · 1 ambiguous · 8 not found
```

- **Original versions first.** The original album beats remasters, deluxe editions, singles and compilations; live, remix, cover and karaoke versions are never picked by themselves. On a 50-song test list it picks the expected version 48 times ([golden list](test/golden/golden-50.json), [scorer](test/golden/golden.check.ts)).
- **Nothing is written without a preview.** Every save goes through a stored preview you approve, creates a new playlist and leaves existing ones alone ([save tests](test/save.test.ts)).
- **Official TIDAL API only.** flod talks to `openapi.tidal.com/v2` and TIDAL's own login, nothing else ([client](src/tidal/client.ts)).

## Install

In Claude Code:

```
/plugin install flod --marketplace u840903/flod
```

Then ask Claude to "set up flod". It runs `flod setup`, which opens TIDAL's login page in your browser; approve access and you're done. The first command downloads the flod program for your computer (macOS or Linux) from this repo's [releases](https://github.com/u840903/flod/releases) and checks it against their checksums. Nothing else to install; you need a TIDAL account. If TIDAL refuses the login, [docs/setup.md](docs/setup.md) shows how to use your own TIDAL developer app instead.

## Usage

Ask Claude Code for a playlist: "classic Italian songs from the 80s–90s", "90 minutes of 80s Italo disco, nothing after 1989". Claude shows the draft, suggests what to do with doubtful rows, and takes revisions such as "drop 7 12", "use 15b" or "nothing after 1979". Say "save" when you're happy.

### Commands

Claude runs these for you; you can also run them yourself.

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
| `flod save apply <previewId>` | `flod save apply p7k2qx` — creates the playlist on TIDAL. |
| `flod delete preview <link\|id>… \| --all` | Lists the playlists that would be deleted; changes nothing. |
| `flod delete apply <deleteId>` | Deletes them on TIDAL after you approve; keeps a copy for 24 hours. |
| `flod delete undo <deleteId>` | Recreates them as new playlists (new links) within 24 hours. |
| `flod delete list` | Deletes that can still be undone. |

Edit operations: `drop <n>…`, `restore <n>…`, `use <n><a|b|c>`, `move <n> <position>`, `rule year<=YYYY` / `rule year>=YYYY` / `rule clear`, `quality original-first|atmos-first`, `note <text>`.

### Where files live

* `~/.config/flod/`: `config.json` (client ID), `token.json` (mode 0600), pending login. Override with `FLOD_CONFIG_DIR`.
* `~/.flod/`: drafts, previews and delete copies (kept 24 hours). Override with `FLOD_DATA_DIR`.

### Errors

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

## Development

To work on flod itself, you need Node 24 or newer and [gitleaks](https://github.com/gitleaks/gitleaks):

```sh
git clone https://github.com/u840903/flod.git && cd flod
npm install && npm link
git config core.hooksPath .githooks   # gitleaks before every commit
```

[CI](.github/workflows/ci.yml) runs the same checks on every push:

```sh
npm run check      # typecheck and all tests, offline
npm run coverage   # at least 85% of lines in src/core and src/store
npm run golden     # version choice on the 50-song list; must stay at 40 or more
flod doctor        # read-only checks against your TIDAL account
```

`npm run build` makes the programs in `dist/`. To release, raise `version` in `plugin/.claude-plugin/plugin.json` and `package.json`, commit, and push a tag `v<version>`: the [release workflow](.github/workflows/release.yml) builds and publishes them.

When TIDAL changes its API, follow "TIDAL changed" in [CLAUDE.md](CLAUDE.md). The design is in [docs/designs/flod.md](docs/designs/flod.md). Report problems in [GitHub issues](https://github.com/u840903/flod/issues).

## Credits

* [TIDAL API reference](https://tidal-music.github.io/tidal-api-reference/): the OpenAPI spec, copied to `spec/tidal-api-oas.json`.
* [openapi-fetch](https://github.com/openapi-ts/openapi-typescript): the HTTP client.

## License

MIT. See [LICENSE](LICENSE).
