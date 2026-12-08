import { getDb, getStaffState } from "./db.mjs";
import { periodKey } from "./period.mjs";
import { fmtClockMs } from "./attendance-core.mjs";
import { computeDayShiftMetrics, applyDayShiftMetrics } from "./timesheet-metrics.mjs";
import { computeDayPoints } from "./points.mjs";
import { getDailyPointsRow, upsertDailyPoints, syncMonthlyPoints } from "./points-db.mjs";

function msOnDay(dayKey, clockHHMM) {
  const m = String(clockHHMM || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = String(Number(m[1])).padStart(2, "0");
  return new Date(`${dayKey}T${hh}:${m[2]}:00+05:00`).getTime();
}

function staffDisplayName(staff, fallback) {
  const n = `${staff?.firstName || ""} ${staff?.lastName || ""}`.trim();
  return n || fallback;
}

/**
 * Keldi vaqtini smena boshlanishiga qo'lda tuzatish (kechikish balli yo'qoladi).
 * Ishlangan vaqt session_start dan qoladi — faqat first_in / kechikish o'zgaradi.
 */
export function correctKeldiToShift(employees, dayKey, fixes) {
  const db = getDb();
  const pk = periodKey(new Date(`${dayKey}T12:00:00+05:00`));
  const out = [];

  for (const { staffKey, hhmm } of fixes) {
    const staff = employees.staff?.[staffKey];
    if (!staff) {
      out.push({ staffKey, ok: false, error: "hodim yo'q" });
      continue;
    }
    const firstInMs = msOnDay(dayKey, hhmm);
    if (!firstInMs) {
      out.push({ staffKey, ok: false, error: "vaqt noto'g'ri" });
      continue;
    }

    const name = staffDisplayName(staff, staffKey);
    const st = getStaffState(staffKey);
    const ds = db
      .prepare(`SELECT * FROM daily_stats WHERE staff_key=? AND day_key=?`)
      .get(staffKey, dayKey);

    if (st && st.day_key === dayKey) {
      db.prepare(`UPDATE staff_state SET first_in_ms=? WHERE staff_key=?`).run(
        firstInMs,
        staffKey
      );
    }

    if (ds) {
      db.prepare(`UPDATE daily_stats SET first_in_ms=? WHERE staff_key=? AND day_key=?`).run(
        firstInMs,
        staffKey,
        dayKey
      );
    } else {
      db.prepare(
        `INSERT INTO daily_stats (day_key, period_key, staff_key, staff_name, worked_ms, debt_ms, first_in_ms, last_out_ms)
         VALUES (?,?,?,?,?,?,?,?)`
      ).run(dayKey, pk, staffKey, name, st?.day_worked_ms || 0, 0, firstInMs, null);
    }

    db.prepare(`UPDATE attendance_log SET first_in_ms=? WHERE staff_key=? AND day_key=?`).run(
      firstInMs,
      staffKey,
      dayKey
    );

    const firstArr = db
      .prepare(
        `SELECT rowid FROM attendance_log
         WHERE staff_key=? AND day_key=? AND kind IN ('arrived','returned')
         ORDER BY COALESCE(event_ms, 0) ASC LIMIT 1`
      )
      .get(staffKey, dayKey);
    if (firstArr) {
      db.prepare(`UPDATE attendance_log SET event_ms=?, first_in_ms=? WHERE rowid=?`).run(
        firstInMs,
        firstInMs,
        firstArr.rowid
      );
    }

    const lastOutMs = ds?.last_out_ms || null;
    if (lastOutMs && lastOutMs > firstInMs) {
      const metrics = computeDayShiftMetrics(staff, staffKey, {
        firstInMs,
        lastOutMs,
        workedMs: ds.worked_ms,
      });
      applyDayShiftMetrics(
        staffKey,
        name,
        dayKey,
        { ...metrics, firstInMs, lastOutMs },
        employees
      );
    } else {
      const prev = getDailyPointsRow(dayKey, staffKey);
      const computed = computeDayPoints({
        late_ms: 0,
        debt_ms: prev?.debt_ms || 0,
        overtime_ms: prev?.overtime_ms || 0,
      });
      upsertDailyPoints({
        day_key: dayKey,
        period_key: pk,
        staff_key: staffKey,
        staff_name: name,
        ...computed,
      });
      syncMonthlyPoints(pk, staffKey, name);
    }

    out.push({
      staffKey,
      ok: true,
      name,
      keldi: fmtClockMs(firstInMs),
      prevKeldi: ds?.first_in_ms ? fmtClockMs(ds.first_in_ms) : st?.first_in_ms ? fmtClockMs(st.first_in_ms) : null,
    });
  }

  return out;
}

export const TODAY_KELDI_SHIFT_FIXES = {
  dayKey: "2026-10-27",
  fixes: [
    { staffKey: "2051507685", hhmm: "08:00" },
    { staffKey: "6510829704", hhmm: "09:00" },
  ],
};
