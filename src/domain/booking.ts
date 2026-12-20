import type { BookingStatus, Role } from "./types.ts";

/**
 * Booking life cycle. Each status lists the statuses it may move to and who may
 * make that move. Anything not listed is rejected, so a booking can never jump
 * from "requested" to "delivered" or go back to an earlier step.
 */
const TRANSITIONS: Record<BookingStatus, Partial<Record<BookingStatus, Role[]>>> = {
  requested: { accepted: ["driver"], cancelled: ["customer", "operator"] },
  accepted: { arrived: ["driver"], cancelled: ["customer", "driver", "operator"] },
  arrived: { loading: ["driver"], cancelled: ["customer", "driver", "operator"] },
  // Once goods are loaded only the operator can stop a trip (breakdown, dispute, emergency).
  loading: { in_transit: ["driver"], cancelled: ["operator"] },
  in_transit: { delivered: ["driver"], cancelled: ["operator"] },
  delivered: {},
  cancelled: {},
};

export const ACTIVE_STATUSES: BookingStatus[] = ["requested", "accepted", "arrived", "loading", "in_transit"];
export const DRIVER_STEPS: BookingStatus[] = ["accepted", "arrived", "loading", "in_transit", "delivered"];

export function canTransition(from: BookingStatus, to: BookingStatus, by: Role): boolean {
  return TRANSITIONS[from]?.[to]?.includes(by) ?? false;
}

export function nextDriverStep(status: BookingStatus): BookingStatus | null {
  const i = DRIVER_STEPS.indexOf(status);
  if (i < 0 || i === DRIVER_STEPS.length - 1) return null;
  return DRIVER_STEPS[i + 1];
}

export function isActive(status: BookingStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

export function isBookingStatus(v: unknown): v is BookingStatus {
  return typeof v === "string" && v in TRANSITIONS;
}
