import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { SHIFT_MS, periodKey } from "./period.mjs";
import { initPointsSchema, deleteDayPoints, resetAllPoints, syncMonthlyPoints } from "./points-db.mjs";
import { initAbsenceSchema } from "./absence-db.mjs";

let db;

export function initDb(dataDir) {
  const dir = process.env.DATABASE_DIR || dataDir || "/data";
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "faceid.db");
  db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS staff_state (
      staff_key TEXT PRIMARY KEY,
      staff_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'out',
      session_start_ms INTEGER,
      last_scan_ms INTEGER DEFAULT 0,
      day_key TEXT NOT NULL DEFAULT '',
      day_worked_ms INTEGER NOT NULL DEFAULT 0,
      had_leave INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS daily_stats (
      day_key TEXT NOT NULL,
      period_key TEXT NOT NULL,
      staff_key TEXT NOT NULL,
      staff_name TEXT NOT NULL,
      worked_ms INTEGER NOT NULL DEFAULT 0,
      debt_ms INTEGER NOT NULL DEFAULT 0,
      first_in_ms INTEGER,
      last_out_ms INTEGER,
      PRIMARY KEY (day_key, staff_key)
    );
    CREATE TABLE IF NOT EXISTS monthly_stats (
      period_key TEXT NOT NULL,
      staff_key TEXT NOT NULL,
      staff_name TEXT NOT NULL,
      worked_ms INTEGER NOT NULL DEFAULT 0,
      debt_ms INTEGER NOT NULL DEFAULT 0,
      work_days INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (period_key, staff_key)
    );
    CREATE TABLE IF NOT EXISTS period_meta (
      period_key TEXT PRIMARY KEY,
      closed INTEGER NOT NULL DEFAULT 0,
      closed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS bot_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS event_serial (
      serial_no INTEGER PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS event_fingerprint (
      fp TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
  `);
  try {
    db.prepare("SELECT last_leave_ms FROM staff_state LIMIT 1").get();
  } catch {
    db.exec("ALTER TABLE staff_state ADD COLUMN last_leave_ms INTEGER");
  }
  try {
    db.prepare("SELECT first_in_ms FROM staff_state LIMIT 1").get();
  } catch {
    db.exec("ALTER TABLE staff_state ADD COLUMN first_in_ms INTEGER");
  }
  try {
    db.prepare("SELECT first_in_ms FROM daily_stats LIMIT 1").get();
  } catch {
    db.exec("ALTER TABLE daily_stats ADD COLUMN first_in_ms INTEGER");
    db.exec("ALTER TABLE daily_stats ADD COLUMN last_out_ms INTEGER");
  }
  initPointsSchema();
  initAbsenceSchema();
  db.exec(`
    CREATE TABLE IF NOT EXISTS manual_day_times (
      staff_key TEXT NOT NULL,
      day_key TEXT NOT NULL,
      first_in_ms INTEGER,
      last_out_ms INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (staff_key, day_key)
    );
  `);
  console.log("DB:", file);
  return db;
}

export function getDb() {
  if (!db) throw new Error("DB not initialized");
  return db;
}

/** SQLite INTEGER NOT NULL — null/NaN/undefined → 0 */
export function safeMs(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
}

export function wasSerialProcessed(serial) {
  if (!serial) return false;
  return !!getDb().prepare("SELECT 1 FROM event_serial WHERE serial_no = ?").get(serial);
}

export function markSerial(serial) {
  if (!serial) return;
  getDb().prepare("INSERT OR IGNORE INTO event_serial (serial_no) VALUES (?)").run(serial);
}

export function wasFingerprintProcessed(fp) {
  if (!fp) return false;
  return !!getDb().prepare("SELECT 1 FROM event_fingerprint WHERE fp = ?").get(fp);
}

export function markFingerprint(fp) {
  if (!fp) return;
  getDb()
    .prepare("INSERT OR IGNORE INTO event_fingerprint (fp, created_at) VALUES (?, ?)")
    .run(fp, Date.now());
}

/** Bir skan → bitta xabar (serial yoki staff+vaqt) */
export function claimEvent(ev, staffKey, eventMs) {
  const serial = Number(ev.serialNo || 0);
  return getDb().transaction(() => {
    if (serial) {
      if (wasSerialProcessed(serial)) return false;
      markSerial(serial);
      markFingerprint(`s:${serial}`);
      return true;
    }
    const fp = `k:${staffKey}:${Math.floor(eventMs / 5000)}`;
    if (wasFingerprintProcessed(fp)) return false;
    markFingerprint(fp);
    return true;
  })();
}

export function getStaffState(key) {
  return getDb().prepare("SELECT * FROM staff_state WHERE staff_key = ?").get(key);
}

/** employees.json dagi ism o'zgarganda SQLite dagi eski staff_name larni yangilash */
export function syncStaffNamesFromEmployees(employees = { staff: {} }) {
  const d = getDb();
  let updated = 0;
  for (const [key, s] of Object.entries(employees.staff || {})) {
    const name = `${s.firstName || ""} ${s.lastName || ""}`.trim();
    if (!name) continue;
    updated += d.prepare("UPDATE staff_state SET staff_name=? WHERE staff_key=? AND staff_name!=?").run(name, key, name).changes;
    updated += d.prepare("UPDATE daily_stats SET staff_name=? WHERE staff_key=? AND staff_name!=?").run(name, key, name).changes;
    updated += d.prepare("UPDATE monthly_stats SET staff_name=? WHERE staff_key=? AND staff_name!=?").run(name, key, name).changes;
    updated += d.prepare("UPDATE daily_points SET staff_name=? WHERE staff_key=? AND staff_name!=?").run(name, key, name).changes;
    updated += d.prepare("UPDATE monthly_points SET staff_name=? WHERE staff_key=? AND staff_name!=?").run(name, key, name).changes;
  }
  return updated;
}

export function saveStaffState(row) {
  getDb()
    .prepare(
      `INSERT INTO staff_state (staff_key, staff_name, status, session_start_ms, last_scan_ms, day_key, day_worked_ms, had_leave, last_leave_ms, first_in_ms)
       VALUES (@staff_key, @staff_name, @status, @session_start_ms, @last_scan_ms, @day_key, @day_worked_ms, @had_leave, @last_leave_ms, @first_in_ms)
       ON CONFLICT(staff_key) DO UPDATE SET
         staff_name=excluded.staff_name, status=excluded.status, session_start_ms=excluded.session_start_ms,
         last_scan_ms=excluded.last_scan_ms, day_key=excluded.day_key, day_worked_ms=excluded.day_worked_ms,
         had_leave=excluded.had_leave, last_leave_ms=excluded.last_leave_ms, first_in_ms=excluded.first_in_ms`
    )
    .run(row);
}

export function finalizeDayDebt(
  staffKey,
  staffName,
  dk,
  pk,
  dayWorkedMs,
  shiftMs = SHIFT_MS,
  { firstInMs = null, lastOutMs = null } = {}
) {
  const worked = safeMs(dayWorkedMs);
  const shift = safeMs(shiftMs);
  const debtMs = Math.max(0, shift - worked);
  getDb()
    .prepare(
      `INSERT INTO daily_stats (day_key, period_key, staff_key, staff_name, worked_ms, debt_ms, first_in_ms, last_out_ms)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(day_key, staff_key) DO UPDATE SET
         worked_ms=excluded.worked_ms,
         debt_ms=excluded.debt_ms,
         staff_name=excluded.staff_name,
         first_in_ms=CASE WHEN excluded.first_in_ms IS NOT NULL THEN excluded.first_in_ms ELSE daily_stats.first_in_ms END,
         last_out_ms=CASE WHEN excluded.last_out_ms IS NOT NULL THEN excluded.last_out_ms ELSE daily_stats.last_out_ms END`
    )
    .run(dk, pk, staffKey, staffName, worked, debtMs, firstInMs, lastOutMs);
  return debtMs;
}

export function getPeriodTimesheetRows(periodKey) {
  return getDb()
    .prepare(
      `SELECT ds.day_key, ds.staff_key, ds.staff_name, ds.worked_ms,
              ds.first_in_ms, ds.last_out_ms,
              COALESCE(dp.late_ms, 0) AS late_ms,
              COALESCE(dp.debt_ms, ds.debt_ms, 0) AS debt_ms,
              COALESCE(dp.overtime_ms, 0) AS overtime_ms
       FROM daily_stats ds
       LEFT JOIN daily_points dp ON dp.day_key = ds.day_key AND dp.staff_key = ds.staff_key
       WHERE ds.period_key = ?
       ORDER BY ds.staff_key, ds.day_key`
    )
    .all(periodKey);
}

export function getTimesheetRowsInRange(fromKey, toKey) {
  return getDb()
    .prepare(
      `SELECT ds.day_key, ds.staff_key, ds.staff_name, ds.worked_ms,
              ds.first_in_ms, ds.last_out_ms,
              COALESCE(dp.late_ms, 0) AS late_ms,
              COALESCE(dp.debt_ms, ds.debt_ms, 0) AS debt_ms,
              COALESCE(dp.overtime_ms, 0) AS overtime_ms
       FROM daily_stats ds
       LEFT JOIN daily_points dp ON dp.day_key = ds.day_key AND dp.staff_key = ds.staff_key
       WHERE ds.day_key >= ? AND ds.day_key <= ?
       ORDER BY ds.staff_key, ds.day_key`
    )
    .all(fromKey, toKey);
}

export function listTimesheetMonths(limit = 12) {
  const fromDb = getDb()
    .prepare(
      `SELECT DISTINCT period_key AS ym
       FROM daily_stats
       ORDER BY ym DESC
       LIMIT ?`
    )
    .all(limit)
    .map((r) => r.ym);
  const cur = periodKey();
  const set = new Set(fromDb);
  set.add(cur);
  return [...set].sort((a, b) => b.localeCompare(a)).slice(0, limit);
}

export function syncMonthlyForStaff(pk, staffKey, staffName) {
  const agg = getDb()
    .prepare(
      `SELECT COALESCE(SUM(worked_ms),0) w, COALESCE(SUM(debt_ms),0) d, COUNT(*) days
       FROM daily_stats WHERE period_key=? AND staff_key=?`
    )
    .get(pk, staffKey);
  getDb()
    .prepare(
      `INSERT INTO monthly_stats (period_key, staff_key, staff_name, worked_ms, debt_ms, work_days)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(period_key, staff_key) DO UPDATE SET
         staff_name=excluded.staff_name, worked_ms=excluded.worked_ms,
         debt_ms=excluded.debt_ms, work_days=excluded.work_days`
    )
    .run(pk, staffKey, staffName, agg.w, agg.d, agg.days);
}

export function getMonthlyForStaff(pk, staffKey) {
  return getDb()
    .prepare(
      "SELECT worked_ms, debt_ms, work_days FROM monthly_stats WHERE period_key=? AND staff_key=?"
    )
    .get(pk, staffKey);
}

/** Oy balansi (ms): jami plus − jami minus */
export function getMonthBalanceMs(pk, staffKey) {
  const row = getDb()
    .prepare(
      `SELECT
         COALESCE(SUM(COALESCE(dp.overtime_ms, 0)), 0) AS ot,
         COALESCE(SUM(COALESCE(dp.debt_ms, ds.debt_ms, 0)), 0) AS debt
       FROM daily_stats ds
       LEFT JOIN daily_points dp ON dp.day_key = ds.day_key AND dp.staff_key = ds.staff_key
       WHERE ds.period_key = ? AND ds.staff_key = ?`
    )
    .get(pk, staffKey);
  return (row?.ot || 0) - (row?.debt || 0);
}

export function getMonthlyLeaderboard(pk) {
  return getDb()
    .prepare(
      "SELECT staff_name, worked_ms, debt_ms, work_days FROM monthly_stats WHERE period_key=? AND worked_ms > 0 ORDER BY worked_ms DESC"
    )
    .all(pk);
}

export function getMonthlyDebtors(pk) {
  return getDb()
    .prepare(
      "SELECT staff_name, worked_ms, debt_ms, work_days FROM monthly_stats WHERE period_key=? AND debt_ms > 0 ORDER BY debt_ms DESC"
    )
    .all(pk);
}

export function getTodayDailyStats(dk) {
  return getDb()
    .prepare(
      "SELECT staff_key, staff_name, worked_ms, debt_ms FROM daily_stats WHERE day_key=? ORDER BY staff_name"
    )
    .all(dk);
}

/** Bazada ma'lumot bor kunlar (daily_stats + staff_state) */
export function listDataDays(limit = 40) {
  const d = getDb();
  const fromDaily = d
    .prepare(
      `SELECT day_key, COUNT(*) AS cnt, COALESCE(SUM(worked_ms),0) AS worked_ms
       FROM daily_stats GROUP BY day_key ORDER BY day_key DESC LIMIT ?`
    )
    .all(limit);
  const fromState = d
    .prepare(
      `SELECT day_key, COUNT(*) AS cnt, COALESCE(SUM(day_worked_ms),0) AS worked_ms
       FROM staff_state
       WHERE day_key != '' AND (day_worked_ms > 0 OR status = 'in')
       GROUP BY day_key`
    )
    .all();

  const map = new Map();
  for (const r of fromDaily) {
    map.set(r.day_key, { day_key: r.day_key, cnt: r.cnt, worked_ms: r.worked_ms });
  }
  for (const r of fromState) {
    const prev = map.get(r.day_key);
    if (prev) {
      prev.cnt = Math.max(prev.cnt, r.cnt);
      prev.worked_ms = Math.max(prev.worked_ms, r.worked_ms);
    } else {
      map.set(r.day_key, { day_key: r.day_key, cnt: r.cnt, worked_ms: r.worked_ms });
    }
  }
  return [...map.values()].sort((a, b) => b.day_key.localeCompare(a.day_key)).slice(0, limit);
}

/** Hodimning ma'lumot bor kunlari (test tozalash uchun) */
export function listStaffDataDays(staffKey, limit = 15) {
  const d = getDb();
  const keys = new Set();
  for (const r of d
    .prepare("SELECT day_key FROM daily_stats WHERE staff_key=? ORDER BY day_key DESC LIMIT ?")
    .all(staffKey, limit)) {
    keys.add(r.day_key);
  }
  for (const r of d
    .prepare("SELECT day_key FROM daily_points WHERE staff_key=? ORDER BY day_key DESC LIMIT ?")
    .all(staffKey, limit)) {
    keys.add(r.day_key);
  }
  const st = getStaffState(staffKey);
  if (st?.day_key) keys.add(st.day_key);

  return [...keys]
    .sort((a, b) => b.localeCompare(a))
    .slice(0, limit)
    .map((day_key) => {
      const ds = d
        .prepare("SELECT worked_ms, debt_ms FROM daily_stats WHERE day_key=? AND staff_key=?")
        .get(day_key, staffKey);
      const dp = d
        .prepare("SELECT day_total FROM daily_points WHERE day_key=? AND staff_key=?")
        .get(day_key, staffKey);
      const live = st?.day_key === day_key ? st : null;
      return {
        day_key,
        worked_ms: ds?.worked_ms ?? live?.day_worked_ms ?? 0,
        debt_ms: ds?.debt_ms ?? 0,
        day_total: dp?.day_total ?? 0,
        in_now: live?.status === "in",
      };
    });
}

function staffDisplayName(staffKey, employees, fallback = "") {
  const s = employees.staff?.[staffKey];
  if (fallback) return fallback;
  if (s?.firstName || s?.lastName) {
    return `${s.firstName || ""} ${s.lastName || ""}`.trim();
  }
  return staffKey;
}

/** Faqat bitta hodimning bitta kuni — test sessiyasini tozalash */
export function resetStaffDayData(staffKey, dayKey, employees = { staff: {} }) {
  return getDb().transaction(() => {
    const pk = periodKey(new Date(`${dayKey}T12:00:00+05:00`).getTime());
    const row = getDb()
      .prepare("SELECT staff_name FROM daily_stats WHERE day_key=? AND staff_key=?")
      .get(dayKey, staffKey);
    const st = getStaffState(staffKey);
    const name = staffDisplayName(staffKey, employees, row?.staff_name || st?.staff_name);

    const dailyRows = getDb()
      .prepare("DELETE FROM daily_stats WHERE day_key=? AND staff_key=?")
      .run(dayKey, staffKey).changes;
    const pointsRows = getDb()
      .prepare("DELETE FROM daily_points WHERE day_key=? AND staff_key=?")
      .run(dayKey, staffKey).changes;

    let stateReset = 0;
    if (st?.day_key === dayKey) {
      getDb().prepare("DELETE FROM staff_state WHERE staff_key=?").run(staffKey);
      stateReset = 1;
    }

    syncMonthlyForStaff(pk, staffKey, name);
    syncMonthlyPoints(pk, staffKey, name);

    return { dayKey, staffKey, staffName: name, dailyRows, pointsRows, stateReset };
  })();
}

/** Tanlangan kun ma'lumotlarini o'chirish, oylik statistikani qayta hisoblash */
export function deleteDayData(dayKey, employees = { staff: {} }) {
  return getDb().transaction(() => {
    const rows = getDb()
      .prepare(
        "SELECT period_key, staff_key, staff_name FROM daily_stats WHERE day_key=?"
      )
      .all(dayKey);

    getDb().prepare("DELETE FROM daily_stats WHERE day_key=?").run(dayKey);
    deleteDayPoints(dayKey);

    const affectedStaff = getDb()
      .prepare("SELECT staff_key, staff_name FROM staff_state WHERE day_key=?")
      .all(dayKey);

    getDb()
      .prepare(
        `UPDATE staff_state SET
           status='out', session_start_ms=NULL, day_worked_ms=0, had_leave=0,
           last_leave_ms=NULL, first_in_ms=NULL, day_key=''
         WHERE day_key=?`
      )
      .run(dayKey);

    const syncSet = new Map();
    for (const r of rows) syncSet.set(`${r.period_key}:${r.staff_key}`, r);
    for (const r of affectedStaff) {
      const pk = periodKey(new Date(`${dayKey}T12:00:00+05:00`).getTime());
      const s = employees.staff?.[r.staff_key];
      const name =
        r.staff_name ||
        (s?.firstName && s?.lastName ? `${s.firstName} ${s.lastName}` : r.staff_key);
      syncSet.set(`${pk}:${r.staff_key}`, {
        period_key: pk,
        staff_key: r.staff_key,
        staff_name: name,
      });
    }

    for (const r of syncSet.values()) {
      syncMonthlyForStaff(r.period_key, r.staff_key, r.staff_name || r.staff_key);
      syncMonthlyPoints(r.period_key, r.staff_key, r.staff_name || r.staff_key);
    }

    return { dayKey, dailyRows: rows.length, staffRows: affectedStaff.length };
  })();
}

export function isPeriodClosed(pk) {
  return getDb().prepare("SELECT closed FROM period_meta WHERE period_key=?").get(pk)?.closed === 1;
}

export function closePeriod(pk) {
  getDb()
    .prepare(
      "INSERT INTO period_meta (period_key, closed, closed_at) VALUES (?,1,datetime('now')) ON CONFLICT(period_key) DO UPDATE SET closed=1, closed_at=datetime('now')"
    )
    .run(pk);
}

export function getMeta(key) {
  return getDb().prepare("SELECT value FROM bot_meta WHERE key=?").get(key)?.value;
}

export function setMeta(key, value) {
  getDb()
    .prepare("INSERT INTO bot_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(key, value);
}

export function resetAllAttendance() {
  const d = getDb();
  d.exec(`
    DELETE FROM staff_state;
    DELETE FROM daily_stats;
    DELETE FROM monthly_stats;
    DELETE FROM event_serial;
    DELETE FROM bot_meta WHERE key LIKE 'close_sent_%';
  `);
  resetAllPoints();
}

export function shouldRunMonthClose() {
  const d = Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent", day: "numeric" }).format(new Date())
  );
  if (d !== 2) return null;
  const pk = periodKey();
  if (isPeriodClosed(pk)) return null;
  if (getMeta(`close_sent_${pk}`)) return null;
  return pk;
}
