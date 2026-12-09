import type { Auth } from "../auth/session.ts";
import type { DraftStore } from "../store/drafts.ts";
import type { PreviewStore } from "../store/previews.ts";
import type { TidalPort } from "../tidal/port.ts";

/** Everything a command touches. Tests pass a fake port, a fake auth and temporary stores. */
export interface Deps {
  port: TidalPort;
  auth: Auth;
  drafts: DraftStore;
  previews: PreviewStore;
  clock: () => Date;
  stdin: () => Promise<string>;
  openUrl: (url: string) => void;
  /** Progress lines for long commands; goes to stderr. */
  progress: (line: string) => void;
}

export interface Out {
  stdout: string;
}
