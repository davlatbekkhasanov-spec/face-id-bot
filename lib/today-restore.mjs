/** Bugungi kun — terminal JSON + (faqat bo'sh qolganlar uchun) yordamchi hub. */

import fs from "fs";
import path from "path";
import { attendanceDayKey } from "./period.mjs";
import { importDeviceBackfillJson, backfillFromDevice } from "./device-backfill.mjs";
import { restoreAllAttendanceData } from "./attendance-log.mjs";
import { backfillKeldiKetdiFromHub } from "./hub-backfill.mjs";
import { recalculateShiftMetricsInRange } from "./timesheet-metrics.mjs";
import { getDb } from "./db.mjs";
import { applyAllManualDayTimesInRange } from "./manual-day-times.mjs";
import { repairKeldiOnlyDaysFromLog } from "./ketdi-repair.mjs";
import { restoreKetdiFromStartupBackups } from "./backup-ketdi-restore.mjs";

function terminalJsonPaths(dataDir, bundledDir, dayKey) {
  return [
    path.join(bundledDir, "backups", `${dayKey}-terminal.json`),
    path.join(dataDir, "backups", `${dayKey}-terminal.json`),
  ].filter((f) => fs.existsSync(f));
}

const OCT_2026_RANGE_FILE = "2026-10-01_2026-10-09-terminal.json";

/** Oktyabr 1–9: terminal JSON (noto'g'ri 12:23 ketdi va bo'sh kataklarni almashtirish). */
export function restoreOctober2026Terminal(dataDir, employees, bundledDir) {
  const marker = path.join(dataDir, ".restored_oct_2026_terminal_v3");
  if (fs.existsSync(marker)) return { skipped: true };

  const paths = [
    path.join(bundledDir, "backups", OCT_2026_RANGE_FILE),
    path.join(dataDir, "backups", OCT_2026_RANGE_FILE),
  ].filter((f) => fs.existsSync(f));
  if (!paths.length) return { skipped: true, reason: "oct json yo'q" };

  try {
    getDb()
      .prepare("DELETE FROM attendance_log WHERE day_key >= ? AND day_key <= ?")
      .run("2026-10-01", "2026-10-09");
  } catch {
    /* db yo'q */
  }

  const payload = JSON.parse(fs.readFileSync(paths[0], "utf8"));
  payload.force = true;
  const terminal = importDeviceBackfillJson(payload, employees, { force: true });
  const restored = restoreAllAttendanceData(employees);
  try {
    recalculateShiftMetricsInRange(employees, "2026-10-01", "2026-10-09");
  } catch {
    /* ignore */
  }
  const manual = applyAllManualDayTimesInRange(employees, "2026-10-01", "2026-10-09");
  fs.writeFileSync(marker, new Date().toISOString(), "utf8");
  console.log(
    `Oktyabr 1–9 terminal tiklandi: ${terminal.imported}/${terminal.total}, daily=${restored.fromLog}, manual=${manual}`
  );
  return { terminal, restored };
}

/** Zaxira DB + hub + jurnal — o'chirilgan KETDI (butun oktyabr). */
export async function repairMissingKetdiAllSources(dataDir, employees) {
  const marker = path.join(dataDir, ".ketdi_repair_all_sources_v1");
  if (fs.existsSync(marker)) return { skipped: true };

  const toKey = attendanceDayKey(Date.now());
  const fromKey = "2026-10-01";

  const backup = restoreKetdiFromStartupBackups(dataDir, employees, fromKey, toKey);
  const hub = await backfillKeldiKetdiFromHub(employees, fromKey, toKey, { force: false });
  const restored = restoreAllAttendanceData(employees);
  const fromLog = repairKeldiOnlyDaysFromLog(employees, fromKey, toKey);
  let manual = 0;
  try {
    manual = applyAllManualDayTimesInRange(employees, fromKey, toKey);
  } catch {
    /* ignore */
  }
  try {
    recalculateShiftMetricsInRange(employees, fromKey, toKey);
  } catch {
    /* ignore */
  }

  const payload = {
    at: new Date().toISOString(),
    backup,
    hub,
    fromLog,
    manual,
  };
  fs.writeFileSync(marker, JSON.stringify(payload), "utf8");
  console.log(
    `KETDI tiklash: zaxira=${backup.restored}/${backup.backups} db, hub=${hub.imported}/${hub.total ?? "?"}, log=${fromLog}, manual=${manual}` +
      (backup.samples?.length ? ` | masalan: ${backup.samples.join(", ")}` : "")
  );
  return payload;
}

/** @deprecated — repairMissingKetdiAllSources */
export async function restoreOctober2026HubKetdi(dataDir, employees) {
  return repairMissingKetdiAllSources(dataDir, employees);
}

export function isPrivateLanIp(ip) {
  const h = String(ip || "").trim();
  if (!h) return true;
  if (/^192\.168\./.test(h) || /^10\./.test(h) || /^127\./.test(h) || h === "localhost") {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

/** Keldi-only kunlarga terminaldan ikkinchi skan (KETDI) — force=false, ketdi ustiga yozmaydi. */
export async function repairKeldiOnlyFromLiveTerminal(dataDir, employees) {
  const marker = path.join(dataDir, ".repair_ketdi_live_terminal_v1");
  if (fs.existsSync(marker)) return { skipped: true };

  const ip = (process.env.FACE_DEVICE_IP || "").trim();
  const user = (process.env.FACE_DEVICE_USER || "").trim();
  const pass = process.env.FACE_DEVICE_PASSWORD || process.env.FACE_DEVICE_PASS || "";
  if (!ip || !user || !pass) {
    return { skipped: true, reason: "FACE_DEVICE_* yo'q" };
  }
  if (isPrivateLanIp(ip)) {
    return {
      skipped: true,
      reason: "terminal LAN IP — Railway bulutdan ulanmaydi (ofisdan script ishlating)",
    };
  }

  const toKey = attendanceDayKey(Date.now());
  let terminal = { imported: 0, rows: [] };
  try {
    terminal = await backfillFromDevice({
      ip,
      user,
      pass,
      fromKey: "2026-10-01",
      toKey,
      employees,
      force: false,
    });
  } catch (e) {
    console.warn("Terminal ketdi tiklash:", e.message);
    return { skipped: true, reason: e.message };
  }

  const restored = restoreAllAttendanceData(employees);
  const fromLog = repairKeldiOnlyDaysFromLog(employees, "2026-10-01", toKey);
  let manual = 0;
  try {
    manual = applyAllManualDayTimesInRange(employees, "2026-10-01", toKey);
  } catch {
    /* ignore */
  }
  try {
    recalculateShiftMetricsInRange(employees, "2026-10-01", toKey);
  } catch {
    /* ignore */
  }

  const withKetdi = (terminal.rows || []).filter((r) => r.last_out_ms).length;
  fs.writeFileSync(
    marker,
    JSON.stringify({ at: new Date().toISOString(), withKetdi, imported: terminal.imported }),
    "utf8"
  );
  console.log(
    `Terminal ketdi tiklash 2026-10-01..${toKey}: ${withKetdi} kun ketdi bilan, logFix=${fromLog}, daily=${restored.fromLog}, manual=${manual}`
  );
  return { terminal, restored, manual, withKetdi, fromLog };
}

function staffKeysFromPayload(payload) {
  const keys = new Set();
  for (const row of payload?.days || []) {
    const k = String(row.staff_key || row.staffKey || "").trim();
    if (k) keys.add(k);
  }
  return keys;
}

/** Hub faqat terminalda yo'q hodimlar uchun (noto'g'ri qayta yuborilgan vaqtlarni ustiga yozmasin). */
async function hubFillMissingOnly(employees, dayKey) {
  const hub = await backfillKeldiKetdiFromHub(employees, dayKey, dayKey, { force: false });
  return hub;
}

export async function restoreTodayTimes(dataDir, employees, bundledDir) {
  const dayKey = attendanceDayKey(Date.now());
  const marker = path.join(dataDir, `.restored_terminal_v2_${dayKey}`);
  if (fs.existsSync(marker)) return { skipped: true, dayKey };

  const paths = terminalJsonPaths(dataDir, bundledDir, dayKey);
  if (!paths.length) return { skipped: true, dayKey, reason: "terminal json yo'q" };

  const payload = JSON.parse(fs.readFileSync(paths[0], "utf8"));
  const terminalKeys = staffKeysFromPayload(payload);
  const terminal = importDeviceBackfillJson(payload, employees, { force: true });

  let hub = { imported: 0, skipped: 0 };
  try {
    hub = await hubFillMissingOnly(employees, dayKey);
  } catch (e) {
    hub = { imported: 0, skipped: 0, reason: e.message };
  }

  const restored = restoreAllAttendanceData(employees);
  try {
    recalculateShiftMetricsInRange(employees, dayKey, dayKey);
  } catch {
    /* ignore */
  }

  fs.writeFileSync(marker, JSON.stringify({ at: new Date().toISOString(), terminalKeys: [...terminalKeys] }), "utf8");
  console.log(
    `Bugun (${dayKey}) vaqtlar tiklandi: terminal=${terminal.imported}/${terminal.total}, hub=${hub.imported}, daily=${restored.fromLog}`
  );
  return { dayKey, terminal, hub, restored, terminalKeys: [...terminalKeys] };
}
