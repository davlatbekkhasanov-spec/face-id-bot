/** Shoxijaxon yuzini ID=1 dan 6706402440 ga ko'chirish */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import DigestFetch from "digest-fetch";
import sharp from "sharp";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const line of fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim();
}

const ip = process.env.FACE_DEVICE_IP;
const client = new DigestFetch(process.env.FACE_DEVICE_USER, process.env.FACE_DEVICE_PASSWORD);
const FDID = "1";
const NEW_ID = "6706402440";

async function api(method, urlPath, body, contentType) {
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
  return { status: res.status, text, json };
}

function ok(r) {
  const sc = r.json?.statusCode ?? r.json?.UserInfoSearch?.responseStatusStrg;
  const sub = r.json?.subStatusCode || "";
  if (sub === "NoFace" || sub === "faceLibNotExist") return true;
  return r.status === 200 && (sc === 1 || sc === "OK" || sc === undefined);
}

async function deleteFace(FPID) {
  const body = JSON.stringify({
    FPID: [{ value: String(FPID) }],
    faceLibType: "blackFD",
    FDID,
  });
  return api("PUT", "/ISAPI/Intelligent/FDLib/FDSearch/Delete?format=json", body, "application/json");
}

async function deleteUser(employeeNo) {
  const body = JSON.stringify({
    UserInfoDelCond: { EmployeeNoList: [{ employeeNo: String(employeeNo) }] },
  });
  return api("PUT", "/ISAPI/AccessControl/UserInfo/Delete?format=json", body, "application/json");
}

async function uploadFace(FPID, jpegBuf) {
  const boundary = `----Hikvision${Date.now()}`;
  const meta = JSON.stringify({ faceLibType: "blackFD", FDID, FPID: String(FPID) });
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
  const multipart = Buffer.concat([head, jpegBuf, tail]);
  const ct = `multipart/form-data; boundary=${boundary}`;
  let r = await api("PUT", "/ISAPI/Intelligent/FDLib/FDModify?format=json", multipart, ct);
  if (!ok(r)) {
    r = await api("POST", "/ISAPI/Intelligent/FDLib/FaceDataRecord?format=json", multipart, ct);
  }
  return r;
}

console.log(`Terminal: ${ip}`);

console.log("1) Eski user (ID=1) o'chirish...");
let r = await deleteUser("1");
console.log("   ", ok(r) ? "OK" : r.text.slice(0, 150));

console.log("2) Eski yuz (ID=1) o'chirish...");
r = await deleteFace("1");
console.log("   ", ok(r) ? "OK" : r.text.slice(0, 150));

console.log("3) Yangi yuz (6706402440) yuklash...");
const facePath = path.join(root, "data", "faces", `${NEW_ID}.jpg`);
const jpeg = await sharp(facePath)
  .rotate()
  .resize(640, 640, { fit: "inside", withoutEnlargement: true })
  .jpeg({ quality: 88 })
  .toBuffer();
r = await uploadFace(NEW_ID, jpeg);
console.log("   ", ok(r) ? `OK (${jpeg.length} bytes)` : r.text.slice(0, 200));
if (!ok(r)) process.exit(1);

console.log("4) Tekshiruv:");
const body = JSON.stringify({
  UserInfoSearchCond: { searchID: "9", searchResultPosition: 0, maxResults: 100 },
});
const res = await client.fetch(`http://${ip}/ISAPI/AccessControl/UserInfo/Search?format=json`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body,
});
const arr = [].concat(JSON.parse(await res.text())?.UserInfoSearch?.UserInfo || []);
for (const u of arr) {
  const n = (u.name || "").toUpperCase();
  if (n.includes("SHOXI") || n.includes("IBOD") || u.employeeNo === NEW_ID || u.employeeNo === "1") {
    console.log(`   ${u.employeeNo}  ${u.name}`);
  }
}
console.log("✅ Tayyor");
