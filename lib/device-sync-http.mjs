/** HTTP API — Sklad LAN bridge (outbound polling). */
import {
  listPendingJobs,
  completeJob,
  staffMetaForBridge,
  readStaffFaceBuffer,
} from "./device-sync-queue.mjs";

export function deviceBridgeConfigured() {
  return Boolean((process.env.DEVICE_BRIDGE_SECRET || "").trim());
}

export function bridgeAuthorized(req) {
  const secret = (process.env.DEVICE_BRIDGE_SECRET || "").trim();
  if (!secret) return false;
  const hdr = String(req.headers["x-bridge-secret"] || "").trim();
  if (hdr && hdr === secret) return true;
  const auth = String(req.headers.authorization || "").trim();
  if (auth === `Bearer ${secret}`) return true;
  return false;
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function parseUrl(req) {
  const host = req.headers.host || "localhost";
  return new URL(req.url || "/", `http://${host}`);
}

export async function handleDeviceSyncHttp(req, res, { dataDir, employees, rawBody = null }) {
  const url = parseUrl(req);
  if (!url.pathname.startsWith("/api/device-sync/")) {
    return false;
  }

  if (!deviceBridgeConfigured()) {
    json(res, 503, { error: "DEVICE_BRIDGE_SECRET sozlanmagan" });
    return true;
  }
  if (!bridgeAuthorized(req)) {
    json(res, 401, { error: "unauthorized" });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/device-sync/jobs") {
    const jobs = listPendingJobs(dataDir).map((j) => ({
      id: j.id,
      staffKey: j.staffKey,
      createdAt: j.createdAt,
    }));
    json(res, 200, { jobs });
    return true;
  }

  const staffMatch = url.pathname.match(/^\/api\/device-sync\/staff\/([^/]+)$/);
  if (req.method === "GET" && staffMatch) {
    const staffKey = decodeURIComponent(staffMatch[1]);
    const meta = staffMetaForBridge(dataDir, employees, staffKey);
    if (!meta) {
      json(res, 404, { error: "staff_not_found" });
      return true;
    }
    json(res, 200, meta);
    return true;
  }

  const faceMatch = url.pathname.match(/^\/api\/device-sync\/face\/([^/]+)$/);
  if (req.method === "GET" && faceMatch) {
    const staffKey = decodeURIComponent(faceMatch[1]);
    const face = readStaffFaceBuffer(dataDir, employees, staffKey);
    if (!face) {
      json(res, 404, { error: "face_not_found" });
      return true;
    }
    res.writeHead(200, {
      "Content-Type": "image/jpeg",
      "Cache-Control": "no-store",
    });
    res.end(face.buf);
    return true;
  }

  if (req.method === "POST" && url.pathname === "/api/device-sync/complete") {
    if (rawBody === null) {
      json(res, 400, { error: "body_required" });
      return true;
    }
    let parsed;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      json(res, 400, { error: "invalid_json" });
      return true;
    }
    const id = String(parsed.id || "").trim();
    if (!id) {
      json(res, 400, { error: "id_required" });
      return true;
    }
    const result = {
      ok: Boolean(parsed.ok),
      error: parsed.error || "",
      detail: parsed.detail || "",
      name: parsed.name || "",
      employeeNo: parsed.employeeNo || "",
    };
    const out = completeJob(dataDir, id, result);
    if (!out.ok) {
      json(res, 404, { error: out.error });
      return true;
    }
    json(res, 200, { ok: true, job: out.job });
    return true;
  }

  json(res, 404, { error: "not_found" });
  return true;
}