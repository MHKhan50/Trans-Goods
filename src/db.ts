import { DatabaseSync } from "node:sqlite";
import type { BookingStatus, DriverStatus, FareQuote, Place, Role, VehicleType } from "./domain/types.ts";

export interface UserRow {
  id: number;
  role: Role;
  name: string;
  phone: string;
  password_hash: string;
  created_at: number;
}

export interface DriverRow {
  user_id: number;
  vehicle_type: VehicleType;
  plate: string;
  online: number;
  lat: number | null;
  lng: number | null;
  location_updated_at: number | null;
  cnic: string | null;
  licence_no: string | null;
  status: DriverStatus;
  reviewed_at: number | null;
  reviewed_by: number | null;
  review_note: string | null;
}

export interface BookingRow {
  id: number;
  customer_id: number;
  driver_id: number | null;
  vehicle_type: VehicleType;
  pickup_lat: number;
  pickup_lng: number;
  pickup_address: string;
  dropoff_lat: number;
  dropoff_lng: number;
  dropoff_address: string;
  helpers: number;
  notes: string;
  scheduled_at: number | null;
  status: BookingStatus;
  fare_total: number;
  fare_json: string;
  distance_km: number;
  created_at: number;
  updated_at: number;
  cancelled_by: Role | null;
  rating: number | null;
  rating_comment: string | null;
}

const SCHEMA = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('customer','driver','operator')),
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS drivers (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type TEXT NOT NULL,
  plate TEXT NOT NULL,
  online INTEGER NOT NULL DEFAULT 0,
  lat REAL,
  lng REAL,
  location_updated_at INTEGER,
  cnic TEXT,
  licence_no TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','suspended')),
  reviewed_at INTEGER,
  reviewed_by INTEGER REFERENCES users(id),
  review_note TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS otp_codes (
  phone TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register','reset')),
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (phone, purpose)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES users(id),
  driver_id INTEGER REFERENCES users(id),
  vehicle_type TEXT NOT NULL,
  pickup_lat REAL NOT NULL, pickup_lng REAL NOT NULL, pickup_address TEXT NOT NULL,
  dropoff_lat REAL NOT NULL, dropoff_lng REAL NOT NULL, dropoff_address TEXT NOT NULL,
  helpers INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  scheduled_at INTEGER,
  status TEXT NOT NULL,
  fare_total INTEGER NOT NULL,
  fare_json TEXT NOT NULL,
  distance_km REAL NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  cancelled_by TEXT,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  rating_comment TEXT
);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status, vehicle_type);
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_bookings_driver ON bookings(driver_id, created_at);

CREATE TABLE IF NOT EXISTS booking_events (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  by_role TEXT NOT NULL,
  at INTEGER NOT NULL
);
`;

export class Store {
  readonly db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
    this.migrate();
  }

  /**
   * Bring a version 2.0.0 database up to date: allow the operator role and add driver verification. Drivers who
   * were already registered stay verified, so an upgrade does not take anyone off the road.
   */
  private migrate(): void {
    const usersSql = (this.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'users'").get() as { sql: string }).sql;
    if (!usersSql.includes("'operator'")) {
      this.db.exec("PRAGMA foreign_keys = OFF");
      this.db.exec(`BEGIN;
        CREATE TABLE users_new (
          id INTEGER PRIMARY KEY,
          role TEXT NOT NULL CHECK (role IN ('customer','driver','operator')),
          name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
        INSERT INTO users_new SELECT id, role, name, phone, password_hash, created_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;
        COMMIT;`);
      this.db.exec("PRAGMA foreign_keys = ON");
    }
    const cols = (this.db.prepare("PRAGMA table_info(drivers)").all() as Array<{ name: string }>).map((c) => c.name);
    if (!cols.includes("status")) {
      this.db.exec(`BEGIN;
        ALTER TABLE drivers ADD COLUMN cnic TEXT;
        ALTER TABLE drivers ADD COLUMN licence_no TEXT;
        ALTER TABLE drivers ADD COLUMN status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','suspended'));
        ALTER TABLE drivers ADD COLUMN reviewed_at INTEGER;
        ALTER TABLE drivers ADD COLUMN reviewed_by INTEGER REFERENCES users(id);
        ALTER TABLE drivers ADD COLUMN review_note TEXT;
        UPDATE drivers SET status = 'verified', review_note = 'verified before driver checks were added';
        COMMIT;`);
    }
  }

  close(): void {
    this.db.close();
  }

  /** Run `fn` inside one SQLite transaction. */
  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /** Write a consistent copy of the whole database to `file` while the app keeps running. */
  backupTo(file: string): void {
    this.db.prepare("VACUUM INTO ?").run(file);
  }

  // ---------- settings and push subscriptions ----------

  setting(key: string): string | undefined {
    return (this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(key, value);
  }

  savePushSubscription(userId: number, s: { endpoint: string; p256dh: string; auth: string }): void {
    this.db
      .prepare("INSERT OR REPLACE INTO push_subscriptions (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(s.endpoint, userId, s.p256dh, s.auth, Date.now());
  }

  pushSubscriptions(userIds: number[]): Array<{ endpoint: string; user_id: number; p256dh: string; auth: string }> {
    if (userIds.length === 0) return [];
    return this.db
      .prepare(`SELECT endpoint, user_id, p256dh, auth FROM push_subscriptions WHERE user_id IN (${userIds.map(() => "?").join(",")})`)
      .all(...userIds) as never;
  }

  deletePushSubscription(endpoint: string, userId?: number): void {
    if (userId === undefined) this.db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
    else this.db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").run(endpoint, userId);
  }

  // ---------- one-time codes ----------

  saveOtp(phone: string, purpose: "register" | "reset", codeHash: string, expiresAt: number): void {
    this.db.prepare("DELETE FROM otp_codes WHERE expires_at < ?").run(Date.now());
    this.db
      .prepare("INSERT OR REPLACE INTO otp_codes (phone, purpose, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, ?, 0, ?)")
      .run(phone, purpose, codeHash, expiresAt, Date.now());
  }

  otp(phone: string, purpose: "register" | "reset"): { code_hash: string; expires_at: number; attempts: number; created_at: number } | undefined {
    return this.db.prepare("SELECT * FROM otp_codes WHERE phone = ? AND purpose = ?").get(phone, purpose) as never;
  }

  otpFailed(phone: string, purpose: "register" | "reset"): void {
    this.db.prepare("UPDATE otp_codes SET attempts = attempts + 1 WHERE phone = ? AND purpose = ?").run(phone, purpose);
  }

  deleteOtp(phone: string, purpose: "register" | "reset"): void {
    this.db.prepare("DELETE FROM otp_codes WHERE phone = ? AND purpose = ?").run(phone, purpose);
  }

  setPassword(userId: number, passwordHash: string): void {
    this.tx(() => {
      this.db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, userId);
      this.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId); // sign out everywhere
    });
  }

  // ---------- users and sessions ----------

  createUser(
    u: { role: Role; name: string; phone: string; passwordHash: string },
    driver?: { vehicleType: VehicleType; plate: string; cnic?: string; licenceNo?: string },
  ): number {
    return this.tx(() => {
      const res = this.db
        .prepare("INSERT INTO users (role, name, phone, password_hash, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(u.role, u.name, u.phone, u.passwordHash, Date.now());
      const id = Number(res.lastInsertRowid);
      if (u.role === "driver" && driver) {
        this.db
          .prepare("INSERT INTO drivers (user_id, vehicle_type, plate, cnic, licence_no) VALUES (?, ?, ?, ?, ?)")
          .run(id, driver.vehicleType, driver.plate, driver.cnic ?? null, driver.licenceNo ?? null);
      }
      return id;
    });
  }

  userByPhone(phone: string): UserRow | undefined {
    return this.db.prepare("SELECT * FROM users WHERE phone = ?").get(phone) as UserRow | undefined;
  }

  userById(id: number): UserRow | undefined {
    return this.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
  }

  saveSession(tokenHash: string, userId: number, expiresAt: number): void {
    this.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
    this.db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(tokenHash, userId, expiresAt);
  }

  sessionUser(tokenHash: string): UserRow | undefined {
    return this.db
      .prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?")
      .get(tokenHash, Date.now()) as UserRow | undefined;
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
  }

  // ---------- drivers ----------

  driver(userId: number): DriverRow | undefined {
    return this.db.prepare("SELECT * FROM drivers WHERE user_id = ?").get(userId) as DriverRow | undefined;
  }

  allDrivers(): Array<DriverRow & { busy: number; rating: number | null }> {
    return this.db
      .prepare(
        `SELECT d.*,
           EXISTS (SELECT 1 FROM bookings b WHERE b.driver_id = d.user_id
                   AND b.status IN ('accepted','arrived','loading','in_transit')) AS busy,
           (SELECT AVG(rating) FROM bookings b WHERE b.driver_id = d.user_id AND rating IS NOT NULL) AS rating
         FROM drivers d`,
      )
      .all() as Array<DriverRow & { busy: number; rating: number | null }>;
  }

  /** Operator decision on a driver. A suspended driver is taken offline at once. */
  setDriverStatus(userId: number, status: DriverStatus, operatorId: number, note: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE drivers SET status = ?, reviewed_at = ?, reviewed_by = ?, review_note = ?,
           online = CASE WHEN ? = 'verified' THEN online ELSE 0 END
         WHERE user_id = ?`,
      )
      .run(status, Date.now(), operatorId, note, status, userId);
    return Number(res.changes) === 1;
  }

  /** Drivers with their account details and delivery record, newest first, for the operator. */
  listDrivers(status?: DriverStatus): Array<DriverRow & { name: string; phone: string; created_at: number; trips: number; rating: number | null; busy: number }> {
    return this.db
      .prepare(
        `SELECT d.*, u.name, u.phone, u.created_at,
           (SELECT COUNT(*) FROM bookings b WHERE b.driver_id = d.user_id AND b.status = 'delivered') AS trips,
           (SELECT AVG(rating) FROM bookings b WHERE b.driver_id = d.user_id AND rating IS NOT NULL) AS rating,
           EXISTS (SELECT 1 FROM bookings b WHERE b.driver_id = d.user_id
                   AND b.status IN ('accepted','arrived','loading','in_transit')) AS busy
         FROM drivers d JOIN users u ON u.id = d.user_id
         WHERE (? IS NULL OR d.status = ?)
         ORDER BY CASE d.status WHEN 'pending' THEN 0 WHEN 'verified' THEN 1 ELSE 2 END, u.created_at DESC`,
      )
      .all(status ?? null, status ?? null) as never;
  }

  /** Recent bookings across the service, for the operator. */
  recentBookings(status: BookingStatus | null, limit = 100): Array<BookingRow & { customer_name: string; driver_name: string | null }> {
    return this.db
      .prepare(
        `SELECT b.*, c.name AS customer_name, dr.name AS driver_name
         FROM bookings b JOIN users c ON c.id = b.customer_id LEFT JOIN users dr ON dr.id = b.driver_id
         WHERE (? IS NULL OR b.status = ?)
         ORDER BY b.created_at DESC LIMIT ?`,
      )
      .all(status, status, limit) as never;
  }

  /** Service totals since `since` (ms): bookings by status, delivered fares and driver counts. */
  overview(since: number): {
    bookings: Record<string, number>;
    deliveredFares: number;
    customers: number;
    drivers: { pending: number; verified: number; suspended: number; online: number };
  } {
    const bookings: Record<string, number> = {};
    for (const r of this.db.prepare("SELECT status, COUNT(*) AS n FROM bookings WHERE created_at >= ? GROUP BY status").all(since) as Array<{ status: string; n: number }>) {
      bookings[r.status] = r.n;
    }
    const fares = this.db
      .prepare("SELECT COALESCE(SUM(fare_total), 0) AS s FROM bookings WHERE status = 'delivered' AND updated_at >= ?")
      .get(since) as { s: number };
    const customers = this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'customer'").get() as { n: number };
    const drivers = { pending: 0, verified: 0, suspended: 0, online: 0 };
    for (const r of this.db.prepare("SELECT status, COUNT(*) AS n, SUM(online) AS o FROM drivers GROUP BY status").all() as Array<{ status: DriverStatus; n: number; o: number }>) {
      drivers[r.status] = r.n;
      drivers.online += r.o ?? 0;
    }
    return { bookings, deliveredFares: fares.s, customers: customers.n, drivers };
  }

  setOnline(userId: number, online: boolean): void {
    this.db.prepare("UPDATE drivers SET online = ? WHERE user_id = ?").run(online ? 1 : 0, userId);
  }

  setLocation(userId: number, lat: number, lng: number): void {
    this.db.prepare("UPDATE drivers SET lat = ?, lng = ?, location_updated_at = ? WHERE user_id = ?").run(lat, lng, Date.now(), userId);
  }

  driverStats(userId: number): { trips: number; earnings: number; rating: number | null; ratings: number } {
    return this.db
      .prepare(
        `SELECT COUNT(*) AS trips, COALESCE(SUM(fare_total), 0) AS earnings,
                AVG(rating) AS rating, COUNT(rating) AS ratings
         FROM bookings WHERE driver_id = ? AND status = 'delivered'`,
      )
      .get(userId) as { trips: number; earnings: number; rating: number | null; ratings: number };
  }

  // ---------- bookings ----------

  createBooking(b: {
    customerId: number;
    vehicleType: VehicleType;
    pickup: Place;
    dropoff: Place;
    helpers: number;
    notes: string;
    scheduledAt: number | null;
    fare: FareQuote;
  }): number {
    return this.tx(() => {
      const now = Date.now();
      const res = this.db
        .prepare(
          `INSERT INTO bookings (customer_id, vehicle_type, pickup_lat, pickup_lng, pickup_address,
             dropoff_lat, dropoff_lng, dropoff_address, helpers, notes, scheduled_at, status,
             fare_total, fare_json, distance_km, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?, ?)`,
        )
        .run(
          b.customerId, b.vehicleType, b.pickup.lat, b.pickup.lng, b.pickup.address,
          b.dropoff.lat, b.dropoff.lng, b.dropoff.address, b.helpers, b.notes, b.scheduledAt,
          b.fare.total, JSON.stringify(b.fare), b.fare.distanceKm, now, now,
        );
      const id = Number(res.lastInsertRowid);
      this.addEvent(id, "requested", "customer", now);
      return id;
    });
  }

  booking(id: number): BookingRow | undefined {
    return this.db.prepare("SELECT * FROM bookings WHERE id = ?").get(id) as BookingRow | undefined;
  }

  activeBookingForCustomer(customerId: number): BookingRow | undefined {
    return this.db
      .prepare(
        `SELECT * FROM bookings WHERE customer_id = ?
         AND status IN ('requested','accepted','arrived','loading','in_transit')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(customerId) as BookingRow | undefined;
  }

  activeBookingForDriver(driverId: number): BookingRow | undefined {
    return this.db
      .prepare(
        `SELECT * FROM bookings WHERE driver_id = ?
         AND status IN ('accepted','arrived','loading','in_transit')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(driverId) as BookingRow | undefined;
  }

  openRequests(vehicleType: VehicleType): BookingRow[] {
    return this.db
      .prepare("SELECT * FROM bookings WHERE status = 'requested' AND vehicle_type = ? ORDER BY created_at")
      .all(vehicleType) as unknown as BookingRow[];
  }

  history(userId: number, role: Role, limit = 50): BookingRow[] {
    const col = role === "customer" ? "customer_id" : "driver_id";
    return this.db
      .prepare(`SELECT * FROM bookings WHERE ${col} = ? ORDER BY created_at DESC LIMIT ?`)
      .all(userId, limit) as unknown as BookingRow[];
  }

  /**
   * Accept a request. The WHERE clause makes this atomic: if two drivers press
   * "Accept" at the same moment, only the first UPDATE changes a row.
   */
  acceptBooking(bookingId: number, driverId: number): boolean {
    return this.tx(() => {
      const busy = this.activeBookingForDriver(driverId);
      if (busy) return false;
      const now = Date.now();
      const res = this.db
        .prepare("UPDATE bookings SET status = 'accepted', driver_id = ?, updated_at = ? WHERE id = ? AND status = 'requested'")
        .run(driverId, now, bookingId);
      if (Number(res.changes) !== 1) return false;
      this.addEvent(bookingId, "accepted", "driver", now);
      return true;
    });
  }

  setStatus(bookingId: number, from: BookingStatus, to: BookingStatus, by: Role): boolean {
    return this.tx(() => {
      const now = Date.now();
      const res = this.db
        .prepare(
          `UPDATE bookings SET status = ?, updated_at = ?,
             cancelled_by = CASE WHEN ? = 'cancelled' THEN ? ELSE cancelled_by END
           WHERE id = ? AND status = ?`,
        )
        .run(to, now, to, by, bookingId, from);
      if (Number(res.changes) !== 1) return false;
      this.addEvent(bookingId, to, by, now);
      return true;
    });
  }

  rate(bookingId: number, rating: number, comment: string): boolean {
    const res = this.db
      .prepare("UPDATE bookings SET rating = ?, rating_comment = ? WHERE id = ? AND status = 'delivered' AND rating IS NULL")
      .run(rating, comment, bookingId);
    return Number(res.changes) === 1;
  }

  events(bookingId: number): Array<{ status: BookingStatus; by_role: Role; at: number }> {
    return this.db
      .prepare("SELECT status, by_role, at FROM booking_events WHERE booking_id = ? ORDER BY id")
      .all(bookingId) as Array<{ status: BookingStatus; by_role: Role; at: number }>;
  }

  private addEvent(bookingId: number, status: BookingStatus, by: Role, at: number): void {
    this.db.prepare("INSERT INTO booking_events (booking_id, status, by_role, at) VALUES (?, ?, ?, ?)").run(bookingId, status, by, at);
  }
}
