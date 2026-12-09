/**
 * Sklad 1 LAN — Railway navbatini o'qib terminalga yuz yuklaydi (outbound HTTP).
 * FACE_DEVICE_* faqat shu mashinadagi .env dan; bulut URL DEVICE_BRIDGE_*.
 *
 * Usage: node scripts/lan-device-bridge.mjs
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
const intervalMs = Math.max(10, Number(process.env.DEVICE_BRIDGE_POLL_SEC || 30)) * 1000;

if (!bridgeSecret) {
  console.error("DEVICE_BRIDGE_SECRET .env da yo'q (Railway bilan bir xil kalit)");
  process.exit(1);
}
if (!pass) {
  console.error("FACE_DEVICE_PASSWORD .env da yo'q");
  process.exit(1);
}

const headers = { "x-bridge-secret": bridgeSecret };

async function cloudJson(pathname) {
  const res = await fetch(`${cloudBase}${pathname}`, { headers, timeout: 25000 });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new Error(`${pathname} HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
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
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`face ${staffKey}: HTTP ${res.status} ${t.slice(0, 120)}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const tmp = path.join(os.tmpdir(), `face-id-bridge-${staffKey}.jpg`);
  fs.writeFileSync(tmp, buf);
  return tmp;
}

async function processJob(job) {
  const staffKey = job.staffKey;
  console.log(`→ Job ${job.id} | ${staffKey}`);
  const meta = await cloudJson(`/api/device-sync/staff/${encodeURIComponent(staffKey)}`);
  if (!meta?.hasFace) {
    await cloudPost("/api/device-sync/complete", {
      id: job.id,
      ok: false,
      error: "face_not_on_server",
      employeeNo: staffKey,
    });
    return;
  }

  let facePath;
  try {
    facePath = await downloadFace(staffKey);
    const result = await uploadOneStaffFace({
      ip,
      user,
      pass,
      staffKey,
      name: meta.name,
      facePath,
    });
    await cloudPost("/api/device-sync/complete", {
      id: job.id,
      ok: result.ok,
      error: result.error || "",
      detail: result.detail || "",
      name: result.name || meta.name,
      employeeNo: staffKey,
    });
    console.log(result.ok ? `  ✓ ${meta.name}` : `  ✗ ${result.error || result.detail}`);
  } catch (e) {
    console.warn("  xato:", e.message);
    await cloudPost("/api/device-sync/complete", {
      id: job.id,
      ok: false,
      error: e.message,
      employeeNo: staffKey,
    });
  } finally {
    if (facePath) {
      try {
        fs.unlinkSync(facePath);
      } catch {
        /* ignore */
      }
    }
  }
}

async function tick() {
  try {
    const { jobs } = await cloudJson("/api/device-sync/jobs");
    if (!jobs?.length) return;
    for (const job of jobs) {
      await processJob(job);
    }
  } catch (e) {
    console.warn("tick:", e.message);
  }
}

console.log(`LAN device bridge | cloud=${cloudBase} | terminal=${ip} | poll=${intervalMs / 1000}s`);
void tick();
setInterval(() => void tick(), intervalMs);