// Create an operator (TransGoods office) account, which verifies drivers and watches bookings.
//   OPERATOR_PASSWORD='a-long-password' npm run create-operator -- "Office name" 03001234567
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "./db.ts";
import { hashPassword } from "./auth.ts";
import { cleanText, normalizePkMobile, validatePassword } from "./domain/validation.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const [nameArg, phoneArg] = process.argv.slice(2);
const name = cleanText(nameArg, 60);
const phone = normalizePkMobile(phoneArg);
const password = process.env.OPERATOR_PASSWORD ?? "";
const pwError = validatePassword(password);
if (name.length < 2 || !phone || pwError) {
  console.error('Usage: OPERATOR_PASSWORD=\'...\' npm run create-operator -- "Office name" 03001234567');
  if (pwError) console.error(`Password: ${pwError}`);
  process.exit(1);
}
const dbPath = process.env.DB_PATH ?? join(ROOT, "data", "transgoods.db");
mkdirSync(dirname(dbPath), { recursive: true });
const store = new Store(dbPath);
if (store.userByPhone(phone)) {
  console.error(`${phone} is already registered`);
  process.exit(1);
}
store.createUser({ role: "operator", name, phone, passwordHash: hashPassword(password) });
store.close();
console.log(`Operator ${name} (${phone}) created in ${dbPath}`);
