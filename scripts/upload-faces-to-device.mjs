/**
 * Hodimlarni Hikvision terminalga yuklash (mavjudlarni O'CHIRMAYDI).
 * Avval backup, keyin qo'shish/yangilash.
 *
 * Usage: node scripts/upload-faces-to-device.mjs [--dry-run] [--only=STAFF_KEY]
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { uploadStaffKeysToDevice } from "../lib/device-face-upload.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const dataDir = path.join(root, "data");
const dryRun = process.argv.includes("--dry-run");
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const onlyKey = onlyArg ? onlyArg.split("=")[1] : null;

for (const line of fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim();
}

const ip = (process.env.FACE_DEVICE_IP || "192.168.0.28").trim();
const user = (process.env.FACE_DEVICE_USER || "admin").trim();
const pass = process.env.FACE_DEVICE_PASSWORD || "";

if (!pass) {
  console.error("FACE_DEVICE_PASSWORD yo'q");
  process.exit(1);
}

async function main() {
  console.log(`Terminal: ${ip} | dryRun=${dryRun}`);
  const staffKeys = onlyKey ? [onlyKey] : null;
  const backupDir = path.join(dataDir, "backups");
  const { results, existingCount } = await uploadStaffKeysToDevice({
    ip,
    user,
    pass,
    dataDir,
    staffKeys,
    dryRun,
    backupDir,
  });

  for (const r of results) {
    const label = r.name || r.employeeNo;
    if (r.ok) console.log(`✓ ${label}`);
    else console.log(`✗ ${label}:`, r.error || r.detail || r.step);
  }

  console.log(`\n=== Yakun: ${results.filter((x) => x.ok).length}/${results.length} muvaffaqiyatli ===`);
  console.log(`Terminalda backup: ${existingCount} hodim`);

  const failed = results.filter((x) => !x.ok);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error("FATAL:", e.message);
  process.exit(1);
});