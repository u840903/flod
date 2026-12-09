// flod's error type and the fixed list of error codes. See docs/designs/flod.md, "Calls and errors".

export type ErrorCode =
  | "CONFIG_MISSING"
  | "AUTH_REQUIRED"
  | "AUTH_EXPIRED"
  | "SCOPE_MISSING"
  | "NOT_FOUND"
  | "NOT_OWNER"
  | "RATE_LIMITED"
  | "UPSTREAM_UNAVAILABLE"
  | "API_CONFLICT"
  | "API_SHAPE_CHANGED"
  | "PLAYLIST_CHANGED"
  | "PARTIAL_WRITE"
  | "VERIFY_FAILED"
  | "PREVIEW_STALE"
  | "INVALID_INPUT"
  | "INTERNAL";

const DEFAULT_FIX: Record<ErrorCode, string> = {
  CONFIG_MISSING: "Follow docs/setup.md.",
  AUTH_REQUIRED: "Run flod login and click the link.",
  AUTH_EXPIRED: "Run flod login and click the link.",
  SCOPE_MISSING: "Run flod login again; approve all permissions.",
  NOT_FOUND: "Check the link or ID.",
  NOT_OWNER: "flod only writes playlists you own.",
  RATE_LIMITED: "Wait a minute and run the command again.",
  UPSTREAM_UNAVAILABLE: "TIDAL is not responding; try again later.",
  API_CONFLICT: "Run flod doctor; report the code.",
  API_SHAPE_CHANGED: "TIDAL's API changed. Follow CLAUDE.md 'TIDAL changed'.",
  PLAYLIST_CHANGED: "Nothing was written. Make a new preview.",
  PARTIAL_WRITE: "Run the same apply again.",
  VERIFY_FAILED: "Check the playlist in TIDAL.",
  PREVIEW_STALE: "Run flod save preview again.",
  INVALID_INPUT: "Fix the input and run the command again.",
  INTERNAL: "Run flod doctor and report this.",
};

export interface CallDetails {
  method?: string;
  path?: string;
  status?: number;
  tidalCode?: string;
  requestId?: string;
}

export class FlodError extends Error {
  readonly code: ErrorCode;
  readonly fix: string;
  readonly details: CallDetails | undefined;

  constructor(code: ErrorCode, message: string, fix?: string, details?: CallDetails) {
    super(message);
    this.name = "FlodError";
    this.code = code;
    this.fix = fix ?? DEFAULT_FIX[code];
    this.details = details;
  }

  /** The one-line form printed by the CLI. */
  line(): string {
    const d = this.details;
    const call = d?.method || d?.path
      ? ` [${[d.method, d.path, d.status, d.tidalCode, d.requestId].filter(Boolean).join(" ")}]`
      : "";
    return `ERROR ${this.code}: ${this.message}${call}. ${this.fix}`;
  }
}

export function flodError(code: ErrorCode, message: string, details?: CallDetails, fix?: string): FlodError {
  return new FlodError(code, message, fix, details);
}
