// Delete previews and records: ~/.flod/deletes/<id>.preview.json and <id>.record.json.
// See docs/designs/implement-a-command-for-deleting.md, "Files on disk", "Purge" and file 6.

import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { flodError } from "../errors.ts";
import type { DeletePreview, DeleteRecord } from "../core/types.ts";
import { readJson, writeJsonAtomic } from "./files.ts";
import { newId } from "./ids.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export class DeleteStore {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  /** The normalized ID, or undefined when it isn't a valid one (so no path outside dir is ever built). */
  private key(id: string): string | undefined {
    const k = id.trim().toLowerCase();
    return /^[a-z0-9]{6}$/.test(k) ? k : undefined;
  }

  private previewFile(key: string): string {
    return join(this.dir, `${key}.preview.json`);
  }

  private recordFile(key: string): string {
    return join(this.dir, `${key}.record.json`);
  }

  savePreview(p: Omit<DeletePreview, "id">): DeletePreview {
    let id = newId();
    while (existsSync(this.previewFile(id)) || existsSync(this.recordFile(id))) id = newId();
    const full: DeletePreview = { ...p, id };
    writeJsonAtomic(this.previewFile(id), full);
    return full;
  }

  loadPreview(id: string): DeletePreview {
    const k = this.key(id);
    const p = k ? readJson<DeletePreview>(this.previewFile(k), 1) : undefined;
    if (!p) throw flodError("NOT_FOUND", `no delete preview "${id}"`, undefined, "Run flod delete preview first.");
    return p;
  }

  loadRecord(id: string): DeleteRecord | undefined {
    const k = this.key(id);
    return k ? readJson<DeleteRecord>(this.recordFile(k), 1) : undefined;
  }

  saveRecord(r: DeleteRecord): void {
    const k = this.key(r.id);
    if (!k) throw flodError("INTERNAL", `bad delete ID "${r.id}"`);
    writeJsonAtomic(this.recordFile(k), r);
  }

  /** Removes the record and the preview, if present. */
  removeRecord(id: string): void {
    const k = this.key(id);
    if (!k) return;
    rmSync(this.recordFile(k), { force: true });
    rmSync(this.previewFile(k), { force: true });
  }

  /** Records, newest first by startedAt. Skips files that can't be read. */
  listRecords(): DeleteRecord[] {
    return this.files(".record.json")
      .flatMap((f) => {
        const r = this.tryRead<DeleteRecord>(f);
        return r ? [r] : [];
      })
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /**
   * Removes records whose expiresAt has passed (with their previews), and previews more than
   * 24 hours old that have no record. Skips unreadable files; never throws.
   */
  purge(now: Date): void {
    try {
      for (const f of this.files(".record.json")) {
        const r = this.tryRead<DeleteRecord>(f);
        if (r && now.getTime() > Date.parse(r.expiresAt)) this.removeRecord(f.slice(0, 6));
      }
      for (const f of this.files(".preview.json")) {
        const k = f.slice(0, 6);
        if (existsSync(this.recordFile(k))) continue;
        const p = this.tryRead<DeletePreview>(f);
        if (p && now.getTime() - Date.parse(p.createdAt) > DAY_MS) rmSync(this.previewFile(k), { force: true });
      }
    } catch {
      // Purge must never make a command fail.
    }
  }

  private files(suffix: string): string[] {
    if (!existsSync(this.dir)) return [];
    const re = new RegExp(`^[a-z0-9]{6}${suffix.replace(/\./g, "\\.")}$`);
    return readdirSync(this.dir).filter((f) => re.test(f));
  }

  private tryRead<T extends { schemaVersion: number }>(file: string): T | undefined {
    try {
      return readJson<T>(join(this.dir, file), 1);
    } catch {
      return undefined;
    }
  }
}
