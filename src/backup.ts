// Database backups: a consistent copy of the SQLite file, keeping the newest BACKUP_KEEP copies (default 14).
// Used by the server when BACKUP_DIR is set (once at start, then every 24 hours) and by `npm run backup`.
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Store } from "./db.ts";

export function backupNow(store: Store, dir: string, keep = Number(process.env.BACKUP_KEEP ?? 14)): string {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").replace(".", "-").replace("Z", "");
  const file = join(dir, `transgoods-${stamp}.db`);
  store.backupTo(file);
  const old = readdirSync(dir).filter((f) => /^transgoods-\d{8}-\d{6}(-\d{3})?\.db$/.test(f)).sort().reverse().slice(Math.max(keep, 1));
  for (const f of old) rmSync(join(dir, f));
  return file;
}

/** Back up now and then every 24 hours; returns a function that stops the timer. */
export function scheduleBackups(store: Store, dir: string): () => void {
  const run = () => {
    try {
      console.log(`Backup written: ${backupNow(store, dir)}`);
    } catch (err) {
      console.error("Backup failed", err);
    }
  };
  run();
  const timer = setInterval(run, 24 * 60 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
