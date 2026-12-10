/**
 * Bir marta: navbatni olish, yuklash, chiqish (test / start).
 * .env da FACE_DEVICE_* va DEVICE_BRIDGE_SECRET kerak.
 */
import fs from "fs";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";
import fetch from "node-fetch";
import { uploadOneStaffFace } from "../lib/device-face-upload.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const envPath = path.join(root, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && process.env[m[1].trim()] === undefined) process.env[m[1].trim()] = m[2].trim();
  }
}

const cloudBase = (
  process.env.DEVICE_BRIDGE_URL ||
  process.env.WEBHOOK_PUBLIC_URL ||
  "https://faceidbot-production.up.railway.app"
)
  .trim()
  .replace(/\/$/, "");
const bridgeSecret = (process.env.DEVICE_BRIDGE_SECRET || "").trim();
const ip = (process.env.FACE_DEVICE_IP || "192.168.110.135").trim();
const user = (process.env.FACE_DEVICE_USER || "admin").trim();
const pass = process.env.FACE_DEVICE_PASSWORD || "";
const headers = { "x-bridge-secret": bridgeSecret };

async function cloudJson(pathname) {
  const res = await fetch(`${cloudBase}${pathname}`, { headers, timeout: 25000 });
  const text = await res.text();
  const json = JSON.parse(text);
  if (!res.ok) throw new Error(`${pathname} HTTP ${res.status}: ${text.slice(0, 200)}`);
  return json;
}

async function cloudPost(pathname, body) {
  const res = await fetch(`${cloudBase}${pathname}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    timeout: 25000,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${pathname} HTTP ${res.status}: ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

async function downloadFace(staffKey) {
  const res = await fetch(`${cloudBase}/api/device-sync/face/${encodeURIComponent(staffKey)}`, {
    headers,
    timeout: 60000,
  });
  if (!res.ok) throw new Error(`face ${staffKey}: HTTP ${res.status}`);
  const tmp = path.join(os.tmpdir(), `face-id-bridge-${staffKey}.jpg`);
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  return tmp;
}

const results = [];

async function processJob(job) {
  const staffKey = job.staffKey;
  const meta = await cloudJson(`/api/device-sync/staff/${encodeURIComponent(staffKey)}`);
  if (!meta?.hasFace) {
    await cloudPost("/api/device-sync/complete", {
      id: job.id,
      ok: false,
      error: "face_not_on_server",
      employeeNo: staffKey,
    });
    results.push({ staffKey, ok: false, error: "face_not_on_server" });
    return;
  }
  let facePath;
  try {
    facePath = await downloadFace(staffKey);
    const result = await uploadOneStaffFace({ ip, user, pass, staffKey, name: meta.name, facePath });
    await cloudPost("/api/device-sync/complete", {
      id: job.id,
      ok: result.ok,
      error: result.error || "",
      detail: result.detail || "",
      name: result.name || meta.name,
      employeeNo: staffKey,
    });
    results.push({ staffKey, ok: result.ok, error: result.error || result.detail || "" });
  } catch (e) {
    await cloudPost("/api/device-sync/complete", {
      id: job.id,
      ok: false,
      error: e.message,
      employeeNo: staffKey,
    });
    results.push({ staffKey, ok: false, error: e.message });
  } finally {
    if (facePath) try { fs.unlinkSync(facePath); } catch { /* */ }
  }
}

if (!bridgeSecret || !pass) {
  console.error(JSON.stringify({ error: "missing DEVICE_BRIDGE_SECRET or FACE_DEVICE_PASSWORD" }));
  process.exit(1);
}

const { jobs } = await cloudJson("/api/device-sync/jobs");
if (!jobs?.length) {
  console.log(JSON.stringify({ jobs: 0, results: [] }));
  process.exit(0);
}
for (const job of jobs) await processJob(job);
console.log(JSON.stringify({ jobs: jobs.length, terminal: ip, results }));