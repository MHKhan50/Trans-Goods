import type { Point } from "./types.ts";

const EARTH_RADIUS_KM = 6371.0088;

/** Straight-line distance between two points on the Earth (haversine formula). */
export function haversineKm(a: Point, b: Point): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * City roads are longer than a straight line. 1.3 is a common detour factor for
 * dense urban road networks; it keeps the quote close to the real trip without
 * calling a paid routing API.
 */
export const ROAD_FACTOR = 1.3;

/** Average loaded-vehicle speed inside the city, in km/h. */
export const CITY_SPEED_KMH = 22;

export function roadDistanceKm(a: Point, b: Point): number {
  return round1(haversineKm(a, b) * ROAD_FACTOR);
}

export function etaMinutes(distanceKm: number, speedKmh = CITY_SPEED_KMH): number {
  return Math.max(1, Math.round((distanceKm / speedKmh) * 60));
}

export function isValidPoint(p: unknown): p is Point {
  if (!p || typeof p !== "object") return false;
  const { lat, lng } = p as Record<string, unknown>;
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function round1(x: number): number {
  return Math.round(x * 10) / 10;
}
