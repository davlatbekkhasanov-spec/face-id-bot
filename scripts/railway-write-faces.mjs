/**
 * Run on Railway (SSH / one-off): copy bundled assets/faces → /data/faces (overwrites).
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "assets", "faces");
const destDir = "/data/faces";

const KEYS = [
  "6510829704",
  "6931958983",
  "5603088321",
  "2051507685",
  "7987730795",
  "7703650930",
  "2",
  "2053863653",
  "6991673998",
];

fs.mkdirSync(destDir, { recursive: true });
for (const key of KEYS) {
  const src = path.join(srcDir, `${key}.jpg`);
  if (!fs.existsSync(src)) {
    console.log("skip missing", key);
    continue;
  }
  const dest = path.join(destDir, `${key}.jpg`);
  fs.copyFileSync(src, dest);
  console.log("wrote", dest, fs.statSync(dest).size);
}