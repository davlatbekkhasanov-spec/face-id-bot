#!/usr/bin/env node
/** Bugun — terminaldan o'qib bazaga majburiy yozish (ofis tarmog'i). */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { loadEmployees } from "../lib/attendance-core.mjs";
import { initAttendanceLogSchema } from "../lib/attendance-log.mjs";
import { initDb } from "../lib/db.mjs";
import { resolveDataDir } from "../lib/persist-data.mjs";
import { attendanceDayKey } from "../lib/period.mjs";
import { backfillFromDevice, exportDeviceBackfillPayload } from "../lib/device-backfill.mjs";
import { restoreTodayTimes } from "../lib/today-restore.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const envPath = path.join(root, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && process.env[m[1].trim()] === undefined) process.env[m[1].trim()] = m[2].trim();
  }
}

const dayKey = attendanceDayKey(Date.now());
const dataDir = resolveDataDir(path.join(root, "data"));
initDb(dataDir);
initAttendanceLogSchema();
const employees = loadEmployees(dataDir);

const ip = (process.env.FACE_DEVICE_IP || "192.168.110.224").trim();
const user = (process.env.FACE_DEVICE_USER || "admin").trim();
const pass = (process.env.FACE_DEVICE_PASSWORD || "").trim();
if (!pass) {
  console.error("FACE_DEVICE_PASSWORD yo'q");
  process.exit(1);
}

console.log(`Terminal ${ip} | kun: ${dayKey}`);
const result = await backfillFromDevice({
  ip,
  user,
  pass,
  fromKey: dayKey,
  toKey: dayKey,
  employees,
  dryRun: false,
  force: true,
});

const out = path.join(dataDir, "backups", `${dayKey}-terminal.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, exportDeviceBackfillPayload(result));

const marker = path.join(dataDir, `.restored_terminal_v2_${dayKey}`);
if (fs.existsSync(marker)) fs.unlinkSync(marker);

const restored = await restoreTodayTimes(dataDir, employees, path.join(root, "data"));
console.log(JSON.stringify({ result, restored }, null, 2));
