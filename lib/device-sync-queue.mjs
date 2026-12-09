/** Railway volume: terminalga yuklash navbati (Sklad LAN bridge uchun). */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { staffFacePath } from "./device-face-upload.mjs";

const QUEUE_NAME = "device-sync-queue.json";
const COMPLETED_KEEP = 40;

/** Davrbek, Asadbek, Shuxrat — masofadan terminalga yuklash */
export const DEFAULT_TERMINAL_UPLOAD_KEYS = ["6510829704", "2051507685", "2053863653"];

function queueFile(dataDir) {
  return path.join(dataDir, QUEUE_NAME);
}

function loadState(dataDir) {
  const f = queueFile(dataDir);
  try {
    const raw = JSON.parse(fs.readFileSync(f, "utf8"));
    if (Array.isArray(raw.jobs)) return raw;
  } catch {
    /* yangi */
  }
  return { jobs: [] };
}

function saveState(dataDir, state) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(queueFile(dataDir), JSON.stringify(state, null, 2));
}

function pruneCompleted(jobs) {
  const pending = jobs.filter((j) => j.status === "pending");
  const done = jobs
    .filter((j) => j.status !== "pending")
    .sort((a, b) => String(b.completedAt || "").localeCompare(String(a.completedAt || "")));
  return [...pending, ...done.slice(0, COMPLETED_KEEP)];
}

export function listPendingJobs(dataDir) {
  const state = loadState(dataDir);
  return state.jobs.filter((j) => j.status === "pending");
}

export function enqueueStaffKeys(dataDir, keys, { requestedBy = "" } = {}) {
  const unique = [...new Set(keys.map((k) => String(k).trim()).filter(Boolean))];
  const state = loadState(dataDir);
  const pendingKeys = new Set(
    state.jobs.filter((j) => j.status === "pending").map((j) => j.staffKey)
  );
  const added = [];
  const skipped = [];

  for (const staffKey of unique) {
    if (pendingKeys.has(staffKey)) {
      skipped.push(staffKey);
      continue;
    }
    const job = {
      id: crypto.randomUUID(),
      staffKey,
      status: "pending",
      createdAt: new Date().toISOString(),
      requestedBy: requestedBy ? String(requestedBy) : "",
      completedAt: null,
      result: null,
    };
    state.jobs.push(job);
    pendingKeys.add(staffKey);
    added.push(job);
  }

  state.jobs = pruneCompleted(state.jobs);
  saveState(dataDir, state);
  return { added, skipped };
}

export function completeJob(dataDir, jobId, result) {
  const state = loadState(dataDir);
  const job = state.jobs.find((j) => j.id === jobId);
  if (!job || job.status !== "pending") {
    return { ok: false, error: "job_not_found" };
  }
  job.status = result?.ok ? "done" : "failed";
  job.completedAt = new Date().toISOString();
  job.result = result || {};
  state.jobs = pruneCompleted(state.jobs);
  saveState(dataDir, state);
  return { ok: true, job };
}

export function staffMetaForBridge(dataDir, employees, staffKey) {
  const s = employees.staff?.[staffKey];
  if (!s) return null;
  const facePath = staffFacePath(dataDir, staffKey, s);
  const name = s.deviceName || `${s.lastName || ""} ${s.firstName || ""}`.trim().toUpperCase();
  return {
    staffKey: String(staffKey),
    name,
    photoFile: s.photoFile || `faces/${staffKey}.jpg`,
    hasFace: fs.existsSync(facePath),
  };
}

export function readStaffFaceBuffer(dataDir, employees, staffKey) {
  const s = employees.staff?.[staffKey];
  if (!s) return null;
  const facePath = staffFacePath(dataDir, staffKey, s);
  if (!fs.existsSync(facePath)) return null;
  return { buf: fs.readFileSync(facePath), facePath };
}