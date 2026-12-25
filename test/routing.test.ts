import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { LOADED_VEHICLE_SLOWDOWN, OsrmRouter, type Router } from "../src/routing.ts";
import { quoteFare } from "../src/domain/fare.ts";
import { createApp } from "../src/server.ts";
import { MemorySms } from "../src/sms.ts";

const A = { lat: 31.4187, lng: 73.0791 };
const B = { lat: 31.4504, lng: 73.135 };

/** A stand-in OSRM server: 9.4 km, 18 minutes by car, three points of geometry. */
async function fakeOsrm(behaviour: "ok" | "noroute" | "slow" | "error" = "ok") {
  let calls = 0;
  const srv = createServer((req, res) => {
    calls++;
    if (behaviour === "error") return res.writeHead(500).end();
    const body = behaviour === "noroute"
      ? { code: "NoRoute", routes: [] }
      : { code: "Ok", routes: [{ distance: 9420, duration: 1080, geometry: { coordinates: [[73.0791, 31.4187], [73.1, 31.43], [73.135, 31.4504]] } }] };
    const send = () => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (behaviour === "slow") setTimeout(send, 500); else send();
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, calls: () => calls, close: () => srv.close() };
}

test("OSRM: road distance, loaded-vehicle travel time, [lat, lng] geometry and a cache", async () => {
  const osrm = await fakeOsrm();
  try {
    const r = new OsrmRouter(osrm.url);
    const route = (await r.route(A, B))!;
    assert.equal(route.distanceKm, 9.4);
    assert.equal(route.durationMin, Math.round(18 * LOADED_VEHICLE_SLOWDOWN));
    assert.deepEqual(route.geometry[0], [31.4187, 73.0791]);
    await r.route({ lat: A.lat + 0.00001, lng: A.lng }, B); // the same place to within 10 m
    assert.equal(osrm.calls(), 1, "second quote for the same trip is served from the cache");
  } finally {
    osrm.close();
  }
});

test("OSRM: no route, server errors and timeouts give null and are not cached", async () => {
  for (const b of ["noroute", "error", "slow"] as const) {
    const osrm = await fakeOsrm(b);
    try {
      const r = new OsrmRouter(osrm.url, 200);
      assert.equal(await r.route(A, B), null, b);
      assert.equal(await r.route(A, B), null, b);
      assert.equal(osrm.calls(), 2, `${b} is retried, not cached`);
    } finally {
      osrm.close();
    }
  }
});

test("a road route replaces the straight-line estimate in the fare", () => {
  const est = quoteFare("pickup", A, B, 0, new Date("2026-12-25T07:00:00Z"));
  const road = quoteFare("pickup", A, B, 0, new Date("2026-12-25T07:00:00Z"), { distanceKm: 9.4, durationMin: 23 });
  assert.equal(est.distanceSource, "estimate");
  assert.equal(road.distanceSource, "road");
  assert.equal(road.distanceKm, 9.4);
  assert.equal(road.durationMin, 23);
  assert.equal(road.total, Math.ceil((800 + Math.round(9.4 * 80)) / 10) * 10);
});

async function appWith(router: Router) {
  const sms = new MemorySms();
  const app = createApp({ dbPath: ":memory:", sms, router });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  await call("POST", "/api/auth/otp", { phone: "03006660001", purpose: "register" });
  const reg = await call("POST", "/api/auth/register", { role: "customer", name: "Road Test", phone: "03006660001", password: "secret-pass", code: sms.lastCode("+923006660001") });
  return { app, call, token: reg.json.token as string };
}

test("quote and booking use the same road route; without a router the estimate is used", async () => {
  const osrm = await fakeOsrm();
  const { app, call, token } = await appWith(new OsrmRouter(osrm.url));
  try {
    const q = await call("POST", "/api/quote", { pickup: A, dropoff: B }, token);
    assert.equal(q.status, 200);
    assert.equal(q.json.route.source, "road");
    assert.equal(q.json.route.geometry.length, 3);
    const quoted = q.json.quotes.find((x: any) => x.vehicle === "mazda");
    assert.equal(quoted.distanceKm, 9.4);
    const b = await call("POST", "/api/bookings", { vehicleType: "mazda", pickup: { ...A, address: "Clock Tower" }, dropoff: { ...B, address: "Jinnah Colony" } }, token);
    assert.equal(b.status, 201, JSON.stringify(b.json));
    assert.equal(b.json.booking.fare.total, quoted.total, "the booked fare is the quoted fare");
    assert.equal(b.json.booking.distanceKm, 9.4);
  } finally {
    await app.close();
    osrm.close();
  }
  const down = await fakeOsrm("error");
  const second = await appWith(new OsrmRouter(down.url, 200));
  try {
    const q = await second.call("POST", "/api/quote", { pickup: A, dropoff: B }, second.token);
    assert.equal(q.status, 200, "quotes still work when the router is down");
    assert.equal(q.json.route.source, "estimate");
    assert.equal(q.json.quotes[0].distanceSource, "estimate");
  } finally {
    await second.app.close();
    down.close();
  }
});
