import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Store, type BookingRow, type UserRow } from "./db.ts";
import { EventHub } from "./events.ts";
import { HttpError, openEventStream, readJson, sendJson, serveStatic } from "./http.ts";
import { hashPassword, hashToken, newToken, RateLimiter, SESSION_DAYS, verifyPassword } from "./auth.ts";
import { HELPER_FEE, isVehicleType, MAX_HELPERS, quoteFare, VEHICLE_TYPES, VEHICLES } from "./domain/fare.ts";
import { canTransition, isActive, isBookingStatus } from "./domain/booking.ts";
import { nearbyDrivers, requestsForDriver } from "./domain/matching.ts";
import { isValidPoint } from "./domain/geo.ts";
import { cleanText, normalizeCnic, normalizeLicence, normalizePkMobile, normalizePlate, parsePlace, parseSchedule, validatePassword } from "./domain/validation.ts";
import type { BookingStatus, DriverStatus, Role } from "./domain/types.ts";
import { smsFromEnv, type SmsSender } from "./sms.ts";
import { generateVapidKeys, WebPush, type PushMessage } from "./push.ts";
import { routerFromEnv, type Router } from "./routing.ts";
import { randomInt, timingSafeEqual } from "node:crypto";

export const VERSION = "2.3.0";
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

export interface AppOptions {
  dbPath?: string;
  publicDir?: string;
  /** Where one-time codes are sent. Defaults to SMS_PROVIDER from the environment. */
  sms?: SmsSender;
  /** Web Push sender. Defaults to VAPID keys from the environment or, failing that, keys kept in the database. */
  push?: WebPush;
  /**
   * Set when the app runs behind one trusted reverse proxy (Caddy in compose.yaml). The client address is then the
   * last entry of X-Forwarded-For, which the proxy writes. Defaults to TRUST_PROXY=1 in the environment.
   */
  trustProxy?: boolean;
  /** Road routing for fares. Defaults to OSRM at OSRM_URL; without it fares use the straight-line estimate. */
  router?: Router;
}

export const SESSION_COOKIE = "tg_session";

const OTP_MINUTES = 10;
const OTP_MAX_TRIES = 5;

export interface App {
  server: Server;
  store: Store;
  hub: EventHub;
  close(): Promise<void>;
}

type Ctx = { req: IncomingMessage; res: ServerResponse; url: URL; params: string[] };
type Handler = (ctx: Ctx) => Promise<void> | void;

/** VAPID keys come from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY, or are made once and kept in the database. */
function defaultPush(store: Store): WebPush {
  let keys = process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY
    ? { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY }
    : store.setting("vapid") ? JSON.parse(store.setting("vapid")!) : undefined;
  if (!keys) {
    keys = generateVapidKeys();
    store.setSetting("vapid", JSON.stringify(keys));
  }
  return new WebPush(keys, { subject: process.env.VAPID_SUBJECT });
}

export function createApp(opts: AppOptions = {}): App {
  const store = new Store(opts.dbPath ?? ":memory:");
  const hub = new EventHub();
  const publicDir = opts.publicDir ?? join(ROOT, "public");
  const loginLimiter = new RateLimiter(10, 15 * 60_000);
  const sms = opts.sms ?? smsFromEnv();
  const otpPhoneLimiter = new RateLimiter(5, 60 * 60_000); // codes per number per hour
  const otpIpLimiter = new RateLimiter(20, 60 * 60_000); // codes per address per hour
  const push = opts.push ?? defaultPush(store);
  const trustProxy = opts.trustProxy ?? process.env.TRUST_PROXY === "1";
  const router = opts.router ?? routerFromEnv();

  /** The real client address: the socket peer, or the address our own proxy saw. */
  function clientIp(req: IncomingMessage): string {
    if (trustProxy) {
      const xff = req.headers["x-forwarded-for"];
      const last = (Array.isArray(xff) ? xff.join(",") : xff ?? "").split(",").map((v) => v.trim()).filter(Boolean).pop();
      if (last) return last;
    }
    return req.socket.remoteAddress ?? "";
  }

  function isHttps(req: IncomingMessage): boolean {
    return (trustProxy && req.headers["x-forwarded-proto"] === "https") || process.env.NODE_ENV === "production";
  }

  /** Sessions travel in an HttpOnly cookie, so page scripts can never read them. */
  function sessionCookie(req: IncomingMessage, token: string | null): string {
    const attrs = ["Path=/", "HttpOnly", "SameSite=Strict", ...(isHttps(req) ? ["Secure"] : [])];
    return token
      ? [`${SESSION_COOKIE}=${token}`, `Max-Age=${SESSION_DAYS * 86_400}`, ...attrs].join("; ")
      : [`${SESSION_COOKIE}=`, "Max-Age=0", ...attrs].join("; ");
  }

  function readCookie(req: IncomingMessage, name: string): string | null {
    for (const part of (req.headers.cookie ?? "").split(";")) {
      const [k, ...v] = part.trim().split("=");
      if (k === name) return v.join("=") || null;
    }
    return null;
  }

  /** Start a session: cookie for the browser app, token in the body for API clients. */
  function signIn(req: IncomingMessage, res: ServerResponse, status: number, userId: number, user: unknown): void {
    const token = issueSession(userId);
    sendJson(res, status, { token, user }, { "Set-Cookie": sessionCookie(req, token) });
  }

  // ---------- helpers ----------

  /** The session token from the Authorization header (API clients) or the session cookie (the browser app). */
  function bearer(req: IncomingMessage, _url?: URL): { token: string; cookie: boolean } | null {
    const h = req.headers.authorization;
    if (h?.startsWith("Bearer ")) return { token: h.slice(7).trim(), cookie: false };
    const c = readCookie(req, SESSION_COOKIE);
    return c ? { token: c, cookie: true } : null;
  }

  function auth(ctx: Ctx, role?: Role): UserRow {
    const b = bearer(ctx.req, ctx.url);
    // Cookies are sent by the browser on its own, so a cookie-signed change must come from our own pages.
    if (b?.cookie && ctx.req.method !== "GET" && ctx.req.method !== "HEAD") {
      const origin = ctx.req.headers.origin;
      if (origin && new URL(origin).host !== ctx.req.headers.host) throw new HttpError(403, "cross-site request refused");
    }
    const user = b ? store.sessionUser(hashToken(b.token)) : undefined;
    if (!user) throw new HttpError(401, "please sign in");
    if (role && user.role !== role) throw new HttpError(403, `only a ${role} can do this`);
    return user;
  }

  /** Check a one-time code; it can be used once and only for a few tries. */
  function checkOtp(phone: string, purpose: "register" | "reset", code: unknown): void {
    const row = store.otp(phone, purpose);
    if (!row || row.expires_at < Date.now()) throw new HttpError(400, "the code has expired, please ask for a new one");
    if (row.attempts >= OTP_MAX_TRIES) throw new HttpError(429, "too many wrong codes, please ask for a new one");
    const given = hashToken(typeof code === "string" ? code.trim() : "");
    if (!timingSafeEqual(Buffer.from(given), Buffer.from(row.code_hash))) {
      store.otpFailed(phone, purpose);
      throw new HttpError(400, "wrong code");
    }
    store.deleteOtp(phone, purpose);
  }

  function issueSession(userId: number): string {
    const token = newToken();
    store.saveSession(hashToken(token), userId, Date.now() + SESSION_DAYS * 86_400_000);
    return token;
  }

  function publicUser(u: UserRow) {
    const d = u.role === "driver" ? store.driver(u.id) : undefined;
    return {
      id: u.id,
      role: u.role,
      name: u.name,
      phone: u.phone,
      driver: d
        ? {
            vehicleType: d.vehicle_type,
            plate: d.plate,
            online: d.online === 1,
            status: d.status,
            reviewNote: d.status === "verified" ? null : d.review_note,
            stats: store.driverStats(u.id),
          }
        : undefined,
    };
  }

  function bookingFor(b: BookingRow, viewer: UserRow) {
    const showContact = isActive(b.status) && b.driver_id !== null;
    let counterpart: Record<string, unknown> | null = null;
    if (viewer.role === "customer" && b.driver_id) {
      const u = store.userById(b.driver_id);
      const d = store.driver(b.driver_id);
      const stats = store.driverStats(b.driver_id);
      counterpart = {
        name: u?.name,
        phone: showContact ? u?.phone : undefined,
        plate: d?.plate,
        vehicleType: d?.vehicle_type,
        rating: stats.rating === null ? null : Math.round(stats.rating * 10) / 10,
        trips: stats.trips,
        location: showContact && d?.lat != null && d?.lng != null ? { lat: d.lat, lng: d.lng, at: d.location_updated_at } : null,
      };
    } else if (viewer.role === "driver") {
      const u = store.userById(b.customer_id);
      counterpart = { name: u?.name, phone: showContact && b.driver_id === viewer.id ? u?.phone : undefined };
    }
    return {
      id: b.id,
      status: b.status,
      vehicleType: b.vehicle_type,
      pickup: { lat: b.pickup_lat, lng: b.pickup_lng, address: b.pickup_address },
      dropoff: { lat: b.dropoff_lat, lng: b.dropoff_lng, address: b.dropoff_address },
      helpers: b.helpers,
      notes: b.notes,
      scheduledAt: b.scheduled_at,
      fare: JSON.parse(b.fare_json),
      fareTotal: b.fare_total,
      distanceKm: b.distance_km,
      createdAt: b.created_at,
      updatedAt: b.updated_at,
      cancelledBy: b.cancelled_by,
      rating: b.rating,
      ratingComment: b.rating_comment,
      events: store.events(b.id),
      counterpart,
    };
  }

  function partyBooking(id: number, user: UserRow): BookingRow {
    const b = store.booking(id);
    if (!b || (b.customer_id !== user.id && b.driver_id !== user.id)) throw new HttpError(404, "booking not found");
    return b;
  }

  /** A driver may take work only once verified by an operator and while not suspended. */
  function requireVerified(userId: number): void {
    const d = store.driver(userId)!;
    if (d.status === "pending") throw new HttpError(403, "your account is waiting for verification by the TransGoods office");
    if (d.status === "suspended") throw new HttpError(403, "your account is suspended, please contact the TransGoods office");
  }

  function operatorBooking(b: BookingRow & { customer_name?: string; driver_name?: string | null }) {
    return {
      id: b.id,
      status: b.status,
      vehicleType: b.vehicle_type,
      pickup: b.pickup_address,
      dropoff: b.dropoff_address,
      fareTotal: b.fare_total,
      distanceKm: b.distance_km,
      helpers: b.helpers,
      scheduledAt: b.scheduled_at,
      createdAt: b.created_at,
      updatedAt: b.updated_at,
      cancelledBy: b.cancelled_by,
      rating: b.rating,
      customer: b.customer_name ?? store.userById(b.customer_id)?.name,
      driver: b.driver_name ?? (b.driver_id ? store.userById(b.driver_id)?.name : null),
      events: store.events(b.id),
    };
  }

  function onlineDriversFor(vehicleType: string): number[] {
    return store.allDrivers().filter((d) => d.online === 1 && d.vehicle_type === vehicleType).map((d) => d.user_id);
  }

  /** Phone notifications; never block or fail the request that caused them. */
  function notify(userIds: number[], msg: PushMessage): void {
    for (const sub of store.pushSubscriptions(userIds)) {
      push.send(sub, msg).then((r) => r === "gone" && store.deletePushSubscription(sub.endpoint), () => {});
    }
  }

  const route_ = (b: BookingRow) => `${b.pickup_address.split(",")[0]} → ${b.dropoff_address.split(",")[0]}`;

  function pushBooking(b: BookingRow): void {
    const fresh = store.booking(b.id)!;
    const customer = store.userById(fresh.customer_id)!;
    hub.send(fresh.customer_id, "booking", bookingFor(fresh, customer));
    if (fresh.driver_id) {
      const driver = store.userById(fresh.driver_id)!;
      hub.send(fresh.driver_id, "booking", bookingFor(fresh, driver));
    }
    const driverName = fresh.driver_id ? store.userById(fresh.driver_id)?.name : undefined;
    const forCustomer: Partial<Record<string, string>> = {
      accepted: `${driverName ?? "Your driver"} is on the way.`,
      arrived: `${driverName ?? "Your driver"} has arrived at the pickup.`,
      in_transit: "Your goods are on the way.",
      delivered: "Delivered. Please pay the driver and rate the trip.",
    };
    const tag = `booking-${fresh.id}`;
    if (forCustomer[fresh.status]) notify([fresh.customer_id], { title: "TransGoods", body: forCustomer[fresh.status]!, tag });
    if (fresh.status === "cancelled") {
      const body = `Booking cancelled: ${route_(fresh)}`;
      if (fresh.cancelled_by !== "customer") notify([fresh.customer_id], { title: "TransGoods", body, tag });
      if (fresh.driver_id && fresh.cancelled_by !== "driver") notify([fresh.driver_id], { title: "TransGoods", body, tag });
    }
  }

  function bookingId(ctx: Ctx): number {
    const id = Number(ctx.params[0]);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "invalid booking id");
    return id;
  }

  // ---------- routes ----------

  const routes: Array<[string, RegExp, Handler]> = [];
  const route = (method: string, pattern: string, h: Handler) =>
    routes.push([method, new RegExp("^" + pattern.replace(/:id/g, "(\\d+)") + "$"), h]);

  route("GET", "/api/health", ({ res }) => sendJson(res, 200, { ok: true, version: VERSION }));

  route("GET", "/api/config", ({ res }) =>
    sendJson(res, 200, { version: VERSION, currency: "PKR", vehicles: VEHICLE_TYPES.map((t) => VEHICLES[t]), helperFee: HELPER_FEE, maxHelpers: MAX_HELPERS }),
  );

  // A 6-digit code by SMS proves the number belongs to the person signing up or resetting a password.
  route("POST", "/api/auth/otp", async ({ req, res }) => {
    const body = await readJson(req);
    const phone = normalizePkMobile(body.phone);
    if (!phone) throw new HttpError(400, "enter a Pakistani mobile number, e.g. 0300 1234567");
    const purpose = body.purpose === "reset" ? "reset" : "register";
    const user = store.userByPhone(phone);
    if (purpose === "register" && user) throw new HttpError(409, "this mobile number is already registered");
    const last = store.otp(phone, purpose);
    if (last && Date.now() - last.created_at < 60_000) throw new HttpError(429, "please wait a minute before asking for another code");
    if (!otpIpLimiter.allow(clientIp(req)) || !otpPhoneLimiter.allow(phone)) {
      throw new HttpError(429, "too many codes asked for, please try again later");
    }
    // For a reset of an unknown number say nothing different, so numbers cannot be probed.
    if (purpose === "register" || user) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      store.saveOtp(phone, purpose, hashToken(code), Date.now() + OTP_MINUTES * 60_000);
      try {
        await sms.send(phone, `TransGoods code: ${code}. It expires in ${OTP_MINUTES} minutes. Do not share it.`);
      } catch (err) {
        store.deleteOtp(phone, purpose);
        console.error(err);
        throw new HttpError(503, "the code could not be sent, please try again");
      }
    }
    sendJson(res, 200, { sent: true, expiresInMinutes: OTP_MINUTES });
  });

  route("POST", "/api/auth/reset", async ({ req, res }) => {
    const body = await readJson(req);
    const phone = normalizePkMobile(body.phone);
    if (!phone) throw new HttpError(400, "enter a Pakistani mobile number, e.g. 0300 1234567");
    const pwError = validatePassword(body.password);
    if (pwError) throw new HttpError(400, pwError);
    const user = store.userByPhone(phone);
    if (!user) throw new HttpError(400, "the code has expired, please ask for a new one");
    checkOtp(phone, "reset", body.code);
    store.setPassword(user.id, hashPassword(body.password as string));
    signIn(req, res, 200, user.id, publicUser(store.userById(user.id)!));
  });

  route("POST", "/api/auth/register", async ({ req, res }) => {
    const body = await readJson(req);
    const role = body.role;
    if (role !== "customer" && role !== "driver") throw new HttpError(400, "role must be customer or driver");
    const name = cleanText(body.name, 60);
    if (name.length < 2) throw new HttpError(400, "please enter your name");
    const phone = normalizePkMobile(body.phone);
    if (!phone) throw new HttpError(400, "enter a Pakistani mobile number, e.g. 0300 1234567");
    const pwError = validatePassword(body.password);
    if (pwError) throw new HttpError(400, pwError);
    let driver: { vehicleType: (typeof VEHICLE_TYPES)[number]; plate: string; cnic: string; licenceNo: string } | undefined;
    if (role === "driver") {
      if (!isVehicleType(body.vehicleType)) throw new HttpError(400, "choose your vehicle type");
      const plate = normalizePlate(body.plate);
      if (!plate) throw new HttpError(400, "enter the vehicle number plate, e.g. FDA-1234");
      const cnic = normalizeCnic(body.cnic);
      if (!cnic) throw new HttpError(400, "enter your 13-digit CNIC, e.g. 33100-1234567-1");
      const licenceNo = normalizeLicence(body.licenceNo);
      if (!licenceNo) throw new HttpError(400, "enter your driving licence number");
      driver = { vehicleType: body.vehicleType, plate, cnic, licenceNo };
    }
    if (store.userByPhone(phone)) throw new HttpError(409, "this mobile number is already registered");
    checkOtp(phone, "register", body.code);
    const id = store.createUser({ role, name, phone, passwordHash: hashPassword(body.password as string) }, driver);
    signIn(req, res, 201, id, publicUser(store.userById(id)!));
  });

  route("POST", "/api/auth/login", async ({ req, res }) => {
    const body = await readJson(req);
    const phone = normalizePkMobile(body.phone);
    const key = `${clientIp(req)}|${phone ?? ""}`;
    if (!loginLimiter.allow(key)) throw new HttpError(429, "too many attempts, please wait 15 minutes");
    const user = phone ? store.userByPhone(phone) : undefined;
    if (!user || typeof body.password !== "string" || !verifyPassword(body.password, user.password_hash)) {
      throw new HttpError(401, "wrong mobile number or password");
    }
    signIn(req, res, 200, user.id, publicUser(user));
  });

  route("POST", "/api/auth/logout", (ctx) => {
    auth(ctx);
    store.deleteSession(hashToken(bearer(ctx.req, ctx.url)!.token));
    sendJson(ctx.res, 200, { ok: true }, { "Set-Cookie": sessionCookie(ctx.req, null) });
  });

  route("GET", "/api/me", (ctx) => sendJson(ctx.res, 200, { user: publicUser(auth(ctx)) }));

  route("POST", "/api/quote", async (ctx) => {
    auth(ctx);
    const body = await readJson(ctx.req);
    if (!isValidPoint(body.pickup) || !isValidPoint(body.dropoff)) throw new HttpError(400, "pickup and drop-off locations are required");
    const helpers = body.helpers === undefined ? 0 : Number(body.helpers);
    const sched = parseSchedule(body.scheduledAt);
    if (!sched.ok) throw new HttpError(400, sched.error);
    const when = new Date(sched.at ?? Date.now());
    const road = await router.route(body.pickup as never, body.dropoff as never);
    let quotes;
    try {
      quotes = VEHICLE_TYPES.map((t) => quoteFare(t, body.pickup as never, body.dropoff as never, helpers, when, road));
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
    sendJson(ctx.res, 200, { quotes, route: road ? { source: "road", geometry: road.geometry } : { source: "estimate", geometry: [] } });
  });

  route("GET", "/api/drivers/nearby", (ctx) => {
    auth(ctx, "customer");
    const at = { lat: Number(ctx.url.searchParams.get("lat")), lng: Number(ctx.url.searchParams.get("lng")) };
    if (!isValidPoint(at)) throw new HttpError(400, "lat and lng are required");
    const v = ctx.url.searchParams.get("vehicle");
    const list = nearbyDrivers(
      store.allDrivers().map((d) => ({
        id: d.user_id,
        vehicleType: d.vehicle_type,
        online: d.online === 1,
        busy: d.busy === 1,
        location: d.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng } : null,
        locationUpdatedAt: d.location_updated_at,
        rating: d.rating,
      })),
      at,
      isVehicleType(v) ? v : null,
    );
    // Positions are rounded to about 100 m so customers cannot track a driver who is not theirs.
    sendJson(ctx.res, 200, {
      drivers: list.slice(0, 30).map((d) => ({
        vehicleType: d.vehicleType,
        lat: Math.round(d.location!.lat * 1000) / 1000,
        lng: Math.round(d.location!.lng * 1000) / 1000,
        distanceKm: d.distanceKm,
      })),
    });
  });

  route("POST", "/api/bookings", async (ctx) => {
    const user = auth(ctx, "customer");
    if (store.activeBookingForCustomer(user.id)) throw new HttpError(409, "you already have an active booking");
    const body = await readJson(ctx.req);
    if (!isVehicleType(body.vehicleType)) throw new HttpError(400, "choose a vehicle type");
    const pickup = parsePlace(body.pickup);
    const dropoff = parsePlace(body.dropoff);
    if (!pickup || !dropoff) throw new HttpError(400, "pickup and drop-off locations are required");
    const helpers = body.helpers === undefined ? 0 : Number(body.helpers);
    const sched = parseSchedule(body.scheduledAt);
    if (!sched.ok) throw new HttpError(400, sched.error);
    const road = await router.route(pickup, dropoff);
    let fare;
    try {
      fare = quoteFare(body.vehicleType, pickup, dropoff, helpers, new Date(sched.at ?? Date.now()), road);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
    if (fare.distanceKm < 0.2) throw new HttpError(400, "pickup and drop-off are the same place");
    if (fare.distanceKm > 300) throw new HttpError(400, "this service covers trips up to 300 km");
    // The fare is always calculated on the server, so the price cannot be changed by the app.
    const id = store.createBooking({
      customerId: user.id,
      vehicleType: body.vehicleType,
      pickup,
      dropoff,
      helpers,
      notes: cleanText(body.notes, 300),
      scheduledAt: sched.at,
      fare,
    });
    const b = store.booking(id)!;
    hub.sendMany(onlineDriversFor(b.vehicle_type), "requests_changed", { reason: "new" });
    notify(onlineDriversFor(b.vehicle_type), {
      title: "New job",
      body: `${VEHICLES[b.vehicle_type].name} · Rs ${b.fare_total.toLocaleString("en-PK")} · ${route_(b)}`,
      tag: "new-jobs",
    });
    sendJson(ctx.res, 201, { booking: bookingFor(b, user) });
  });

  route("GET", "/api/bookings/active", (ctx) => {
    const user = auth(ctx);
    if (user.role === "operator") return sendJson(ctx.res, 200, { booking: null });
    const b = user.role === "customer" ? store.activeBookingForCustomer(user.id) : store.activeBookingForDriver(user.id);
    sendJson(ctx.res, 200, { booking: b ? bookingFor(b, user) : null });
  });

  route("GET", "/api/bookings/history", (ctx) => {
    const user = auth(ctx);
    if (user.role === "operator") throw new HttpError(403, "use the operator booking list");
    sendJson(ctx.res, 200, { bookings: store.history(user.id, user.role).map((b) => bookingFor(b, user)) });
  });

  route("GET", "/api/bookings/:id", (ctx) => {
    const user = auth(ctx);
    sendJson(ctx.res, 200, { booking: bookingFor(partyBooking(bookingId(ctx), user), user) });
  });

  route("POST", "/api/bookings/:id/cancel", (ctx) => {
    const user = auth(ctx);
    const id = bookingId(ctx);
    const b = store.booking(id);
    // A driver may see an open request before accepting it, but may only cancel one assigned to them.
    if (!b || (b.customer_id !== user.id && b.driver_id !== user.id)) throw new HttpError(404, "booking not found");
    if (!canTransition(b.status, "cancelled", user.role)) throw new HttpError(409, `a booking that is ${b.status.replace("_", " ")} cannot be cancelled`);
    if (!store.setStatus(id, b.status, "cancelled", user.role)) throw new HttpError(409, "the booking changed, please refresh");
    const fresh = store.booking(id)!;
    pushBooking(fresh);
    if (b.status === "requested") hub.sendMany(onlineDriversFor(b.vehicle_type), "requests_changed", { reason: "cancelled" });
    sendJson(ctx.res, 200, { booking: bookingFor(fresh, user) });
  });

  route("POST", "/api/bookings/:id/rate", async (ctx) => {
    const user = auth(ctx, "customer");
    const b = partyBooking(bookingId(ctx), user);
    const body = await readJson(ctx.req);
    const rating = Number(body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, "rating must be 1 to 5 stars");
    if (b.status !== "delivered") throw new HttpError(409, "you can rate only a delivered booking");
    if (!store.rate(b.id, rating, cleanText(body.comment, 300))) throw new HttpError(409, "this booking is already rated");
    const fresh = store.booking(b.id)!;
    pushBooking(fresh);
    sendJson(ctx.res, 200, { booking: bookingFor(fresh, user) });
  });

  route("POST", "/api/driver/online", async (ctx) => {
    const user = auth(ctx, "driver");
    const body = await readJson(ctx.req);
    if (body.online === true) requireVerified(user.id);
    store.setOnline(user.id, body.online === true);
    sendJson(ctx.res, 200, { user: publicUser(user) });
  });

  route("POST", "/api/driver/location", async (ctx) => {
    const user = auth(ctx, "driver");
    const body = await readJson(ctx.req);
    if (!isValidPoint(body)) throw new HttpError(400, "lat and lng are required");
    const { lat, lng } = body as { lat: number; lng: number };
    store.setLocation(user.id, lat, lng);
    const active = store.activeBookingForDriver(user.id);
    if (active) hub.send(active.customer_id, "driver_location", { bookingId: active.id, lat, lng, at: Date.now() });
    sendJson(ctx.res, 200, { ok: true });
  });

  route("GET", "/api/driver/requests", (ctx) => {
    const user = auth(ctx, "driver");
    const d = store.driver(user.id)!;
    const location = d.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng } : null;
    const rows = store.openRequests(d.vehicle_type);
    const byId = new Map(rows.map((b) => [b.id, b]));
    const ranked = requestsForDriver(
      rows.map((b) => ({ id: b.id, vehicleType: b.vehicle_type, pickup: { lat: b.pickup_lat, lng: b.pickup_lng } })),
      { vehicleType: d.vehicle_type, location },
    );
    const requests = ranked.map((r) => ({ ...bookingFor(byId.get(r.id)!, user), distanceToPickupKm: r.distanceKm }));
    sendJson(ctx.res, 200, { online: d.online === 1, located: location !== null, requests });
  });

  route("POST", "/api/bookings/:id/accept", (ctx) => {
    const user = auth(ctx, "driver");
    const id = bookingId(ctx);
    const b = store.booking(id);
    const d = store.driver(user.id)!;
    if (!b) throw new HttpError(404, "booking not found");
    requireVerified(user.id);
    if (d.online !== 1) throw new HttpError(409, "go online before accepting a job");
    if (b.vehicle_type !== d.vehicle_type) throw new HttpError(409, "this job needs a different vehicle type");
    if (!store.acceptBooking(id, user.id)) throw new HttpError(409, "this job was taken by another driver or you already have an active job");
    const fresh = store.booking(id)!;
    pushBooking(fresh);
    hub.sendMany(onlineDriversFor(fresh.vehicle_type).filter((x) => x !== user.id), "requests_changed", { reason: "taken" });
    sendJson(ctx.res, 200, { booking: bookingFor(fresh, user) });
  });

  route("POST", "/api/bookings/:id/status", async (ctx) => {
    const user = auth(ctx, "driver");
    const b = partyBooking(bookingId(ctx), user);
    const body = await readJson(ctx.req);
    const to = body.status;
    if (!isBookingStatus(to) || to === "cancelled") throw new HttpError(400, "invalid status");
    if (b.driver_id !== user.id || !canTransition(b.status, to, "driver")) {
      throw new HttpError(409, `cannot move from ${b.status} to ${to}`);
    }
    if (!store.setStatus(b.id, b.status, to, "driver")) throw new HttpError(409, "the booking changed, please refresh");
    const fresh = store.booking(b.id)!;
    pushBooking(fresh);
    sendJson(ctx.res, 200, { booking: bookingFor(fresh, user) });
  });

  // ---------- operator (TransGoods office) ----------

  route("GET", "/api/admin/overview", (ctx) => {
    auth(ctx, "operator");
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    sendJson(ctx.res, 200, { today: store.overview(start.getTime()), last7Days: store.overview(Date.now() - 7 * 86_400_000) });
  });

  route("GET", "/api/admin/drivers", (ctx) => {
    auth(ctx, "operator");
    const st = ctx.url.searchParams.get("status");
    if (st && !["pending", "verified", "suspended"].includes(st)) throw new HttpError(400, "status must be pending, verified or suspended");
    sendJson(ctx.res, 200, {
      drivers: store.listDrivers((st as DriverStatus) || undefined).map((d) => ({
        id: d.user_id,
        name: d.name,
        phone: d.phone,
        vehicleType: d.vehicle_type,
        plate: d.plate,
        cnic: d.cnic,
        licenceNo: d.licence_no,
        status: d.status,
        online: d.online === 1,
        busy: d.busy === 1,
        trips: d.trips,
        rating: d.rating === null ? null : Math.round(d.rating * 10) / 10,
        registeredAt: d.created_at,
        reviewedAt: d.reviewed_at,
        reviewNote: d.review_note,
      })),
    });
  });

  for (const [action, status] of [["verify", "verified"], ["suspend", "suspended"]] as const) {
    route("POST", `/api/admin/drivers/:id/${action}`, async (ctx) => {
      const op = auth(ctx, "operator");
      const id = Number(ctx.params[0]);
      const body = await readJson(ctx.req);
      const note = cleanText(body.note, 200);
      if (status === "suspended" && note.length < 3) throw new HttpError(400, "give a reason for the suspension");
      if (!store.driver(id)) throw new HttpError(404, "driver not found");
      if (status === "suspended" && store.activeBookingForDriver(id)) {
        throw new HttpError(409, "this driver has a trip in progress; cancel or finish it first");
      }
      store.setDriverStatus(id, status, op.id, note);
      hub.send(id, "account", { status, note });
      sendJson(ctx.res, 200, { driver: publicUser(store.userById(id)!).driver });
    });
  }

  route("GET", "/api/admin/bookings", (ctx) => {
    auth(ctx, "operator");
    const st = ctx.url.searchParams.get("status");
    if (st && !isBookingStatus(st)) throw new HttpError(400, "unknown status");
    const limit = Math.min(Math.max(Number(ctx.url.searchParams.get("limit") ?? 100) || 100, 1), 500);
    sendJson(ctx.res, 200, { bookings: store.recentBookings((st as BookingStatus) || null, limit).map(operatorBooking) });
  });

  route("POST", "/api/admin/bookings/:id/cancel", async (ctx) => {
    auth(ctx, "operator");
    const id = bookingId(ctx);
    const b = store.booking(id);
    if (!b) throw new HttpError(404, "booking not found");
    const body = await readJson(ctx.req);
    if (cleanText(body.reason, 200).length < 3) throw new HttpError(400, "give a reason for cancelling");
    if (!canTransition(b.status, "cancelled", "operator")) throw new HttpError(409, `a booking that is ${b.status.replace("_", " ")} cannot be cancelled`);
    if (!store.setStatus(id, b.status, "cancelled", "operator")) throw new HttpError(409, "the booking changed, please refresh");
    const fresh = store.booking(id)!;
    pushBooking(fresh);
    if (b.status === "requested") hub.sendMany(onlineDriversFor(b.vehicle_type), "requests_changed", { reason: "cancelled" });
    sendJson(ctx.res, 200, { booking: operatorBooking(fresh) });
  });

  // ---------- phone notifications ----------

  route("GET", "/api/push/key", ({ res }) => sendJson(res, 200, { publicKey: push.publicKey }));

  route("POST", "/api/push/subscribe", async (ctx) => {
    const user = auth(ctx);
    const body = await readJson(ctx.req);
    const keys = (body.keys ?? {}) as Record<string, unknown>;
    const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
    const b64 = (v: unknown, len: number) => typeof v === "string" && /^[A-Za-z0-9_-]+=*$/.test(v) && Buffer.from(v, "base64url").length === len;
    if (endpoint.length > 1000 || !push.accepts(endpoint)) throw new HttpError(400, "unsupported push service");
    if (!b64(keys.p256dh, 65) || !b64(keys.auth, 16)) throw new HttpError(400, "invalid push keys");
    store.savePushSubscription(user.id, { endpoint, p256dh: keys.p256dh as string, auth: keys.auth as string });
    sendJson(ctx.res, 201, { subscribed: true });
  });

  route("POST", "/api/push/unsubscribe", async (ctx) => {
    const user = auth(ctx);
    const body = await readJson(ctx.req);
    if (typeof body.endpoint === "string") store.deletePushSubscription(body.endpoint, user.id);
    sendJson(ctx.res, 200, { subscribed: false });
  });

  route("GET", "/api/events", (ctx) => {
    const user = auth(ctx);
    openEventStream(ctx.res);
    hub.add(user.id, ctx.res);
    ctx.res.write(`event: hello\ndata: ${JSON.stringify({ userId: user.id })}\n\n`);
  });

  // ---------- server ----------

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (url.pathname.startsWith("/api/")) {
        for (const [method, re, handler] of routes) {
          const m = re.exec(url.pathname);
          if (m && method === req.method) {
            await handler({ req, res, url, params: m.slice(1) });
            return;
          }
        }
        throw new HttpError(404, "not found");
      }
      if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method not allowed");
      await serveStatic(publicDir, url.pathname, res);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? "something went wrong" : (err as Error).message });
      else res.end();
    }
  });

  return {
    server,
    store,
    hub,
    close: () =>
      new Promise<void>((resolve) => {
        hub.close();
        server.close(() => {
          store.close();
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

// Start the server when run directly: `npm start`.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 3000);
  const dbPath = process.env.DB_PATH ?? join(ROOT, "data", "transgoods.db");
  const { mkdirSync } = await import("node:fs");
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const app = createApp({ dbPath });
  app.server.listen(port, () => console.log(`TransGoods ${VERSION} running on http://localhost:${port}`));
  if (process.env.NODE_ENV === "production" && (process.env.SMS_PROVIDER ?? "console") === "console") {
    console.warn("Warning: SMS_PROVIDER is not set, so sign-up codes are only printed in this log. Set SMS_PROVIDER=webhook for real use.");
  }
  const stopBackups = process.env.BACKUP_DIR ? (await import("./backup.ts")).scheduleBackups(app.store, process.env.BACKUP_DIR) : () => {};
  const stop = () => {
    stopBackups();
    app.close().then(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
