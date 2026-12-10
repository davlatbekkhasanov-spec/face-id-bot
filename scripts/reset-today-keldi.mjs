/**
 * Wipe one attendance day for staff keys, then manual keldi at HH:MM (Tashkent).
 * Usage: DATA_DIR=/data node scripts/reset-today-keldi.mjs [--day=YYYY-MM-DD] [--time=09:00] [staffKey ...]
 */
import { loadEmployees, fmtClockMs } from "../lib/attendance-core.mjs";
import { buildManualAttendanceCard } from "../lib/attendance.mjs";
import { performStaffDayReset } from "../lib/admin-staff-reset.mjs";
import { getDb, initDb } from "../lib/db.mjs";
import { attendanceDayKey } from "../lib/period.mjs";
import { resolveDataDir } from "../lib/persist-data.mjs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_KEYS = ["6510829704", "2051507685", "2053863653"];

function arg(name, def = null) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
}

const dayKey = arg("day") || attendanceDayKey();
const keldiTime = arg("time", "09:00");
const keys = process.argv.filter((a) => /^\d{5,20}$/.test(a));
const staffKeys = keys.length ? keys : DEFAULT_KEYS;

const dataDir = resolveDataDir(path.join(root, "data"));
process.env.DATABASE_DIR = dataDir;

initDb(dataDir);
const employees = loadEmployees(dataDir);
const db = getDb();

function wipeDay(staffKey) {
  const logRows = db
    .prepare("DELETE FROM attendance_log WHERE staff_key=? AND day_key=?")
    .run(staffKey, dayKey).changes;
  let manualRows = 0;
  let absenceRows = 0;
  try {
    manualRows = db
      .prepare("DELETE FROM manual_day_times WHERE staff_key=? AND day_key=?")
      .run(staffKey, dayKey).changes;
  } catch {
    /* optional table */
  }
  try {
    absenceRows = db
      .prepare("DELETE FROM day_absence WHERE staff_key=? AND day_key=?")
      .run(staffKey, dayKey).changes;
  } catch {
    /* optional table */
  }
  const reset = performStaffDayReset(staffKey, dayKey, employees);
  return { logRows, manualRows, absenceRows, reset };
}

const report = { dayKey, keldiTime, dataDir, staff: [] };

for (const staffKey of staffKeys) {
  const s = employees.staff?.[staffKey];
  const name = s ? `${s.firstName} ${s.lastName}` : staffKey;
  const wiped = wipeDay(staffKey);
  const manual = buildManualAttendanceCard(staffKey, employees, "in", keldiTime);
  const row = {
    staffKey,
    name,
    deleted: wiped,
    keldi: null,
    error: manual.error || null,
  };
  if (manual.card) {
    row.keldi = {
      clock: manual.card.clock,
      firstInMs: manual.card.firstInMs,
      firstInClock: manual.card.firstInClock || fmtClockMs(manual.card.firstInMs),
      status: manual.card.status,
      kind: manual.card.kind,
    };
  }
  report.staff.push(row);
}

console.log(JSON.stringify(report, null, 2));