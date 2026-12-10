/**
 * Railway ONLY — keldi/ketdi (ATTENDANCE_TO_GROUP); hisobot → admin lichka.
 */
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { loadEmployees } from "./lib/attendance-core.mjs";
import { initDb, syncStaffNamesFromEmployees } from "./lib/db.mjs";
import { initAttendanceLogSchema, restoreAllAttendanceData } from "./lib/attendance-log.mjs";
import { handleFaceEvent } from "./lib/process-event.mjs";
import { getPollWatermarkMs } from "./lib/poll-watermark.mjs";
import { listAllShifts } from "./lib/shifts.mjs";
import { bootstrapPersistence, persistenceStatusLine, resolveDataDir } from "./lib/persist-data.mjs";
import { startTelegramPoll } from "./lib/telegram-poll.mjs";
import { ensureTelegramPolling } from "./lib/telegram-webhook.mjs";
import { parseAdminIds } from "./lib/access.mjs";
import { parseAdminDmId, parseAttendanceGroupIds, attendanceRouteLabel } from "./lib/chats.mjs";
import { syncTodayPointsToHub, hubConfigured, hubStatusLabel } from "./lib/yordamchi-push.mjs";
import {
  correctKeldiToShift,
  TODAY_KELDI_SHIFT_FIXES,
} from "./lib/correct-keldi-to-shift.mjs";
import { maybeRestoreBundledBackfill } from "./lib/startup-restore.mjs";
import {
  restoreOctober2026Terminal,
  repairMissingKetdiAllSources,
  repairKeldiOnlyFromLiveTerminal,
  restoreTodayTimes,
} from "./lib/today-restore.mjs";
import {
  LEGACY_STAFF_KEY_MAP,
  migrateLegacyStaffKeysInDb,
  unmergeReplacementHistory,
} from "./lib/legacy-staff.mjs";
import { recalculateShiftMetricsInRange } from "./lib/timesheet-metrics.mjs";
import { periodDayKeys, periodKey } from "./lib/period.mjs";
import { getDb } from "./lib/db.mjs";
import { logBalanceAudit } from "./lib/balance-audit.mjs";
import { handleDeviceSyncHttp } from "./lib/device-sync-http.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && process.env[m[1].trim()] === undefined) process.env[m[1].trim()] = m[2].trim();
  }
}

const BUNDLED_DIR = path.join(__dirname, "data");
const DATA_DIR = resolveDataDir(BUNDLED_DIR);
const BOT_TOKEN = (process.env.BOT_TOKEN || "").trim();
const GROUP_CHAT_IDS = parseAttendanceGroupIds();
const ADMIN_DM_ID = parseAdminDmId();
const WEBHOOK_PATH = (process.env.WEBHOOK_PATH || "/webhook/hikvision").trim();
const PORT = Number(process.env.PORT || 8080);

if (!BOT_TOKEN) {
  console.error("BOT_TOKEN yo'q");
  process.exit(1);
}
if (!GROUP_CHAT_IDS.length) {
  console.error("GROUP_ID yo'q (keldi/ketdi guruhga ketmaydi)");
  process.exit(1);
}
if (!ADMIN_DM_ID) {
  console.error("ADMIN_IDS yoki NOTIFY_CHAT_ID yo'q");
  process.exit(1);
}

fs.mkdirSync(DATA_DIR, { recursive: true });

function copyDirFiles(srcDir, destDir, { overwrite = false } = {}) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const f of fs.readdirSync(srcDir)) {
    if (!/\.(jpe?g|png)$/i.test(f)) continue;
    const src = path.join(srcDir, f);
    const dest = path.join(destDir, f);
    if (!overwrite && fs.existsSync(dest)) continue;
    fs.copyFileSync(src, dest);
  }
}

function mergeBundledEmployees() {
  const bundled = path.join(BUNDLED_DIR, "employees.json");
  const destEmp = path.join(DATA_DIR, "employees.json");
  if (!fs.existsSync(bundled)) return;
  const src = JSON.parse(fs.readFileSync(bundled, "utf8"));
  let dest = { staff: {} };
  if (fs.existsSync(destEmp)) {
    try {
      dest = JSON.parse(fs.readFileSync(destEmp, "utf8"));
    } catch { /* yangi */ }
  }
  dest.staff ||= {};
  const prev = dest.staff;
  const next = {};
  for (const [key, s] of Object.entries(src.staff || {})) {
    next[key] = { ...(prev[key] || {}), ...s };
    for (const f of [
      "shiftStart",
      "shiftEnd",
      "shiftHours",
      "plannedBreaks",
      "firstName",
      "lastName",
      "deviceName",
      "telegramId",
      "photoFile",
      "legacyStaffKeys",
      "legacyDeviceNames",
      "attendanceGroupId",
      "attendanceGroupIds",
    ]) {
      if (s[f] != null) next[key][f] = s[f];
    }
    if (s.noShift === true) {
      next[key].noShift = true;
      delete next[key].shiftStart;
      delete next[key].shiftEnd;
      delete next[key].shiftHours;
      delete next[key].plannedBreaks;
    } else {
      delete next[key].noShift;
    }
    if (s.plannedBreaks == null) delete next[key].plannedBreaks;
    delete next[key].shiftVariable;
  }
  for (const [oldKey, newKey] of Object.entries(LEGACY_STAFF_KEY_MAP)) {
    if (next[newKey] && next[oldKey]) delete next[oldKey];
  }
  dest.staff = next;
  delete dest.adminStaffPicker;
  if (Array.isArray(src.adminStaffExclude) && src.adminStaffExclude.length) {
    dest.adminStaffExclude = src.adminStaffExclude.map(String);
  } else {
    delete dest.adminStaffExclude;
  }
  fs.writeFileSync(destEmp, JSON.stringify(dest, null, 2));
}

function ensureBundledData() {
  const assets = path.join(__dirname, "assets");
  const destEmp = path.join(DATA_DIR, "employees.json");
  if (!fs.existsSync(destEmp)) {
    for (const src of [path.join(BUNDLED_DIR, "employees.json"), path.join(assets, "employees.json")]) {
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, destEmp);
        break;
      }
    }
  }
  mergeBundledEmployees();
  const assetsFaces = path.join(assets, "faces");
  const volumeFaces = path.join(DATA_DIR, "faces");
  copyDirFiles(assetsFaces, volumeFaces, { overwrite: true });
  copyDirFiles(path.join(BUNDLED_DIR, "faces"), volumeFaces, { overwrite: true });
  try {
    const employeesData = JSON.parse(fs.readFileSync(destEmp, "utf8"));
    ensureCanonicalStaffPhotos(volumeFaces, assetsFaces, employeesData);
    syncLegacyFacePhotos(DATA_DIR, employeesData);
    const lastCard = path.join(DATA_DIR, "last-card.json");
    if (fs.existsSync(lastCard)) {
      fs.unlinkSync(lastCard);
      console.log("last-card.json cleared (eski rasm cache)");
    }
  } catch { /* ignore */ }
}

/** Har bir hodim uchun canonical rasm — assets → volume (hisobot/kartochka bir xil). */
function ensureCanonicalStaffPhotos(facesDir, assetsFacesDir, employeesData) {
  fs.mkdirSync(facesDir, { recursive: true });
  let ensured = 0;
  for (const [key, s] of Object.entries(employeesData?.staff || {})) {
    const rel = s.photoFile || `faces/${key}.jpg`;
    const base = path.basename(rel);
    const dest = path.join(facesDir, base);
    const assetsSrc = path.join(assetsFacesDir, base);
    if (fs.existsSync(assetsSrc)) {
      fs.copyFileSync(assetsSrc, dest);
      ensured += 1;
      continue;
    }
    if (fs.existsSync(dest)) continue;
    for (const legacy of s.legacyStaffKeys || []) {
      const lk = String(legacy).trim();
      const legacyAssets = path.join(assetsFacesDir, `${lk}.jpg`);
      if (fs.existsSync(legacyAssets)) {
        fs.copyFileSync(legacyAssets, dest);
        ensured += 1;
        break;
      }
    }
  }
  if (ensured) console.log(`Staff face photos ensured: ${ensured}`);
}

/** Joriy rasmni legacy ID fayllariga nusxalaydi (eski Sindor rasm qolmasin). */
function syncLegacyFacePhotos(dataDir, employeesData) {
  const facesDir = path.join(dataDir, "faces");
  fs.mkdirSync(facesDir, { recursive: true });
  let synced = 0;
  for (const [key, s] of Object.entries(employeesData?.staff || {})) {
    const rel = s.photoFile || `faces/${key}.jpg`;
    const src = path.join(dataDir, rel);
    if (!fs.existsSync(src)) continue;
    for (const legacy of s.legacyStaffKeys || []) {
      const lk = String(legacy).trim();
      if (!lk || lk === key) continue;
      const dest = path.join(facesDir, `${lk}.jpg`);
      fs.copyFileSync(src, dest);
      synced += 1;
    }
  }
  if (synced) console.log(`Legacy face photos synced: ${synced}`);
}

const persist = bootstrapPersistence(DATA_DIR, BUNDLED_DIR);
ensureBundledData();
initDb(DATA_DIR);
initAttendanceLogSchema();
const employees = loadEmployees(DATA_DIR);
const nameSync = syncStaffNamesFromEmployees(employees);
if (nameSync) console.log(`Staff names synced in DB: ${nameSync} row(s)`);

try {
  const legacyMig = migrateLegacyStaffKeysInDb(getDb(), employees);
  if (legacyMig.moved || legacyMig.merged) {
    console.log(
      `Legacy staff keys DB: moved=${legacyMig.moved} merged=${legacyMig.merged}`
    );
  }
  const unmerged = unmergeReplacementHistory(getDb());
  if (unmerged.moved) {
    console.log(`Replacement history split: ${unmerged.moved} row`);
  }
  if (legacyMig.moved || legacyMig.merged || unmerged.moved) {
    const pk = periodKey();
    const keys = periodDayKeys(pk);
    if (keys.length) {
      const n = recalculateShiftMetricsInRange(employees, keys[0], keys[keys.length - 1]);
      console.log(`Oylik balans qayta hisob: ${n} kun (${pk})`);
    }
  }
} catch (e) {
  console.warn("Legacy staff migration:", e.message);
}

try {
  const restored = restoreAllAttendanceData(employees);
  if (restored.fromLog || restored.fromState) {
    console.log(`Attendance restore: log=${restored.fromLog} state=${restored.fromState}`);
  }
} catch (e) {
  console.warn("Attendance restore:", e.message);
}

try {
  const pk = periodKey();
  const keys = periodDayKeys(pk);
  if (keys.length) {
    const n = recalculateShiftMetricsInRange(employees, keys[0], keys[keys.length - 1]);
    console.log(`Metrikalar (tuzatilgan formula): ${n} kun (${pk})`);
  }
  const nOct = recalculateShiftMetricsInRange(employees, "2026-10-01", "2026-10-09");
  if (nOct) console.log(`Metrikalar oktyabr 1–9: ${nOct} kun qayta hisob`);
} catch (e) {
  console.warn("Metrikalar qayta hisob:", e.message);
}

try {
  logBalanceAudit(employees);
} catch (e) {
  console.warn("Balance audit:", e.message);
}

const ctx = {
  botToken: BOT_TOKEN,
  dataDir: DATA_DIR,
  groupChatId: GROUP_CHAT_IDS[0],
  groupChatIds: GROUP_CHAT_IDS,
  adminChatId: ADMIN_DM_ID,
  pollWatermarkMs: getPollWatermarkMs(),
  photoDirs: [path.join(__dirname, "assets")],
  employees,
  adminIds: parseAdminIds(),
};

const APP_VERSION = "1.16.28";

async function runStartupRestores() {
  try {
    restoreOctober2026Terminal(DATA_DIR, employees, BUNDLED_DIR);
    await repairMissingKetdiAllSources(DATA_DIR, employees);
    await repairKeldiOnlyFromLiveTerminal(DATA_DIR, employees);
    await restoreTodayTimes(DATA_DIR, employees, BUNDLED_DIR);
    await maybeRestoreBundledBackfill(DATA_DIR, employees, BUNDLED_DIR);
    try {
      const keldiFix = correctKeldiToShift(
        employees,
        TODAY_KELDI_SHIFT_FIXES.dayKey,
        TODAY_KELDI_SHIFT_FIXES.fixes
      );
      for (const row of keldiFix) {
        if (row.ok) {
          console.log(`Keldi tuzatildi: ${row.name} ${row.prevKeldi || "?"} → ${row.keldi}`);
        } else {
          console.warn(`Keldi tuzatilmadi ${row.staffKey}: ${row.error}`);
        }
      }
    } catch (e) {
      console.warn("Keldi tuzatish:", e.message);
    }
    const r = await syncTodayPointsToHub(employees);
    if (!hubConfigured()) {
      console.warn("YORDAMCHI_HUB_SECRET yo'q — yordamchi reytingga ball yuborilmaydi");
    } else if (r.pushed) {
      console.log(`Hub sync: ${r.pushed} hodim`);
    }
  } catch (e) {
    console.warn("Tabel tiklash/hub sync:", e.message);
  }
}

function parseBody(raw) {
  if (!raw) return null;
  if (raw.includes("{")) {
    try {
      const j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] || raw);
      const e = j.AccessControllerEvent || j.AcsEvent || j;
      return {
        name: e.employeeName || e.name,
        employeeNoString: e.employeeNoString || e.employeeNo,
        time: e.dateTime || e.time,
        minor: e.minor || e.subEventType,
        serialNo: e.serialNo,
      };
    } catch { /* xml */ }
  }
  const tag = (t) => {
    const m = raw.match(new RegExp(`<${t}[^>]*>([^<]*)</${t}>`, "i"));
    return m ? m[1].trim() : "";
  };
  const name = tag("employeeName") || tag("name");
  if (!name) return null;
  return {
    name,
    employeeNoString: tag("employeeNoString") || tag("employeeNo"),
    time: tag("dateTime") || tag("time"),
    minor: tag("minor"),
    serialNo: tag("serialNo"),
  };
}

function isClientDisconnect(err) {
  const code = err?.code;
  return code === "ECONNRESET" || code === "ECONNABORTED" || err?.message === "aborted";
}

async function readRequestBody(req) {
  const chunks = [];
  try {
    for await (const c of req) chunks.push(c);
  } catch (e) {
    if (isClientDisconnect(e)) return null;
    throw e;
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function handleHttpRequest(req, res) {
  req.on("error", (e) => {
    if (!isClientDisconnect(e)) console.warn("req error:", e.message || e);
  });
  res.on("error", (e) => {
    if (!isClientDisconnect(e)) console.warn("res error:", e.message || e);
  });

  try {
    if (req.method === "GET" && (req.url === "/" || req.url === "/health")) {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(
        `face-id-bot ok v${APP_VERSION}\nkeldi/ketdi: ${attendanceRouteLabel(ctx)}\n${hubStatusLabel()}\n${persistenceStatusLine(DATA_DIR, persist.dbPath)}`
      );
      return;
    }
    if (req.method === "GET" && req.url === "/shifts") {
      const rows = listAllShifts(employees);
      const lines = rows.map((r) => `${r.name.padEnd(22)} | ${r.shift}`);
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(["=== HODIMLAR SMENASI (12 soat) ===", ...lines].join("\n"));
      return;
    }
    const pathOnly = (req.url || "").split("?")[0];
    if (req.method === "POST" && pathOnly === "/api/device-sync/complete") {
      const raw = await readRequestBody(req);
      if (raw === null) {
        if (!res.writableEnded) {
          res.writeHead(499);
          res.end();
        }
        return;
      }
      const handled = await handleDeviceSyncHttp(req, res, {
        dataDir: DATA_DIR,
        employees,
        rawBody: raw,
      });
      if (handled) return;
    }
    if (req.method === "GET" && pathOnly.startsWith("/api/device-sync/")) {
      const handled = await handleDeviceSyncHttp(req, res, {
        dataDir: DATA_DIR,
        employees,
        rawBody: null,
      });
      if (handled) return;
    }
    if (req.method === "POST" && req.url === WEBHOOK_PATH) {
      const raw = await readRequestBody(req);
      if (raw === null) {
        console.warn("webhook: client disconnected (body incomplete)");
        if (!res.writableEnded) {
          res.writeHead(499);
          res.end();
        }
        return;
      }
      res.writeHead(200);
      res.end("OK");
      try {
        const ev = parseBody(raw);
        if (ev) {
          const ok = await handleFaceEvent(ev, employees, ctx);
          if (ok) console.log("Webhook →", attendanceRouteLabel(ctx), ev.name || ev.employeeNoString);
        }
      } catch (e) {
        console.warn("webhook:", e.message);
      }
      return;
    }
    res.writeHead(404);
    res.end("not found");
  } catch (e) {
    if (!isClientDisconnect(e)) console.warn("HTTP handler:", e.message || e);
    if (!res.writableEnded) {
      try {
        res.writeHead(500);
        res.end();
      } catch {
        /* ignore */
      }
    }
  }
}

const server = http.createServer((req, res) => {
  void handleHttpRequest(req, res);
});

server.on("clientError", (err, socket) => {
  if (!isClientDisconnect(err)) console.warn("clientError:", err.message || err);
  if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
});

process.on("unhandledRejection", (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  if (isClientDisconnect(err)) {
    console.warn("unhandledRejection (disconnect):", err.message);
    return;
  }
  console.error("unhandledRejection:", err.message || reason);
});

server.listen(PORT, "0.0.0.0", async () => {
  console.log(
    `Railway v${APP_VERSION} | keldi/ketdi: ${attendanceRouteLabel(ctx)} | ${hubStatusLabel()} | ${persistenceStatusLine(DATA_DIR, persist.dbPath)}`
  );
  const enablePoll = process.env.TELEGRAM_POLL !== "0";
  if (enablePoll) {
    await ensureTelegramPolling(BOT_TOKEN).catch((e) =>
      console.error("Telegram webhook tozalash xato:", e.message)
    );
    startTelegramPoll(ctx);
  } else {
    console.log("Telegram poll o'chirilgan (TELEGRAM_POLL=0)");
  }
  void runStartupRestores();
});
