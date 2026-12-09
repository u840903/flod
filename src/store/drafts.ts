// Draft files: ~/.flod/drafts/<id>.json. See docs/designs/flod.md, file 46.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { flodError } from "../errors.ts";
import { newDraft } from "../core/draft.ts";
import type { Draft } from "../core/types.ts";
import { readJson, writeJsonAtomic } from "./files.ts";
import { newId } from "./ids.ts";

export class DraftStore {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  private file(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  private ids(): string[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir).filter((f) => /^[a-z0-9]{6}\.json$/.test(f)).map((f) => f.slice(0, 6));
  }

  createDraft(opts: Omit<Parameters<typeof newDraft>[0], "id">): Draft {
    let id = newId();
    while (existsSync(this.file(id))) id = newId();
    const d = newDraft({ ...opts, id });
    this.saveDraft(d);
    return d;
  }

  /** By full ID or a unique prefix. */
  loadDraft(idOrPrefix: string): Draft {
    const key = idOrPrefix.trim().toLowerCase();
    if (!/^[a-z0-9]{1,6}$/.test(key)) throw flodError("INVALID_INPUT", `"${idOrPrefix}" is not a draft ID`, undefined, "Run flod draft list to see draft IDs.");
    const hits = this.ids().filter((i) => i.startsWith(key));
    if (hits.length === 0) throw flodError("NOT_FOUND", `no draft "${idOrPrefix}"`, undefined, "Run flod draft list to see draft IDs.");
    if (hits.length > 1) throw flodError("INVALID_INPUT", `"${idOrPrefix}" matches several drafts: ${hits.join(", ")}`, undefined, "Give more of the ID.");
    return readJson<Draft>(this.file(hits[0]!), 1)!;
  }

  saveDraft(d: Draft): void {
    writeJsonAtomic(this.file(d.id), d);
  }

  /** Newest first. */
  listDrafts(): Draft[] {
    return this.ids()
      .map((i) => readJson<Draft>(this.file(i), 1)!)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}
