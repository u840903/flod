import { randomBytes } from "node:crypto";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** 6 lowercase letters and digits. */
export function newId(): string {
  return [...randomBytes(6)].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}
