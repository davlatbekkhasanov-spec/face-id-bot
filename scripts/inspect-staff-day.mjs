/** Inspect staff_state + attendance_log for one day. */
import { initDb, getDb } from "../lib/db.mjs";
import { resolveDataDir } from "../lib/persist-data.mjs";
import { attendanceDayKey } from "../lib/period.mjs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const staffKey = process.argv[2] || "6991673998";
const dayKey = process.argv.find((a) => a.startsWith("--day="))?.slice(6) || attendanceDayKey();

const dataDir = resolveDataDir(path.join(root, "data"));
initDb(dataDir);
const db = getDb();

const state = db.prepare("SELECT * FROM staff_state WHERE staff_key=?").get(staffKey);
const logs = db
  .prepare(
    `SELECT id, kind, event_ms, first_in_ms, last_out_ms, worked_ms, logged_at
     FROM attendance_log WHERE staff_key=? AND day_key=? ORDER BY id`
  )
  .all(staffKey, dayKey);
const ds = db
  .prepare("SELECT * FROM daily_stats WHERE staff_key=? AND day_key=?")
  .get(staffKey, dayKey);
let manual = null;
try {
  manual = db
    .prepare("SELECT * FROM manual_day_times WHERE staff_key=? AND day_key=?")
    .get(staffKey, dayKey);
} catch {
  /* */
}

console.log(JSON.stringify({ dataDir, staffKey, dayKey, state, daily_stats: ds, manual_day_times: manual, attendance_log: logs }, null, 2));