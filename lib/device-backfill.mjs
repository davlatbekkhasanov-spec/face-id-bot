import DigestFetch from "digest-fetch";
import { staffKey, displayName, isFaceEvent } from "./attendance-core.mjs";
import { resolveStaffKey } from "./legacy-staff.mjs";
import {
  finalizeDayDebt,
  getDb,
  resetStaffDayData,
  saveStaffState,
  syncMonthlyForStaff,
} from "./db.mjs";
import { logAttendanceCard, resolveDayTimesFromLogEvents } from "./attendance-log.mjs";
import { attendanceDayKey, dayKeysInRange, periodKey } from "./period.mjs";
import { shiftMsFor, hasShiftTracking, calcLateMs } from "./shifts.mjs";
import { computeDayShiftMetrics, applyDayShiftMetrics } from "./timesheet-metrics.mjs";
import { applyManualDayTimesToStats } from "./manual-day-times.mjs";
import { upsertDailyPoints } from "./points-db.mjs";
import { computeDayPoints } from "./points.mjs";

const TZ_OFFSET = process.env.FACE_TIMEZONE || "+05:00";

function shiftMsForStaff(employees, staffKey) {
  const staff = employees.staff?.[staffKey];
  if (!staff || staff.noShift) return 0;
  return shiftMsFor(staff);
}

function normalizeAcsItem(item) {
  return {
    name: item.name || item.employeeName || "",
    employeeNoString: item.employeeNoString || item.employeeNo || "",
    time: item.time || item.dateTime || item.timeLocal || "",
    minor: Number(item.minor ?? item.subEventType ?? 0),
    serialNo: Number(item.serialNo || 0),
  };
}

/** Hikvision terminal — kun bo'yicha barcha Face ID hodisalari */
export async function fetchAcsEventsForDay(client, ip, dayKey, { maxPages = 20 } = {}) {
  const start = `${dayKey}T00:00:00${TZ_OFFSET}`;
  const end = `${dayKey}T23:59:59${TZ_OFFSET}`;
  const all = [];
  let pos = 0;
  const pageSize = 500;

  for (let page = 0; page < maxPages; page += 1) {
    const res = await client.fetch(`http://${ip}/ISAPI/AccessControl/AcsEvent?format=json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        AcsEventCond: {
          searchID: String(Date.now()),
          searchResultPosition: pos,
          maxResults: pageSize,
          major: 0,
          minor: 0,
          startTime: start,
          endTime: end,
          timeReverseOrder: false,
        },
      }),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new Error(`AcsEvent HTTP ${res.status}: ${err.slice(0, 200)}`);
    }
    const j = JSON.parse(await res.text());
    const list = j?.AcsEvent?.InfoList;
    const batch = list ? (Array.isArray(list) ? list : [list]) : [];
    if (!batch.length) break;
    for (const item of batch) {
      const ev = normalizeAcsItem(item);
      if (isFaceEvent(ev)) all.push(ev);
    }
    if (batch.length < pageSize) break;
    pos += pageSize;
  }

  all.sort((a, b) => new Date(a.time) - new Date(b.time));
  return all;
}

function msFromEvent(ev) {
  const d = new Date(ev.time);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

/** Bir kun + bir hodim — keldi/ketdi va ishlagan vaqt */
export function summarizeStaffDay(events, staffKey, employees) {
  const sorted = [...events].sort((a, b) => msFromEvent(a) - msFromEvent(b));
  let status = "out";
  let firstInMs = null;
  let lastOutMs = null;
  let workedMs = 0;
  let sessionStart = null;
  let lastMs = 0;
  const cooldown = Math.max(10_000, Number(process.env.SCAN_COOLDOWN_SEC || 25) * 1000);

  for (const ev of sorted) {
    const ms = msFromEvent(ev);
    if (!ms) continue;
    if (lastMs && ms - lastMs < cooldown) continue;
    lastMs = ms;

    if (status === "out") {
      status = "in";
      sessionStart = ms;
      if (!firstInMs) firstInMs = ms;
    } else {
      workedMs += Math.max(0, ms - (sessionStart || ms));
      lastOutMs = ms;
      status = "out";
      sessionStart = null;
    }
  }

  if (!firstInMs && !lastOutMs && workedMs <= 0) return null;

  const staff = employees.staff?.[staffKey];
  const who = displayName(staffKey, sorted[0] || {}, employees);
  const dk = attendanceDayKey(msFromEvent(sorted[0]) || Date.now());
  const pk = periodKey(msFromEvent(sorted[0]) || Date.now());

  return { staffKey, staffName: who, dayKey: dk, periodKey: pk, firstInMs, lastOutMs, workedMs, staff };
}

function groupEventsByStaff(events, employees) {
  const map = new Map();
  for (const ev of events) {
    const key = staffKey(ev, employees);
    if (!employees.staff?.[key]) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(ev);
  }
  return map;
}

function purgeStaffDayBeforeImport(staffKey, dayKey, employees) {
  getDb()
    .prepare("DELETE FROM attendance_log WHERE staff_key=? AND day_key=?")
    .run(staffKey, dayKey);
  resetStaffDayData(staffKey, dayKey, employees);
}

function existingDailyRow(staffKey, dayKey) {
  return getDb()
    .prepare(
      `SELECT first_in_ms, last_out_ms, worked_ms FROM daily_stats WHERE staff_key=? AND day_key=?`
    )
    .get(staffKey, dayKey);
}

/** Terminal faqat keldi bersa — bazadagi / jurnal KETDI saqlansin yoki qo'shilsin */
function enrichSummaryWithStoredKetdi(summary) {
  if (!summary?.staffKey || !summary?.dayKey || summary.lastOutMs) return summary;

  const ex = existingDailyRow(summary.staffKey, summary.dayKey);
  if (
    ex?.last_out_ms &&
    (!summary.firstInMs || ex.last_out_ms >= summary.firstInMs)
  ) {
    summary.lastOutMs = ex.last_out_ms;
    if (!summary.workedMs && ex.worked_ms > 0) summary.workedMs = ex.worked_ms;
  }
  if (summary.lastOutMs) return summary;

  const events = getDb()
    .prepare(
      `SELECT kind, event_ms, worked_ms, first_in_ms, last_out_ms
       FROM attendance_log WHERE staff_key=? AND day_key=?
       ORDER BY event_ms ASC, id ASC`
    )
    .all(summary.staffKey, summary.dayKey);
  if (!events.length) return summary;

  const { lastOut, workedMs } = resolveDayTimesFromLogEvents(
    events,
    summary.staff,
    summary.staffKey
  );
  if (lastOut && (!summary.firstInMs || lastOut >= summary.firstInMs)) {
    summary.lastOutMs = lastOut;
    if (workedMs > 0) summary.workedMs = workedMs;
  }
  return summary;
}

function syncKeldiOnlyState(summary) {
  if (!summary.firstInMs || summary.lastOutMs) return;
  saveStaffState({
    staff_key: summary.staffKey,
    staff_name: summary.staffName,
    status: "in",
    session_start_ms: summary.firstInMs,
    last_scan_ms: Date.now(),
    day_key: summary.dayKey,
    day_worked_ms: 0,
    had_leave: 0,
    last_leave_ms: null,
    first_in_ms: summary.firstInMs,
  });
}

function applyKeldiOnlyMetrics(summary, employees) {
  const staff = summary.staff || employees.staff?.[summary.staffKey];
  if (!staff || !hasShiftTracking(staff)) {
    finalizeDayDebt(
      summary.staffKey,
      summary.staffName,
      summary.dayKey,
      summary.periodKey,
      0,
      0,
      { firstInMs: summary.firstInMs, lastOutMs: null }
    );
    syncKeldiOnlyState(summary);
    return;
  }
  const shiftMs = shiftMsFor(staff);
  const lateMs = calcLateMs(staff, summary.staffKey, summary.firstInMs);
  finalizeDayDebt(summary.staffKey, summary.staffName, summary.dayKey, summary.periodKey, 0, shiftMs, {
    firstInMs: summary.firstInMs,
    lastOutMs: null,
  });
  const computed = computeDayPoints({
    late_ms: lateMs,
    debt_ms: shiftMs,
    overtime_ms: 0,
  });
  upsertDailyPoints({
    day_key: summary.dayKey,
    period_key: summary.periodKey,
    staff_key: summary.staffKey,
    staff_name: summary.staffName,
    late_ms: lateMs,
    debt_ms: shiftMs,
    overtime_ms: 0,
    ...computed,
  });
  syncKeldiOnlyState(summary);
}

export function applyDaySummary(summary, employees, { dryRun = false, force = false } = {}) {
  if (!summary) return false;
  const shiftMs = shiftMsForStaff(employees, summary.staffKey);
  if (dryRun) return true;
  if (force) purgeStaffDayBeforeImport(summary.staffKey, summary.dayKey, employees);

  enrichSummaryWithStoredKetdi(summary);

  if (summary.firstInMs && summary.lastOutMs) {
    const metrics = computeDayShiftMetrics(summary.staff, summary.staffKey, {
      firstInMs: summary.firstInMs,
      lastOutMs: summary.lastOutMs,
      workedMs: summary.workedMs,
    });
    applyDayShiftMetrics(
      summary.staffKey,
      summary.staffName,
      summary.dayKey,
      { ...metrics, firstInMs: summary.firstInMs, lastOutMs: summary.lastOutMs },
      employees
    );
  } else if (summary.firstInMs) {
    applyKeldiOnlyMetrics(summary, employees);
  } else {
    finalizeDayDebt(
      summary.staffKey,
      summary.staffName,
      summary.dayKey,
      summary.periodKey,
      summary.workedMs,
      shiftMs,
      { firstInMs: summary.firstInMs, lastOutMs: summary.lastOutMs }
    );
  }

  if (shiftMs > 0) syncMonthlyForStaff(summary.periodKey, summary.staffKey, summary.staffName);
  logAttendanceCard({
    staffKey: summary.staffKey,
    staffName: summary.staffName,
    dayKey: summary.dayKey,
    periodKey: summary.periodKey,
    kind: summary.lastOutMs ? "left" : "arrived",
    clock: summary.lastOutMs
      ? new Date(summary.lastOutMs).toISOString()
      : new Date(summary.firstInMs).toISOString(),
    dayWorkedMs: summary.workedMs,
    firstInMs: summary.firstInMs,
    lastOutMs: summary.lastOutMs,
    noShift: !hasShiftTracking(summary.staff),
    telegramId: summary.staff?.telegramId,
  });
  if (!summary.lastOutMs) {
    applyManualDayTimesToStats(
      summary.staffKey,
      summary.staffName,
      summary.dayKey,
      employees
    );
  }
  return true;
}

/** JSON (botga yuborish) — device-backfill format */
export function importDeviceBackfillJson(payload, employees, { force = false } = {}) {
  const rows = payload?.days || payload?.rows || [];
  let imported = 0;
  for (const row of rows) {
    const staffKeyCanon = resolveStaffKey(row.staff_key || row.staffKey);
    const staff = employees.staff?.[staffKeyCanon];
    if (!staff) continue;
    const dayKey = row.day_key || row.dayKey;
    const ok = applyDaySummary(
      {
        staffKey: staffKeyCanon,
        staffName: row.staff_name || row.staffName,
        dayKey,
        periodKey:
          row.period_key ||
          row.periodKey ||
          periodKey(new Date(`${dayKey}T12:00:00+05:00`)),
        firstInMs: row.first_in_ms ?? row.firstInMs,
        lastOutMs: row.last_out_ms ?? row.lastOutMs ?? null,
        workedMs: row.worked_ms ?? row.workedMs ?? 0,
        staff,
      },
      employees,
      { force }
    );
    if (ok) imported += 1;
  }
  return { imported, total: rows.length };
}

/** Terminaldan kunlar oralig'ini o'qib daily_stats ga yozish */
export async function backfillFromDevice({
  ip,
  user,
  pass,
  fromKey,
  toKey,
  employees,
  staffFilter = null,
  dryRun = false,
  force = false,
}) {
  const client = new DigestFetch(user, pass);
  const infoRes = await client.fetch(`http://${ip}/ISAPI/System/deviceInfo`);
  if (!infoRes.ok) {
    throw new Error(`Terminal ulanmadi: HTTP ${infoRes.status} (${ip})`);
  }

  const days = dayKeysInRange(fromKey, toKey);
  const results = [];
  let daysOk = 0;

  for (const dk of days) {
    let events;
    try {
      events = await fetchAcsEventsForDay(client, ip, dk);
    } catch (e) {
      console.warn(`${dk}:`, e.message);
      continue;
    }
    const byStaff = groupEventsByStaff(events, employees);
    let dayCount = 0;
    for (const [key, evs] of byStaff) {
      if (staffFilter && key !== staffFilter) continue;
      const summary = summarizeStaffDay(evs, key, employees);
      if (!summary) continue;
      summary.dayKey = dk;
      summary.periodKey = periodKey(new Date(`${dk}T12:00:00+05:00`));
      if (applyDaySummary(summary, employees, { dryRun, force })) {
        dayCount += 1;
        results.push({
          staff_key: summary.staffKey,
          staff_name: summary.staffName,
          day_key: summary.dayKey,
          period_key: summary.periodKey,
          first_in_ms: summary.firstInMs,
          last_out_ms: summary.lastOutMs,
          worked_ms: summary.workedMs,
        });
      }
    }
    if (dayCount) daysOk += 1;
    console.log(`${dk}: ${events.length} hodisa → ${dayCount} yozuv`);
  }

  return { days: days.length, daysOk, rows: results, imported: results.length };
}

export function exportDeviceBackfillPayload(result) {
  return JSON.stringify({ source: "face-id-terminal", days: result.rows }, null, 2);
}
