/** Admin qo'lda kiritgan keldi/ketdi — terminal tiklash o'chirmaydi. */

import { getDb } from "./db.mjs";
import { applyDayShiftMetrics, computeDayShiftMetrics } from "./timesheet-metrics.mjs";
import { syncMonthlyForStaff } from "./db.mjs";
import { periodKey } from "./period.mjs";
import { hasShiftTracking } from "./shifts.mjs";

export function getManualDayTimes(staffKey, dayKey) {
  return getDb()
    .prepare(
      `SELECT first_in_ms, last_out_ms, updated_at
       FROM manual_day_times WHERE staff_key=? AND day_key=?`
    )
    .get(staffKey, dayKey);
}

export function upsertManualDayTimes(staffKey, dayKey, firstInMs, lastOutMs) {
  getDb()
    .prepare(
      `INSERT INTO manual_day_times (staff_key, day_key, first_in_ms, last_out_ms, updated_at)
       VALUES (?,?,?,?,?)
       ON CONFLICT(staff_key, day_key) DO UPDATE SET
         first_in_ms=excluded.first_in_ms,
         last_out_ms=excluded.last_out_ms,
         updated_at=excluded.updated_at`
    )
    .run(staffKey, dayKey, firstInMs ?? null, lastOutMs, Date.now());
}

/** Terminal keldi + admin ketdi → daily_stats va tabel */
export function applyManualDayTimesToStats(staffKey, staffName, dayKey, employees) {
  const row = getManualDayTimes(staffKey, dayKey);
  if (!row?.last_out_ms) return false;

  const staff = employees.staff?.[staffKey];
  if (!staff) return false;

  const ds = getDb()
    .prepare(`SELECT first_in_ms FROM daily_stats WHERE staff_key=? AND day_key=?`)
    .get(staffKey, dayKey);
  const firstInMs = ds?.first_in_ms || row.first_in_ms;
  const lastOutMs = row.last_out_ms;
  if (!firstInMs || lastOutMs <= firstInMs) return false;

  const pk = periodKey(new Date(`${dayKey}T12:00:00+05:00`));
  const metrics = computeDayShiftMetrics(staff, staffKey, {
    firstInMs,
    lastOutMs,
    workedMs: 0,
  });
  applyDayShiftMetrics(
    staffKey,
    staffName,
    dayKey,
    { ...metrics, firstInMs, lastOutMs },
    employees
  );
  if (hasShiftTracking(staff)) syncMonthlyForStaff(pk, staffKey, staffName);
  return true;
}

export function applyAllManualDayTimesInRange(employees, fromKey, toKey) {
  const rows = getDb()
    .prepare(
      `SELECT staff_key, day_key FROM manual_day_times
       WHERE day_key >= ? AND day_key <= ?`
    )
    .all(fromKey, toKey);
  let n = 0;
  for (const r of rows) {
    const staff = employees.staff?.[r.staff_key];
    const name =
      staff?.firstName && staff?.lastName
        ? `${staff.firstName} ${staff.lastName}`.trim()
        : r.staff_key;
    if (applyManualDayTimesToStats(r.staff_key, name, r.day_key, employees)) n += 1;
  }
  return n;
}
