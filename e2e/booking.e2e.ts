// End-to-end: a customer signs up and books in a real browser; a driver accepts and delivers through the API;
// every step reaches the customer's screen live over the cookie-authenticated event stream.
// Run: CHROME_PATH=/usr/bin/google-chrome npm run e2e
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright-core";
import { createApp, type App } from "../src/server.ts";
import { MemorySms } from "../src/sms.ts";
import { OsrmRouter } from "../src/routing.ts";

/** In-process stand-in for an OSRM server: 9.4 km by road. */
const fakeOsrm: typeof fetch = async () =>
  new Response(JSON.stringify({ code: "Ok", routes: [{ distance: 9420, duration: 1080,
    geometry: { coordinates: [[73.0791, 31.4187], [73.1, 31.43], [73.135, 31.4504]] } }] }), { headers: { "Content-Type": "application/json" } });

const sms = new MemorySms();
let app: App;
let base: string;
let browser: Browser;

const PLACES: Record<string, { lat: string; lon: string; display_name: string }> = {
  clock: { lat: "31.4187", lon: "73.0791", display_name: "Clock Tower, Faisalabad, Punjab" },
  jinnah: { lat: "31.4504", lon: "73.1350", display_name: "Jinnah Colony, Faisalabad, Punjab" },
};
const TILE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

async function api(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

before(async () => {
  app = createApp({ dbPath: ":memory:", sms, router: new OsrmRouter("http://osrm.test", 1000, fakeOsrm) });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ["--no-sandbox"] });
});

after(async () => {
  await browser?.close();
  await app?.close();
});

/** Offline stand-ins for OpenStreetMap search and tiles, so the test needs no outside service. */
async function offlineMaps(page: Page) {
  await page.route("https://nominatim.openstreetmap.org/**", (route) => {
    const q = new URL(route.request().url()).searchParams.get("q")!.toLowerCase();
    const hits = Object.entries(PLACES).filter(([k]) => q.includes(k)).map(([, v]) => v);
    return route.fulfill({ contentType: "application/json", body: JSON.stringify(hits) });
  });
  await page.route("https://*.tile.openstreetmap.org/**", (route) => route.fulfill({ contentType: "image/png", body: TILE }));
}

async function pick(page: Page, field: "pickup" | "dropoff", query: string, expect: string) {
  await page.fill(`#q-${field}`, query);
  const hit = page.locator(`#results-${field} button`, { hasText: expect });
  await hit.click();
}

test("customer books in the browser and follows the whole trip live", async () => {
  // a verified driver, online next to the pickup
  const dPhone = "03004440001";
  await api("POST", "/api/auth/otp", { phone: dPhone, purpose: "register" });
  const reg = await api("POST", "/api/auth/register", {
    role: "driver", name: "Driver Aslam", phone: dPhone, password: "secret-pass", vehicleType: "pickup",
    plate: "FDA-1234", cnic: "33100-1234567-1", licenceNo: "FSD-2020-1234", code: sms.lastCode("+923004440001"),
  });
  assert.equal(reg.status, 201);
  const driver = reg.json.token as string;
  app.store.setDriverStatus(reg.json.user.id, "verified", reg.json.user.id, "e2e");
  assert.equal((await api("POST", "/api/driver/online", { online: true }, driver)).status, 200);
  assert.equal((await api("POST", "/api/driver/location", { lat: 31.419, lng: 73.08 }, driver)).status, 200);

  const page = await browser.newPage();
  await offlineMaps(page);
  await page.goto(base);

  // sign up with an SMS code
  await page.click("#auth-switch");
  await page.fill('input[name="name"]', "Customer Bilal");
  await page.fill('input[name="phone"]', "03004440002");
  await page.click("#send-code");
  await page.waitForFunction(() => (document.querySelector("#send-code") as HTMLButtonElement).disabled);
  await page.fill('input[name="code"]', sms.lastCode("+923004440002")!);
  await page.fill('input[name="password"]', "secret-pass");
  await page.click('#auth-form button[type="submit"]');
  await page.waitForSelector("#book-form");
  assert.equal(await page.evaluate(() => typeof (window as any).L?.map), "function", "Leaflet is served from our own origin");

  // the session is in an HttpOnly cookie that page scripts cannot see
  assert.equal(await page.evaluate(() => document.cookie.includes("tg_session")), false);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some((k) => k.includes("token"))), false);
  const cookies = await page.context().cookies();
  assert.ok(cookies.find((c) => c.name === "tg_session" && c.httpOnly && c.sameSite === "Strict"));

  // choose places and a vehicle, then book
  await pick(page, "pickup", "Clock", "Clock Tower");
  await pick(page, "dropoff", "Jinnah", "Jinnah Colony");
  await page.locator("#book-form", { hasText: "9.4 km (by road)" }).waitFor();
  assert.equal(await page.locator("path.leaflet-interactive:not([stroke-dasharray])").count(), 1, "the road route is drawn");
  await page.click('button.vehicle[data-vehicle="pickup"]');
  await page.click('#book-form button[type="submit"]');
  await page.locator(".timeline li.current", { hasText: "Requested" }).waitFor();
  const bookingId = Number((await page.textContent("h2"))!.match(/#(\d+)/)![1]);

  // the driver accepts and moves through the steps; each one reaches the open page live
  assert.equal((await api("POST", `/api/bookings/${bookingId}/accept`, undefined, driver)).status, 200);
  await page.locator(".timeline li.current", { hasText: "Driver on the way" }).waitFor();
  await page.locator(".person", { hasText: "Driver Aslam" }).waitFor();
  for (const [status, label] of [["arrived", "Driver arrived"], ["loading", "Loading"], ["in_transit", "On the way"], ["delivered", "Delivered"]]) {
    assert.equal((await api("POST", `/api/bookings/${bookingId}/status`, { status }, driver)).status, 200);
    await page.locator(".timeline li.current", { hasText: label }).waitFor();
  }
  await page.locator(".summary").waitFor();

  // sign out clears the cookie
  await page.click("#logout");
  await page.waitForSelector("#auth-form");
  assert.equal((await page.context().cookies()).some((c) => c.name === "tg_session" && c.value), false);
  await page.close();
});
