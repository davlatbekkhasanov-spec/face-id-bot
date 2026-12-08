import { fmtClockMs } from "./attendance-core.mjs";
import { staffReplyLabel } from "./admin-ui.mjs";
import { getAttendanceLogSummariesInRange } from "./attendance-log.mjs";
import { getAbsenceMarksInRange, countUnexcusedInRange } from "./absence-db.mjs";
import { computeDayShiftMetrics } from "./timesheet-metrics.mjs";
import { getTimesheetRowsInRange, getStaffState } from "./db.mjs";
import { getDailyPointsRow } from "./points-db.mjs";
import { hasShiftTracking, shiftMsFor, isGhostNightScan } from "./shifts.mjs";
import {
  dayKey,
  dayKeysInRange,
  dayNumberFromKey,
  fmtDurationNorm,
  fmtHoursShort,
  fmtRangeLabel,
} from "./period.mjs";
import { getManualDayTimes } from "./manual-day-times.mjs";

function emptyDay(dk) {
  return {
    dayKey: dk,
    dayNum: dayNumberFromKey(dk),
    firstIn: null,
    lastOut: null,
    workedMs: 0,
    lateMs: 0,
    debtMs: 0,
    overtimeMs: 0,
    cumLateMs: 0,
    cumOvertimeMs: 0,
    hasRealIn: false,
    hasRealOut: false,
  };
}

/** Keldi + ketdi ikkalasi bor — tabel va jami hisob uchun */
export function dayIsComplete(day) {
  return Boolean(day?.hasRealIn && day?.hasRealOut && day?.firstIn && day?.lastOut);
}

function mergeTodayFromState(staffKey, dk, day, staff) {
  const st = getStaffState(staffKey);
  if (!st || st.day_key !== dk) return day;
  const dayInIsGhost =
    day.firstIn && staff && isGhostNightScan(day.firstIn, staff, staffKey);
  if (st.first_in_ms) {
    const stateOk = !staff || !isGhostNightScan(st.first_in_ms, staff, staffKey);
    if (stateOk && (!day.firstIn || dayInIsGhost)) {
      day.firstIn = st.first_in_ms;
      day.hasRealIn = true;
    }
  }
  if (st.status === "out" && st.last_leave_ms) {
    day.lastOut = st.last_leave_ms;
    day.hasRealOut = true;
  }
  if (st.day_worked_ms > 0) day.workedMs = Math.max(day.workedMs, st.day_worked_ms);
  const pts = getDailyPointsRow(dk, staffKey);
  if (pts) {
    day.lateMs = pts.late_ms || 0;
    day.debtMs = pts.debt_ms || 0;
    day.overtimeMs = pts.overtime_ms || 0;
  }
  return day;
}

function stripGhostIn(day, staffKey, staff) {
  if (day.firstIn && staff && isGhostNightScan(day.firstIn, staff, staffKey)) {
    day.firstIn = null;
    day.hasRealIn = false;
  }
  return day;
}

/** Haqiqiy vaqtlarni saqlash — taxmin Y0'Q */
function applyRealTimesOnly(day) {
  if (!day.hasRealIn) day.firstIn = null;
  if (!day.hasRealOut) day.lastOut = null;
  return day;
}

/** Minus/plus — faqat haqiqiy keldi+ketdi bo'lsa qayta hisob; aks holda bazadan */
function fillDayShiftMetrics(day, staffKey, employees) {
  const emp = employees.staff?.[staffKey];
  if (!emp || !hasShiftTracking(emp)) return day;
  if (!day.hasRealIn || !day.hasRealOut || !day.firstIn || !day.lastOut) return day;

  const m = computeDayShiftMetrics(emp, staffKey, {
    firstInMs: day.firstIn,
    lastOutMs: day.lastOut,
    workedMs: day.workedMs,
    dayKey: day.dayKey,
  });
  day.lateMs = m.lateMs;
  day.debtMs = m.debtMs;
  day.overtimeMs = m.overtimeMs;
  if (m.workedMs > 0) day.workedMs = m.workedMs;
  return day;
}

/** @returns {{ fromKey: string, toKey: string, rangeLabel: string, days: string[], staff: object[] }} */
export function buildTimesheetRange(employees, fromKey, toKey) {
  const dayKeys = dayKeysInRange(fromKey, toKey);
  const rows = getTimesheetRowsInRange(fromKey, toKey);
  const absenceMarks = getAbsenceMarksInRange(fromKey, toKey);
  const byStaff = new Map();

  for (const [key, s] of Object.entries(employees.staff || {})) {
    byStaff.set(key, {
      staffKey: key,
      name: staffReplyLabel(s),
      noShift: !hasShiftTracking(s),
      shiftHours: shiftMsFor(s) / 3_600_000 || 12,
      staff: s,
      days: new Map(dayKeys.map((dk) => [dk, emptyDay(dk)])),
      totalWorkedMs: 0,
      totalLateMs: 0,
      totalDebtMs: 0,
      totalMinusMs: 0,
      totalOvertimeMs: 0,
      totalNetMs: 0,
      totalBalanceMs: 0,
      totalAbsentPenalty: 0,
    });
  }

  for (const r of rows) {
    const st = byStaff.get(r.staff_key);
    if (!st) continue;
    const day = st.days.get(r.day_key) || emptyDay(r.day_key);
    if (r.first_in_ms) {
      day.firstIn = r.first_in_ms;
      day.hasRealIn = true;
    }
    if (r.last_out_ms) {
      day.lastOut = r.last_out_ms;
      day.hasRealOut = true;
    }
    day.workedMs = r.worked_ms || 0;
    day.debtMs = r.debt_ms || 0;
    day.lateMs = r.late_ms || 0;
    day.overtimeMs = r.overtime_ms || 0;
    stripGhostIn(day, r.staff_key, st.staff);
    st.days.set(r.day_key, day);
  }

  for (const r of getAttendanceLogSummariesInRange(fromKey, toKey, employees)) {
    const st = byStaff.get(r.staff_key);
    if (!st) continue;
    const day = st.days.get(r.day_key) || emptyDay(r.day_key);
    // daily_stats (terminal tiklash) ustun — jurnal faqat bo'sh joyni to'ldiradi
    if (r.first_in_ms && !day.firstIn) {
      day.firstIn = r.first_in_ms;
      day.hasRealIn = true;
    }
    if (r.last_out_ms && (!day.hasRealOut || !day.lastOut)) {
      day.lastOut = r.last_out_ms;
      day.hasRealOut = true;
    }
    if (!day.workedMs && r.worked_ms > 0) day.workedMs = r.worked_ms;
    stripGhostIn(day, r.staff_key, st.staff);
    st.days.set(r.day_key, day);
  }

  const today = dayKey();
  for (const st of byStaff.values()) {
    let cumLate = 0;
    let cumOt = 0;
    st.totalWorkedMs = 0;
    st.totalLateMs = 0;
    st.totalDebtMs = 0;
    st.totalMinusMs = 0;
    st.totalOvertimeMs = 0;
    st.totalNetMs = 0;
    for (const dk of dayKeys) {
      let day = st.days.get(dk) || emptyDay(dk);
      const absMark = absenceMarks.get(`${st.staffKey}:${dk}`);
      if (absMark) day.absenceMark = absMark;
      if (dk === today) day = mergeTodayFromState(st.staffKey, dk, day, st.staff);
      const manual = getManualDayTimes(st.staffKey, dk);
      if (manual?.last_out_ms) {
        if (manual.first_in_ms && !day.firstIn) {
          day.firstIn = manual.first_in_ms;
          day.hasRealIn = true;
        }
        day.lastOut = manual.last_out_ms;
        day.hasRealOut = true;
      }
      day = applyRealTimesOnly(day);
      day = fillDayShiftMetrics(day, st.staffKey, employees);
      if (!dayIsComplete(day)) {
        day.lateMs = 0;
        day.debtMs = 0;
        day.overtimeMs = 0;
        if (!day.hasRealOut) day.workedMs = 0;
      }
      /** Minus = 12 soat − ishlangan (kechikish alohida emas — ish vaqtida aks etadi) */
      const minusMs = day.debtMs || 0;
      cumLate += minusMs;
      cumOt += day.overtimeMs || 0;
      day.minusMs = minusMs;
      day.cumLateMs = cumLate;
      day.cumOvertimeMs = cumOt;
      day.netMs = Math.max(0, (day.workedMs || 0) - minusMs + (day.overtimeMs || 0));
      st.days.set(dk, day);
      if (dayIsComplete(day)) {
        st.totalWorkedMs += day.workedMs || 0;
        st.totalLateMs += day.lateMs || 0;
        st.totalDebtMs += day.debtMs || 0;
        st.totalMinusMs += minusMs;
        st.totalOvertimeMs += day.overtimeMs || 0;
        st.totalNetMs += day.netMs;
      }
    }
    st.totalBalanceMs = st.totalOvertimeMs - st.totalMinusMs;
    st.totalAbsentPenalty = countUnexcusedInRange(st.staffKey, fromKey, toKey);
  }

  const staff = [...byStaff.values()].sort((a, b) => a.name.localeCompare(b.name, "uz"));

  return {
    fromKey,
    toKey,
    rangeLabel: fmtRangeLabel(fromKey, toKey),
    days: dayKeys,
    staff,
    totals: {
      workedMs: staff.reduce((s, x) => s + x.totalWorkedMs, 0),
      lateMs: staff.reduce((s, x) => s + x.totalLateMs, 0),
      overtimeMs: staff.reduce((s, x) => s + x.totalOvertimeMs, 0),
    },
  };
}

export function staffDetailRows(staffEntry) {
  const rows = [];
  for (const day of staffEntry.days.values()) {
    if (!dayIsComplete(day) && !day.hasRealIn && !day.hasRealOut) continue;
    rows.push({
      dayNum: day.dayNum,
      dayKey: day.dayKey,
      keldi: day.hasRealIn && day.firstIn ? fmtClockMs(day.firstIn) : "—",
      ketdi: day.hasRealOut && day.lastOut ? fmtClockMs(day.lastOut) : "k.y.",
      worked: fmtHoursShort(day.workedMs),
      late: day.lateMs > 0 ? fmtHoursShort(day.lateMs) : "—",
      overtime: day.overtimeMs > 0 ? fmtHoursShort(day.overtimeMs) : "—",
      cumLate: day.cumLateMs > 0 ? fmtHoursShort(day.cumLateMs) : "—",
      cumOvertime: day.cumOvertimeMs > 0 ? fmtHoursShort(day.cumOvertimeMs) : "—",
      lateFlag: day.lateMs > 0,
      realTimes: day.hasRealIn && day.hasRealOut,
    });
  }
  return rows;
}

export function timesheetCaption(data) {
  return (
    `📋 <b>TABEL</b>\n` +
    `📅 ${data.rangeLabel}\n` +
    `👥 ${data.staff.length} xodim · ` +
    `Ish: <b>${fmtDurationNorm(data.totals.workedMs)}</b> · ` +
    `Kech: <b>${fmtHoursShort(data.totals.lateMs)}</b> · ` +
    `Ortiqcha: <b>${fmtHoursShort(data.totals.overtimeMs)}</b>`
  );
}
