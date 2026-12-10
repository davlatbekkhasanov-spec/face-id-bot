/**
 * Desktop Cyrillic portraits → assets/faces + project store (exact bytes, no re-encode).
 */
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktop = path.join(os.homedir(), "Desktop");
const STORE_ID = "bc-021aa541-9498-4a72-ac86-eac489c974c0";

const MAP = [
  { desktopName: "Даврбек.jpg", storeName: "davrbek.jpg", key: "6510829704", legacy: ["6931958983", "5603088321"] },
  { desktopName: "Асадбек.jpg", storeName: "asadbek.jpg", key: "2051507685", legacy: ["7987730795", "7703650930", "2"] },
  { desktopName: "Шухрат.jpg", storeName: "shuxrat.jpg", key: "2053863653", legacy: ["6991673998"] },
];

function sha8(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex").slice(0, 8);
}

function copyExact(src, dest) {
  const buf = fs.readFileSync(src);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return { dest, size: buf.length, sha256_8: sha8(buf) };
}

const assetsFaces = path.join(root, "assets", "faces");
const dataFaces = path.join(root, "data", "faces");
const storeDir = path.join(os.homedir(), ".cursor", "stores", STORE_ID, "media", "kamuflyaj-portraits");

const report = [];
for (const row of MAP) {
  const src = path.join(desktop, row.desktopName);
  if (!fs.existsSync(src)) {
    report.push({ ...row, ok: false, error: "desktop_missing", src });
    continue;
  }
  const out = {
    desktopFile: row.desktopName,
    staffKey: row.key,
    copies: [],
  };
  out.copies.push(copyExact(src, path.join(assetsFaces, `${row.key}.jpg`)));
  out.copies.push(copyExact(src, path.join(dataFaces, `${row.key}.jpg`)));
  out.copies.push(copyExact(src, path.join(storeDir, row.storeName)));
  for (const lk of row.legacy) {
    out.copies.push(copyExact(src, path.join(assetsFaces, `${lk}.jpg`)));
    out.copies.push(copyExact(src, path.join(dataFaces, `${lk}.jpg`)));
  }
  out.ok = true;
  out.sha256_8 = out.copies[0].sha256_8;
  out.size = out.copies[0].size;
  report.push(out);
}

console.log(JSON.stringify({ report }, null, 2));