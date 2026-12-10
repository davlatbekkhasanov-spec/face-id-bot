import fs from "fs";
import { createRequire } from "module";

const require = createRequire(import.meta.url);

const dataDir = process.env.DATA_DIR || "/data";
const empPath = `${dataDir}/employees.json`;
const dbPath = `${dataDir}/faceid.db`;

const emp = JSON.parse(fs.readFileSync(empPath, "utf8"));
const shuxrat = emp.staff?.["2053863653"];
const yunus = emp.staff?.["6991673998"];
const muslim = emp.staff?.["5732350707"];

console.log(
  JSON.stringify(
    {
      empPath,
      hasShuxrat: !!shuxrat,
      shuxrat,
      hasYunus: !!yunus,
      faceShuxrat: fs.existsSync(`${dataDir}/faces/2053863653.jpg`),
      faceYunus: fs.existsSync(`${dataDir}/faces/6991673998.jpg`),
      muslimFaceRegistered: muslim?.faceRegistered,
    },
    null,
    2
  )
);

let Database;
try {
  Database = require("better-sqlite3");
} catch {
  console.log("no sqlite");
  process.exit(0);
}

const db = new Database(dbPath, { readonly: true });
const recent = db
  .prepare(
    `SELECT staff_key, staff_name, kind, clock, created_at FROM attendance_log
     WHERE staff_key IN ('2053863653','6991673998','5732350707')
     ORDER BY id DESC LIMIT 15`
  )
  .all();
console.log(JSON.stringify({ recentLog: recent }, null, 2));