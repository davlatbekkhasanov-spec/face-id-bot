import { isPrivateLanIp } from "./today-restore.mjs";
import {
  DEFAULT_TERMINAL_UPLOAD_KEYS,
  enqueueStaffKeys,
} from "./device-sync-queue.mjs";
import { deviceBridgeConfigured } from "./device-sync-http.mjs";

export function terminalUploadStaffKeys() {
  return [...DEFAULT_TERMINAL_UPLOAD_KEYS];
}

export function queueDefaultTerminalUpload(dataDir, requestedBy = "") {
  if (!deviceBridgeConfigured()) {
    return {
      ok: false,
      error:
        "DEVICE_BRIDGE_SECRET Railway da yo'q. Avval kalitni sozlang, keyin LAN bridge ishga tushiring.",
    };
  }

  const ip = (process.env.FACE_DEVICE_IP || "").trim();
  if (!isPrivateLanIp(ip)) {
    return {
      ok: false,
      mode: "public_ip",
      error:
        `Terminal IP ochiq ko'rinadi (${ip}). Bridge kerak emas — ofisdan yoki railway run orqali upload-faces-to-device ishlating.`,
    };
  }

  const { added, skipped } = enqueueStaffKeys(dataDir, terminalUploadStaffKeys(), {
    requestedBy,
  });

  return {
    ok: true,
    mode: "queued",
    ip,
    added: added.map((j) => j.staffKey),
    skipped,
    message:
      added.length || skipped.length
        ? "Navbatga qo'shildi. Sklad 1 LAN dagi bridge 30 soniyada yuklaydi."
        : "Hech narsa qo'shilmadi.",
  };
}