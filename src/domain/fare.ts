import type { FareQuote, Point, VehicleSpec, VehicleType } from "./types.ts";
import { etaMinutes, roadDistanceKm } from "./geo.ts";

/**
 * Vehicle catalogue with fixed tariffs in Pakistani rupees.
 * The 2019 version promised "fixed rate for customers"; v2 keeps that promise by
 * quoting one price before booking and locking it on the booking record.
 * Tariffs are configuration, not market data: edit them here for a new city.
 */
export const VEHICLES: Record<VehicleType, VehicleSpec> = {
  loader: { type: "loader", name: "Loader rickshaw", nameUr: "لوڈر رکشہ", capacityKg: 800, baseFare: 500, perKm: 60, minimumFare: 800 },
  pickup: { type: "pickup", name: "Suzuki pickup", nameUr: "سوزوکی پک اپ", capacityKg: 1000, baseFare: 800, perKm: 80, minimumFare: 1200 },
  mazda: { type: "mazda", name: "Mazda (Shehzore)", nameUr: "مزدا (شہزور)", capacityKg: 3000, baseFare: 1500, perKm: 120, minimumFare: 2500 },
  truck: { type: "truck", name: "Truck", nameUr: "ٹرک", capacityKg: 8000, baseFare: 3000, perKm: 180, minimumFare: 5000 },
};

export const VEHICLE_TYPES = Object.keys(VEHICLES) as VehicleType[];

/** Price of one loading helper (mazdoor) for the whole trip. */
export const HELPER_FEE = 500;
export const MAX_HELPERS = 4;
/** 10% extra for trips that start between 22:00 and 06:00 local time. */
export const NIGHT_SURCHARGE_RATE = 0.1;
/** Pakistan Standard Time is UTC+5 all year (no daylight saving). */
export const PKT_OFFSET_MIN = 5 * 60;

export function isVehicleType(v: unknown): v is VehicleType {
  return typeof v === "string" && v in VEHICLES;
}

export function isNightTime(when: Date, offsetMin = PKT_OFFSET_MIN): boolean {
  const local = new Date(when.getTime() + offsetMin * 60_000);
  const hour = local.getUTCHours();
  return hour >= 22 || hour < 6;
}

/** Round up to the next 10 rupees so the customer never sees odd amounts. */
export function roundUpTo10(x: number): number {
  return Math.ceil(x / 10) * 10;
}

export function quoteFare(
  vehicle: VehicleType,
  pickup: Point,
  dropoff: Point,
  helpers = 0,
  when: Date = new Date(),
  road?: { distanceKm: number; durationMin: number } | null,
): FareQuote {
  const spec = VEHICLES[vehicle];
  if (!spec) throw new Error(`unknown vehicle type: ${vehicle}`);
  if (!Number.isInteger(helpers) || helpers < 0 || helpers > MAX_HELPERS) {
    throw new Error(`helpers must be an integer from 0 to ${MAX_HELPERS}`);
  }
  const distanceKm = road ? road.distanceKm : roadDistanceKm(pickup, dropoff);
  const distanceFare = Math.round(distanceKm * spec.perKm);
  const helperFare = helpers * HELPER_FEE;
  const subtotal = Math.max(spec.minimumFare, spec.baseFare + distanceFare) + helperFare;
  const nightSurcharge = isNightTime(when) ? Math.round(subtotal * NIGHT_SURCHARGE_RATE) : 0;
  return {
    vehicle,
    distanceKm,
    distanceSource: road ? "road" : "estimate",
    durationMin: road ? road.durationMin : etaMinutes(distanceKm),
    baseFare: spec.baseFare,
    distanceFare,
    helperFare,
    nightSurcharge,
    total: roundUpTo10(subtotal + nightSurcharge),
    currency: "PKR",
  };
}
