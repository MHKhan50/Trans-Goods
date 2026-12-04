import type { Point, VehicleType } from "./types.ts";
import { haversineKm, round1 } from "./geo.ts";

export interface DriverCandidate {
  id: number;
  vehicleType: VehicleType;
  online: boolean;
  busy: boolean;
  location: Point | null;
  locationUpdatedAt: number | null;
  rating: number | null;
}

export interface RequestCandidate {
  id: number;
  vehicleType: VehicleType;
  pickup: Point;
}

/** A driver location older than this is treated as unknown. */
export const LOCATION_TTL_MS = 10 * 60_000;
export const DEFAULT_RADIUS_KM = 15;

export function isLocationFresh(updatedAt: number | null, now = Date.now()): boolean {
  return updatedAt !== null && now - updatedAt <= LOCATION_TTL_MS;
}

/** Online, free drivers of the right vehicle type near a point, nearest first. */
export function nearbyDrivers(
  drivers: DriverCandidate[],
  at: Point,
  vehicleType: VehicleType | null,
  radiusKm = DEFAULT_RADIUS_KM,
  now = Date.now(),
): Array<DriverCandidate & { distanceKm: number }> {
  return drivers
    .filter((d) => d.online && !d.busy && d.location && isLocationFresh(d.locationUpdatedAt, now))
    .filter((d) => vehicleType === null || d.vehicleType === vehicleType)
    .map((d) => ({ ...d, distanceKm: round1(haversineKm(at, d.location as Point)) }))
    .filter((d) => d.distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm || (b.rating ?? 0) - (a.rating ?? 0));
}

/** Open requests a driver can take: same vehicle type, within radius, nearest first. */
export function requestsForDriver<T extends RequestCandidate>(
  requests: T[],
  driver: { vehicleType: VehicleType; location: Point | null },
  radiusKm = DEFAULT_RADIUS_KM,
): Array<T & { distanceKm: number | null }> {
  return requests
    .filter((r) => r.vehicleType === driver.vehicleType)
    .map((r) => ({
      ...r,
      distanceKm: driver.location ? round1(haversineKm(driver.location, r.pickup)) : null,
    }))
    .filter((r) => r.distanceKm === null || r.distanceKm <= radiusKm)
    .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
}
