/** Hikvision terminalga yuz va foydalanuvchi yuklash (mavjudlarni o'chirmaydi). */
import fs from "fs";
import path from "path";
import DigestFetch from "digest-fetch";
import { loadEmployeesFile } from "./register-wizard.mjs";

const FDID = "1";

export function createDeviceClient(ip, user, pass) {
  const client = new DigestFetch(user, pass);
  return {
    client,
    async api(method, urlPath, body, contentType) {
      const opts = { method, headers: {} };
      if (body !== undefined) {
        opts.body = body;
        if (contentType) opts.headers["Content-Type"] = contentType;
      }
      const res = await client.fetch(`http://${ip}${urlPath}`, opts);
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      return { status: res.status, text, json, ok: res.ok };
    },
  };
}

export function okResponse(r) {
  const sc = r.json?.statusCode ?? r.json?.UserInfoSearch?.responseStatusStrg;
  if (r.ok && (sc === 1 || sc === "OK" || sc === undefined)) return true;
  if (r.text.includes("OK") && r.status === 200) return true;
  return false;
}

export async function backupDeviceUsers(api) {
  const body = JSON.stringify({
    UserInfoSearchCond: { searchID: "1", searchResultPosition: 0, maxResults: 100 },
  });
  const r = await api(
    "POST",
    "/ISAPI/AccessControl/UserInfo/Search?format=json",
    body,
    "application/json"
  );
  if (!okResponse(r)) throw new Error(`Backup search failed: ${r.status} ${r.text.slice(0, 200)}`);
  const users = r.json?.UserInfoSearch?.UserInfo || [];
  return Array.isArray(users) ? users : users ? [users] : [];
}

export async function resizeJpeg(srcPath, maxBytes = 190_000) {
  const sharp = (await import("sharp")).default;
  let quality = 88;
  let buf = await sharp(srcPath)
    .rotate()
    .resize(640, 640, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality })
    .toBuffer();
  while (buf.length > maxBytes && quality > 40) {
    quality -= 8;
    buf = await sharp(srcPath)
      .rotate()
      .resize(640, 640, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality })
      .toBuffer();
  }
  return buf;
}

async function upsertUser(api, employeeNo, name, exists = false, dryRun = false) {
  const payload = {
    UserInfo: {
      employeeNo: String(employeeNo),
      name,
      userType: "normal",
      Valid: {
        enable: true,
        beginTime: "2026-01-01T00:00:00",
        endTime: "2036-12-31T23:59:59",
        timeType: "local",
      },
      doorRight: "1",
      RightPlan: [{ doorNo: 1, planTemplateNo: "1" }],
      groupId: Number(process.env.FACE_DEVICE_GROUP_ID || "1"),
    },
  };
  if (dryRun) return { ok: true, dry: true };
  const urlPath = exists
    ? "/ISAPI/AccessControl/UserInfo/Modify?format=json"
    : "/ISAPI/AccessControl/UserInfo/Record?format=json";
  const method = exists ? "PUT" : "POST";
  const r = await api(method, urlPath, JSON.stringify(payload), "application/json");
  if (!okResponse(r) && !exists && r.json?.subStatusCode === "employeeNoAlreadyExist") {
    return upsertUser(api, employeeNo, name, true, dryRun);
  }
  return { ok: okResponse(r), detail: r.text.slice(0, 300) };
}

async function deleteFace(api, employeeNo, dryRun = false) {
  if (dryRun) return { ok: true, dry: true };
  const payload = JSON.stringify({
    FPID: [{ value: String(employeeNo) }],
    faceLibType: "blackFD",
    FDID,
  });
  const r = await api(
    "PUT",
    "/ISAPI/Intelligent/FDLib/FDSearch/Delete?format=json",
    payload,
    "application/json"
  );
  const sub = r.json?.subStatusCode || "";
  const ok = okResponse(r) || sub === "NoFace" || sub === "faceLibNotExist";
  return { ok, detail: r.text.slice(0, 300) };
}

async function uploadFace(api, employeeNo, jpegBuf, dryRun = false) {
  if (dryRun) return { ok: true, dry: true };
  const boundary = `----Hikvision${Date.now()}`;
  const meta = JSON.stringify({
    faceLibType: "blackFD",
    FDID,
    FPID: String(employeeNo),
  });
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="FaceDataRecord"\r\n` +
      `Content-Type: application/json\r\n\r\n` +
      `${meta}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="FaceImage"; filename="face.jpg"\r\n` +
      `Content-Type: image/jpeg\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const body = Buffer.concat([head, jpegBuf, tail]);
  const r = await api(
    "POST",
    "/ISAPI/Intelligent/FDLib/FaceDataRecord?format=json",
    body,
    `multipart/form-data; boundary=${boundary}`
  );
  return { ok: okResponse(r), detail: r.text.slice(0, 300) };
}

export function staffFacePath(dataDir, staffKey, staff) {
  const rel = staff?.photoFile || `faces/${staffKey}.jpg`;
  return path.join(dataDir, rel);
}

/**
 * @param {object} opts
 * @param {string} opts.ip
 * @param {string} opts.user
 * @param {string} opts.pass
 * @param {string} opts.dataDir
 * @param {string[]} [opts.staffKeys]
 * @param {boolean} [opts.dryRun]
 * @param {string} [opts.backupDir] — JSON backup yozish (ixtiyoriy)
 */
export async function uploadStaffKeysToDevice({
  ip,
  user,
  pass,
  dataDir,
  staffKeys = null,
  dryRun = false,
  backupDir = null,
}) {
  const { api } = createDeviceClient(ip, user, pass);

  const info = await api("GET", "/ISAPI/System/deviceInfo");
  if (!info.ok) throw new Error(`Ulanish yo'q: ${info.status}`);

  const existing = await backupDeviceUsers(api);
  if (backupDir) {
    fs.mkdirSync(backupDir, { recursive: true });
    const file = path.join(backupDir, `device-users-${Date.now()}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify({ ip, savedAt: new Date().toISOString(), users: existing }, null, 2)
    );
  }

  const existingNos = new Set(existing.map((u) => String(u.employeeNo)));
  const { staff } = loadEmployeesFile(dataDir);
  const results = [];

  for (const [key, s] of Object.entries(staff)) {
    if (staffKeys && !staffKeys.includes(key)) continue;
    const employeeNo = String(key);
    const name = s.deviceName || `${s.lastName} ${s.firstName}`.toUpperCase();
    const facePath = staffFacePath(dataDir, key, s);

    if (!fs.existsSync(facePath)) {
      results.push({ name, employeeNo, ok: false, error: "Rasm yo'q" });
      continue;
    }

    const exists = existingNos.has(employeeNo);
    const userRes = await upsertUser(api, employeeNo, name, exists, dryRun);
    if (!userRes.ok) {
      results.push({ name, employeeNo, ok: false, step: "user", detail: userRes.detail });
      continue;
    }

    if (exists) {
      await deleteFace(api, employeeNo, dryRun);
    }

    const jpeg = await resizeJpeg(facePath);
    const faceRes = await uploadFace(api, employeeNo, jpeg, dryRun);
    if (!faceRes.ok) {
      results.push({ name, employeeNo, ok: false, step: "face", detail: faceRes.detail });
      continue;
    }
    results.push({ name, employeeNo, ok: true });
  }

  return { results, existingCount: existing.length };
}

/** Bridge: bitta hodim — employees.jsonsiz, tayyor rasm yo'li bilan */
export async function uploadOneStaffFace({
  ip,
  user,
  pass,
  staffKey,
  name,
  facePath,
  dryRun = false,
}) {
  const { api } = createDeviceClient(ip, user, pass);
  const existing = await backupDeviceUsers(api);
  const existingNos = new Set(existing.map((u) => String(u.employeeNo)));
  const employeeNo = String(staffKey);
  const exists = existingNos.has(employeeNo);

  if (!fs.existsSync(facePath)) {
    return { ok: false, employeeNo, name, error: "Rasm yo'q" };
  }

  const userRes = await upsertUser(api, employeeNo, name, exists, dryRun);
  if (!userRes.ok) {
    return { ok: false, employeeNo, name, step: "user", detail: userRes.detail };
  }
  if (exists) {
    await deleteFace(api, employeeNo, dryRun);
  }
  const jpeg = await resizeJpeg(facePath);
  const faceRes = await uploadFace(api, employeeNo, jpeg, dryRun);
  if (!faceRes.ok) {
    return { ok: false, employeeNo, name, step: "face", detail: faceRes.detail };
  }
  return { ok: true, employeeNo, name };
}