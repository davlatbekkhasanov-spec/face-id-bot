/** Bugundan oldingi Face ID davomat/ball tarixini o'chirish (bir martalik). */

import fs from "fs";
import path from "path";
import { getDb, syncMonthlyForStaff } from "./db.mjs";
import { syncMonthlyPoints } from "./points-db.mjs";
import { dayKey, periodKey } from "./period.mjs";
import { syncTodayPointsToHub } from "./yordamchi-push.mjs";

const MARKER = ".faceid_purge_before_today";

function markerPath(dataDir) {
  return path.join(dataDir, MARKER);
}

export function clearFaceIdHistoryBeforeToday(dataDir, { keepDay = dayKey() } = {}) {
  const db = getDb();
  const tables = [
    ["daily_stats", "day_key"],
    ["daily_points", "day_key"],
    ["attendance_log", "day_key"],
    ["day_absence", "day_key"],
  ];
  let removed = 0;
  for (const [table, col] of tables) {
    removed += db.prepare(`DELETE FROM ${table} WHERE ${col} < ?`).run(keepDay).changes;
  }

  db.exec("DELETE FROM monthly_stats");
  db.exec("DELETE FROM monthly_points");

  const pk = periodKey(new Date(`${keepDay}T12:00:00+05:00`));
  const staffRows = db
    .prepare(`SELECT DISTINCT staff_key, staff_name FROM daily_stats WHERE day_key = ?`)
    .all(keepDay);
  for (const row of staffRows) {
    syncMonthlyForStaff(pk, row.staff_key, row.staff_name);
    syncMonthlyPoints(pk, row.staff_key, row.staff_name);
  }

  fs.writeFileSync(markerPath(dataDir), keepDay, "utf8");
  return { removed, keepDay, staff: staffRows.length };
}

function purgeAlreadyDone(dataDir, keepDay) {
  if (!fs.existsSync(markerPath(dataDir))) return false;
  const stored = fs.readFileSync(markerPath(dataDir), "utf8").trim();
  return stored >= keepDay;
}

export async function maybeClearFaceIdHistoryBeforeToday(dataDir, employees) {
  const keepDay = dayKey();
  if (purgeAlreadyDone(dataDir, keepDay)) {
    return { skipped: true };
  }
  const result = clearFaceIdHistoryBeforeToday(dataDir, { keepDay });
  const hub = await syncTodayPointsToHub(employees);
  console.log(
    `Face ID tarix tozalandi: ${result.removed} yozuv o'chirildi, bugun=${result.keepDay}, hub=${hub.pushed || 0}`
  );
  return { ...result, hub };
}
