import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../src/db.ts";

test("a version 2.0.0 database is upgraded and its drivers stay on the road", () => {
  const dir = mkdtempSync(join(tmpdir(), "tg-"));
  const path = join(dir, "old.db");
  // the schema of version 2.0.0, before operators and driver checks
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('customer','driver')),
      name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE drivers (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, vehicle_type TEXT NOT NULL,
      plate TEXT NOT NULL, online INTEGER NOT NULL DEFAULT 0, lat REAL, lng REAL, location_updated_at INTEGER);
    INSERT INTO users VALUES (1, 'driver', 'Old Driver', '+923001112222', 'x', 1);
    INSERT INTO drivers (user_id, vehicle_type, plate, online) VALUES (1, 'mazda', 'FDA-1', 1);`);
  old.close();

  const store = new Store(path);
  assert.equal(store.driver(1)?.status, "verified");
  assert.equal(store.driver(1)?.online, 1);
  const op = store.createUser({ role: "operator", name: "Office", phone: "+923009998888", passwordHash: "x" });
  assert.equal(store.userById(op)?.role, "operator");
  assert.equal(store.userById(1)?.name, "Old Driver");
  store.close();
  new Store(path).close(); // opening again changes nothing
  rmSync(dir, { recursive: true, force: true });
});

test("backups are full copies and only the newest are kept", async () => {
  const { backupNow } = await import("../src/backup.ts");
  const { readdirSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "tg-bk-"));
  const store = new Store(":memory:");
  store.createUser({ role: "customer", name: "Backup Check", phone: "+923001234000", passwordHash: "x" });
  for (let i = 0; i < 3; i++) backupNow(store, dir, 2);
  const files = readdirSync(dir);
  assert.equal(files.length, 2);
  const copy = new Store(join(dir, files.sort()[1]));
  assert.equal(copy.userByPhone("+923001234000")?.name, "Backup Check");
  copy.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
