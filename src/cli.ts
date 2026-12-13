// Command dispatch. See docs/designs/flod.md, "Commands" and file 13.

import { execFile } from "node:child_process";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { paths } from "./config.ts";
import { RealAuth } from "./auth/session.ts";
import { FlodError, flodError } from "./errors.ts";
import { DeleteStore } from "./store/deletes.ts";
import { DraftStore } from "./store/drafts.ts";
import { PreviewStore } from "./store/previews.ts";
import { TidalAdapter } from "./tidal/adapter.ts";
import { makeClient } from "./tidal/client.ts";
import type { Deps } from "./commands/deps.ts";
import { deleteApply, deleteList, deletePreview, deleteUndo } from "./commands/delete.ts";
import { doctor } from "./commands/doctor.ts";
import { draftEdit, draftList, draftNew, draftShow } from "./commands/draft.ts";
import { login, loginFinish, logout } from "./commands/login.ts";
import { setup } from "./commands/setup.ts";
import { match } from "./commands/match.ts";
import { load, playlists } from "./commands/playlists.ts";
import { saveApply, savePreview } from "./commands/save.ts";

export const USAGE = `flod: build TIDAL playlists from a prompt.

  flod setup                         log in with the shared flod app (first run)
  flod setup --own-app               how to use your own TIDAL developer app
  flod setup --client-id <id>        switch to your own app and log in
  flod setup --shared                switch back to the shared app and log in
  flod login                         log in through the browser
  flod login finish '<address>'      finish a login from the browser's address
  flod logout                        delete the token
  flod doctor                        read-only checks against TIDAL
  flod draft new --title <t> --interpretation <text> [--target <minutes>] [--quality original-first|atmos-first]
  flod draft list
  flod draft show <id>
  flod draft edit <id> "<op>" ["<op>" …]
        ops: drop <n>…, restore <n>…, use <n><a|b|c>, move <n> <position>,
             rule year<=YYYY | year>=YYYY | clear, quality original-first|atmos-first, note <text>
  flod match <id>                    candidates as a JSON array on stdin
  flod playlists                     your playlists
  flod load <link|id>                copy a playlist into a new draft
  flod save preview <id> [--name <n>]
  flod save apply <previewId>        writes to TIDAL
  flod delete preview <link|id>… | --all
  flod delete apply <deleteId>       deletes the previewed playlists on TIDAL
  flod delete undo <deleteId>        recreates them (within 24 hours)
  flod delete list                   deletes that can still be undone`;

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (process.stdin.isTTY) return resolve("");
    let s = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (s += c));
    process.stdin.on("end", () => resolve(s));
    process.stdin.on("error", reject);
  });
}

export function realDeps(): Deps {
  const p = paths();
  const auth = new RealAuth(p);
  const client = makeClient({ tokens: { getAccessToken: (force?: boolean) => auth.getAccessToken(force) } });
  const country = () => {
    const c = auth.token()?.country;
    if (!c) throw flodError("AUTH_REQUIRED", "the token has no country; log in again");
    return c;
  };
  return {
    port: new TidalAdapter(client, country),
    auth,
    drafts: new DraftStore(p.draftsDir),
    previews: new PreviewStore(p.previewsDir),
    deletes: new DeleteStore(p.deletesDir),
    clock: () => new Date(),
    stdin: readStdin,
    openUrl: (u) => { execFile(process.platform === "darwin" ? "open" : "xdg-open", [u], () => {}); },
    progress: (l) => process.stderr.write(`${l}\n`),
  };
}

function opts<T extends ParseArgsOptionsConfig>(args: string[], options: T) {
  try {
    return parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (e) {
    throw flodError("INVALID_INPUT", (e as Error).message, undefined, "Run flod --help.");
  }
}

async function dispatch(argv: string[], deps: Deps): Promise<{ code: number; stdout: string }> {
  const [cmd, sub, ...rest] = argv;
  const ok = (stdout: string) => ({ code: 0, stdout });
  switch (cmd) {
    case undefined:
    case "--help":
    case "-h":
    case "help":
      return ok(USAGE);
    case "setup": {
      const { values } = opts(argv.slice(1), { "client-id": { type: "string" }, "own-app": { type: "boolean" }, shared: { type: "boolean" } });
      return ok(await setup(deps, values));
    }
    case "login":
      if (sub === "finish") return ok(await loginFinish(deps, rest[0]));
      if (sub !== undefined) break;
      return ok(await login(deps));
    case "logout":
      return ok(logout(deps));
    case "doctor":
      return doctor(deps);
    case "draft": {
      if (sub === "new") {
        const { values } = opts(rest, { title: { type: "string" }, interpretation: { type: "string" }, target: { type: "string" }, quality: { type: "string" } });
        return ok(draftNew(deps, values));
      }
      if (sub === "list") return ok(draftList(deps));
      if (sub === "show") return ok(draftShow(deps, rest[0]));
      if (sub === "edit") return ok(draftEdit(deps, rest[0], rest.slice(1)));
      break;
    }
    case "match":
      return ok(await match(deps, sub));
    case "playlists":
      return ok(await playlists(deps));
    case "load":
      return ok(await load(deps, sub));
    case "save": {
      if (sub === "preview") {
        const { values, positionals } = opts(rest, { name: { type: "string" } });
        return ok(savePreview(deps, positionals[0], values.name));
      }
      if (sub === "apply") return ok(await saveApply(deps, rest[0]));
      break;
    }
    case "delete": {
      if (sub === "preview") {
        const { values, positionals } = opts(rest, { all: { type: "boolean" } });
        return ok(await deletePreview(deps, positionals, values.all ?? false));
      }
      if (sub === "apply") return ok(await deleteApply(deps, rest[0]));
      if (sub === "undo") return ok(await deleteUndo(deps, rest[0]));
      if (sub === "list" && rest.length === 0) return ok(deleteList(deps));
      break;
    }
  }
  throw flodError("INVALID_INPUT", `unknown command "${argv.join(" ")}"`, undefined, "Run flod --help.");
}

export async function main(argv: string[], deps: Deps): Promise<Result> {
  try {
    const r = await dispatch(argv, deps);
    return { code: r.code, stdout: r.stdout, stderr: "" };
  } catch (e) {
    const err = e instanceof FlodError ? e : flodError("INTERNAL", e instanceof Error ? e.message : String(e));
    return { code: 1, stdout: "", stderr: err.line() };
  }
}
