# Setting up flod

## Usual setup

1. In Claude Code: `/plugin install flod --marketplace u840903/flod`
2. Ask Claude to "set up flod". Claude runs `flod setup`, which opens TIDAL's login page. Approve access.
   If the browser doesn't come back to flod, copy the address it shows and paste it into chat; Claude runs `flod login finish '<address>'`.
3. Claude runs `flod doctor`. Every line should say `OK`.

The first flod command downloads the flod program for your computer (macOS or Linux, about 90 MB) from GitHub once. flod logs in through a shared TIDAL app, so you don't need a developer account. flod never needs a client secret.

## Your own TIDAL app

Use this if TIDAL refuses the login through the shared app, or if you'd rather not share it. `flod setup --own-app` prints the same steps:

1. Sign in at [developer.tidal.com](https://developer.tidal.com) and create an app (Dashboard → Create app).
2. Add the redirect URI `http://127.0.0.1:8765/callback`.
3. Turn on the scopes `user.read`, `search.read`, `playlists.read` and `playlists.write`.
4. Copy the **client ID** (not the secret) and paste it into chat. Claude runs `flod setup --client-id <id>`, which saves it in `~/.config/flod/config.json` and logs you in.

`flod setup --shared` goes back to the shared app.

## Working on flod itself

See "Development" in the [README](../README.md).
