/**
 * Project store kamuflyaj-portraits → assets/faces (normalizePortrait 800×920, Shoxijaxon peer).
 * Usage: node scripts/import-kamuflyaj-portraits.mjs
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import os from "os";
import { normalizePortrait } from "../lib/portrait.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const STORE_ID = "bc-021aa541-9498-4a72-ac86-eac489c974c0";

function storePortraitDir() {
  if (process.env.KAMUFLYAJ_PORTRAITS_DIR?.trim()) {
    return process.env.KAMUFLYAJ_PORTRAITS_DIR.trim();
  }
  const rel = path.join("stores", STORE_ID, "media", "kamuflyaj-portraits");
  for (const base of [
    path.join(os.homedir(), ".cursor"),
    path.join(os.homedir(), "cursor"),
  ]) {
    const p = path.join(base, rel);
    if (fs.existsSync(p)) return p;
  }
  return path.join(os.homedir(), ".cursor", rel);
}

const portraitDir = storePortraitDir();

const STAFF = [
  { key: "6510829704", name: "Davrbek", src: path.join(portraitDir, "davrbek.jpg") },
  { key: "2051507685", name: "Asadbek", src: path.join(portraitDir, "asadbek.jpg") },
  { key: "2053863653", name: "Shuxrat", src: path.join(portraitDir, "shuxrat.jpg") },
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

console.log(
  JSON.stringify({ peerReference: "8922128075", portraitDir, results }, null, 2)
);