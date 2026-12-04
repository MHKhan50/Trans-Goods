// Demo data for trying the app locally: one customer and six drivers around Faisalabad.
// Run with `npm run seed`, then `npm start`. Every demo account uses the password "demo-pass".
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "./db.ts";
import { hashPassword } from "./auth.ts";
import type { VehicleType } from "./domain/types.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const dbPath = process.env.DB_PATH ?? join(ROOT, "data", "transgoods.db");
mkdirSync(dirname(dbPath), { recursive: true });
const store = new Store(dbPath);
const password = hashPassword("demo-pass");

const people: Array<{ name: string; phone: string; driver?: { vehicleType: VehicleType; plate: string; lat: number; lng: number } }> = [
  { name: "Demo Customer", phone: "+923000000001" },
  { name: "Ahmed (loader)", phone: "+923000000002", driver: { vehicleType: "loader", plate: "FDA-1101", lat: 31.4205, lng: 73.0835 } },
  { name: "Bilal (pickup)", phone: "+923000000003", driver: { vehicleType: "pickup", plate: "FDB-2202", lat: 31.4152, lng: 73.0712 } },
  { name: "Imran (Mazda)", phone: "+923000000004", driver: { vehicleType: "mazda", plate: "FDC-3303", lat: 31.4268, lng: 73.0901 } },
  { name: "Usman (Mazda)", phone: "+923000000005", driver: { vehicleType: "mazda", plate: "FDD-4404", lat: 31.4101, lng: 73.0954 } },
  { name: "Tariq (truck)", phone: "+923000000006", driver: { vehicleType: "truck", plate: "LES-5505", lat: 31.4332, lng: 73.0677 } },
  { name: "Kamran (truck)", phone: "+923000000007", driver: { vehicleType: "truck", plate: "LES-6606", lat: 31.4011, lng: 73.0802 } },
];

let created = 0;
for (const p of people) {
  if (store.userByPhone(p.phone)) continue;
  const role = p.driver ? "driver" : "customer";
  const id = store.createUser({ role, name: p.name, phone: p.phone, passwordHash: password }, p.driver);
  if (p.driver) {
    store.setOnline(id, true);
    store.setLocation(id, p.driver.lat, p.driver.lng);
  }
  created++;
}
store.close();
console.log(`Seeded ${created} demo accounts in ${dbPath}`);
console.log("Customer: 0300 0000001 · Drivers: 0300 0000002 to 0300 0000007 · Password: demo-pass");
console.log("Driver locations stay fresh for 10 minutes; sign in as a driver to keep sharing location.");
