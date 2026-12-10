/**
 * Desktop kamuflyaj fotolarini Shoxijaxon kabi normalizePortrait (800×920) ga keltiradi.
 * Usage: node scripts/import-kamuflyaj-portraits.mjs
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { normalizePortrait } from "../lib/portrait.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktop = path.join(process.env.USERPROFILE || "", "Desktop");

const STAFF = [
  { key: "6510829704", name: "Davrbek", src: path.join(desktop, "Даврбек.jpg") },
  { key: "2051507685", name: "Asadbek", src: path.join(desktop, "Асадбек.jpg") },
  { key: "2053863653", name: "Shuxrat", src: path.join(desktop, "Шухрат.jpg") },
];

const assetsFaces = path.join(root, "assets", "faces");
const dataFaces = path.join(root, "data", "faces");
fs.mkdirSync(assetsFaces, { recursive: true });
fs.mkdirSync(dataFaces, { recursive: true });

const results = [];
for (const { key, name, src } of STAFF) {
  if (!fs.existsSync(src)) {
    results.push({ key, name, ok: false, error: "source_missing", src });
    continue;
  }
  const destAssets = path.join(assetsFaces, `${key}.jpg`);
  fs.copyFileSync(src, destAssets);
  await normalizePortrait(destAssets, destAssets);
  const destData = path.join(dataFaces, `${key}.jpg`);
  fs.copyFileSync(destAssets, destData);
  const sharp = (await import("sharp")).default;
  const meta = await sharp(destAssets).metadata();
  results.push({ key, name, ok: true, src, destAssets, width: meta.width, height: meta.height });
}

console.log(JSON.stringify({ peerReference: "8922128075", results }, null, 2));