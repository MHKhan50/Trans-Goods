import type { Place } from "./types.ts";
import { isValidPoint } from "./geo.ts";

/**
 * Normalise a Pakistani mobile number to +923XXXXXXXXX.
 * Accepts 03001234567, 3001234567, 923001234567 and +92 300 1234567.
 */
export function normalizePkMobile(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const digits = input.replace(/[\s\-()]/g, "");
  const m = /^(?:\+?92|0)?(3\d{9})$/.exec(digits);
  return m ? `+92${m[1]}` : null;
}

/** Vehicle registration plate, e.g. "FDA-1234" or "LES 21 456". */
export function normalizePlate(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const plate = input.trim().toUpperCase().replace(/\s+/g, " ");
  return /^[A-Z]{1,4}[- ]?\d{0,2}[- ]?\d{1,4}$/.test(plate) ? plate : null;
}

/** Pakistani CNIC: 13 digits, stored as 12345-1234567-1. */
export function normalizeCnic(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const d = input.replace(/[\s-]/g, "");
  return /^\d{13}$/.test(d) ? `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}` : null;
}

/** Driving licence number: letters, digits, dashes and slashes, 4-25 characters. */
export function normalizeLicence(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.trim().toUpperCase().replace(/\s+/g, "");
  return /^[A-Z0-9/-]{4,25}$/.test(s) ? s : null;
}

export function cleanText(input: unknown, maxLen: number): string {
  if (typeof input !== "string") return "";
  // Drop control characters, collapse whitespace, cap the length.
  return input.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function parsePlace(input: unknown): Place | null {
  if (!isValidPoint(input)) return null;
  const { lat, lng, address } = input as unknown as Record<string, unknown>;
  const text = cleanText(address, 200);
  return { lat: lat as number, lng: lng as number, address: text || `${(lat as number).toFixed(5)}, ${(lng as number).toFixed(5)}` };
}

export const MAX_SCHEDULE_DAYS = 14;

/**
 * A scheduled pickup must be in the future (with a 5-minute grace) and at most
 * 14 days ahead. `null` means "as soon as possible".
 */
export function parseSchedule(input: unknown, now = Date.now()): { ok: true; at: number | null } | { ok: false; error: string } {
  if (input === null || input === undefined || input === "") return { ok: true, at: null };
  const at = typeof input === "number" ? input : Date.parse(String(input));
  if (!Number.isFinite(at)) return { ok: false, error: "scheduledAt is not a valid date" };
  if (at < now - 5 * 60_000) return { ok: false, error: "scheduledAt is in the past" };
  if (at > now + MAX_SCHEDULE_DAYS * 86_400_000) return { ok: false, error: `scheduledAt is more than ${MAX_SCHEDULE_DAYS} days ahead` };
  return { ok: true, at };
}

export function validatePassword(pw: unknown): string | null {
  if (typeof pw !== "string" || pw.length < 8) return "password must be at least 8 characters";
  if (pw.length > 128) return "password is too long";
  return null;
}
