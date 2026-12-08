/**
 * Bugundan oldingi Face ID tarixini o'chirish + hub sync.
 * Railway: node scripts/clear-faceid-history.mjs
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { initDb } from "../lib/db.mjs";
import { initAttendanceLogSchema } from "../lib/attendance-log.mjs";
import { loadEmployees } from "../lib/attendance-core.mjs";
import { maybeClearFaceIdHistoryBeforeToday } from "../lib/clear-history.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.DATABASE_DIR || path.join(root, "data");

for (const line of fs.existsSync(path.join(root, ".env"))
  ? fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)
  : []) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim();
}

initDb(dataDir);
initAttendanceLogSchema();
const employees = loadEmployees(dataDir);

const force = process.argv.includes("--force");
const marker = path.join(dataDir, ".faceid_purge_before_today");
if (force && fs.existsSync(marker)) fs.unlinkSync(marker);

const r = await maybeClearFaceIdHistoryBeforeToday(dataDir, employees);
console.log(JSON.stringify(r, null, 2));
