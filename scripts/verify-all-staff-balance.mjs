/** Barcha xodimlar uchun KETDI oylik balans = tabel balans ekanini tekshirish */
import path from "path";
import { fileURLToPath } from "url";
import { loadEmployees } from "../lib/attendance-core.mjs";
import { auditAllStaffBalances } from "../lib/balance-audit.mjs";
import { initDb } from "../lib/db.mjs";
import { initAttendanceLogSchema } from "../lib/attendance-log.mjs";
import { initPointsSchema } from "../lib/points-db.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataDir = process.env.DATABASE_DIR || path.join(root, "data");

function initSchemas() {
  initDb(dataDir);
  initAttendanceLogSchema();
  initPointsSchema();
}

function main() {
  initSchemas();
  const employees = loadEmployees(dataDir);
  const r = auditAllStaffBalances(employees);
  for (const line of r.lines) console.log(line);
  process.exit(r.fail > 0 ? 1 : 0);
}

main();
