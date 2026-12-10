/**
 * Set groupId on terminal users to match working staff (default group 1).
 * Usage: node scripts/fix-device-group.mjs [--dry-run] [staffKey ...]
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  createDeviceClient,
  backupDeviceUsers,
  okResponse,
} from "../lib/device-face-upload.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const line of fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim();
}

const ip = (process.env.FACE_DEVICE_IP || "192.168.110.227").trim();
const user = (process.env.FACE_DEVICE_USER || "admin").trim();
const pass = process.env.FACE_DEVICE_PASSWORD || "";
const dryRun = process.argv.includes("--dry-run");
const keys = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const targetGroupId = Number(process.env.FACE_DEVICE_GROUP_ID || "1");
const targetKeys =
  keys.length > 0
    ? keys
    : ["6510829704", "2051507685", "2053863653"];

const { api } = createDeviceClient(ip, user, pass);
const users = await backupDeviceUsers(api);

const peers = users.filter((u) => Number(u.groupId) === targetGroupId && u.name);
const sample = peers[0];

console.log(
  JSON.stringify({
    ip,
    totalUsers: users.length,
    peersInGroup: peers.length,
    targetGroupId,
    samplePeer: sample
      ? { employeeNo: sample.employeeNo, name: sample.name, groupId: sample.groupId }
      : null,
  })
);

async function modifyUser(u, full) {
  const payload = {
    UserInfo: {
      employeeNo: String(u.employeeNo),
      name: u.name,
      userType: u.userType || "normal",
      Valid: u.Valid || {
        enable: true,
        beginTime: "2026-01-01T00:00:00",
        endTime: "2036-12-31T23:59:59",
        timeType: "local",
      },
      doorRight: u.doorRight || "1",
      RightPlan: u.RightPlan || [{ doorNo: 1, planTemplateNo: "1" }],
      groupId: targetGroupId,
      belongGroup: u.belongGroup ?? "",
    },
  };
  if (dryRun) return { ok: true, dry: true };
  const r = await api(
    "PUT",
    "/ISAPI/AccessControl/UserInfo/Modify?format=json",
    JSON.stringify(payload),
    "application/json"
  );
  return { ok: okResponse(r), detail: r.text.slice(0, 250) };
}

const results = [];
for (const key of targetKeys) {
  const u = users.find((x) => String(x.employeeNo) === String(key));
  if (!u) {
    results.push({ key, ok: false, error: "not_on_device" });
    continue;
  }
  const before = Number(u.groupId);
  const r = await modifyUser(u);
  const users2 = await backupDeviceUsers(api);
  const after = users2.find((x) => String(x.employeeNo) === String(key));
  results.push({
    key,
    name: u.name,
    beforeGroupId: before,
    afterGroupId: after ? Number(after.groupId) : null,
    ok: r.ok && after && Number(after.groupId) === targetGroupId,
    detail: r.detail,
  });
}
console.log(JSON.stringify({ results }, null, 2));