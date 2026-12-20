import { test } from "node:test";
import assert from "node:assert/strict";
import { haversineKm, roadDistanceKm, etaMinutes, isValidPoint } from "../src/domain/geo.ts";
import { quoteFare, isNightTime, roundUpTo10, VEHICLES, HELPER_FEE } from "../src/domain/fare.ts";
import { canTransition, nextDriverStep, isActive } from "../src/domain/booking.ts";
import { nearbyDrivers, requestsForDriver, type DriverCandidate } from "../src/domain/matching.ts";
import { normalizeCnic, normalizeLicence, normalizePkMobile, normalizePlate, parsePlace, parseSchedule, validatePassword, cleanText } from "../src/domain/validation.ts";

const CLOCK_TOWER = { lat: 31.4187, lng: 73.0791 }; // Ghanta Ghar, Faisalabad
const D_GROUND = { lat: 31.4229, lng: 73.0923 };
const LAHORE = { lat: 31.5204, lng: 74.3587 };
const NOON_PKT = new Date("2026-12-04T07:00:00Z"); // 12:00 in Pakistan
const MIDNIGHT_PKT = new Date("2026-12-04T19:00:00Z"); // 00:00 in Pakistan

test("haversine: Faisalabad to Lahore is about 122 km in a straight line", () => {
  const km = haversineKm(CLOCK_TOWER, LAHORE);
  assert.ok(km > 118 && km < 126, `got ${km}`);
  assert.equal(haversineKm(CLOCK_TOWER, CLOCK_TOWER), 0);
});

test("road distance applies the 1.3 detour factor and ETA is at least a minute", () => {
  const straight = haversineKm(CLOCK_TOWER, D_GROUND);
  assert.equal(roadDistanceKm(CLOCK_TOWER, D_GROUND), Math.round(straight * 1.3 * 10) / 10);
  assert.equal(etaMinutes(0), 1);
  assert.equal(etaMinutes(22), 60);
});

test("point validation rejects bad coordinates", () => {
  assert.ok(isValidPoint({ lat: 31, lng: 73 }));
  for (const bad of [null, {}, { lat: "31", lng: 73 }, { lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: NaN, lng: 0 }]) {
    assert.equal(isValidPoint(bad), false);
  }
});

test("night time is 22:00 to 06:00 Pakistan time", () => {
  assert.equal(isNightTime(NOON_PKT), false);
  assert.equal(isNightTime(MIDNIGHT_PKT), true);
  assert.equal(isNightTime(new Date("2026-12-04T17:00:00Z")), true); // 22:00 PKT
  assert.equal(isNightTime(new Date("2026-12-04T01:00:00Z")), false); // 06:00 PKT
});

test("fare: minimum fare applies to very short trips", () => {
  const q = quoteFare("mazda", CLOCK_TOWER, { lat: 31.4190, lng: 73.0795 }, 0, NOON_PKT);
  assert.equal(q.total, VEHICLES.mazda.minimumFare);
  assert.equal(q.nightSurcharge, 0);
  assert.equal(q.currency, "PKR");
});

test("fare: long trip = base + distance, plus helpers, rounded up to 10", () => {
  const q = quoteFare("truck", CLOCK_TOWER, LAHORE, 2, NOON_PKT);
  const expected = roundUpTo10(VEHICLES.truck.baseFare + Math.round(q.distanceKm * VEHICLES.truck.perKm) + 2 * HELPER_FEE);
  assert.equal(q.total, expected);
  assert.equal(q.total % 10, 0);
  assert.equal(q.helperFare, 1000);
});

test("fare: night trips cost 10% more and bigger vehicles cost more", () => {
  const day = quoteFare("pickup", CLOCK_TOWER, LAHORE, 0, NOON_PKT);
  const night = quoteFare("pickup", CLOCK_TOWER, LAHORE, 0, MIDNIGHT_PKT);
  assert.ok(night.total > day.total);
  assert.equal(day.nightSurcharge, 0);
  const subtotal = VEHICLES.pickup.baseFare + night.distanceFare;
  assert.equal(night.nightSurcharge, Math.round(subtotal * 0.1));
  const totals = (["loader", "pickup", "mazda", "truck"] as const).map((v) => quoteFare(v, CLOCK_TOWER, D_GROUND, 0, NOON_PKT).total);
  assert.deepEqual([...totals].sort((a, b) => a - b), totals);
});

test("fare: rejects bad helper counts and vehicle types", () => {
  assert.throws(() => quoteFare("pickup", CLOCK_TOWER, D_GROUND, 5));
  assert.throws(() => quoteFare("pickup", CLOCK_TOWER, D_GROUND, 1.5));
  assert.throws(() => quoteFare("bus" as never, CLOCK_TOWER, D_GROUND));
});

test("booking life cycle allows only forward steps by the right person", () => {
  assert.ok(canTransition("requested", "accepted", "driver"));
  assert.ok(!canTransition("requested", "accepted", "customer"));
  assert.ok(!canTransition("requested", "delivered", "driver"));
  assert.ok(canTransition("requested", "cancelled", "customer"));
  assert.ok(!canTransition("requested", "cancelled", "driver"));
  assert.ok(canTransition("arrived", "cancelled", "driver"));
  assert.ok(!canTransition("loading", "cancelled", "customer"));
  assert.ok(!canTransition("delivered", "cancelled", "customer"));
  assert.ok(!canTransition("in_transit", "accepted", "driver"));
  assert.equal(nextDriverStep("accepted"), "arrived");
  assert.equal(nextDriverStep("in_transit"), "delivered");
  assert.equal(nextDriverStep("delivered"), null);
  assert.ok(isActive("loading") && !isActive("delivered") && !isActive("cancelled"));
});

test("matching: nearest free, online, fresh driver of the right type first", () => {
  const now = Date.now();
  const base = { online: true, busy: false, locationUpdatedAt: now, rating: 4 };
  const drivers: DriverCandidate[] = [
    { ...base, id: 1, vehicleType: "mazda", location: D_GROUND },
    { ...base, id: 2, vehicleType: "mazda", location: CLOCK_TOWER },
    { ...base, id: 3, vehicleType: "truck", location: CLOCK_TOWER },
    { ...base, id: 4, vehicleType: "mazda", location: CLOCK_TOWER, online: false },
    { ...base, id: 5, vehicleType: "mazda", location: CLOCK_TOWER, busy: true },
    { ...base, id: 6, vehicleType: "mazda", location: CLOCK_TOWER, locationUpdatedAt: now - 60 * 60_000 },
    { ...base, id: 7, vehicleType: "mazda", location: LAHORE },
  ];
  assert.deepEqual(nearbyDrivers(drivers, CLOCK_TOWER, "mazda", 15, now).map((d) => d.id), [2, 1]);
  assert.deepEqual(nearbyDrivers(drivers, CLOCK_TOWER, null, 15, now).map((d) => d.id).sort(), [1, 2, 3]);
});

test("matching: driver sees requests for their vehicle, nearest first", () => {
  const reqs = [
    { id: 1, vehicleType: "mazda" as const, pickup: D_GROUND },
    { id: 2, vehicleType: "mazda" as const, pickup: CLOCK_TOWER },
    { id: 3, vehicleType: "truck" as const, pickup: CLOCK_TOWER },
    { id: 4, vehicleType: "mazda" as const, pickup: LAHORE },
  ];
  assert.deepEqual(requestsForDriver(reqs, { vehicleType: "mazda", location: CLOCK_TOWER }).map((r) => r.id), [2, 1]);
  // Without a location the driver still sees every request of their type.
  assert.equal(requestsForDriver(reqs, { vehicleType: "mazda", location: null }).length, 3);
});

test("Pakistani mobile numbers are normalised", () => {
  assert.equal(normalizePkMobile("0300 1234567"), "+923001234567");
  assert.equal(normalizePkMobile("+92-321-7654321"), "+923217654321");
  assert.equal(normalizePkMobile("923451112222"), "+923451112222");
  assert.equal(normalizePkMobile("3001234567"), "+923001234567");
  assert.equal(normalizePkMobile("0412345678"), null); // landline
  assert.equal(normalizePkMobile("0300123"), null);
  assert.equal(normalizePkMobile(42), null);
});

test("plates, places, text, schedules and passwords are validated", () => {
  assert.equal(normalizePlate(" fda-1234 "), "FDA-1234");
  assert.equal(normalizePlate("LES 21 456"), "LES 21 456");
  assert.equal(normalizePlate("!!"), null);
  assert.deepEqual(parsePlace({ lat: 31.4, lng: 73.1, address: "  Clock\nTower " }), { lat: 31.4, lng: 73.1, address: "Clock Tower" });
  assert.equal(parsePlace({ lat: 31.4, lng: 73.1 })?.address, "31.40000, 73.10000");
  assert.equal(parsePlace({ lat: "x" }), null);
  assert.equal(cleanText("a".repeat(500), 10).length, 10);
  const now = Date.parse("2026-12-04T10:00:00Z");
  assert.deepEqual(parseSchedule(null, now), { ok: true, at: null });
  assert.deepEqual(parseSchedule("2026-12-05T10:00:00Z", now), { ok: true, at: Date.parse("2026-12-05T10:00:00Z") });
  assert.equal(parseSchedule("2026-12-03T10:00:00Z", now).ok, false);
  assert.equal(parseSchedule("2027-01-30T10:00:00Z", now).ok, false);
  assert.equal(parseSchedule("not a date", now).ok, false);
  assert.equal(validatePassword("short"), "password must be at least 8 characters");
  assert.equal(validatePassword("long enough"), null);
});


test("CNIC and licence numbers are checked and normalised", () => {
  assert.equal(normalizeCnic("3310012345671"), "33100-1234567-1");
  assert.equal(normalizeCnic("33100-1234567-1"), "33100-1234567-1");
  assert.equal(normalizeCnic("33100-123456-1"), null);
  assert.equal(normalizeLicence(" fsd-2020 1234 "), "FSD-20201234");
  assert.equal(normalizeLicence("ab"), null);
});

test("only the office can cancel once goods are loaded", () => {
  assert.equal(canTransition("loading", "cancelled", "customer"), false);
  assert.equal(canTransition("loading", "cancelled", "operator"), true);
  assert.equal(canTransition("in_transit", "cancelled", "driver"), false);
  assert.equal(canTransition("delivered", "cancelled", "operator"), false);
});
