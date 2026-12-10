/** Push local JPG to production /data/faces via base64 over SSH stdin on remote. */
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const local = process.argv[2];
const staffKey = process.argv[3];
if (!local || !staffKey) {
  console.error("Usage: node scripts/push-face-railway.mjs <local.jpg> <staffKey>");
  process.exit(1);
}
const buf = fs.readFileSync(local);
const b64 = buf.toString("base64");
const remote = `/data/faces/${staffKey}.jpg`;
const script = `require('fs').writeFileSync('${remote}', Buffer.from(process.stdin.read().toString().trim(), 'base64')); console.log('ok', ${buf.length});`;
const r = spawnSync(
  "railway",
  ["ssh", "--", "node", "-e", script],
  { input: b64, encoding: "utf8", cwd: path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), maxBuffer: 20 * 1024 * 1024 }
);
process.stdout.write(r.stdout || "");
process.stderr.write(r.stderr || "");
process.exit(r.status ?? 1);