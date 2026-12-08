/** Deploy oldin yaratilgan startup_*.db zaxiralaridan o'chirilgan KETDI vaqtlarini tiklash */

import fs from "fs";
import path from "path";
import Database from "better-sqlite3";
import { getDb } from "./db.mjs";
import { resolveStaffKey } from "./legacy-staff.mjs";
import { staffReplyLabel } from "./admin-ui.mjs";
import { computeDayShiftMetrics, applyDayShiftMetrics } from "./timesheet-metrics.mjs";
import { resolveDayTimesFromLogEvents } from "./attendance-log.mjs";

function canonStaffKey(key) {
  return resolveStaffKey(String(key || "").trim());
}

function listStartupDbBackups(dataDir) {
  const dir = path.join(dataDir, "backups");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((n) => n.startsWith("startup_") && n.endsWith(".db"))
    .map((n) => path.join(dir, n))
    .sort((a, b) => {
      try {
        return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
      } catch {
        return 0;
      }
    });
}

function bestKetdiFromBackupDb(backupPath, fromKey, toKey) {
  /** @type {Map<string, { firstIn: number, lastOut: number, workedMs: number, staffName: string }>} */
  const best = new Map();
  let bdb;
  try {
    bdb = new Database(backupPath, { readonly: true });
  } catch {
    return best;
  }

  try {
    const daily = bdb
      .prepare(
        `SELECT staff_key, staff_name, day_key, first_in_ms, last_out_ms, worked_ms
         FROM daily_stats
         WHERE day_key >= ? AND day_key <= ?
           AND first_in_ms IS NOT NULL AND last_out_ms IS NOT NULL`
      )
      .all(fromKey, toKey);

    for (const r of daily) {
      const sk = canonStaffKey(r.staff_key);
      const id = `${sk}:${r.day_key}`;
      const prev = best.get(id);
      if (!prev || r.last_out_ms > prev.lastOut) {
        best.set(id, {
          firstIn: r.first_in_ms,
          lastOut: r.last_out_ms,
          workedMs: r.worked_ms || 0,
          staffName: r.staff_name || "",
        });
      }
    }

    const groups = bdb
      .prepare(
        `SELECT staff_key, day_key FROM attendance_log
         WHERE day_key >= ? AND day_key <= ?
         GROUP BY staff_key, day_key`
      )
      .all(fromKey, toKey);

    for (const g of groups) {
      const sk = canonStaffKey(g.staff_key);
      const events = bdb
        .prepare(
          `SELECT kind, event_ms, worked_ms, first_in_ms, last_out_ms
           FROM attendance_log WHERE staff_key=? AND day_key=?
           ORDER BY event_ms ASC, id ASC`
        )
        .all(g.staff_key, g.day_key);
      const { firstIn, lastOut, workedMs } = resolveDayTimesFromLogEvents(events, null, sk);
      if (!firstIn || !lastOut) continue;
      const id = `${sk}:${g.day_key}`;
      const prev = best.get(id);
      if (!prev || lastOut > prev.lastOut) {
        best.set(id, {
          firstIn,
          lastOut,
          workedMs: workedMs || 0,
          staffName: "",
        });
      }
    }
  } finally {
    bdb.close();
  }
  return best;
}

/**
 * Joriy DB da ketdi yo'q kunlarga zaxiradan haqiqiy ketdi qo'yish.
 * @returns {{ restored: number, backups: number, samples: string[] }}
 */
export function restoreKetdiFromStartupBackups(dataDir, employees, fromKey, toKey) {
  const files = listStartupDbBackups(dataDir);
  if (!files.length) return { restored: 0, backups: 0, samples: [] };

  /** @type {Map<string, { firstIn: number, lastOut: number, workedMs: number, staffName: string }>} */
  const merged = new Map();
  for (const f of files) {
    const chunk = bestKetdiFromBackupDb(f, fromKey, toKey);
    for (const [id, row] of chunk) {
      const prev = merged.get(id);
      if (!prev || row.lastOut > prev.lastOut) merged.set(id, row);
    }
  }

  let restored = 0;
  const samples = [];
  const db = getDb();

  for (const [id, src] of merged) {
    const [staffKey, dayKey] = id.split(":");
    const staff = employees.staff?.[staffKey];
    if (!staff) continue;

    const cur = db
      .prepare(`SELECT first_in_ms, last_out_ms FROM daily_stats WHERE staff_key=? AND day_key=?`)
      .get(staffKey, dayKey);
    if (cur?.last_out_ms) continue;

    const firstIn = cur?.first_in_ms || src.firstIn;
    const lastOut = src.lastOut;
    if (!firstIn || !lastOut || lastOut < firstIn) continue;

    const worked =
      src.workedMs > 0 ? src.workedMs : Math.max(0, lastOut - firstIn);
    const metrics = computeDayShiftMetrics(staff, staffKey, {
      firstInMs: firstIn,
      lastOutMs: lastOut,
      workedMs: worked,
    });
    const name = src.staffName || staffReplyLabel(staff);
    applyDayShiftMetrics(staffKey, name, dayKey, {
      ...metrics,
      firstInMs: firstIn,
      lastOutMs: lastOut,
    }, employees);
    restored += 1;
    if (samples.length < 8) {
      samples.push(`${name} ${dayKey}`);
    }
  }

  return { restored, backups: files.length, samples };
}
