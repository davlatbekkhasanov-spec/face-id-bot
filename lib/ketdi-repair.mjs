/** Keldi bor, ketdi yo'q — jurnal KETDI yoki hub vaqtidan tiklash */

import { getDb } from "./db.mjs";
import { staffReplyLabel } from "./admin-ui.mjs";
import { periodKey } from "./period.mjs";
import { computeDayShiftMetrics, applyDayShiftMetrics } from "./timesheet-metrics.mjs";
import { resolveDayTimesFromLogEvents } from "./attendance-log.mjs";

function msOnDayLocal(dayKey, clockHHMM) {
  const m = String(clockHHMM || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = String(Number(m[1])).padStart(2, "0");
  const mm = m[2];
  return new Date(`${dayKey}T${hh}:${mm}:00+05:00`).getTime();
}

export { msOnDayLocal as msOnDayForRepair };

/** @returns {number} yangilangan kunlar */
export function repairKeldiOnlyDaysFromLog(employees, fromKey, toKey) {
  const rows = getDb()
    .prepare(
      `SELECT staff_key, staff_name, day_key, first_in_ms
       FROM daily_stats
       WHERE day_key >= ? AND day_key <= ?
         AND first_in_ms IS NOT NULL AND (last_out_ms IS NULL OR last_out_ms = 0)`
    )
    .all(fromKey, toKey);

  let fixed = 0;
  for (const row of rows) {
    const staff = employees.staff?.[row.staff_key];
    if (!staff) continue;
    const events = getDb()
      .prepare(
        `SELECT kind, event_ms, worked_ms, first_in_ms, last_out_ms
         FROM attendance_log WHERE staff_key=? AND day_key=?
         ORDER BY event_ms ASC, id ASC`
      )
      .all(row.staff_key, row.day_key);
    const { lastOut, workedMs } = resolveDayTimesFromLogEvents(events, staff, row.staff_key);
    if (!lastOut || lastOut < row.first_in_ms) continue;

    const worked =
      workedMs > 0 ? workedMs : Math.max(0, lastOut - row.first_in_ms);
    const metrics = computeDayShiftMetrics(staff, row.staff_key, {
      firstInMs: row.first_in_ms,
      lastOutMs: lastOut,
      workedMs: worked,
    });
    applyDayShiftMetrics(
      row.staff_key,
      row.staff_name || staffReplyLabel(staff),
      row.day_key,
      { ...metrics, firstInMs: row.first_in_ms, lastOutMs: lastOut },
      employees
    );
    fixed += 1;
  }
  return fixed;
}

/** Hub import — bitta kun juftligi (terminal keldi + hub ketdi) */
export function applyKeldiKetdiPair(
  employees,
  staffKey,
  dayKey,
  keldiClock,
  ketdiClock,
  { preferExistingKeldi = true } = {}
) {
  const staff = employees.staff?.[staffKey];
  if (!staff) return false;

  const row = getDb()
    .prepare(`SELECT first_in_ms, last_out_ms FROM daily_stats WHERE staff_key=? AND day_key=?`)
    .get(staffKey, dayKey);
  if (row?.last_out_ms) return false;

  let firstInMs = msOnDayLocal(dayKey, keldiClock);
  const lastOutMs = msOnDayLocal(dayKey, ketdiClock);
  if (!lastOutMs) return false;
  if (preferExistingKeldi && row?.first_in_ms) firstInMs = row.first_in_ms;
  if (!firstInMs || lastOutMs < firstInMs) return false;

  const workedMs = Math.max(0, lastOutMs - firstInMs);
  const metrics = computeDayShiftMetrics(staff, staffKey, {
    firstInMs,
    lastOutMs,
    workedMs,
  });
  const name = staffReplyLabel(staff);
  const pk = periodKey(new Date(`${dayKey}T12:00:00+05:00`));

  getDb()
    .prepare(
      `INSERT INTO attendance_log
       (day_key, period_key, staff_key, staff_name, kind, event_ms, worked_ms, first_in_ms, last_out_ms, logged_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      dayKey,
      pk,
      staffKey,
      name,
      "left",
      lastOutMs,
      metrics.workedMs,
      firstInMs,
      lastOutMs,
      Date.now()
    );

  applyDayShiftMetrics(staffKey, name, dayKey, {
    ...metrics,
    firstInMs,
    lastOutMs,
  }, employees);
  return true;
}
