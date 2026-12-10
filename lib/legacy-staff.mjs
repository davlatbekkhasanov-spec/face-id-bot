/** Eski device/staff kalitlari → joriy staff kalit (ID o'zgarganda rasm va skan moslashadi). */

import fs from "fs";
import path from "path";

export const LEGACY_STAFF_KEY_MAP = {
  "5412958249": "8663341753",
  "8547365654": "1174833646",
  "6706402440": "8922128075",
  "924612402": "8922128075",
  "7844168817": "8922128075",
  "6001619806": "1800401851",
  "2": "2051507685",
  "7703650930": "2051507685",
  "7987730795": "2051507685",
  "6931958983": "6510829704",
  "5603088321": "6510829704",
  "6991673998": "2053863653",
};

/** Terminal `ev.name` (Hikvision) → joriy staff kalit. */
export const LEGACY_DEVICE_NAME_MAP = {
  "SAMADOV TULQIN": "1800401851",
  "SAMADOV TO'LQIN": "1800401851",
  "SAMADOV TO`LQIN": "1800401851",
  "UMAROV ELBEK": "2051507685",
  "RAJABBOEV PULAT": "2051507685",
  "MUSTAFOEV ABDULLO": "6510829704",
  "SAGDULLAEV YUNUS": "2053863653",
};

function normDeviceName(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[`'’ʻ]/g, "'")
    .replace(/\s+/g, " ");
}

export function resolveStaffKey(key) {
  const k = String(key || "").trim();
  return LEGACY_STAFF_KEY_MAP[k] || k;
}

export function resolveStaffKeyFromDeviceName(name, employees) {
  const n = normDeviceName(name);
  if (!n) return null;
  const mapped = LEGACY_DEVICE_NAME_MAP[n];
  if (mapped && employees?.staff?.[mapped]) return mapped;
  for (const [id, s] of Object.entries(employees?.staff || {})) {
    if (normDeviceName(s.deviceName) === n) return id;
    for (const alias of s.legacyDeviceNames || []) {
      if (normDeviceName(alias) === n) return id;
    }
  }
  return null;
}

export function legacyPhotoKeys(staffKey, staff) {
  const keys = new Set();
  for (const [oldKey, newKey] of Object.entries(LEGACY_STAFF_KEY_MAP)) {
    if (newKey === staffKey) keys.add(oldKey);
  }
  for (const lk of staff?.legacyStaffKeys || []) {
    keys.add(String(lk).trim());
  }
  return [...keys].filter(Boolean);
}

/** Volume'dagi eski rasm faylini yangi ID nomiga nusxalaydi (faqat canonical yo'q bo'lsa). */
function pickBetterDailyRow(a, b) {
  if (!a) return b;
  if (!b) return a;
  const score = (r) =>
    (r.first_in_ms && r.last_out_ms ? 4 : 0) +
    (r.worked_ms > 0 ? 2 : 0) +
    (r.debt_ms > 0 ? 1 : 0);
  return score(a) >= score(b) ? a : b;
}

/** SQLite: eski staff_key yozuvlarini yangi TG ID ga birlashtirish (oylik balans bo'linmasin). */
export function migrateLegacyStaffKeysInDb(db, employees) {
  if (!db) return { moved: 0, merged: 0 };
  let moved = 0;
  let merged = 0;

  const tx = db.transaction(() => {
    for (const [oldKey, newKey] of Object.entries(LEGACY_STAFF_KEY_MAP)) {
      if (!employees?.staff?.[newKey]) continue;

      const oldDaily = db
        .prepare("SELECT * FROM daily_stats WHERE staff_key = ?")
        .all(oldKey);
      for (const row of oldDaily) {
        const cur = db
          .prepare("SELECT * FROM daily_stats WHERE day_key = ? AND staff_key = ?")
          .get(row.day_key, newKey);
        if (cur) {
          const best = pickBetterDailyRow(cur, row);
          db.prepare(
            `UPDATE daily_stats SET
               staff_name = ?, worked_ms = ?, debt_ms = ?,
               first_in_ms = ?, last_out_ms = ?
             WHERE day_key = ? AND staff_key = ?`
          ).run(
            best.staff_name || cur.staff_name,
            best.worked_ms || 0,
            best.debt_ms || 0,
            best.first_in_ms ?? cur.first_in_ms,
            best.last_out_ms ?? cur.last_out_ms,
            row.day_key,
            newKey
          );
          db.prepare("DELETE FROM daily_stats WHERE day_key = ? AND staff_key = ?").run(
            row.day_key,
            oldKey
          );
          merged += 1;
        } else {
          db.prepare(
            "UPDATE daily_stats SET staff_key = ? WHERE day_key = ? AND staff_key = ?"
          ).run(newKey, row.day_key, oldKey);
          moved += 1;
        }
      }

      const oldPoints = db
        .prepare("SELECT day_key FROM daily_points WHERE staff_key = ?")
        .all(oldKey);
      for (const row of oldPoints) {
        const cur = db
          .prepare("SELECT 1 FROM daily_points WHERE day_key = ? AND staff_key = ?")
          .get(row.day_key, newKey);
        if (cur) {
          db.prepare("DELETE FROM daily_points WHERE day_key = ? AND staff_key = ?").run(
            row.day_key,
            oldKey
          );
        } else {
          db.prepare(
            "UPDATE daily_points SET staff_key = ? WHERE day_key = ? AND staff_key = ?"
          ).run(newKey, row.day_key, oldKey);
          moved += 1;
        }
      }

      for (const table of ["monthly_stats", "monthly_points"]) {
        const oldRows = db.prepare(`SELECT period_key FROM ${table} WHERE staff_key = ?`).all(oldKey);
        for (const row of oldRows) {
          const cur = db
            .prepare(`SELECT 1 FROM ${table} WHERE period_key = ? AND staff_key = ?`)
            .get(row.period_key, newKey);
          if (cur) {
            db.prepare(`DELETE FROM ${table} WHERE period_key = ? AND staff_key = ?`).run(
              row.period_key,
              oldKey
            );
          } else {
            db.prepare(
              `UPDATE ${table} SET staff_key = ? WHERE period_key = ? AND staff_key = ?`
            ).run(newKey, row.period_key, oldKey);
            moved += 1;
          }
        }
      }

      const logRows = db
        .prepare("UPDATE attendance_log SET staff_key = ? WHERE staff_key = ?")
        .run(newKey, oldKey);
      moved += logRows.changes || 0;

      try {
        const absRows = db
          .prepare("UPDATE day_absence SET staff_key = ? WHERE staff_key = ?")
          .run(newKey, oldKey);
        moved += absRows.changes || 0;
      } catch {
        /* day_absence yo'q */
      }

      const oldState = db.prepare("SELECT 1 FROM staff_state WHERE staff_key = ?").get(oldKey);
      const newState = db.prepare("SELECT 1 FROM staff_state WHERE staff_key = ?").get(newKey);
      if (oldState && !newState) {
        db.prepare("UPDATE staff_state SET staff_key = ? WHERE staff_key = ?").run(newKey, oldKey);
        moved += 1;
      } else if (oldState && newState) {
        db.prepare("DELETE FROM staff_state WHERE staff_key = ?").run(oldKey);
        merged += 1;
      }
    }
  });

  tx();
  return { moved, merged };
}

const REPLACEMENT_FROM = "2026-08-21";
const RETURN_DAY = "2026-10-27";

/** Diyorbek/Behzod kunlarini Abdullo/Pulat kalitidan qaytarish. */
export function unmergeReplacementHistory(db) {
  if (!db) return { moved: 0 };
  const pairs = [
    ["5603088321", "6931958983"],
    ["5868453167", "7987730795"],
  ];
  let moved = 0;
  const tx = db.transaction(() => {
    for (const [oldKey, newKey] of pairs) {
      const days = db
        .prepare(
          `SELECT day_key FROM daily_stats
            WHERE staff_key = ? AND day_key >= ? AND day_key < ?`
        )
        .all(newKey, REPLACEMENT_FROM, RETURN_DAY);
      for (const { day_key } of days) {
        const dest = db
          .prepare("SELECT 1 FROM daily_stats WHERE day_key = ? AND staff_key = ?")
          .get(day_key, oldKey);
        if (dest) {
          db.prepare("DELETE FROM daily_stats WHERE day_key = ? AND staff_key = ?").run(
            day_key,
            newKey
          );
        } else {
          db.prepare(
            "UPDATE daily_stats SET staff_key = ? WHERE day_key = ? AND staff_key = ?"
          ).run(oldKey, day_key, newKey);
        }
        moved += 1;
      }

      const pts = db
        .prepare(
          `SELECT day_key FROM daily_points
            WHERE staff_key = ? AND day_key >= ? AND day_key < ?`
        )
        .all(newKey, REPLACEMENT_FROM, RETURN_DAY);
      for (const { day_key } of pts) {
        const dest = db
          .prepare("SELECT 1 FROM daily_points WHERE day_key = ? AND staff_key = ?")
          .get(day_key, oldKey);
        if (dest) {
          db.prepare("DELETE FROM daily_points WHERE day_key = ? AND staff_key = ?").run(
            day_key,
            newKey
          );
        } else {
          db.prepare(
            "UPDATE daily_points SET staff_key = ? WHERE day_key = ? AND staff_key = ?"
          ).run(oldKey, day_key, newKey);
        }
        moved += 1;
      }

      try {
        db.prepare(
          `UPDATE attendance_log SET staff_key = ?
            WHERE staff_key = ? AND day_key >= ? AND day_key < ?`
        ).run(oldKey, newKey, REPLACEMENT_FROM, RETURN_DAY);
      } catch {
        /* skip */
      }
    }
  });
  tx();
  return { moved };
}

export function migrateLegacyFacePhotos(dataDir, bundledDir) {
  const facesDir = path.join(dataDir, "faces");
  fs.mkdirSync(facesDir, { recursive: true });
  let migrated = 0;
  for (const [oldKey, newKey] of Object.entries(LEGACY_STAFF_KEY_MAP)) {
    const oldPath = path.join(facesDir, `${oldKey}.jpg`);
    const newPath = path.join(facesDir, `${newKey}.jpg`);
    if (!fs.existsSync(oldPath) || fs.existsSync(newPath)) continue;
    const bundled = bundledDir
      ? [path.join(bundledDir, "faces", `${newKey}.jpg`), path.join(bundledDir, "..", "assets", "faces", `${newKey}.jpg`)]
      : [];
    if (bundled.some((p) => fs.existsSync(p))) continue;
    fs.copyFileSync(oldPath, newPath);
    migrated += 1;
    console.log(`Face photo: ${oldKey}.jpg → ${newKey}.jpg`);
  }
  return migrated;
}
