import type { Point } from "./domain/types.ts";
import { round1 } from "./domain/geo.ts";

/** A road route between two points. `geometry` is [lat, lng] pairs for drawing the route on the map. */
export interface RoadRoute {
  distanceKm: number;
  durationMin: number;
  geometry: [number, number][];
}

export interface Router {
  /** The road route, or null when no route is available (no router configured, timeout, no road). */
  route(a: Point, b: Point): Promise<RoadRoute | null>;
}

/** No routing service: every fare uses the straight-line estimate. */
export const noRouter: Router = { route: async () => null };

/**
 * Loaded goods vehicles are slower than the cars OSRM's driving profile assumes, so its travel time is
 * stretched by this factor.
 */
export const LOADED_VEHICLE_SLOWDOWN = 1.3;

const CACHE_SIZE = 500;
const CACHE_MS = 30 * 60_000;

/**
 * OSRM (Open Source Routing Machine) on OpenStreetMap roads. Point OSRM_URL at your own OSRM server
 * (deploy/OSRM.md); the public demo server is for light testing only.
 */
export class OsrmRouter implements Router {
  private cache = new Map<string, { at: number; value: RoadRoute | null }>();
  private baseUrl: string;
  private timeoutMs: number;
  private fetchImpl: typeof fetch;

  constructor(baseUrl: string, timeoutMs = 2500, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = baseUrl;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  /** Points are rounded to about 10 m, so a quote and the booking made from it get the same route. */
  private key(a: Point, b: Point): string {
    const r = (x: number) => x.toFixed(4);
    return `${r(a.lng)},${r(a.lat)};${r(b.lng)},${r(b.lat)}`;
  }

  async route(a: Point, b: Point): Promise<RoadRoute | null> {
    const key = this.key(a, b);
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = await this.fetchRoute(key);
    // failures are not cached, so the next quote tries the router again
    if (value) {
      if (this.cache.size >= CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, { at: Date.now(), value });
    }
    return value;
  }

  private async fetchRoute(coords: string): Promise<RoadRoute | null> {
    const url = `${this.baseUrl.replace(/\/$/, "")}/route/v1/driving/${coords}?overview=simplified&geometries=geojson&alternatives=false&steps=false`;
    try {
      const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(this.timeoutMs) });
      if (!res.ok) return null;
      const data = (await res.json()) as { code?: string; routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[] };
      const r = data.code === "Ok" ? data.routes?.[0] : undefined;
      if (!r || !Number.isFinite(r.distance) || !Number.isFinite(r.duration)) return null;
      return {
        distanceKm: round1(r.distance / 1000),
        durationMin: Math.max(1, Math.round((r.duration / 60) * LOADED_VEHICLE_SLOWDOWN)),
        geometry: (r.geometry?.coordinates ?? []).map(([lng, lat]) => [lat, lng] as [number, number]),
      };
    } catch {
      return null; // timeout or network error: fall back to the estimate
    }
  }
}

export function routerFromEnv(env = process.env): Router {
  return env.OSRM_URL ? new OsrmRouter(env.OSRM_URL, Number(env.OSRM_TIMEOUT_MS) || 2500) : noRouter;
}
