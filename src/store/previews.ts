// Previews and journals: ~/.flod/previews/<id>.json and <id>.journal.json. See docs/designs/flod.md, file 47.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { flodError } from "../errors.ts";
import type { Journal, Preview } from "../core/types.ts";
import { readJson, writeJsonAtomic } from "./files.ts";
import { newId } from "./ids.ts";

export class PreviewStore {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  private file(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  private journalFile(id: string): string {
    return join(this.dir, `${id}.journal.json`);
  }

  savePreview(p: Omit<Preview, "id">): Preview {
    let id = newId();
    while (existsSync(this.file(id))) id = newId();
    const full = { ...p, id } as Preview;
    writeJsonAtomic(this.file(id), full);
    return full;
  }

  loadPreview(id: string): Preview {
    const key = id.trim().toLowerCase();
    const p = /^[a-z0-9]{6}$/.test(key) ? readJson<Preview>(this.file(key), 1) : undefined;
    if (!p) throw flodError("NOT_FOUND", `no preview "${id}"`, undefined, "Run flod save preview <draft> first.");
    return p;
  }

  loadJournal(previewId: string): Journal {
    return readJson<Journal>(this.journalFile(previewId), 1) ?? { schemaVersion: 1, previewId, steps: [] };
  }

  saveJournal(j: Journal): void {
    writeJsonAtomic(this.journalFile(j.previewId), j);
  }

  /** Previews of a draft, oldest first, each with its journal. */
  previewsForDraft(draftId: string): { preview: Preview; journal: Journal }[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .filter((f) => /^[a-z0-9]{6}\.json$/.test(f))
      .map((f) => readJson<Preview>(join(this.dir, f), 1)!)
      .filter((p) => p.draftId === draftId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((preview) => ({ preview, journal: this.loadJournal(preview.id) }));
  }
}
