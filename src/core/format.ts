/** 243 → "4:03"; 7120 → "1:58:40" (h:mm:ss) or "118:40" (m:ss). */
export function formatDuration(seconds: number, style: "m:ss" | "h:mm:ss"): string {
  const s = Math.round(Math.abs(seconds));
  const ss = String(s % 60).padStart(2, "0");
  if (style === "m:ss") return `${Math.floor(s / 60)}:${ss}`;
  const mm = String(Math.floor(s / 60) % 60).padStart(2, "0");
  return `${Math.floor(s / 3600)}:${mm}:${ss}`;
}

/** A signed difference: "−1:20", "+12:05", "+1:02:00". */
export function formatDelta(seconds: number): string {
  const sign = seconds < 0 ? "−" : "+";
  return sign + formatDuration(seconds, Math.abs(seconds) >= 3600 ? "h:mm:ss" : "m:ss");
}
