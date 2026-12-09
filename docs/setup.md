# Setting up flod

Each step says who does it. Claude gives the owner one step at a time.

1. **(Owner)** Install Node 26 and gitleaks: `brew install node gitleaks`.
2. **(Owner)** At [developer.tidal.com](https://developer.tidal.com), sign in and create an app (Dashboard → Create app). In the app's settings:
   * Add the redirect URI `http://127.0.0.1:8765/callback`.
   * Turn on the scopes `user.read`, `search.read`, `playlists.read` and `playlists.write`.
   * Copy the **client ID**. (The client secret is optional; if you want to use it, put it into the config file yourself — never paste it into chat.)
3. **(Owner)** Paste the client ID into chat.
4. **(Claude)** Write `~/.config/flod/config.json` (folder mode 0700, file mode 0600):
   ```json
   {"schemaVersion":1,"clientId":"<id>","clientSecret":"","redirectUri":"http://127.0.0.1:8765/callback","scopes":["user.read","search.read","playlists.read","playlists.write"]}
   ```
   Then run `npm install && npm link && git config core.hooksPath .githooks`.
5. **(Claude)** Run `flod login`. It opens the login page and waits up to 9 minutes.
   **(Owner)** Approve access in the browser. If the page doesn't come back to flod, copy the address the browser shows and paste it into chat; Claude runs `flod login finish '<address>'`.
6. **(Claude)** Run `flod doctor`. Every line should say `OK`.

What M0 showed about this setup (2026-12-09): login through the local listener works, a login lasts about 4 hours and then refreshes by itself, and writing playlists needs only `playlists.write`.
