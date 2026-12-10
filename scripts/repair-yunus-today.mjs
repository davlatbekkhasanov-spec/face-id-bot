/**
 * Move Yunus scans mis-filed under Shuxrat key + rebuild today state.
 */
import { loadEmployees } from "../lib/attendance-core.mjs";
import { initDb, getDb, saveStaffState } from "../lib/db.mjs";
import {
  hydrateRecFromDayLog,
  rebuildDailyStatsFromLog,
} from "../lib/attendance-log.mjs";
import { attendanceDayKey } from "../lib/period.mjs";
import { resolveDataDir } from "../lib/persist-data.mjs";
import path from "path";
import { fileURLToPath } from "url";

const YUNUS = "6991673998";
const SHUXRAT = "2053863653";
const dayKey = process.argv.find((a) => a.startsWith("--day="))?.slice(6) || attendanceDayKey();

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = resolveDataDir(path.join(root, "data"));
initDb(dataDir);
const employees = loadEmployees(dataDir);
const db = getDb();

const moved = db
  .prepare(
    `UPDATE attendance_log SET staff_key=?
     WHERE staff_key=? AND day_key=?
     AND (staff_name LIKE '%Yunus%' OR staff_name LIKE '%Sagdullaev%' OR staff_name LIKE '%YUNUS%')`
  )
  .run(YUNUS, SHUXRAT, dayKey);

function syncState(staffKey) {
  const s = employees.staff?.[staffKey];
  if (!s) return;
  const name = `${s.firstName} ${s.lastName}`.trim();
  const rec = {
    status: "out",
    sessionStartMs: null,
    lastScanMs: Date.now(),
    dayKey,
    workedMs: 0,
    hadLeave: false,
    lastLeaveMs: null,
    firstInMs: null,
  };
  hydrateRecFromDayLog(rec, staffKey, dayKey, employees);
  saveStaffState({
    staff_key: staffKey,
    staff_name: name,
    status: rec.status,
    session_start_ms: rec.sessionStartMs,
    last_scan_ms: rec.lastScanMs,
    day_key: dayKey,
    day_worked_ms: rec.workedMs,
    had_leave: rec.hadLeave ? 1 : 0,
    last_leave_ms: rec.lastLeaveMs,
    first_in_ms: rec.firstInMs,
  });
}

rebuildDailyStatsFromLog(employees);
syncState(YUNUS);
syncState(SHUXRAT);

const yunus = db
  .prepare(
    `SELECT id, kind, staff_name, event_ms FROM attendance_log WHERE staff_key=? AND day_key=? ORDER BY id`
  )
  .all(YUNUS, dayKey);
const state = db.prepare("SELECT * FROM staff_state WHERE staff_key=?").get(YUNUS);

console.log(
  JSON.stringify(
    { dayKey, movedRows: moved.changes, yunusLog: yunus, yunusState: state },
    null,
    2
  )
);