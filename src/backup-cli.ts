// npm run backup  -  writes a copy of the database to BACKUP_DIR (default data/backups)
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "./db.ts";
import { backupNow } from "./backup.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const store = new Store(process.env.DB_PATH ?? join(ROOT, "data", "transgoods.db"));
console.log(`Backup written: ${backupNow(store, process.env.BACKUP_DIR ?? join(ROOT, "data", "backups"))}`);
store.close();
