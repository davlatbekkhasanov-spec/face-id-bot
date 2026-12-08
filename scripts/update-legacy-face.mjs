/** Legacy employeeNo ga yuz yuklash — --id=8547365654 --name="AZATOVA DILNOZA" --photo=data/faces/1174833646.jpg */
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

const arg = (k, d = "") => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] || d;
const employeeNo = arg("id");
const name = arg("name");
const photo = arg("photo", "data/faces/1174833646.jpg");
if (!employeeNo || !name) {
  console.error("Usage: --id=... --name=... [--photo=...]");
  process.exit(1);
}

const ip = process.env.FACE_DEVICE_IP;
const client = new DigestFetch(process.env.FACE_DEVICE_USER || "admin", process.env.FACE_DEVICE_PASSWORD);
const FDID = "1";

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
  return r.status === 200 && (sc === 1 || sc === "OK" || sc === undefined);
}

const facePath = path.join(root, photo);
const jpeg = await sharp(facePath)
  .rotate()
  .resize(640, 640, { fit: "inside", withoutEnlargement: true })
  .jpeg({ quality: 88 })
  .toBuffer();

console.log(`Terminal: ${ip} | ${name} (${employeeNo})`);

const userBody = JSON.stringify({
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
  },
});
const userR = await api("PUT", "/ISAPI/AccessControl/UserInfo/Modify?format=json", userBody, "application/json");
console.log("user:", ok(userR) ? "OK" : userR.text.slice(0, 200));

async function uploadFace(method, urlPath) {
  const boundary = `----Hikvision${Date.now()}`;
  const meta = JSON.stringify({ faceLibType: "blackFD", FDID, FPID: String(employeeNo) });
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="FaceDataRecord"\r\nContent-Type: application/json\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Disposition: form-data; name="FaceImage"; filename="face.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return api(method, urlPath, Buffer.concat([head, jpeg, tail]), `multipart/form-data; boundary=${boundary}`);
}

for (const delBody of [
  JSON.stringify({ FPID: [{ value: String(employeeNo) }], faceLibType: "blackFD", FDID }),
  JSON.stringify({ FaceDataRecord: { faceLibType: "blackFD", FDID, FPID: String(employeeNo) } }),
]) {
  const delR = await api("PUT", "/ISAPI/Intelligent/FDLib/FDSearch/Delete?format=json", delBody, "application/json");
  const sub = delR.json?.subStatusCode || "";
  if (ok(delR) || sub === "NoFace" || sub === "faceLibNotExist") {
    console.log("delete: OK");
    break;
  }
}

let upR = await uploadFace("PUT", "/ISAPI/Intelligent/FDLib/FDModify?format=json");
if (!ok(upR)) {
  const delBody = JSON.stringify({ FPID: [{ value: String(employeeNo) }], faceLibType: "blackFD", FDID });
  await api("PUT", "/ISAPI/Intelligent/FDLib/FDSearch/Delete?format=json", delBody, "application/json");
  upR = await uploadFace("POST", "/ISAPI/Intelligent/FDLib/FaceDataRecord?format=json");
}
console.log("face:", ok(upR) ? `OK (${jpeg.length} bytes)` : upR.text.slice(0, 300));
process.exit(ok(upR) ? 0 : 1);
