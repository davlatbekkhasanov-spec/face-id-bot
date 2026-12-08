import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";
import DigestFetch from "digest-fetch";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const line of fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim();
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
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, text, json };
}

function ok(r) {
  const sc = r.json?.statusCode ?? r.json?.subStatusCode;
  return r.status === 200 && (sc === 1 || sc === "OK" || sc === "ok" || sc === undefined);
}

async function enrollCrop(src, dest) {
  const meta = await sharp(src).rotate().metadata();
  const w = meta.width;
  const h = meta.height;
  const cropW = Math.round(w * 0.72);
  const cropH = Math.round(h * 0.52);
  const left = Math.max(0, Math.round((w - cropW) / 2));
  const top = Math.max(0, Math.round(h * 0.14));
  const height = Math.min(cropH, h - top);
  await sharp(src)
    .rotate()
    .extract({ left, top, width: Math.min(cropW, w - left), height })
    .resize(480, 640, { fit: "inside", withoutEnlargement: false })
    .jpeg({ quality: 92 })
    .toFile(dest);
  console.log("crop", dest, fs.statSync(dest).size, "from", `${w}x${h}`);
}

async function uploadOne(employeeNo, name, photo) {
  const jpeg = fs.readFileSync(photo);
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
  console.log(employeeNo, "user", ok(userR) ? "OK" : userR.text.slice(0, 180));
  for (const delBody of [
    JSON.stringify({ FPID: [{ value: String(employeeNo) }], faceLibType: "blackFD", FDID }),
    JSON.stringify({ FaceDataRecord: { faceLibType: "blackFD", FDID, FPID: String(employeeNo) } }),
  ]) {
    const delR = await api(
      "PUT",
      "/ISAPI/Intelligent/FDLib/FDSearch/Delete?format=json",
      delBody,
      "application/json"
    );
    console.log(employeeNo, "delete", ok(delR) ? "OK" : (delR.json?.subStatusCode || delR.text.slice(0, 80)));
  }
  const boundary = `----Hikvision${Date.now()}`;
  const meta = JSON.stringify({ faceLibType: "blackFD", FDID, FPID: String(employeeNo) });
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="FaceDataRecord"\r\nContent-Type: application/json\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Disposition: form-data; name="FaceImage"; filename="face.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const payload = Buffer.concat([head, jpeg, tail]);
  const ctype = `multipart/form-data; boundary=${boundary}`;
  let up = await api("PUT", "/ISAPI/Intelligent/FDLib/FDModify?format=json", payload, ctype);
  if (!ok(up)) {
    up = await api("POST", "/ISAPI/Intelligent/FDLib/FaceDataRecord?format=json", payload, ctype);
  }
  console.log(employeeNo, "face", ok(up) ? `OK ${jpeg.length}` : up.text.slice(0, 250));
}

const a = path.join(root, "data/faces/6931958983-enroll.jpg");
const p = path.join(root, "data/faces/7987730795-enroll.jpg");
await enrollCrop(path.join(root, "data/faces/6931958983.jpg"), a);
await enrollCrop(path.join(root, "data/faces/7987730795.jpg"), p);
await uploadOne("6931958983", "MUSTAFOEV ABDULLO", a);
await uploadOne("2", "RAJABBOEV PULAT", p);

const cfg = JSON.parse((await api("GET", "/ISAPI/AccessControl/CardReaderCfg/1?format=json")).text);
const r = cfg.CardReaderCfg;
console.log("threshold was", r.faceMatchThresholdN, r.faceMatchThreshold1);
r.faceMatchThresholdN = 75;
r.faceMatchThreshold1 = 75;
r.faceRecogizeTimeOut = 5;
const put = await api(
  "PUT",
  "/ISAPI/AccessControl/CardReaderCfg/1?format=json",
  JSON.stringify({ CardReaderCfg: r }),
  "application/json"
);
console.log("threshold set", ok(put) ? "OK" : "FAIL", (put.text || "").slice(0, 120));
