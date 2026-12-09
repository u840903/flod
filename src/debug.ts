// Debug output to stderr, only when FLOD_DEBUG=1. Never prints secrets.

const SECRET_KEYS = new Set([
  "authorization",
  "access_token",
  "accesstoken",
  "refresh_token",
  "refreshtoken",
  "code",
  "code_verifier",
  "client_secret",
  "clientsecret",
  "email",
]);

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEYS.has(k.toLowerCase()) ? "[redacted]" : redact(v);
    }
    return out;
  }
  return value;
}

export function debug(event: string, fields: Record<string, unknown> = {}): void {
  if (process.env.FLOD_DEBUG !== "1") return;
  process.stderr.write(JSON.stringify({ at: new Date().toISOString(), event, ...(redact(fields) as object) }) + "\n");
}
