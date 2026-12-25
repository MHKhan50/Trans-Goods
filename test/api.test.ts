import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp, type App } from "../src/server.ts";
import { MemorySms } from "../src/sms.ts";

const sms = new MemorySms();
const intl = (p: string) => "+92" + p.replace(/\D/g, "").slice(1);

let app: App;
let base: string;

before(async () => {
  app = createApp({ dbPath: ":memory:", sms });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
});

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as Record<string, any>;
  return { status: res.status, json };
}

const PICKUP = { lat: 31.4187, lng: 73.0791, address: "Clock Tower, Faisalabad" };
const DROPOFF = { lat: 31.4504, lng: 73.1350, address: "Jinnah Colony, Faisalabad" };

const DRIVER_PAPERS = { cnic: "33100-1234567-1", licenceNo: "FSD-2020-1234" };

/** Register an account. Drivers are verified straight away unless `pending` is set, as the office would do. */
async function register(role: "customer" | "driver", phone: string, extra: Record<string, unknown> = {}, pending = false) {
  const body = { role, name: `${role} ${phone.slice(-3)}`, phone, password: "secret-pass", ...(role === "driver" ? DRIVER_PAPERS : {}), ...extra };
  const sent = await call("POST", "/api/auth/otp", { phone, purpose: "register" });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  const r = await call("POST", "/api/auth/register", { ...body, code: sms.lastCode(intl(phone)) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  if (role === "driver" && !pending) app.store.setDriverStatus(r.json.user.id, "verified", r.json.user.id, "test");
  return r.json.token as string;
}

async function operatorToken(phone = "03005550000") {
  const { hashPassword } = await import("../src/auth.ts");
  app.store.createUser({ role: "operator", name: "Office", phone: "+92" + phone.slice(1), passwordHash: hashPassword("office-pass") });
  const r = await call("POST", "/api/auth/login", { phone, password: "office-pass" });
  assert.equal(r.status, 200);
  return r.json.token as string;
}

/** Read Server-Sent Events until `predicate` matches one, or time out. */
async function waitForEvent(token: string, name: string, predicate: (data: any) => boolean, trigger: () => Promise<unknown>) {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/events`, { signal: ctrl.signal, headers: { Authorization: `Bearer ${token}` } });
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const timer = setTimeout(() => ctrl.abort(), 3000);
  // wait for the hello event so the subscription is registered before triggering
  let triggered = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const ev = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (ev === "hello" && !triggered) {
          triggered = true;
          await trigger();
        } else if (ev === name && data && predicate(JSON.parse(data))) {
          return JSON.parse(data);
        }
      }
    }
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
  throw new Error(`event ${name} not received`);
}

test("health, config and static app are served with security headers", async () => {
  const h = await call("GET", "/api/health");
  assert.equal(h.json.ok, true);
  const c = await call("GET", "/api/config");
  assert.equal(c.json.vehicles.length, 4);
  const page = await fetch(base + "/");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  assert.match(await page.text(), /TransGoods/);
  const deep = await fetch(base + "/some/client/route");
  assert.equal(deep.status, 200); // single-page app fallback
  assert.equal((await fetch(base + "/missing.js")).status, 404);
  assert.equal((await fetch(base + "/..%2f..%2fpackage.json")).status, 403);
});

test("registration and login validate input", async () => {
  assert.equal((await call("POST", "/api/auth/register", { role: "admin" })).status, 400);
  assert.equal((await call("POST", "/api/auth/register", { role: "customer", name: "Ali", phone: "123", password: "secret-pass" })).status, 400);
  assert.equal((await call("POST", "/api/auth/register", { role: "driver", name: "Ali", phone: "03001110000", password: "secret-pass", vehicleType: "mazda" })).status, 400);
  await register("customer", "03001110001");
  assert.equal((await call("POST", "/api/auth/register", { role: "customer", name: "Again", phone: "+92 300 1110001", password: "secret-pass" })).status, 409);
  assert.equal((await call("POST", "/api/auth/login", { phone: "03001110001", password: "wrong-pass" })).status, 401);
  const ok = await call("POST", "/api/auth/login", { phone: "0300-1110001", password: "secret-pass" });
  assert.equal(ok.status, 200);
  const me = await call("GET", "/api/me", undefined, ok.json.token);
  assert.equal(me.json.user.phone, "+923001110001");
  assert.equal((await call("GET", "/api/me")).status, 401);
  await call("POST", "/api/auth/logout", undefined, ok.json.token);
  assert.equal((await call("GET", "/api/me", undefined, ok.json.token)).status, 401);
});

test("full trip: quote, book, live tracking, accept, steps, deliver, rate", async () => {
  const customer = await register("customer", "03002220001");
  const driver = await register("driver", "03002220002", { vehicleType: "mazda", plate: "fda-2026" });
  const otherDriver = await register("driver", "03002220003", { vehicleType: "mazda", plate: "FDB-1" });
  const truckDriver = await register("driver", "03002220004", { vehicleType: "truck", plate: "LES-99" });

  // quote: all four vehicles, server-side fare
  const q = await call("POST", "/api/quote", { pickup: PICKUP, dropoff: DROPOFF, helpers: 1 }, customer);
  assert.equal(q.status, 200);
  assert.equal(q.json.quotes.length, 4);
  const mazdaQuote = q.json.quotes.find((x: any) => x.vehicle === "mazda");

  // drivers go online near the pickup
  for (const t of [driver, otherDriver, truckDriver]) {
    assert.equal((await call("POST", "/api/driver/online", { online: true }, t)).status, 200);
    assert.equal((await call("POST", "/api/driver/location", { lat: 31.42, lng: 73.08 }, t)).status, 200);
  }
  const near = await call("GET", `/api/drivers/nearby?lat=${PICKUP.lat}&lng=${PICKUP.lng}&vehicle=mazda`, undefined, customer);
  assert.equal(near.json.drivers.length, 2);
  assert.equal(near.json.drivers[0].phone, undefined); // no personal data in the nearby list

  // booking: a driver gets a live "requests_changed" event
  const created = await waitForEvent(driver, "requests_changed", () => true, () =>
    call("POST", "/api/bookings", { vehicleType: "mazda", pickup: PICKUP, dropoff: DROPOFF, helpers: 1, notes: "Fridge and 2 beds", fareTotal: 1 }, customer),
  );
  assert.equal(created.reason, "new");
  const active = await call("GET", "/api/bookings/active", undefined, customer);
  const id = active.json.booking.id;
  assert.equal(active.json.booking.status, "requested");
  assert.equal(active.json.booking.fareTotal, mazdaQuote.total, "fare comes from the server, not the request body");
  assert.equal((await call("POST", "/api/bookings", { vehicleType: "mazda", pickup: PICKUP, dropoff: DROPOFF }, customer)).status, 409);

  // only mazda drivers see it; customers cannot use driver endpoints
  assert.equal((await call("GET", "/api/driver/requests", undefined, driver)).json.requests.length, 1);
  assert.equal((await call("GET", "/api/driver/requests", undefined, truckDriver)).json.requests.length, 0);
  assert.equal((await call("GET", "/api/driver/requests", undefined, customer)).status, 403);
  assert.equal((await call("POST", `/api/bookings/${id}/accept`, undefined, truckDriver)).status, 409);
  const reqView = (await call("GET", "/api/driver/requests", undefined, driver)).json.requests[0];
  assert.equal(reqView.counterpart.phone, undefined, "customer phone hidden before accepting");

  // accept: customer is told live; second driver loses the race
  const accepted = await waitForEvent(customer, "booking", (b) => b.status === "accepted", () => call("POST", `/api/bookings/${id}/accept`, undefined, driver));
  assert.equal(accepted.counterpart.plate, "FDA-2026");
  assert.equal(accepted.counterpart.phone, "+923002220002");
  assert.equal((await call("POST", `/api/bookings/${id}/accept`, undefined, otherDriver)).status, 409);
  assert.equal((await call("GET", `/api/bookings/${id}`, undefined, otherDriver)).status, 404);

  // live location reaches the customer
  const loc = await waitForEvent(customer, "driver_location", (d) => d.bookingId === id, () => call("POST", "/api/driver/location", { lat: 31.425, lng: 73.09 }, driver));
  assert.equal(loc.lat, 31.425);

  // steps cannot be skipped
  assert.equal((await call("POST", `/api/bookings/${id}/status`, { status: "delivered" }, driver)).status, 409);
  for (const s of ["arrived", "loading"]) {
    assert.equal((await call("POST", `/api/bookings/${id}/status`, { status: s }, driver)).status, 200);
  }
  assert.equal((await call("POST", `/api/bookings/${id}/cancel`, undefined, customer)).status, 409, "no cancelling once loading started");
  for (const s of ["in_transit", "delivered"]) {
    assert.equal((await call("POST", `/api/bookings/${id}/status`, { status: s }, driver)).status, 200);
  }

  // rating
  assert.equal((await call("POST", `/api/bookings/${id}/rate`, { rating: 6 }, customer)).status, 400);
  const rated = await call("POST", `/api/bookings/${id}/rate`, { rating: 5, comment: "Careful with the fridge" }, customer);
  assert.equal(rated.json.booking.rating, 5);
  assert.equal((await call("POST", `/api/bookings/${id}/rate`, { rating: 4 }, customer)).status, 409);
  assert.equal(rated.json.booking.counterpart.phone, undefined, "phone hidden after the trip");
  assert.deepEqual(rated.json.booking.events.map((e: any) => e.status), ["requested", "accepted", "arrived", "loading", "in_transit", "delivered"]);

  // history and driver stats
  assert.equal((await call("GET", "/api/bookings/history", undefined, customer)).json.bookings.length, 1);
  const me = await call("GET", "/api/me", undefined, driver);
  assert.equal(me.json.user.driver.stats.trips, 1);
  assert.equal(me.json.user.driver.stats.earnings, mazdaQuote.total);
  assert.equal(me.json.user.driver.stats.rating, 5);
});

test("cancelling: customer before pickup, driver after accepting, never someone else's", async () => {
  const customer = await register("customer", "03003330001");
  const stranger = await register("customer", "03003330002");
  const driver = await register("driver", "03003330003", { vehicleType: "loader", plate: "FDC-7" });
  const b1 = (await call("POST", "/api/bookings", { vehicleType: "loader", pickup: PICKUP, dropoff: DROPOFF }, customer)).json.booking;
  assert.equal((await call("POST", `/api/bookings/${b1.id}/cancel`, undefined, stranger)).status, 404);
  assert.equal((await call("POST", `/api/bookings/${b1.id}/cancel`, undefined, driver)).status, 404);
  const c1 = await call("POST", `/api/bookings/${b1.id}/cancel`, undefined, customer);
  assert.equal(c1.json.booking.status, "cancelled");
  assert.equal(c1.json.booking.cancelledBy, "customer");

  const b2 = (await call("POST", "/api/bookings", { vehicleType: "loader", pickup: PICKUP, dropoff: DROPOFF }, customer)).json.booking;
  assert.equal((await call("POST", `/api/bookings/${b2.id}/accept`, undefined, driver)).status, 409, "offline driver cannot accept");
  await call("POST", "/api/driver/online", { online: true }, driver);
  assert.equal((await call("POST", `/api/bookings/${b2.id}/accept`, undefined, driver)).status, 200);
  const c2 = await call("POST", `/api/bookings/${b2.id}/cancel`, undefined, driver);
  assert.equal(c2.json.booking.cancelledBy, "driver");
});

test("booking input is validated", async () => {
  const customer = await register("customer", "03004440001");
  const bad = [
    { vehicleType: "bus", pickup: PICKUP, dropoff: DROPOFF },
    { vehicleType: "truck", pickup: { lat: 999, lng: 0 }, dropoff: DROPOFF },
    { vehicleType: "truck", pickup: PICKUP, dropoff: PICKUP },
    { vehicleType: "truck", pickup: PICKUP, dropoff: DROPOFF, helpers: 9 },
    { vehicleType: "truck", pickup: PICKUP, dropoff: DROPOFF, scheduledAt: "2001-01-01T00:00:00Z" },
    { vehicleType: "truck", pickup: PICKUP, dropoff: { lat: 24.86, lng: 67.0, address: "Karachi" } },
  ];
  for (const body of bad) assert.equal((await call("POST", "/api/bookings", body, customer)).status, 400, JSON.stringify(body));
  const res = await fetch(base + "/api/bookings", { method: "POST", headers: { Authorization: "Bearer x" }, body: "{" });
  assert.equal(res.status, 401);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
  const ok = await call("POST", "/api/bookings", { vehicleType: "truck", pickup: PICKUP, dropoff: DROPOFF, scheduledAt: tomorrow }, customer);
  assert.equal(ok.status, 201);
  assert.equal(ok.json.booking.scheduledAt, Date.parse(tomorrow));
});


test("drivers must give CNIC and licence, and wait for the office before working", async () => {
  const noPapers = await call("POST", "/api/auth/register", { role: "driver", name: "No Papers", phone: "03007770001", password: "secret-pass", vehicleType: "mazda", plate: "FDA-7001" });
  assert.equal(noPapers.status, 400);
  const badCnic = await call("POST", "/api/auth/register", { role: "driver", name: "Bad Cnic", phone: "03007770002", password: "secret-pass", vehicleType: "mazda", plate: "FDA-7002", cnic: "1234", licenceNo: "FSD-1" });
  assert.equal(badCnic.status, 400);
  const op = await operatorToken();
  const driver = await register("driver", "03007770003", { vehicleType: "mazda", plate: "FDA-7003" }, true);
  const me = await call("GET", "/api/me", undefined, driver);
  assert.equal(me.json.user.driver.status, "pending");
  assert.equal((await call("POST", "/api/driver/online", { online: true }, driver)).status, 403);

  // only the office sees and decides
  assert.equal((await call("GET", "/api/admin/drivers", undefined, driver)).status, 403);
  const pending = await call("GET", "/api/admin/drivers?status=pending", undefined, op);
  const row = pending.json.drivers.find((d: any) => d.plate === "FDA-7003");
  assert.equal(row.cnic, "33100-1234567-1");
  assert.equal((await call("POST", `/api/admin/drivers/${row.id}/verify`, {}, op)).status, 200);
  assert.equal((await call("POST", "/api/driver/online", { online: true }, driver)).json.user.driver.online, true);

  // suspension needs a reason and takes the driver offline
  assert.equal((await call("POST", `/api/admin/drivers/${row.id}/suspend`, {}, op)).status, 400);
  assert.equal((await call("POST", `/api/admin/drivers/${row.id}/suspend`, { note: "licence expired" }, op)).status, 200);
  const after = await call("GET", "/api/me", undefined, driver);
  assert.equal(after.json.user.driver.online, false);
  assert.equal(after.json.user.driver.reviewNote, "licence expired");
  assert.equal((await call("POST", "/api/driver/online", { online: true }, driver)).status, 403);
  assert.equal((await call("POST", "/api/auth/register", { role: "operator", name: "X", phone: "03007770009", password: "secret-pass" })).status, 400);
});

test("the office sees totals and bookings and can stop a trip that is already loaded", async () => {
  const op = await operatorToken("03005550001");
  const customer = await register("customer", "03008880001");
  const driver = await register("driver", "03008880002", { vehicleType: "truck", plate: "LES-8002" });
  await call("POST", "/api/driver/online", { online: true }, driver);
  await call("POST", "/api/driver/location", { lat: 31.42, lng: 73.08 }, driver);
  const booked = await call("POST", "/api/bookings", { vehicleType: "truck", pickup: PICKUP, dropoff: DROPOFF, helpers: 0 }, customer);
  const id = booked.json.booking.id;
  await call("POST", `/api/bookings/${id}/accept`, {}, driver);
  for (const s of ["arrived", "loading"]) await call("POST", `/api/bookings/${id}/status`, { status: s }, driver);
  // the customer can no longer cancel once loading has started, the office can (with a reason)
  assert.equal((await call("POST", `/api/bookings/${id}/cancel`, {}, customer)).status, 409);
  assert.equal((await call("POST", `/api/admin/bookings/${id}/cancel`, {}, op)).status, 400);
  const stopped = await call("POST", `/api/admin/bookings/${id}/cancel`, { reason: "vehicle broke down" }, op);
  assert.equal(stopped.status, 200);
  assert.equal(stopped.json.booking.cancelledBy, "operator");
  const list = await call("GET", "/api/admin/bookings?status=cancelled", undefined, op);
  assert.ok(list.json.bookings.some((b: any) => b.id === id && b.customer && b.driver));
  const ov = await call("GET", "/api/admin/overview", undefined, op);
  assert.ok(ov.json.today.bookings.cancelled >= 1);
  assert.ok(ov.json.today.drivers.verified >= 1);
  assert.equal((await call("GET", "/api/admin/overview", undefined, customer)).status, 403);
});

test("sign-up needs the SMS code, and a forgotten password is reset with one", async () => {
  const phone = "03009990001";
  const body = { role: "customer", name: "Otp User", phone, password: "secret-pass" };
  assert.equal((await call("POST", "/api/auth/register", body)).status, 400); // no code asked for
  assert.equal((await call("POST", "/api/auth/otp", { phone })).status, 200);
  assert.equal((await call("POST", "/api/auth/otp", { phone })).status, 429); // one code a minute
  const code = sms.lastCode(intl(phone))!;
  assert.match(code, /^\d{6}$/);
  const wrong = code === "000000" ? "111111" : "000000";
  assert.equal((await call("POST", "/api/auth/register", { ...body, code: wrong })).status, 400);
  const ok = await call("POST", "/api/auth/register", { ...body, code });
  assert.equal(ok.status, 201);
  assert.equal((await call("POST", "/api/auth/register", { ...body, phone: "03009990002", code })).status, 400); // codes are per number
  assert.equal((await call("POST", "/api/auth/otp", { phone })).status, 409); // already registered

  // reset: the old session ends, the new password works
  const before = sms.sent.length;
  assert.equal((await call("POST", "/api/auth/otp", { phone: "03009990003", purpose: "reset" })).status, 200);
  assert.equal(sms.sent.length, before); // unknown number: same answer, no SMS
  assert.equal((await call("POST", "/api/auth/otp", { phone, purpose: "reset" })).status, 200);
  const resetCode = sms.lastCode(intl(phone))!;
  const reset = await call("POST", "/api/auth/reset", { phone, code: resetCode, password: "new-secret-pass" });
  assert.equal(reset.status, 200);
  assert.equal((await call("GET", "/api/me", undefined, ok.json.token)).status, 401);
  assert.equal((await call("POST", "/api/auth/reset", { phone, code: resetCode, password: "another-pass" })).status, 400); // used once
  assert.equal((await call("POST", "/api/auth/login", { phone, password: "new-secret-pass" })).status, 200);
});

test("a code stops working after five wrong tries", async () => {
  const phone = "03009990004";
  await call("POST", "/api/auth/otp", { phone });
  const code = sms.lastCode(intl(phone))!;
  const wrong = code === "000000" ? "111111" : "000000";
  const body = { role: "customer", name: "Guess", phone, password: "secret-pass" };
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/api/auth/register", { ...body, code: wrong })).status, 400);
  assert.equal((await call("POST", "/api/auth/register", { ...body, code })).status, 429);
});

test("phone notifications are encrypted for the browser and dead subscriptions are dropped", async () => {
  const { createECDH, hkdfSync, createDecipheriv, randomBytes } = await import("node:crypto");
  const { WebPush, generateVapidKeys } = await import("../src/push.ts");
  // a fake browser: its key pair and auth secret, and a fake push service that keeps what it receives
  const ua = createECDH("prime256v1");
  const uaPublic = ua.generateKeys();
  const authSecret = randomBytes(16);
  const received: Array<{ url: string; headers: Record<string, string>; body: Buffer }> = [];
  let answer = 201;
  const fakeFetch = (async (url: string, init: any) => {
    received.push({ url, headers: init.headers, body: Buffer.from(init.body) });
    return new Response(null, { status: answer });
  }) as typeof fetch;
  const push = new WebPush(generateVapidKeys(), { fetch: fakeFetch, allowAnyHost: true });
  const sub = { endpoint: "https://push.example/abc", p256dh: uaPublic.toString("base64url"), auth: authSecret.toString("base64url") };

  assert.equal(await push.send(sub, { title: "New job", body: "Mazda · Rs 3,300" }), "ok");
  const { headers, body } = received[0];
  assert.match(headers.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
  assert.equal(headers["Content-Encoding"], "aes128gcm");
  // decrypt as the browser would (RFC 8291)
  const salt = body.subarray(0, 16);
  const asPublic = body.subarray(21, 21 + body[20]);
  const shared = ua.computeSecret(asPublic);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const data = body.subarray(21 + body[20]);
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2);
  assert.deepEqual(JSON.parse(plain.subarray(0, -1).toString()), { title: "New job", body: "Mazda · Rs 3,300" });

  answer = 410;
  assert.equal(await push.send(sub, { title: "x", body: "y" }), "gone");
  // the real server refuses endpoints that are not browser push services
  const customer = await register("customer", "03006660001");
  const bad = await call("POST", "/api/push/subscribe", { endpoint: "https://evil.example/x", keys: { p256dh: sub.p256dh, auth: sub.auth } }, customer);
  assert.equal(bad.status, 400);
  const ok = await call("POST", "/api/push/subscribe", { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: sub.p256dh, auth: sub.auth } }, customer);
  assert.equal(ok.status, 201);
  assert.match((await call("GET", "/api/push/key")).json.publicKey, /^[\w-]{87}$/);
});
