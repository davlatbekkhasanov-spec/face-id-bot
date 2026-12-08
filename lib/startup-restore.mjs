/** Deploy/start da zaxira JSON dan tabel tiklash (bir martalik marker). */

import fs from "fs";
import path from "path";
import { importDeviceBackfillJson } from "./device-backfill.mjs";
import { restoreAllAttendanceData } from "./attendance-log.mjs";
import { backfillKeldiKetdiFromHub } from "./hub-backfill.mjs";

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function mergeBackfillPayloads(payloads) {
  const days = [];
  const seen = new Set();
  for (const p of payloads) {
    for (const row of p?.days || []) {
      const key = `${row.staff_key || row.staffKey}:${row.day_key || row.dayKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      days.push(row);
    }
  }
  return { source: "face-id-terminal", days };
}

/** @param {string} dataDir volume yoki local data */
export async function maybeRestoreBundledBackfill(dataDir, employees, bundledDir) {
  const marker = path.join(dataDir, ".restored_sept_2026_v2");
  if (fs.existsSync(marker)) return { skipped: true };

  const files = [
    path.join(dataDir, "backups", "sept-2026-backfill.json"),
    path.join(bundledDir, "backups", "sept-2026-backfill.json"),
    path.join(bundledDir, "data", "backups", "sept-2026-backfill.json"),
    path.join(dataDir, "backups", "sept-11-only.json"),
    path.join(bundledDir, "backups", "sept-11-only.json"),
  ].filter((f) => fs.existsSync(f));

  const payloads = files.map(readJson).filter(Boolean);
  if (!payloads.length) return { skipped: true, reason: "backfill json yo'q" };

  const merged = mergeBackfillPayloads(payloads);
  const imported = importDeviceBackfillJson(merged, employees);
  const restored = restoreAllAttendanceData(employees);

  let hub = { imported: 0, skipped: 0 };
  try {
    hub = await backfillKeldiKetdiFromHub(employees, "2026-09-01", "2026-09-21");
  } catch (e) {
    hub = { imported: 0, skipped: 0, reason: e.message };
  }

  fs.writeFileSync(marker, new Date().toISOString(), "utf8");
  console.log(
    `Tabel tiklandi: device=${imported.imported}/${imported.total}, hub=${hub.imported}, daily=${restored.fromLog}`
  );
  return { imported, restored, hub };
}
